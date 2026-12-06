/* ================================================================
 OpenChat — mikrofon, ses işleme zinciri, izinler ve ekran uyanık tutma
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// Mevcut mikrofon + kamera izin durumunu Permission API ile sorgula
async function _queryMediaPermStates(){
  let mic='prompt', cam='prompt';
  try{ const p=await navigator.permissions.query({name:'microphone'}); mic=p.state; p.onchange=()=>{mic=p.state;}; }catch(e){}
  try{ const p=await navigator.permissions.query({name:'camera'});     cam=p.state; p.onchange=()=>{cam=p.state;}; }catch(e){}
  return {mic, cam};
}

// Giriş sonrası çağrılır — modal ile açıkla, sonra izin iste
async function _requestMediaPermissionsOnLogin(){
  if(!navigator.mediaDevices?.getUserMedia) return;

  const {mic, cam} = await _queryMediaPermStates();

  // İkisi de zaten verilmişse atla
  if(mic==='granted' && cam==='granted') return;

  const overlay=document.createElement('div');
  overlay.id='_mediaPermModal';
  overlay.style.cssText='position:fixed;inset:0;z-index:10001;background:rgba(15,23,42,.88);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(10px)';

  const bothDenied = mic==='denied' && cam==='denied';
  const micDenied  = mic==='denied';
  const camDenied  = cam==='denied';

  if(bothDenied){
    overlay.innerHTML=`
      <div style="background:var(--panel);border-radius:20px;padding:28px 24px;max-width:360px;width:92%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5);border:1px solid var(--border);animation:modalIn .25s cubic-bezier(.34,1.56,.64,1) both">
        <div style="font-size:48px;margin-bottom:12px">🎤📷</div>
        <h3 style="margin:0 0 8px;color:var(--text);font-size:18px;font-weight:700">İzinler Engelli</h3>
        <p style="color:var(--muted);font-size:13px;line-height:1.6;margin:0 0 12px">
          Mikrofon ve kamera izni daha önce reddedildi. Aramaları kullanmak için tarayıcı ayarlarından izin ver.
        </p>
        <div style="background:rgba(59,130,246,.1);border:1px solid rgba(59,130,246,.25);border-radius:10px;padding:10px 14px;font-size:12px;color:var(--text);margin:0 0 20px;text-align:left;line-height:1.7">
          🔒 Adres çubuğuna dokun / kilit ikonuna tıkla<br>→ <strong>Site Ayarları</strong> veya <strong>İzinler</strong><br>→ Mikrofon ve Kamera → <strong>İzin Ver</strong>
        </div>
        <button id="_mpClose" style="width:100%;padding:13px;border-radius:12px;background:var(--primary);color:#fff;border:none;font-weight:700;font-size:14px;cursor:pointer">Tamam, Anlıyorum</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#_mpClose').onclick=()=>overlay.remove();
    return;
  }

  const denied = micDenied ? '🎤 Mikrofon' : (camDenied ? '📷 Kamera' : '');
  const deniedNote = denied ? `<p style="background:rgba(237,66,69,.08);border:1px solid rgba(237,66,69,.2);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--danger);margin:0 0 12px;text-align:left">
    ⚠️ ${denied} izni daha önce reddedildi — tarayıcı ayarlarından açman gerekebilir.
  </p>` : '';

  overlay.innerHTML=`
    <div style="background:var(--panel);border-radius:20px;padding:28px 24px;max-width:360px;width:92%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5);border:1px solid var(--border);animation:modalIn .25s cubic-bezier(.34,1.56,.64,1) both">
      <div style="font-size:48px;margin-bottom:12px">🎤📷</div>
      <h3 style="margin:0 0 8px;color:var(--text);font-size:18px;font-weight:700">Arama İzinleri</h3>
      <p style="color:var(--muted);font-size:13px;line-height:1.6;margin:0 0 10px">
        Sesli ve görüntülü aramaları kullanmak için <strong style="color:var(--text)">mikrofon ve kamera</strong> iznine ihtiyaç var.
      </p>
      ${deniedNote}
      <p style="color:var(--muted);font-size:12px;margin:0 0 20px">İzin verdiğinde mikrofon ve kamera sadece <strong style="color:var(--text)">arama sırasında</strong> açılır.</p>
      <div style="display:flex;gap:10px">
        <button id="_mpSkip" style="flex:1;padding:12px;border-radius:12px;background:var(--input-bg);color:var(--muted);border:1px solid var(--border);font-size:13px;cursor:pointer">Şimdi Değil</button>
        <button id="_mpAllow" style="flex:1;padding:12px;border-radius:12px;background:var(--primary);color:#fff;border:none;font-weight:700;font-size:13px;cursor:pointer">İzin Ver</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  await new Promise(resolve=>{
    overlay.querySelector('#_mpSkip').onclick=()=>{ overlay.remove(); resolve(); };
    overlay.querySelector('#_mpAllow').onclick=async()=>{
      overlay.remove();
      try{
        // Mikrofon
        if(mic!=='denied'){
          const ms=await navigator.mediaDevices.getUserMedia({audio:true, video:(cam!=='denied')});
          ms.getTracks().forEach(t=>t.stop());
          showToast('İzinler Verildi','✅ Mikrofon ve kamera hazır. Artık arayabilirsin.');
        }
      }catch(e){
        if(e.name==='NotAllowedError') showToast('İzin Reddedildi','Aramalar için tarayıcı ayarlarından izin verebilirsin.');
      }
      resolve();
    };
  });
}

// Arama başlamadan önce mikrofon iznini kontrol et.
// Reddedilmişse kullanıcıya kılavuz modal göster, false döner → arama iptal.
// 'prompt' veya 'granted' ise true döner → arama devam eder.
async function _ensureMicPermForCall(){
  let micState='prompt';
  try{
    const p=await navigator.permissions.query({name:'microphone'});
    micState=p.state;
  }catch(e){ return true; } // Permissions API yok — getUserMedia'ya bırak

  if(micState==='granted') return true;

  if(micState==='denied'){
    await new Promise(resolve=>{
      const overlay=document.createElement('div');
      overlay.style.cssText='position:fixed;inset:0;z-index:10001;background:rgba(15,23,42,.88);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(10px)';
      overlay.innerHTML=`
        <div style="background:var(--panel);border-radius:20px;padding:28px 24px;max-width:360px;width:92%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5);border:1px solid var(--border);animation:modalIn .25s cubic-bezier(.34,1.56,.64,1) both">
          <div style="font-size:48px;margin-bottom:12px">🎤🚫</div>
          <h3 style="margin:0 0 8px;color:var(--text);font-size:18px;font-weight:700">Mikrofon İzni Gerekli</h3>
          <p style="color:var(--muted);font-size:13px;line-height:1.6;margin:0 0 12px">
            Arama yapabilmek için mikrofon iznini tarayıcı ayarlarından açman gerekiyor.
          </p>
          <div style="background:rgba(59,130,246,.1);border:1px solid rgba(59,130,246,.25);border-radius:10px;padding:10px 14px;font-size:12px;color:var(--text);margin:0 0 20px;text-align:left;line-height:1.8">
            🔒 Adres çubuğuna dokun / kilit ikonuna tıkla<br>
            → <strong>Site Ayarları</strong> / <strong>İzinler</strong><br>
            → Mikrofon → <strong>İzin Ver</strong><br>
            → Sayfayı yenile
          </div>
          <button id="_mdOk" style="width:100%;padding:13px;border-radius:12px;background:var(--primary);color:#fff;border:none;font-weight:700;font-size:14px;cursor:pointer">Tamam</button>
        </div>`;
      document.body.appendChild(overlay);
      overlay.querySelector('#_mdOk').onclick=()=>{ overlay.remove(); resolve(); };
    });
    return false;
  }

  // 'prompt' — izin henüz sorulmadı; getUserMedia sorguya gönderir, devam et
  return true;
}

let _wakeLock=null;
let _wakeLockListening=false;

async function _acquireWakeLock(){
  if(!('wakeLock' in navigator)) return;
  try{
    _wakeLock=await navigator.wakeLock.request('screen');
    // Sayfa görünür olunca yenile. [3.8.2] Dinleyici yalnızca BİR kez eklenir (her aramada
    // yenisi ekleniyordu ve birikiyordu).
    if(!_wakeLockListening){
      _wakeLockListening=true;
      document.addEventListener('visibilitychange',async()=>{
        if(_wakeLock!==null&&document.visibilityState==='visible'){
          try{_wakeLock=await navigator.wakeLock.request('screen');}catch(e){}
        }
      },{once:false});
    }
  }catch(e){}
}

async function _releaseWakeLock(){
  if(_wakeLock){try{await _wakeLock.release();}catch(e){} _wakeLock=null;}
}

let audioCtx=null;

let noiseGateNode=null;

let vadInstance=null;

let vadGainNode=null;

let muteGainNode=null;

let processedStream=null;

let _rnnoiseWorkletLoaded = false; // referans bütünlüğü için

// AudioContext KALDIRILDI — muteGainNode yerine track.enabled kullanılıyor.
// buildAudioChain artık sadece stream'i olduğu gibi döndürür.
async function buildAudioChain(rawStream){
  // AudioContext zinciri KALDIRILDI — re-encoding yok, cızırtı yok
  // muteGainNode stub — geriye dönük kod için
  muteGainNode = { gain:{ value:1, setValueAtTime:()=>{} } };
  processedStream = rawStream;
  return rawStream;
}

// Ham mikrofon stream'i al — native NS açık, re-encoding YOK
async function getRawMicStream(){
  const micId = $('micSelect')?.value;
  const audioConstraints = {
    echoCancellation:    true,
    noiseSuppression:    noiseEnabled,
    autoGainControl:     true,
    sampleRate:          {ideal: 48000},
    channelCount:        1,
    googNoiseSuppression:  noiseEnabled,
    googNoiseSuppression2: noiseEnabled,
    googHighpassFilter:    noiseEnabled,
    googEchoCancellation:  true,
    googAutoGainControl:   true,
    googAutoGainControl2:  false,
    googAudioMirroring:    false,
  };
  // deviceId — ideal kullan, exact değil (bulunamazsa başarısız olmaz)
  if(micId && micId !== '') audioConstraints.deviceId = {ideal: micId};

  try{
    return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
  }catch(e){
    // Kısıtlar reddedildiyse sade izinle tekrar dene
    console.warn('[MIC] Gelişmiş kısıtlar başarısız, sade istekle tekrar deneniyor:', e.name);
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
}

// WebRTC'ye gidecek işlenmiş stream'i döndür
// Kalıcı ham stream — bir kez izin, hep kullan
let _persistentRawStream=null;

async function getMicStream(){
  // Zaten canlı bir stream varsa yeniden kullan — gereksiz izin isteme
  if(_persistentRawStream && _persistentRawStream.getAudioTracks().some(t=>t.readyState==='live')){
    return await buildAudioChain(_persistentRawStream);
  }
  // Eskiyi temizle
  if(_persistentRawStream){
    _persistentRawStream.getAudioTracks().forEach(t=>{ try{t.stop();}catch(e){} });
    _persistentRawStream=null;
  }
  _persistentRawStream=await getRawMicStream();
  return await buildAudioChain(_persistentRawStream);
}

// Mikrofonu tamamen kapat — arama bitince çağrılır
function _stopMicStream(){
  if(_persistentRawStream){
    _persistentRawStream.getAudioTracks().forEach(t=>{ try{t.stop();}catch(e){} });
    _persistentRawStream=null;
    console.log('🔒 Mikrofon KAPATILDI (arama bitti)');
  }
}

// prewarmMic artık kullanılmıyor — mikrofon önceden açılmaz
function prewarmMic(){ /* 🔒 Devre dışı — güvenlik */ }

