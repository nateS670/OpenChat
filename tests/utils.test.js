// Unit tests for the pure helpers in utils.js (sanitizers, encoding, fingerprint).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const ctx = { URL, TextEncoder, Uint8Array, crypto: webcrypto, btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary') };
vm.createContext(ctx);
// `const`/`let` top-level bindings are not copied onto the context, so expose what the tests need.
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'utils.js'), 'utf8') + '\n;this.__hosts=_TRUSTED_GIF_HOSTS;', ctx);
const u = ctx;

test('escHtml escapes every HTML-significant character', () => {
  assert.strictEqual(u.escHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.strictEqual(u.escHtml('plain'), 'plain');
  assert.ok(!/[<>"']/.test(u.escHtml(`"'<>`)));
});

test('sanitizeLinkUrl only allows http(s) and escapes attributes', () => {
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'vbscript:x', 'data:text/html,<script>', '//evil.com', 'ftp://x', '', null, 5, {}]) assert.strictEqual(u.sanitizeLinkUrl(bad), null, String(bad));
  assert.strictEqual(u.sanitizeLinkUrl('https://a.com/?q="x"'), 'https://a.com/?q=&quot;x&quot;');
  assert.strictEqual(u.sanitizeLinkUrl('  http://a.com  '), 'http://a.com');
});

test('sanitizeAvatarUrl accepts only data:image and https', () => {
  assert.strictEqual(u.sanitizeAvatarUrl('https://a.com/x.png'), 'https://a.com/x.png');
  assert.strictEqual(u.sanitizeAvatarUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  for (const bad of ['http://a.com/x.png', 'javascript:alert(1)', 'data:text/html;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(2_000_000), '', null, undefined, 1]) assert.strictEqual(u.sanitizeAvatarUrl(bad), null);
});

test('sanitizeFileDataUrl only allows bounded data: URLs', () => {
  assert.strictEqual(u.sanitizeFileDataUrl('data:text/plain;base64,QQ=='), 'data:text/plain;base64,QQ==');
  for (const bad of ['javascript:alert(1)', 'https://a.com/f', 'blob:https://a/1', 'data:' + 'A'.repeat(20_000_000), null, 3]) assert.strictEqual(u.sanitizeFileDataUrl(bad), null);
});

test('sanitizeGifUrl enforces trusted hosts and blocks lookalikes', () => {
  for (const ok of ['https://media.tenor.com/a.gif', 'https://media2.giphy.com/media/x/giphy.gif', 'https://i.imgur.com/abc.gif', 'https://sub.giphy.com/x.gif']) assert.strictEqual(u.sanitizeGifUrl(ok), ok);
  for (const bad of ['http://media.tenor.com/a.gif', 'https://evil.com/a.gif', 'https://giphy.com.evil.com/a.gif', 'https://notgiphy.com/a.gif', 'https://tenor.com@evil.com/a.gif', 'javascript:alert(1)', 'not a url', null]) assert.strictEqual(u.sanitizeGifUrl(bad), null, String(bad));
  assert.ok(u.sanitizeGifUrl('data:image/gif;base64,R0lG'));
});

test('normalizeGifUrl converts page links to image links and rejects unknown ones', () => {
  assert.strictEqual(u.normalizeGifUrl('https://giphy.com/gifs/funny-cat-AbC123xyz'), 'https://media.giphy.com/media/AbC123xyz/giphy.gif');
  assert.strictEqual(u.normalizeGifUrl('https://www.giphy.com/gifs/AbC123'), 'https://media.giphy.com/media/AbC123/giphy.gif');
  assert.strictEqual(u.normalizeGifUrl('https://imgur.com/aBcDe12'), 'https://i.imgur.com/aBcDe12.gif');
  assert.strictEqual(u.normalizeGifUrl('https://imgur.com/a/aBcDe12'), null, 'albums are not single gifs');
  assert.strictEqual(u.normalizeGifUrl('https://i.imgur.com/abc.gifv'), 'https://i.imgur.com/abc.gif');
  assert.strictEqual(u.normalizeGifUrl('https://tenor.com/view/foo-123'), null, 'tenor page urls cannot be converted');
  assert.strictEqual(u.normalizeGifUrl('https://tenor.com/x.gif'), 'https://tenor.com/x.gif');
  assert.strictEqual(u.normalizeGifUrl('http://giphy.com/gifs/a1b2c3'), null, 'http rejected');
  assert.strictEqual(u.normalizeGifUrl('garbage'), null);
  assert.strictEqual(u.normalizeGifUrl(''), null);
});

test('_isPersistentGifMsg accepts only small trusted gif url messages', () => {
  const g = fileData => ({ fileType: 'gif', fileData });
  assert.strictEqual(u._isPersistentGifMsg(g('https://media.tenor.com/a.gif')), true);
  assert.strictEqual(u._isPersistentGifMsg(g('data:image/gif;base64,AAAA')), false, 'inline data is session only');
  assert.strictEqual(u._isPersistentGifMsg(g('https://evil.com/a.gif')), false);
  assert.strictEqual(u._isPersistentGifMsg({ fileType: 'image', fileData: 'https://media.tenor.com/a.gif' }), false);
  assert.strictEqual(u._isPersistentGifMsg(null), false);
});

test('base64 and hex helpers round-trip', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const b64 = u._ab2b64(bytes.buffer);
  assert.strictEqual(b64, Buffer.from(bytes).toString('base64'));
  assert.deepStrictEqual([...u._b642ab(b64)], [...bytes]);
  assert.deepStrictEqual([...u._hexToBytes('00ff10a5')], [0, 255, 16, 165]);
  assert.deepStrictEqual([...u._b642ab('')], []);
});

test('_fingerprintIdentityPubKey is the lowercase hex SHA-256 of the key', async () => {
  const key = Uint8Array.from([1, 2, 3, 4]);
  const expected = require('crypto').createHash('sha256').update(key).digest('hex');
  const fp = await u._fingerprintIdentityPubKey(key);
  assert.strictEqual(fp, expected);
  assert.match(fp, /^[0-9a-f]{64}$/);
  assert.notStrictEqual(fp, await u._fingerprintIdentityPubKey(Uint8Array.from([1, 2, 3, 5])));
});

test('_resolveReplyQuote prefers the local message over the sender supplied quote', () => {
  const msgs = [{ id: 'm1', from: 'bob', text: 'gerçek metin' }, { id: 'm2', from: 'ali', text: 'x', deleted: true }];
  assert.deepStrictEqual({ ...u._resolveReplyQuote({ id: 'm1', from: 'carol', text: 'SAHTE' }, msgs) }, { from: 'bob', text: 'gerçek metin', verified: true });
  assert.deepStrictEqual({ ...u._resolveReplyQuote({ id: 'm2', from: 'x', text: 'y' }, msgs) }, { from: 'ali', text: '', verified: true }, 'deleted local message shows no text');
  assert.deepStrictEqual({ ...u._resolveReplyQuote({ id: 'zz', from: 'carol', text: 'bilinmeyen' }, msgs) }, { from: 'carol', text: 'bilinmeyen', verified: false });
});

test('_resolveReplyQuote tolerates malformed input', () => {
  for (const bad of [null, undefined, 5, 'x', [], { id: 7, from: 1, text: {} }]) {
    const r = u._resolveReplyQuote(bad, [{ id: 'm1', from: 'a', text: 't' }, null, undefined]);
    assert.strictEqual(r.verified, false);
    assert.strictEqual(typeof r.from, 'string'); assert.strictEqual(typeof r.text, 'string');
  }
  assert.strictEqual(u._resolveReplyQuote({ id: 'm1' }, null).verified, false, 'no message list');
  assert.strictEqual(u._resolveReplyQuote({ id: 'm1' }, [null, { id: 'm1', from: 'a', text: 't' }]).verified, true, 'skips null entries');
});
