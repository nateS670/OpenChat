// OpenChat — mikrofon kısayolları: klavye ile aç/kapat, bas-konuş (push-to-talk), ayar paneli,
// tarayıcının mikrofon medya kontrolü ve küçük "her zaman üstte" kontrol penceresi.
// Yalnızca tanımlar içerir; klavye/odak dinleyicileri ve zamanlayıcı app.js'te kayıtlıdır.
//
// Sınır (web platformu): sayfa, tarayıcı odakta DEĞİLKEN klavyeyi duyamaz. Bu yüzden:
//  - kısayollar sekme/PiP penceresi odaktayken çalışır,
//  - arka planda için Media Session "togglemicrophone" (Chrome arama kontrolleri/kulaklık) ve
//    Document Picture-in-Picture mini kontrol penceresi vardır.
// Güvenlik: bas-konuşta tuş basılıyken pencere odağı/sekme kaybolursa keyup gelmez ve mikrofon açık
// kalırdı; bu yüzden blur/gizlenme anında mikrofon HEMEN kapatılır.
const MIC_PREFS_KEY = 'oc_mic_prefs_v1';
const MIC_DEFAULTS = { mode: 'toggle', toggleKey: 'Alt+KeyM', pttKey: 'KeyV', pttDelay: 200, beep: true, noise: true, micId: '', spkId: '' };
const _MIC_MOD_CODES = new Set(['ShiftLeft','ShiftRight','ControlLeft','ControlRight','AltLeft','AltRight','MetaLeft','MetaRight','CapsLock','OS','ContextMenu']);
const _MIC_BAD_CODES = new Set(['Tab','Enter','NumpadEnter','Escape','Backspace','Delete','Unidentified','']);
// Yalnızca bilinen KeyboardEvent.code biçimleri kabul edilir (rastgele metin saklanmaz)
const _MIC_CODE_RE = /^(Key[A-Z]|Digit\d|F\d{1,2}|Numpad[A-Za-z0-9]+|Space|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Arrow(Up|Down|Left|Right)|Insert|Home|End|Page(Up|Down))$/;
let _micPrefsCache = null;
let _pttHeld = false, _pttTimer = null, _micCapturing = null;
let _micCallSeenAt = 0, _micWasActive = false;

// ── Tuş kombinasyonları ("Alt+Shift+KeyM") ───────────────────────────────
function _micParseCombo(str){
  if(typeof str !== 'string' || !str || str.length > 40) return null;
  const parts = str.split('+'); const code = parts.pop();
  const c = { code, alt: false, shift: false, ctrl: false, meta: false };
  for(const p of parts){
    if(p === 'Alt') c.alt = true; else if(p === 'Shift') c.shift = true;
    else if(p === 'Ctrl') c.ctrl = true; else if(p === 'Meta') c.meta = true; else return null;
  }
  return c;
}
function _micComboValid(str){
  const c = _micParseCombo(str);
  if(!c || !_MIC_CODE_RE.test(c.code)) return false;
  if(_MIC_MOD_CODES.has(c.code) || _MIC_BAD_CODES.has(c.code)) return false;
  if(c.ctrl || c.meta) return false; // tarayıcı/sistem kısayollarıyla çakışmasın (Ctrl+W, Cmd+Q ...)
  return true;
}
function _micComboFromEvent(e){
  if(!e || !e.code || _MIC_MOD_CODES.has(e.code)) return null;
  return (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.ctrlKey ? 'Ctrl+' : '') + (e.metaKey ? 'Meta+' : '') + e.code;
}
function _micComboLabel(str){
  const c = _micParseCombo(str); if(!c) return 'Atanmamış';
  let k = c.code.replace(/^Key/, '').replace(/^Digit/, '').replace('Backquote', '`').replace('Space', 'Boşluk').replace('Numpad', 'Num ');
  return (c.alt ? 'Alt+' : '') + (c.shift ? 'Shift+' : '') + k;
}
function _micComboMatches(str, e){
  const c = _micParseCombo(str); if(!c || !e) return false;
  return e.code === c.code && !!e.altKey === c.alt && !!e.shiftKey === c.shift && !!e.ctrlKey === c.ctrl && !!e.metaKey === c.meta;
}
// Yazı alanında yazarken düz tuşlar (V, Boşluk...) kısayol sayılmasın; Alt kombinasyonları ve F tuşları sayılır.
function _micIgnoreTarget(e, str){
  const t = e && e.target; if(!t) return false;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
  if(!typing) return false;
  const c = _micParseCombo(str);
  return !(c && (c.alt || /^F\d{1,2}$/.test(c.code)));
}

