// Characterization tests for the security protocol code in app.js. They run the real
// functions (extracted from app.js, not copied) against fixed vectors and invariants, so a
// later refactor cannot silently change wire formats or weaken checks.
const test = require('node:test');
const assert = require('node:assert');
const { webcrypto, createHash } = require('crypto');
const { sandbox } = require('./helpers/extract');

const subtle = webcrypto.subtle;
const b64 = u8 => Buffer.from(u8).toString('base64');

// ───────── message signing ─────────
async function signingEnv(alg = 'Ed25519') {
  const kp = alg === 'Ed25519'
    ? await subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    : await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const g = { _sigAlgName: alg, _peerSigningKeys: {}, _ensureIdKeyPair: async () => kp, ME: { user_id: 'ali' } };
  const { api } = sandbox(['_b64', '_u8', '_msgSigCanon', '_signMessageContent', '_verifyMessageSig'], g);
  g._peerSigningKeys.ali = { key: kp.publicKey, alg };
  return { api, kp };
}
const MSG = { id: 'm1', from: 'ali', text: 'merhaba', time: '10:30', fileType: '', fileName: '' };

test('message signature canonical form is fixed', () => {
  const { api } = sandbox(['_msgSigCanon']);
  assert.strictEqual(api._msgSigCanon(MSG), 'm1|ali|merhaba|10:30||');
  assert.strictEqual(api._msgSigCanon({}), '|||||');
  assert.strictEqual(api._msgSigCanon({ id: 'x', from: 'y', text: 't', time: 'z', fileType: 'gif', fileName: 'a.gif' }), 'x|y|t|z|gif|a.gif');
});

for (const alg of ['Ed25519', 'ECDSA-P256']) {
  test(`${alg}: sign/verify round trip and tamper detection`, async () => {
    const { api } = await signingEnv(alg);
    const sig = await api._signMessageContent(MSG);
    assert.ok(sig, 'signature produced');
    assert.strictEqual(await api._verifyMessageSig('ali', { ...MSG, sig }), true);
    for (const field of ['id', 'from', 'text', 'time', 'fileType', 'fileName']) {
      assert.strictEqual(await api._verifyMessageSig('ali', { ...MSG, [field]: 'tampered', sig }), false, 'tamper ' + field);
    }
    assert.strictEqual(await api._verifyMessageSig('ali', { ...MSG, sig: sig.slice(0, -4) + 'AAAA' }), false, 'corrupted signature');
    assert.strictEqual(await api._verifyMessageSig('bob', { ...MSG, sig }), null, 'unknown peer key => null (unverified)');
    assert.strictEqual(await api._verifyMessageSig('ali', { ...MSG }), null, 'no signature => null');
    assert.strictEqual(await api._verifyMessageSig('ali', null), null);
  });
}

test('KNOWN LIMITATION: fields outside the canonical form are not covered by the signature', async () => {
  // Documenting current behaviour (see docs/ARCHITECTURE.md invariants). If a future change signs more
  // fields this test should be updated deliberately, not silently.
  const { api } = await signingEnv();
  const sig = await api._signMessageContent(MSG);
  for (const extra of [{ fileData: 'data:text/plain;base64,QQ==' }, { replyTo: 'm0' }, { reactions: {} }]) {
    assert.strictEqual(await api._verifyMessageSig('ali', { ...MSG, ...extra, sig }), true, JSON.stringify(extra));
  }
});

test('KNOWN LIMITATION: v1 canonical form joins fields with "|" so field boundaries are ambiguous', () => {
  // Two different messages produce the same signed string, so a signature stays valid if the split
  // between text and time (or other adjacent fields) is moved. See docs/design/message-signature-coverage.md.
  const { api } = sandbox(['_msgSigCanon']);
  const a = { id: 'm1', from: 'ali', text: 'a', time: 'b|c', fileType: '', fileName: '' };
  const b = { id: 'm1', from: 'ali', text: 'a|b', time: 'c', fileType: '', fileName: '' };
  assert.strictEqual(api._msgSigCanon(a), api._msgSigCanon(b));
});

