/* ================================================================
 OpenChat — ekran paylaşımı kalitesi ve bit hızı yönetimi
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// ══════════════════════════════════════════════════════════════════
// 🎥 EKRAN PAYLAŞIMI — KALİTE PROFİLLERİ (1080p / 1080p+ / 2K / 4K / Otomatik)
// ══════════════════════════════════════════════════════════════════
// NOT: Bu sistem hâlâ mesh (peer-to-peer) mimaride çalışır — sunucu/relay
// yok, "serverless" yapı korunuyor. Bu yüzden N izleyici = N ayrı upload
// gerçeği fiziksel olarak değişmiyor. Burada yaptığımız, kişi başı
// bitrate/çözünürlüğü hem izleyici sayısına hem her bağlantının kendi ağ
// durumuna göre OTOMATİK ayarlayarak toplam upload yükünü kontrol altında
// tutmak. Her RTCPeerConnection'ın senderı bağımsız ayarlanabildiği için
// (scaleResolutionDownBy + maxBitrate) farklı izleyicilere farklı kalite
// gönderilebiliyor — örn. iyi bağlantısı olan 1 kişi 4K alırken, kötü
// bağlantısı olan başka biri otomatik 1080p'ye düşürülebiliyor.
const SCREEN_QUALITY_PROFILES = {
  '4k':     { w:3840, h:2160, fps:30, bitrate:20_000_000, label:'4K'     },
  '2k':     { w:2560, h:1440, fps:30, bitrate:10_000_000, label:'2K'     },
  '1080p+': { w:1920, h:1080, fps:60, bitrate: 6_000_000, label:'1080p+' },
  '1080p':  { w:1920, h:1080, fps:30, bitrate: 4_000_000, label:'1080p'  },
  // ✨ [YENİ] Daha düşük bant genişliği/işlemci gücü için ek kalite basamakları.
  '720p+':  { w:1280, h: 720, fps:60, bitrate: 3_000_000, label:'720p+' },
  '720p':   { w:1280, h: 720, fps:30, bitrate: 2_000_000, label:'720p'  },
};

// Yüksekten düşüğe sıra — indeks küçük = kalite yüksek
const SCREEN_QUALITY_ORDER = ['4k','2k','1080p+','1080p','720p+','720p'];

const _profIdx   = k => SCREEN_QUALITY_ORDER.indexOf(k);

const _lowerProf = k => SCREEN_QUALITY_ORDER[Math.min(_profIdx(k)+1, SCREEN_QUALITY_ORDER.length-1)];

let _screenQualityMode  = 'auto';            // 'auto' | '4k' | '2k' | '1080p+' | '1080p' — kullanıcının manuel tavanı

let _screenCapturedRes  = { w:1920, h:1080 }; // getDisplayMedia'dan gelen GERÇEK yakalanan çözünürlük — track alınınca güncellenir

let _screenPerConnStats = new Map();          // conn → {sentPrev,lostPrev} (bağlantı bazlı ağ ölçümü)

// İzleyici sayısı arttıkça toplam upload'ı korumak için otomatik tavan
function _viewerCountCap(n){
  if(n<=1) return '4k';
  if(n<=3) return '2k';
  if(n<=6) return '1080p+';
  return '1080p';
}

// Tek bir sender'a hedef kalite profilini uygula (çözünürlük + bitrate + fps)
async function _applyScreenQualityToSender(sender, targetKey){
  const prof = SCREEN_QUALITY_PROFILES[targetKey];
  if(!prof || !sender || !sender.track) return;
  try{
    const scaleW = _screenCapturedRes.w / prof.w;
    const scaleH = _screenCapturedRes.h / prof.h;
    const scale  = Math.max(scaleW, scaleH, 1.0); // hedef, yakalanandan büyükse büyütme yapma
    const p = sender.getParameters();
    if(!p.encodings || !p.encodings.length) p.encodings=[{}];
    p.encodings[0].maxBitrate            = prof.bitrate;
    p.encodings[0].maxFramerate          = prof.fps;
    p.encodings[0].scaleResolutionDownBy = scale;
    p.encodings[0].degradationPreference = 'maintain-resolution';
    p.encodings[0].priority              = 'high';
    await sender.setParameters(p);
  }catch(e){ console.warn('[SCREEN-Q] Kalite uygulanamadı:', e); }
}

// İzleyici sayısı + manuel tavan + HER BAĞLANTININ kendi RTT/kayıp durumuna
// göre kaliteyi hesaplayıp uygular. 5sn'de bir tekrar çalışır.
async function _computeAndApplyScreenQuality(){
  if(!screenOwner || screenOwner!==ME.user_id) return;
  const conns = [pc, ...Object.values(groupCallPeers||{}).map(g=>g.pc)].filter(Boolean);
  const activeConns = conns.filter(c=>c.getSenders().some(s=>s.track&&s.track.kind==='video'));
  if(!activeConns.length) return;

  const viewerCount = activeConns.length;
  const countCap  = _viewerCountCap(viewerCount);
  const manualCap = (_screenQualityMode==='auto') ? '4k' : _screenQualityMode;
  // İkisinden DAHA DÜŞÜK olanı taban al (izleyici çoksa manuel 4K seçilse bile korur)
  const baseCap = _profIdx(countCap) > _profIdx(manualCap) ? countCap : manualCap;

  for(const conn of activeConns){
    const sender = conn.getSenders().find(s=>s.track&&s.track.kind==='video');
    if(!sender) continue;
    let target = baseCap;
    try{
      const stats = await conn.getStats();
      let rtt=0, lossRate=0;
      const prev = _screenPerConnStats.get(conn) || {sentPrev:0,lostPrev:0};
      stats.forEach(r=>{
        if(r.type==='candidate-pair' && r.state==='succeeded' && r.currentRoundTripTime){
          rtt = Math.max(rtt, r.currentRoundTripTime*1000);
        }
        if(r.type==='outbound-rtp' && r.kind==='video'){
          const sent=(r.packetsSent||0)-prev.sentPrev;
          const lost=(r.packetsLost||0)-prev.lostPrev;
          if(sent>0) lossRate=Math.max(0, lost/(sent+lost));
          prev.sentPrev=r.packetsSent||0; prev.lostPrev=r.packetsLost||0;
        }
      });
      _screenPerConnStats.set(conn, prev);
      // Bu bağlantının kendi ağı kötüyse, taban kaliteden daha da indir
      if(rtt>400 || lossRate>0.12)      target = _lowerProf(_lowerProf(target));
      else if(rtt>180 || lossRate>0.05) target = _lowerProf(target);
    }catch(e){ /* stats alınamadıysa taban kalite ile devam */ }

    await _applyScreenQualityToSender(sender, target);
  }
}

