/* ================================================================
 OpenChat — link önizleme (YouTube küçük resmi; ağ isteği yok)
 app.js'ten taşındı; 3.8.2'de çalışmayan ağ istekleri (allorigins, YouTube oEmbed) kaldırıldı. Yalnızca tanımlar içerir;
 DOM/ağ erişimi çağrı anında yapılır. app.js'ten ÖNCE yüklenir (index.html).
 ================================================================ */

// ── YouTube video ID çıkar ──────────────────────────────────────
function extractYoutubeId(url){
  const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

const _lpCache={};

async function fetchLinkPreview(url){
  if(_lpCache[url]) return _lpCache[url];

  let lp = null;

  // ── YouTube: başlık için ağ isteği YOK — CSP (connect-src) üçüncü taraf isteklerine izin vermez ──
  // Küçük resim <img> ile yüklenir (img-src https: izinli); başlık genel bir metindir.
  const ytId = extractYoutubeId(url);
  if(ytId){
    lp = {
      url,
      type: 'youtube',
      ytId,
      title:   'YouTube Video',
      author:  '',
      thumb:   `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
      domain:  'youtube.com',
      favicon: 'https://www.youtube.com/favicon.ico',
    };
    _lpCache[url] = lp;
    return lp;
  }

  // Genel siteler: önizleme yok. Eskiden allorigins vekil sunucusu kullanılıyordu; hem CSP
  // tarafından engelleniyordu (hiç çalışmıyordu) hem de bağlantıyı üçüncü tarafa sızdıracaktı.
  // Eski sürümlerden gelen 'general' önizlemeler yine de alınır ve çizilir (link_preview_update).
  return null;
}

// ── Mesaj gönderildikten sonra URL varsa önizleme çek ────────────
async function enrichWithLinkPreview(msgId, text, convKey){
  const urlMatch = text.match(/https?:\/\/[^\s<>"]{10,}/);
  if(!urlMatch) return;
  const lp = await fetchLinkPreview(urlMatch[0]);
  if(!lp || (!lp.title && lp.type !== 'youtube')) return;
  const db = getDB();
  const msgs = db.messages[convKey] || [];
  const m = msgs.find(x => x.id === msgId);
  if(m && !m.linkPreview){
    m.linkPreview = lp;
    saveDB(db);
    // Alıcıya da link preview verisini gönder (broadcast)
    const lpMsg = {type:'link_preview_update', msgId, convKey, lp};
    if(chatType==='private') broadcast({...lpMsg, to:chatId, from:ME.user_id});
    else{
      const g=db.groups[chatId];
      g&&g.members.forEach(mbr=>{ if(mbr!==ME.user_id) broadcast({...lpMsg, to:mbr, groupId:chatId, from:ME.user_id}); });
    }
    if(chatId&&(convKey===([ME.user_id,chatId].sort().join('_'))||convKey==='g_'+chatId)) renderChat();
  }
}