// ── Tercihler (yerel, gizli değil) ────────────────────────────────────
function _micLoadPrefs(){
  let raw = {};
  try{ raw = JSON.parse(localStorage.getItem(MIC_PREFS_KEY) || '{}') || {}; }catch(e){ raw = {}; }
  const p = { ...MIC_DEFAULTS };
  if(raw.mode === 'toggle' || raw.mode === 'ptt') p.mode = raw.mode;
  if(raw.toggleKey === '' || _micComboValid(raw.toggleKey)) p.toggleKey = raw.toggleKey;
  if(_micComboValid(raw.pttKey)) p.pttKey = raw.pttKey;
  if([0, 200, 500, 1000].includes(raw.pttDelay)) p.pttDelay = raw.pttDelay;
  if(typeof raw.beep === 'boolean') p.beep = raw.beep;
  if(typeof raw.noise === 'boolean') p.noise = raw.noise;
  // Cihaz kimlikleri: yalnızca makul bir dize (ideal olarak kullanılır; yoksa varsayılana düşer)
  if(typeof raw.micId === 'string' && /^[\w\-+/=.:]{0,200}$/.test(raw.micId)) p.micId = raw.micId;
  if(typeof raw.spkId === 'string' && /^[\w\-+/=.:]{0,200}$/.test(raw.spkId)) p.spkId = raw.spkId;
  if(p.toggleKey && p.toggleKey === p.pttKey) p.toggleKey = MIC_DEFAULTS.toggleKey === p.pttKey ? '' : MIC_DEFAULTS.toggleKey;
  return p;
}
function _micPrefs(){ if(!_micPrefsCache) _micPrefsCache = _micLoadPrefs(); return _micPrefsCache; }
function _micSavePrefs(p){
  _micPrefsCache = null;
  try{ localStorage.setItem(MIC_PREFS_KEY, JSON.stringify(p)); }catch(e){}
  _micPrefsCache = _micLoadPrefs();
  return _micPrefsCache;
}

// ── Mikrofon durumu ───────────────────────────────────────────────────
function _micSetMuted(m, fromKey){
  if(typeof isMuted === 'undefined' || isMuted === m) return;
  toggleMute();
  if(fromKey) _micBeep(!m);
  _micSyncMediaSession();
}
let _micAC = null;
function _micBeep(on){
  try{
    if(!_micPrefs().beep) return;
    const AC = window.AudioContext || window.webkitAudioContext; if(!AC) return;
    if(!_micAC || _micAC.state === 'closed') _micAC = new AC();
    if(_micAC.state === 'suspended') _micAC.resume().catch(() => {});
    const o = _micAC.createOscillator(), g = _micAC.createGain(), t = _micAC.currentTime + 0.01;
    o.type = 'sine'; o.frequency.value = on ? 880 : 440;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g); g.connect(_micAC.destination); o.start(t); o.stop(t + 0.1);
  }catch(e){}
}