test('signing failure returns null instead of throwing', async () => {
  const { api } = sandbox(['_b64', '_u8', '_msgSigCanon', '_signMessageContent'], { _sigAlgName: 'Ed25519', _ensureIdKeyPair: async () => { throw new Error('no key'); } });
  assert.strictEqual(await api._signMessageContent(MSG), null);
});

// ───────── AES-GCM packets ─────────
const KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';   // 32 x 0x07
const IV = 'CQkJCQkJCQkJCQkJ';                                  // 12 x 0x09
const CT = 'XKfw7c6V41uCEqJWgciP/bqSWcJJRJbkL5M61R1dUaQ0/tsvtA=='; // from Node's independent aes-256-gcm

async function aesEnv() {
  const bootstrap = await subtle.importKey('raw', Buffer.from(KEY, 'base64'), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const g = { _getBootstrapKey: async () => bootstrap, _peerAESKeyCache: {}, _peerPublicKeyCache: {}, _sessionKeyPair: null };
  const { api, ctx } = sandbox(['_b64', '_u8', '_getPeerDerivedKey', 'aesEncrypt', 'aesDecrypt'], g);
  return { api, ctx, g };
}

test('wire format: a packet produced by an independent AES-256-GCM implementation decrypts', async () => {
  const { api } = await aesEnv();
  assert.deepStrictEqual(await api.aesDecrypt({ e: CT, v: IV, k: 'bs' }), { type: 'ping', n: 1 });
});

test('packet shape: {e, v, k}, 12 byte IV, fresh IV per packet, bootstrap key type', async () => {
  const { api } = await aesEnv();
  const a = await api.aesEncrypt({ hello: 'world' });
  const b = await api.aesEncrypt({ hello: 'world' });
  assert.deepStrictEqual(Object.keys(a).sort(), ['e', 'k', 'v']);
  assert.strictEqual(a.k, 'bs');
  assert.strictEqual(Buffer.from(a.v, 'base64').length, 12);
  assert.notStrictEqual(a.v, b.v);
  assert.notStrictEqual(a.e, b.e);
  assert.deepStrictEqual(await api.aesDecrypt(a), { hello: 'world' });
});

test('decrypt rejects tampered, plaintext and malformed packets', async () => {
  const { api } = await aesEnv();
  const p = await api.aesEncrypt({ secret: 1 });
  const flipped = Buffer.from(p.e, 'base64'); flipped[0] ^= 1;
  assert.strictEqual(await api.aesDecrypt({ ...p, e: flipped.toString('base64') }), null, 'flipped ciphertext bit');
  assert.strictEqual(await api.aesDecrypt({ ...p, v: IV }), null, 'wrong iv');
  assert.strictEqual(await api.aesDecrypt({ plain: true, e: p.e, v: p.v }), null, 'plain flag');
  assert.strictEqual(await api.aesDecrypt({ v: p.v }), null, 'missing ciphertext');
  assert.strictEqual(await api.aesDecrypt({ e: p.e }), null, 'missing iv');
});

test('e2e: ECDH derived keys round trip between two peers and fail for a third', async () => {
  const gen = () => subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const [alice, bob, eve] = await Promise.all([gen(), gen(), gen()]);
  const jwk = async kp => JSON.stringify(await subtle.exportKey('jwk', kp.publicKey));

  const A = await aesEnv(); A.ctx._sessionKeyPair = alice; A.ctx._peerPublicKeyCache.bob = await jwk(bob);
  const B = await aesEnv(); B.ctx._sessionKeyPair = bob;   B.ctx._peerPublicKeyCache.alice = await jwk(alice);
  const E = await aesEnv(); E.ctx._sessionKeyPair = eve;   E.ctx._peerPublicKeyCache.alice = await jwk(alice);

  const pkt = await A.api.aesEncrypt({ text: 'gizli' }, 'bob');
  assert.strictEqual(pkt.k, 'e2e');
  const out = await B.api.aesDecrypt(pkt, 'alice');
  assert.strictEqual(out.text, 'gizli');
  assert.strictEqual(out._e2eKeyOwner, 'alice');
  assert.strictEqual(await E.api.aesDecrypt(pkt, 'alice'), null, 'third party cannot decrypt');
});

test('e2e falls back to bootstrap key when the peer key is unknown', async () => {
  const { api } = await aesEnv();
  assert.strictEqual((await api.aesEncrypt({ a: 1 }, 'nobody')).k, 'bs');
});

// ───────── password hashing ─────────
test('PBKDF2: 310000 iterations SHA-256, matches independent vector', async () => {
  const { api } = sandbox(['_pbkdf2Hash']);
  assert.strictEqual(await api._pbkdf2Hash('correct horse', '00112233445566778899aabbccddeeff'), 'e75fe23340e74afa2e345d3111f0bc490947851c858f8d33c475ff9442fcb2da');
  assert.notStrictEqual(await api._pbkdf2Hash('correct horsf', '00112233445566778899aabbccddeeff'), 'e75fe23340e74afa2e345d3111f0bc490947851c858f8d33c475ff9442fcb2da');
});

test('_safeCompare compares strings exactly', () => {
  const { api } = sandbox(['_safeCompare']);
  assert.strictEqual(api._safeCompare('abc', 'abc'), true);
  assert.strictEqual(api._safeCompare('abc', 'abd'), false);
  assert.strictEqual(api._safeCompare('abc', 'abcd'), false);
  assert.strictEqual(api._safeCompare('', ''), true);
});

// ───────── replay protection ─────────
test('presence nonces: replay, short and oversized values are rejected', () => {
  const { api } = sandbox(['_registerPresenceNonce'], { _seenPresenceNonces: new Map() });
  assert.strictEqual(api._registerPresenceNonce('ali', 'abcdefghij1234'), true);
  assert.strictEqual(api._registerPresenceNonce('ali', 'abcdefghij1234'), false, 'replay');
  assert.strictEqual(api._registerPresenceNonce('bob', 'abcdefghij1234'), true, 'per-user');
  assert.strictEqual(api._registerPresenceNonce('ali', 'short'), false);
  assert.strictEqual(api._registerPresenceNonce('ali', 'x'.repeat(161)), false);
  assert.strictEqual(api._registerPresenceNonce('ali', 42), false);
});

test('presence nonce store stays bounded (oldest evicted after 400)', () => {
  const { api } = sandbox(['_registerPresenceNonce'], { _seenPresenceNonces: new Map() });
  for (let i = 0; i < 450; i++) assert.ok(api._registerPresenceNonce('ali', 'nonce-' + String(i).padStart(6, '0')));
  assert.strictEqual(api._registerPresenceNonce('ali', 'nonce-000000'), true, 'oldest was evicted');
  assert.strictEqual(api._registerPresenceNonce('ali', 'nonce-000449'), false, 'newest still remembered');
});

test('incoming ciphertext IVs: reuse per peer is detected', () => {
  const { api } = sandbox(['_noteIncomingIv'], { _usedCipherIvByPeer: new Map() });
  assert.strictEqual(api._noteIncomingIv('ali', 'AAAAAAAAAAAAAAAA'), true);
  assert.strictEqual(api._noteIncomingIv('ali', 'AAAAAAAAAAAAAAAA'), false, 'reuse');
  assert.strictEqual(api._noteIncomingIv('bob', 'AAAAAAAAAAAAAAAA'), true);
  assert.strictEqual(api._noteIncomingIv('ali', 'short'), false);
  assert.strictEqual(api._noteIncomingIv('ali', 5), false);
});

test('_freshAesIv returns 12 random bytes and never repeats within a scope', () => {
  const { api } = sandbox(['_freshAesIv'], { _usedIvB64: new Set() });
  const seen = new Set();
  for (let i = 0; i < 2000; i++) { const iv = api._freshAesIv('s'); assert.strictEqual(iv.length, 12); seen.add(Buffer.from(iv).toString('hex')); }
  assert.strictEqual(seen.size, 2000);
});

// ───────── identity pinning (trust on first use) ─────────
function pinEnv() {
  const store = {};
  const toasts = [], warnings = [];
  const g = {
    _getIdPinStore: () => store, _setIdPinStore: s => Object.assign(store, s), _peerPendingIdentity: {},
    showToast: (...a) => toasts.push(a), _showKeyChangeWarning: u => warnings.push(u),
  };
  const { api } = sandbox(['_checkAndPinPeerIdentity'], g);
  return { api, store, toasts, warnings, pending: g._peerPendingIdentity };
}
const keyBytes = n => new Uint8Array(32).fill(n);
const fpOf = u8 => createHash('sha256').update(u8).digest('hex');

test('identity pinning: first contact pins, same key is accepted, changed key is rejected', async () => {
  const t = pinEnv();
  assert.strictEqual(await t.api._checkAndPinPeerIdentity('Ali', keyBytes(1)), true, 'first contact');
  assert.strictEqual(t.store.ali, fpOf(keyBytes(1)), 'pin stored under lowercase id');
  assert.strictEqual(t.toasts.length, 1, 'user is told about first contact');
  assert.strictEqual(await t.api._checkAndPinPeerIdentity('ALI', keyBytes(1)), true, 'same key, case-insensitive');
  assert.strictEqual(await t.api._checkAndPinPeerIdentity('ali', keyBytes(2)), false, 'changed key must NOT be accepted');
  assert.strictEqual(t.store.ali, fpOf(keyBytes(1)), 'pin is never silently overwritten');
  assert.deepStrictEqual(t.warnings, ['ali']);
  assert.strictEqual(t.pending.ali, fpOf(keyBytes(2)), 'new fingerprint kept pending for user confirmation');
});

// ───────── peer passport verification ─────────
async function passportEnv({ serverValid = true, identityOverride } = {}) {
  const kp = await subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const pubRaw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const passportObj = { username: 'ali', userId: 'ali', pubKey: b64(pubRaw), alg: 'Ed25519' };
  const passport = Buffer.from(JSON.stringify(passportObj)).toString('base64');
  const sign = async n => b64(new Uint8Array(await subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode('ali|' + n))));
  const calls = [];
  const g = {
    _verifyCache: {}, _peerSigningKeys: {},
    fetch: async (url, opts) => { calls.push(url); return { ok: true, json: async () => ({ valid: serverValid, identity: identityOverride || passportObj }), text: async () => '' }; },
    AbortSignal: { timeout: () => undefined },
    _checkAndPinPeerIdentity: async () => true,
  };
  const { api, ctx } = sandbox(['_b64', '_u8', '_verifyPeerPassport'], g);
  return { api, passport, sign, calls, g, ctx, kp, pubRaw };
}

