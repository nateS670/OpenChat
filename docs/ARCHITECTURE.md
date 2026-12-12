# Architecture and refactoring plan

## Current shape

- `index.html`: UI markup, styles, and the current static page shell.
- `app.js`: a large classic script containing application state, local storage, password handling, cryptography, identity, MQTT, WebRTC, file transfer, rendering, and event handlers.
- `i18n.js` and `chat-summary.js`: separately loaded browser scripts.
- `api/`: Vercel serverless functions for identity, auth, configuration, bootstrap key, and ICE servers.
- `middleware.js`: best-effort in-memory API throttling and optional origin filtering.

The browser code has no module or package boundary today. Moving script code into ES modules changes load order and CSP behavior, so a one-shot split would be risky.

## Staged extraction

1. **Add a safety net.** *(Done in part: static checks, API handler tests, helper unit tests and Chromium smoke tests run in CI. `tests/protocol.test.js` pins the current wire format and security checks using fixed vectors from an independent implementation; this is the safety net required before extracting the crypto module.)* Record key user flows and add tests around protocol primitives and API input validation. Capture representative packet fixtures and current behavior before moving code.
2. **Extract pure helpers.** *(Started in 3.8.1: `utils.js` holds `escHtml`, the link/avatar/GIF/file URL sanitizers, base64/hex helpers and the identity key fingerprint, moved verbatim with unit tests. `crypto.js` additionally holds the stateless crypto helpers (`_b64`, `_u8`, `_pbkdf2Hash`, `_safeCompare`, `_msgSigCanon`). Feature modules `sounds.js`, `polls.js`, `gif.js`, `linkpreview.js`, `screenshare.js`, `audio.js`, `speak.js`, `callvideo.js` and `calls.js` (call core), plus `storage.js` (`getDB`/`saveDB`), `render.js` (`renderChat`, `renderLoginAccounts`), `paste.js` (clipboard images), `mic.js` (mic shortcuts, push-to-talk), `dc.js` (DataChannel layer) and `net.js` (MQTT connection, `broadcast` routing, outbox) hold the self contained features (definitions only; code that runs at load time, such as event listeners and `handleSig` wrappers, stays in `app.js` to keep load order unchanged). Key handling, AES-GCM packet functions, replay stores and identity pinning are still in `app.js` because they depend on module level state; the state variables themselves (`_lsEncKey`, message caches, `ME`, call state wiring) also stay there. `app.js` went from about 10,000 to about 6,500 lines. Everything moved was moved verbatim and checked by tests that fail when the code is mutated.)* Move byte/base64 conversion, validation, canonical serialization, fingerprint formatting, and packet shape checks into modules with no DOM or network access.
3. **Separate cryptography.** Create a crypto module with explicit inputs/outputs for key generation, derivation, signing, verification, encryption, and decryption. Keep storage and UI out of it. Document the protocol alongside tests.
4. **Separate transports.** Isolate MQTT signaling and WebRTC DataChannel lifecycle behind small interfaces. Keep message validation at the boundary and test disconnect/reconnect behavior.
5. **Separate state and UI.** Move persistence, chat state, and rendering/event binding into distinct modules. Keep `index.html` as markup and remove inline event handlers only when corresponding CSP hashes are updated and verified.
6. **Enforce in CI.** Run syntax checks, tests, lint, and dependency/security checks on pull requests. Require a manual security review for crypto or identity protocol changes.

## Invariants to preserve

- Never silently accept a changed pinned peer identity.
- Reject malformed, oversized, replayed, or unauthorized signaling and data-channel payloads before rendering or storing them.
- Do not log plaintext messages, passwords, key material, or TURN credentials.
- Keep keys non-extractable where the Web Crypto API and persistence design allow it; document any export needed for storage.
- Keep CSP strict. When script/style sources change, verify the deployed headers and remove stale hashes rather than adding broad inline allowances.
- Keep endpoint origin checks described as browser-side defense in depth, not authentication.

## Suggested first engineering milestone

Create a small testable protocol package for canonical message encoding, signature verification, fingerprint calculation, and packet validation. Do not change wire behavior during this milestone. Once fixtures pass on both sides, extraction can proceed function by function with a small diff and a clear rollback point.

## Open design notes

- [What a chat message signature covers](design/message-signature-coverage.md): `fileData`, `replyTo` and field boundaries are not covered today; a backward compatible second signature (`sig2`) is implemented; remaining steps are listed there.
