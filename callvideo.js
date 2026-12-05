/* ================================================================
 OpenChat — uzak video, ekran sahnesi, kamera karoları ve kamera aç/kapa
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

function _remoteVideoStreamOf(e){
  // replaceTrack ile eklenen track'ler msid/stream taşımayabilir (e.streams boş) —
  // eskiden bu durumda video sessizce yok sayılıyordu.
  return new MediaStream([e.track]);
}

function _isScreenFrom(user_id){ return !!(screenOwner && screenOwner!==ME.user_id && screenOwner===user_id); }

// 🎥 [3.8.1] Görüntülü aramada kameralar ekranı bölüşsün (CSS: #callUI.video-mode + grid[data-n])
function _syncVideoMode(){
  const ui=$('callUI'), grid=$('participantsGrid');
  if(!ui||!grid) return;
  const anyVid=!!grid.querySelector('.part-av.has-video');
  ui.classList.toggle('video-mode', anyVid && !ui.classList.contains('has-screen'));
  grid.dataset.n=String(Math.min(grid.children.length,9));
}

function _showScreenStage(stream){
  const rv=$('remoteVideo'); if(!rv) return;
  rv.srcObject=stream;
  rv.muted=true; // ses ayrı <audio> ile çalıyor
  rv.classList.remove('hidden'); rv.classList.add('screen-stage');
  $('callUI')?.classList.add('has-screen');
  _syncVideoMode();
  rv.play?.().catch(()=>{});
}

function _hideScreenStage(){
  const rv=$('remoteVideo'); if(!rv) return;
  try{ if(document.fullscreenElement===rv) document.exitFullscreen(); }catch(e){}
  rv.classList.remove('fullscreen-mode');
  try{rv.pause();}catch(e){}
  rv.srcObject=null;
  rv.classList.add('hidden'); rv.classList.remove('screen-stage');
  $('callUI')?.classList.remove('has-screen');
  _syncVideoMode();
}

// Kamerayı kişinin profil kutusuna koy (kutu yoksa false döner)
function _attachRemoteCam(user_id){
  const rec=_remoteVideoTracks[user_id];
  if(!rec) return false;
  const av=document.getElementById(`pcard_${user_id}`)?.querySelector('.part-av');
  if(!av) return false;
  // Henüz kare gelmediyse (muted) avatar kalsın — siyah kutu görünmesin
  if(rec.track.muted || rec.track.readyState!=='live') return false;
  av.classList.add('has-video');
  let vid=av.querySelector('video.remote-feed');
  if(!vid){
    vid=document.createElement('video');
    vid.className='remote-feed';
    vid.autoplay=true; vid.playsInline=true; vid.muted=true; // ses ayrı <audio> ile
    vid.ondblclick=()=>{ if(vid.requestFullscreen) vid.requestFullscreen().catch(()=>{}); };
    av.innerHTML='';
    av.appendChild(vid);
  }
  if(vid.srcObject!==rec.stream) vid.srcObject=rec.stream;
  vid.play?.().catch(()=>{});
  return true;
}

function _detachRemoteCam(user_id){
  const av=document.getElementById(`pcard_${user_id}`)?.querySelector('.part-av');
  if(av && av.classList.contains('has-video')){
    const v=av.querySelector('video.remote-feed'); if(v) v.srcObject=null;
    _restoreAvatar(av,user_id,false);
  }
}

function _handleRemoteVideoTrack(user_id, e){
  const stream=_remoteVideoStreamOf(e);
  const track=e.track;
  _remoteVideoTracks[user_id]={track,stream};
  const refresh=()=>{
    if(_remoteVideoTracks[user_id]?.track!==track) return;
    if(_isScreenFrom(user_id)){ _detachRemoteCam(user_id); _showScreenStage(stream); }
    else if(!_attachRemoteCam(user_id)) { if(track.muted) _detachRemoteCam(user_id); }
  };
  track.onunmute=refresh;
  track.onmute=()=>{ if(!_isScreenFrom(user_id)) _detachRemoteCam(user_id); };
  track.onended=()=>{
    if(_remoteVideoTracks[user_id]?.track===track) delete _remoteVideoTracks[user_id];
    _detachRemoteCam(user_id);
    if(_isScreenFrom(user_id)) _hideScreenStage();
  };
  refresh();
  $('audioPh')?.classList.add('hidden');
}

function onTrack(e){
  const remoteUser=activeChatId||chatId;
  if(e.track.kind==='video'){
    if(remoteUser) _handleRemoteVideoTrack(remoteUser, e);
    return;
  }
  const s=(e.streams&&e.streams[0])||new MediaStream([e.track]);
  // Zaten bir ses akışı çalıyorsa (örn. ekran paylaşımının sistem sesi) sesi bozma —
  // ayrı bir <audio> ile çal.
  if(window._remoteAudio){
    try{ if(window._remoteSysAudio){window._remoteSysAudio.pause();window._remoteSysAudio.srcObject=null;} }catch(_){}
    const sa=new Audio(); sa.srcObject=new MediaStream([e.track]);
    sa.play().catch(()=>{});
    window._remoteSysAudio=sa;
    return;
  }
  {
    // Önceki audio varsa önce durdur
    if(window._remoteAudio){try{window._remoteAudio.pause();window._remoteAudio.srcObject=null;}catch(e){}}
    const a=new Audio();
    a.srcObject=s;
    // GainNode — ses kontrolü için (private call)
    let gainOk=false;
    try{
      const _gac=new(window.AudioContext||window.webkitAudioContext)();
      // [FIX] AudioContext WebRTC callback'inde suspended başlayabilir — HEMEN resume et
      _gac.resume().catch(()=>{});
      const _src=_gac.createMediaStreamSource(s);
      const _gn=_gac.createGain();
      const _vol=remoteUser&&peerVolumes[remoteUser]!==undefined?peerVolumes[remoteUser]:100;
      _gn.gain.value=isDeafened?0:(_vol/100);
      _src.connect(_gn);_gn.connect(_gac.destination);
      window._remoteGainNode=_gn;
      window._remoteGac=_gac;
      // GainNode üzerinden ses geliyor — HTML audio elemanını sıfır yap (double routing önlemi)
      a.volume=0;
      gainOk=true;
    }catch(e){ gainOk=false; }
    if(!gainOk){ a.volume=1; } // GainNode kuramazsa doğrudan HTML audio
    window._remoteAudio=a;
    // [FIX] play() hatasını logla; autoplay engeli varsa muted ile başlat sonra aç
    a.play().catch(err=>{
      console.error('[AUDIO] play() engellendi:', err);
      a.muted=true;
      a.play().then(()=>{ a.muted=false; }).catch(()=>{});
    });
    // Private call için karşı tarafı participantsGrid'e ekle
    if(remoteUser){
      callParticipants.add(remoteUser);
      // groupCallPeers'e stub ekle — volume control için
      if(!groupCallPeers[remoteUser]){
        groupCallPeers[remoteUser]={
          pc:pc,stream:s,_audio:a,
          _gainNode:window._remoteGainNode,
          _gac:window._remoteGac,
          _isPrivate:true
        };
      }
      updateParticipantsGrid();
      // Speaking detection
      setTimeout(()=>_startSpeakDetect(remoteUser, a, false), 500);
    }
  }
}

// 🐛 [3.8.1] Video'yu bir bağlantıya GÖNDER.
// Arayan taraf offerToReceiveVideo ile "recvonly" bir video transceiver açıyor; karşı
// tarafta da offer'dan doğan transceiver "recvonly" kalıyor. Eskiden replaceTrack(track)
// çağrılıp bırakılıyordu — yön recvonly olduğu için kamera HİÇ gönderilmiyordu (sender
// null track görünse de). Şimdi yön 'sendrecv' yapılıyor (→ renegotiation) ve stream
// bağlanıyor ki karşı taraf track'i stream'siz kalıp yok saymasın.
async function _sendVideoOnConn(conn, track, stream){
  const trs=conn.getTransceivers().filter(t=>t.receiver&&t.receiver.track&&t.receiver.track.kind==='video'&&t.currentDirection!=='stopped');
  const tr=trs.find(t=>!t.sender.track)||trs.find(t=>t.sender.track&&t.sender.track.kind==='video');
  if(!tr){ conn.addTrack(track, stream); return; }
  await tr.sender.replaceTrack(track);
  try{ if(tr.sender.setStreams) tr.sender.setStreams(stream); }catch(e){}
  if(tr.direction!=='sendrecv' && tr.direction!=='sendonly') tr.direction='sendrecv';
}

// Ekran paylaşımı bittiğinde kamera hâlâ açıksa kamerayı geri ver
async function _restoreCamAfterScreen(conns){
  if(!_videoEnabled||!_localVideoStream) return;
  const ct=_localVideoStream.getVideoTracks()[0];
  if(!ct||ct.readyState!=='live') return;
  for(const conn of conns){
    try{ await _sendVideoOnConn(conn, ct, _localVideoStream); }catch(e){}
  }
}

async function toggleVideo(){
  const btn=$('videoBtn');
  if(!_videoEnabled){
    try{
      _localVideoStream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false});

      // Aktif ses akışı yoksa mikrofon iznini de şimdi iste
      if(!ls){
        try{
          ls=await getMicStream();
          const audioConns=[pc,...Object.values(groupCallPeers).map(p=>p.pc)].filter(Boolean);
          for(const conn of audioConns){
            ls.getAudioTracks().forEach(t=>{
              try{
                const exists=conn.getSenders().find(s=>s.track&&s.track.kind==='audio');
                if(!exists) conn.addTrack(t,ls);
              }catch(e){}
            });
          }
          _startSpeakDetect(ME.user_id,null,true);
          if(!_speakInterval) _startSpeakLoop();
        }catch(e){
          showToast('Mikrofon','Mikrofon izni alınamadı, yalnızca görüntü gönderilecek.');
        }
      }
      _videoEnabled=true;
      if(btn){btn.textContent='📷';btn.style.background='rgba(34,197,94,.5)!important';btn.title='Kamerayı Kapat';}
      // Kendi avatarını video ile değiştir
      const myAv=document.getElementById('myCallAv');
      if(myAv){
        myAv.classList.add('has-video','is-local');
        let localVid=myAv.querySelector('video.local-feed');
        if(!localVid){
          localVid=document.createElement('video');
          localVid.className='local-feed';
          localVid.autoplay=true;localVid.muted=true;localVid.playsInline=true;
          myAv.innerHTML='';
          myAv.appendChild(localVid);
        }
        localVid.srcObject=_localVideoStream;
      }
      // Video track'i tüm peer'lara ekle. [3.8.1] Ekran paylaşımı sürerken kamera, paylaşımın
      // yerine geçmesin — paylaşım bitince _restoreCamAfterScreen kamerayı geri verir.
      if(screenOwner!==ME.user_id){
        const videoTrack=_localVideoStream.getVideoTracks()[0];
        const conns=[pc,...Object.values(groupCallPeers).map(p=>p.pc)].filter(Boolean);
        for(const conn of conns){
          try{ await _sendVideoOnConn(conn, videoTrack, _localVideoStream); }
          catch(e){ console.warn('[VIDEO] gönderilemedi:', e); }
        }
      }
      showToast('Kamera','Görüntülü arama başladı 📷');
    }catch(e){
      showToast('Kamera Hatası','Kamera izni alınamadı veya cihaz bulunamadı.');
    }
  } else {
    // Kamerayı kapat
    _videoEnabled=false;
    if(_localVideoStream){
      _localVideoStream.getVideoTracks().forEach(t=>t.stop());
      _localVideoStream=null;
    }
    const lv=$('localVideo'); if(lv) lv.remove();
    // Kendi avatarını geri döndür — önce video srcObject'i temizle
    const myAv=document.getElementById('myCallAv');
    if(myAv){
      const localFeed=myAv.querySelector('video.local-feed');
      if(localFeed) localFeed.srcObject=null;
      _restoreAvatar(myAv, ME?.user_id, true);
    }
    if(btn){btn.textContent='📷';btn.style.background='rgba(59,130,246,.35)!important';btn.title='Kamera Aç';}
    // Video track'i null yap (sender'ı koru — replaceTrack ile yeniden açılabilsin)
    if(screenOwner!==ME.user_id){
      const conns=[pc,...Object.values(groupCallPeers).map(p=>p.pc)].filter(Boolean);
      for(const conn of conns){
        const sender=conn.getSenders().find(s=>s.track&&s.track.kind==='video');
        if(sender) try{await sender.replaceTrack(null);}catch(e){}
      }
    }
    showToast('Kamera','Kamera kapatıldı.');
  }
}