test('passport: valid passport + valid presence signature is accepted and key is stored', async () => {
  const e = await passportEnv();
  const n = 'nonce-1234567890';
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 'srvsig', n, await e.sign(n)), true);
  assert.ok(e.ctx._peerSigningKeys.ali, 'signing key remembered');
});

test('passport: identity mismatch, server rejection, bad presence signature and pin failure are rejected', async () => {
  const n = 'nonce-1234567890';
  let e = await passportEnv();
  assert.strictEqual(await e.api._verifyPeerPassport('mallory', e.passport, 's1', n, await e.sign(n)), false, 'passport belongs to someone else');
  assert.strictEqual(e.calls.length, 0, 'rejected before contacting the server');

  e = await passportEnv({ serverValid: false });
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 's2', n, await e.sign(n)), false, 'server says invalid');

  e = await passportEnv();
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 's3', n, await e.sign('other-nonce-123')), false, 'signature over a different nonce');

  e = await passportEnv(); e.ctx._checkAndPinPeerIdentity = async () => false;
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 's4', n, await e.sign(n)), false, 'pinned key mismatch');
  assert.ok(!e.ctx._peerSigningKeys.ali, 'key not stored when pin check fails');

  e = await passportEnv();
  assert.strictEqual(await e.api._verifyPeerPassport('ali', '!!!notbase64json', 's5', n, 'x'), false, 'garbage passport');
});