let _screenQualityInterval = null;

function startScreenQualityMonitor(){
  _computeAndApplyScreenQuality();
  _screenQualityInterval = setInterval(_computeAndApplyScreenQuality, 5000);
  // ✨ [YENİ] Kalite seçici yalnızca GERÇEKTEN yayına geçildiğinde görünür olur.
  $('screenQualitySel')?.classList.add('show');
}

function stopScreenQualityMonitor(){
  clearInterval(_screenQualityInterval);
  _screenQualityInterval = null;
  _screenPerConnStats.clear();
  $('screenQualitySel')?.classList.remove('show');
}

// ── Kalite seçici arayüzü ────────────────────────────────────────
// ✨ [YENİDEN TASARIM] Önceden screenBtn'in yanına eklenen sade bir
// native <select> idi. Artık arama ekranının SOL ÜST köşesine, cam
// efektli modern bir "pill" bileşeni olarak yerleştiriliyor ve yalnızca
// GERÇEKTEN yayına geçildiğinde görünür oluyor (bkz. start/stopScreenQualityMonitor).
const _QUALITY_LIST = ['auto', ...SCREEN_QUALITY_ORDER];

function _qualityLabel(k){ return k==='auto' ? 'Otomatik' : SCREEN_QUALITY_PROFILES[k].label; }

function _mountScreenQualitySelector(){
  if($('screenQualitySel')) return; // zaten varsa tekrar ekleme
  const host = $('callUI');
  if(!host) return;
  const wrap = document.createElement('div');
  wrap.id = 'screenQualitySel';
  wrap.className = 'sq-sel';
  wrap.innerHTML = `
    <button type="button" class="sq-sel-btn" data-act="_uiToggleQualityMenu" data-stop="1" title="Yayın kalitesi">
      <span class="sq-sel-icon">📶</span>
      <span class="sq-sel-label" id="sqSelLabel">Otomatik</span>
      <span class="sq-sel-caret">▾</span>
    </button>
    <div class="sq-sel-menu hidden" id="sqSelMenu">
      ${_QUALITY_LIST.map(k=>`<div class="sq-sel-opt${k===_screenQualityMode?' active':''}" data-act="_uiSetScreenQuality" data-a="${k}" data-stop="1">${_qualityLabel(k)}</div>`).join('')}
    </div>`;
  host.appendChild(wrap);
  // Menü dışına tıklanınca kapat
  document.addEventListener('click', ()=>{ $('sqSelMenu')?.classList.add('hidden'); });
}

