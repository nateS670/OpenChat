// Tests for the Vercel serverless handlers in api/ and middleware.js.
// The handlers use `export default` without a package "type", so the source is
// loaded unchanged through a tiny transform; no handler code is modified.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
function load(file) {
  let src = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/^import (\w+) from '([^']+)';?/gm, "const $1 = require('$2');")
    .replace(/export default (async )?function/, 'module.exports.default = $1function')
    .replace(/export const /g, 'module.exports.');
  const mod = { exports: {} };
  vm.runInNewContext(src, { module: mod, exports: mod.exports, require, process, console, URL, Buffer, Date, JSON, Math, Response, Map, Promise, Error, String, Object, Array });
  return mod.exports;
}
function call(handler, { method = 'GET', headers = {}, query = {}, body = {} } = {}) {
  return new Promise(async resolve => {
    const res = {
      headersSent: false, statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.headersSent = true; resolve({ status: this.statusCode, body: b }); return this; },
    };
    await handler({ method, headers, query, body }, res);
  });
}
const withEnv = async (env, fn) => {
  const keys = ['MQTT_BROKER_URL', 'TOPIC_ROTATE_SECRET', 'MQTT_USERNAME', 'MQTT_PASSWORD', 'CHAT_SECRET_KEY', 'AUTH_API_KEY'];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  keys.forEach(k => delete process.env[k]); Object.assign(process.env, env);
  try { return await fn(); } finally { keys.forEach(k => old[k] === undefined ? delete process.env[k] : process.env[k] = old[k]); }
};
const OK_ORIGIN = { origin: 'https://openchatt.vercel.app' };

test('config: only GET is allowed', async () => {
  const h = load('api/config.js').default;
  assert.strictEqual((await call(h, { method: 'POST', headers: OK_ORIGIN })).status, 405);
});

test('config: rejects missing, foreign and prefix-spoofed origins', async () => {
  const h = load('api/config.js').default;
  await withEnv({ MQTT_BROKER_URL: 'wss://x', TOPIC_ROTATE_SECRET: 's' }, async () => {
    for (const headers of [{}, { origin: 'https://evil.example' }, { referer: 'https://openchatt.vercel.app.evil.com/x' }, { origin: 'https://openchatt.vercel.app.evil.com' }]) {
      assert.strictEqual((await call(h, { headers })).status, 403, JSON.stringify(headers));
    }
  });
});

