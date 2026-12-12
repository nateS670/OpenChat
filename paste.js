// OpenChat — panodan resim yapıştırma (Ctrl+V): seçme, önizleme çubuğu, onayla/iptal.
// Yalnızca tanımlar içerir; `paste` olay dinleyicisi app.js'te kayıtlıdır.
// Güvenlik: yalnızca PNG/JPEG/GIF/WebP (SVG ve diğer türler yok), metin de varsa normal metin
// yapıştırması bozulmaz, hemen GÖNDERİLMEZ (önizleme + onay) ve onay anında sohbet değiştiyse iptal edilir.
const PASTE_IMG_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const PASTE_MAX_BYTES = 10 * 1024 * 1024; // sendFile ile aynı sınır
let _pendingPaste = null; // { file, chatId }

function _pickPastedImage(cd){
  try{
    if(!cd) return null;
    // Excel/Word gibi uygulamalar metin + resim birlikte koyar: metin varsa normal yapıştırma kalsın
    if(cd.getData && (cd.getData('text/plain') || '').length > 0) return null;
    const items = cd.items ? [...cd.items] : [];
    for(const it of items){
      if(it.kind !== 'file' || !PASTE_IMG_TYPES.has(it.type)) continue;
      const f = it.getAsFile();
      if(f && f.size > 0 && f.size <= PASTE_MAX_BYTES && PASTE_IMG_TYPES.has(f.type)) return f;
    }
  }catch(e){}
  return null;
}

function _hidePasteBar(){
  _pendingPaste = null;
  const bar = document.getElementById('pasteBar');
  if(bar) bar.remove();
}

function _showPasteBar(file, forChat){
  _hidePasteBar();
  const anchor = document.getElementById('replyBar');
  if(!anchor || !anchor.parentNode) return false;
  _pendingPaste = { file, chatId: forChat };
  const bar = document.createElement('div');
  bar.id = 'pasteBar'; bar.className = 'reply-bar';
  const img = document.createElement('img');
  img.alt = ''; img.style.cssText = 'max-height:64px;max-width:120px;border-radius:8px;object-fit:cover';
  const rd = new FileReader();
  rd.onload = () => { if(_pendingPaste && _pendingPaste.file === file) img.src = rd.result; };
  rd.readAsDataURL(file);
  const txt = document.createElement('span');
  txt.className = 'reply-txt'; txt.style.flex = '1';
  const q = document.createElement('span'); q.textContent = 'Panodaki resim gönderilsin mi?';
  const who = document.createElement('b'); who.textContent = ' → ' + forChat; // textContent: kullanıcı adı güvenli
  txt.append(q, who);
  const ok = document.createElement('button');
  ok.type = 'button'; ok.id = 'pasteSendBtn'; ok.textContent = 'Gönder'; ok.style.cssText = 'padding:6px 14px;border:none;border-radius:10px;font-weight:700;cursor:pointer;background:var(--primary);color:#fff';
  ok.addEventListener('click', _sendPastedImage);
  const no = document.createElement('button');
  no.type = 'button'; no.id = 'pasteCancelBtn'; no.textContent = '✕'; no.title = 'İptal';
  no.style.cssText = 'background:none;border:none;cursor:pointer;font-size:16px;color:inherit';
  no.addEventListener('click', _hidePasteBar);
  bar.append(img, txt, ok, no);
  anchor.parentNode.insertBefore(bar, anchor);
  return true;
}

function _sendPastedImage(){
  const p = _pendingPaste;
  _hidePasteBar();
  if(!p) return;
  if(typeof chatId === 'undefined' || chatId !== p.chatId){
    showToast('Gönderilmedi', 'Sohbet değişti, resim gönderilmedi.');
    return;
  }
  window.sendFile({ files: [p.file], value: '' });
}
