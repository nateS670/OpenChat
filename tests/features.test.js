// Behavior tests for feature modules split out of app.js (sounds, polls, gif, link preview).
// The real module code runs in a sandbox with stubbed browser/app globals.
const test = require('node:test');
const assert = require('node:assert');
const { sandbox } = require('./helpers/extract');

// ───────── helpers ─────────
// Objects created inside the sandbox have another realm's prototypes; compare them as plain JSON.
const J = x => JSON.parse(JSON.stringify(x));
function makeDOM() {
  const els = {};
  const el = id => els[id] || (els[id] = { id, value: '', style: {}, innerHTML: '', textContent: '', _cls: new Set(),
    classList: { add(c) { els[id]._cls.add(c); }, remove(c) { els[id]._cls.delete(c); } },
    focus() {}, appendChild(c) { (els[id].children = els[id].children || []).push(c); },
    querySelectorAll: () => els[id].rows || [] });
  return { $: el, els };
}
function appEnv(over = {}) {
  const calls = { broadcast: [], toasts: [], saved: 0, rendered: 0, sent: [] };
  const db = { messages: {}, groups: { g1: { members: ['ali', 'bob', 'cem'] } }, users: {} };
  const dom = makeDOM();
  const g = {
    ME: { user_id: 'ali' }, chatId: 'bob', chatType: 'private', isDeafened: false,
    $: dom.$, getDB: () => db, saveDB: () => { calls.saved++; }, renderChat: () => { calls.rendered++; },
    broadcast: m => { calls.broadcast.push(m); }, showToast: (...a) => calls.toasts.push(a),
    uid: (() => { let n = 0; return () => 'id' + (++n); })(), gt: () => '10:00', _sessionFiles: new Map(),
    escHtml: undefined, ...over,
  };
  return { g, calls, db, dom };
}

