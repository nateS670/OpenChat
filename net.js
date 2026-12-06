/* ================================================================
 OpenChat — ağ: MQTT bağlantısı, broadcast, giden kutusu, ICE ve sunucu yapılandırması
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// ── 3. SUNUCU YAPILANDIRMASI (MQTT broker + kimlik bilgileri + topic sırrı) ─
// 🛡️ [HIGH-02]/[MED-01] BROKER ve TOPIC_SECRET artık kaynak kodunda SABİT
// DEĞİL. MQTT bağlantısı kurulmadan hemen önce (connectNetwork içinde)
// GET /api/config çağrılır; Vercel Environment Variables'tan
// (örn. TOPIC_ROTATE_SECRET) okunan aşağıdaki gövde döner:
//   { mqttBroker, mqttUsername, mqttPassword, todayTopic }
// 🛡️ topicSecret artık sunucudan GELMİYOR: günlük MQTT topic'i (HMAC) sunucuda
// hesaplanıp hazır olarak (todayTopic) döner — bkz. api/config.js.
let _serverConfig = null;

let _serverConfigDay = '';      // config'in alındığı UTC günü (YYYY-MM-DD)

let _serverConfigPromise = null;

const _utcDay = () => new Date().toISOString().slice(0,10);

async function loadServerConfig(){
  // todayTopic GÜNLÜK döner: UTC gün değiştiyse önbellek geçersiz sayılır,
  // aksi halde gece yarısından sonra yeniden bağlanan kullanıcı dünkü
  // topic'te kalıp diğerlerinden ayrışırdı.
  if(_serverConfig && _serverConfigDay === _utcDay()) return _serverConfig;
  if(_serverConfigPromise) return _serverConfigPromise;
  _serverConfigPromise = (async () => {
    const r = await fetch('/api/config', { signal: AbortSignal.timeout(6000) });
    if(!r.ok) throw new Error('[SEC] /api/config HTTP '+r.status);
    const cfg = await r.json();
    if(!cfg || typeof cfg.mqttBroker !== 'string' || !cfg.mqttBroker){
      throw new Error('[SEC] /api/config: mqttBroker alanı eksik/hatalı');
    }
    if(typeof cfg.todayTopic !== 'string' || !/^sv\/[0-9a-f]{32}$/.test(cfg.todayTopic)){
      throw new Error('[SEC] /api/config: todayTopic alanı eksik/hatalı');
    }
    _serverConfig = cfg;
    _serverConfigDay = _utcDay();
    return cfg;
  })();
  try{
    return await _serverConfigPromise;
  }catch(e){
    _serverConfigPromise = null; // sıradaki çağrı tekrar denesin
    // ✨ [3.7] Bu hata her yeniden denemede oluşuyor — konsolu doldurmasın diye
    // yalnızca ilk başarısızlıkta loglanıyor (asıl kullanıcı bildirimi connectNetwork'te).
    if(!loadServerConfig._loggedOnce){
      loadServerConfig._loggedOnce = true;
      console.error('[SEC] Sunucu yapılandırması (/api/config) alınamadı:', e);
    }
    throw e;
  }
}

// Gerçek ROOM topic'i sabit değil; günlük döner ve SUNUCUDA hesaplanır
// (HMAC-SHA256(TOPIC_ROTATE_SECRET, ROOM + UTC-gün) → 'sv/<32 hex>').
// Ham sır istemciye hiç gönderilmez; /api/config sadece bugünün topic'ini
// verir. 🛡️ [MED-01] Sunucuya erişilemezse GÜVENSİZ sabit ROOM topic'ine
// SESSİZCE düşülmez — bağlantı kurulmaz (fail-closed).
async function deriveObfuscatedTopic(){
  const cfg = await loadServerConfig();
  return cfg.todayTopic;   // "sv/a3f8…" — 35 karakter topic
}

let _obfTopic = null; // başlangıçta null, connectNetwork'te doldurulur

// ICE — Kendi /api/ice-servers köprümüz üzerinden TURN credential
let rtcCfg={
  iceServers:[
    {urls:'stun:stun.l.google.com:19302'},
    {urls:'stun:stun.cloudflare.com:3478'}
  ],
  iceCandidatePoolSize:10,
  iceTransportPolicy:'all'
};

async function fetchIceServers(){
  // 1. Önce kendi serverless köprümüze sor (/api/ice-servers) - EN GÜVENLİ YOL
  try{
    const r=await fetch('/api/ice-servers',{signal:AbortSignal.timeout(5000)});
    if(r.ok){
      const servers=await r.json();
      if(Array.isArray(servers)&&servers.length>0){
        rtcCfg={iceServers:servers, iceCandidatePoolSize:10, iceTransportPolicy:'all'};
        setIceStatus('ok','TURN sunucusu hazır');
        return;
      }
    }
  }catch(e){
    console.error('[ICE] Serverless köprü başarısız, STUN fallback\'e geçiliyor',e);
  }
  // 2. Son çare — Sadece public STUN (köprü çökerse sistem tamamen patlamasın diye)
  rtcCfg={
    iceServers:[
      {urls:'stun:stun.l.google.com:19302'},
      {urls:'stun:stun.cloudflare.com:3478'},
      {urls:'stun:stun1.l.google.com:19302'},
      {urls:'stun:stun2.l.google.com:19302'},
    ],
    iceCandidatePoolSize:10,
    iceTransportPolicy:'all'
  };
  setIceStatus('warn','Sınırlı bağlantı (TURN yok — sunucu hatası)');
}

function setIceStatus(type, msg){
  const el=$('iceStatusBar');
  if(!el)return;
  const colors={ok:'var(--ok)',warn:'#f59e0b',err:'var(--danger)'};
  el.style.background=colors[type]||colors.warn;
  el.innerText='📡 '+msg;
  el.classList.remove('hidden');
  if(type==='ok') setTimeout(()=>el.classList.add('hidden'),3000);
}

// Arama başlamadan önce ICE durumunu konsola yaz
function debugIce(){
  // Güvenlik: ICE config credential'larını loga yazmıyoruz
  const hasTurn=rtcCfg.iceServers.some(s=>(Array.isArray(s.urls)?s.urls:[s.urls]).some(u=>u.startsWith('turn:')));
  if(!hasTurn){
    showToast('⚠️ TURN Yok','Uzak bağlantı çalışmayabilir.');
  }
  return hasTurn;
}

// ── MQTT ─────────────────────────────────────────────────────────
let reconnTmr=null;

// ✨ [3.7 FIX] Yapılandırma/bağlantı hataları artık SPAM'lenmiyor.
// Önceden /api/config alınamadığında her yeniden denemede (4 sn'de bir)
// yeni bir toast basılıyordu; toast kuyruğu dolup ekran "Sunucu ayarları
// alınamadı" yazısıyla kaplanıyordu. Artık: aynı hata için en fazla 60
// saniyede bir toast + üstel geri çekilme (4s → 8s → 16s … en fazla 60s)
// + jitter. Bağlantı bir kez kurulunca sayaç sıfırlanır.
let _netFailStreak = 0;

let _netLastErrAt = 0;

const _NET_BACKOFF_MAX = 60000;

function _netBackoffMs(){
  const exp = Math.min(_NET_BACKOFF_MAX, 4000 * Math.pow(2, Math.max(0, _netFailStreak - 1)));
  return exp + Math.round(Math.random() * 800); // jitter — aynı anda bağlanmayalım
}

function _netFailToast(title, body){
  const now = Date.now();
  if(now - _netLastErrAt < 60000) return; // son uyarı 60 sn'den yeni — sessizce bekle
  _netLastErrAt = now;
  if(typeof showToast==='function') showToast(title, body);
}

async function connectNetwork(){
  if(mq){try{mq.end(true)}catch(e){} mq=null}
  clearTimeout(reconnTmr); reconnTmr = null;
  setNet('connecting');

  // 🛡️ [HIGH-02]/[MED-01] Broker adresi, MQTT kimlik bilgileri ve topic
  // sırrı artık kaynak kodunda yok — bağlanmadan HEMEN ÖNCE /api/config'ten
  // asenkron olarak alınır. Sunucuya erişilemezse GÜVENSİZ bir sabit
  // broker/topic'e SESSİZCE düşülmez; bağlantı denemesi iptal edilip
  // yeniden denenir (fail-closed).
  let cfg;
  try{
    cfg = await loadServerConfig();
  }catch(e){
    setNet('offline');
    _netFailStreak++;
    _netFailToast('⚠️ Yapılandırma Hatası','Sunucu ayarları alınamadı. Otomatik olarak yeniden denenecek.');
    schedRec();
    return;
  }

  // Günün obfuscated topic'ini al (sunucuda hesaplanır, /api/config'ten gelir)
  try{
    _obfTopic = await deriveObfuscatedTopic();
  }catch(e){
    setNet('offline');
    _netFailStreak++;
    schedRec();
    return;
  }
  // Obfuscated topic hesaplandı — loga yazılmıyor (güvenlik)

  // 🛡️ [FIX] mqtt kütüphanesi yüklenemediyse (SRI hatası, ağ sorunu vb.)
  // satır 1289'da "mqtt is not defined" TypeError fırlatılıyordu.
  // Şimdi erken kontrol yapılıp kullanıcıya bilgi veriliyor.
  if(typeof mqtt === 'undefined'){
    console.error('[MQTT] mqtt kütüphanesi yüklenemedi — CDN erişimi veya SRI hash hatası olabilir.');
    setNet('offline');
    _netFailStreak++;
    _netFailToast('⚠️ Bağlantı Hatası','MQTT kütüphanesi yüklenemedi. Sayfa yenileyin.');
    schedRec();
    return;
  }

  // clientId: whitelist formatını taklit eden kısa ID
  const safeClientId = 'sv_' + uid().slice(0,8);

  const mqttOpts = {
    clientId: safeClientId,
    reconnectPeriod:0, keepalive:30, connectTimeout:6000, clean:true,
    // Bant genişliği optimizasyonu
    protocolVersion:5,
  };
  // mqttUsername/mqttPassword sadece broker kimlik doğrulaması gerektiriyorsa dolu gelir
  if(cfg.mqttUsername) mqttOpts.username = cfg.mqttUsername;
  if(cfg.mqttPassword) mqttOpts.password = cfg.mqttPassword;

  mq=mqtt.connect(cfg.mqttBroker, mqttOpts);
  mq.on('connect',()=>{
    setNet('online');
    _netFailStreak = 0; // bağlantı kuruldu — backoff sıfırlandı
    mq.subscribe(_obfTopic,{qos:1}); // QoS 1 — sinyal paketleri kaybolmasın
    // MQTT artık SADECE sinyal kanalı — presence + DC offer/answer/ICE + offline fallback
    // Gerçek mesajlar: WebRTC DataChannel (P2P, broker görmez)
    if(ME) sendPresence(); // → ECDH public key + DC offer tetikler
    _flushOutbox(); // Çevrimdışıyken biriken mesajları gönder
  });
  mq.on('error',()=>{setNet('offline');schedRec();});
  mq.on('close',()=>{setNet('offline');schedRec();});
  mq.on('message',async(_,raw)=>{
    try{
      const pkt=JSON.parse(raw.toString());
      // 🛡️ [FIX] Artık "pkt.f" yok (gönderen düz metin gitmiyor) — bu satır
      // sadece eski/önbellekteki istemcilerden gelebilecek pkt.f için geriye
      // dönük uyumluluk amaçlı kalıyor. Normalde fromHint=null döner ve
      // aesDecrypt bilinen tüm peer anahtarlarını otomatik dener.
      const fromHint=(typeof pkt.f==='string'&&isWhitelisted(pkt.f))?pkt.f:null;
      const d=await aesDecrypt(pkt, fromHint);
      if(!d){console.warn('[SEC] Çözülemeyen paket, atlandı.');return;}
      // 🛡️ [YENİ-SEC — KRİTİK] e2e paketlerde "from" alanı, paketi GERÇEKTEN
      // çözen anahtarın sahibiyle eşleşmek zorunda (bkz. aesDecrypt'teki not).
      if(d._e2eKeyOwner){
        if(d.from && d.from!==d._e2eKeyOwner){
          console.warn('[SEC] e2e paket kimlik sahteciliği tespit edildi, reddedildi. İddia edilen from:', d.from, 'gerçek anahtar sahibi:', d._e2eKeyOwner);
          return;
        }
        // 🛡️ [YENİ-SEC] Kalıcı e2e kimliklendirme bayrağı — bkz. DC girişindeki not.
        d._isE2E = true;
        delete d._e2eKeyOwner;
      }
      // [DEBUG-FR] geçici loglama kaldırıldı — sorun çözüldü, console koruması yeniden aktif (bkz. SAST-8)
      // Whitelist kontrolü — from alanı formata uymuyorsa işleme
      if(d.from && !isWhitelisted(d.from)){
        console.warn('[SEC] Whitelist dışı kaynak, atlandı:',d.from);
        return;
      }
      // 🛡️ Gelen mesaj rate limit — kaynak başına spam koruması
      if(d.from && ME && d.from !== ME.user_id){
        const key = 'in_' + d.from;
        if(!_rateLimiter._incomingTimes) _rateLimiter._incomingTimes = {};
        const now2 = Date.now();
        if(!_rateLimiter._incomingTimes[key]) _rateLimiter._incomingTimes[key] = [];
        _rateLimiter._incomingTimes[key] = _rateLimiter._incomingTimes[key].filter(t => now2-t < 5000);
        if(_rateLimiter._incomingTimes[key].length > 30){ // 5 saniyede 30'dan fazla mesaj
          console.warn('[DDOS] Gelen mesaj spam:', d.from, '— atlandı');
          return;
        }
        _rateLimiter._incomingTimes[key].push(now2);
      }
      handleSig(d);
    }catch(e){}
  });
}

function schedRec(){
  clearTimeout(reconnTmr);
  if(mq&&mq.connected)return;
  if(reconnTmr)return; // zaten bekleyen bir deneme var — üst üste zamanlama
  // 🛡️ Reconnect rate limit — DDoS broker koruması
  if(!_reconnectLimiter.canReconnect()){
    // Limit aşıldı — daha uzun bekle (en az 30s, backoff ile)
    reconnTmr=setTimeout(connectNetwork, Math.max(30000, _netBackoffMs()));
    return;
  }
  reconnTmr=setTimeout(connectNetwork, _netBackoffMs());
}

function setNet(s){
  const el=$('netStatus'); if(!el)return;
  const m={online:['● Ağa Bağlı','var(--ok)'],offline:['● Bağlantı Kesildi','var(--danger)'],connecting:['● Bağlanıyor...','#f59e0b']};
  const [t,c]=m[s]||m.connecting; el.textContent=t; el.style.color=c;
  // Nav rail dot güncelle
  const dot=$('dnrNetDot');
  if(dot) dot.style.background=c;
  _lastNetState = s;
  _updateNetTooltip();
}

// ✨ [3.6] Nav rail bağlantı göstergesinin detaylı hover tooltip metnini
// günceller — MQTT broker durumu + kaç arkadaşla P2P (WebRTC) bağlantısı
// olduğu bilgisini birlikte gösterir.
// 🐛 [3.6 FIX] Metni artık data-tip attribute'una değil, doğrudan
// #dnrNetTooltip elemanının içeriğine yazıyor (bkz. mouseenter/mouseleave
// bağlama kısmı, DOMContentLoaded içinde) — CSS ::after'ın overflow:hidden
// tarafından kesilmesi sorununu çözmek için tooltip artık ayrı, sabit
// (fixed) konumlu bir eleman.
let _lastNetState = 'connecting';

let _netTooltipText = '';

function _updateNetTooltip(){
  const stateLabel = {online:'Bağlı', offline:'Bağlantı Kesildi', connecting:'Bağlanıyor...'}[_lastNetState] || 'Bilinmiyor';
  const dcCount = _dcConnectedCount();
  _netTooltipText = [
    `Sinyal sunucusu (MQTT): ${stateLabel}`,
    `P2P bağlantı: ${dcCount} kişi ile aktif`
  ].join('\n');
  const tip = document.getElementById('dnrNetTooltip');
  if(tip && tip.classList.contains('show')) tip.textContent = _netTooltipText;
}

async function broadcast(p, qos=0){
  // [FIX] RTC sinyal tipleri ve MQTT-only tipler rate limit'e TAKILMAMALI.
  // Sorun: ICE adayları trickle ile saniyede 5-15 adet ateşleniyor.
  // Rate limiter (max 5/sn) hemen throttle'a geçiyor, 15sn throttle sırasında
  // private_msg / group_msg da broadcast() üzerinden geçtiği için TAMAMEN duruyordu.
  // Çözüm: Sinyal tipleri rate limit kontrolünden ÖNCE çıkarılıyor.
  const isSignal = _MQTT_ONLY_TYPES.has(p.type) || _RTC_SIG_TYPES.has(p.type);
  if(!isSignal && !_rateLimiter.canPublish()){
    console.warn('[DDOS] Rate limit — sadece kullanıcı mesajları engellendi:', p.type);
    return;
  }
  p.msgId=p.msgId||uid();
  // 🛡️ [YENİ] Sohbet mesajı içeriğini kimlik anahtarımızla imzala (bkz.
  // _signMessageContent tanımı). Grup mesajlarında aynı `msg` nesnesi birden
  // fazla broadcast() çağrısında (her üye için bir kez) paylaşıldığından,
  // zaten imzalanmışsa (p.msg.sig varsa) tekrar imzalanmaz.
  if((p.type==='private_msg'||p.type==='group_msg') && p.msg && !p.msg.sig && ME){
    const _sig = await _signMessageContent(p.msg);
    if(_sig) p.msg.sig = _sig;
  }
  // [sig2] v2 imza (dosya içeriği + replyTo dahil) — v1 `sig` eski istemciler için aynen kalır.
  if((p.type==='private_msg'||p.type==='group_msg') && p.msg && !p.msg.sig2 && ME){
    const _sig2 = await _signMessageContentV2(p.msg);
    if(_sig2) p.msg.sig2 = _sig2;
  }
  if(_RELIABLE_TYPES.includes(p.type)) qos=Math.max(qos,1);
  const targetUser = p.to;

  // ============================================================
  // 🛡️ [HIGH-02] MQTT SADECE SİNYAL KANALI — MESAJ İÇERİĞİ YOK
  // Sinyal tipleri (presence, dc_offer/answer/ice) → MQTT
  // Tüm mesaj içerikleri → WebRTC DataChannel (E2E şifreli)
  // ============================================================
  if(_MQTT_ONLY_TYPES.has(p.type)){
    return _mqttSend(p, qos);
  }

  // ── Belirli bir alıcı var (private / group per-member) ──
  if(targetUser && targetUser !== 'global'){
    const dcPeer = _dcPeers[targetUser];

    // ✅ DC açık → doğrudan gönder (broker görmez)
    if(dcPeer?.dc?.readyState === 'open'){
      try{
        const pkt = await aesEncrypt(p, targetUser);
        if(ME) pkt.f = ME.user_id;
        dcPeer.dc.send(JSON.stringify(pkt));
        console.log('[DC] Mesaj P2P olarak GERÇEKTEN gönderildi →', targetUser, p.type);
        return;
      }catch(e){ console.warn('[DC] Gönderim hatasi:', e.message); }
    }

    // DC baglaniyor -> kalici outbox'a al (DC acilinca gonderilir)
    if(_RELIABLE_TYPES.includes(p.type) && dcPeer?.state === 'connecting'){
      if(_dcPeerIsStale(dcPeer)) _dcRestartIfStale(targetUser);
      _outbox.push({p, qos, t: Date.now()});
      _saveOutbox();
      console.log('[OUTBOX] DC baglaniyor, mesaj kalici outboxa alindi ->', targetUser, p.type);
      return;
    }

    // 📦 Peer çevrimdışı → yerel outbox (DC kurulunca _flushOutbox dener)
    if(_RELIABLE_TYPES.includes(p.type)){
      console.warn('[OUTBOX] DC açık DEĞİL, mesaj outbox\'a kondu (henüz GİTMEDİ) →', targetUser, p.type, 'dcPeer=', dcPeer ? dcPeer.state : '(hiç bağlantı yok)', '_verifiedPeers içinde mi:', _verifiedPeers.has(targetUser));
      _outbox.push({p, qos, t: Date.now()});
      _saveOutbox();
      return;
    }

    // 📡 RTC sinyal tipleri: DC yoksa MQTT'ye fall back (sadece küçük SDP/ICE)
    if(_RTC_SIG_TYPES.has(p.type)){
      return _mqttSend(p, Math.max(qos, 1));
    }
    return;
  }

  // ── Hedefsiz mesaj (gelen sinyal dışı) → MQTT ──
  if(!mq?.connected){ return; }
  const pkt = await aesEncrypt(p, null);
  // 🛡️ [FIX] Gönderen artık düz metin eklenmiyor — bkz. _mqttSend üzerindeki not.
  mq.publish(_obfTopic || ROOM, JSON.stringify(pkt), {qos});
}

// ── Stabilite: gönderilemeyen önemli mesajlar burada bekler (localStorage ile kalıcı) ──
// 🛡️ [SAST-3 FIX] Önceden bu içerik (özel mesaj/grup davet/arkadaşlık metinleri
// dahil) localStorage'a JSON.stringify ile DÜZ METİN yazılıyordu — uygulamanın
// her yerde uyguladığı AES-256-GCM şifreleme garantisini delen bir arka kapıydı.
// Artık MSG_KEY için kullanılan aynı şifreli sarmalayıcı (_lsSetEncrypted/
// _lsGetDecrypted) kullanılıyor. Anahtar henüz hazır değilse (örn. henüz giriş
// yapılmadan) bu sarmalayıcılar otomatik olarak düz metne düşer — bu, önceki
// davranıştan daha kötü değildir, sadece anahtar geldiğinde şifreli hale gelir.
async function _loadOutbox(){
  try{
    const raw = await _lsGetDecrypted(_OUTBOX_KEY);
    if(!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  }catch(e){ return []; }
}

async function _saveOutbox(){
  try{ await _lsSetEncrypted(_OUTBOX_KEY, JSON.stringify(_outbox)); }catch(e){}
}

// Anahtar (giriş/oturum geri yükleme) hazır olduğunda, daha önce düz metin ya
// da farklı bir anahtarla şifrelenmiş olabilecek outbox'ı yeniden okur ve
// bu sırada birikmiş olabilecek yeni öğelerle birleştirir.
async function _reloadOutboxAfterKeyReady(){
  try{
    const stored = await _loadOutbox();
    if(stored.length){
      const seenT = new Set(_outbox.map(it=>it.t+'|'+it.p?.type));
      for(const it of stored){ if(!seenT.has(it.t+'|'+it.p?.type)) _outbox.push(it); }
    }
  }catch(e){}
}

const _OUTBOX_KEY = 'shareview_outbox_v1';

let _outbox=[]; // Senkron erişim için boş başlar — gerçek içerik aşağıda asenkron yüklenir

const _RELIABLE_TYPES=['poll_vote','private_msg','group_msg','group_invite','friend_req','friend_accept','friend_remove','msg_read','group_read','msg_edit','msg_delete','reaction','msg_vanish'];

async function _flushOutbox(){
  if(!_outbox.length) return;
  // 🛡️ [HIGH-02] Outbox sadece DC üzerinden gönderilir — MQTT'ye mesaj içeriği gönderilmez
  const queue = _outbox.splice(0, _outbox.length);
  _saveOutbox();
  for(const item of queue){
    if(Date.now() - item.t > 24*60*60*1000) continue; // 24 saat → iptal
    const targetUser = item.p.to;
    if(!targetUser || targetUser === 'global'){
      _outbox.push(item); // Hedefsiz mesajlar outbox'ta kalsın
      continue;
    }
    const dcPeer = _dcPeers[targetUser];
    if(dcPeer?.dc?.readyState === 'open'){
      try{
        const pkt = await aesEncrypt(item.p, targetUser);
        if(ME) pkt.f = ME.user_id;
        dcPeer.dc.send(JSON.stringify(pkt));
        // ✅ DC ile gönderildi — outbox'a geri EKLEME
      }catch(e){
        _outbox.push(item); // Şifreleme hatası → tekrar dene
      }
    } else {
      // DC henüz açık değil → geri koy, bir sonraki flush'ta tekrar dene
      _outbox.push(item);
    }
  }
  _saveOutbox();
}

// RTC sinyalleri için guaranteed delivery
const broadcastRTC=(p)=>broadcast(p,1);
