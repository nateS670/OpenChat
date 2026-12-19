// Group call mesh test: 3-4 real Chromium pages place a real WebRTC mesh call.
// Signaling transport is replaced: a packet with `to` goes to that page's handleSig, a packet without `to`
// (e.g. grp_call_active) goes to every other group member. Media comes from Chromium's fake devices.
// Run with `node tests/groupcall.test.js`. Not covered: real networks (NAT/TURN), real MQTT.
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
const NAMES = ['ali', 'bora', 'cem', 'dilek'];

(async () => {
  const server = await start(0);
  const base = 'http://localhost:' + server.address().port + '/index.html';
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const users = {};

  async function makeUser(name) {
    const ctx = await browser.newContext({ permissions: ['microphone'] });
    await ctx.addInitScript(() => localStorage.setItem('sv_lang', 'en'));
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base); await page.waitForTimeout(800);
    await page.evaluate(([me, all]) => {
      ME = { user_id: me };
      _verifiedPeers.delete = () => false; // no identity server in this test: keep the peers verified
      all.filter(x => x !== me).forEach(x => _verifiedPeers.add(x));
      const db = getDB(); db.users = db.users || {}; db.messages = {};
      db.groups = { g1: { id: 'g1', name: 'Takim', members: all, admins: [all[0]] } };
      saveDB(db); chatId = 'g1'; chatType = 'group';
      all.forEach(x => { peers[x] = Date.now() + 1e9; }); // everyone is online (presence)
    }, [name, NAMES]);
    await page.exposeFunction('__bridge', async p => {
      const targets = p.to ? [p.to] : NAMES.filter(x => x !== name);
      for (const t of targets) { const u = users[t]; if (u) u.page.evaluate(q => handleSig(q), p).catch(() => {}); }
    });
    await page.evaluate(() => { window.broadcast = async p => { await window.__bridge(JSON.parse(JSON.stringify(p))); }; });
    users[name] = { name, ctx, page, errors };
    return users[name];
  }
  const join = u => u.page.evaluate(() => document.getElementById('callBtn').onclick()); // call button in the group chat
  const accept = async u => {
    await u.page.waitForFunction(() => !document.getElementById('callModal').classList.contains('hidden'), null, { timeout: 15000 });
    await u.page.evaluate(() => document.getElementById('acceptCallBtn').onclick());
  };
  const peerStates = u => u.page.evaluate(() => Object.fromEntries(Object.entries(groupCallPeers).map(([k, v]) => [k, v.pc.connectionState])));
  async function meshConnected(names, timeout = 25000) {
    const t0 = Date.now(); const last = {};
    while (Date.now() - t0 < timeout) {
      let ok = true;
      for (const n of names) {
        const st = await peerStates(users[n]); last[n] = st;
        for (const o of names) if (o !== n && st[o] !== 'connected') ok = false;
      }
      if (ok) return;
      await sleep(400);
    }
    throw new Error('mesh not fully connected: ' + JSON.stringify(last));
  }
  const audioBytes = (u, from) => u.page.evaluate(async f => { let b = 0; (await groupCallPeers[f].pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') b = r.bytesReceived; }); return b; }, from);
  async function hear(listeners, speakers) {
    const before = {}; for (const l of listeners) for (const s of speakers) if (l !== s) before[l + s] = await audioBytes(users[l], s);
    await sleep(2000);
    for (const l of listeners) for (const s of speakers) if (l !== s) assert.ok(await audioBytes(users[l], s) > before[l + s] + 300, `${l} does not hear ${s}`);
  }
  const leave = u => u.page.evaluate(() => endCall('left'));
  const everyoneLeaves = async () => { for (const u of Object.values(users)) await leave(u); await sleep(4500); };

  console.log('OpenChat group call test (real WebRTC mesh)');
  for (const n of NAMES) await makeUser(n);
  const [ali, bora, cem, dilek] = NAMES.map(n => users[n]);

  await check('two members call, everyone hears everyone', async () => {
    await join(ali); await accept(bora);
    await meshConnected(['ali', 'bora']); await hear(['ali', 'bora'], ['ali', 'bora']);
  });
  await check('a late joiner (who was rung but joined with the call button) connects to everyone and hears / is heard', async () => {
    await join(cem);
    await meshConnected(['ali', 'bora', 'cem']); await hear(['ali', 'bora', 'cem'], ['ali', 'bora', 'cem']);
  });
  await check('a 4th member joining later is connected to all three', async () => {
    await join(dilek);
    await meshConnected(['ali', 'bora', 'cem', 'dilek']);
    await hear(['dilek', 'ali'], ['ali', 'bora', 'cem', 'dilek']);
  });
  await check('someone leaves and re-joins quickly (<3s): mesh heals', async () => {
    await leave(cem); await sleep(300);
    await join(cem); await meshConnected(['ali', 'bora', 'cem', 'dilek']);
  });
  await check('two members join at the very same moment (glare): mesh of 4 forms', async () => {
    await everyoneLeaves();
    await join(ali); await accept(bora); await meshConnected(['ali', 'bora']);
    await Promise.all([join(cem), join(dilek)]);
    await meshConnected(['ali', 'bora', 'cem', 'dilek']);
    await hear(['ali', 'dilek'], ['bora', 'cem']);
  });
  await check('a member who missed / dismissed the ring still joins using the call announcements', async () => {
    await everyoneLeaves();
    await join(ali); await accept(bora); await meshConnected(['ali', 'bora']);
    await sleep(4500); // ali's ring offer to cem is now old and unanswered
    await cem.page.evaluate(() => { for (const k of Object.keys(peers)) delete peers[k]; window._pendingGrpOffers = []; document.getElementById('callModal').classList.add('hidden'); });
    await join(cem);
    await meshConnected(['ali', 'bora', 'cem']);
  });
  await check('a stale unanswered offer of mine does not block the other side\'s offer (glare with a dead offer)', async () => {
    await everyoneLeaves();
    await join(ali); await accept(bora); await meshConnected(['ali', 'bora']);
    await ali.page.evaluate(() => { if (groupCallPeers.dilek) groupCallPeers.dilek.sentAt = Date.now() - 60000; });
    await dilek.page.evaluate(() => { window._pendingGrpOffers = []; document.getElementById('callModal').classList.add('hidden'); });
    await join(dilek);
    await meshConnected(['ali', 'bora', 'dilek']);
  });
  await check('joining by button within a second or two of the ring (offer still fresh) connects at once', async () => {
    await everyoneLeaves();
    await join(ali); await accept(bora);
    await join(cem); // cem's ring offer from ali is only ~1s old: ali's offer must be ANSWERED, not fought over
    await meshConnected(['ali', 'bora', 'cem'], 12000);
  });
  await check('no uncaught page errors', async () => {
    assert.deepStrictEqual(NAMES.flatMap(n => users[n].errors), []);
  });

  await browser.close(); server.close();
  const failed = results.filter(x => !x[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