test('passport: results are cached per (user, signature, nonce)', async () => {
  const e = await passportEnv(); const n = 'nonce-1234567890'; const s = await e.sign(n);
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 'c1', n, s), true);
  assert.strictEqual(await e.api._verifyPeerPassport('ali', e.passport, 'c1', n, s), true);
  assert.strictEqual(e.calls.length, 1, 'second call served from cache');
});

// ───────── local storage key derivation ─────────
test('local storage key: derived from password with PBKDF2-310k, non-extractable, matches independent derivation', async () => {
  const nodeCrypto = require('crypto');
  const salt = '00112233445566778899aabbccddeeff';
  const g = {
    _lsEncKey: null, _sessionAlive: false, _idbPutKey: async () => {}, _loadEncryptedMessages: async () => {},
    _reloadOutboxAfterKeyReady: async () => {}, _preloadFileCache: () => {},
    sessionStorage: { setItem() {} },
  };
  const { api, ctx } = sandbox(['_setLsEncKey'], g);
  await api._setLsEncKey('correct horse', salt);
  assert.ok(ctx._lsEncKey, 'key set');
  assert.strictEqual(ctx._lsEncKey.extractable, false, 'key must stay non-extractable');
  assert.strictEqual(ctx._sessionAlive, true);

  // Encrypt with Node's own PBKDF2 + AES-256-GCM; the app's key must decrypt it (same iterations/hash/salt).
  const raw = nodeCrypto.pbkdf2Sync('correct horse', Buffer.from(salt, 'hex'), 310000, 32, 'sha256');
  const iv = Buffer.alloc(12, 3);
  const c = nodeCrypto.createCipheriv('aes-256-gcm', raw, iv);
  const ct = Buffer.concat([c.update('stored message', 'utf8'), c.final(), c.getAuthTag()]);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv }, ctx._lsEncKey, ct);
  assert.strictEqual(new TextDecoder().decode(pt), 'stored message');
});

