/* ================================================================
 OpenChat — arama çekirdeği: durum, banner/zamanlayıcı, mute/deafen, katılımcı ızgarası, grup arama, bağlantı durumu, çalma
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// ── WEBRTC ────────────────────────────────────────────────────────
// 🐛 [3.8.1] Şu an gerçekten bir arama var mı? (arayüz açık / minimize / bağlanıyor / grup peer'ı var).
// Eskiden grp_end, rtc_end, ICE zamanlayıcıları vb. arama bittikten SONRA da endCall() çağırıp
// her seferinde sohbete yeni bir "arama sonlandı" mesajı yazıyordu (mesaj spam'i).
function _isCallActive(){
  try{
    return !!(window._callStarting || callIv!==null || pc ||
      !$('callUI').classList.contains('hidden') ||
      Object.keys(groupCallPeers||{}).length>0);
  }catch(e){ return false; }
}

// 🐛 [3.8.1] Mikrofon akışını TEK sefer al: startGroupCall ile gelen grp_offer'ın _joinGroupPeer'i
// aynı anda getMicStream() çağırınca iki ayrı akış açılıp biri sızıyor/yanlış track gidiyordu.
let _callGen=0, _lsPromise=null;

async function _ensureLs(){
  if(ls) return ls;
  if(!_lsPromise){
    const gen=_callGen;
    _lsPromise=getMicStream().then(st=>{
      if(gen!==_callGen || ls){ st.getTracks().forEach(t=>{try{t.stop();}catch(e){}}); if(ls) return ls; throw new Error('call-ended'); }
      ls=st; return st;
    }).finally(()=>{ _lsPromise=null; });
  }
  return _lsPromise;
}

// Gruptaki "gerçekten aramada olan" üyeler: gid -> {user: ts}
const _grpActiveSenders={};
const _lastGrpOfferSdp={}; // 'from|groupId' -> son işlenen teklif SDP'si (duplikat koruması)

function _meshComplete(gid){
  try{
    if(!ME||!ls||!_isCallActive()||activeChatType!=='group'||(activeChatId||chatId)!==gid) return;
    const g=getDB().groups[gid]; if(!g) return;
    const nowT=Date.now();
    for(const [u,ts] of Object.entries(_grpActiveSenders[gid]||{})){
      if(u===ME.user_id||nowT-ts>20000||!g.members.includes(u)) continue;
      let ex=groupCallPeers[u];
      // Cevapsız/yarım kalmış bağlantı 20 sn'den uzun sürdüyse ölü say: kapatıp yeniden kur
      if(ex&&ex.pc&&ex.pc.connectionState!=='connected'&&Date.now()-(ex.t0||0)>20000){
        try{ex.pc.close();}catch(e){} delete groupCallPeers[u]; ex=null; callParticipants.delete(u);
      }
      if(ex&&ex.pc&&ex.pc.signalingState!=='closed'&&!['closed','failed'].includes(ex.pc.connectionState)) continue;
      // İki taraf aynı anda teklif göndermesin: id'si küçük olan teklif verir
      if(ME.user_id<u) broadcastGroupCallOffer(u).catch(()=>{});
    }
  }catch(e){ console.warn('[GRP] mesh tamamlama hatası:',e); }
}

function cleanCall(){
  _callGen++;
  if(pc){try{pc.close()}catch(e){}pc=null;}
  if(ls){
    ls.getTracks().forEach(t=>{ try{t.stop();}catch(e){} });
    ls=null;
  }
  // Mikrofonu tamamen kapat — arama dışında asla açık kalmasın
  if(_persistentRawStream){
    _persistentRawStream.getTracks().forEach(t=>{ try{t.stop();}catch(e){} });
    _persistentRawStream=null;
    console.log('🎤 Mikrofon kapatıldı (arama bitti)');
  }
  // Kamerayı tamamen kapat — güven sorunu yaşanmasın
  if(_localVideoStream){
    _localVideoStream.getTracks().forEach(t=>{ try{t.stop();}catch(e){} });
    _localVideoStream=null;
    console.log('📷 Kamera kapatıldı (arama bitti)');
  }
  // Tüm RTCPeerConnection sender'larındaki video track'leri de durdur
  try{
    if(pc) pc.getSenders().forEach(s=>{ if(s.track&&s.track.kind==='video'){ try{s.track.stop();}catch(e){} } });
  }catch(e){}
  // localVideo elementini DOM'dan kaldır — thumbnail arayüzden kaybolsun
  const lv=$('localVideo'); if(lv){ try{lv.srcObject=null;}catch(e){} lv.remove(); }
  // audioCtx artık yok — ses zinciri sadece native track
  if(window._remoteAudio){
    try{window._remoteAudio.pause();window._remoteAudio.srcObject=null;}catch(e){}
    window._remoteAudio=null;
  }
  // 3.1: Speaking detection temizle
  _stopSpeakLoop();
  // [3.8.1] Karşı taraf video/ekran paylaşımı temizliği
  try{ if(window._remoteSysAudio){window._remoteSysAudio.pause();window._remoteSysAudio.srcObject=null;window._remoteSysAudio=null;} }catch(e){}
  try{ for(const k of Object.keys(_remoteVideoTracks)) delete _remoteVideoTracks[k]; }catch(e){}
  try{ _hideScreenStage(); }catch(e){}
  iceQ=[];
}

function startCallUI(name){
  activeChatId=chatId;
  activeChatType=chatType;
  $('callName').innerText=name;
  $('callTime').innerText='Hazırlanıyor...';
  $('callUI').classList.remove('hidden');
  $('screenInd').classList.add('hidden');
  $('remoteVideo').classList.add('hidden');
  // Katılımcı gridini göster (kendi kartımız için)
  $('participantsGrid').classList.remove('hidden');
  // Kendi kartımızı ekle (yoksa)
  _ensureMyCard();
  const cb=$('callBtn');
  if(cb){ cb.textContent='🔙 Aramaya Dön'; cb.style.background='#22c55e'; }
  loadDevices();
  // 📱 Mobil arka plan ses fix — keep-alive başlat
  _startAudioKeepAlive();
  // 📱 WakeLock — ekran kapanmasın, arka planda ses çalışsın
  _acquireWakeLock();
}

// Kendi kartımızı participants grid'e ekle/güncelle
function _ensureMyCard(){
  const grid=$('participantsGrid');
  if(!grid||!ME) return;
  let myCard=grid.querySelector('[data-mycard]');
  if(!myCard){
    myCard=document.createElement('div');
    myCard.className='part-card';
    myCard.id=`pcard_${ME.user_id}`;
    myCard.setAttribute('data-mycard','1');
    myCard.setAttribute('data-user',ME.user_id);
    // Avatar
    const av=document.createElement('div');
    av.className='part-av';
    av.id='myCallAv';
    // 🛡️ [HIGH-06] Arama avatarı — setAvatarEl ile güvenli render
    setAvatarEl(av, ME.avatar, ME.user_id.charAt(0).toUpperCase());
    // Name
    const nm=document.createElement('div');
    nm.className='part-name';
    const nmTxt=document.createTextNode(ME.displayName||ME.user_id);
    const spkIco=document.createElement('span');
    spkIco.className='part-speak-icon';
    spkIco.textContent='🎙️';
    nm.appendChild(nmTxt);
    nm.appendChild(spkIco);
    // Vol bar
    const vb=document.createElement('div');
    vb.className='part-vol-bar';
    const vf=document.createElement('div');
    vf.className='part-vol-fill';
    vf.id=`pvf_${ME.user_id}`;
    vb.appendChild(vf);
    // Mute badge (başlangıçta yok)
    const mb=document.createElement('span');
    mb.className='part-mute-badge';
    mb.id='myMuteBadge';
    mb.style.display='none';
    mb.textContent='🔇';
    myCard.appendChild(av);myCard.appendChild(nm);myCard.appendChild(vb);myCard.appendChild(mb);
    grid.insertBefore(myCard,grid.firstChild);
  }
}

// Kendi mute rozeti güncelle
function _updateMyMuteBadge(muted){
  const mb=$('myMuteBadge');
  if(mb) mb.style.display=muted?'':'none';
  const mc=$('participantsGrid')?.querySelector('[data-mycard]');
  if(mc){
    if(muted) mc.style.opacity='.65';
    else mc.style.opacity='1';
  }
}

// Kendi ses seviyesini güncelle
function _updateMyVolFill(vol){
  const vf=$('myVolFill');
  if(vf) vf.style.width=(vol||0)+'%';
}

// ── AKTİF ARAMA BANNER YARDIMCI FONKSİYONLARI ──────────────────
function _showCallBanner(){
  const banner=$('activeCallBanner');
  if(!banner) return;
  // Kaç kişi var?
  const peerCount=Object.keys(groupCallPeers||{}).length;
  const total=peerCount+1; // +1 kendisi
  const info=$('acb-info');
  if(info){
    const name=activeChatId||chatId||'';
    const typeStr=activeChatType==='group'?`👥 Grup Araması · ${total} kişi`:`📞 ${name} ile arama`;
    info.innerText=typeStr;
  }
  banner.classList.add('visible');
  // Mobilde mainContent'e class ekle — chat alanı kaymasın
  const mc=$('mainContent');
  if(mc) mc.classList.add('call-banner-visible');
}

function _hideCallBanner(){
  const banner=$('activeCallBanner');
  if(banner) banner.classList.remove('visible');
  // Mobilde class kaldır
  const mc=$('mainContent');
  if(mc) mc.classList.remove('call-banner-visible');
}

window.goToActiveCall=()=>{
  // Arama ekranına git
  const cid=activeChatId||chatId;
  const ctype=activeChatType||chatType;
  if(cid&&ctype) selChat(cid,ctype);
  $('callUI')?.classList.remove('hidden');
};

function startCallTimer(){
  clearInterval(callIv);
  let s=0;
  $('callTime').innerText='00:00';
  callIv=setInterval(()=>{
    s++;
    const h=Math.floor(s/3600);
    const m=Math.floor((s%3600)/60);
    const sc=s%60;
    const timeStr= h>0
      ? `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sc).padStart(2,'0')}`
      : `${String(m).padStart(2,'0')}:${String(sc).padStart(2,'0')}`;
    $('callTime').innerText=timeStr;
    // Banner güncelle
    const bt=$('acb-timer'); if(bt) bt.innerText=timeStr;
  },1000);
  startBitrateMonitor();
  // Banner göster
  _showCallBanner();
}

function endCall(reason){
  // [FIX] ICE restart timer ve disconnect timer varsa temizle
  if(pc){
    if(pc._iceRestartTimer){ clearTimeout(pc._iceRestartTimer); pc._iceRestartTimer=null; }
    if(pc._disconnectTimer){ clearTimeout(pc._disconnectTimer); pc._disconnectTimer=null; }
  }
  // Bitrate izleyiciyi durdur
  stopBitrateMonitor();
  // Donmuş video temizle — her zaman
  const rv=$('remoteVideo');
  rv.pause(); rv.srcObject=null; rv.classList.add('hidden');
  $('audioPh').classList.remove('hidden');
  const dur=$('callTime').innerText;
  const durOk=dur&&dur!=='Hazırlanıyor...'&&dur!=='ICE hazırlanıyor...'&&dur!=='Bağlanıyor...'&&dur!=='00:00'&&!dur.startsWith('⚠️')&&!dur.startsWith('❌');
  let msg=reason;
  if(durOk&&!msg.includes('Süre:')) msg+=` · Süre: ${dur}`;
  // Sadece gerçekten bağlantı kurulmuşsa (süre varsa veya bilinçli kapatıldıysa) mesaj yaz
  const wasConnected=durOk||reason.includes('sonlandırdınız')||reason.includes('kapatıldı')||reason.includes('sona erdi');
  const targetId=activeChatId||chatId;
  const targetType=activeChatType||chatType;
  if(targetId&&targetType&&wasConnected&&msg){
    const db=getDB();
    const k=targetType==='private'?[ME.user_id,targetId].sort().join('_'):'g_'+targetId;
    if(!db.messages[k])db.messages[k]=[];
    db.messages[k].push({sys:true,text:msg,time:gt()});saveDB(db);
    if(chatId===targetId)renderChat();
  }
  _stopCallNotif(); // Arama bitti — zil durdur
  clearInterval(callIv);callIv=null;
  _hideCallBanner();
  // Tüm grup peer bağlantılarındaki video track'leri kapat
  for(const peer of Object.values(groupCallPeers||{})){
    try{
      peer.pc&&peer.pc.getSenders().forEach(s=>{
        if(s.track&&s.track.kind==='video'){ try{s.track.stop();}catch(e){} }
      });
      peer.pc&&peer.pc.close();
    }catch(e){}
  }
  groupCallPeers={};
  // Private call remote GainNode temizle
  if(window._remoteGainNode){try{window._remoteGainNode.disconnect();}catch(e){} window._remoteGainNode=null;}
  if(window._remoteGac){try{window._remoteGac.close();}catch(e){} window._remoteGac=null;}
  // Private call peer stub temizle
  if(targetId&&groupCallPeers[targetId]?._isPrivate) delete groupCallPeers[targetId];
  cleanCall();$('callUI').classList.add('hidden');$('remoteVideo').srcObject=null;
  screenOwner=null;$('screenBtn').disabled=false;$('screenBtn').innerHTML='🖥️';$('screenBtn').title='Ekran Paylaş';
  // 📱 Mobil arka plan ses fix — keep-alive durdur
  _stopAudioKeepAlive();
  // 📱 WakeLock bırak
  _releaseWakeLock();
  // Görüntülü arama temizle
  if(_localVideoStream){ _localVideoStream.getVideoTracks().forEach(t=>t.stop()); _localVideoStream=null; }
  _videoEnabled=false;
  const lv=$('localVideo'); if(lv) lv.remove();
  _restoreAllAvatars(); // Video bitince tüm avatarları geri getir
  const vb=$('videoBtn'); if(vb){vb.textContent='📷';vb.style.background='rgba(59,130,246,.35)!important';}
  // 3.2: Speaking detection durdur, volume'ları sıfırla
  _stopSpeakLoop();
  for(const k of Object.keys(peerVolumes)) delete peerVolumes[k];
  closePeerVolMenu();
  // Aktif arama bitti — sidebar güncelle
  _stopGroupCallBroadcast();
}

// ── GÖRÜNTÜLÜ ARAMA (Kamera) ──────────────────────────────────────
let _localVideoStream=null;

let _videoEnabled=false;

// Avatar'ı video öncesi haline döndür
function _restoreAvatar(av, user_id, isLocal){
  if(!av) return;
  av.classList.remove('has-video','is-local');
  av.innerHTML='';
  // [3.8.1] Kullanıcı avatarı: kendi avatarımız ya da avatars haritası (eskiden olmayan db.friends'e bakılıyordu)
  const rawAv=(user_id===ME?.user_id)?ME.avatar:avatars[user_id];
  const safeAv=sanitizeAvatarUrl(rawAv);
  if(safeAv){
    const img=document.createElement('img');
    img.src=safeAv;img.alt='';img.style.cssText='width:100%;height:100%;object-fit:cover';
    av.appendChild(img);
  } else {
    av.textContent=(user_id||'?').charAt(0).toUpperCase();
  }
}

// Tüm kartlardaki video feed'leri kaldır, avatarları geri getir
function _restoreAllAvatars(){
  const grid=$('participantsGrid');
  if(!grid) return;
  grid.querySelectorAll('.part-av.has-video').forEach(av=>{
    const card=av.closest('.part-card');
    const user_id=card?.dataset?.user;
    const isLocal=!!card?.dataset?.mycard;
    _restoreAvatar(av, user_id, isLocal);
  });
}

// ── AKTİF GRUP ARAMASI TAKİBİ — Discord tarzı sidebar göstergesi ──
const activeGroupCalls={}; // groupId → {members:[]}

function _broadcastGroupCallActive(){
  // [3.8.1] Kullanıcı başka sohbete geçse de aramanın grubu (activeChatId) esas alınır
  if(!ME) return;
  const gid=activeChatId||chatId, typ=activeChatType||chatType;
  if(typ!=='group'||!_isCallActive()) return;
  // Henüz bağlanmamış/kopmuş kişileri "aramada" gösterme
  const live=[...callParticipants].filter(u=>{
    const p=groupCallPeers[u]; return p&&p.pc&&!['closed','failed','disconnected'].includes(p.pc.connectionState);
  });
  broadcast({type:'grp_call_active',groupId:gid,from:ME.user_id,members:[ME.user_id,...live]});
  updateChatCallBanner(gid);
}

function _stopGroupCallBroadcast(){
  if(window._grpCallBcastIv){clearInterval(window._grpCallBcastIv);window._grpCallBcastIv=null;}
  if(!ME) return;
  const gid=activeChatId||chatId, typ=activeChatType||chatType;
  if(typ!=='group'||!gid) return;
  broadcast({type:'grp_call_ended',groupId:gid,from:ME.user_id});
  updateChatCallBanner(null);
  // Kendi grubunu temizle
  delete activeGroupCalls[gid];
  updateFriends();
}

// ── MUTE / DEAFEN ────────────────────────────────────────────────
let isMuted=false, isDeafened=false;

let groupCallPeers={};

let callParticipants=new Set();

function toggleMute(){
  isMuted=!isMuted;

  // Track.enabled ile doğrudan mute — AudioContext yok artık
  const muteTrack=trk=>{if(trk&&trk.kind==='audio') trk.enabled=!isMuted;};

  // WebRTC sender track'leri
  if(pc) pc.getSenders().forEach(s=>s.track&&muteTrack(s.track));
  Object.values(groupCallPeers).forEach(({pc:gpc})=>{
    if(gpc) gpc.getSenders().forEach(s=>s.track&&muteTrack(s.track));
  });

  // Ham stream track'leri (çift güvence)
  if(ls) ls.getAudioTracks().forEach(t=>t.enabled=!isMuted);
  if(_persistentRawStream) _persistentRawStream.getAudioTracks().forEach(t=>t.enabled=!isMuted);

  const btn=$('muteBtn');
  btn.classList.toggle('active-mute',isMuted);
  btn.textContent=isMuted?'🔇':'🎤';
  _updateMyMuteBadge(isMuted);

  if(chatType==='private'){
    broadcast({type:'call_state',to:chatId,from:ME.user_id,muted:isMuted,deafened:isDeafened});
  } else if(chatType==='group'){
    const g=getDB().groups[chatId];
    g&&g.members.forEach(m=>{
      if(m!==ME.user_id) broadcast({type:'call_state',to:m,from:ME.user_id,groupId:chatId,muted:isMuted,deafened:isDeafened});
    });
  }
  _updateSelfBadges();
}

function toggleDeafen(){
  isDeafened=!isDeafened;
  if(pc){ pc.getReceivers().forEach(r=>{ if(r.track&&r.track.kind==='audio') r.track.enabled=!isDeafened; }); }
  Object.values(groupCallPeers).forEach(p=>{
    if(p.pc) p.pc.getReceivers().forEach(r=>{ if(r.track&&r.track.kind==='audio') r.track.enabled=!isDeafened; });
    if(p._audio) p._audio.muted=isDeafened;
    if(p.stream) p.stream.getAudioTracks().forEach(t=>{t.enabled=!isDeafened;});
    // GainNode sesi de kapat/aç — audio.volume=0 olduğu için GainNode tek ses yolu
    if(p._gainNode){
      try{
        const targetVol=isDeafened?0:(peerVolumes[Object.keys(groupCallPeers).find(k=>groupCallPeers[k]===p)]??100)/100;
        p._gainNode.gain.setTargetAtTime(isDeafened?0:targetVol, p._gac?.currentTime||0, 0.01);
      }catch(e){}
    }
  });
  const btn=$('deafenBtn');
  btn.classList.toggle('active-deafen',isDeafened);
  btn.textContent=isDeafened?'🔕':'🔊';
  if(chatType==='private'){
    broadcast({type:'call_state',to:chatId,from:ME.user_id,muted:isMuted,deafened:isDeafened});
  } else if(chatType==='group'){
    const g=getDB().groups[chatId];
    g&&g.members.forEach(m=>{
      if(m!==ME.user_id) broadcast({type:'call_state',to:m,from:ME.user_id,groupId:chatId,muted:isMuted,deafened:isDeafened});
    });
  }
  _updateSelfBadges();
}

let peerCallStates={};

function updateParticipantsGrid(){
  const grid=$('participantsGrid');
  if(!callParticipants.size&&chatType!=='group') return;
  grid.classList.remove('hidden');
  $('audioPh').classList.add('hidden');

  const allParts=[ME.user_id,...callParticipants];
  const count=allParts.length;
  // Responsive sınıflar
  grid.classList.remove('solo','few','many','crowded');
  if(count<=2) grid.classList.add('solo');
  else if(count<=4) grid.classList.add('few');
  else if(count<=8) grid.classList.add('many');
  else grid.classList.add('crowded');

  const avSize=count>=9?46:count>=5?60:count<=2?100:80;
  const fontSize=Math.round(avSize*0.38);
  const isSmall=count>=5;

  grid.innerHTML=allParts.map(u=>{
    const isSelf=u===ME.user_id;
    const state=isSelf
      ? {muted:isMuted, deafened:isDeafened}
      : (peerCallStates[u]||{});
    const rawAv=isSelf?ME.avatar:avatars[u];
    // 🛡️ [HIGH-06] Arama grid avatarı dogrulaması
    const safeRawAvCG=sanitizeAvatarUrl(rawAv);
    const avHTML=safeRawAvCG
      ? `<img src="${safeRawAvCG}" style="width:100%;height:100%;object-fit:cover;">`
      : escHtml(u.charAt(0).toUpperCase());
    const vol=peerVolumes[u]!==undefined?peerVolumes[u]:100;
    const volTxt=!isSelf
      ? `<span class="part-vol-indicator">${vol===0?'🔇':vol===100?'':vol+'%'}</span>`
      : '';
    const volBtn=!isSelf
      ? `<button class="part-vol-btn" data-act="openPeerVolMenu" data-a="${escHtml(u)}" data-pass-event="1" title="Ses Ayarla">🔊</button>`
      : '';
    const ctxAttr=isSelf?'':` data-ctx-act="openPeerVolMenu" data-ctx-a="${escHtml(u)}" data-ctx-pass-event="1"`;
    const muteBadge = state.muted ? `<span class="part-mute-badge">🔇</span>` : '';
    const deafBadge = state.deafened ? `<span class="deafen-badge">🔕</span>` : '';
    // 🐛 [FIX] isSelf ise part-av'a id="myCallAv" veriliyor — bu id olmadan
    // toggleVideo() kendi kamera önizlemesini hiçbir yere ekleyemiyordu
    // (document.getElementById('myCallAv') null dönüyordu, sessizce atlanıyordu).
    const avIdAttr=isSelf?' id="myCallAv"':'';
    return `<div class="part-card${isSmall?' part-card-sm':''}" id="pcard_${u}"${ctxAttr}>
      <div class="part-av"${avIdAttr} style="width:${avSize}px;height:${avSize}px;font-size:${fontSize}px">${avHTML}</div>
      <span class="part-name">${isSelf?'Sen':u}<span class="part-speak-icon">🎙️</span></span>
      <div class="part-vol-bar"><div class="part-vol-fill" id="pvf_${u}"></div></div>
      ${muteBadge}${deafBadge}${volTxt}${volBtn}
    </div>`;
  }).join('');

  // 🐛 [3.8.1] Grid yeniden çizilince karşı tarafın kamerası da siliniyordu
  // (yalnızca kendi önizleme geri ekleniyordu) → görüntü "hiç gelmiyor" gibiydi.
  for(const _u of Object.keys(_remoteVideoTracks)){
    if(_u!==ME.user_id && !_isScreenFrom(_u)) _attachRemoteCam(_u);
  }
  // 🐛 [FIX] Grid her yeniden çizildiğinde (örn. peer'ın sesi/görüntüsü ilk
  // geldiğinde onTrack → updateParticipantsGrid tetiklenir) kendi kamera
  // önizlememiz kayboluyordu çünkü yukarıdaki innerHTML ataması eski video
  // elementini DOM'dan siliyordu. Kamera hâlâ açıksa (_videoEnabled) burada
  // önizlemeyi hemen geri ekliyoruz — peer'a giden akış zaten etkilenmiyordu,
  // sadece bizim kendi ekranımızda görünmüyordu.
  if(_videoEnabled&&_localVideoStream){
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
  }
}

// ── GRUP ARAMASI (WebRTC mesh) ────────────────────────────────────
async function startGroupCall(){
  const gid=chatId; // [3.8.1] mikrofon izni beklenirken sohbet değişse de doğru grup kullanılsın
  if(!gid||!getDB().groups[gid]) return;
  window._callStarting=true; // bu sırada gelen teklifler "meşgul" sayılsın
  try{ await _startGroupCallInner(gid); } finally { window._callStarting=false; }
}

async function _startGroupCallInner(gid){
  cleanCall();
  isMuted=false;isDeafened=false;
  if(_persistentRawStream&&!isMuted) _persistentRawStream.getAudioTracks().forEach(t=>t.enabled=true);
  $('muteBtn').className='';$('muteBtn').textContent='🎤';
  $('deafenBtn').className='';$('deafenBtn').textContent='🔊';
  callParticipants=new Set();
  groupCallPeers={};

  // 🎤 Mikrofon izni kontrol et — reddedilmişse kullanıcıya kılavuz göster
  const _grpMicOk = await _ensureMicPermForCall();
  if(!_grpMicOk) return;

  startCallUI(getDB().groups[gid].name);
  activeChatId=gid; activeChatType='group';
  $('participantsGrid').classList.remove('hidden');
  $('audioPh').classList.add('hidden');
  // Sohbet içi banner'ı gizle — artık aramadayız
  updateChatCallBanner(null);

  try{
    await _ensureLs();
  }catch(e){
    let errMsg='Mikrofon izni alınamadı.';
    if(e&&e.name==='NotAllowedError') errMsg='Mikrofon erişimi reddedildi. Tarayıcı ayarlarından izin ver.';
    else if(e&&e.name==='NotFoundError') errMsg='Mikrofon bulunamadı.';
    else if(e&&e.name==='NotReadableError') errMsg='Mikrofon başka bir uygulama tarafından kullanılıyor.';
    else if(e&&e.message) errMsg=e.message;
    endCall(errMsg);return;
  }

  // Mikrofon hazır — kendi ses göstergesini başlat
  _startSpeakDetect(ME.user_id, null, true);
  if(!_speakInterval) _startSpeakLoop();

  const g=getDB().groups[gid];
  // 🐛 Zil çalan (henüz kabul edilmemiş) teklifler: aramaya butonla katılınca bunları CEVAPLA.
  // Önceden yok sayılıyordu; başlatan taraf cevapsız teklifini tutup (id'si küçükse) bizim teklifimizi
  // glare kuralıyla reddediyordu → iki taraf da birbirini bekliyor, sonradan katılan bağlanamıyordu.
  const _ringing=(window._pendingGrpOffers||[]).filter(o=>o.groupId===gid);
  if(_ringing.length){
    window._pendingGrpOffers=(window._pendingGrpOffers||[]).filter(o=>o.groupId!==gid);
    try{ _stopCallNotif(); }catch(e){}
    $('callModal').classList.add('hidden'); window._offer=null;
    for(const pd of _ringing){ try{ await _joinGroupPeer(pd); }catch(e){ console.warn('[GRP] zildeki teklif cevaplanamadı:',e); } }
  }
  // 🐛 [3.6 FIX] Önceden sadece isOn() (genel presence, 20sn'lik pencere)
  // kontrolüne bakılıyordu — bir üyenin presence sinyali kısa bir an
  // gecikirse (arka plan sekmesi, ufak ağ titremesi) o kişi tamamen
  // atlanıyor, kendisine hiç grp_offer gönderilmiyordu. Bu da "bazı
  // katılımcılara yeni gelen kişi hiç görünmüyor/duyulmuyor" sorununa yol
  // açıyordu — bağlantı hiç kurulmadığı için, sonradan da düzelmiyordu.
  // Artık activeGroupCalls[chatId] — aramadaki HERKESİN kendi tarafından
  // her 8sn'de bir yayınladığı, dolayısıyla presence'tan bağımsız ve daha
  // güncel "bu aramada gerçekten kim var" listesi — isOn() ile birleştirilip
  // kullanılıyor. Böylece "zaten aramada olduğu kesin olarak bilinen"
  // kişiler, anlık presence gecikmesi yüzünden asla atlanmıyor.
  const _activeCallMembers = activeGroupCalls[gid]?.members || [];
  const _joinTargets = new Set([
    ..._activeCallMembers.filter(m=>g.members.includes(m)),
    ...g.members.filter(m=>isOn(m))
  ]);
  _joinTargets.delete(ME.user_id);
  _ringing.forEach(o=>_joinTargets.delete(o.from)); // onlara zaten cevap verdik
  _joinTargets.forEach(m=>{
    broadcastGroupCallOffer(m);
  });
  updateParticipantsGrid();
  // Aktif arama bildir — Discord tarzı sidebar göstergesi
  _broadcastGroupCallActive();
  if(window._grpCallBcastIv) clearInterval(window._grpCallBcastIv);
  window._grpCallBcastIv=setInterval(_broadcastGroupCallActive, 8000); // 8s'de bir güncelle
}

async function broadcastGroupCallOffer(targetUser){
  if(!ls) return;
  const _ex=groupCallPeers[targetUser];
  if(_ex&&_ex.pc&&_ex.pc.signalingState!=='closed'&&!['closed','failed'].includes(_ex.pc.connectionState)) return;
  const gpc=new RTCPeerConnection(rtcCfg);
  groupCallPeers[targetUser]={pc:gpc,stream:null,t0:Date.now()};
  ls.getTracks().forEach(t=>gpc.addTrack(t,ls));
  gpc.onicecandidate=()=>{};
  gpc.ontrack=e=>{
    if(e.track.kind==='video'){ _handleRemoteVideoTrack(targetUser, e); return; }
    const s=(e.streams&&e.streams[0])||new MediaStream([e.track]);
    // Zaten ses akışı varsa (örn. ekran paylaşımı sistem sesi) sesi bozma
    if(groupCallPeers[targetUser]&&groupCallPeers[targetUser]._audio){
      try{const _sa=new Audio();_sa.srcObject=new MediaStream([e.track]);_sa.play().catch(()=>{});}catch(_){}
      return;
    }
    groupCallPeers[targetUser].stream=s;
    // ── Bug fix: sağır moddayken yeni kişinin sesini hemen kapat ──
    if(isDeafened){
      s.getAudioTracks().forEach(t=>{t.enabled=false;});
    }
    {
      const a=new Audio(); a.srcObject=s;
      if(isDeafened) a.muted=true;
      // [FIX] play() hatasını yakala; autoplay engeli varsa muted ile başlat
      a.play().catch(err=>{
        console.error('[AUDIO][GRP] play() engellendi:', err);
        a.muted=true;
        a.play().then(()=>{ if(!isDeafened) a.muted=false; }).catch(()=>{});
      });
      groupCallPeers[targetUser]._audio=a;
      // GainNode — 0-150% ses kontrolü
      let grpGainOk=false;
      try{
        const _gac=new(window.AudioContext||window.webkitAudioContext)();
        // [FIX] AudioContext suspended başlayabilir — HEMEN resume et
        _gac.resume().catch(()=>{});
        const _src=_gac.createMediaStreamSource(s);
        const _gn=_gac.createGain();
        const _vol=peerVolumes[targetUser]!==undefined?peerVolumes[targetUser]:100;
        _gn.gain.value=isDeafened?0:(_vol/100);
        _src.connect(_gn); _gn.connect(_gac.destination);
        groupCallPeers[targetUser]._gainNode=_gn;
        groupCallPeers[targetUser]._gac=_gac;
        a.volume=0; // GainNode çalışıyor — double routing önlemi
        grpGainOk=true;
      }catch(e){ grpGainOk=false; }
      if(!grpGainOk){ a.volume=1; }
      setTimeout(()=>_startSpeakDetect(targetUser, a, false), 500);
    }
  };
  gpc.oniceconnectionstatechange=()=>handleIceState(gpc,targetUser);
  const offer=await gpc.createOffer();
  await gpc.setLocalDescription(offer);
  await waitForIceGathering(gpc);
  // ── Bug fix: eğer aktif ekran paylaşımı varsa yeni kişiye de gönder ──
  if(screenOwner===ME.user_id&&pc){
    const vSender=pc.getSenders().find(s=>s.track&&s.track.kind==='video');
    if(vSender&&vSender.track){
      try{gpc.addTrack(vSender.track.clone(), ls);}catch(e){}
      // 🎥 [KALİTE] Yeni izleyici eklendi — izleyici sayısı arttığı için
      // tüm bağlantıların kalitesini hemen yeniden hesapla (5sn beklemeden).
      _computeAndApplyScreenQuality();
    }
  }
  // [3.8.1] bekleme sırasında arama bitmiş ya da bağlantı değiştirilmiş olabilir
  if(groupCallPeers[targetUser]?.pc!==gpc){ try{gpc.close();}catch(e){} return; }
  broadcastRTC({type:'grp_offer',to:targetUser,from:ME.user_id,groupId:activeChatId||chatId,sdp:gpc.localDescription});
  groupCallPeers[targetUser].sentAt=Date.now();
  callParticipants.add(targetUser);
  updateParticipantsGrid();
}

const _patchedGroupCallSignals=async(d)=>{
  if(!ME)return;
  if(d.from&&blocked.includes(d.from))return;

  if(d.type==='call_state'&&d.to===ME.user_id){
    peerCallStates[d.from]={muted:d.muted,deafened:d.deafened};
    updateParticipantsGrid();
    return;
  }

  if(d.type==='grp_offer'&&d.to===ME.user_id){
    // 🛡️ [YENİ-SEC] rtc_offer ile aynı gerekçeyle — grup arama teklifleri de
    // kimlik doğrulamasından geçmeden işlenmiyor.
    const _grpVerified = await _ensurePeerVerified(d.from);
    if(!_grpVerified){
      console.warn('[SEC] Doğrulanamayan kimlikten gelen grp_offer reddedildi:', d.from);
      return;
    }
    // Duplikat grp_offer koruma: AYNI teklif (aynı SDP) tekrar gelirse (MQTT yeniden teslimi) yok say.
    // Önceden "3 sn içinde herhangi ikinci teklif" atılıyordu → hızlı çık-gir yapan biri bağlanamıyordu.
    const _sdpTxt=d.sdp&&typeof d.sdp.sdp==='string'?d.sdp.sdp:'';
    const _grpKey=d.from+'|'+d.groupId;
    if(_sdpTxt&&_lastGrpOfferSdp[_grpKey]===_sdpTxt){return;}
    _lastGrpOfferSdp[_grpKey]=_sdpTxt;
    const _callOn=_isCallActive();
    if(_callOn){
      // Başka bir aramadayız (özel arama ya da başka grup) → meşgul: teklif sahibine "yok" de
      if((activeChatType||chatType)!=='group'||(activeChatId||chatId)!==d.groupId){
        broadcast({type:'grp_end',to:d.from,from:ME.user_id,groupId:d.groupId});
        return;
      }
      // 🐛 [3.8.1] GLARE: iki kişi aynı anda birbirine teklif atınca ikisi de karşı teklifi
      // kabul edip kendi teklifini ezdiğinden cevaplar eşleşmiyor, bağlantı hiç kurulmuyordu.
      // Kural: id'si küçük olan teklif sahibi kalır, büyük olan kendi teklifini bırakıp cevaplar.
      const ex=groupCallPeers[d.from];
      if(ex&&ex.pc&&ex.pc.signalingState==='have-local-offer'){
        // Gerçek glare: iki teklif birbirinden birkaç saniye içinde gönderilmiştir. Kendi teklifimiz daha eskiyse
        // (karşı taraf onu zilde bırakmış/kaçırmış) bırakıp gelen teklifi cevapla.
        if(ME.user_id<d.from && Date.now()-(ex.sentAt||ex.t0||0)<4000) return;
        try{ex.pc.close();}catch(e){}
        delete groupCallPeers[d.from];
      }
      await _joinGroupPeer(d);
      return;
    }
    // Henüz aramada değiliz → çalan arama penceresi. Zaten başka bir çağrı/grup çalıyorsa meşgul.
    const _pend=window._pendingGrpOffers||[];
    const _modalOpen=!$('callModal').classList.contains('hidden');
    if((_modalOpen&&_pend.length===0)||(_pend.length&&_pend[0].groupId!==d.groupId)){
      broadcast({type:'grp_end',to:d.from,from:ME.user_id,groupId:d.groupId});
      return;
    }
    // Aynı kişiden gelen eski teklifi yenisiyle değiştir (kabulde eski/ölü teklif işlenmesin)
    window._pendingGrpOffers=_pend.filter(o=>o.from!==d.from);
    window._pendingGrpOffers.push(d);
    if(window._pendingGrpOffers.length===1){
      const gName=getDB().groups[d.groupId]?.name||d.groupId;
      $('callerName').innerText=`📞 ${d.from} — Grup: ${gName}`;
      window._offer={...d,isGroup:true};
      $('callModal').classList.remove('hidden');
    }
    return;
  }

  if(d.type==='grp_answer'&&d.to===ME.user_id){
    const gpc=groupCallPeers[d.from]?.pc;
    // [3.8.1] Yalnızca bizim teklifimize cevap bekleyen bağlantıya uygula (stable durumda hata veriyordu)
    if(gpc&&gpc.signalingState==='have-local-offer'){
      try{ await gpc.setRemoteDescription(new RTCSessionDescription(d.sdp)); }
      catch(e){ console.warn('[GRP] answer uygulanamadı:',e); return; }
      startCallTimer();
      // ── Bug fix: aktif ekran paylaşımı varsa yeni katılana hemen gönder ──
      if(screenOwner===ME.user_id){
        try{
          const vt=pc?.getSenders().find(s=>s.track&&s.track.kind==='video')?.track;
          const at=pc?.getSenders().find(s=>s.track&&s.track.kind==='audio'&&s.track.label?.includes('System'))?.track;
          if(vt){
            const vSnd=gpc.getSenders().find(s=>s.track&&s.track.kind==='video');
            if(vSnd) await vSnd.replaceTrack(vt);
            else gpc.addTrack(vt.clone());
            const scOffer=await gpc.createOffer({offerToReceiveVideo:true});
            await gpc.setLocalDescription(scOffer);
            await waitForIceGathering(gpc);
            broadcastRTC({type:'screen_offer',to:d.from,from:ME.user_id,sdp:gpc.localDescription,hasAudio:!!at});
          }
        }catch(e){console.warn('screen relay to new peer failed:',e);}
      }
    }
    return;
  }

  if(d.type==='grp_ice'&&d.to===ME.user_id){
    const gpc=groupCallPeers[d.from]?.pc;
    if(gpc&&gpc.remoteDescription){ try{await gpc.addIceCandidate(new RTCIceCandidate(d.cand));}catch(e){} }
    return;
  }

  if(d.type==='grp_end'&&d.to===ME.user_id){
    // Henüz kabul edilmemiş (çalan) teklif geri çekildi / reddedildi
    if(window._pendingGrpOffers&&window._pendingGrpOffers.length){
      window._pendingGrpOffers=window._pendingGrpOffers.filter(o=>o.from!==d.from);
      if(!window._pendingGrpOffers.length&&window._offer&&window._offer.isGroup){
        _stopCallNotif(); $('callModal').classList.add('hidden'); window._offer=null;
      }
    }
    // 🐛 [3.8.1] ASIL SPAM KAYNAĞI: arama bittikten sonra gelen (her üyeden 2'şer tane) grp_end'ler
    // callParticipants.size===0 görüp HER SEFERİNDE endCall("Grup araması sona erdi") çağırıyordu.
    if(!_isCallActive()) return;
    if(d.groupId&&(activeChatId||chatId)!==d.groupId) return;
    // 🔔 [3.8.1] Gerçekten bağlı olan biri aramadan çıktı → farklı bir ses (reddeden/hiç bağlanmamış için çalmaz)
    { const _px=groupCallPeers[d.from]&&groupCallPeers[d.from].pc;
      if(_px&&['connected','completed'].includes(_px.iceConnectionState)) playCallSfx('leave'); }
    callParticipants.delete(d.from);
    if(groupCallPeers[d.from]){
      // ── Ses sızıntısı fix: peer'ın audio element'ini durdur ──
      if(groupCallPeers[d.from]._audio){
        try{groupCallPeers[d.from]._audio.pause();groupCallPeers[d.from]._audio.srcObject=null;}catch(e){}
        groupCallPeers[d.from]._audio=null;
      }
      // ── Deafen/leak fix: GainNode bağlantısını kes ve AudioContext'i kapat ──
      if(groupCallPeers[d.from]._gainNode){
        try{groupCallPeers[d.from]._gainNode.disconnect();}catch(e){}
        groupCallPeers[d.from]._gainNode=null;
      }
      if(groupCallPeers[d.from]._gac){
        try{groupCallPeers[d.from]._gac.close();}catch(e){}
        groupCallPeers[d.from]._gac=null;
      }
      try{groupCallPeers[d.from].pc.close();}catch(e){}
      const rv=$('remoteVideo');
      if(rv.srcObject && groupCallPeers[d.from].stream &&
         rv.srcObject.id===groupCallPeers[d.from].stream.id){
        rv.pause(); rv.srcObject=null; rv.classList.add('hidden');
        $('audioPh').classList.remove('hidden');
        for(const [, peer] of Object.entries(groupCallPeers)){
          if(peer.stream && peer.stream.getVideoTracks().length>0){
            rv.srcObject=peer.stream; rv.classList.remove('hidden');
            $('audioPh').classList.add('hidden'); break;
          }
        }
      }
      delete groupCallPeers[d.from];
    }
    delete peerCallStates[d.from];
    updateParticipantsGrid();
    if(callParticipants.size===0){
      const dur=$('callTime').innerText;
      const durOk=dur&&dur!=='Hazırlanıyor...'&&dur!=='ICE hazırlanıyor...'&&dur!=='Bağlanıyor...'&&dur!=='00:00';
      endCall(`📞 Grup araması sona erdi${durOk?' · Süre: '+dur:''}`);
    } else {
      showToast('Arama',`${d.from} aramadan ayrıldı.`);
    }
    return;
  }

  if(d.type==='group_update'){
    const db=getDB();
    const g=db.groups[d.groupId];
    if(g){
      // 🛡️ [YENİ-SEC] `from` alanı, paketi GERÇEKTEN kimin şifrelediğine
      // kriptografik olarak bağlı değilse (yani paylaşılan/herkese açık
      // bootstrap anahtarıyla çözüldüyse — bkz. aesDecrypt, _isE2E bayrağı)
      // aşağıdaki admin kontrolü tamamen anlamsız hale gelir: HERHANGİ bir
      // uygulama kullanıcısı `from` alanına gerçek bir admin'in adını
      // yazarak bu kontrolü atlatabilir. Bu yüzden yetki-taşıyan bu paket
      // e2e ile kimliklendirilmemişse baştan reddediliyor.
      if(!d._isE2E){
        console.warn('[SEC] e2e-doğrulanmamış group_update reddedildi (bootstrap anahtarıyla "from" güvenilemez):', d.from, 'groupId=', d.groupId);
        return;
      }
      // 🛡️ [SAST-1 FIX] Yetki kontrolü: önceden hiç yoktu — herhangi bir
      // üye (veya groupId'yi bilen biri) sahte group_update göndererek
      // kendini admin yapabiliyor, başkalarını üyelikten/yöneticilikten
      // düşürebiliyordu. Artık gönderenin (d.from) ALICININ KENDİ yerel
      // admin kaydında olması gerekiyor — TEK istisna: bir üyenin sadece
      // kendini üye listesinden çıkarması (gruptan ayrılma, admin gerekmez).
      const groupAdmins=g.admins||(g.admin?[g.admin]:[]);
      const isAdmin=groupAdmins.includes(d.from);
      const isSelfLeave=!isAdmin && d.members && !d.admins && !d.name && !d.avatar && !d.newAdmin
        && _isValidSelfLeave(g.members, d.members, d.from);
      if(!isAdmin && !isSelfLeave){
        console.warn('[SEC] Yetkisiz group_update reddedildi:', d.from, 'groupId=', d.groupId);
        return;
      }
      const oldName=g.name;
      if(d.name)g.name=d.name;
      if(d.avatar)g.avatar=d.avatar;
      if(d.members)g.members=d.members;
      if(d.admins)g.admins=d.admins;
      if(d.newAdmin){
        if(!g.admins)g.admins=[];
        if(!g.admins.includes(d.newAdmin))g.admins.push(d.newAdmin);
      }
      // 🛡️ [HIGH-05] Grup güncelleme içerikleri escape ediliyor — Stored XSS önlendi
      if(d.name&&d.name!==oldName){
        const k='g_'+d.groupId;
        if(!db.messages[k])db.messages[k]=[];
        db.messages[k].push({sys:true,text:`✏️ ${escHtml(d.from)} grup adını "${escHtml(oldName)}" → "${escHtml(d.name)}" olarak değiştirdi.`,time:gt()});
        if(chatId===d.groupId)renderChat();
      }
      saveDB(db);
      updateUI();
      if(chatId===d.groupId){
        if(d.name) $('chatName').innerText=d.name;
        // 🛡️ [HIGH-06] Grup avatar dogrulaması — setAvatarEl ile güvenli render
        if(d.avatar){ setAvatarEl($('chatAv'), d.avatar, d.groupId.charAt(0).toUpperCase()); }
        if(d.members) $('chatSub').innerText=`${d.members.length} Üye`;
      }
      if(d.newAdmin===ME.user_id)showToast('Yönetici Oldun!','Artık bu grubun yöneticisisin.');
      if($('groupDetailPanel').classList.contains('open'))openGroupDetail(d.groupId);
    }
    return;
  }

  if(d.type==='group_kick'&&d.to===ME.user_id){
    const db=getDB();
    const g=db.groups[d.groupId];
    if(g){
      // 🛡️ [YENİ-SEC] group_update'teki ile aynı gerekçe — admin kontrolü
      // `from` alanının kriptografik olarak kimliklendirilmiş olmasını
      // gerektirir, yoksa herkes "adminmiş" gibi davranıp grubu sildirebilir.
      if(!d._isE2E){
        console.warn('[SEC] e2e-doğrulanmamış group_kick reddedildi:', d.from, 'groupId=', d.groupId);
        return;
      }
      // 🛡️ [SAST-1 FIX] Yetki kontrolü: önceden hiç yoktu — herhangi bir
      // üye (hatta groupId'yi bilen, üye olmayan biri) sahte group_kick
      // göndererek grubu yerel DB'den sildirebiliyordu. Artık gönderen
      // gerçekten admin değilse hiçbir şey yapılmaz.
      const groupAdmins=g.admins||(g.admin?[g.admin]:[]);
      if(!groupAdmins.includes(d.from)){
        console.warn('[SEC] Yetkisiz group_kick reddedildi:', d.from, 'groupId=', d.groupId);
        return;
      }
      delete db.groups[d.groupId];
      delete db.messages['g_'+d.groupId];
      saveDB(db);
    } else {
      return; // grup zaten yoksa kovulma efektlerini (toast vb.) tetiklemeye gerek yok
    }
    // ── Bug fix: aktif grup aramasındaysa aramayı bitir ──
    const inGroupCall=!$('callUI').classList.contains('hidden')&&
      (activeChatId===d.groupId||chatId===d.groupId)&&chatType==='group';
    if(inGroupCall){
      // Diğer katılımcılara grp_end gönder
      Object.keys(groupCallPeers).forEach(m=>{
        broadcast({type:'grp_end',to:m,from:ME.user_id,groupId:d.groupId});
      });
      endCall('Gruptan çıkarıldınız — arama sonlandı.');
    }
    if(chatId===d.groupId){chatId=null;chatType=null;$('emptyState').classList.remove('hidden');}
    if($('groupDetailPanel').classList.contains('open'))closeGroupDetail();
    updateUI();
    showToast('Gruptan Çıkarıldın',`${d.from} sizi "${d.groupName}" grubundan çıkardı.`);
    return;
  }
};

// ── ICE BAĞLANTI DURUMU İZLEYİCİSİ ──────────────────────────────
// connectionState: iceConnectionState'den daha güvenilir, ayrıca dinlenir
function handleConnectionState(peerConnection, targetUser){
  if(peerConnection!==pc) return; // [3.8.1] eski/yetim bağlantının gecikmiş olayı
  const s = peerConnection.connectionState;
  console.log(`[CONN] [${targetUser}]: connectionState=${s}`);
  if(s === 'connected'){
    // ICE restart recovery timer varsa temizle — bağlantı kuruldu
    if(peerConnection._iceRestartTimer){
      clearTimeout(peerConnection._iceRestartTimer);
      peerConnection._iceRestartTimer = null;
    }
    // ice handler'ı tetikle — timer başlasın
    handleIceState(peerConnection, targetUser);
  }
  if(s === 'disconnected'){
    // 'disconnected' geçici olabilir — 6sn bekle, düzelmezse failed gibi işle
    if(!peerConnection._disconnectTimer){
      peerConnection._disconnectTimer = setTimeout(()=>{
        peerConnection._disconnectTimer = null;
        if(peerConnection.connectionState === 'disconnected' ||
           peerConnection.connectionState === 'failed'){
          handleConnectionState(peerConnection, targetUser);
        }
      }, 6000);
    }
  }
  if(s === 'connected' || s === 'closed'){
    // disconnected timer'ı temizle
    if(peerConnection._disconnectTimer){
      clearTimeout(peerConnection._disconnectTimer);
      peerConnection._disconnectTimer = null;
    }
  }
  if(s === 'failed'){
    const el=$('callTime');
    // ICE restart: bir kez dene
    if(!peerConnection._iceRestartDone){
      peerConnection._iceRestartDone = true;
      if(el) el.innerText = 'ICE yeniden bağlanıyor...';
      console.warn('[ICE] Restart deneniyor:', targetUser);
      try{ peerConnection.restartIce(); }catch(e){}
      // Caller tarafı yeni offer gönder
      if(peerConnection._isCallerSide){
        (async()=>{
          try{
            const offer = await peerConnection.createOffer({iceRestart:true});
            await peerConnection.setLocalDescription(offer);
            broadcastRTC({type:'rtc_offer',to:targetUser,from:ME.user_id,sdp:peerConnection.localDescription,iceRestart:true});
          }catch(e){ endCall('❌ Bağlantı kurulamadı.'); }
        })();
      }
      // [FIX] Callee tarafı: caller'dan restart offer bekleniyor.
      // Ama offer hiç gelmezse sonsuza kadar beklemez — 12sn timeout.
      peerConnection._iceRestartTimer = setTimeout(()=>{
        peerConnection._iceRestartTimer = null;
        if(peerConnection.connectionState !== 'connected' &&
           peerConnection.connectionState !== 'closed'){
          endCall('❌ Bağlantı yeniden kurulamadı (zaman aşımı).');
        }
      }, 12000);
    } else {
      // İkinci kez failed — restart da işe yaramadı
      if(peerConnection._iceRestartTimer){
        clearTimeout(peerConnection._iceRestartTimer);
        peerConnection._iceRestartTimer = null;
      }
      endCall('❌ Bağlantı başarısız (ICE restart sonrası).');
    }
  }
}

function handleIceState(peerConnection, targetUser){
  // 🐛 [3.8.1] Değiştirilmiş/kapatılmış eski bağlantıların gecikmiş olayları (özellikle 5 sn'lik
  // "disconnected" zamanlayıcısı) yeni sağlıklı bağlantıyı kapatıyor ya da tüm aramayı bitirip
  // art arda "bağlantı kesildi" mesajı yazıyordu. Yalnızca güncel bağlantıyı dikkate al.
  if(peerConnection!==pc && !(groupCallPeers[targetUser]&&groupCallPeers[targetUser].pc===peerConnection)) return;
  const s=peerConnection.iceConnectionState;
  console.log(`ICE [${targetUser}]: iceState=${s}`);
  const el=$('callTime');
  if(s==='connected'||s==='completed'){
    console.log('✅ Bağlantı kuruldu:',targetUser);
    _hideRinging(); // Çaldırma ekranını kapat — bağlantı kuruldu
    // 🔔 [3.8.1] Aramaya biri katıldı → ses (ICE yeniden bağlanmalarında tekrar çalmasın)
    if(groupCallPeers[targetUser]&&groupCallPeers[targetUser].pc===peerConnection&&!peerConnection._joinSnd){
      peerConnection._joinSnd=true; playCallSfx('join');
    }
    // [FIX] Timer koşulu genişletildi: 'ICE yeniden bağlanıyor...' durumundan da geçmeli
    // Eski: sadece 'Bağlanıyor...' veya 'ICE hazırlanıyor...' için çalışıyordu
    if(callIv===null) startCallTimer();
    // ICE restart sonrası AudioContext suspended kalmış olabilir — resume et
    if(window._remoteGac && window._remoteGac.state === 'suspended'){
      window._remoteGac.resume().catch(()=>{});
    }
  } else if(s==='failed'){
    console.error('❌ ICE başarısız:',targetUser);
    showToast('Bağlantı Hatası','ICE başarısız — yeniden bağlanılıyor...');
    if(el) el.innerText='⚠️ ICE başarısız';
    // Donmuş video sorununu engelle
    const rv=$('remoteVideo');
    rv.pause(); rv.srcObject=null; rv.classList.add('hidden');
    $('audioPh').classList.remove('hidden');
    // Grup aramada sadece bu peer'ı sil
    // DM'de: endCall burada ÇAĞRILMAZ — handleConnectionState ICE restart + timeout'u yönetir.
    // (iceConnectionState ve connectionState 'failed' neredeyse aynı anda ateşlenir;
    //  handleIceState hemen endCall yapsa handleConnectionState'in restart şansı kalmaz)
    if(groupCallPeers[targetUser]){
      callParticipants.delete(targetUser);
      try{groupCallPeers[targetUser].pc.close();}catch(e){}
      delete groupCallPeers[targetUser];
      updateParticipantsGrid();
    }
    // DM: handleConnectionState 'failed' → ICE restart → 12sn timeout → endCall
  } else if(s==='disconnected'){
    if(el) el.innerText='⚠️ Bağlantı kesildi';
    // 5sn sonra hâlâ disconnected ise temizle
    setTimeout(()=>{
      if(peerConnection.iceConnectionState==='disconnected'||peerConnection.iceConnectionState==='failed'){
        // Video donmasını engelle
        const rv=$('remoteVideo');
        rv.pause(); rv.srcObject=null; rv.classList.add('hidden');
        $('audioPh').classList.remove('hidden');
        if(groupCallPeers[targetUser]&&groupCallPeers[targetUser].pc===peerConnection){
          callParticipants.delete(targetUser);
          try{groupCallPeers[targetUser].pc.close();}catch(e){}
          delete groupCallPeers[targetUser];
          updateParticipantsGrid();
          playCallSfx('leave');
          showToast('Arama',`${targetUser} bağlantısı kesildi.`);
        } else if(peerConnection===pc && _isCallActive()){
          endCall(`⚠️ ${targetUser} ile bağlantı kesildi.`);
        }
      }
    },5000);
  } else if(s==='closed'){
    // Donmuş video temizle
    const rv=$('remoteVideo');
    rv.pause(); rv.srcObject=null; rv.classList.add('hidden');
    $('audioPh').classList.remove('hidden');
  }
}

async function _joinGroupPeer(d){
  if(!ls){
    try{ await _ensureLs(); }
    catch(e){return;}
  }
  if(!ls) return; // bu arada arama bitmiş
  if(groupCallPeers[d.from]){ try{groupCallPeers[d.from].pc.close();}catch(e){} }
  const gpc=new RTCPeerConnection(rtcCfg);
  groupCallPeers[d.from]={pc:gpc,stream:null,t0:Date.now()};
  ls.getTracks().forEach(t=>gpc.addTrack(t,ls));
  gpc.onicecandidate=()=>{};
  gpc.ontrack=e=>{
    if(e.track.kind==='video'){ _handleRemoteVideoTrack(d.from, e); return; }
    const s=(e.streams&&e.streams[0])||new MediaStream([e.track]);
    // Zaten ses akışı varsa (örn. ekran paylaşımı sistem sesi) sesi bozma
    if(groupCallPeers[d.from]&&groupCallPeers[d.from]._audio){
      try{const _sa=new Audio();_sa.srcObject=new MediaStream([e.track]);_sa.play().catch(()=>{});}catch(_){}
      return;
    }
    groupCallPeers[d.from].stream=s;
    // ── Bug fix: sağır moddayken yeni kişinin sesini hemen kapat ──
    if(isDeafened){
      s.getAudioTracks().forEach(t=>{t.enabled=false;});
    }
    {
      const a=new Audio(); a.srcObject=s;
      if(isDeafened) a.muted=true;
      // [FIX] play() hatasını yakala; autoplay engeli varsa muted ile başlat
      a.play().catch(err=>{
        console.error('[AUDIO][JOIN] play() engellendi:', err);
        a.muted=true;
        a.play().then(()=>{ if(!isDeafened) a.muted=false; }).catch(()=>{});
      });
      groupCallPeers[d.from]._audio=a;
      // GainNode — 0-150% ses kontrolü
      let joinGainOk=false;
      try{
        const _gac=new(window.AudioContext||window.webkitAudioContext)();
        // [FIX] AudioContext suspended başlayabilir — HEMEN resume et
        _gac.resume().catch(()=>{});
        const _src=_gac.createMediaStreamSource(s);
        const _gn=_gac.createGain();
        const _vol=peerVolumes[d.from]!==undefined?peerVolumes[d.from]:100;
        _gn.gain.value=isDeafened?0:(_vol/100);
        _src.connect(_gn); _gn.connect(_gac.destination);
        groupCallPeers[d.from]._gainNode=_gn;
        groupCallPeers[d.from]._gac=_gac;
        a.volume=0; // GainNode çalışıyor — double routing önlemi
        joinGainOk=true;
      }catch(e){ joinGainOk=false; }
      if(!joinGainOk){ a.volume=1; }
      setTimeout(()=>_startSpeakDetect(d.from, a, false), 500);
    }
  };
  gpc.oniceconnectionstatechange=()=>handleIceState(gpc,d.from);
  await gpc.setRemoteDescription(new RTCSessionDescription(d.sdp));
  const ans=await gpc.createAnswer();
  await gpc.setLocalDescription(ans);
  await waitForIceGathering(gpc);
  if(groupCallPeers[d.from]?.pc!==gpc){ try{gpc.close();}catch(e){} return; } // bu arada değişti/bitti
  broadcastRTC({type:'grp_answer',to:d.from,from:ME.user_id,groupId:d.groupId,sdp:gpc.localDescription});
  callParticipants.add(d.from);
  updateParticipantsGrid();
  if(callIv===null) startCallTimer();
  // 🐛 [3.8.1] Katılan (teklifi kabul eden) taraf aramada olduğunu hiç yayınlamıyordu (yayın sadece
  // aramayı başlatanda vardı) → diğer katılımcılar birbirini bulamıyor, 3. kişi kimseyi duyamıyordu.
  if(!window._grpCallBcastIv){
    _broadcastGroupCallActive();
    window._grpCallBcastIv=setInterval(_broadcastGroupCallActive, 8000);
  }
}

// ── ÇALDIRMA Ekranı ─────────────────────────────────
function _showRinging(targetUser){
  const ru=$('callRingUI');
  if(!ru) return;
  $('ringName').textContent=targetUser;
  // Avatar
  const db=getDB();
  const udata=db.users?.[targetUser?.toLowerCase()];
  const rav=$('ringAv');
  if(rav){
    if(udata?.avatar){
      rav.innerHTML='';
      const img=document.createElement('img');
      img.src=udata.avatar;img.alt='';
      rav.appendChild(img);
    } else {
      rav.innerHTML='';
      rav.textContent=(udata?.displayName||targetUser||'?').charAt(0).toUpperCase();
    }
  }
  ru.classList.add('show');
}

function _hideRinging(){
  const ru=$('callRingUI');
  if(ru) ru.classList.remove('show');
}

window.cancelOutgoingRing=()=>{
  _hideRinging();
  _stopMicStream(); // 🔒 Mikrofonu kapat
  if(chatId) broadcast({type:'rtc_end',to:chatId,from:ME.user_id});
  endCall('Arama iptal edildi.');
};

// ── SOHBET İÇİ ARAMA BANNER — Aktif grup araması ──────────────────
function updateChatCallBanner(groupId){
  const banner=$('chatCallBanner');
  if(!banner) return;
  if(!groupId){
    banner.classList.add('hidden');
    banner.style.display='none';
    return;
  }
  const call=activeGroupCalls[groupId];
  if(!call||!call.members||call.members.length===0){
    banner.classList.add('hidden');
    banner.style.display='none';
    return;
  }
  // Kendi kendine arama yapıyorsa (callUI açıksa) banner gösterme — callBtn'den "Aramaya Dön" ile gidilir
  const myCallOngoing=!$('callUI').classList.contains('hidden')&&(activeChatId===groupId||chatId===groupId);
  if(myCallOngoing){
    banner.classList.add('hidden');
    banner.style.display='none';
    return;
  }
  // Katılımcıları göster
  const parts=$('chatCallParticipants');
  if(parts){
    const me=ME?ME.user_id:'';
    const others=call.members.filter(m=>m!==me);
    const total=call.members.length;
    parts.textContent=others.slice(0,3).join(', ')+(others.length>3?` +${others.length-3} kişi`:'')+` · ${total} kişi aktif`;
  }
  banner.classList.remove('hidden');
  banner.style.display='flex';
}
