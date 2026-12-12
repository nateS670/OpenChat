# OpenChat

[![CI](https://github.com/nateS670/OpenChat/actions/workflows/ci.yml/badge.svg)](https://github.com/nateS670/OpenChat/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-3.8.2_beta-blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

OpenChat is an experimental browser based chat application built with WebRTC, MQTT signaling, and browser cryptography. It aims to send conversation traffic directly between connected peers and does not provide a central message history service.

> **Status:** Beta and not independently security audited. Do not rely on OpenChat for high risk or safety critical communication.

## What it does

- Peer to peer text and file transfer over WebRTC DataChannels when network conditions allow.
- MQTT based discovery and signaling, plus serverless endpoints for configuration and connectivity.
- Browser side cryptography and locally stored application data.
- PWA installation and browser notifications where supported.
- Voice and video calls (1:1 and mesh group calls), screen sharing with a large stage view, and an automatic split video grid for 2 to 4 participants.
- Group chats with polls, GIFs, join and leave call sounds, and an on-device rule based chat summary (nothing leaves the browser).
- English and Turkish interface (`i18n.js`).

Signaling and connection services still observe some connection metadata. When TURN relaying is needed, traffic is relayed by the TURN service. WebRTC protects transport, but this repository's application level identity and key protocol has not received an independent cryptographic review. A server issued passport proves that a payload was signed by the deployment's shared server secret; it does not prove that a username belongs to a particular real person. Verify a peer fingerprint through a separate trusted channel before relying on it.

## Run locally

The frontend is static HTML and JavaScript, while `api/` contains Vercel serverless functions. Serve the project over HTTPS (or localhost) and deploy with Vercel to exercise the full application. Opening `index.html` directly does not provide the API endpoints.

Configure these Vercel environment variables for the corresponding services:

| Variable | Purpose |
| --- | --- |
| `CHAT_SECRET_KEY` | HMAC signing key used by identity and bootstrap endpoints |
| `MQTT_BROKER_URL` | MQTT broker URL returned by `/api/config` |
| `TOPIC_ROTATE_SECRET` | Secret used to derive the current signaling topic |
| `MQTT_USERNAME` / `MQTT_PASSWORD` | Optional broker credentials |
| `METERED_API_KEY` | Metered TURN credential endpoint |
| `AUTH_API_KEY` | API key checked by the auth endpoint |
| `ALLOWED_ORIGINS` | Optional comma separated origin allowlist used by middleware |

Use unique, high entropy values for secrets and configure production origins for your deployment. Never commit `.env` files or production credentials. API access checks based on Origin, Referer, or Fetch Metadata are browser request checks, not user authentication; clients outside browsers can forge some of these headers.

## Tests

```bash
npm install
npx playwright install chromium   # first time only
npm test                          # static checks + browser smoke tests
```

- `npm run test:static` checks JavaScript syntax, SRI hashes (a stale hash makes browsers block a script), version consistency, English translations of the changelog, the CSP and obvious committed secrets. It also runs `tests/protocol.test.js` (message signatures v1 and v2, AES-GCM packets, PBKDF2, replay protection, identity pinning and passport verification, run against the real functions extracted from `app.js` with fixed vectors) and `tests/utils.test.js` (sanitizers and encoding helpers), `tests/features.test.js` (sounds, polls, GIFs and link previews) and `tests/api.test.js`, which exercises the serverless handlers and `middleware.js`: origin checks (including prefix spoofing), input limits, passport signing, tampering and expiry, bearer key checks and rate limiting.
- `npm run test:e2e` starts a local static server and runs Chromium smoke tests: page load without errors, translations, call sounds, polls, mobile overflow and the 2/3/4 participant video grid.
- `npm run test:call` opens two real Chromium pages that run the real app and place a WebRTC call to each other (only the signaling transport is replaced; media comes from fake devices). It checks connection and audio both ways, camera video both ways, the screen share stage, hanging up (exactly one "call ended" message per side), calling again right away, the busy reply and rejecting a call.
- Calls over a real network (NAT, TURN servers, real cameras and microphones) are not covered; verify them manually after deploying.
- After editing `i18n.js` or `mqtt.min.js`, regenerate the `integrity` value in `index.html`: `openssl dgst -sha384 -binary i18n.js | openssl base64 -A`.

CI runs the same commands on every push (`.github/workflows/ci.yml`).

## Architecture

`index.html` contains the UI, `utils.js` holds pure helpers (HTML escaping, URL sanitizers, base64/hex, key fingerprint) and `crypto.js` holds stateless crypto helpers (base64 for packets, PBKDF2 hashing, constant time compare, message signature canonical form); feature modules `sounds.js`, `polls.js`, `gif.js`, `linkpreview.js` and `screenshare.js` and `audio.js` hold the call/message sounds, polls, GIF sending, link previews, screen share quality control, the microphone/audio chain (`audio.js`) and speaking detection with per participant volume (`speak.js`) remote video, the screen stage and camera toggle (`callvideo.js`) and the call core: call state, banner and timer, mute/deafen, participant grid, group calls, connection state and ringing (`calls.js`) local storage access `getDB`/`saveDB` (`storage.js`) chat rendering (`render.js`), clipboard image paste (`paste.js`), microphone shortcuts and push-to-talk (`mic.js`), the DataChannel layer (`dc.js`) and the network layer with MQTT connection, `broadcast` routing, outbox and ICE configuration (`net.js`); all of them are plain scripts that load before `app.js` (see the order in `index.html`), `app.js` currently owns most client behavior, `i18n.js` provides translations, and `chat-summary.js` handles chat summaries. `api/` contains the Vercel endpoints. The current frontend is intentionally dependency light, but `app.js` is a large legacy script; see [the architecture notes](docs/ARCHITECTURE.md) for a staged refactoring plan.

## Privacy and security limits

- OpenChat is real time oriented. Undelivered messages may be lost when a peer disconnects.
- Peer to peer connectivity may require STUN/TURN; TURN can relay encrypted transport packets and observe network metadata.
- MQTT and serverless endpoints process metadata needed for discovery and setup.
- Browser local storage is available to scripts running on the same origin. A successful XSS or compromised deployment can undermine client side protections.
- First contact does not establish a real world identity. Compare fingerprints out of band.
- The protocol and implementation have not been independently audited. See [SECURITY-MODEL.md](SECURITY-MODEL.md) and [SECURITY.md](SECURITY.md).

## Contributing

Keep changes small and reviewable, document security relevant behavior, and include reproducible checks for changes to cryptography, signaling, storage, or message parsing. Avoid claims of anonymity or audited end to end security unless supported by independent review.

## License

MIT. See [LICENSE](LICENSE).