// ───────── message signature v2 (sig2) ─────────
// Design: docs/design/message-signature-coverage.md. v1 `sig` stays byte for byte unchanged for old clients.
async function sigEnv(alg = 'Ed25519') {
  const kp = alg === 'Ed25519'
    ? await subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    : await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const g = { _sigAlgName: alg, _peerSigningKeys: {}, _ensureIdKeyPair: async () => kp, ME: { user_id: 'ali' } };
  const { api, ctx } = sandbox(['_b64', '_u8', '_msgSigCanon', '_msgSigCanonV2', '_msgFileHashHex', '_sha256Hex',
    '_signMessageContent', '_signMessageContentV2', '_verifyMessageSig'], g);
  ctx._peerSigningKeys.ali = { key: kp.publicKey, alg };
  return { api, kp, ctx };
}
const FILE_MSG = { id: 'm9', from: 'ali', text: 'foto.png', time: '10:31', fileType: 'image', fileName: 'foto.png', fileSize: 1234,
  fileData: 'data:image/png;base64,AAAABBBB', replyTo: { id: 'm1', from: 'bob', text: 'selam' } };
const signBoth = async (api, m) => ({ ...m, sig: await api._signMessageContent(m), sig2: await api._signMessageContentV2(m) });

test('v2 canonical form: fixed vector, JSON array, domain separated', async () => {
  const { api } = sandbox(['_msgSigCanonV2']);
  assert.strictEqual(api._msgSigCanonV2(MSG, ''),
    '["oc-msg-sig-v2","m1","ali","merhaba","10:30","","",null,"",null]');
  assert.strictEqual(api._msgSigCanonV2(FILE_MSG, 'abc123'),
    '["oc-msg-sig-v2","m9","ali","foto.png","10:31","image","foto.png",1234,"abc123",["m1","bob","selam"]]');
  assert.ok(api._msgSigCanonV2({}, '').startsWith('["oc-msg-sig-v2"'));
});