// ───────── sounds.js ─────────
function audioStub() {
  const log = { contexts: 0, osc: [], resumed: 0, closed: 0 };
  class AC {
    constructor() { log.contexts++; this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    resume() { log.resumed++; return Promise.resolve(); }
    close() { log.closed++; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    createOscillator() { const o = { type: '', freq: [], frequency: { setValueAtTime: (f) => o.freq.push(f) }, connect() {}, start() {}, stop() {} }; log.osc.push(o); return o; }
  }
  return { AC, log };
}

test('playCallSfx: join rises (C5 to G5, sine), leave falls (D5 to G4, triangle)', () => {
  const { AC, log } = audioStub();
  const { api } = sandbox(['playCallSfx', 'isSilentMode'], { AudioContext: AC, isDeafened: false, myStatus: 'online' });
  api.playCallSfx('join');
  assert.deepStrictEqual(J(log.osc.map(o => [o.type, o.freq[0]])), [['sine', 523.25], ['sine', 783.99]]);
  log.osc.length = 0;
  api.playCallSfx('leave');
  assert.deepStrictEqual(J(log.osc.map(o => [o.type, o.freq[0]])), [['triangle', 587.33], ['triangle', 392]]);
});

test('playCallSfx: silent while busy/dnd/away or deafened, and shares one AudioContext', () => {
  const { AC, log } = audioStub();
  const { api, ctx, run } = sandbox(['playCallSfx', 'isSilentMode'], { AudioContext: AC, isDeafened: false, myStatus: 'online' });
  for (const s of ['busy', 'dnd', 'away']) { ctx.myStatus = s; api.playCallSfx('join'); }
  ctx.myStatus = 'online'; run('isDeafened = true'); api.playCallSfx('join');
  assert.strictEqual(log.contexts, 0, 'no audio created when silenced');
  run('isDeafened = false');
  api.playCallSfx('join'); api.playCallSfx('leave'); api.playCallSfx('join');
  assert.strictEqual(log.contexts, 1, 'a single shared AudioContext');
});

test('playCallSfx / playSound never throw without Web Audio', () => {
  const { api } = sandbox(['playCallSfx', 'playSound', '_playMsgSound', 'isSilentMode'], { isDeafened: false, myStatus: 'online' });
  assert.doesNotThrow(() => { api.playCallSfx('join'); api.playSound('msg'); api.playSound('call'); api._playMsgSound(); });
});

test('playSound: message and call tones; message sound closes its context', async () => {
  const { AC, log } = audioStub();
  const { api } = sandbox(['playSound', '_playMsgSound'], { AudioContext: AC, setTimeout: f => f() });
  api.playSound('msg'); assert.strictEqual(log.osc.at(-1).freq[0], 880);
  api.playSound('call'); assert.strictEqual(log.osc.at(-1).freq[0], 440);
  api._playMsgSound(); assert.strictEqual(log.closed, 1);
});

// ───────── polls.js ─────────
test('_sanitizePollMsg normalizes incoming polls', () => {
  const { api } = sandbox(['_sanitizePollMsg']);
  const clean = m => { api._sanitizePollMsg(m); return m; };
  const many = Array.from({ length: 12 }, (_, i) => ({ text: 'o' + i, voters: ['x', 'y'] }));
  const m = clean({ type: 'poll', poll: { question: 'q'.repeat(300), options: many } });
  assert.strictEqual(m.poll.options.length, 8, 'max 8 options');
  assert.strictEqual(m.poll.question.length, 200);
  assert.ok(m.poll.options.every(o => o.voters.length === 0), 'pre-filled votes are dropped');
  assert.strictEqual(clean({ type: 'poll', poll: { question: 'q', options: [{ text: 'a'.repeat(300) }, { text: 'b' }] } }).poll.options[0].text.length, 100);
  assert.strictEqual(clean({ type: 'poll', poll: { question: 'q', options: [{ text: 'only' }] } }).type, undefined, '<2 options is not a poll');
  assert.strictEqual(clean({ type: 'poll', poll: { question: 'q', options: [{ text: '' }, { text: 'b' }] } }).poll, undefined, 'empty option texts are filtered');
  assert.strictEqual(clean({ type: 'poll', poll: { question: 5, options: [] } }).type, undefined);
  assert.strictEqual(clean({ type: 'text', poll: { question: 'x', options: [] } }).poll, undefined, 'poll field on a normal message is removed');
  assert.doesNotThrow(() => { api._sanitizePollMsg(null); api._sanitizePollMsg('x'); });
});

test('renderPollHTML escapes content and shows results only after voting', () => {
  const { g } = appEnv();
  const { api } = sandbox(['renderPollHTML'], g);
  const poll = { question: '<img src=x onerror=1>', options: [{ text: '"a"', voters: ['bob'] }, { text: '<b>b</b>', voters: [] }] };
  const before = api.renderPollHTML({ id: 'p1', poll }, false);
  assert.ok(!/<img|<b>b/.test(before), 'no raw markup');
  assert.ok(before.includes('oy vermek için tıkla'));
  assert.ok(before.includes('data-act="castVote"') && before.includes('data-a="p1"'));
  const mine = { ...poll, options: [{ text: 'a', voters: ['bob'] }, { text: 'b', voters: ['ali'] }] };
  const after = api.renderPollHTML({ id: 'p1', poll: mine }, false);
  assert.ok(after.includes('50%') && after.includes('✓') && !after.includes('oy vermek için tıkla'));
  assert.ok(api.renderPollHTML({ id: 'p2', text: 'x<y' }, false).includes('x&lt;y'), 'fallback without poll data');
});

function pollDb(env) {
  env.db.messages.ali_bob = [{ id: 'p1', type: 'poll', poll: { question: 'q', options: [{ text: 'a', voters: [] }, { text: 'b', voters: ['bob'] }] } }];
  env.db.messages.g_g1 = [{ id: 'p2', type: 'poll', poll: { question: 'q', options: [{ text: 'a', voters: [] }, { text: 'b', voters: [] }] } }];
}
test('castVote: vote, switch, unvote, and broadcast to the right peers', () => {
  const env = appEnv(); pollDb(env);
  const { ctx } = sandbox(['castVote'].slice(0, 0), env.g); // load modules into a context
  const poll = () => env.db.messages.ali_bob[0].poll.options.map(o => o.voters.join(','));
  ctx.castVote('p1', 0);
  assert.deepStrictEqual(J(poll()), ['ali', 'bob']);
  assert.deepStrictEqual(J(env.calls.broadcast.at(-1)), { type: 'poll_vote', pollId: 'p1', optIdx: 0, to: 'bob', from: 'ali' });
  ctx.castVote('p1', 1);
  assert.deepStrictEqual(J(poll()), ['', 'bob,ali'], 'switching moves the vote');
  ctx.castVote('p1', 1);
  assert.deepStrictEqual(J(poll()), ['', 'bob'], 'same option again removes the vote');
  assert.strictEqual(env.calls.broadcast.at(-1).optIdx, -1);
  const n = env.calls.broadcast.length;
  ctx.castVote('p1', 9); ctx.castVote('p1', 'x'); ctx.castVote('nope', 0); ctx.castVote('p1', -1);
  assert.strictEqual(env.calls.broadcast.length, n, 'invalid votes are ignored');
  assert.ok(env.calls.saved >= 3 && env.calls.rendered >= 3);
});

test('castVote in a group notifies every other member and never sends the field "msgId"', () => {
  const env = appEnv({ chatId: 'g1', chatType: 'group' }); pollDb(env);
  const { ctx } = sandbox([], env.g);
  ctx.castVote('p2', 1);
  assert.deepStrictEqual(J(env.calls.broadcast.map(b => b.to).sort()), ['bob', 'cem']);
  assert.ok(env.calls.broadcast.every(b => b.type === 'poll_vote' && b.pollId === 'p2' && b.groupId === 'g1' && !('msgId' in b)),
    'regression: broadcast() dedupes on msgId, which swallowed later votes');
});

test('submitPoll validates input and sends a poll message', () => {
  const env = appEnv();
  const { ctx } = sandbox([], env.g);
  ctx.closePollModal = () => {};
  env.dom.$('pollQuestion').value = '  ';
  ctx.submitPoll(); assert.strictEqual(env.calls.toasts.at(-1)[1], 'Soru giriniz.');
  env.dom.$('pollQuestion').value = 'Pizza?';
  env.dom.els.pollOptions = { querySelectorAll: () => [{ value: 'evet' }, { value: ' ' }], classList: { add() {} }, innerHTML: '' };
  ctx.submitPoll(); assert.strictEqual(env.calls.toasts.at(-1)[1], 'En az 2 seçenek gerekli.');
  env.dom.els.pollOptions.querySelectorAll = () => [{ value: 'evet' }, { value: 'hayır' }];
  ctx.submitPoll();
  const sent = env.calls.broadcast.at(-1);
  assert.strictEqual(sent.type, 'private_msg'); assert.strictEqual(sent.to, 'bob');
  assert.strictEqual(sent.msg.type, 'poll'); assert.strictEqual(sent.msg.text, '📊 Pizza?');
  assert.deepStrictEqual(J(sent.msg.poll.options.map(o => o.text)), ['evet', 'hayır']);
  assert.strictEqual(env.db.messages.ali_bob.length, 1);
});

// ───────── gif.js ─────────
test('submitGifUrl: validates, normalizes page links, and only sends trusted GIFs', () => {
  const env = appEnv();
  const { ctx } = sandbox([], env.g);
  const sent = []; ctx.sendGif = u => sent.push(u); let closed = 0; ctx.closeGifModal = () => closed++;
  const submit = v => { env.dom.$('gifUrlInput').value = v; ctx.submitGifUrl(); return env.calls.toasts.at(-1); };
  assert.strictEqual(submit('   ')[0], 'Hata');
  assert.strictEqual(submit('https://tenor.com/view/foo-123')[0], 'Tenor Bağlantısı');
  assert.strictEqual(submit('https://evil.example/a.gif')[0], 'Hata');
  assert.strictEqual(submit('http://media.tenor.com/a.gif')[0], 'Hata', 'plain http rejected');
  assert.deepStrictEqual(J(sent), []);
  submit('https://giphy.com/gifs/funny-AbC123xyz');
  assert.deepStrictEqual(J(sent), ['https://media.giphy.com/media/AbC123xyz/giphy.gif']);
  submit('https://media.tenor.com/x/y.gif');
  assert.strictEqual(sent.at(-1), 'https://media.tenor.com/x/y.gif'); assert.strictEqual(closed, 2);
});

test('sendGif: small trusted URLs persist, data URLs stay session only, group fan-out', () => {
  const env = appEnv();
  const { ctx } = sandbox([], env.g);
  ctx.sendGif('https://media.tenor.com/x/y.gif');
  assert.strictEqual(env.db.messages.ali_bob[0].fileData, 'https://media.tenor.com/x/y.gif', 'persisted as a real URL, not __session__');
  assert.strictEqual(env.calls.broadcast.at(-1).msg.fileType, 'gif');
  ctx.sendGif('data:image/gif;base64,R0lGODlh');
  assert.ok(env.db.messages.ali_bob[1].fileData.startsWith('__session__'), 'data URL is kept in session memory only');
  assert.strictEqual(env.g._sessionFiles.size, 2);
  const g2 = appEnv({ chatId: 'g1', chatType: 'group' });
  sandbox([], g2.g).ctx.sendGif('https://i.imgur.com/a.gif');
  assert.deepStrictEqual(J(g2.calls.broadcast.map(b => [b.type, b.to]).sort()), [['group_msg', 'bob'], ['group_msg', 'cem']]);
  const none = appEnv({ chatId: null }); sandbox([], none.g).ctx.sendGif('https://i.imgur.com/a.gif');
  assert.strictEqual(none.calls.broadcast.length, 0, 'no chat selected => nothing sent');
});

// ───────── linkpreview.js ─────────
test('extractYoutubeId recognizes watch, shorts, embed, live and youtu.be links only', () => {
  const { api } = sandbox(['extractYoutubeId']);
  const id = 'dQw4w9WgXcQ';
  for (const u of [`https://www.youtube.com/watch?v=${id}`, `https://youtube.com/watch?list=x&v=${id}`, `https://youtu.be/${id}`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`, `https://www.youtube.com/live/${id}`])
    assert.strictEqual(api.extractYoutubeId(u), id, u);
  for (const u of ['https://example.com/watch?v=' + id, 'https://www.youtube.com/', 'https://youtu.be/short', 'not a url'])
    assert.strictEqual(api.extractYoutubeId(u), null, u);
});

test('fetchLinkPreview: YouTube builds a fixed thumbnail preview without any network request, cached', async () => {
  let fetches = 0;
  const { api } = sandbox(['fetchLinkPreview', 'extractYoutubeId'], { fetch: async () => { fetches++; throw new Error('must not be called'); } });
  const url = 'https://youtu.be/dQw4w9WgXcQ';
  const a = await api.fetchLinkPreview(url), b = await api.fetchLinkPreview(url);
  assert.deepStrictEqual(J({ type: a.type, title: a.title, thumb: a.thumb, favicon: a.favicon, domain: a.domain }), { type: 'youtube', title: 'YouTube Video', domain: 'youtube.com' });
  assert.strictEqual(a, b); assert.strictEqual(fetches, 0, 'CSP forbids third party fetches, so none are attempted');
});

test('fetchLinkPreview: ordinary pages get no preview and no request is made', async () => {
  let fetches = 0;
  const { api } = sandbox(['fetchLinkPreview', 'extractYoutubeId'], { fetch: async () => { fetches++; return { ok: true, json: async () => ({}) }; } });
  assert.strictEqual(await api.fetchLinkPreview('https://example.com/some/long/page'), null);
  assert.strictEqual(fetches, 0);
});

test('enrichWithLinkPreview attaches the preview to the message and tells the peer', async () => {
  const env = appEnv(); env.db.messages.ali_bob = [{ id: 'm1', from: 'ali', text: 'bak https://youtu.be/dQw4w9WgXcQ' }];
  Object.assign(env.g, { fetch: async () => ({ ok: true, json: async () => ({ title: 'T' }) }), AbortSignal: { timeout: () => undefined } });
  const { api } = sandbox(['enrichWithLinkPreview', 'fetchLinkPreview', 'extractYoutubeId'], env.g);
  await api.enrichWithLinkPreview('m1', env.db.messages.ali_bob[0].text, 'ali_bob');
  assert.strictEqual(env.db.messages.ali_bob[0].linkPreview.type, 'youtube');
  assert.strictEqual(env.calls.broadcast.at(-1).type, 'link_preview_update');
  assert.strictEqual(env.calls.broadcast.at(-1).to, 'bob');
  const n = env.calls.broadcast.length;
  await api.enrichWithLinkPreview('m1', 'no link here', 'ali_bob');
  await api.enrichWithLinkPreview('m1', 'again https://youtu.be/dQw4w9WgXcQ', 'ali_bob');
  assert.strictEqual(env.calls.broadcast.length, n, 'no link or already enriched => nothing sent');
});

// ───────── screenshare.js ─────────
test('screen share quality: viewer count caps, profile order and clamping', () => {
  const { api } = sandbox(['_viewerCountCap', '_profIdx', '_lowerProf', '_qualityLabel', 'SCREEN_QUALITY_ORDER', 'SCREEN_QUALITY_PROFILES']);
  const cap = [[0, '4k'], [1, '4k'], [2, '2k'], [3, '2k'], [4, '1080p+'], [6, '1080p+'], [7, '1080p'], [50, '1080p']];
  for (const [n, want] of cap) assert.strictEqual(api._viewerCountCap(n), want, 'viewers=' + n);
  assert.strictEqual(api._lowerProf('4k'), '2k');
  assert.strictEqual(api._lowerProf('720p'), '720p', 'cannot go lower than the lowest profile');
  assert.strictEqual(api._profIdx('1080p'), 3);
  assert.strictEqual(api._qualityLabel('auto'), 'Otomatik');
  assert.strictEqual(api._qualityLabel('2k'), '2K');
  // profile table and order list must agree, and quality must strictly decrease along the list
  const order = J(api.SCREEN_QUALITY_ORDER), prof = J(api.SCREEN_QUALITY_PROFILES);
  assert.deepStrictEqual([...order].sort(), Object.keys(prof).sort());
  for (let i = 1; i < order.length; i++) assert.ok(prof[order[i]].bitrate < prof[order[i - 1]].bitrate, `${order[i]} should use less bitrate than ${order[i - 1]}`);
});

function bitrateEnv({ rtt = 0, loss = false, conns = 1 } = {}) {
  const applied = [], toasts = [];
  const mk = () => ({ getStats: async () => new Map([
    ['cp', { type: 'candidate-pair', state: 'succeeded', currentRoundTripTime: rtt / 1000 }],
    ['out', { type: 'outbound-rtp', kind: 'video', packetsSent: 100, packetsLost: loss ? 40 : 0 }],
  ]) });
  const list = Array.from({ length: conns }, mk);
  const g = { pc: list[0] || null, groupCallPeers: Object.fromEntries(list.slice(1).map((p, i) => ['u' + i, { pc: p }])),
    showToast: (...a) => toasts.push(a), console: { log() {}, warn() {} } };
  const { api, ctx, run } = sandbox(['_checkBitrate'], g);
  ctx._applyBitrate = async (c, p) => { applied.push(p); };
  return { api, ctx, run, applied, toasts };
}
test('_checkBitrate: picks high / medium / low from RTT and packet loss', async () => {
  for (const [opts, want] of [[{ rtt: 50 }, 'high'], [{ rtt: 200 }, 'medium'], [{ rtt: 500 }, 'low'], [{ rtt: 50, loss: true }, 'low']]) {
    const e = bitrateEnv(opts);
    await e.api._checkBitrate();
    assert.strictEqual(e.run('_brProfile'), want, JSON.stringify(opts));
    assert.strictEqual(e.applied.length, want === 'high' ? 0 : 1, 'applies only when the profile changes');
  }
});
test('_checkBitrate: applies to every connection, announces a change once, resets without connections', async () => {
  const e = bitrateEnv({ rtt: 500, conns: 3 });
  await e.api._checkBitrate();
  assert.deepStrictEqual(J(e.applied), ['low', 'low', 'low']);
  assert.strictEqual(e.toasts.length, 1);
  await e.api._checkBitrate();
  assert.strictEqual(e.toasts.length, 1, 'no repeat toast when the profile did not change');
  const none = bitrateEnv({ conns: 0 }); none.run('_brStats.prevBytes = 99');
  await none.api._checkBitrate();
  assert.strictEqual(none.run('_brStats.prevBytes'), 0, 'stats reset when there is no connection');
});

// ───────── audio.js ─────────
function micTrack(state = 'live') { const t = { readyState: state, stopped: 0, stop() { t.stopped++; t.readyState = 'ended'; } }; return t; }
function micStream(...tracks) { return { getAudioTracks: () => tracks }; }

async function permResult(state) {
  const overlay = { style: {}, remove() { overlay.removed = true; }, querySelector: () => ({ set onclick(f) { overlay.ok = f; } }) };
  const doc = { createElement: () => overlay, body: { appendChild() { overlay.shown = true; } } };
  const nav = { permissions: state === 'throws' ? { query: async () => { throw new Error('unsupported'); } } : { query: async () => ({ state }) } };
  const { api } = sandbox(['_ensureMicPermForCall'], { navigator: nav, document: doc });
  const p = api._ensureMicPermForCall();
  if (state === 'denied') { await new Promise(r => setImmediate(r)); overlay.ok(); }
  return { result: await p, overlay };
}
test('_ensureMicPermForCall: granted, prompt and missing Permissions API continue; denied shows help and blocks the call', async () => {
  for (const s of ['granted', 'prompt', 'throws']) { const r = await permResult(s); assert.strictEqual(r.result, true, s); assert.ok(!r.overlay.shown, s + ' must not show the denied dialog'); }
  const d = await permResult('denied');
  assert.strictEqual(d.result, false); assert.ok(d.overlay.shown && d.overlay.removed, 'help dialog shown, then removed after OK');
  assert.ok(/Mikrofon İzni Gerekli/.test(d.overlay.innerHTML));
});

test('getMicStream reuses a live microphone stream and replaces a dead one', async () => {
  const live = micStream(micTrack('live')), dead = micStream(micTrack('ended')), fresh = micStream(micTrack('live'));
  const raw = []; 
  const { api, ctx, run } = sandbox(['getMicStream'], {});
  ctx.buildAudioChain = async s => ({ built: s });
  ctx.getRawMicStream = async () => { raw.push(1); return fresh; };
  run('_persistentRawStream = null');
  ctx.__live = live; run('_persistentRawStream = __live');
  const a = await api.getMicStream();
  assert.strictEqual(raw.length, 0, 'no new permission prompt / device open while the stream is live');
  assert.strictEqual(a.built, live);
  ctx.__dead = dead; run('_persistentRawStream = __dead');
  const b = await api.getMicStream();
  assert.strictEqual(raw.length, 1); assert.strictEqual(b.built, fresh);
  assert.strictEqual(dead.getAudioTracks()[0].stopped, 1, 'dead stream tracks are stopped');
  assert.strictEqual(run('_persistentRawStream === __dead'), false);
});

test('_stopMicStream stops every track and clears the stream (microphone really turns off)', () => {
  const t1 = micTrack(), t2 = micTrack();
  const { api, ctx, run } = sandbox(['_stopMicStream'], {});
  ctx.__s = micStream(t1, t2); run('_persistentRawStream = __s');
  api._stopMicStream();
  assert.deepStrictEqual([t1.stopped, t2.stopped], [1, 1]);
  assert.strictEqual(run('_persistentRawStream'), null);
  assert.doesNotThrow(() => api._stopMicStream(), 'second call is a no-op');
});

test('wake lock: acquired for calls, released afterwards, skipped when unsupported', async () => {
  const lock = { released: 0, release: async () => { lock.released++; } };
  const nav = { wakeLock: { request: async kind => { lock.kind = kind; return lock; } } };
  const doc = { visibilityState: 'visible', addEventListener() {} };
  const { api, run } = sandbox(['_acquireWakeLock', '_releaseWakeLock'], { navigator: nav, document: doc });
  await api._acquireWakeLock();
  assert.strictEqual(lock.kind, 'screen'); assert.ok(run('_wakeLock') === lock);
  await api._releaseWakeLock();
  assert.strictEqual(lock.released, 1); assert.strictEqual(run('_wakeLock'), null);
  await api._releaseWakeLock(); assert.strictEqual(lock.released, 1, 'release without a lock does nothing');
  // repeated calls must not pile up visibilitychange listeners; the one listener re-acquires only while a lock is held
  const handlers = []; let requests = 0;
  const doc2 = { visibilityState: 'visible', addEventListener: (t, f) => handlers.push([t, f]) };
  const nav2 = { wakeLock: { request: async () => { requests++; return lock; } } };
  const rep = sandbox(['_acquireWakeLock', '_releaseWakeLock'], { navigator: nav2, document: doc2 });
  await rep.api._acquireWakeLock(); await rep.api._acquireWakeLock(); await rep.api._acquireWakeLock();
  assert.strictEqual(handlers.length, 1, 'one visibilitychange listener, not one per call');
  requests = 0; await handlers[0][1](); assert.strictEqual(requests, 1, 'page visible again => lock re-requested');
  await rep.api._releaseWakeLock(); requests = 0; await handlers[0][1](); assert.strictEqual(requests, 0, 'no re-request after release');
  const none = sandbox(['_acquireWakeLock'], { navigator: {}, document: doc });
  await assert.doesNotReject(none.api._acquireWakeLock());
  assert.strictEqual(none.run('_wakeLock'), null);
});

// ───────── speak.js ─────────
function card() { const c = { cls: new Set(), title: '', classList: { toggle: (k, on) => { on ? c.cls.add(k) : c.cls.delete(k); } } }; return c; }
test('_applySpeakUI lights the card above the speaking threshold and sizes the level bar', () => {
  const cards = { pcard_bora: card() }, fill = { style: {} };
  const { api } = sandbox(['_applySpeakUI'], { $: id => id === 'pvf_bora' ? fill : cards[id] || null, _SPEAK_THRESHOLD: 10 });
  api._applySpeakUI('bora', 30); assert.ok(cards.pcard_bora.cls.has('speaking')); assert.strictEqual(fill.style.width, '90%');
  api._applySpeakUI('bora', 10); assert.ok(!cards.pcard_bora.cls.has('speaking'), 'threshold itself is not speaking');
  api._applySpeakUI('bora', 80); assert.strictEqual(fill.style.width, '100%', 'bar is capped at 100%');
  assert.doesNotThrow(() => api._applySpeakUI('nobody', 50));
});

function volEnv({ deafened = false, peer } = {}) {
  const badge = { textContent: '' }, c = card();
  const g = { peerVolumes: {}, groupCallPeers: peer ? { bora: peer } : {}, isDeafened: deafened,
    $: id => id === 'pcard_bora' ? c : null, document: { querySelector: () => badge } };
  const { ctx, run } = sandbox([], g);
  return { set: ctx.setPeerVol, badge, c, run };
}
test('setPeerVol: gain node volume, deafen, 150% boost and badge text', () => {
  const gain = { gain: { value: 1 } };
  let e = volEnv({ peer: { _gainNode: gain } });
  e.set('bora', 150); assert.strictEqual(gain.gain.value, 1.5); assert.strictEqual(e.badge.textContent, '150%');
  e.set('bora', 0); assert.strictEqual(gain.gain.value, 0); assert.strictEqual(e.badge.textContent, '🔇');
  e.set('bora', 100); assert.strictEqual(e.badge.textContent, '', 'no badge at normal volume');
  assert.ok(/Ses: 100%/.test(e.c.title));
  assert.strictEqual(JSON.stringify(e.run('peerVolumes')), '{"bora":100}');
  const gain2 = { gain: { value: 1 } }; e = volEnv({ peer: { _gainNode: gain2 }, deafened: true });
  e.set('bora', 80); assert.strictEqual(gain2.gain.value, 0, 'deafened keeps everyone silent');
});
test('setPeerVol: without a gain node falls back to the audio element (capped at 100%, muted at 0)', () => {
  const audio = { muted: false, volume: 1 };
  const e = volEnv({ peer: { _audio: audio } });
  e.set('bora', 150); assert.strictEqual(audio.volume, 1); assert.strictEqual(audio.muted, false);
  e.set('bora', 40); assert.strictEqual(audio.volume, 0.4);
  e.set('bora', 0); assert.strictEqual(audio.muted, true); assert.strictEqual(audio.volume, 0);
});

function loopEnv({ muted = false, level = 50 } = {}) {
  const timers = [], cards = {}, fills = {};
  const an = () => ({ getByteFrequencyData: b => b.fill(level) });
  const g = { isMuted: muted, ME: { user_id: 'ali' },
    setInterval: f => { timers.push(f); return timers.length; }, clearInterval: id => { timers[id - 1] = null; },
    $: id => id.startsWith('pcard_') ? (cards[id] = cards[id] || card()) : (fills[id] = fills[id] || { style: {} }) };
  const { ctx, run } = sandbox(['_startSpeakLoop', '_stopSpeakLoop', '_applySpeakUI'], g);
  // _speakAnalysers/_selfAnalyser are the module's own top level bindings, so assign them inside the sandbox
  // Note: _startSpeakLoop() calls _stopSpeakLoop() first, which clears the analysers, so they are armed after starting.
  const arm = () => { ctx.__peerAn = an(); ctx.__selfAn = an(); run('_speakAnalysers.bora = __peerAn; _selfAnalyser = __selfAn'); };
  return { ctx, run, timers, cards, fills, arm };
}
test('speak loop: measures the speech band for self and peers; a muted self never lights up', () => {
  let e = loopEnv({ level: 50 });
  e.ctx._startSpeakLoop(); e.arm(); e.timers[0]();
  assert.ok(e.cards.pcard_ali.cls.has('speaking') && e.cards.pcard_bora.cls.has('speaking'));
  assert.strictEqual(e.fills.pvf_bora.style.width, '100%');
  e = loopEnv({ level: 3 }); e.ctx._startSpeakLoop(); e.arm(); e.timers[0]();
  assert.ok(!e.cards.pcard_bora.cls.has('speaking'), 'background noise level is not speech');
  assert.strictEqual(e.fills.pvf_bora.style.width, '9%');
  e = loopEnv({ level: 50, muted: true }); e.ctx._startSpeakLoop(); e.arm(); e.timers[0]();
  assert.ok(!e.cards.pcard_ali.cls.has('speaking'), 'muted self is never shown as speaking'); assert.ok(e.cards.pcard_bora.cls.has('speaking'));
  e.ctx._startSpeakLoop(); assert.strictEqual(e.timers[0], null, 'restarting replaces the previous interval');
  e.arm(); e.ctx._stopSpeakLoop();
  assert.strictEqual(e.run('_speakInterval'), null);
  assert.deepStrictEqual([e.run('Object.keys(_speakAnalysers).length'), e.run('_selfAnalyser')], [0, null], 'stopping clears the analysers');
});

test('audio keep alive: re-enables the live mic track when not muted and resumes suspended audio contexts', () => {
  const timers = []; const track = { readyState: 'live', enabled: false }, ended = { readyState: 'ended', enabled: false };
  const resumed = []; const ctxStub = n => ({ state: 'suspended', resume: () => { resumed.push(n); return Promise.resolve(); } });
  const g = { isMuted: false, setInterval: f => { timers.push(f); return timers.length; }, clearInterval: id => { timers[id - 1] = null; }, window: {},
    groupCallPeers: { bora: { _gac: ctxStub('peer') } } };
  const { ctx, run } = sandbox(['_startAudioKeepAlive', '_stopAudioKeepAlive'], g);
  ctx.__raw = { getAudioTracks: () => [track, ended] }; run('_persistentRawStream = __raw; _speakAudioCtx = null');
  ctx.__sp = ctxStub('speak'); run('_speakAudioCtx = __sp');
  ctx._startAudioKeepAlive(); timers[0]();
  assert.strictEqual(track.enabled, true); assert.strictEqual(ended.enabled, false);
  assert.deepStrictEqual(resumed.sort(), ['peer', 'speak']);
  track.enabled = false; ctx.isMuted = false; run('isMuted = true'); timers[0]();
  assert.strictEqual(track.enabled, false, 'a muted microphone must stay disabled');
  ctx._stopAudioKeepAlive(); assert.strictEqual(timers[0], null);
});

// ───────── callvideo.js ─────────
function gridEnv({ children = 2, hasVideo = true, hasScreen = false } = {}) {
  const ui = { cls: new Set(hasScreen ? ['has-screen'] : []), classList: { toggle: (k, on) => { on ? ui.cls.add(k) : ui.cls.delete(k); }, contains: k => ui.cls.has(k) } };
  const grid = { dataset: {}, children: { length: children }, querySelector: () => hasVideo ? {} : null };
  const { api } = sandbox(['_syncVideoMode', '_isScreenFrom'], { $: id => id === 'callUI' ? ui : id === 'participantsGrid' ? grid : null });
  return { api, ui, grid };
}
test('_syncVideoMode: video mode only with a camera on and no screen stage; tile count is capped at 9', () => {
  let e = gridEnv({ children: 3 }); e.api._syncVideoMode();
  assert.ok(e.ui.cls.has('video-mode')); assert.strictEqual(e.grid.dataset.n, '3');
  e = gridEnv({ hasVideo: false }); e.api._syncVideoMode(); assert.ok(!e.ui.cls.has('video-mode'), 'avatars only => no video mode');
  e = gridEnv({ hasScreen: true }); e.api._syncVideoMode(); assert.ok(!e.ui.cls.has('video-mode'), 'screen stage replaces the video grid');
  e = gridEnv({ children: 14 }); e.api._syncVideoMode(); assert.strictEqual(e.grid.dataset.n, '9');
  assert.doesNotThrow(() => sandbox(['_syncVideoMode'], { $: () => null }).api._syncVideoMode(), 'missing DOM is tolerated');
});
test('_isScreenFrom: only another participant who owns the screen share counts', () => {
  const { api } = sandbox(['_isScreenFrom'], { ME: { user_id: 'ali' }, screenOwner: 'bora' });
  assert.strictEqual(api._isScreenFrom('bora'), true);
  assert.strictEqual(api._isScreenFrom('cem'), false);
  const mine = sandbox(['_isScreenFrom'], { ME: { user_id: 'ali' }, screenOwner: 'ali' });
  assert.strictEqual(mine.api._isScreenFrom('ali'), false, 'your own share is not shown as a remote stage');
  assert.strictEqual(sandbox(['_isScreenFrom'], { ME: { user_id: 'ali' }, screenOwner: null }).api._isScreenFrom('bora'), false);
});

// ───────── calls.js ─────────
test('_isCallActive: any call signal counts, DOM errors do not throw', () => {
  const ui = hidden => ({ classList: { contains: () => hidden } });
  const mk = (g = {}) => sandbox(['_isCallActive'], { callIv: null, pc: null, $: () => ui(true), groupCallPeers: {}, ...g });
  assert.strictEqual(mk().api._isCallActive(), false, 'idle');
  assert.strictEqual(mk({ pc: {} }).api._isCallActive(), true, '1:1 connection');
  assert.strictEqual(mk({ callIv: 7 }).api._isCallActive(), true, 'timer running');
  assert.strictEqual(mk({ $: () => ui(false) }).api._isCallActive(), true, 'call screen visible');
  assert.strictEqual(mk({ groupCallPeers: { bora: {} } }).api._isCallActive(), true, 'group peer present');
  const s = mk(); s.ctx.window._callStarting = true; assert.strictEqual(s.api._isCallActive(), true, 'call starting');
  assert.strictEqual(mk({ $: () => { throw new Error('no dom'); } }).api._isCallActive(), false);
});
test('_meshComplete: only the smaller id offers; skips live, stale and non-member peers', () => {
  const offers = [];
  const live = { pc: { signalingState: 'stable', connectionState: 'connected' } };
  const dead = { pc: { signalingState: 'stable', connectionState: 'failed' } };
  const now = Date.now();
  const mk = (me, gp) => {
    const s = sandbox(['_isCallActive', '_meshComplete'], {
      ME: { user_id: me }, ls: {}, callIv: 1, pc: null, $: () => ({ classList: { contains: () => true } }), groupCallPeers: gp,
      activeChatType: 'group', activeChatId: 'g1', chatId: 'g1',
      getDB: () => ({ groups: { g1: { members: ['bora', 'cem', 'deniz', 'eli', 'ali', 'zed'] } } }),
    });
    s.ctx.__offer = u => { offers.push(u); return Promise.resolve(); };
    s.run('broadcastGroupCallOffer = __offer'); // a function declaration in calls.js, so replace the binding
    s.run(`Object.assign(_grpActiveSenders, { g1: { bora: ${now}, cem: ${now}, deniz: ${now - 30000}, eli: ${now}, ali: ${now}, zed: ${now}, ghost: ${now} } })`);
    return s;
  };
  mk('ali', { cem: live, eli: dead }).api._meshComplete('g1');
  // ali < bora, cem(live, skipped), deniz(stale), eli(dead => re-offer), zed, ghost(not member); self skipped
  assert.deepStrictEqual(offers.slice().sort(), ['bora', 'eli', 'zed']);
  offers.length = 0; mk('cem', {}).api._meshComplete('g1');
  assert.deepStrictEqual(offers, ['eli', 'zed'], 'cem only offers to larger ids (bora/ali are smaller => they offer)');
  offers.length = 0; mk('ali', { bora: { pc: { signalingState: 'closed', connectionState: 'connected' } } }).api._meshComplete('g1');
  assert.ok(offers.includes('bora'), 'a peer whose signaling is closed is offered again');
  offers.length = 0; mk('ali', {}).api._meshComplete('other'); assert.deepStrictEqual(offers, [], 'other group ignored');
});

// ───────── storage: getDB / saveDB ─────────
function dbEnv({ key = true, store = {}, quota = false } = {}) {
  const ls = { ...store }, enc = [];
  const localStorage = { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { if (quota && k === 'oc_db') { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } ls[k] = String(v); } };
  const s = sandbox(['getDB', 'saveDB'], {
    localStorage, DB_KEY: 'oc_db', DB_BACKUP_KEY: 'oc_db_backup', MSG_KEY: 'oc_msgs', _decryptedMsgCache: {}, _decryptedFileCache: new Map(),
    _lsEncKey: key ? {} : null, _lsSetEncrypted: (k, v) => { enc.push([k, v]); return Promise.resolve(); }, showToast: () => {},
  });
  return { ...s, ls, enc };
}
test('getDB: fills the schema, migrates username to user_id and serves messages from the memory cache', () => {
  const e = dbEnv({ store: { oc_db: JSON.stringify({ users: { ali: { username: 'ali' } } }) } });
  e.run("_decryptedMsgCache = { bob: [{ id: 'm1' }] }");
  const db = e.api.getDB();
  assert.strictEqual(db.users.ali.user_id, 'ali'); assert.strictEqual(db.users.ali.username, undefined);
  assert.deepStrictEqual(J(db.groups), {}); assert.deepStrictEqual(J(db.messages), { bob: [{ id: 'm1' }] });
  assert.strictEqual(JSON.parse(e.ls.oc_db).users.ali.user_id, 'ali', 'migration is persisted');
  assert.ok(!('messages' in JSON.parse(e.ls.oc_db)), 'messages never stored in the plaintext key');
});
test('getDB: empty storage gives an empty db; corrupt data is recovered from the backup', () => {
  assert.deepStrictEqual(J(dbEnv().api.getDB()), { users: {}, groups: {}, messages: {} });
  const bk = JSON.stringify({ users: { bob: { username: 'bob' } }, groups: { g: {} } });
  const e = dbEnv({ store: { oc_db: '{broken', oc_db_backup: bk } });
  const db = e.api.getDB();
  assert.strictEqual(db.users.bob.user_id, 'bob'); assert.strictEqual(e.ls.oc_db, bk, 'main key restored from backup');
  assert.deepStrictEqual(J(dbEnv({ store: { oc_db: '{broken', oc_db_backup: JSON.stringify({ users: {} }) } }).api.getDB()), { users: {}, groups: {}, messages: {} }, 'empty backup is not trusted');
  assert.deepStrictEqual(J(dbEnv({ store: { oc_db: '{broken' } }).api.getDB()), { users: {}, groups: {}, messages: {} });
});
test('saveDB: users/groups plaintext + backup, messages only encrypted, big files moved to the file cache', () => {
  const e = dbEnv();
  const big = 'data:image/png;base64,' + 'A'.repeat(90000);
  e.api.saveDB({ users: { ali: { user_id: 'ali' } }, groups: {}, messages: { bob: [{ id: 'm1', text: 'secret' }, { id: 'm2', fileData: big }] } });
  assert.deepStrictEqual(Object.keys(JSON.parse(e.ls.oc_db)).sort(), ['groups', 'users']);
  assert.strictEqual(e.ls.oc_db_backup, e.ls.oc_db);
  assert.ok(!JSON.stringify(e.ls).includes('secret'), 'no message text in plaintext storage');
  const msgs = e.enc.find(x => x[0] === 'oc_msgs'); assert.ok(msgs, 'messages written encrypted');
  const saved = JSON.parse(msgs[1]).bob;
  assert.strictEqual(saved[1].fileData, '__cache__fc_m2', 'large file replaced by a cache reference');
  assert.ok(e.enc.some(x => x[0] === 'fc_m2' && x[1] === big), 'file body stored encrypted');
  assert.strictEqual(e.run("_decryptedFileCache.get('fc_m2')"), big);
  assert.strictEqual(e.run('_decryptedMsgCache.bob.length'), 2, 'memory cache is updated synchronously');
});
test('saveDB: without a key messages stay in memory only; chats are trimmed to the last 300', () => {
  const e = dbEnv({ key: false });
  e.api.saveDB({ users: {}, groups: {}, messages: { bob: [{ id: 'm1', text: 'x' }] } });
  assert.deepStrictEqual(e.enc, [], 'nothing written without the encryption key'); assert.ok(!('oc_msgs' in e.ls));
  assert.strictEqual(e.run('_decryptedMsgCache.bob.length'), 1);
  const f = dbEnv();
  f.api.saveDB({ users: {}, groups: {}, messages: { bob: Array.from({ length: 350 }, (_, i) => ({ id: 'm' + i, text: 't' })) } });
  const arr = JSON.parse(f.enc.find(x => x[0] === 'oc_msgs')[1]).bob;
  assert.strictEqual(arr.length, 300); assert.strictEqual(arr[0].id, 'm50');
});
test('saveDB: a full storage clears old messages instead of throwing', () => {
  const e = dbEnv({ quota: true });
  assert.doesNotThrow(() => e.api.saveDB({ users: {}, groups: {}, messages: { bob: [{ id: 'm1' }] } }));
  assert.deepStrictEqual(J(e.run('_decryptedMsgCache')), {}); assert.ok(e.enc.some(x => x[0] === 'oc_msgs' && x[1] === '{}'));
});

// ───────── sig2 downgrade notice ─────────
test('_checkSig2Downgrade: only a sender known to sign with sig2 is flagged when a message lacks it', () => {
  const store = {};
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const { api } = sandbox(['_checkSig2Downgrade'], { localStorage, SIG2_SEEN_KEY: 'oc_sig2_seen_v1' });
  const v1 = { sig: 'a', _sigV: 1, _sigVerified: true }, v2 = { sig: 'a', sig2: 'b', _sigV: 2, _sigVerified: true };
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', v1), false, 'never saw sig2 from bora: old client, no flag');
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', { sig2: 'b', _sigV: 2, _sigVerified: false }), false, 'a failing sig2 does not teach us anything');
  assert.ok(!('oc_sig2_seen_v1' in store));
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', v2), false, 'valid sig2 is remembered');
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', v1), true, 'later message without sig2 is flagged');
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', { text: 'unsigned' }), true, 'completely unsigned too');
  assert.strictEqual(api._checkSig2Downgrade('ali', 'cem', v1), false, 'other senders unaffected');
  assert.strictEqual(api._checkSig2Downgrade('zed', 'bora', v1), false, 'per account on this device');
  assert.strictEqual(api._checkSig2Downgrade('ali', 'bora', v2), false, 'a sig2 message is never a downgrade');
  assert.strictEqual(sandbox(['_checkSig2Downgrade'], { localStorage: { getItem() { throw new Error('x'); } }, SIG2_SEEN_KEY: 'k' }).api._checkSig2Downgrade('ali', 'bora', v1), false, 'storage errors are tolerated');
});

// ───────── net.js / dc.js: broadcast routing, outbox, backoff ─────────
function netEnv({ mqConnected = true, canPublish = true, peer = null } = {}) {
  const log = { mqtt: [], pub: [], sent: [], saved: 0, restarted: [], enc: [] };
  const g = {
    ME: { user_id: 'ali' }, ROOM: 'room', _obfTopic: 'obf', mq: { connected: mqConnected, publish: (t, m, o) => log.pub.push([t, JSON.parse(m), o]) },
    uid: () => 'id1', _rateLimiter: { canPublish: () => canPublish },
    _signMessageContent: async () => null, _signMessageContentV2: async () => null,
    aesEncrypt: async (p, to) => { log.enc.push([p.type, to]); return { c: p.type }; },
    _mqttSend: async (p, qos) => { log.mqtt.push([p.type, qos]); },
    _verifiedPeers: new Set(), _saveOutbox: () => { log.saved++; }, _dcRestartIfStale: u => { log.restarted.push(u); },
  };
  const s = sandbox(['broadcast', '_dcPeerIsStale'], g);
  if (peer) { s.ctx.__peer = peer; s.run("_dcPeers.bora = __peer"); }
  const openPeer = () => ({ state: 'open', dc: { readyState: 'open', send: m => log.sent.push(JSON.parse(m)) } });
  return { ...s, log, openPeer };
}
test('broadcast: signalling goes to MQTT, ignores the rate limit; chat traffic never uses MQTT with a target', async () => {
  const e = netEnv({ canPublish: false });
  await e.api.broadcast({ type: 'presence' }); await e.api.broadcast({ type: 'dc_offer', to: 'bora' });
  assert.deepStrictEqual(e.log.mqtt, [['presence', 0], ['dc_offer', 0]]);
  await e.api.broadcast({ type: 'private_msg', to: 'bora', msg: {} });
  assert.strictEqual(e.run('_outbox.length'), 0, 'rate limited user message is dropped, not queued');
  assert.deepStrictEqual(e.log.mqtt.length, 2); assert.deepStrictEqual(e.log.pub, []);
});
test('broadcast: open DataChannel sends encrypted p2p with the sender id and bypasses outbox/MQTT', async () => {
  const e = netEnv(); e.ctx.__p = e.openPeer(); e.run('_dcPeers.bora = __p');
  await e.api.broadcast({ type: 'private_msg', to: 'bora', msg: { id: 'm1' } });
  assert.deepStrictEqual(e.log.sent, [{ c: 'private_msg', f: 'ali' }]);
  assert.deepStrictEqual(e.log.enc, [['private_msg', 'bora']]);
  assert.strictEqual(e.run('_outbox.length'), 0); assert.deepStrictEqual(e.log.mqtt, []); assert.deepStrictEqual(e.log.pub, []);
});
test('broadcast: reliable messages without an open channel wait in the outbox (nothing leaks to MQTT)', async () => {
  const e = netEnv();
  await e.api.broadcast({ type: 'private_msg', to: 'bora', msg: {} });                     // no peer at all
  e.ctx.__c = { state: 'connecting', startedAt: Date.now(), dc: { readyState: 'connecting' } }; e.run('_dcPeers.bora = __c');
  await e.api.broadcast({ type: 'group_msg', to: 'bora', msg: {} });                       // still connecting
  assert.strictEqual(e.run('_outbox.length'), 2); assert.strictEqual(e.log.saved, 2);
  assert.deepStrictEqual(e.log.mqtt, []); assert.deepStrictEqual(e.log.pub, []); assert.deepStrictEqual(e.log.restarted, []);
  e.ctx.__s = { state: 'connecting', startedAt: Date.now() - 60000, dc: { readyState: 'connecting' } }; e.run('_dcPeers.bora = __s');
  await e.api.broadcast({ type: 'private_msg', to: 'bora', msg: {} });
  assert.deepStrictEqual(e.log.restarted, ['bora'], 'a stuck connection is restarted');
});
test('broadcast: rtc signals fall back to MQTT with qos>=1; unreliable targeted traffic without a channel is dropped', async () => {
  const e = netEnv();
  await e.api.broadcast({ type: 'rtc_offer', to: 'bora' });
  assert.deepStrictEqual(e.log.mqtt, [['rtc_offer', 1]]);
  await e.api.broadcast({ type: 'typing', to: 'bora' });
  assert.deepStrictEqual(e.log.mqtt.length, 1); assert.strictEqual(e.run('_outbox.length'), 0); assert.deepStrictEqual(e.log.pub, []);
});
test('broadcast: untargeted packets use the obfuscated topic and only while connected; reliable types get qos 1', async () => {
  const e = netEnv();
  await e.api.broadcast({ type: 'friend_req_x' });
  assert.deepStrictEqual(J(e.log.pub.map(x => [x[0], x[2]])), [['obf', { qos: 0 }]]);
  const off = netEnv({ mqConnected: false }); await off.api.broadcast({ type: 'friend_req_x' }); assert.deepStrictEqual(off.log.pub, []);
  const r = netEnv(); await r.api.broadcast({ type: 'private_msg', to: 'global', msg: {} });
  assert.deepStrictEqual(J(r.log.pub.map(x => x[2])), [{ qos: 1 }]);
});
test('_netBackoffMs: doubles from 4s, capped at 60s, with at most 0.8s jitter', () => {
  const at = n => { const s = sandbox(['_netBackoffMs'], {}); s.run(`_netFailStreak = ${n}`); return s.api._netBackoffMs(); };
  for (const [n, base] of [[0, 4000], [1, 4000], [2, 8000], [3, 16000], [4, 32000], [5, 60000], [9, 60000]]) {
    const v = at(n); assert.ok(v >= base && v <= base + 800, `streak ${n}: ${v}`);
  }
});
test('_flushOutbox: sends over open channels, keeps the rest, drops entries older than 24h', async () => {
  const sent = [];
  const e = sandbox(['_flushOutbox'], { ME: { user_id: 'ali' }, aesEncrypt: async p => ({ c: p.type }), _saveOutbox() {} });
  e.ctx.__o = { state: 'open', dc: { readyState: 'open', send: m => sent.push(JSON.parse(m)) } }; e.run('_dcPeers.bora = __o');
  const now = Date.now();
  e.ctx.__q = [{ p: { type: 'private_msg', to: 'bora' }, t: now }, { p: { type: 'private_msg', to: 'cem' }, t: now },
    { p: { type: 'private_msg', to: 'bora' }, t: now - 25 * 3600 * 1000 }, { p: { type: 'x', to: 'global' }, t: now }];
  e.run('_outbox.push(...__q)');
  await e.api._flushOutbox();
  assert.deepStrictEqual(sent, [{ c: 'private_msg', f: 'ali' }]);
  assert.deepStrictEqual(J(e.run('_outbox')).map(x => x.p.to), ['cem', 'global'], 'offline peer and untargeted stay queued; the stale one is gone');
});

// ───────── paste.js ─────────
test('_pickPastedImage: only small raster images, and never when the clipboard also has text', () => {
  const { api } = sandbox(['_pickPastedImage'], {});
  const file = (type, size) => ({ type, size, name: 'x' });
  const cd = (items, text = '') => ({ getData: t => (t === 'text/plain' ? text : ''), items: items.map(f => ({ kind: 'file', type: f.type, getAsFile: () => f })) });
  const png = file('image/png', 1000);
  assert.strictEqual(api._pickPastedImage(cd([png])), png);
  assert.strictEqual(api._pickPastedImage(cd([file('image/svg+xml', 100)])), null, 'svg is refused');
  assert.strictEqual(api._pickPastedImage(cd([file('application/pdf', 100)])), null);
  assert.strictEqual(api._pickPastedImage(cd([file('text/html', 100)])), null);
  assert.strictEqual(api._pickPastedImage(cd([file('image/png', 11 * 1024 * 1024)])), null, 'over 10MB');
  assert.strictEqual(api._pickPastedImage(cd([file('image/png', 0)])), null, 'empty');
  assert.strictEqual(api._pickPastedImage(cd([png], 'a1\tb2')), null, 'spreadsheet copy (text + image) stays a text paste');
  assert.strictEqual(api._pickPastedImage(cd([file('image/svg+xml', 1), file('image/webp', 5)])).type, 'image/webp', 'first allowed image wins');
  assert.strictEqual(api._pickPastedImage(null), null);
  assert.strictEqual(api._pickPastedImage({ getData() { throw new Error('x'); } }), null, 'clipboard errors are tolerated');
});

// ───────── mic.js: shortcuts, push-to-talk ─────────
const MIC_NAMES = ['_micOnKeyDown', '_micOnKeyUp', '_micOnFocusLost', '_micTick', '_micComboValid', '_micComboLabel', '_micComboMatches', '_micComboFromEvent', '_micParseCombo', '_micLoadPrefs', '_micSavePrefs', '_micPrefs', '_micIgnoreTarget', '_micSetMuted', '_micReleasePtt', '_micOnExtMessage'];
function micEnv({ prefs, active = true, muted = false } = {}) {
  const store = prefs ? { oc_mic_prefs_v1: JSON.stringify(prefs) } : {};
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const s = sandbox(MIC_NAMES, { localStorage, isMuted: muted, _isCallActive: () => s.state.active, toggleMute: () => {}, document: { hidden: false }, navigator: {}, window: {}, location: { origin: 'https://openchatt.vercel.app' }, showToast() {}, setTimeout, clearTimeout });
  s.state = { active };
  s.ctx.__tm = () => { s.run('isMuted = !isMuted'); };
  s.run('toggleMute = __tm');
  s.ctx.__ia = () => s.state.active; s.run('_isCallActive = __ia');
  s.muted = () => s.run('isMuted');
  const ev = (code, o = {}) => ({ code, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, repeat: false, target: { tagName: 'BODY' }, preventDefault() { this.prevented = true; }, ...o });
  return { ...s, ev };
}
test('mic prefs: noise suppression defaults on, only a real boolean turns it off', () => {
  assert.strictEqual(micEnv().api._micLoadPrefs().noise, true);
  assert.strictEqual(micEnv({ prefs: { noise: false } }).api._micLoadPrefs().noise, false);
  for (const bad of ['false', 0, null, 'no', {}]) assert.strictEqual(micEnv({ prefs: { noise: bad } }).api._micLoadPrefs().noise, true, 'junk value ' + JSON.stringify(bad) + ' falls back to on');
});
test('mic combos: parse, validate, label and match exactly', () => {
  const { api, ev } = micEnv();
  assert.ok(api._micComboValid('Alt+KeyM') && api._micComboValid('KeyV') && api._micComboValid('F4') && api._micComboValid('Space') && api._micComboValid('Alt+Shift+Digit1'));
  for (const bad of ['', 'Ctrl+KeyW', 'Meta+KeyQ', 'Tab', 'Enter', 'Escape', 'Backspace', 'ShiftLeft', 'Alt', 'Alt+', 'Foo+KeyM', 'Key M', null, 'A'.repeat(50)]) assert.ok(!api._micComboValid(bad), String(bad));
  assert.strictEqual(api._micComboLabel('Alt+KeyM'), 'Alt+M'); assert.strictEqual(api._micComboLabel('Space'), 'Boşluk'); assert.strictEqual(api._micComboLabel(''), 'Atanmamış');
  assert.strictEqual(api._micComboFromEvent(ev('KeyM', { altKey: true })), 'Alt+KeyM');
  assert.strictEqual(api._micComboFromEvent(ev('ShiftLeft', { shiftKey: true })), null, 'modifier alone is not a key');
  assert.ok(api._micComboMatches('Alt+KeyM', ev('KeyM', { altKey: true })));
  assert.ok(!api._micComboMatches('Alt+KeyM', ev('KeyM')) && !api._micComboMatches('KeyV', ev('KeyV', { shiftKey: true })) && !api._micComboMatches('KeyV', ev('KeyV', { ctrlKey: true })), 'modifiers must match exactly');
});
test('mic prefs: invalid or hostile stored values fall back to safe defaults; duplicate keys are resolved', () => {
  const D = { mode: 'toggle', toggleKey: 'Alt+KeyM', pttKey: 'KeyV', pttDelay: 200, beep: true, noise: true, micId: '', spkId: '' };
  assert.deepStrictEqual(J(micEnv().api._micLoadPrefs()), D);
  assert.deepStrictEqual(J(micEnv({ prefs: { mode: 'x', toggleKey: 'Ctrl+KeyW', pttKey: '<script>', pttDelay: 99999, beep: 'yes' } }).api._micLoadPrefs()), D);
  const e = micEnv(); e.ctx.localStorage.setItem('oc_mic_prefs_v1', '{bad'); assert.deepStrictEqual(J(e.api._micLoadPrefs()), D);
  assert.deepStrictEqual(J(micEnv({ prefs: { mode: 'ptt', toggleKey: '', pttKey: 'KeyB', pttDelay: 0, beep: false } }).api._micLoadPrefs()), { mode: 'ptt', toggleKey: '', pttKey: 'KeyB', pttDelay: 0, beep: false, noise: true, micId: '', spkId: '' }, 'valid values and an empty toggle key are kept');
  assert.notStrictEqual(micEnv({ prefs: { toggleKey: 'KeyV', pttKey: 'KeyV' } }).api._micLoadPrefs().toggleKey, 'KeyV', 'same key for both is not allowed');
});
test('extension bridge: only same-window, same-origin, whitelisted commands act, and only during a call', () => {
  const e = micEnv({ muted: false }); const win = e.ctx.window; const O = 'https://openchatt.vercel.app';
  const msg = (cmd, o = {}) => ({ source: win, origin: O, data: { source: 'openchat-ext', cmd }, ...o });
  e.api._micOnExtMessage(msg('toggle-mic')); assert.strictEqual(e.muted(), true, 'toggle mutes');
  e.api._micOnExtMessage(msg('toggle-mic')); assert.strictEqual(e.muted(), false, 'toggle unmutes');
  e.api._micOnExtMessage(msg('mic-off')); assert.strictEqual(e.muted(), true);
  e.api._micOnExtMessage(msg('mic-off')); assert.strictEqual(e.muted(), true, 'mic-off is idempotent');
  e.api._micOnExtMessage(msg('mic-on')); assert.strictEqual(e.muted(), false);
  // spoofed / malformed messages do nothing
  e.api._micOnExtMessage(msg('mic-off', { origin: 'https://evil.example' })); assert.strictEqual(e.muted(), false, 'foreign origin');
  e.api._micOnExtMessage(msg('mic-off', { source: {} })); assert.strictEqual(e.muted(), false, 'foreign window (iframe)');
  e.api._micOnExtMessage(msg('mic-off', { data: { source: 'other', cmd: 'mic-off' } })); assert.strictEqual(e.muted(), false, 'wrong source tag');
  e.api._micOnExtMessage(msg('mic-off')); e.api._micOnExtMessage(msg('hangup')); assert.strictEqual(e.muted(), true, 'unknown command does not unmute'); e.api._micOnExtMessage(msg('mic-on'));
  e.api._micOnExtMessage(msg('__proto__')); e.api._micOnExtMessage({ source: win, origin: O, data: 'mic-off' }); e.api._micOnExtMessage(null); e.api._micOnExtMessage({ source: win, origin: O, data: null });
  assert.strictEqual(e.muted(), false);
  e.state.active = false; e.api._micOnExtMessage(msg('mic-off')); assert.strictEqual(e.muted(), false, 'no call => untouched');
});
test('mic toggle key: flips the mic only during a call, ignores auto-repeat and plain keys while typing', () => {
  const e = micEnv();
  e.api._micOnKeyDown(e.ev('KeyM', { altKey: true })); assert.strictEqual(e.muted(), true);
  e.api._micOnKeyDown(e.ev('KeyM', { altKey: true, repeat: true })); assert.strictEqual(e.muted(), true, 'repeat ignored');
  e.api._micOnKeyDown(e.ev('KeyM', { altKey: true })); assert.strictEqual(e.muted(), false);
  const ev = e.ev('KeyM', { altKey: true }); e.api._micOnKeyDown(ev); assert.ok(ev.prevented);
  e.state.active = false; e.api._micOnKeyDown(e.ev('KeyM', { altKey: true })); assert.strictEqual(e.muted(), true, 'no call => untouched');
  const t = micEnv({ prefs: { toggleKey: 'KeyK' } }); t.api._micOnKeyDown(t.ev('KeyK', { target: { tagName: 'INPUT' } })); assert.strictEqual(t.muted(), false, 'plain key in a text field types, it is not a shortcut');
  t.api._micOnKeyDown(t.ev('KeyK')); assert.strictEqual(t.muted(), true);
  const a = micEnv(); a.api._micOnKeyDown(a.ev('KeyM', { altKey: true, target: { tagName: 'INPUT' } })); assert.strictEqual(a.muted(), true, 'Alt combos work while typing');
});
test('mic push-to-talk: open while held, closes on release (with delay), and always on focus loss', async () => {
  const e = micEnv({ prefs: { mode: 'ptt', pttKey: 'KeyV', pttDelay: 0, toggleKey: 'Alt+KeyM' }, muted: true });
  e.api._micOnKeyDown(e.ev('KeyV')); assert.strictEqual(e.muted(), false, 'held => talking');
  e.api._micOnKeyDown(e.ev('KeyV', { repeat: true })); assert.strictEqual(e.muted(), false);
  e.api._micOnKeyUp(e.ev('KeyV')); assert.strictEqual(e.muted(), true, 'released => muted');
  e.api._micOnKeyDown(e.ev('KeyV')); e.api._micOnFocusLost(); assert.strictEqual(e.muted(), true, 'window lost focus while held => muted at once');
  e.api._micOnKeyUp(e.ev('KeyV')); assert.strictEqual(e.muted(), true);
  const typing = micEnv({ prefs: { mode: 'ptt', pttDelay: 0 }, muted: true }); typing.api._micOnKeyDown(typing.ev('KeyV', { target: { tagName: 'TEXTAREA' } })); assert.strictEqual(typing.muted(), true, 'V typed in a field does not open the mic');
  const d = micEnv({ prefs: { mode: 'ptt', pttDelay: 200 }, muted: true });
  d.api._micOnKeyDown(d.ev('KeyV')); d.api._micOnKeyUp(d.ev('KeyV')); assert.strictEqual(d.muted(), false, 'still open during the release delay');
  d.api._micOnKeyDown(d.ev('KeyV')); await new Promise(r => setTimeout(r, 260)); assert.strictEqual(d.muted(), false, 'pressing again cancels the pending close');
  d.api._micOnKeyUp(d.ev('KeyV')); await new Promise(r => setTimeout(r, 260)); assert.strictEqual(d.muted(), true, 'closed after the delay');
  const off = micEnv({ prefs: { mode: 'toggle' }, muted: true }); off.api._micOnKeyDown(off.ev('KeyV')); assert.strictEqual(off.muted(), true, 'V does nothing in toggle mode');
});
test('mic tick: push-to-talk calls start muted (first seconds only); toggle mode is untouched', () => {
  const p = micEnv({ prefs: { mode: 'ptt' }, muted: false }); p.api._micTick(); assert.strictEqual(p.muted(), true);
  p.run('isMuted = false'); p.api._micTick(); assert.strictEqual(p.muted(), true, 'still inside the arming window');
  p.run('_micCallSeenAt = Date.now() - 5000'); p.run('isMuted = false'); p.api._micTick(); assert.strictEqual(p.muted(), false, 'later the user may unmute manually');
  const t = micEnv({ prefs: { mode: 'toggle' }, muted: false }); t.api._micTick(); assert.strictEqual(t.muted(), false);
  p.state.active = false; p.api._micTick(); assert.strictEqual(p.run('_micWasActive'), false);
});

// ───────── mic.js: device selection ─────────
test('mic prefs: device ids are kept only when they look like ids; _micSelectedId reads the saved mic', () => {
  const good = micEnv({ prefs: { micId: 'a1B2-c3_d4=+/.:', spkId: 'x'.repeat(200) } }).api._micLoadPrefs();
  assert.strictEqual(good.micId, 'a1B2-c3_d4=+/.:'); assert.strictEqual(good.spkId.length, 200);
  const bad = micEnv({ prefs: { micId: '<img onerror=1>', spkId: 'x'.repeat(201) } }).api._micLoadPrefs();
  assert.strictEqual(bad.micId, ''); assert.strictEqual(bad.spkId, '');
  assert.strictEqual(micEnv({ prefs: { micId: 5, spkId: {} } }).api._micLoadPrefs().micId, '');
  const s = sandbox(['_micSelectedId', '_micPrefs', '_micLoadPrefs', '_micComboValid', '_micParseCombo'], { localStorage: { getItem: () => JSON.stringify({ micId: 'dev1' }), setItem() {} } });
  assert.strictEqual(s.api._micSelectedId(), 'dev1');
});
test('_micSwitchMic saves the choice and restarts the mic with a forced new device only during a call', async () => {
  const calls = [];
  const mk = ls => {
    const store = {}; const s = sandbox(['_micSwitchMic', '_micSavePrefs', '_micPrefs', '_micLoadPrefs', '_micComboValid', '_micParseCombo'], { localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, restartMicWithSettings: async f => { calls.push(f); } });
    s.ctx.ls = ls; return { ...s, store };
  };
  const inCall = mk({}); await inCall.api._micSwitchMic('devX');
  assert.deepStrictEqual(calls, [true]); assert.strictEqual(JSON.parse(inCall.store.oc_mic_prefs_v1).micId, 'devX');
  const idle = mk(null); await idle.api._micSwitchMic('devY');
  assert.deepStrictEqual(calls, [true], 'no restart without a call'); assert.strictEqual(JSON.parse(idle.store.oc_mic_prefs_v1).micId, 'devY');
});
test('_micApplySink: sets the chosen speaker on media elements that do not use it yet, tolerates failures', async () => {
  const els = []; const mkEl = (sinkId, fail) => { const e = { sinkId, calls: [], setSinkId(id) { e.calls.push(id); return fail ? Promise.reject(new Error('x')) : Promise.resolve(); } }; els.push(e); return e; };
  mkEl(''); mkEl('spk1'); mkEl('', true); els.push({ sinkId: '' }); // last one has no setSinkId (old browser)
  const s = sandbox(['_micApplySink', '_micPrefs', '_micLoadPrefs', '_micComboValid', '_micParseCombo'], { localStorage: { getItem: () => JSON.stringify({ spkId: 'spk1' }), setItem() {} }, document: { querySelectorAll: () => els } });
  s.api._micApplySink(); await new Promise(r => setTimeout(r, 20));
  assert.deepStrictEqual([els[0].calls, els[1].calls, els[2].calls], [['spk1'], [], ['spk1']]);
  const none = sandbox(['_micApplySink', '_micPrefs', '_micLoadPrefs', '_micComboValid', '_micParseCombo'], { localStorage: { getItem: () => '{}', setItem() {} }, document: { querySelectorAll: () => { throw new Error('must not be touched without a saved speaker'); } } });
  assert.doesNotThrow(() => none.api._micApplySink());
});