function _micOnKeyDown(e){
  if(_micCapturing || !_isCallActive()) return;
  const p = _micPrefs();
  if(p.toggleKey && _micComboMatches(p.toggleKey, e) && !_micIgnoreTarget(e, p.toggleKey)){
    e.preventDefault();
    if(!e.repeat) _micSetMuted(!isMuted, true);
    return;
  }
  if(p.mode === 'ptt' && _micComboMatches(p.pttKey, e) && !_micIgnoreTarget(e, p.pttKey)){
    e.preventDefault();
    if(_pttTimer){ clearTimeout(_pttTimer); _pttTimer = null; }
    if(!_pttHeld){ _pttHeld = true; _micSetMuted(false, true); }
  }
}
function _micOnKeyUp(e){
  if(!_pttHeld) return;
  const c = _micParseCombo(_micPrefs().pttKey);
  if(c && e.code === c.code) _micReleasePtt(false);
}
function _micReleasePtt(immediate){
  if(!_pttHeld) return;
  if(_pttTimer){ clearTimeout(_pttTimer); _pttTimer = null; }
  const done = () => { _pttTimer = null; _pttHeld = false; if(_isCallActive()) _micSetMuted(true, true); };
  const d = immediate ? 0 : _micPrefs().pttDelay;
  if(d > 0) _pttTimer = setTimeout(done, d); else done();
}
// Odak/sekme kaybında keyup gelmez: mikrofonu hemen kapat
function _micOnFocusLost(){ _micReleasePtt(true); }

// Arama başladığında bas-konuşta mikrofon kapalı başlar; ayrıca çağrı durumu değişimini izler.
function _micTick(){
  const active = _isCallActive();
  if(!active){ _micWasActive = false; _pttHeld = false; if(_pttTimer){ clearTimeout(_pttTimer); _pttTimer = null; } return; }
  if(!_micWasActive){ _micWasActive = true; _micCallSeenAt = Date.now(); _micInitMediaSession(); }
  const p = _micPrefs();
  // arama kurulurken kod isMuted'ı sıfırlayabilir: ilk 4 sn bas-konuşta kapalı tut
  if(p.mode === 'ptt' && !_pttHeld && Date.now() - _micCallSeenAt < 4000) _micSetMuted(true, false);
  _micSyncMediaSession();
  _micApplySink();
}

// ── Mikrofon / hoparlör seçimi ───────────────────────────────────────
// Seçim kalıcıdır (panel kapanınca da geçerli); getRawMicStream bunu _micSelectedId() ile okur.
function _micSelectedId(){
  try{ return _micPrefs().micId || ''; }catch(e){ return ''; }
}
async function _micSwitchMic(id){
  _micSavePrefs({ ..._micPrefs(), micId: id || '' });
  if(typeof ls !== 'undefined' && ls) await restartMicWithSettings(true); // arama sürüyorsa yeni cihaza geç
}
// Seçili hoparlörü (setSinkId) tüm ses/video öğelerine uygula; yeni eklenenler için her turda kontrol edilir
function _micApplySink(){
  try{
    const id = _micPrefs().spkId; if(!id) return;
    document.querySelectorAll('audio,video').forEach(el => {
      if(el.setSinkId && el.sinkId !== id && !el._ocSinkBusy){
        el._ocSinkBusy = true;
        el.setSinkId(id).catch(() => {}).finally(() => { el._ocSinkBusy = false; });
      }
    });
  }catch(e){}
}
let _micFillSeq = 0;
async function _micFillDevices(){
  try{
    if(!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    const seq = ++_micFillSeq; // yavaş eski tarama, yenisinin sonucunu ezmesin
    const devs = await navigator.mediaDevices.enumerateDevices();
    if(seq !== _micFillSeq) return;
    const fill = (id, kind, saved, fallbackName) => {
      const sel = document.getElementById(id); if(!sel) return;
      sel.textContent = '';
      const def = document.createElement('option'); def.value = ''; def.textContent = 'Varsayılan'; sel.append(def);
      let n = 0;
      devs.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').forEach(d => {
        n++; const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || (fallbackName + ' ' + n);
        sel.append(o);
      });
      sel.value = [...sel.options].some(o => o.value === saved) ? saved : '';
    };
    const p = _micPrefs();
    fill('micSelect', 'audioinput', p.micId, 'Mikrofon');
    fill('spkSelect', 'audiooutput', p.spkId, 'Hoparlör');
  }catch(e){}
}

