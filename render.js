/* ================================================================
 OpenChat — sohbet ve giriş hesap listesi çizimi (renderChat, renderLoginAccounts)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

function _renderChatFpEl(userId){
  const fpEl = $('chatKeyFp');
  if(!fpEl) return;
  const fp = userId ? _peerKeyFingerprints[userId] : null;
  if(!fp){ fpEl.style.display='none'; return; }
  fpEl.style.display = 'block';
  fpEl.textContent = _fpExpanded ? ('🔑 ' + fp) : '🔒 Güvenlik kodu (göster)';
  fpEl.dataset.fpUser = userId;
}

// ── LOGIN EKRANI ─────────────────────────────────────────────────
function renderLoginAccounts(){
  const list=getAccounts();
  const db=getDB();
  if(list.length===0)return;
  const el=$('savedAccountsList');
  el.classList.remove('hidden');
  $('orDivider').classList.remove('hidden');
  el.innerHTML='<p style="font-size:11px;color:var(--muted);margin:0;font-weight:700;padding:10px 14px 6px;text-transform:uppercase;letter-spacing:.5px">Kayıtlı Hesaplar</p>'+
    list.map(key=>{
      const u=db.users[key];
      if(!u)return'';
      // 🛡️ [HIGH-06] Kayıtlı hesap avatarı dogrulaması
      const safeAv=sanitizeAvatarUrl(u.avatar);
      const av=safeAv
        ?`<img src="${safeAv}" style="width:100%;height:100%;object-fit:cover;">`
        :escHtml(u.user_id.charAt(0).toUpperCase());
      return `<div class="acc-item" data-acc-key="${escHtml(key)}">
        <div class="acc-av">${av}</div>
        <div style="text-align:left;flex:1">
          <strong style="display:block;font-size:14px">${u.user_id}</strong>
          <span style="font-size:11px;color:var(--muted)">${u.token}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="color:var(--primary);font-size:12px;font-weight:600">Giriş →</span>
          <button class="acc-del-btn" data-acc-key="${escHtml(key)}" title="Hesabı Kaldır"
            style="background:none;border:none;cursor:pointer;color:var(--muted);font-size:16px;padding:4px 6px;min-width:auto;border-radius:6px;transition:.15s;line-height:1">🗑️</button>
        </div>
      </div>`;
    }).join('');
}

function renderChat(){
  if(!chatId)return;
  const db=getDB();
  const k=chatType==='private'?[ME.user_id,chatId].sort().join('_'):'g_'+chatId;
  const msgs=db.messages[k]||[];
  const c=$('chatMsgs');
  c.innerHTML=msgs.map((m,idx)=>{
    if(m.sys){
      if(m.missedCall){
        const canCall=chatType==='private';
        return`<div style="display:flex;justify-content:center;margin:6px 0">
          <div class="missed-call-card">
            <span class="mcc-icon">📵</span>
            <div class="mcc-body">
              <div class="mcc-title">Cevapsız Arama</div>
              <div class="mcc-sub">${escHtml(m.from||'')} · ${m.time||''}</div>
            </div>
            ${canCall?`<button class="mcc-btn" data-act="_uiCallBack" data-a="${escHtml(m.from||'')}">Geri Ara</button>`:''}
          </div>
        </div>`;
      }
      // 🛡️ [HIGH-05] Sistem mesaj metni escape ediliyor — Stored XSS önlendi
      return`<div class="msg sys">${escHtml(m.text||'')}</div>`;
    }
    if(m.deleted)return`<div class="msg ${m.from===ME.user_id?'me':'ot'}" style="opacity:.5;font-style:italic">🗑️ Bu mesaj silindi</div>`;
    const me=m.from===ME.user_id;

    // Düzenlendi etiketi — contentHTML'den önce tanımlanmalı
    const editedHTML=m.edited?`<span class="edited-lbl"> (düzenlendi)</span>`:'';

    // İçerik türüne göre render
    // fileData cache'den çöz
    let fileData=m.fileData||'';
    if(fileData.startsWith('__session__')){
      fileData=_sessionFiles.get(fileData.slice(11))||'';
    } else if(fileData.startsWith('__cache__')){
      // 🛡️ [FIX-4] Önce bellekteki çözülmüş kopyaya bak (senkron, hızlı).
      const cacheKey = fileData.slice(9);
      if(_decryptedFileCache.has(cacheKey)){
        fileData = _decryptedFileCache.get(cacheKey) || '';
      } else {
        // Bellekte yok (örn. sayfa yenilendi) → localStorage'daki şifreli
        // kaydı asenkron çöz, belleğe koy, sonra sohbeti yeniden çiz.
        // Render senkron olduğu için BU turda boş döneriz (kısa "yükleniyor" hissi),
        // localStorage'dan çözülmemiş/şifreli veri asla doğrudan gösterilmez.
        fileData='';
        _decryptFileCacheEntry(cacheKey);
      }
    }

    let contentHTML='';
    if(m.fileType==='voice'){
      const dur=m.voiceDur||0;
      const mins=Math.floor(dur/60), secs=dur%60;
      const durStr=`${mins}:${secs.toString().padStart(2,'0')}`;
      const sid=`vm_${m.id}`;
      const bars=Array.from({length:30},(_,i)=>{
        const seed=(m.id.charCodeAt(i%m.id.length)+i*7)%100;
        return 12+seed*0.65;
      });
      const barsSVG=bars.map((h,i)=>`<rect x="${i*6+1}" y="${(40-h)/2}" width="4" height="${h}" rx="2" fill="currentColor" opacity="${0.35+i/55}"/>`).join('');
      // fileData'yı şimdi çöz ve _vmAudios'a önceden kaydet (onclick'te büyük string geçme)
      // 🛡️ [FIX] Ses kaynağı da şema doğrulamasından geçiriliyor — yalnızca
      // gerçek bir data: URL'si oynatılır (dış URL'lere gizli istek/izleme
      // pikseli riski önlenir).
      const safeVoice = sanitizeFileDataUrl(fileData);
      if(safeVoice&&!_vmAudios[m.id]){
        const audio=new Audio(safeVoice);
        _vmAudios[m.id]=audio;
      }
      contentHTML=`<div class="voice-msg" id="${sid}">
        <button class="vm-play" data-act="playVoiceMsg" data-a="${m.id}" data-self="2" data-playing="0">▶</button>
        <div class="vm-wave" data-act="_uiPlayVoiceFromWave" data-a="${m.id}" data-a2="${sid}">
          <svg viewBox="0 0 181 40" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:100%;color:${me?'rgba(255,255,255,.8)':'var(--primary)'}">${barsSVG}</svg>
        </div>
        <span class="vm-time" id="${sid}_t">${durStr}</span>
      </div>`;
    } else if(m.fileType==='image'){
      // 🛡️ [ÇOK KRİTİK FIX] fileData artık src'ye yazılmadan önce şema
      // doğrulamasından geçiriliyor (yalnızca data:image/ veya https://).
      const safeImg = sanitizeAvatarUrl(fileData);
      if(safeImg) contentHTML=`<img class="msg-img" src="${escHtml(safeImg)}" alt="${escHtml(m.fileName||'resim')}" referrerpolicy="no-referrer" data-act="openImageViewer" data-a="${escHtml(safeImg)}" data-a2="${escHtml(m.fileName||'')}">`;
      else contentHTML=`<div class="file-msg"><span class="file-icon">🖼️</span><div class="file-info"><span class="file-name">${escHtml(m.fileName||'Resim')}</span><span class="file-size" style="color:var(--danger)">Yüklenemedi</span></div></div>`;
    } else if(m.fileType==='gif'){
      // 🛡️ [ÇOK KRİTİK FIX] Aynı şema doğrulaması GIF'ler için de uygulanıyor.
      const safeGif = sanitizeGifUrl(fileData);
      if(safeGif) contentHTML=`<img class="msg-gif" src="${escHtml(safeGif)}" alt="GIF" referrerpolicy="no-referrer" loading="lazy">`;
      else contentHTML=`<span class="msg-text">🎬 GIF (artık yüklenemiyor)</span>`;
    } else if(m.fileType==='file'){
      const ext=(m.fileName||'').split('.').pop().toLowerCase();
      const icon={'pdf':'📄','doc':'📝','docx':'📝','txt':'📄','zip':'🗜️','mp3':'🎵','mp4':'🎬','mov':'🎬'}[ext]||'📎';
      const sizeStr=m.fileSize?`${(m.fileSize/1024).toFixed(0)} KB`:'';
      // 🛡️ [ÇOK KRİTİK FIX] İndirme bağlantısı yalnızca gerçek bir data: URL'siyse
      // oluşturuluyor; javascript:/vbscript: gibi şemalar reddediliyor.
      const safeFile = sanitizeFileDataUrl(fileData);
      contentHTML=`<div class="file-msg">
        <span class="file-icon">${icon}</span>
        <div class="file-info">
          <span class="file-name">${escHtml(m.fileName||'Dosya')}</span>
          <span class="file-size">${sizeStr}</span>
          ${safeFile?`<a class="file-dl" href="${escHtml(safeFile)}" download="${escHtml(m.fileName||'dosya')}">⬇ İndir</a>`:'<span style="color:var(--danger);font-size:11px">Yüklenemedi</span>'}
        </div>
      </div>`;
    } else if(m.type==='poll'){
      contentHTML = renderPollHTML(m, me);
    } else {
      // Normal metin + link önizleme
      let txt = escHtml(m.text||'');
      // URL'leri tıklanabilir yap
      txt = txt.replace(/(https?:\/\/[^\s<>"]+)/g,'<a href="$1" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline;opacity:.85" data-act="_uiNoop" data-stop="1">$1</a>');
      contentHTML=`<span class="msg-text">${txt}${editedHTML}</span>`;
      // Link önizleme kartı
      if(m.linkPreview){
        const lp = m.linkPreview;
        // 🛡️ [YENİ-H3] sanitizeLinkUrl: sadece http/https geçer
        const safeUrl = sanitizeLinkUrl(lp.url||'');
        if(safeUrl && (lp.type === 'youtube' || lp.ytId)){
          const thumb = escHtml(lp.thumb || `https://img.youtube.com/vi/${escHtml(lp.ytId||'')}/hqdefault.jpg`);
          contentHTML += `<div class="link-preview yt" data-lp-url="${safeUrl}">
            <div class="link-preview-yt-wrap">
              <img class="link-preview-thumb" src="${thumb}" alt="${escHtml(lp.title||'')}" loading="lazy" data-onerror="ytfallback" data-ytid="${escHtml(lp.ytId||'')}">
              <div class="link-preview-yt-play"><div class="link-preview-yt-play-btn"></div></div>
            </div>
            <div class="link-preview-body">
              <div class="link-preview-domain">
                <img class="link-preview-favicon" src="https://www.youtube.com/favicon.ico" data-onerror="hide">
                YouTube${lp.author?` · ${escHtml(lp.author)}`:''}
              </div>
              <div class="link-preview-title">${escHtml(lp.title||'YouTube Video')}</div>
            </div>
          </div>`;
        } else if(safeUrl && lp.title){
          // 🛡️ [FIX-3] escHtml() sadece HTML-escape yapar, URL şeması filtrelemez.
          // javascript:/vbscript:/data:text gibi tehlikeli şemaları da reddetmek için
          // sanitizeAvatarUrl (yalnızca https:// ve data:image/ kabul eder) kullanılır.
          const safeImg = sanitizeAvatarUrl(lp.image);
          const safeFavicon = sanitizeAvatarUrl(lp.favicon);
          contentHTML += `<div class="link-preview" data-lp-url="${safeUrl}">
            ${safeImg?`<img class="link-preview-thumb" src="${escHtml(safeImg)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-onerror="hide">`:''}
            <div class="link-preview-body">
              <div class="link-preview-domain">
                ${safeFavicon?`<img class="link-preview-favicon" src="${escHtml(safeFavicon)}" referrerpolicy="no-referrer" data-onerror="hide">`:''}
                ${escHtml(lp.domain||'')}
              </div>
              <div class="link-preview-title">${escHtml(lp.title)}</div>
              ${lp.desc?`<div class="link-preview-desc">${escHtml(lp.desc)}</div>`:''}
            </div>
          </div>`;
        }
      }
    }
    // Kaybolucak mesaj — geri sayım rozeti
    const vanishBadge = m.expiresAt
      ? `<span class="vanish-badge">⏱️ <span class="msg-timer" data-exp="${m.expiresAt}">...</span></span>`
      : '';

    // Reply önizleme
    let replyHTML='';
    if(m.replyTo){
      // Alıntı yerel mesajdan çözülür; bulunamazsa 'doğrulanamadı' olarak işaretlenir (bkz. _resolveReplyQuote)
      const rt=_resolveReplyQuote(m.replyTo, msgs);
      const rtTitle=rt.verified?'':' title="Alıntılanan mesaj bu cihazda bulunamadı; içerik doğrulanamadı."';
      replyHTML=`<span class="reply-preview ${me?'':'ot-reply'}${rt.verified?'':' unverified'}"${rtTitle}>↩ ${escHtml(rt.from||'')}: ${escHtml((rt.text||'').substring(0,60))}${(rt.text||'').length>60?'…':''}</span>`;
    }

    // Reaksiyonlar
    let reactHTML='';
    if(m.reactions&&Object.keys(m.reactions).length){
      const grouped={};
      Object.entries(m.reactions).forEach(([user,emoji])=>{
        if(!grouped[emoji])grouped[emoji]=[];
        grouped[emoji].push(user);
      });
      reactHTML=`<div class="reactions">${Object.entries(grouped).map(([emoji,users])=>
        `<div class="reaction-chip ${users.includes(ME.user_id)?'mine':''}" data-act="toggleReaction" data-a="${m.id}" data-a2="${escHtml(emoji)}">${emoji}<span>${users.length}</span></div>`
      ).join('')}</div>`;
    }

    // Okundu bilgisi — sadece kendi mesajlarında göster
    let ticksHTML='';
    if(me){
      if(chatType==='private'){
        const isRead=!!(m.readBy&&m.readBy.includes(chatId));
        ticksHTML=`<span class="ticks ${isRead?'read':''}">${isRead?'✓✓':'✓'}</span>`;
      } else if(chatType==='group'){
        const readers=(m.readBy||[]).filter(u=>u!==ME.user_id);
        if(readers.length>0) ticksHTML=`<span class="ticks read" title="${readers.join(', ')} okudu">✓✓ ${readers.length}</span>`;
        else ticksHTML=`<span class="ticks">✓</span>`;
      }
    }

    // Action butonları
    const actionsHTML=`<div class="msg-actions">
      <button class="ma-btn" data-act="startReply" data-a="${m.id}" title="Yanıtla">↩</button>
      <button class="ma-btn" data-act="openReactPicker" data-a="${m.id}" data-self="2" title="Reaksiyon">😊</button>
      ${me?`<button class="ma-btn" data-act="editMsg" data-a="${m.id}" title="Düzenle">✏️</button>
      <button class="ma-btn" data-act="deleteMsg" data-a="${m.id}" title="Sil" style="color:var(--danger)">🗑️</button>`:''}
    </div>`;

    // 🛡️ [YENİ] İmza VAR ama doğrulanamadıysa (m._sigVerified===false) —
    // olası mesaj tahrifatı/sahteciliği — küçük bir uyarı rozeti göster.
    // İmza yoksa (eski mesaj, null) veya imza geçerliyse (true) hiçbir şey
    // gösterilmez; kullanıcıyı gereksiz yere alarma geçirmemek için sadece
    // KESİN bir uyuşmazlık durumunda uyarılır.
    const sigWarnHTML = (!me && m._sigVerified===false)
      ? `<span class="mi" style="color:var(--danger);font-weight:700" title="Bu mesajın imzası, ${escHtml(m.from||'gönderenin')} için bilinen kimlik anahtarıyla eşleşmiyor. İçerik yolda değiştirilmiş olabilir.">⚠️ İmza doğrulanamadı</span>`
      : (!me && m._sigDowngrade)
      ? `<span class="mi" style="opacity:.7" title="Bu gönderen daha önce tam kapsamlı (v2) imzayla mesaj göndermişti, bu mesajda yok: dosya ve alıntı içeriği imzayla korunmuyor. Gönderen eski bir cihaz kullanıyor olabilir.">ℹ️ Eski imza biçimi</span>`
      : '';
    return`<div class="msg-wrap ${me?'me-wrap':''}" data-id="${m.id}" data-ctx-act="showMsgCtx" data-ctx-a="${escHtml(m.id)}" data-ctx-a2="${escHtml(m.from||'')}">
      <div class="msg-col">
        ${actionsHTML}
        <div class="msg ${me?'me':'ot'}">
          ${chatType==='group'&&!me?`<div class="ms">${escHtml(m.from||'')}</div>`:''}
          ${replyHTML}
          ${sigWarnHTML}
          ${contentHTML}
          ${reactHTML}
          <span class="mi">${m.time||''}${vanishBadge}${ticksHTML}</span>
        </div>
      </div>
    </div>`;
  }).join('');
  c.scrollTop=c.scrollHeight;
  // 🐞 [UI FIX] Sohbete girer girmez fare imleci zaten bir mesajın üstünde
  // duruyorsa, tarayıcı hiç hareket olmadan :hover'ı tetikleyip aksiyon
  // çubuğunu (silme dahil) anında gösteriyordu. Gerçek bir fare hareketi
  // gelene kadar hover'ı bastırıyoruz.
  document.body.classList.add('no-hover-flash');
  const _clearHoverFlash=()=>{ document.body.classList.remove('no-hover-flash'); document.removeEventListener('mousemove',_clearHoverFlash); };
  document.addEventListener('mousemove',_clearHoverFlash,{once:true});
  setTimeout(_clearHoverFlash,1200);
  // Sadece son mesaja animasyon
  const last=c.lastElementChild;
  if(last&&last.classList.contains('msg-wrap')){
    last.classList.add('new-msg');
    setTimeout(()=>last.classList.remove('new-msg'),300);
  }
}