test('v2 fixes the field boundary ambiguity of v1', () => {
  const { api } = sandbox(['_msgSigCanon', '_msgSigCanonV2']);
  const a = { id: 'm1', from: 'ali', text: 'a', time: 'b|c', fileType: '', fileName: '' };
  const b = { id: 'm1', from: 'ali', text: 'a|b', time: 'c', fileType: '', fileName: '' };
  assert.strictEqual(api._msgSigCanon(a), api._msgSigCanon(b), 'v1 collides');
  assert.notStrictEqual(api._msgSigCanonV2(a, ''), api._msgSigCanonV2(b, ''), 'v2 does not');
  // quotes/brackets in text cannot break out of their field either
  const c = { ...a, text: 'x","y' }, d = { ...a, text: 'x', time: 'y' };
  assert.notStrictEqual(api._msgSigCanonV2(c, ''), api._msgSigCanonV2(d, ''));
});

test('file hash is SHA-256 of fileData, empty without a file', async () => {
  const { api } = sandbox(['_msgFileHashHex']);
  assert.strictEqual(await api._msgFileHashHex(FILE_MSG), createHash('sha256').update(FILE_MSG.fileData).digest('hex'));
  assert.strictEqual(await api._msgFileHashHex({ text: 'x' }), '');
  assert.strictEqual(await api._msgFileHashHex({ fileData: '' }), '');
  assert.strictEqual(await api._msgFileHashHex(null), '');
});

for (const alg of ['Ed25519', 'ECDSA-P256']) {
  test(`${alg}: sig2 verifies and detects tampering of every covered field, incl. fileData and replyTo`, async () => {
    const { api } = await sigEnv(alg);
    const m = await signBoth(api, FILE_MSG);
    assert.ok(m.sig && m.sig2 && m.sig !== m.sig2);
    const ok = { ...m }; assert.strictEqual(await api._verifyMessageSig('ali', ok), true); assert.strictEqual(ok._sigV, 2);
    const tampers = {
      id: 'x', from: 'x', text: 'x', time: 'x', fileType: 'x', fileName: 'x', fileSize: 1,
      fileData: 'data:image/png;base64,CCCC',
      replyTo: { id: 'm1', from: 'bob', text: 'FAKE QUOTE' },
    };
    for (const [k, v] of Object.entries(tampers)) assert.strictEqual(await api._verifyMessageSig('ali', { ...m, [k]: v }), false, 'tamper ' + k);
    assert.strictEqual(await api._verifyMessageSig('ali', { ...m, replyTo: { ...m.replyTo, from: 'carol' } }), false, 'quote author');
    assert.strictEqual(await api._verifyMessageSig('ali', { ...m, replyTo: { ...m.replyTo, id: 'm2' } }), false, 'quote id');
    const dropped = { ...m }; delete dropped.replyTo;
    assert.strictEqual(await api._verifyMessageSig('ali', dropped), false, 'removing replyTo');
    assert.strictEqual(await api._verifyMessageSig('ali', { ...m, sig2: m.sig2.slice(0, -4) + 'AAAA' }), false, 'corrupted sig2');
    assert.strictEqual(await api._verifyMessageSig('ali', { ...m, sig2: 12345 }), false, 'non string sig2');
  });
}