// ── Media Session (tarayıcının arama kontrolleri / kulaklık) ──────────────
let _micMSDone = false;
function _micInitMediaSession(){
  if(_micMSDone) return; _micMSDone = true;
  try{
    if(!('mediaSession' in navigator)) return;
    navigator.mediaSession.setActionHandler('togglemicrophone', () => { if(_isCallActive()) _micSetMuted(!isMuted, true); });
  }catch(e){ /* tarayıcı bu eylemi desteklemiyor */ }
}
function _micSyncMediaSession(){
  try{
    if('mediaSession' in navigator && navigator.mediaSession.setMicrophoneActive && typeof isMuted !== 'undefined')
      navigator.mediaSession.setMicrophoneActive(!isMuted);
  }catch(e){}
}

// ── Tarayıcı eklentisi köprüsü (extension/): oyundayken genel kısayol ───────────
// Eklentinin content script'i aynı sayfaya postMessage gönderir. Yalnızca bu sayfadan (aynı pencere,
// aynı origin), bilinen bir kaynak etiketiyle ve beyaz listedeki komutlarla kabul edilir; yalnızca
// arama sürerken mikrofonu aç/kapat yapabilir (başka hiçbir eylem yok).
const _MIC_EXT_CMDS = new Set(['toggle-mic', 'mic-on', 'mic-off']);
function _micOnExtMessage(e){
  try{
    if(!e || e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if(!d || typeof d !== 'object' || d.source !== 'openchat-ext' || !_MIC_EXT_CMDS.has(d.cmd)) return;
    if(!_isCallActive() || typeof isMuted === 'undefined') return;
    if(d.cmd === 'toggle-mic') _micSetMuted(!isMuted, true);
    else _micSetMuted(d.cmd === 'mic-off', true);
  }catch(err){}
}

// ── Ayar paneli ───────────────────────────────────────────────────────
function _micClosePanel(){
  _micCapturing = null;
  const el = document.getElementById('micPanel'); if(el) el.remove();
  document.removeEventListener('mousedown', _micPanelOutside, true);
}
function _micPanelOutside(ev){
  const el = document.getElementById('micPanel'), btn = document.getElementById('micCfgBtn');
  if(el && !el.contains(ev.target) && ev.target !== btn && !(btn && btn.contains(ev.target))) _micClosePanel();
}
function _micToggleMicCfg(){
  if(document.getElementById('micPanel')) return _micClosePanel();
  _micOpenPanel();
}
function _micOpenPanel(){
  _micClosePanel();
  const btn = document.getElementById('micCfgBtn'); if(!btn) return;
  const panel = document.createElement('div');
  panel.id = 'micPanel';
  panel.style.cssText = 'position:fixed;z-index:10050;width:270px;max-width:92vw;padding:14px;border-radius:14px;background:var(--panel,#222);color:var(--text,#fff);border:1px solid var(--border,rgba(255,255,255,.15));box-shadow:0 14px 40px rgba(0,0,0,.45);font-size:13px;display:flex;flex-direction:column;gap:10px;text-align:left';
  const r = btn.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(window.innerWidth - 282, r.left - 100)) + 'px';
  panel.style.bottom = (window.innerHeight - r.top + 10) + 'px';
  document.body.appendChild(panel);
  _micRenderPanel();
  document.addEventListener('mousedown', _micPanelOutside, true);
}
function _micRenderPanel(){
  const panel = document.getElementById('micPanel'); if(!panel) return;
  const p = _micPrefs();
  panel.textContent = '';
  const mk = (tag, txt, css) => { const el = document.createElement(tag); if(txt != null) el.textContent = txt; if(css) el.style.cssText = css; return el; };
  const row = (label, ctrl) => { const d = mk('div', null, 'display:flex;align-items:center;justify-content:space-between;gap:8px'); d.append(mk('span', label), ctrl); return d; };
  const btnCss = 'padding:5px 10px;border-radius:8px;border:1px solid var(--border,rgba(255,255,255,.2));background:var(--input-bg,rgba(255,255,255,.08));color:inherit;cursor:pointer;font-weight:700;font-size:12px';
  panel.append(mk('div', 'Mikrofon ayarları', 'font-weight:800;font-size:14px'));
  const selCss = btnCss + ';max-width:150px;text-overflow:ellipsis';
  const micSel = mk('select', null, selCss); micSel.id = 'micSelect';
  micSel.addEventListener('change', () => { _micSwitchMic(micSel.value); });
  panel.append(row('Mikrofon', micSel));
  if(typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype.setSinkId){
    const spkSel = mk('select', null, selCss); spkSel.id = 'spkSelect';
    spkSel.addEventListener('change', () => { _micSavePrefs({ ..._micPrefs(), spkId: spkSel.value }); _micApplySink(); });
    panel.append(row('Hoparlör', spkSel));
  }

  const modes = mk('div', null, 'display:flex;gap:6px');
  [['toggle', 'Aç / kapat'], ['ptt', 'Bas-konuş']].forEach(([val, lab]) => {
    const b = mk('button', lab, btnCss + (p.mode === val ? ';background:var(--primary);color:#fff;border-color:transparent' : ''));
    b.type = 'button'; b.dataset.mode = val;
    b.addEventListener('click', () => {
      _micSavePrefs({ ..._micPrefs(), mode: val });
      if(val === 'ptt' && _isCallActive()) _micSetMuted(true, false);
      if(val === 'toggle' && _pttHeld){ _pttHeld = false; }
      _micRenderPanel();
    });
    modes.append(b);
  });
  panel.append(modes);

  const keyBtn = (which, id) => {
    const capturing = _micCapturing === which;
    const b = mk('button', capturing ? 'Bir tuşa bas… (Esc iptal)' : _micComboLabel(_micPrefs()[which]), btnCss + (capturing ? ';outline:2px solid var(--primary)' : ''));
    b.type = 'button'; b.id = id;
    b.addEventListener('click', () => { _micCapturing = which; _micRenderPanel(); document.addEventListener('keydown', _micCaptureKey, true); });
    return b;
  };
  panel.append(row('Aç/kapat tuşu', keyBtn('toggleKey', 'micKeyToggle')));
  if(p.mode === 'ptt'){
    panel.append(row('Bas-konuş tuşu', keyBtn('pttKey', 'micKeyPtt')));
    const sel = mk('select', null, btnCss); sel.id = 'micDelay';
    [[0, 'Hemen'], [200, '0,2 sn'], [500, '0,5 sn'], [1000, '1 sn']].forEach(([v, l]) => { const o = mk('option', l); o.value = String(v); if(v === p.pttDelay) o.selected = true; sel.append(o); });
    sel.addEventListener('change', () => { _micSavePrefs({ ..._micPrefs(), pttDelay: +sel.value }); });
    panel.append(row('Bırakınca kapanma', sel));
  }
  const noise = mk('input'); noise.type = 'checkbox'; noise.id = 'micNoise'; noise.checked = p.noise !== false;
  noise.addEventListener('change', () => {
    _micSavePrefs({ ..._micPrefs(), noise: noise.checked });
    if(typeof ls !== 'undefined' && ls) restartMicWithSettings(true, true); // yeni akış: applyConstraints işleme ayarını her yerde değiştirmez
  });
  panel.append(row('Gürültü engelleme', noise));
  const beep = mk('input'); beep.type = 'checkbox'; beep.id = 'micBeep'; beep.checked = !!p.beep;
  beep.addEventListener('change', () => { _micSavePrefs({ ..._micPrefs(), beep: beep.checked }); });
  panel.append(row('Kısayolda bip sesi', beep));

  panel.append(mk('div', 'Kısayollar sekme açık ve odaktayken çalışır. Oyundayken: OpenChat tarayıcı eklentisi (extension klasörü, genel kısayol), Chrome\'un arama kontrolleri ya da "Mini kontrol" kullanılabilir.', 'font-size:11px;opacity:.7;line-height:1.4'));
  const mini = mk('button', '🪟 Mini kontrol penceresi', btnCss); mini.type = 'button'; mini.id = 'micMiniBtn';
  mini.style.display = ('documentPictureInPicture' in window) ? '' : 'none';
  mini.addEventListener('click', () => { _micOpenMini(); _micClosePanel(); });
  panel.append(mini);
  _micFillDevices();
}
function _micCaptureKey(e){
  if(!_micCapturing) { document.removeEventListener('keydown', _micCaptureKey, true); return; }
  e.preventDefault(); e.stopImmediatePropagation();
  const which = _micCapturing;
  if(e.code === 'Escape'){ _micCapturing = null; }
  else if(e.code === 'Backspace' && which === 'toggleKey'){ _micSavePrefs({ ..._micPrefs(), toggleKey: '' }); _micCapturing = null; }
  else {
    const combo = _micComboFromEvent(e);
    if(!combo) return; // yalnız Shift/Alt basıldı: asıl tuşu bekle
    const other = which === 'toggleKey' ? _micPrefs().pttKey : _micPrefs().toggleKey;
    if(!_micComboValid(combo)){ showToast('Bu tuş kullanılamaz', 'Ctrl/Cmd kombinasyonları ile Tab, Enter, Esc, Backspace, Delete kullanılamaz.'); return; }
    if(combo === other){ showToast('Tuş çakışması', 'Bu tuş diğer işleve atanmış.'); return; }
    _micSavePrefs({ ..._micPrefs(), [which]: combo }); _micCapturing = null;
  }
  document.removeEventListener('keydown', _micCaptureKey, true);
  _micRenderPanel();
}

