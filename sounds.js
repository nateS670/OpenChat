/* ================================================================
 OpenChat — bildirim ve arama sesleri (Web Audio)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir;
 DOM/ağ erişimi çağrı anında yapılır. app.js'ten ÖNCE yüklenir (index.html).
 ================================================================ */

// ── BİLDİRİM SESLERİ (Web Audio — dosya gerekmez) ─────────────────
function playSound(type){
  try{
    const ac=new(window.AudioContext||window.webkitAudioContext)();
    const o=ac.createOscillator();const g2=ac.createGain();
    o.connect(g2);g2.connect(ac.destination);
    if(type==='msg'){
      o.type='sine';o.frequency.setValueAtTime(880,ac.currentTime);
      o.frequency.setValueAtTime(1100,ac.currentTime+0.08);
      g2.gain.setValueAtTime(0.25,ac.currentTime);
      g2.gain.exponentialRampToValueAtTime(0.001,ac.currentTime+0.25);
      o.start(ac.currentTime);o.stop(ac.currentTime+0.25);
    }else if(type==='call'){
      o.type='sine';o.frequency.setValueAtTime(440,ac.currentTime);
      g2.gain.setValueAtTime(0.4,ac.currentTime);
      g2.gain.exponentialRampToValueAtTime(0.001,ac.currentTime+0.55);
      o.start(ac.currentTime);o.stop(ac.currentTime+0.55);
    }
  }catch(e){}
}

// 🔔 [3.8.1] Arama içi sesler: biri katılınca YUKARI çıkan iki nota, ayrılınca AŞAĞI inen iki nota.
// (tek, paylaşılan AudioContext — playSound() her seferinde yenisini açtığı için tarayıcı
// sınırına takılabiliyordu)
let _sfxCtx=null;
function playCallSfx(kind){
  try{
    if(isSilentMode()||isDeafened) return;
    const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return;
    if(!_sfxCtx||_sfxCtx.state==='closed') _sfxCtx=new AC();
    const ac=_sfxCtx; if(ac.state==='suspended') ac.resume().catch(()=>{});
    const notes=kind==='join' ? [[523.25,0],[783.99,0.12]] : [[587.33,0],[392.0,0.12]];
    const t0=ac.currentTime+0.01;
    notes.forEach(([f,dt])=>{
      const o=ac.createOscillator(), g=ac.createGain();
      o.type=kind==='join'?'sine':'triangle';
      o.frequency.setValueAtTime(f,t0+dt);
      g.gain.setValueAtTime(0.0001,t0+dt);
      g.gain.exponentialRampToValueAtTime(0.22,t0+dt+0.02);
      g.gain.exponentialRampToValueAtTime(0.0001,t0+dt+0.22);
      o.connect(g); g.connect(ac.destination);
      o.start(t0+dt); o.stop(t0+dt+0.24);
    });
  }catch(e){}
}

// Mesaj sesi — uygulama arka planda ise çal
function _playMsgSound(){
  try{
    const ac=new(window.AudioContext||window.webkitAudioContext)();
    const o=ac.createOscillator(); const g=ac.createGain();
    o.type='sine'; o.frequency.setValueAtTime(880,ac.currentTime);
    o.frequency.setValueAtTime(1100,ac.currentTime+0.08);
    g.gain.setValueAtTime(0.25,ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,ac.currentTime+0.25);
    o.connect(g); g.connect(ac.destination);
    o.start(ac.currentTime); o.stop(ac.currentTime+0.25);
    setTimeout(()=>{ try{ac.close();}catch(e){} }, 500);
  }catch(e){}
}
