/* ================================================================
 OpenChat — anket / oylama
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir;
 DOM/ağ erişimi çağrı anında yapılır. app.js'ten ÖNCE yüklenir (index.html).
 ================================================================ */

//  ③ ANKET / OYLAMA
// ══════════════════════════════════════════════════════════════════
window.openPollModal=()=>{
  if(!chatId){showToast('Anket','Önce bir sohbet açın.');return;}
  $('pollModal').classList.add('open');
  $('pollQuestion').value='';
  // Seçenekleri sıfırla
  $('pollOptions').innerHTML=`
    <div class="poll-opt-row"><input placeholder="Seçenek 1" class="poll-opt-inp"><button data-act="_uiRemovePollOpt" data-self="1" style="background:none;border:none;cursor:pointer;color:var(--muted);font-size:18px;padding:0;min-width:auto">✕</button></div>
    <div class="poll-opt-row"><input placeholder="Seçenek 2" class="poll-opt-inp"><button data-act="_uiRemovePollOpt" data-self="1" style="background:none;border:none;cursor:pointer;color:var(--muted);font-size:18px;padding:0;min-width:auto">✕</button></div>`;
};
window.closePollModal=()=>$('pollModal').classList.remove('open');
window.addPollOpt=()=>{
  const n=$('pollOptions').querySelectorAll('.poll-opt-row').length+1;
  if(n>8){showToast('Anket','Maksimum 8 seçenek.');return;}
  const row=document.createElement('div');row.className='poll-opt-row';
  row.innerHTML=`<input placeholder="Seçenek ${n}" class="poll-opt-inp"><button data-act="_uiRemovePollOpt" data-self="1" style="background:none;border:none;cursor:pointer;color:var(--muted);font-size:18px;padding:0;min-width:auto">✕</button>`;
  $('pollOptions').appendChild(row);
};
window.removePollOpt=btn=>{
  const rows=$('pollOptions').querySelectorAll('.poll-opt-row');
  if(rows.length<=2){showToast('Anket','En az 2 seçenek gerekli.');return;}
  btn.closest('.poll-opt-row').remove();
};
// 🛡️ [3.8.1] Gelen anketi normalize et: oy listeleri sıfırlanır (sahte önceden-oy yok), boyut sınırlanır
function _sanitizePollMsg(msg){
  if(!msg||typeof msg!=='object') return;
  if(msg.type!=='poll'){ delete msg.poll; return; }
  const p=msg.poll;
  if(!p||typeof p!=='object'||typeof p.question!=='string'||!Array.isArray(p.options)){ delete msg.type; delete msg.poll; return; }
  const opts=p.options.slice(0,8).map(o=>({text:String((o&&o.text)||'').slice(0,100),voters:[]})).filter(o=>o.text);
  if(opts.length<2){ delete msg.type; delete msg.poll; return; }
  msg.poll={question:p.question.slice(0,200),options:opts};
}
window.submitPoll=()=>{
  const q=$('pollQuestion').value.trim();
  if(!q){showToast('Anket','Soru giriniz.');return;}
  const opts=[...$('pollOptions').querySelectorAll('.poll-opt-inp')].map(i=>i.value.trim()).filter(Boolean);
  if(opts.length<2){showToast('Anket','En az 2 seçenek gerekli.');return;}
  closePollModal();
  const pollData={options:opts.map(o=>({text:o,voters:[]})),question:q};
  const msg={id:uid(),from:ME.user_id,text:`📊 ${q}`,time:gt(),type:'poll',poll:pollData};
  const db=getDB();
  if(chatType==='private'){
    const k=[ME.user_id,chatId].sort().join('_');
    if(!db.messages[k])db.messages[k]=[];
    db.messages[k].push(msg);saveDB(db);
    broadcast({type:'private_msg',to:chatId,from:ME.user_id,msg});
  }else{
    const k='g_'+chatId;
    if(!db.messages[k])db.messages[k]=[];
    db.messages[k].push(msg);saveDB(db);
    const g=db.groups[chatId];
    g.members.forEach(m=>{if(m!==ME.user_id)broadcast({type:'group_msg',to:m,groupId:chatId,from:ME.user_id,msg});});
  }
  renderChat();
};

function renderPollHTML(m, isMe){
  const p=m.poll;
  if(!p) return `<span class="msg-text">📊 ${escHtml(m.text||'')}</span>`;
  const total=p.options.reduce((s,o)=>s+(o.voters||[]).length,0);
  const myVote=p.options.findIndex(o=>(o.voters||[]).includes(ME.user_id));
  const voted=myVote>=0;
  const opts=p.options.map((o,i)=>{
    const cnt=(o.voters||[]).length;
    const pct=total?Math.round(cnt/total*100):0;
    const isMyOpt=i===myVote;
    return `<div class="poll-option" data-act="castVote" data-a="${escHtml(m.id)}" data-a2="${i}">
      <div class="poll-bar-wrap">
        <div class="poll-bar${isMyOpt?' voted':''}" style="width:${voted?pct:0}%"></div>
        <div class="poll-bar-label">
          <span>${voted?'✓ ':''}<b>${escHtml(o.text)}</b></span>
          <span class="poll-bar-pct">${voted?pct+'%':''}</span>
        </div>
      </div>
    </div>`;
  }).join('');
  return `<div class="poll-msg">
    <div class="poll-question">📊 ${escHtml(p.question)}</div>
    ${opts}
    <div class="poll-total">${total} oy${voted?'':' · oy vermek için tıkla'}</div>
  </div>`;
}

window.castVote=(msgId, optIdx)=>{
  if(!chatId) return;
  const db=getDB();
  const k=chatType==='private'?[ME.user_id,chatId].sort().join('_'):'g_'+chatId;
  const m=(db.messages[k]||[]).find(x=>x.id===msgId);
  if(!m||!m.poll) return;
  optIdx=parseInt(optIdx,10);
  if(!Number.isInteger(optIdx)||optIdx<0||optIdx>=m.poll.options.length) return;
  const _had=(m.poll.options[optIdx].voters||[]).includes(ME.user_id);
  // Mevcut oyu kaldır
  m.poll.options.forEach(o=>{o.voters=(o.voters||[]).filter(v=>v!==ME.user_id);});
  // Yeni oy — aynı seçeneğe tekrar basmak oyu geri alır
  if(_had) optIdx=-1; else m.poll.options[optIdx].voters.push(ME.user_id);
  saveDB(db);
  // Karşıya bildir
  // 🐛 [3.8.1] Alan adı 'msgId' idi: broadcast() ve handleSig'in tekrar-önleme (seen) kontrolü bunu
  // "mesaj kimliği" sanıp aynı ankete gelen 2. ve sonraki oyları (oy değiştirme / başka oy veren)
  // çöpe atıyordu. Ayrıca 'poll_vote' güvenlik izin listesinde yoktu → hiç ulaşmıyordu.
  const upd={type:'poll_vote',pollId:msgId,optIdx};
  if(chatType==='private') broadcast({...upd,to:chatId,from:ME.user_id});
  else{const g=db.groups[chatId];g.members.forEach(mbr=>{if(mbr!==ME.user_id)broadcast({...upd,to:mbr,groupId:chatId,from:ME.user_id});});}
  renderChat();
};
