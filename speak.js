/* ================================================================
 OpenChat — konuşma algılama, katılımcı ses seviyesi ve ses bağlamı canlı tutma
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// Her peer için ses seviyesi (0-200, default 100 = %100)
const peerVolumes={};

// Her peer için analyser + interval
const _speakAnalysers={};

let _speakInterval=null;

// Kendi mikrofon analyser'ı
let _selfAnalyser=null;

// Belirli bir audio stream için konuşma algılama başlat
let _speakAudioCtx=null; // speaking detection için ayrı AudioContext

function _getSpeakCtx(){
  if(!_speakAudioCtx||_speakAudioCtx.state==='closed'){
    _speakAudioCtx=new(window.AudioContext||window.webkitAudioContext)({sampleRate:48000,latencyHint:'playback'});
  }
  if(_speakAudioCtx.state==='suspended') _speakAudioCtx.resume().catch(()=>{});
  return _speakAudioCtx;
}

function _startSpeakDetect(user_id, audioEl, isSelf){
  if(isSelf){
    // ls hazır olana kadar retry — startCallUI timeout'u ile race condition olabilir
    const _tryConnect=()=>{
      const stream=ls||_persistentRawStream;
      if(!stream){ setTimeout(_tryConnect, 300); return; }
      try{
        const ac=_getSpeakCtx();
        const analyser=ac.createAnalyser();
        analyser.fftSize=1024;
        analyser.smoothingTimeConstant=0.6;
        const src=ac.createMediaStreamSource(stream);
        src.connect(analyser);
        _selfAnalyser=analyser;
      }catch(e){ setTimeout(_tryConnect, 500); }
    };
    _tryConnect();
    return;
  }
  // Karşı taraf — peer'ın kendi _gac'ını kullan (robot ses önlemi: aynı stream'e iki ctx bağlama)
  try{
    const peer=groupCallPeers[user_id];
    const stream=audioEl?.srcObject || peer?.stream;
    if(!stream) return;
    // Private call için window._remoteGac, grup için peer._gac
    const ac=peer?._gac || window._remoteGac || _getSpeakCtx();
    const analyser=ac.createAnalyser();
    analyser.fftSize=1024;
    analyser.smoothingTimeConstant=0.6;
    const src=ac.createMediaStreamSource(stream);
    src.connect(analyser);
    _speakAnalysers[user_id]=analyser;
  }catch(e){}
}

// Her 80ms'de bir ses seviyelerini ölç
function _startSpeakLoop(){
  _stopSpeakLoop();
  const buf=new Uint8Array(512);
  _speakInterval=setInterval(()=>{
    // Kendi mic
    if(_selfAnalyser){
      if(!isMuted){
        _selfAnalyser.getByteFrequencyData(buf);
        // Konuşma bandı (300-3500Hz) ağırlıklı
        const lo=Math.floor(buf.length*0.06);
        const hi=Math.floor(buf.length*0.45);
        let sum=0;
        for(let i=lo;i<hi;i++) sum+=buf[i];
        _applySpeakUI(ME.user_id, sum/(hi-lo));
      } else {
        _applySpeakUI(ME.user_id, 0);
      }
    }
    // Diğer peer'lar
    for(const [u, an] of Object.entries(_speakAnalysers)){
      an.getByteFrequencyData(buf);
      const lo=Math.floor(buf.length*0.06);
      const hi=Math.floor(buf.length*0.45);
      let sum=0;
      for(let i=lo;i<hi;i++) sum+=buf[i];
      _applySpeakUI(u, sum/(hi-lo));
    }
  }, 80);
}

function _stopSpeakLoop(){
  if(_speakInterval){ clearInterval(_speakInterval); _speakInterval=null; }
  // Tüm analyser'ları temizle
  for(const k of Object.keys(_speakAnalysers)) delete _speakAnalysers[k];
  _selfAnalyser=null;
}

const _SPEAK_THRESHOLD=10; // Daha yüksek eşik = sadece gerçek konuşmada yanıyor

function _applySpeakUI(user_id, level){
  const card=$(`pcard_${user_id}`);
  if(!card) return;
  card.classList.toggle('speaking', level > _SPEAK_THRESHOLD);
  const fill=$(`pvf_${user_id}`);
  if(fill) fill.style.width=Math.min(100, Math.round(level*3))+'%';
}

// Mute/Deafen değişince kendi kartını DOM'da anlık güncelle
function _updateSelfBadges(){
  const card=$(`pcard_${ME?.user_id}`);
  if(!card) return;
  let mb=card.querySelector('.part-mute-badge');
  if(isMuted){ if(!mb){mb=document.createElement('span');mb.className='part-mute-badge';mb.textContent='🔇';card.appendChild(mb);} }
  else { if(mb) mb.remove(); }
  let db=card.querySelector('.deafen-badge');
  if(isDeafened){ if(!db){db=document.createElement('span');db.className='deafen-badge';db.textContent='🔕';card.appendChild(db);} }
  else { if(db) db.remove(); }
}

// ── BİREYSEL SES KONTROLÜ CONTEXT MENU ─────────────────────────
let _peerVolMenuUser=null;

window.openPeerVolMenu=function(e, user_id){
  e.preventDefault();
  _peerVolMenuUser=user_id;
  const vol=peerVolumes[user_id]!==undefined?peerVolumes[user_id]:100;
  const old=$('peerVolMenu'); if(old) old.remove();
  const menu=document.createElement('div');
  menu.id='peerVolMenu';
  const volIcon=vol===0?'🔇':vol<40?'🔈':vol<80?'🔉':'🔊';
  menu.innerHTML=`
    <div class="pvm-title">
      <span id="pvm-icon">${volIcon}</span>
      <span>${user_id}</span>
    </div>
    <div class="pvm-row">
      <button class="pvm-stepper" data-act="_uiPvmStepDown" data-a="${escHtml(user_id)}">−</button>
      <input type="range" class="pvm-slider" id="pvm-vol"
        min="0" max="150" step="5" value="${vol}"
        data-oninput="_pvmUpdate" data-oninput-a="${escHtml(user_id)}">
      <button class="pvm-stepper" data-act="_uiPvmStepUp" data-a="${escHtml(user_id)}">+</button>
    </div>
    <div style="text-align:center;margin-bottom:10px">
      <span class="pvm-val" id="pvm-vol-val">${vol}%</span>
    </div>
    <div class="pvm-btns">
      <button class="pvm-btn" data-act="_uiPvmFull" data-a="${escHtml(user_id)}">↺ %100</button>
      <button class="pvm-btn danger" data-act="_uiPvmMute" data-a="${escHtml(user_id)}">🔇 Sustur</button>
      <button class="pvm-btn" data-act="closePeerVolMenu">✕</button>
    </div>`;
  document.body.appendChild(menu);
  const mx=Math.min(e.clientX, window.innerWidth-240);
  const my=Math.min(e.clientY, window.innerHeight-170);
  menu.style.left=mx+'px'; menu.style.top=my+'px';
  _pvmUpdateSliderBg(vol);
  setTimeout(()=>document.addEventListener('click', closePeerVolMenu, {once:true}), 10);
};

function _pvmUpdateSliderBg(vol){
  const s=$('pvm-vol'); if(!s) return;
  const pct=(vol/150*100).toFixed(1);
  s.style.background=`linear-gradient(90deg,var(--primary) 0%,var(--primary) ${pct}%,#334155 ${pct}%,#334155 100%)`;
}

window._pvmUpdate=function(user_id, vol){
  setPeerVol(user_id, vol);
  const valEl=$('pvm-vol-val'); if(valEl) valEl.textContent=vol+'%';
  const icon=$('pvm-icon');
  if(icon) icon.textContent=vol===0?'🔇':vol<40?'🔈':vol<80?'🔉':'🔊';
  _pvmUpdateSliderBg(vol);
};

window.closePeerVolMenu=function(){
  const m=$('peerVolMenu'); if(m) m.remove();
};

// Ses 0-150% arası. HTML audio.volume sadece 0-1 destekler.
// 100% üstü için Web Audio GainNode kullanıyoruz.
// Her peer'a ait _gainNode broadcastGroupCallOffer / _joinGroupPeer'da oluşturulur.
window.setPeerVol=function(user_id, vol){
  peerVolumes[user_id]=vol;
  const peer=groupCallPeers[user_id];
  if(peer){
    const fraction=vol/100; // 0..1.5
    if(peer._gainNode){
      // GainNode tek ses yolu — audio.volume=0 kalsın (double routing fix)
      peer._gainNode.gain.value = isDeafened ? 0 : (vol===0 ? 0 : fraction);
      // _audio volume=0 kalacak — double routing önlemi
    } else if(peer._audio){
      // GainNode yoksa (fallback) audio kullan
      peer._audio.muted=(vol===0||isDeafened);
      peer._audio.volume=vol===0?0:Math.min(1.0, fraction);
    }
  }
  // UI badge
  const ind=document.querySelector(`#pcard_${user_id} .part-vol-indicator`);
  if(ind) ind.textContent=vol===0?'🔇':vol===100?'':vol+'%';
  const card=$(`pcard_${user_id}`);
  if(card) card.title=`${user_id} — Ses: ${vol}% (Sağ tık: ayarla)`;
};

// AudioContext olmadığı için sadece track durumunu izle
let _audioResumeInterval=null;

function _startAudioKeepAlive(){
  _stopAudioKeepAlive();
  _audioResumeInterval=setInterval(()=>{
    if(_persistentRawStream&&!isMuted){
      _persistentRawStream.getAudioTracks().forEach(t=>{ if(t.readyState==='live') t.enabled=true; });
    }
    // Mobil arka plan: AudioContext'leri resume et
    // 🐛 [FIX] Önceden 'window._speakAudioCtx' okunuyordu — ama _speakAudioCtx
    // üstte 'let' ile tanımlı, window'a hiç yazılmıyor. window._speakAudioCtx
    // HER ZAMAN undefined olduğu için bu blok asla çalışmıyordu. Sonuç: mobilde
    // sekme arka plana alınınca/ekran kilitlenince kendi mikrofon analiz
    // context'i suspend oluyor ve BİR DAHA HİÇ resume edilmiyordu — kendi
    // konuşma göstergesi (yeşil yanma) sessizce kalıcı olarak ölüyordu.
    // (window._remoteGac karşı tarafın sesini gerçekten hoparlöre bastığı için
    // tarayıcı onu suspend etmiyordu — bu yüzden sadece kendi göstergesi bozuktu.)
    if(_speakAudioCtx&&_speakAudioCtx.state==='suspended'){
      _speakAudioCtx.resume().catch(()=>{});
    }
    // Peer GainNode AudioContext'leri resume et
    Object.values(groupCallPeers||{}).forEach(p=>{
      if(p._gac&&p._gac.state==='suspended') p._gac.resume().catch(()=>{});
    });
    if(window._remoteGac&&window._remoteGac.state==='suspended') window._remoteGac.resume().catch(()=>{});
  },2000);
}

function _stopAudioKeepAlive(){
  if(_audioResumeInterval){clearInterval(_audioResumeInterval);_audioResumeInterval=null;}
}
