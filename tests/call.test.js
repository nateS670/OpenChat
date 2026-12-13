// Two real Chromium pages run the real app and place a real WebRTC call to each other.
// Only the signaling transport is replaced: whatever one page broadcasts is handed to the other
// page's handleSig (no MQTT, no encryption). Media comes from Chromium's fake devices.
// Run with `npm run test:call`. Not covered: real networks (NAT/TURN), real devices.
const { chromium } = require('playwright');
const assert = require('assert');
const { start } = require('./serve');

const results = [];
async function check(name, fn) {
  const t = Date.now();
  try { await fn(); results.push([name, true]); console.log(`  ok   ${name} (${Date.now() - t}ms)`); }
  catch (e) { results.push([name, false]); console.log(`  FAIL ${name}\n       ${e.message.split('\n').slice(0, 14).join('\n       ')}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(page, fn, arg, timeout = 15000) { await page.waitForFunction(fn, arg, { timeout }); }

(async () => {
  const server = await start(0);
  const base = 'http://localhost:' + server.address().port + '/index.html';
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--auto-select-desktop-capture-source=Entire screen', '--enable-usermedia-screen-capturing', '--allow-http-screen-capture'] });
  const sent = [];

  async function user(name, peer) {
    const ctx = await browser.newContext({ permissions: ['microphone', 'camera'] });
    await ctx.addInitScript(() => localStorage.setItem('sv_lang', 'en'));
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base); await page.waitForTimeout(800);
    await page.evaluate(([me, p]) => { ME = { user_id: me }; _verifiedPeers.add(p); const db = getDB(); db.users = db.users || {}; db.messages = {}; saveDB(db); chatId = p; chatType = 'private'; }, [name, peer]);
    return { name, ctx, page, errors };
  }
  async function pair() {
    const A = await user('ali', 'bora'), B = await user('bora', 'ali');
    for (const [from, to] of [[A, B], [B, A]]) {
      await from.page.exposeFunction('__bridge', async p => { sent.push(from.name + '>' + p.type); if (p.to === to.name) await to.page.evaluate(q => handleSig(q), p); });
      await from.page.evaluate(() => { window.broadcast = async p => { await window.__bridge(JSON.parse(JSON.stringify(p))); }; });
    }
    return { A, B, close: async () => { await A.ctx.close(); await B.ctx.close(); } };
  }
  const place = async (A, B, answer = true) => {
    await A.page.evaluate(() => document.getElementById('callBtn').onclick());
    await until(B.page, () => !document.getElementById('callModal').classList.contains('hidden'));
    if (answer) await B.page.evaluate(() => document.getElementById('acceptCallBtn').onclick());
  };
  const connected = p => p.waitForFunction(() => pc && pc.connectionState === 'connected', null, { timeout: 15000 });
  const media = (p, kind) => p.evaluate(async k => { let bytes = 0, frames = 0; (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === k) { bytes = r.bytesReceived; frames = r.framesDecoded || 0; } }); return { bytes, frames }; }, kind);
  const sysMsgs = p => p.evaluate(() => Object.values(getDB().messages).flat().filter(m => m.sys).map(m => m.text));
  const hidden = p => p.evaluate(() => document.getElementById('callUI').classList.contains('hidden'));

  console.log('OpenChat call test (2 real WebRTC peers)');
  const s = await pair();
  const { A, B } = s;

  await check('caller rings, callee answers, both peers reach "connected"', async () => {
    await place(A, B);
    await Promise.all([connected(A.page), connected(B.page)]);
  });
  await check('audio flows in both directions', async () => {
    await sleep(2500);
    assert.ok((await media(A.page, 'audio')).bytes > 1000, 'A received no audio');
    assert.ok((await media(B.page, 'audio')).bytes > 1000, 'B received no audio');
  });
  await check('switching the microphone mid-call: new device is used, old one is released, mute state and audio flow survive', async () => {
    const before = (await media(B.page, 'audio')).bytes;
    const r = await A.page.evaluate(async () => {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
      const snd = () => pc.getSenders().find(x => x.track && x.track.kind === 'audio');
      const oldTrack = snd().track, oldDev = oldTrack.getSettings().deviceId;
      const target = devs.find(d => d.deviceId !== oldDev);
      if (!target) return { skip: true, n: devs.length };
      toggleMute(); // muted before the switch
      await _micSwitchMic(target.deviceId);
      const nt = snd().track;
      const out = { changed: nt !== oldTrack, onTarget: nt.getSettings().deviceId === target.deviceId, oldState: oldTrack.readyState, newEnabled: nt.enabled, muted: isMuted, saved: JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).micId === target.deviceId };
      toggleMute(); // unmute again
      out.enabledAfterUnmute = snd().track.enabled;
      return out;
    });
    if (r.skip) { console.log('    (only ' + r.n + ' audio input in this browser: switch not exercised)'); return; }
    assert.deepStrictEqual(r, { changed: true, onTarget: true, oldState: 'ended', newEnabled: false, muted: true, saved: true, enabledAfterUnmute: true });
    await sleep(2000);
    assert.ok((await media(B.page, 'audio')).bytes > before + 500, 'audio stopped flowing after the switch');
  });
  await check('noise suppression toggle: saved, and the live microphone track is re-acquired asking for it on/off', async () => {
    // Chromium's fake device is shared by both test pages, so getSettings() would reflect the other page's
    // capture; the constraints the track was opened with show what the app asked for.
    const r = await A.page.evaluate(async () => {
      const trk = () => pc.getSenders().find(x => x.track && x.track.kind === 'audio').track;
      const out = { start: trk().getConstraints().noiseSuppression };
      const old = trk();
      _micSavePrefs({ ..._micPrefs(), noise: false }); await restartMicWithSettings(true, true);
      out.off = trk().getConstraints().noiseSuppression; out.replaced = trk() !== old; out.oldEnded = old.readyState; out.live = trk().readyState;
      out.stored = JSON.parse(localStorage.getItem('oc_mic_prefs_v1')).noise;
      _micSavePrefs({ ..._micPrefs(), noise: true }); await restartMicWithSettings(true, true);
      out.on = trk().getConstraints().noiseSuppression;
      return out;
    });
    assert.deepStrictEqual(r, { start: true, off: false, replaced: true, oldEnded: 'ended', live: 'live', stored: false, on: true });
  });
  await check('a saved microphone that is no longer plugged in falls back to the default device instead of killing the call', async () => {
    const before = (await media(B.page, 'audio')).bytes;
    const r = await A.page.evaluate(async () => {
      await _micSwitchMic('0000000000000000000000000000000000000000000000000000000000000000');
      const t = pc.getSenders().find(x => x.track && x.track.kind === 'audio').track;
      const out = { live: t.readyState, dev: t.getSettings().deviceId === 'default' };
      await _micSwitchMic(''); // back to default selection
      return out;
    });
    assert.deepStrictEqual(r, { live: 'live', dev: true });
    await sleep(1500);
    assert.ok((await media(B.page, 'audio')).bytes > before + 300, 'audio stopped after falling back');
  });
  await check('B turns the camera on: A decodes B video and shows a 2 tile video grid', async () => {
    await B.page.evaluate(() => toggleVideo());
    await A.page.waitForFunction(async () => { let f = 0; (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') f = r.framesDecoded || 0; }); return f > 5; }, null, { timeout: 15000 });
    // the grid is updated asynchronously (MutationObserver), so wait for the UI state instead of reading it once
    await A.page.waitForFunction(() => Object.keys(_remoteVideoTracks).join() === 'bora' && document.getElementById('participantsGrid').dataset.n === '2'
      && document.getElementById('callUI').classList.contains('video-mode'), null, { timeout: 10000 });
  });
  await check('A turns the camera on too: B decodes A video (video both ways)', async () => {
    await A.page.evaluate(() => toggleVideo());
    await B.page.waitForFunction(async () => { let f = 0; (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') f = r.framesDecoded || 0; }); return f > 5; }, null, { timeout: 15000 });
    await B.page.waitForFunction(() => Object.keys(_remoteVideoTracks).join() === 'ali', null, { timeout: 10000 });
  });
  await check('screen share opens a large stage on the other side and closes again', async () => {
    await B.page.evaluate(() => document.getElementById('screenBtn').click());
    await A.page.waitForFunction(() => document.getElementById('callUI').classList.contains('has-screen') && document.getElementById('remoteVideo').videoWidth > 0, null, { timeout: 15000 });
    await B.page.evaluate(() => document.getElementById('screenBtn').click());
    await A.page.waitForFunction(() => !document.getElementById('callUI').classList.contains('has-screen'), null, { timeout: 15000 });
    assert.ok((await media(A.page, 'video')).frames > 0, 'camera video keeps flowing after the screen share');
  });
  await check('hanging up ends the call on both sides with exactly one "call ended" message each', async () => {
    await A.page.evaluate(() => endCall('📞 Call ended'));
    await until(B.page, () => document.getElementById('callUI').classList.contains('hidden'));
    await sleep(1500);
    assert.ok(await hidden(A.page) && await hidden(B.page));
    assert.strictEqual((await sysMsgs(A.page)).length, 1, JSON.stringify(await sysMsgs(A.page)));
    assert.strictEqual((await sysMsgs(B.page)).length, 1, JSON.stringify(await sysMsgs(B.page)));
    assert.strictEqual(await A.page.evaluate(() => pc), null); assert.strictEqual(await B.page.evaluate(() => pc), null);
  });
  await check('calling again right after hanging up works (first-time-join regression)', async () => {
    await sleep(4500); // the app's call lock lasts 4s
    await place(A, B);
    await Promise.all([connected(A.page), connected(B.page)]);
    await sleep(1500);
    assert.ok((await media(B.page, 'audio')).bytes > 500, 'no audio on the second call');
  });
  await check('a third caller gets "busy" while the pair is in a call', async () => {
    sent.length = 0;
    await A.page.evaluate(() => { _verifiedPeers.add('cem'); return handleSig({ type: 'rtc_offer', to: 'ali', from: 'cem', sdp: { type: 'offer', sdp: 'v=0' } }); });
    assert.ok(sent.includes('ali>rtc_busy'), 'expected rtc_busy, saw: ' + sent.join(','));
    assert.strictEqual(await A.page.evaluate(() => document.getElementById('callModal').classList.contains('hidden')), true, 'no ringing modal while busy');
  });
  await check('no uncaught page errors during the whole call lifecycle', async () => {
    assert.deepStrictEqual([...A.errors, ...B.errors], []);
  });
  await s.close();

  const r = await pair();
  await check('callee rejects: the caller stops ringing and the call ends', async () => {
    await place(r.A, r.B, false);
    await r.B.page.evaluate(() => document.getElementById('rejectCallBtn').onclick());
    await until(r.A.page, () => document.getElementById('callUI').classList.contains('hidden'), null, 8000);
    assert.strictEqual(await r.A.page.evaluate(() => pc), null);
    assert.strictEqual(await r.B.page.evaluate(() => document.getElementById('callModal').classList.contains('hidden')), true);
  });
  await r.close();

  await browser.close(); server.close();
  const failed = results.filter(x => !x[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