test('config: accepts same-origin Origin, Referer, and Sec-Fetch-Site fallback', async () => {
  const h = load('api/config.js').default;
  await withEnv({ MQTT_BROKER_URL: 'wss://x', TOPIC_ROTATE_SECRET: 's' }, async () => {
    for (const headers of [OK_ORIGIN, { referer: 'https://openchatt.vercel.app/index.html' }, { 'sec-fetch-site': 'same-origin' }]) {
      assert.strictEqual((await call(h, { headers })).status, 200, JSON.stringify(headers));
    }
    assert.strictEqual((await call(h, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  });
});

test('config: returns 500 without leaking details when env is missing', async () => {
  const h = load('api/config.js').default;
  await withEnv({}, async () => assert.strictEqual((await call(h, { headers: OK_ORIGIN })).status, 500));
});

test('config: never returns the topic secret, only the derived daily topic', async () => {
  const h = load('api/config.js').default;
  await withEnv({ MQTT_BROKER_URL: 'wss://b', TOPIC_ROTATE_SECRET: 'super-secret-value' }, async () => {
    const r = await call(h, { headers: OK_ORIGIN });
    assert.strictEqual(r.status, 200);
    assert.ok(!JSON.stringify(r.body).includes('super-secret-value'));
    assert.match(r.body.todayTopic, /^sv\/[0-9a-f]{32}$/);
    const r2 = await call(h, { headers: OK_ORIGIN });
    assert.strictEqual(r.body.todayTopic, r2.body.todayTopic, 'deterministic within a day');
  });
  await withEnv({ MQTT_BROKER_URL: 'wss://b', TOPIC_ROTATE_SECRET: 'other-secret' }, async () => {
    const r = await call(h, { headers: OK_ORIGIN });
    assert.ok(r.body.todayTopic);
  });
});

test('identity: issue validates input', async () => {
  const h = load('api/identity.js').default;
  await withEnv({ CHAT_SECRET_KEY: 'k' }, async () => {
    const post = body => call(h, { method: 'POST', query: { action: 'issue' }, body });
    assert.strictEqual((await post({})).status, 400);
    assert.strictEqual((await post({ username: 'a', userId: 1, signingPublicKey: 'k' })).status, 400, 'wrong type');
    assert.strictEqual((await post({ username: 'a'.repeat(33), userId: 'u', signingPublicKey: 'k' })).status, 400, 'long username');
    assert.strictEqual((await post({ username: 'a', userId: 'u'.repeat(65), signingPublicKey: 'k' })).status, 400, 'long userId');
    assert.strictEqual((await post({ username: 'a', userId: 'u', signingPublicKey: 'k'.repeat(4001) })).status, 400, 'long key');
    assert.strictEqual((await post({ username: 'a', userId: 'u', signingPublicKey: 'k' })).status, 200);
  });
});

test('identity: fails closed without CHAT_SECRET_KEY', async () => {
  const h = load('api/identity.js').default;
  await withEnv({}, async () => assert.strictEqual((await call(h, { method: 'POST', query: { action: 'issue' }, body: { username: 'a', userId: 'u', signingPublicKey: 'k' } })).status, 500));
});

test('identity: issued passport verifies, tampering and expiry are rejected', async () => {
  const h = load('api/identity.js').default;
  await withEnv({ CHAT_SECRET_KEY: 'k' }, async () => {
    const issued = (await call(h, { method: 'POST', query: { action: 'issue' }, body: { username: ' ali ', userId: 'u1', signingPublicKey: 'PUB', alg: 'bogus' } })).body;
    const verify = b => call(h, { method: 'POST', query: { action: 'verify' }, body: b });
    const ok = await verify(issued);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.identity.username, 'ali', 'username trimmed');
    assert.strictEqual(ok.body.identity.alg, 'Ed25519', 'unknown alg falls back');

    const payload = JSON.parse(Buffer.from(issued.passport, 'base64').toString());
    const forged = Buffer.from(JSON.stringify({ ...payload, userId: 'admin' })).toString('base64');
    assert.strictEqual((await verify({ passport: forged, signature: issued.signature })).status, 401, 'tampered payload');
    assert.strictEqual((await verify({ passport: issued.passport, signature: 'zz' })).status, 401, 'bad signature format');
    assert.strictEqual((await verify({ passport: issued.passport, signature: '0'.repeat(64) })).status, 401, 'wrong signature');
    assert.strictEqual((await verify({ passport: 'x'.repeat(8193), signature: 'a' })).status, 400, 'oversized');
    assert.strictEqual((await verify({ passport: '!!notjson', signature: 'a' })).status, 400, 'undecodable');

    const expired = JSON.stringify({ ...payload, exp: Date.now() - 1000 });
    const sig = crypto.createHmac('sha256', 'k').update(expired).digest('hex');
    assert.strictEqual((await verify({ passport: Buffer.from(expired).toString('base64'), signature: sig })).status, 401, 'expired');
  });
});

test('identity: a passport signed with another secret is rejected', async () => {
  const h = load('api/identity.js').default;
  let issued;
  await withEnv({ CHAT_SECRET_KEY: 'one' }, async () => { issued = (await call(h, { method: 'POST', query: { action: 'issue' }, body: { username: 'a', userId: 'u', signingPublicKey: 'k' } })).body; });
  await withEnv({ CHAT_SECRET_KEY: 'two' }, async () => assert.strictEqual((await call(h, { method: 'POST', query: { action: 'verify' }, body: issued })).status, 401));
});

test('identity: unsupported method/action returns 405', async () => {
  const h = load('api/identity.js').default;
  await withEnv({ CHAT_SECRET_KEY: 'k' }, async () => assert.strictEqual((await call(h, { method: 'GET', query: { action: 'issue' } })).status, 405));
});

test('auth: requires POST, correct bearer key and parameters', async () => {
  const h = load('api/auth.js').default;
  assert.strictEqual((await call(h, { method: 'GET' })).status, 405);
  await withEnv({}, async () => assert.strictEqual((await call(h, { method: 'POST' })).status, 500));
  await withEnv({ AUTH_API_KEY: 'key', CHAT_SECRET_KEY: 'k' }, async () => {
    const post = (headers, body) => call(h, { method: 'POST', headers, body });
    assert.strictEqual((await post({}, { username: 'a', userId: 'u' })).status, 401, 'no key');
    assert.strictEqual((await post({ authorization: 'Bearer wrong' }, { username: 'a', userId: 'u' })).status, 401, 'wrong key');
    assert.strictEqual((await post({ authorization: 'key' }, { username: 'a', userId: 'u' })).status, 401, 'missing Bearer prefix');
    assert.strictEqual((await post({ authorization: 'Bearer key' }, { username: 'a' })).status, 400, 'missing userId');
    const ok = await post({ authorization: 'Bearer key' }, { username: ' a ', userId: 'u' });
    assert.strictEqual(ok.status, 200);
    const expected = crypto.createHmac('sha256', 'k').update(Buffer.from(ok.body.payload, 'base64').toString()).digest('hex');
    assert.strictEqual(ok.body.signature, expected);
  });
});

test('middleware: rate limits per IP and enforces ALLOWED_ORIGINS', async () => {
  const mw = load('middleware.js');
  const req = (ip, origin) => ({ headers: { get: k => ({ 'x-forwarded-for': ip, origin }[k.toLowerCase()] ?? null) }, url: 'https://x/api/config' });
  const status = r => (r && r.status) || 200;
  let blocked = 0;
  for (let i = 0; i < 40; i++) if (status(mw.default(req('1.1.1.1'))) === 429) blocked++;
  assert.ok(blocked >= 15, 'limit kicks in after ~20 requests, got ' + blocked + ' blocked');
  assert.notStrictEqual(status(mw.default(req('2.2.2.2'))), 429, 'other IPs unaffected');
  process.env.ALLOWED_ORIGINS = 'https://good.example';
  try {
    assert.strictEqual(status(mw.default(req('3.3.3.3', 'https://bad.example'))), 403);
    assert.notStrictEqual(status(mw.default(req('4.4.4.4', 'https://good.example'))), 403);
  } finally { delete process.env.ALLOWED_ORIGINS; }
});