// ── MİKROFON / CİHAZ YÖNETİMİ ───────────────────────────────────
async function loadDevices(){
  try{
    // Cihaz listesi — sadece enumerate et, stream açma
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter(d=>d.kind==='audioinput');
    const spks = devices.filter(d=>d.kind==='audiooutput');

    const micSel=$('micSelect');
    const spkSel=$('spkSelect');
    if(micSel) micSel.innerHTML=mics.map((d,i)=>`<option value="${d.deviceId}">🎤 ${d.label||'Mikrofon '+(i+1)}</option>`).join('');
    if(spkSel) spkSel.innerHTML=spks.length
      ? spks.map((d,i)=>`<option value="${d.deviceId}">🔊 ${d.label||'Hoparlör '+(i+1)}</option>`).join('')
      : '<option value="">🔊 Varsayılan Hoparlör</option>';

    if(micSel) micSel.onchange=()=>{ if(ls) restartMicWithSettings(); };
    if(spkSel) spkSel.onchange=()=>{
      document.querySelectorAll('audio').forEach(a=>{ if(a.setSinkId) a.setSinkId(spkSel.value).catch(()=>{}); });
      const vid=$('remoteVideo');
      if(vid&&vid.setSinkId) vid.setSinkId(spkSel.value).catch(()=>{});
    };
    // ProNoise her zaman aktif — toggle yok
  }catch(e){ console.warn('Cihaz listesi alınamadı:',e); }
}

