/* ================================================================
 OpenChat — saf yardımcılar (3.8.1)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Bu dosya DOM, ağ
 veya uygulama durumuna dokunmaz; tests/utils.test.js ile test edilir.
 index.html'de app.js'ten ÖNCE yüklenmelidir.
 ================================================================ */

function _hexToBytes(hex){ return new Uint8Array(hex.match(/.{2}/g).map(b=>parseInt(b,16))); }

// ── localStorage ↔ ArrayBuffer base64 yardımcıları ──────────────
function _ab2b64(ab){
  const bytes = new Uint8Array(ab);
  let s = '';
  for(let i=0; i<bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function _b642ab(b64){
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for(let i=0; i<s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

async function _fingerprintIdentityPubKey(rawPubKeyU8){
  const raw = await crypto.subtle.digest('SHA-256', rawPubKeyU8);
  return [...new Uint8Array(raw)].map(b=>b.toString(16).padStart(2,'0')).join('');
}

// 🛡️ [YENİ-H3] Link URL sanitizer — javascript:/vbscript:/data: protokollerini reddeder
// onclick attribute'u yerine data-lp-url + event delegation pattern'ı kullanılır
function sanitizeLinkUrl(url){
  if(!url || typeof url !== 'string') return null;
  const trimmed = url.trim().toLowerCase().replace(/\s+/g,'');
  if(!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return null;
  return escHtml(url.trim()); // Attribute injection'ı önle
}

function escHtml(t){
  // 🛡️ [KRİTİK FIX] Tek tırnak (') artık da kaçırılıyor — önceden yalnızca
  // &, <, >, " kaçırılıyordu. Şu an tüm öznitelikler çift tırnakla
  // yazıldığı için doğrudan istismar edilebilir değildi, ama savunma
  // derinliği (defense-in-depth) için eklendi.
  return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// 🛡️ [HIGH-06] Avatar URL dogrulaması — javascript:, data:text, vbscript: reddedilir
function sanitizeAvatarUrl(url){
  if(!url||typeof url!=='string') return null;
  if(url.startsWith('data:image/')&&url.length<2_000_000) return url;
  if(/^https:\/\//.test(url)) return url;
  return null;
}

// 🛡️ [AZ RİSK FIX — Denetim Raporu Bulgu #10] GIF URL'leri artık yalnızca
// bilinen büyük GIF sağlayıcılarından kabul ediliyor. Önceden HERHANGİ bir
// https:// URL'sine izin veriliyordu (kullanıcı serbestçe bir GIF linki
// yapıştırabiliyordu) — kötü niyetli bir eş, alıcı istemcinin otomatik
// yüklediği bu görsel isteğini bir "izleme pikseli" gibi kullanıp alıcının
// IP adresini/User-Agent'ını öğrenmek için kendi sunucusuna işaret eden
// bir URL gönderebilirdi. Artık yalnızca aşağıdaki güvenilir CDN'ler kabul
// ediliyor; bu kontrol hem GÖNDERİRKEN (submitGifUrl) hem de ALIRKEN
// (renderChat) uygulanıyor — kötü niyetli/özel bir istemci gönderim
// tarafındaki kontrolü atlasa bile alıcı yine reddeder.
const _TRUSTED_GIF_HOSTS = [
  'media.tenor.com','tenor.com','c.tenor.com',
  'media.giphy.com','giphy.com',
  'media0.giphy.com','media1.giphy.com','media2.giphy.com','media3.giphy.com','media4.giphy.com',
  'i.imgur.com','imgur.com',
];
// 🐛 [3.8.1] Kullanıcılar çoğunlukla GIF'in SAYFA adresini yapıştırıyor (giphy.com/gifs/...,
// imgur.com/xyz) — bunlar <img> ile yüklenmez, "GIF" alt metni yazı olarak kalırdı.
// Giphy/Imgur sayfa adreslerini doğrudan görsel adresine çeviriyoruz. Tenor sayfa
// adreslerinden (tenor.com/view/...) görsel adresi türetilemez → null döner.
function normalizeGifUrl(raw){
  if(!raw||typeof raw!=='string') return null;
  let url=raw.trim();
  if(url.startsWith('data:image/')) return url;
  let u; try{ u=new URL(url); }catch(e){ return null; }
  if(u.protocol!=='https:') return null;
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  if(host==='giphy.com'){
    const m=u.pathname.match(/^\/(?:gifs|stickers|clips|embed)\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/);
    if(m) return `https://media.giphy.com/media/${m[1]}/giphy.gif`;
    return null;
  }
  if(host==='imgur.com'){
    const m=u.pathname.match(/^\/(?:a\/|gallery\/)?([A-Za-z0-9]{5,8})\/?$/);
    if(m && !/^\/(?:a|gallery)\//.test(u.pathname)) return `https://i.imgur.com/${m[1]}.gif`;
    return null;
  }
  if(host==='i.imgur.com') return url.replace(/\.gifv(\?.*)?$/i,'.gif');
  if(host==='tenor.com'){ return /\.(gif|webp)$/i.test(u.pathname)?url:null; }
  return url;
}
// Kalıcı saklanabilir (küçük, güvenilir) GIF bağlantısı mı? — oturum belleğine çevrilmez
function _isPersistentGifMsg(msg){
  return !!(msg&&msg.fileType==='gif'&&typeof msg.fileData==='string'&&!msg.fileData.startsWith('data:')&&msg.fileData.length<2048&&sanitizeGifUrl(msg.fileData));
}
function sanitizeGifUrl(url){
  if(!url||typeof url!=='string') return null;
  if(url.startsWith('data:image/')&&url.length<2_000_000) return url;
  if(!/^https:\/\//.test(url)) return null;
  try{
    const host=new URL(url).hostname.toLowerCase();
    if(_TRUSTED_GIF_HOSTS.some(h=>host===h||host.endsWith('.'+h))) return url;
  }catch(e){}
  return null;
}

// 🛡️ [ÇOK KRİTİK FIX — Denetim Raporu Bulgu #3 & #5] Dosya/mesaj içeriği
// (fileData) WebRTC DataChannel üzerinden PEER'DAN gelir — yani gönderen
// tarafın normal dosya-yükleme arayüzünden geçtiğinin HİÇBİR garantisi
// yoktur. Değiştirilmiş/özel bir istemci `fileData` alanına
// `javascript:...` gibi bir URI koyup bunu doğrudan `src`/`href`
// özniteliğine yazdırabilirdi (attribute-injection / XSS). Bu fonksiyon,
// dosya indirme bağlantıları için YALNIZCA `data:` şemasına izin verir —
// gerçek bir yüklenmiş dosya HER ZAMAN bir data: URL'sidir, başka hiçbir
// şema (javascript:, vbscript:, http(s):, blob: vb.) burada meşru değildir.
function sanitizeFileDataUrl(url){
  if(!url||typeof url!=='string') return null;
  if(url.startsWith('data:')&&url.length<20_000_000) return url;
  return null;
}

// Yanıt (alıntı) önizlemesi: replyTo alanını gönderen yazar, bu yüzden sahte alıntı gösterebilir.
// Alıntılanan mesaj bu cihazda varsa yazar ve metin YEREL kopyadan alınır (replyTo'daki değerler yok sayılır);
// yoksa alıntı olduğu gibi gösterilir ama verified:false ile işaretlenir.
function _resolveReplyQuote(replyTo, msgs){
  const rt = (replyTo && typeof replyTo === 'object') ? replyTo : {};
  const id = typeof rt.id === 'string' ? rt.id : '';
  const local = id && Array.isArray(msgs) ? msgs.find(x => x && x.id === id) : null;
  if(local){
    return { from: String(local.from||''), text: local.deleted ? '' : String(local.text||''), verified: true };
  }
  return { from: typeof rt.from === 'string' ? rt.from : '', text: typeof rt.text === 'string' ? rt.text : '', verified: false };
}

// ── Mesaj metni biçimlendirme (3.8.2) ─────────────────────────────────────
// Girdi ham metindir; çıktı HER ZAMAN güvenli HTML'dir: kullanıcı metni yalnızca escHtml ile
// geçer, etiketler sabit bir listeden gelir (b, i, s, code, span, a) ve tek öznitelik içeren
// bağlantı etiketinin href'i sanitizeLinkUrl'den geçer.
// Sıra önemli: (1) kod blokları ve satır içi kod, (2) bağlantılar — ikisi de yer tutucuya
// alınır, böylece içlerinde biçimlendirme yapılmaz; (3) kalan metin kaçırılır; (4) vurgu;
// (5) alıntı; (6) yer tutucular geri konur. Vurgu desenleri sınırlı uzunlukta (ReDoS yok).
function formatMsgText(raw){
  let s = String(raw == null ? '' : raw).replace(/\u0000/g, '');
  const stash = [];
  const put = h => { stash.push(h); return '\u0000' + (stash.length - 1) + '\u0000'; };

  s = s.replace(/```([\s\S]{1,4000}?)```/g, (m, c) => put('<code class="md-block">' + escHtml(c.replace(/^\n|\n$/g, '')) + '</code>'));
  s = s.replace(/`([^`\n]{1,2000})`/g, (m, c) => put('<code class="md-code">' + escHtml(c) + '</code>'));

  s = s.replace(/https?:\/\/[^\s<>"'`\u0000]+/g, m => {
    let url = m, tail = '';
    for(;;){
      const last = url.slice(-1);
      if(/[.,;:!?\]]/.test(last)){ tail = last + tail; url = url.slice(0, -1); continue; }
      if(last === ')' && (url.match(/\)/g) || []).length > (url.match(/\(/g) || []).length){ tail = last + tail; url = url.slice(0, -1); continue; }
      break;
    }
    const safe = sanitizeLinkUrl(url);
    if(!safe) return m;
    return put('<a href="' + safe + '" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;opacity:.85" data-act="_uiNoop" data-stop="1">' + escHtml(url) + '</a>') + tail;
  });

  s = escHtml(s);

  if(s.length <= 8000){
    s = s.replace(/\*\*([^\s*](?:[^\n*]{0,300}[^\s*])?)\*\*/g, '<b>$1</b>');
    s = s.replace(/~~([^\s~](?:[^\n~]{0,300}[^\s~])?)~~/g, '<s>$1</s>');
    s = s.replace(/(^|[^\w*])\*([^\s*](?:[^\n*]{0,300}[^\s*])?)\*(?![\w*])/g, '$1<i>$2</i>');
    s = s.replace(/(^|[^\w_])_([^\s_](?:[^\n_]{0,300}[^\s_])?)_(?![\w_])/g, '$1<i>$2</i>');
  }
  s = s.replace(/^&gt; ?([^\n]*)(\n|$)/gm, '<span class="md-quote">$1</span>');

  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => stash[+i] || '');
}
