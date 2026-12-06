/* ================================================================
 OpenChat — WebRTC DataChannel katmanı: sinyal yönlendirme, bağlantı kurma/kapatma, MQTT yedek gönderimi
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

// user_id → { pc, dc, state, queue, iceQueue }
const _dcPeers = {};

// Bu tipler her zaman MQTT üzerinden gider (DC kurulmadan önce gönderilmesi gereken sinyaller)
// 🛡️ [FIX] 'friend_accept' / 'friend_remove' BURAYA EKLENDİ:
// Bunlar belirli bir kullanıcıya (to: <user_id>) gönderildiği için broadcast()
// içinde "hedefli mesaj" yoluna giriyordu ve bu yol DataChannel'ın AÇIK olmasını
// gerektiriyor. Ama bir arkadaşlık isteği henüz kabul edilmeden DC bağlantısı
// hiç kurulmaz (DC, iki taraf da birbirini arkadaş bilince kurulur). Sonuç:
// kabul eden taraf friend_accept'i gönderiyor ama bu mesaj DC açılana kadar
// kendi yerel outbox'unda (localStorage) bekliyordu — DC ise asla açılmıyordu,
// çünkü onu açacak taraf (istek gönderen) bu mesajı ALAMADAN arkadaş olduğunu
// öğrenemiyordu. Klasik tavuk-yumurta kilitlenmesi. friend_req zaten 'global'
// hedefiyle MQTT üzerinden gittiği için bu sorunu yaşamıyordu; friend_accept/
// friend_remove'u da aynı şekilde MQTT'den göndermek bu kilitlenmeyi çözer.
const _MQTT_ONLY_TYPES = new Set([
  'presence','check_user_id','user_id_taken',
  'dc_offer','dc_answer','dc_ice',
  'friend_accept','friend_remove'
]);

// 🛡️ RTC sinyal tipleri: DC açıksa DC üzerinden, değilse MQTT fallback
// (küçük SDP/ICE paketleri — mesaj içeriği YOK, güvenli)
const _RTC_SIG_TYPES = new Set([
  'rtc_offer','rtc_answer','rtc_ice','rtc_end','rtc_reject','rtc_busy',
  'rtc_renego','rtc_renego_ans','rtc_call',
  'grp_offer','grp_answer','grp_ice','grp_end',
  'grp_call_active','grp_call_ended','call_state',
  'screen_offer','screen_started','screen_ended'
]);

function _isDcSignalForMe(d){
  return !!(ME && d && d.to === ME.user_id && d.from && d.from !== ME.user_id);
}

const _DC_CONNECT_TIMEOUT_MS = 30000;

function _dcPeerIsStale(peer){
  return !!(peer && peer.state === 'connecting' && peer.startedAt && Date.now() - peer.startedAt > _DC_CONNECT_TIMEOUT_MS);
}

function _dcRestartIfStale(userId){
  const peer = _dcPeers[userId];
  if(!_dcPeerIsStale(peer)) return false;
  console.warn('[DC] Connecting zaman asimi, baglanti temizleniyor:', userId);
  _dcClose(userId);
  if(ME && ME.user_id < userId && _verifiedPeers.has(userId)){
    setTimeout(()=>_dcConnect(userId), 0);
  }
  return true;
}

// ── DataChannel bağlantısı başlat (sadece initiator taraf çağırır) ──
async function _dcConnect(userId){
  if(!ME||!rtcCfg) return;
  // 🛡️ [HIGH-03]/[YENİ-H2]/[HIGH-04] Savunma derinliği: çağıran taraf zaten
  // doğrulama yapmış olsa da, burada da kontrol edilir — _dcConnect başka
  // bir yoldan (ileride eklenecek bir kod yolundan) çağrılırsa bile
  // doğrulanmamış bir peer ile bağlantı kurulamaz.
  if(!_verifiedPeers.has(userId)){
    console.warn('[SEC] Doğrulanmamış peer ile WebRTC bağlantısı reddedildi:', userId);
    return;
  }
  const existing = _dcPeers[userId];
  if(existing?.state==='connected') return;
  if(existing?.state==='connecting'){
    if(!_dcPeerIsStale(existing)) return;
    console.warn('[DC] Eski connecting baglantisi temizlenip yeniden deneniyor:', userId);
    _dcClose(userId);
  }

  console.log('[DC] Bağlantı başlatılıyor →', userId);
  _dcPeers[userId] = { pc:null, dc:null, state:'connecting', queue:[], iceQueue:[], startedAt:Date.now() };

  const pc = new RTCPeerConnection(rtcCfg);
  _dcPeers[userId].pc = pc;

  pc.onicecandidate = (e) => {
    if(e.candidate){
      // ICE adayları MQTT üzerinden karşı tarafa iletilir
      _mqttSend({type:'dc_ice', to:userId, from:ME.user_id, cand:e.candidate}, 1);
    }
  };

  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if(s==='failed'||s==='closed'||s==='disconnected'){
      console.log('[DC] Bağlantı durumu:', s, '→', userId);
      if(s==='failed'||s==='closed') _dcClose(userId);
    }
  };

  // DataChannel oluştur (sıralı, güvenilir)
  const dc = pc.createDataChannel('msg', {ordered:true, maxRetransmits:3});
  _setupDC(userId, dc);

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  // Offer MQTT üzerinden gönderilir
  _mqttSend({type:'dc_offer', to:userId, from:ME.user_id, sdp:pc.localDescription}, 1);
}

// ── DataChannel event'lerini kur ──
function _setupDC(userId, dc){
  _dcPeers[userId].dc = dc;

  dc.onopen = () => {
    console.log('[DC] ✅ DataChannel AÇIK →', userId);
    _dcPeers[userId].state = 'connected';
    // Bağlantı kurulurken biriken DC kuyruğunu gönder
    const q = _dcPeers[userId].queue.splice(0);
    q.forEach(raw => { try{ dc.send(raw); }catch(e){} });
    // 🛡️ [HIGH-02] Outbox'ta bekleyen mesajları DC üzerinden gönder
    _flushOutbox();
    // 🛡️ [ORTA RİSK FIX — Denetim Raporu Bulgu #8] Avatar ve özel durumu
    // artık YALNIZCA bu arkadaşa, DC üzerinden uçtan uca şifreli gönder —
    // genel presence yayınında bulunmuyorlar (bkz. sendPresence, handleSig).
    if(ME){
      broadcast({type:'profile_sync', to:userId, from:ME.user_id,
        avatar:ME.avatar||null,
        customEmoji:(window.myCustomStatus&&myCustomStatus.emoji)||'',
        customText:(window.myCustomStatus&&myCustomStatus.text)||''
      }).catch(()=>{});
    }
    updateFriends();
  };

  dc.onclose   = () => { console.log('[DC] Kapalı:', userId); _dcClose(userId); };
  dc.onerror   = (e) => { console.warn('[DC] Hata:', userId, e); _dcClose(userId); };

  dc.onmessage = async (e) => {
    try{
      const pkt = JSON.parse(e.data);
      // Güvenlik: from hint'i kontrol et
      const fromHint = (typeof pkt.f==='string' && isWhitelisted(pkt.f)) ? pkt.f : null;
      const d = await aesDecrypt(pkt, fromHint);
      if(!d){ console.warn('[DC][SEC] Çözülemeyen DC paketi, atlandı.'); return; }
      // 🛡️ [YENİ-SEC] Aynı e2e-anahtar-sahipliği kontrolü DC girişinde de
      // uygulanıyor (bkz. mq.on('message') içindeki not).
      if(d._e2eKeyOwner){
        if(d.from && d.from!==d._e2eKeyOwner){
          console.warn('[DC][SEC] e2e paket kimlik sahteciliği tespit edildi, reddedildi. İddia edilen from:', d.from, 'gerçek anahtar sahibi:', d._e2eKeyOwner);
          return;
        }
        // 🛡️ [YENİ-SEC] Kalıcı bir "bu paket e2e ile kriptografik olarak
        // kimliklendirildi" bayrağı bırak — hassas yetki-taşıyan tipler
        // (group_update, group_kick, msg_edit/delete, msg_react) bu bayrak
        // yoksa (yani sadece paylaşılan bootstrap anahtarıyla çözüldüyse)
        // `from` alanına HİÇ güvenmeyip reddedecek (bkz. handleSig).
        d._isE2E = true;
        delete d._e2eKeyOwner;
      }
      // 🛡️ [YENİ-SEC — KRİTİK] "from" alanı bağlantı kimliğine bağlanıyor.
      // Önceden `d.from` sadece genel whitelist'e (arkadaş listesi) karşı
      // kontrol ediliyordu — bu DC bağlantısının GERÇEKTEN KİME AİT olduğuna
      // hiç bakılmıyordu. Yani kimlik doğrulaması yapılmış arkadaşınız A,
      // size gönderdiği (şifreli) paketin İÇİNDEKİ `from` alanına başka bir
      // arkadaşınızın (B) kullanıcı adını yazarak, B'nin sizinle konuştuğu
      // sohbete mesaj enjekte edebilir, B'nin mesajlarını "sizin adınıza"
      // düzenleyip silebilir, ya da B'nin okundu bilgisini/reaksiyonunu taklit
      // edebilirdi — çünkü `from` alanı, paketin GERÇEKTEN geldiği (kimliği
      // handshake sırasında doğrulanmış) DataChannel bağlantısıyla hiç
      // eşleştirilmiyordu. Artık bu DC bağlantısı (_setupDC'ye verilen
      // `userId` — kimliği zaten _ensurePeerVerified ile doğrulanmış) ile
      // paket içindeki `from` alanı birebir eşleşmek ZORUNDA.
      if(d.from && d.from !== userId){
        console.warn('[DC][SEC] "from" alanı bu bağlantının doğrulanmış kimliğiyle eşleşmiyor, reddedildi. Bağlantı:', userId, 'İddia edilen from:', d.from);
        return;
      }
      // 🛡️ [YENİ-SEC] Bu DC bağlantısı zaten _ensurePeerVerified ile
      // doğrulanmış TEK bir kimliğe (userId) bağlı ve `from` bununla
      // birebir eşleşiyor (yukarıdaki kontrol) — dolayısıyla şifreleme
      // türü (e2e/bs) fark etmeksizin `from` burada zaten güvenilir.
      if(d.from) d._isE2E = true;
      if(d.from && !isWhitelisted(d.from)){ console.warn('[DC][SEC] Whitelist dışı kaynak'); return; }
      // DC'den gelen mesajlar için de rate limit uygula
      if(d.from && ME && d.from !== ME.user_id){
        const key='dc_in_'+d.from;
        if(!_rateLimiter._incomingTimes) _rateLimiter._incomingTimes={};
        const t=Date.now();
        if(!_rateLimiter._incomingTimes[key]) _rateLimiter._incomingTimes[key]=[];
        _rateLimiter._incomingTimes[key]=_rateLimiter._incomingTimes[key].filter(x=>t-x<5000);
        if(_rateLimiter._incomingTimes[key].length>30){ console.warn('[DC][DDOS] Spam atlandı:',d.from); return; }
        _rateLimiter._incomingTimes[key].push(t);
      }
      handleSig(d);
    }catch(ex){ console.warn('[DC] Mesaj işleme hatası:', ex); }
  };
}

// ── Gelen dc_offer'a cevap ver (alıcı taraf) ──
async function _dcHandleOffer(d){
  if(!ME||!rtcCfg) return;
  if(!_isDcSignalForMe(d)){
    console.warn('[DC][SEC] Hedefi bu istemci olmayan dc_offer atlandi:', d?.from, '->', d?.to);
    return;
  }
  if(d.sdp?.type !== 'offer'){
    console.warn('[DC][SEC] Gecersiz dc_offer SDP atlandi:', d?.from);
    return;
  }
  const userId = d.from;

  // 🛡️ [HIGH-03]/[YENİ-H2]/[HIGH-04] Teklifi (offer) kabul etmeden ÖNCE
  // gönderenin sunucu onaylı kimlik pasaportunu doğrula (son presence'ından
  // önbelleğe alınan bilgiyle). Doğrulanamazsa — tahrif edilmiş/sahte
  // kimlik, olası MITM — bağlantı kurulmaz, RTCPeerConnection açılmaz.
  const verified = await _ensurePeerVerified(userId);
  if(!verified){
    console.warn('[SEC] Doğrulanamayan kimlikten gelen dc_offer reddedildi:', userId);
    if(typeof showToast==='function') showToast('⚠️ Güvenlik Uyarısı', '"'+userId+'" için kimlik doğrulanamadı, bağlantı reddedildi.');
    return;
  }

  console.log('[DC] Offer alındı ←', userId);

  // Önceki bağlantıyı temizle
  if(_dcPeers[userId]?.pc) _dcClose(userId);

  _dcPeers[userId] = { pc:null, dc:null, state:'connecting', queue:[], iceQueue:[], startedAt:Date.now() };
  const pc = new RTCPeerConnection(rtcCfg);
  _dcPeers[userId].pc = pc;

  pc.onicecandidate = (e) => {
    if(e.candidate) _mqttSend({type:'dc_ice', to:userId, from:ME.user_id, cand:e.candidate}, 1);
  };

  pc.ondatachannel = (e) => { _setupDC(userId, e.channel); };

  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if(s==='failed'||s==='closed') _dcClose(userId);
  };

  await pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
  // Bekleyen ICE adaylarını uygula
  for(const cand of (_dcPeers[userId].iceQueue||[])){
    try{ await pc.addIceCandidate(new RTCIceCandidate(cand)); }catch(e){}
  }
  _dcPeers[userId].iceQueue = [];

  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  _mqttSend({type:'dc_answer', to:userId, from:ME.user_id, sdp:pc.localDescription}, 1);
}

// ── Gelen dc_answer'ı uygula ──
async function _dcHandleAnswer(d){
  if(!_isDcSignalForMe(d)){
    console.warn('[DC][SEC] Hedefi bu istemci olmayan dc_answer atlandi:', d?.from, '->', d?.to);
    return;
  }
  if(d.sdp?.type !== 'answer'){
    console.warn('[DC][SEC] Gecersiz dc_answer SDP atlandi:', d?.from);
    return;
  }
  const peer = _dcPeers[d.from];
  if(!peer?.pc){ console.warn('[DC] Answer için PC bulunamadı:', d.from); return; }
  if(peer.pc.signalingState !== 'have-local-offer'){
    console.warn('[DC] Beklenmeyen answer atlandi:', d.from, 'state=', peer.pc.signalingState);
    return;
  }
  try{
    await peer.pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
    for(const cand of (peer.iceQueue||[])){
      try{ await peer.pc.addIceCandidate(new RTCIceCandidate(cand)); }catch(e){}
    }
    peer.iceQueue = [];
  }catch(e){ console.warn('[DC] Answer hatası:', e); }
}

// ── Gelen ICE adayını uygula ──
async function _dcHandleIce(d){
  if(!_isDcSignalForMe(d)){
    console.warn('[DC][SEC] Hedefi bu istemci olmayan dc_ice atlandi:', d?.from, '->', d?.to);
    return;
  }
  const peer = _dcPeers[d.from];
  if(!peer){ return; }
  if(!d.cand) return;
  if(peer.pc?.remoteDescription){
    try{ await peer.pc.addIceCandidate(new RTCIceCandidate(d.cand)); }catch(e){}
  } else {
    // Remote description henüz gelmedi — kuyruğa al
    if(!peer.iceQueue) peer.iceQueue=[];
    peer.iceQueue.push(d.cand);
  }
}

// ── DataChannel bağlantısını kapat ve temizle ──
function _dcClose(userId){
  const peer = _dcPeers[userId];
  if(!peer) return;
  try{ peer.dc?.close(); }catch(e){}
  try{ peer.pc?.close(); }catch(e){}
  delete _dcPeers[userId];
}

// ── Kaç peer ile DC bağlantısı var? (durum göstergesi için) ──
function _dcConnectedCount(){
  return Object.values(_dcPeers).filter(p=>p.state==='connected').length;
}

// ── Doğrudan MQTT'ye gönder (sinyal mesajları için — DC bypass) ──
async function _mqttSend(p, qos=0){
  if(!mq?.connected) return;
  const pkt = await aesEncrypt(p, p.to||null);
  // 🛡️ [FIX] "pkt.f = ME.user_id" KALDIRILDI — broker'a artık gönderenin
  // kimliği düz metin gitmiyor. Açık/herkese açık bir broker dinlenirse bile
  // kimin ne zaman mesaj attığı görünmesin diye; alıcı taraf gönderenin kimliğini
  // şifreyi açtıktan SONRA paketin içinden (d.from) öğrenir (bkz. aesDecrypt).
  mq.publish(_obfTopic||ROOM, JSON.stringify(pkt), {qos});
}