// Mikrofon restart — cihaz veya NS ayarı değişince
async function restartMicWithSettings(){
  if(!ls||!_persistentRawStream) return;
  try{
    // Önce applyConstraints ile mevcut track'i güncellemeyi dene (kesintisiz)
    const track=_persistentRawStream?.getAudioTracks()[0];
    if(track&&track.readyState==='live'){
      try{
        await track.applyConstraints({
          noiseSuppression:    noiseEnabled,
          echoCancellation:    true,
          autoGainControl:     true,
          googNoiseSuppression:  noiseEnabled,
          googNoiseSuppression2: noiseEnabled,
          googHighpassFilter:    noiseEnabled,
          googEchoCancellation:  true,
          googAutoGainControl:   true,
        });
        // Track güncel — sender'ları güncelle
        if(pc){ const s=pc.getSenders().find(s=>s.track?.kind==='audio'); if(s) await s.replaceTrack(track); }
        for(const {pc:gpc} of Object.values(groupCallPeers)){
          const s=gpc.getSenders().find(s=>s.track?.kind==='audio');
          if(s) await s.replaceTrack(track.clone());
        }
        track.enabled=!isMuted;
        return;
      }catch(e){ /* applyConstraints başarısız — yeni stream al */ }
    }
    // Fallback: yeni stream
    const rawStream=await getRawMicStream();
    _persistentRawStream=rawStream;
    const newTrack=rawStream.getAudioTracks()[0];
    if(!newTrack) return;
    newTrack.enabled=!isMuted;
    if(pc){ const s=pc.getSenders().find(s=>s.track?.kind==='audio'); if(s) await s.replaceTrack(newTrack); }
    for(const {pc:gpc} of Object.values(groupCallPeers)){
      const s=gpc.getSenders().find(s=>s.track?.kind==='audio');
      if(s) await s.replaceTrack(newTrack.clone());
    }
    ls=rawStream;
    processedStream=rawStream;
  }catch(e){ console.warn('restartMicWithSettings:', e); }
}

// ProNoise [Beta] — her zaman aktif, toggle kaldırıldı
const noiseEnabled = true;

// Ham mikrofon stream'i al — kademeli fallback zinciri
async function getRawMicStream(){
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    throw new Error('Bu tarayıcı/bağlantı mikrofonu desteklemiyor (HTTPS gerekli olabilir).');
  }
  const micId = $('micSelect')?.value;

  // 1. Deneme: tam kısıtlar
  try{
    const constraints = {
      audio: {
        echoCancellation:   true,
        noiseSuppression:   noiseEnabled,
        autoGainControl:    true,
        sampleRate:         {ideal: 48000},
        channelCount:       1,
      },
      video: false
    };
    if(micId && micId !== '') constraints.audio.deviceId = {ideal: micId};
    return await navigator.mediaDevices.getUserMedia(constraints);
  }catch(e1){
    // 2. Deneme: sadece temel kısıtlar
    try{
      return await navigator.mediaDevices.getUserMedia({ audio: {echoCancellation:true, noiseSuppression:true, autoGainControl:true}, video: false });
    }catch(e2){
      // 3. Deneme: kısıtsız — sadece izin iste
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
  }
}