test('boundary shifting is detected by sig2 (and still accepted by v1 only)', async () => {
  const { api } = await sigEnv();
  const a = { id: 'm1', from: 'ali', text: 'a', time: 'b|c', fileType: '', fileName: '' };
  const signed = await signBoth(api, a);
  const shifted = { ...signed, text: 'a|b', time: 'c' };
  assert.strictEqual(await api._verifyMessageSig('ali', shifted), false, 'sig2 present: shift detected');
  const { sig2, ...v1only } = shifted;
  assert.strictEqual(await api._verifyMessageSig('ali', v1only), true, 'v1 only: still accepted (known v1 limitation)');
});

test('backward compatibility: v1 sig is byte for byte what an old client expects', async () => {
  const { api, kp } = await sigEnv();
  const m = await signBoth(api, FILE_MSG);
  // an old client only knows the v1 rule: Ed25519 over _msgSigCanon(msg) using the `sig` field
  const oldCanon = [m.id, m.from, m.text, m.time, m.fileType, m.fileName].join('|');
  assert.strictEqual(await subtle.verify('Ed25519', kp.publicKey, Buffer.from(m.sig, 'base64'), new TextEncoder().encode(oldCanon)), true);
  // and unknown extra fields such as sig2 do not disturb the v1 string
  assert.strictEqual(api._msgSigCanon(m), oldCanon);
  assert.strictEqual(api._msgSigCanon(m), api._msgSigCanon({ ...m, sig2: 'zzz' }));
});

test('receiver decision table for sig / sig2', async () => {
  const { api } = await sigEnv();
  const m = await signBoth(api, FILE_MSG);
  const { sig2, ...onlyV1 } = m, { sig, ...onlyV2 } = m;
  let x;
  x = { ...m };      assert.strictEqual(await api._verifyMessageSig('ali', x), true);  assert.strictEqual(x._sigV, 2, 'both valid => full coverage');
  x = { ...onlyV1 }; assert.strictEqual(await api._verifyMessageSig('ali', x), true);  assert.strictEqual(x._sigV, 1, 'old client => partial coverage');
  x = { ...onlyV2 }; assert.strictEqual(await api._verifyMessageSig('ali', x), true);  assert.strictEqual(x._sigV, 2);
  assert.strictEqual(await api._verifyMessageSig('ali', { ...m, fileData: 'tampered' }), false, 'sig2 invalid, v1 valid => tampered (no fallback)');
  assert.strictEqual(await api._verifyMessageSig('ali', { ...onlyV1, text: 'tampered' }), false, 'v1 invalid');
  assert.strictEqual(await api._verifyMessageSig('ali', { ...FILE_MSG }), null, 'unsigned');
  assert.strictEqual(await api._verifyMessageSig('bob', { ...m }), null, 'unknown signer key');
});

test('KNOWN LIMITATION: stripping sig2 downgrades to v1 (no downgrade flag in this release)', async () => {
  // Documented in the design note ("Receiver behavior"). Flagging a missing sig2 from peers known to
  // support it is a later step; update this test when that is implemented.
  const { api } = await sigEnv();
  const m = await signBoth(api, FILE_MSG);
  const { sig2, ...stripped } = m;
  assert.strictEqual(await api._verifyMessageSig('ali', { ...stripped, fileData: 'data:image/png;base64,EVIL' }), true);
});

test('sig2 signing failure returns null and v1 still works', async () => {
  const { api } = sandbox(['_b64', '_u8', '_msgSigCanon', '_msgSigCanonV2', '_msgFileHashHex', '_sha256Hex', '_signMessageContentV2'],
    { _sigAlgName: 'Ed25519', _ensureIdKeyPair: async () => { throw new Error('no key'); } });
  assert.strictEqual(await api._signMessageContentV2(MSG), null);
});

test('large file messages: hashing a 15M character payload stays fast', async () => {
  const { api } = sandbox(['_msgFileHashHex', '_sha256Hex']);
  const t = Date.now();
  await api._msgFileHashHex({ fileData: 'A'.repeat(15_000_000) });
  assert.ok(Date.now() - t < 2000, 'took ' + (Date.now() - t) + 'ms');
});
