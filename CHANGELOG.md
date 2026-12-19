# Changelog

## 3.8.2 (beta)

### Added
- Message formatting: `**bold**`, `*italic*` / `_italic_`, `~~strike~~`, `` `code` ``, ``` ```code blocks``` ``` and `> quotes`. Text is HTML-escaped first, URLs and code are protected from formatting, and only a fixed set of tags can appear (fuzz tested).
- Paste an image with Ctrl+V: PNG/JPEG/GIF/WebP up to 10MB, shown in a confirm bar (never sent instantly), cancelled if you switch chats; spreadsheet-style text+image pastes stay text.
- Microphone shortcuts: a small ⚙ button next to the mute button opens settings for a keyboard toggle key (default Alt+M) and push-to-talk (hold a key, release delay, mic closes immediately if the window loses focus). While another window has focus use the browser's call controls (Media Session `togglemicrophone`) or the always-on-top "Mini control" window (Document Picture-in-Picture, where supported). A web page cannot read the keyboard while the browser is not focused.
- Microphone and speaker selection in the ⚙ panel (saved; switching mid-call moves the call to the new device and releases the old one). The gear button is hidden on the mobile layout.
- Group calls: people who joined an ongoing call could stay unconnected. Cause: pressing the call button ignored the ringing offers and the glare rule then made both sides wait for each other; an unanswered offer was never retried; and any second offer within 3 seconds from the same person was dropped (a quick leave and re-join). The join button now answers ringing offers, an unanswered offer older than a few seconds no longer wins a tie, half-open links are rebuilt after 20 s, and only an identical offer (same SDP) counts as a duplicate. New real 4-browser WebRTC mesh test (`tests/groupcall.test.js`).
- Noise suppression switch in the microphone panel (on by default, saved; changing it during a call re-opens the microphone with the new setting).
- Browser extension (`extension/`, Chrome/Edge) so the mic can be toggled with a global shortcut while a game has focus. It only runs on the OpenChat site, asks for no other permission, and the page accepts only same-origin, whitelisted `toggle-mic` / `mic-on` / `mic-off` commands during a call. Chrome global shortcuts have no key-release event, so push-to-talk is not possible this way.

### Security
- Chat messages now carry a second signature, `sig2`, next to the existing `sig`. It covers the file content (SHA-256 of `fileData`), `fileSize`, the `replyTo` quote and uses an unambiguous encoding, closing three gaps of the v1 signature (see `docs/design/message-signature-coverage.md`). `sig` is unchanged, so older clients keep verifying messages and show no false warnings. Coverage is complete only between updated clients.
- When `sig2` is present only `sig2` is verified; a message whose `sig2` fails is flagged even if `sig` is valid.
- Reply previews take the author and text of the quoted message from the local copy, so a sender can no longer show a made up quote for a message you have. Quotes for messages not found on this device are shown in italics with a tooltip saying they could not be verified.
- A sender who has already sent you a valid `sig2` signature is remembered on this device. If a later message from that sender has no `sig2`, it gets a soft "Old signature format" badge (not the red warning), because file and quote content are no longer covered by the signature; this can also happen when the sender writes from an older device.

### Fixed
- Link previews no longer load any remote image: the YouTube thumbnail/icon and the images of previews received from peers are gone (a peer could make your browser fetch an arbitrary address and learn your IP). Previews show text and a local placeholder.
- Switching microphone or noise setting in a call now stops the old per-peer audio copies too (the old device stayed open in group calls).
- Selecting a microphone never worked in Chrome because the code asked for the device as `ideal`, which Chrome ignores; it now asks for `exact` and falls back to the default device if the saved one is unplugged.
- Polls no longer shrink after you vote: the bubble keeps a fixed minimum width (the option labels are absolutely positioned, so the bubble used to be sized by the "tap to vote" line, which disappears after voting).
- The wake lock `visibilitychange` listener was added again for every call and piled up; it is now registered once.
- Link previews: the requests to `api.allorigins.win` and YouTube oEmbed were always blocked by the CSP (`connect-src`), so ordinary pages never got a preview. They are removed instead of widening the CSP, which also avoids sending links and IP addresses to a third party. YouTube links keep their thumbnail with a generic title; previews received from older versions are still shown. A static test now fails if a script fetches a host that `connect-src` does not allow.

### Interface
- Login page: in the light theme the left brand panel is now white (dark theme unchanged).

### Tooling
- Pure helpers (HTML escaping, URL sanitizers, base64/hex, key fingerprint) moved verbatim from `app.js` to `utils.js` and unit tested.
- Stateless crypto helpers (base64, PBKDF2 hash, constant time compare, signature canonical forms) moved to `crypto.js`.
- Sounds, polls, GIF sending, link previews, screen share quality/bitrate control and the microphone/audio chain and speaking detection/participant volume moved verbatim from `app.js` to `sounds.js`, `polls.js`, `gif.js`, `linkpreview.js`, `screenshare.js`, `audio.js`, `speak.js` and `callvideo.js` (remote video, screen stage, camera toggle) and `calls.js` (call core: state, banner, mute/deafen, participant grid, group calls, connection state, ringing) and `storage.js` (getDB/saveDB) and `render.js` (renderChat, renderLoginAccounts) with behavior tests.
- Two peer WebRTC call test (`tests/call.test.js`): two real browser pages place a call through the real app code; mutation checks confirm it catches the old one way video bug and a missing busy reply.
- API handler and middleware tests.
- Protocol characterization tests (signatures v1/v2, AES-GCM wire format, PBKDF2, replay protection, identity pinning, passport verification) run against the real `app.js` functions.
- The network layer moved verbatim from `app.js` to `dc.js` (WebRTC DataChannel signalling, connect/close, MQTT fallback send) and `net.js` (MQTT connection and backoff, `broadcast` routing, outbox, ICE and server configuration), with tests for routing (MQTT only for signalling, P2P with sender id, outbox when no channel, rate limit, qos), outbox flushing and backoff. `app.js` is now about 6,500 lines.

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
- Added `package.json`, static checks, Playwright smoke tests and a GitHub Actions workflow.
