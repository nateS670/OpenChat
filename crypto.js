/* ================================================================
 OpenChat — kriptografi yardımcıları (3.8.1)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı): base64 dönüşümü,
 PBKDF2 şifre özeti, zamanlama-güvenli karşılaştırma, mesaj imza kanonik biçimi.
 Anahtar/durum tutmaz, DOM'a dokunmaz. tests/protocol.test.js ile test edilir.
 index.html'de utils.js'ten sonra, app.js'ten ÖNCE yüklenmelidir.
 ================================================================ */

// ── PBKDF2-SHA256 — 310.000 iterasyon ────────────────────────────
async function _pbkdf2Hash(password, saltHex){
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey(
    'raw', enc.encode(password), {name:'PBKDF2'}, false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name:'PBKDF2', salt:_hexToBytes(saltHex), iterations:310_000, hash:'SHA-256' },
    keyMat, 256
  );
  return Array.from(new Uint8Array(bits)).map(b=>b.toString(16).padStart(2,'0')).join('');
}

// ── Timing-safe karşılaştırma ─────────────────────────────────────
function _safeCompare(a, b){
  if(a.length !== b.length) return false;
  let diff=0;
  for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ══════════════════════════════════════════════════════════════════
// 🛡️ [YENİ] Mesaj Bazlı İmzalama
// Şu ana kadar yalnızca presence paketleri imzalanıyordu; asıl sohbet
// mesajlarının bütünlüğü sadece DTLS (WebRTC) + AES-GCM taşıma şifrelemesine
// dayanıyordu. Bu, taşıma katmanında bir sorun olsa bile (ör. yanlış
// eşleşen bir AES anahtarı, ileride keşfedilecek bir hata) mesaj
// sahteciliğinin sessizce geçebileceği anlamına geliyordu. Artık HER
// private_msg/group_msg, presence'ta kullanılanla AYNI kimlik anahtarıyla
// (Ed25519/ECDSA-P256) imzalanıyor ve alıcı tarafta, o peer için zaten
// doğrulanmış+pinlenmiş genel anahtarla (bkz. _peerSigningKeys, doldurulduğu
// yer: _verifyPeerPassport) doğrulanıyor.
// Geriye dönük uyumluluk: imzasız (eski/güncellenmemiş istemciden gelen)
// mesajlar reddedilmiyor — sadece "doğrulandı" bilgisi yok sayılıyor.
// Sadece imza VARSA ve geçersizse (gerçek bir tahrifat/sahtecilik işareti)
// kullanıcıya görsel bir uyarı gösteriliyor (bkz. renderChat).
// ══════════════════════════════════════════════════════════════════
function _msgSigCanon(msg){
  // Mesajın bütünlüğü açısından kritik alanları deterministik biçimde birleştir.
  return [msg.id||'', msg.from||'', msg.text||'', msg.time||'', msg.fileType||'', msg.fileName||''].join('|');
}

const _b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const _u8  = s => new Uint8Array([...atob(s)].map(c=>c.charCodeAt(0)));

// ── [sig2] Mesaj imzası v2 ──────────────────────────────────────────
// v1 (_msgSigCanon) alanları '|' ile birleştirir ve fileData/replyTo'yu kapsamaz.
// v2: JSON dizisi (belirsizlik yok) + dosya içeriğinin SHA-256 özeti + replyTo.
// v1 imzası (msg.sig) eski istemciler için DEĞİŞMEDEN kalır; v2 msg.sig2 alanında gider.
// Bkz. docs/design/message-signature-coverage.md
async function _sha256Hex(str){
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(d), b=>b.toString(16).padStart(2,'0')).join('');
}
async function _msgFileHashHex(msg){
  return (msg && typeof msg.fileData === 'string' && msg.fileData) ? _sha256Hex(msg.fileData) : '';
}
function _msgSigCanonV2(msg, fileHashHex){
  const s = v => (typeof v === 'string' ? v : '');
  const rt = (msg.replyTo && typeof msg.replyTo === 'object')
    ? [s(msg.replyTo.id), s(msg.replyTo.from), s(msg.replyTo.text)] : null;
  return JSON.stringify([
    'oc-msg-sig-v2',
    msg.id||'', msg.from||'', msg.text||'', msg.time||'', msg.fileType||'', msg.fileName||'',
    (typeof msg.fileSize === 'number' && isFinite(msg.fileSize)) ? msg.fileSize : null,
    fileHashHex || '',
    rt,
  ]);
}
