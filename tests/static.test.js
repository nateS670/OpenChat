// Fast checks that need no browser: run with `npm run test:static`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html');
const app = read('app.js');
const i18n = read('i18n.js');

test('JavaScript files are syntactically valid', () => {
  for (const f of ['app.js', 'utils.js', 'crypto.js', 'sounds.js', 'polls.js', 'gif.js', 'linkpreview.js', 'screenshare.js', 'audio.js', 'speak.js', 'callvideo.js', 'calls.js', 'storage.js', 'dc.js', 'net.js', 'render.js', 'paste.js', 'mic.js', 'i18n.js', 'chat-summary.js', 'middleware.js', ...fs.readdirSync(path.join(root, 'api')).filter(x => x.endsWith('.js')).map(x => 'api/' + x)]) {
    execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' });
  }
});

test('SRI hashes in index.html match the files (a stale hash makes the browser block the script)', () => {
  const tags = [...html.matchAll(/<script[^>]*src="([^"]+)"[^>]*integrity="sha384-([^"]+)"/g)];
  assert.ok(tags.length >= 2, 'expected SRI on mqtt.min.js and i18n.js');
  for (const [, src, hash] of tags) {
    const actual = crypto.createHash('sha384').update(fs.readFileSync(path.join(root, src))).digest('base64');
    assert.strictEqual(actual, hash, `${src}: integrity hash is stale, regenerate it`);
  }
});

test('version is consistent across app, manifest, package and badges', () => {
  const v = app.match(/const APP_VERSION = '([^']+)'/)[1];
  assert.strictEqual(JSON.parse(read('manifest.json')).name, 'OpenChat ' + v);
  assert.strictEqual(JSON.parse(read('package.json')).version, v);
  assert.ok(html.includes('Beta ' + v), 'index.html badge');
});

test('every changelog bullet has an English translation in i18n.js', () => {
  const block = app.match(/const CHANGELOG_HTML = `([\s\S]*?)`;/)[1];
  const items = [...block.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1].trim()).filter(t => !/<[a-z]/i.test(t));
  assert.ok(items.length > 0);
  const missing = items.filter(t => !i18n.includes(JSON.stringify(t)) && !i18n.includes(t.replace(/"/g, '\\"')));
  assert.deepStrictEqual(missing, [], 'untranslated changelog lines');
});

test('login brand panel has a light-theme variant (white) next to the dark one', () => {
  assert.ok(/html:not\(\.dark\) #authBrand\s*\{[^}]*#fffafa/.test(html), 'light variant missing');
  assert.ok(/linear-gradient\(160deg,#2b0a0a/.test(html), 'dark variant must stay');
});

test('no script fetches an https host that connect-src does not allow', () => {
  const csp = html.match(/connect-src([^;]*);/)[1];
  const hosts = [];
  for (const f of fs.readdirSync(root).filter(x => x.endsWith('.js') && !/^(mqtt\.min|sw)\.js$/.test(x))) {
    for (const m of read(f).matchAll(/fetch\(\s*[`'"]https?:\/\/([^\/`'"?$]+)/g)) hosts.push(f + ': ' + m[1]);
  }
  const bad = hosts.filter(h => !csp.includes(h.split(': ')[1]));
  assert.deepStrictEqual(bad, [], 'would be blocked by connect-src (and leak URLs to third parties)');
});

test('CSP is defined and forbids framing and object embeds', () => {
  const csp = JSON.parse(read('vercel.json')).headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  for (const d of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"]) assert.ok(csp.includes(d), d);
  assert.ok(!/script-src[^;]*'unsafe-eval'/.test(csp), 'no unsafe-eval');
});

test('no secrets are committed', () => {
  const patterns = [/-----BEGIN (RSA |EC )?PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/, /ghp_[A-Za-z0-9]{36}/];
  for (const f of ['app.js', 'index.html', 'vercel.json', ...fs.readdirSync(path.join(root, 'api')).map(x => 'api/' + x)]) {
    const s = read(f);
    for (const p of patterns) assert.ok(!p.test(s), `${f} matches ${p}`);
  }
});
