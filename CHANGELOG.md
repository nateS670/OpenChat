# Changelog

## 3.8.1 (beta)

### Calls
- First time call join no longer fails: early ICE candidates are kept, offers wait for peer verification and answer `busy` when the user is already in a call.
- Multi person calls: glare handling for simultaneous offers, mesh completion checks and cleanup of stale group call broadcasts.
- Fixed the "call ended" message being posted several times after a call; `endCall` is now idempotent.
- Video now reaches the other side (correct transceiver directions) and is no longer cropped.
- Screen sharing opens a large stage view instead of replacing the profile avatar; cameras stay in the participant tiles.
- Split video grid: 2 participants split the screen in half, 3 put the third below, 4 form a 2x2 grid (desktop and mobile).
- Join and leave sounds for people entering or leaving an ongoing call (respects silent mode and deafen).

### Chat
- GIFs persist and render reliably instead of showing as raw text.
- Polls: votes are validated, can be toggled off and are tied to group membership.
- The "+ New" group button works.
- Removed the red strip next to rows in the sidebar.
- On device chat summary (`chat-summary.js`), fixing the 404 / MIME console errors.

### Internationalisation
- "Ayşe" shows as "Ayse" in English; login button and the What's New content are translated.

### Tooling
- Pure helpers (HTML escaping, URL sanitizers, base64/hex, key fingerprint) moved verbatim from `app.js` to `utils.js` and unit tested.
- Stateless crypto helpers (base64, PBKDF2 hash, constant time compare, signature canonical form) moved verbatim to `crypto.js`.
- API handler and middleware tests.
- Protocol characterization tests (signatures, AES-GCM wire format, PBKDF2, replay protection, identity pinning, passport verification) run against the real `app.js` functions.
- Added `package.json`, static checks, Playwright smoke tests and a GitHub Actions workflow.
