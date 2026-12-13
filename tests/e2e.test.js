// Browser smoke tests (Chromium via Playwright). Run with `npm run test:e2e`.
const { chromium } = require('playwright');
const assert = require('assert');
const { start } = require('./serve');

const results = [];
async function check(name, fn) {
  try { await fn(); results.push([name, true]); console.log('  ok   ' + name); }
  catch (e) { results.push([name, false, e]); console.log('  FAIL ' + name + '\n       ' + e.message); }
}

(async () => {
  const server = await start(0);
  const base = 'http://localhost:' + server.address().port + '/index.html';
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

  async function open(lang, viewport = { width: 1280, height: 800 }) {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript(l => localStorage.setItem('sv_lang', l), lang);
    const page = await ctx.newPage();
    const errors = [], failed = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('requestfailed', r => failed.push(r.url()));
    page.on('response', r => { if (r.status() >= 400 && r.url().startsWith('http://localhost')) failed.push(r.status() + ' ' + r.url()); });
    await page.goto(base);
    await page.waitForTimeout(1200);
    return { ctx, page, errors, failed };
  }

  console.log('OpenChat e2e');
  const en = await open('en');

  await check('page loads without uncaught errors', async () => assert.deepStrictEqual(en.errors, []));
  await check('all local scripts load (no 404 / blocked SRI)', async () => {
    const local = en.failed.filter(u => !/api\/|broker|fonts\.g/.test(u));
    assert.deepStrictEqual(local, []);
  });
  await check('chat-summary.js is active', async () => {
    assert.strictEqual(await en.page.evaluate(() => typeof window.svSummarySyncSettings), 'function');
  });
  await check('utils.js helpers are available to app.js as globals', async () => {
    const t = await en.page.evaluate(() => [typeof escHtml, typeof sanitizeGifUrl, typeof _ab2b64, typeof _fingerprintIdentityPubKey, escHtml('<b>')].concat([typeof _pbkdf2Hash, typeof _b64]));
    assert.deepStrictEqual(t, ['function', 'function', 'function', 'function', '&lt;b&gt;', 'function', 'function']);
  });
  await check('English UI: login button is translated', async () => {
    const txt = await en.page.evaluate(() => document.body.innerText);
    assert.ok(!/Giriş →/.test(txt), 'found untranslated "Giriş →"');
  });
  await check('English UI: Ayşe is shown as Ayse', async () => {
    const txt = await en.page.evaluate(() => document.body.innerText);
    assert.ok(!/Ayşe/.test(txt), 'found "Ayşe"');
  });
  await check('call sound helper exists and does not throw', async () => {
    const ok = await en.page.evaluate(() => { try { playCallSfx('join'); playCallSfx('leave'); return true; } catch (e) { return e.message; } });
    assert.strictEqual(ok, true);
  });
  await check('poll sanitizer drops malformed polls', async () => {
    const out = await en.page.evaluate(() => typeof _sanitizePollMsg === 'function' ? _sanitizePollMsg({ poll: { q: 'x' } }) : 'missing');
    assert.notStrictEqual(out, 'missing');
  });

  const tr = await open('tr');
  await check('Turkish UI still renders (no uncaught errors)', async () => assert.deepStrictEqual(tr.errors, []));

  const mob = await open('en', { width: 390, height: 800 });
  await check('mobile viewport has no horizontal overflow', async () => {
    const w = await mob.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(w <= 1, 'overflow ' + w + 'px');
  });

  await check('broadcast signs outgoing messages with sig (v1) and sig2 (v2) and the receiver path verifies them', async () => {
    const r = await en.page.evaluate(async () => {
      ME = { user_id: 'ali' };
      const kp = await _ensureIdKeyPair();
      _peerSigningKeys.ali = { key: kp.publicKey, alg: _sigAlgName };
      const msg = { id: 'm1', from: 'ali', text: 'dosya', time: '10:00', fileType: 'image', fileName: 'a.png', fileSize: 3,
        fileData: 'data:image/png;base64,AAAA', replyTo: { id: 'x', from: 'bob', text: 'hi' } };
      try { await broadcast({ type: 'private_msg', from: 'ali', to: 'bob', msg }); } catch (e) { /* no network in the test */ }
      const wire = JSON.parse(JSON.stringify(msg)); // what a receiver gets
      return {
        hasSig: typeof msg.sig === 'string' && msg.sig.length > 20, hasSig2: typeof msg.sig2 === 'string' && msg.sig2.length > 20,
        ok: await _verifyMessageSig('ali', { ...wire }),
        badFile: await _verifyMessageSig('ali', { ...wire, fileData: 'data:image/png;base64,BBBB' }),
        badQuote: await _verifyMessageSig('ali', { ...wire, replyTo: { id: 'x', from: 'bob', text: 'FAKE' } }),
        v1Only: await _verifyMessageSig('ali', (({ sig2, ...m }) => m)(wire)),
      };
    });
    assert.deepStrictEqual(r, { hasSig: true, hasSig2: true, ok: true, badFile: false, badQuote: false, v1Only: true });
  });

  await check('reply preview shows the local quote and marks unknown quotes as unverified', async () => {
    const out = await en.page.evaluate(async () => {
      const db = { users: {}, groups: {}, messages: { ali_bob: [
        { id: 'm1', from: 'bob', text: 'real text', time: '10:00' },
        { id: 'm2', from: 'bob', text: 'reply to a known message', time: '10:01', replyTo: { id: 'm1', from: 'carol', text: 'FORGED QUOTE' } },
        { id: 'm3', from: 'bob', text: 'reply to an unknown message', time: '10:02', replyTo: { id: 'nope', from: 'carol', text: 'unknown quote' } },
      ] } };
      const oldDB = window.getDB; window.getDB = () => db;
      ME = { user_id: 'ali' }; chatType = 'private'; chatId = 'bob';
      try { renderChat(); } finally { window.getDB = oldDB; }
      await new Promise(r => setTimeout(r, 300)); // let the i18n observer translate the tooltip
      return [...document.querySelectorAll('#chatMsgs .reply-preview')].map(e => ({ text: e.textContent, unverified: e.classList.contains('unverified'), title: e.title }));
    });
    assert.strictEqual(out.length, 2);
    assert.ok(out[0].text.includes('bob: real text') && !out[0].text.includes('FORGED') && !out[0].unverified, JSON.stringify(out[0]));
    assert.ok(out[1].text.includes('carol: unknown quote') && out[1].unverified && /not found on this device/.test(out[1].title), JSON.stringify(out[1]));
  });

  await check('renderChat shows the soft "old signature format" badge only for downgraded messages', async () => {
    const out = await en.page.evaluate(async () => {
      const db = { users: {}, groups: {}, messages: { ali_bob: [
        { id: 'd1', from: 'bob', text: 'plain', time: '10:00', _sigVerified: true },
        { id: 'd2', from: 'bob', text: 'downgraded', time: '10:01', _sigVerified: true, _sigDowngrade: true },
        { id: 'd3', from: 'bob', text: 'forged', time: '10:02', _sigVerified: false },
      ] } };
      const oldDB = window.getDB; window.getDB = () => db;
      ME = { user_id: 'ali' }; chatType = 'private'; chatId = 'bob';
      try { renderChat(); } finally { window.getDB = oldDB; }
      await new Promise(r => setTimeout(r, 300));
      return [...document.querySelectorAll('#chatMsgs .msg-wrap')].map(w => ({ info: w.textContent.includes('Old signature format'), warn: w.textContent.includes('⚠️') }));
    });
    assert.deepStrictEqual(out.map(o => o.info), [false, true, false]);
    assert.deepStrictEqual(out.map(o => o.warn), [false, false, true], JSON.stringify(out));
  });

  await check('poll bubble keeps its width when you vote (no shrinking)', async () => {
    const out = await en.page.evaluate(async () => {
      const mk = voters => ({ id: 'p1', from: 'bob', time: '10:00', type: 'poll', text: 'q', poll: { question: 'Kisa?', options: [{ text: 'A', voters }, { text: 'B', voters: [] }] } });
      const db = { users: {}, groups: {}, messages: { ali_bob: [mk([])] } };
      const oldDB = window.getDB; window.getDB = () => db;
      ME = { user_id: 'ali' }; chatType = 'private'; chatId = 'bob';
      const w = () => document.querySelector('#chatMsgs .poll-msg').closest('.msg').getBoundingClientRect().width;
      try {
        renderChat(); await new Promise(r => setTimeout(r, 200)); const before = w();
        db.messages.ali_bob = [mk(['ali'])]; renderChat(); await new Promise(r => setTimeout(r, 200)); const after = w();
        return { before, after };
      } finally { window.getDB = oldDB; }
    });
    assert.ok(Math.abs(out.before - out.after) < 1, JSON.stringify(out));
    assert.ok(out.before >= 240, 'poll is wide enough to read: ' + JSON.stringify(out));
  });

  await check('renderChat formats messages (bold, code, link) and keeps hostile markup inert', async () => {
    const out = await en.page.evaluate(async () => {
      const db = { users: {}, groups: {}, messages: { ali_bob: [
        { id: 'f1', from: 'bob', text: 'a **kalın** `kod` https://example.com/x_y_.', time: '10:00' },
        { id: 'f2', from: 'bob', text: '**<img src=x onerror="window.__xss2=1">** `<b id=pwn2>`', time: '10:01' },
      ] } };
      const oldDB = window.getDB; window.getDB = () => db;
      ME = { user_id: 'ali' }; chatType = 'private'; chatId = 'bob';
      try { renderChat(); } finally { window.getDB = oldDB; }
      await new Promise(r => setTimeout(r, 300));
      const t = [...document.querySelectorAll('#chatMsgs .msg-text')];
      return { bold: t[0].querySelectorAll('b').length, code: t[0].querySelectorAll('code.md-code').length,
        href: t[0].querySelector('a')?.getAttribute('href'), linkText: t[0].querySelector('a')?.textContent,
        img: document.querySelectorAll('#chatMsgs img[src="x"]').length, pwn: !!document.getElementById('pwn2'), xss: window.__xss2 === 1,
        shown: t[1].textContent.includes('onerror') };
    });
    assert.deepStrictEqual(out, { bold: 1, code: 1, href: 'https://example.com/x_y_', linkText: 'https://example.com/x_y_', img: 0, pwn: false, xss: false, shown: true });
  });

  await check('pasting an image shows a confirm bar; text pastes, other inputs and hostile types are ignored; chat switch cancels', async () => {
    const out = await en.page.evaluate(async () => {
      const sent = []; const realSend = window.sendFile; window.sendFile = inp => { sent.push(inp.files.map(f => f.type + ':' + f.size)); };
      ME = ME || { user_id: 'ali' }; chatId = 'bob';
      const png = new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], 'p.png', { type: 'image/png' });
      const svg = new File(['<svg onload=alert(1)/>'], 'x.svg', { type: 'image/svg+xml' });
      const fire = (files, text, target) => {
        const dt = new DataTransfer(); files.forEach(f => dt.items.add(f)); if (text) dt.setData('text/plain', text);
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        (target || document.body).dispatchEvent(ev); return ev.defaultPrevented;
      };
      const bar = () => !!document.getElementById('pasteBar');
      const r = {};
      r.svgPrevented = fire([svg]); r.svgBar = bar();
      r.textPrevented = fire([png], 'a\tb'); r.textBar = bar();
      const other = document.createElement('input'); document.body.appendChild(other);
      r.otherInputPrevented = fire([png], '', other); r.otherBar = bar(); other.remove();
      r.pngPrevented = fire([png]); r.pngBar = bar();
      r.label = document.getElementById('pasteBar')?.querySelector('b')?.textContent;
      document.getElementById('pasteCancelBtn').click(); r.afterCancel = bar(); r.sentAfterCancel = sent.length;
      fire([png]); document.getElementById('pasteSendBtn').click(); r.sentOk = sent.slice(); r.afterSend = bar();
      fire([png]); chatId = 'cem'; document.getElementById('pasteSendBtn').click(); r.sentAfterSwitch = sent.length;
      chatId = 'bob'; window.sendFile = realSend; return r;
    });
    assert.deepStrictEqual(out, { svgPrevented: false, svgBar: false, textPrevented: false, textBar: false, otherInputPrevented: false, otherBar: false,
      pngPrevented: true, pngBar: true, label: ' → bob', afterCancel: false, sentAfterCancel: 0,
      sentOk: [['image/png:7']], afterSend: false, sentAfterSwitch: 1 });
  });

  await check('mic settings panel: mode, key capture (rejects Ctrl combos), outside click; real keyboard path toggles and push-to-talk', async () => {
    const out = await en.page.evaluate(async () => {
      const r = {};
      const key = (type, code, o = {}) => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...o }));
      const realBroadcast = window.broadcast; window.broadcast = async () => {};
      _micSavePrefs({ mode: 'toggle', toggleKey: 'Alt+KeyM', pttKey: 'KeyV', pttDelay: 0, beep: false });
      const cfg = document.getElementById('micCfgBtn'); r.btnNextToMute = cfg.previousElementSibling.id;
      cfg.click(); r.open = !!document.getElementById('micPanel');
      [...document.querySelectorAll('#micPanel button')].find(b => b.dataset.mode === 'ptt').click();
      r.mode = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).mode; r.pttRow = !!document.getElementById('micKeyPtt');
      document.getElementById('micKeyPtt').click(); key('keydown', 'KeyK', { ctrlKey: true });
      r.afterCtrl = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).pttKey;
      key('keydown', 'KeyB'); r.afterB = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).pttKey; r.label = document.getElementById('micKeyPtt').textContent;
      document.getElementById('micKeyToggle').click(); key('keydown', 'KeyB'); r.dupe = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).toggleKey;
      key('keydown', 'Escape'); r.cancelled = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).toggleKey;
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); r.closed = !document.getElementById('micPanel');
      // gerçek klavye yolu (arama aktifmiş gibi)
      window._callStarting = true; _micSavePrefs({ mode: 'toggle', toggleKey: 'Alt+KeyM', pttKey: 'KeyV', pttDelay: 0, beep: false }); isMuted = false;
      key('keydown', 'KeyM', { altKey: true }); r.t1 = [isMuted, document.getElementById('muteBtn').textContent];
      key('keydown', 'KeyM', { altKey: true }); r.t2 = isMuted;
      _micSavePrefs({ mode: 'ptt', toggleKey: 'Alt+KeyM', pttKey: 'KeyV', pttDelay: 0, beep: false }); isMuted = true;
      key('keydown', 'KeyV'); r.pttDown = isMuted; key('keyup', 'KeyV'); r.pttUp = isMuted;
      key('keydown', 'KeyV'); window.dispatchEvent(new Event('blur')); r.pttBlur = isMuted;
      window._callStarting = false; window.broadcast = realBroadcast; isMuted = false; _micSavePrefs({});
      return r;
    });
    assert.deepStrictEqual(out, { btnNextToMute: 'muteBtn', open: true, mode: 'ptt', pttRow: true, afterCtrl: 'KeyV', afterB: 'KeyB', label: 'B', dupe: 'Alt+KeyM', cancelled: 'Alt+KeyM', closed: true,
      t1: [true, '🔇'], t2: false, pttDown: false, pttUp: true, pttBlur: true });
  });

  await check('mic panel lists devices, saves the choice, and the gear button is hidden on the mobile layout', async () => {
    const out = await en.page.evaluate(async () => {
      Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { configurable: true, value: async () => [
        { kind: 'audioinput', deviceId: 'default', label: 'Default' }, { kind: 'audioinput', deviceId: 'micA', label: 'USB Mic' }, { kind: 'audioinput', deviceId: 'micB', label: '' },
        { kind: 'audiooutput', deviceId: 'spkA', label: 'Headset' }] });
      _micSavePrefs({}); const r = {};
      document.getElementById('micCfgBtn').click(); await new Promise(x => setTimeout(x, 200));
      const sel = document.getElementById('micSelect'); r.mics = [...sel.options].map(o => o.textContent);
      r.hasSpk = !!document.getElementById('spkSelect');
      sel.value = 'micA'; sel.dispatchEvent(new Event('change')); r.saved = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).micId;
      const nz = document.getElementById('micNoise'); r.noiseDefault = nz.checked; nz.checked = false; nz.dispatchEvent(new Event('change')); r.noiseSaved = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).noise;
      document.getElementById('micCfgBtn').click(); document.getElementById('micCfgBtn').click(); await new Promise(x => setTimeout(x, 200));
      r.noiseRestored = document.getElementById('micNoise').checked;
      r.restored = document.getElementById('micSelect').value;
      document.getElementById('micCfgBtn').click(); delete navigator.mediaDevices.enumerateDevices; _micSavePrefs({});
      r.desktopVisible = getComputedStyle(document.getElementById('micCfgBtn')).display !== 'none';
      return r;
    });
    assert.strictEqual(out.mics.length, 3, 'default entry is skipped, plus the default choice'); assert.strictEqual(out.mics[1], 'USB Mic'); assert.ok(/ 2$/.test(out.mics[2]), 'unnamed device gets a number: ' + out.mics[2]);
    assert.deepStrictEqual([out.noiseDefault, out.noiseSaved, out.noiseRestored], [true, false, false], 'noise checkbox defaults on, saves, and is restored');
    assert.strictEqual(out.saved, 'micA'); assert.strictEqual(out.restored, 'micA'); assert.ok(out.hasSpk && out.desktopVisible !== undefined);
    const mob = await en.ctx.newPage(); await mob.setViewportSize({ width: 390, height: 800 });
    await mob.goto(en.page.url()); await mob.waitForTimeout(500);
    const hidden = await mob.evaluate(() => getComputedStyle(document.getElementById('micCfgBtn')).display === 'none');
    await mob.close();
    assert.ok(hidden, 'gear button must not show on the mobile layout');
  });

  await check('renderChat escapes hostile message text, file names (no injected elements or handlers)', async () => {
    const out = await en.page.evaluate(async () => {
      const bad = '<img src=x onerror="window.__xss=1"><b id=pwn>x</b>';
      const db = { users: {}, groups: {}, messages: { ali_bob: [
        { id: 'x1', from: 'bob', text: bad, time: '10:00' },
        { id: 'x2', from: 'bob', text: 'file', time: '10:01', fileType: 'application/pdf', fileName: bad, fileData: 'data:application/pdf;base64,AAAA' },
      ] } };
      const oldDB = window.getDB; window.getDB = () => db;
      ME = { user_id: 'ali' }; chatType = 'private'; chatId = 'bob';
      try { renderChat(); } finally { window.getDB = oldDB; }
      await new Promise(r => setTimeout(r, 300));
      const box = document.getElementById('chatMsgs');
      return { img: box.querySelectorAll('img[src="x"]').length, pwn: !!box.querySelector('#pwn'), xss: window.__xss === 1, shown: box.textContent.includes('onerror') };
    });
    assert.deepStrictEqual(out, { img: 0, pwn: false, xss: false, shown: true });
  });

  await check('group call ending: no "call ended" spam when idle, one message when active, none for late grp_end', async () => {
    const r = await en.page.evaluate(async () => {
      ME = { user_id: 'ali' };
      const db = getDB(); db.users = db.users || {}; db.groups = { g1: { id: 'g1', name: 'Team', members: ['ali', 'bora', 'cem'] } }; db.messages = {}; saveDB(db);
      chatId = 'g1'; chatType = 'group';
      const cnt = () => ((getDB().messages['g_g1']) || []).filter(m => m.sys).length;
      for (let i = 0; i < 5; i++) endCall('Call ended');
      for (const u of ['bora', 'cem', 'bora', 'cem']) await handleSig({ type: 'grp_end', to: 'ali', from: u, groupId: 'g1' });
      const idle = cnt();
      document.getElementById('callUI').classList.remove('hidden'); activeChatId = 'g1'; activeChatType = 'group';
      callParticipants = new Set(['bora']); document.getElementById('callTime').innerText = '01:23';
      for (let i = 0; i < 5; i++) endCall('Group call ended');
      const afterEnd = cnt();
      for (const u of ['bora', 'cem', 'bora', 'cem']) await handleSig({ type: 'grp_end', to: 'ali', from: u, groupId: 'g1' });
      return { idle, afterEnd, afterLate: cnt() };
    });
    assert.deepStrictEqual(r, { idle: 0, afterEnd: 1, afterLate: 1 });
  });

  // Video call grid: 2/3/4 participants must tile without overlapping.
  await check('video call grid tiles 2, 3 and 4 participants without overlap', async () => {
    const page = en.page;
    for (const n of [2, 3, 4]) {
      const rects = await page.evaluate(async n => {
        ME = { user_id: 'ali' }; chatType = 'group'; chatId = 'GRP_1'; activeChatId = 'GRP_1'; activeChatType = 'group';
        for (const k of Object.keys(_remoteVideoTracks)) delete _remoteVideoTracks[k];
        const names = ['bora', 'cem', 'deniz'].slice(0, n - 1); callParticipants = new Set(names);
        document.getElementById('callUI').classList.remove('hidden');
        const cam = await navigator.mediaDevices.getUserMedia({ video: true });
        _videoEnabled = true; _localVideoStream = cam;
        names.forEach(u => { const t = cam.getVideoTracks()[0].clone(); _remoteVideoTracks[u] = { track: t, stream: new MediaStream([t]) }; });
        updateParticipantsGrid();
        await new Promise(r => setTimeout(r, 400));
        return [...document.querySelectorAll('#participantsGrid > *')].filter(e => e.offsetWidth > 0).map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
      }, n);
      assert.ok(rects.length >= n, `n=${n}: expected >= ${n} tiles, got ${rects.length}`);
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const [a, b] = [rects[i], rects[j]];
        const overlap = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 2 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 2;
        assert.ok(!overlap, `n=${n}: tiles ${i} and ${j} overlap`);
      }
    }
  });

  await browser.close(); server.close();
  const failed = results.filter(r => !r[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