// ── Mini kontrol (Document Picture-in-Picture, her zaman üstte) ────────────
let _micMiniWin = null;
async function _micOpenMini(){
  try{
    if(!('documentPictureInPicture' in window)) return;
    if(_micMiniWin && !_micMiniWin.closed){ _micMiniWin.focus(); return; }
    const w = await window.documentPictureInPicture.requestWindow({ width: 230, height: 110 });
    _micMiniWin = w;
    const d = w.document;
    d.body.style.cssText = 'margin:0;display:flex;align-items:center;justify-content:center;gap:10px;background:#1b1b1f;color:#fff;font:600 13px system-ui,sans-serif;height:100vh;flex-direction:column';
    const btn = d.createElement('button'); btn.id = 'miniMute';
    btn.style.cssText = 'width:64px;height:64px;border-radius:50%;border:none;font-size:26px;cursor:pointer;background:#2f6f3a;color:#fff';
    const lab = d.createElement('div'); lab.id = 'miniLabel';
    d.body.append(btn, lab);
    const paint = () => {
      if(w.closed) return;
      const m = typeof isMuted !== 'undefined' && isMuted;
      btn.textContent = m ? '🔇' : '🎤'; btn.style.background = m ? '#b42323' : '#2f6f3a';
      const p = _micPrefs();
      lab.textContent = p.mode === 'ptt' ? 'Bas-konuş: ' + _micComboLabel(p.pttKey) : (p.toggleKey ? 'Kısayol: ' + _micComboLabel(p.toggleKey) : '');
    };
    btn.addEventListener('click', () => { if(_isCallActive()) _micSetMuted(!isMuted, true); paint(); });
    w.addEventListener('keydown', _micOnKeyDown, true); w.addEventListener('keyup', _micOnKeyUp, true); w.addEventListener('blur', _micOnFocusLost);
    const iv = setInterval(() => { if(w.closed){ clearInterval(iv); _micMiniWin = null; _micReleasePtt(true); } else paint(); }, 400);
    w.addEventListener('pagehide', () => { clearInterval(iv); _micMiniWin = null; _micReleasePtt(true); });
    paint();
  }catch(e){ console.warn('[mic] mini kontrol açılamadı', e); }
}
