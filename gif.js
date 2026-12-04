/* ================================================================
 OpenChat — GIF gönderme (modal, URL doğrulama, sendGif)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir;
 DOM/ağ erişimi çağrı anında yapılır. app.js'ten ÖNCE yüklenir (index.html).
 ================================================================ */

window.openGifModal=()=>{
  const m=$('gifUrlModal');
  m.style.display='flex';
  setTimeout(()=>$('gifUrlInput').focus(),100);
};
window.closeGifModal=()=>{
  $('gifUrlModal').style.display='none';
  $('gifUrlInput').value='';
};
window.submitGifUrl=()=>{
  const raw=$('gifUrlInput').value.trim();
  if(!raw){showToast('Hata','GIF URL giriniz.');return;}
  // [3.8.1] Giphy/Imgur sayfa adreslerini görsel adresine çevir
  const url=normalizeGifUrl(raw);
  // 🛡️ [AZ RİSK FIX] Yalnızca güvenilir GIF CDN'lerinden gelen bağlantılara izin ver.
  if(!url||!sanitizeGifUrl(url)){
    if(/tenor\.com\/view\//i.test(raw)) showToast('Tenor Bağlantısı','Tenor sayfa adresi çalışmaz. GIF üzerine sağ tıkla → "Görsel adresini kopyala" (media.tenor.com ile başlayan) bağlantıyı yapıştır.');
    else showToast('Hata','Yalnızca Tenor (media.tenor.com), Giphy veya Imgur GIF bağlantılarına izin veriliyor.');
    return;
  }
  closeGifModal();
  sendGif(url);
};
window.sendGif=url=>{
  if(!chatId)return;
  const msgId=uid();
  _sessionFiles.set(msgId, url); // URL'yi de oturum belleğine al
  const msg={id:msgId,from:ME.user_id,text:'GIF',time:gt(),fileType:'gif',fileData:url};
  // 🐛 [3.8.1] GIF bağlantısı küçük — kalıcı sakla. Eskiden '__session__' referansı yazılıyor,
  // sayfa yenilenince bellek boşalıp GIF "yazı" olarak görünüyordu.
  const _persist=_isPersistentGifMsg(msg);
  const db=getDB();
  if(chatType==='private'){
    const k=[ME.user_id,chatId].sort().join('_');
    if(!db.messages[k])db.messages[k]=[];
    db.messages[k].push(_persist?{...msg}:{...msg, fileData:'__session__'+msgId});
    saveDB(db);
    broadcast({type:'private_msg',to:chatId,from:ME.user_id,msg});
  } else {
    const k='g_'+chatId;
    if(!db.messages[k])db.messages[k]=[];
    db.messages[k].push(_persist?{...msg}:{...msg, fileData:'__session__'+msgId});
    saveDB(db);
    const g=db.groups[chatId];
    g.members.forEach(m=>{if(m!==ME.user_id)broadcast({type:'group_msg',to:m,groupId:chatId,from:ME.user_id,msg});});
  }
  renderChat();
};
