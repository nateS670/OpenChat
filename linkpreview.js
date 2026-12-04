/* ================================================================
 OpenChat — link önizleme (YouTube oEmbed ve sayfa meta)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir;
 DOM/ağ erişimi çağrı anında yapılır. app.js'ten ÖNCE yüklenir (index.html).
 ================================================================ */

// ── YouTube video ID çıkar ──────────────────────────────────────
function extractYoutubeId(url){
  const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

// ── oEmbed ile YouTube metadata çek (API key gerektirmez) ────────
async function fetchYoutubeOEmbed(url){
  try{
    const oe = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`, {signal: AbortSignal.timeout(5000)});
    if(!oe.ok) return null;
    return await oe.json();
  }catch(e){ return null; }
}

const _lpCache={};

async function fetchLinkPreview(url){
  if(_lpCache[url]) return _lpCache[url];

  let lp = null;

  // ── YouTube: oEmbed + thumbnail direkt ─────────────────────────
  const ytId = extractYoutubeId(url);
  if(ytId){
    const oe = await fetchYoutubeOEmbed(url);
    lp = {
      url,
      type: 'youtube',
      ytId,
      title:   oe?.title  || 'YouTube Video',
      author:  oe?.author_name || '',
      thumb:   `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
      domain:  'youtube.com',
      favicon: 'https://www.youtube.com/favicon.ico',
    };
    _lpCache[url] = lp;
    return lp;
  }

  // ── Genel site: allorigins proxy ────────────────────────────────
  try{
    const proxy = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`;
    const r = await fetch(proxy, {signal: AbortSignal.timeout(6000)});
    if(!r.ok) return null;
    const j = await r.json();
    const html = j.contents || '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const g = (sel, attr) => { const el=doc.querySelector(sel); return el?(attr?el.getAttribute(attr):el.textContent?.trim()):null; };
    const title  = g('meta[property="og:title"]','content') || g('meta[name="twitter:title"]','content') || g('title') || '';
    const desc   = g('meta[property="og:description"]','content') || g('meta[name="description"]','content') || '';
    const image  = g('meta[property="og:image"]','content') || g('meta[name="twitter:image"]','content') || null;
    const domain = new URL(url).hostname.replace('www.','');
    const favicon= `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
    lp = { url, type:'general', title:title.substring(0,120), desc:desc.substring(0,200), image, domain, favicon };
    _lpCache[url] = lp;
    return lp;
  }catch(e){ return null; }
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