window._uiToggleQualityMenu = ()=>{
  $('sqSelMenu')?.classList.toggle('hidden');
};

window._uiSetScreenQuality = (k)=>{
  _screenQualityMode = k;
  if(screenOwner===ME.user_id) _computeAndApplyScreenQuality();
  const lbl=$('sqSelLabel'); if(lbl) lbl.textContent=_qualityLabel(k);
  document.querySelectorAll('.sq-sel-opt').forEach(o=>o.classList.toggle('active', o.getAttribute('data-a')===k));
  $('sqSelMenu')?.classList.add('hidden');
  showToast('📶 Yayın Kalitesi', k==='auto' ? 'Otomatik moda geçildi' : `Tavan: ${_qualityLabel(k)}`);
};

const BITRATE_PROFILES = {
  high:   { video: 2_500_000, audio: 64_000, label: '720p+' },
  medium: { video:   600_000, audio: 48_000, label: '360p'  },
  low:    { video:   150_000, audio: 24_000, label: '180p'  },
};

let _brProfile = 'high';

let _brStats   = { prevBytes: 0, prevTs: 0, lostPrev: 0, sentPrev: 0 };

async function _applyBitrate(conn, profile){
  if(!conn) return;
  const p = BITRATE_PROFILES[profile];
  for(const sender of conn.getSenders()){
    if(!sender.track) continue;
    try{
      const params = sender.getParameters();
      if(!params.encodings || !params.encodings.length) params.encodings=[{}];
      if(sender.track.kind === 'video'){
        params.encodings[0].maxBitrate = p.video;
        params.encodings[0].degradationPreference = 'maintain-framerate';
      } else if(sender.track.kind === 'audio'){
        params.encodings[0].maxBitrate = p.audio;
      }
      await sender.setParameters(params);
    }catch(e){}
  }
}

async function _checkBitrate(){
  // Tüm aktif peer bağlantılarını tara
  const conns = [pc, ...Object.values(groupCallPeers||{}).map(g=>g.pc)].filter(Boolean);
  if(!conns.length){ _brStats={prevBytes:0,prevTs:0,lostPrev:0,sentPrev:0}; return; }

  const conn = conns[0]; // ana bağlantıyı esas al
  let rtt=0, lossRate=0;

  try{
    const stats = await conn.getStats();
    stats.forEach(r=>{
      // Round-trip time (ms)
      if(r.type==='candidate-pair' && r.state==='succeeded' && r.currentRoundTripTime){
        rtt = Math.max(rtt, r.currentRoundTripTime * 1000);
      }
      // Paket kaybı
      if(r.type==='outbound-rtp' && r.kind==='video'){
        const sent  = (r.packetsSent||0) - _brStats.sentPrev;
        const lost  = (r.packetsLost||0) - _brStats.lostPrev;
        if(sent > 0) lossRate = Math.max(0, lost / (sent + lost));
        _brStats.sentPrev = r.packetsSent||0;
        _brStats.lostPrev = r.packetsLost||0;
      }
    });
  }catch(e){ return; }

  // Profil kararı
  let newProfile = 'high';
  if(rtt > 400 || lossRate > 0.12)      newProfile = 'low';
  else if(rtt > 180 || lossRate > 0.05) newProfile = 'medium';

  if(newProfile !== _brProfile){
    _brProfile = newProfile;
    const label = BITRATE_PROFILES[newProfile].label;
    console.log(`[BITRATE] Profil değişti → ${newProfile} (${label}) | RTT:${rtt.toFixed(0)}ms Kayıp:${(lossRate*100).toFixed(1)}%`);
    showToast('📶 Ağ Kalitesi', `Video kalitesi ayarlandı: ${label} (RTT ${rtt.toFixed(0)}ms)`);
    for(const c of conns) await _applyBitrate(c, newProfile);
  }
}

// Her 6 saniyede bir ölç
let _brInterval = null;

function startBitrateMonitor(){ _brInterval = setInterval(_checkBitrate, 6000); }

function stopBitrateMonitor(){  clearInterval(_brInterval); _brInterval=null; _brProfile='high'; }
