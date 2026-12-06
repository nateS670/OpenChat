# Design note: what a chat message signature covers

Status: **Option A implemented** (`sig2`). Written after adding `tests/protocol.test.js`, which pins behavior. The local reply lookup is also implemented (`_resolveReplyQuote` in `utils.js`). Still open: flagging a missing `sig2` from peers known to send it.

## Before the change

The sections below describe the v1 behavior that motivated the change. Implementation: `_msgSigCanonV2`, `_msgFileHashHex` in `crypto.js`; `_signMessageContentV2`, `_verifyMessageSig` and the `broadcast()` hook in `app.js`; tests in `tests/protocol.test.js` and `tests/e2e.test.js`.

`broadcast()` signs every `private_msg` and `group_msg` once with the sender's identity key (`_signMessageContent`) and stores the result in `msg.sig`. Receivers call `_verifyMessageSig` and show "signature could not be verified" only when a signature exists and is wrong. No signature, or no known key, is silent.

The signed string (`_msgSigCanon`) is:

```
id | from | text | time | fileType | fileName
```

### Gaps (all pinned as "KNOWN LIMITATION" tests)

1. **`fileData` is not signed.** The content of a file or GIF can change without invalidating the signature. `fileName` and `fileType` are signed, the bytes are not.
2. **`replyTo` is not signed.** The quoted author and text are whatever the sender wrote. A sender can display a made up quote attributed to a third person, and even a signed message carries it.
3. **Field boundaries are ambiguous.** Fields are joined with `|` and not escaped, so `text="a", time="b|c"` and `text="a|b", time="c"` produce the same signed string. Moving the split keeps the signature valid.
4. Not covered by design and fine: `reactions`, `edited`, delivery state, `_sigVerified`. These are mutable or local.
5. `msg_edit` carries no signature. It is protected only by the e2e transport check (`d._isE2E`) and the owner check, which is reasonable but worth knowing.

## How serious is it?

Be careful not to overstate this. Messages normally travel over a WebRTC DataChannel (DTLS) and, when the peer key is known, inside an ECDH derived AES-GCM packet (`k: "e2e"`). An outside party on the network cannot modify those. The signature is a second layer. Realistic exposure:

- **Packets encrypted with the shared bootstrap key** (`k: "bs"`, used when no peer key is known yet). That key is served by `/api/bootstrap-key` to any allowed origin, so it is not secret from whoever operates or reaches that path. For these packets the signature is the only integrity check, and gaps 1 to 3 apply fully.
- **A malicious or modified client as sender.** Gap 2 applies: it can attribute a fake quote to someone else. This is not about tampering in transit.
- Group fan out is one packet per member, so there is no relay that could alter a message for others.

Conclusion: worth closing, low urgency, and the fix must not make mixed version conversations show false warnings.

## Constraint: mixed versions

A receiver on an older version recomputes the v1 string from the fields it sees and verifies `msg.sig`. If a new sender simply signs a bigger string into `sig`, every old receiver reports "signature could not be verified" for every message. So `sig` must keep meaning v1 for as long as old clients exist.

## Options

**A. Add a second signature (recommended).** Keep `sig` (v1, unchanged). Add `sig2` over a v2 string. Old clients ignore `sig2`. New clients verify `sig2` when present, fall back to v1 when absent, and remember which one they verified.
- Cost: one extra Ed25519/ECDSA signature (microseconds) and about 90 bytes per message.
- No flag day. Old and new clients keep working.
- v1 gaps stay open for conversations with old clients, which is unavoidable.

**B. Replace `sig` with a v2 signature behind a version marker.** Cleaner wire format, but breaks every old receiver as described above unless all clients update together. Not recommended while the app is deployed as a static site that users keep cached.

**C. Do nothing, document it.** Acceptable if the bootstrap key fallback is removed or rare in practice. Does not fix the fake quote (gap 2).

## Proposed v2 string

Unambiguous and deterministic, with no hand rolled delimiter:

```js
JSON.stringify([
  'oc-msg-sig-v2',
  id, from, text, time, fileType, fileName,
  fileSize ?? null,
  fileHashHex,                 // SHA-256 of fileData, or '' when there is no file
  replyTo ? [replyTo.id, replyTo.from, replyTo.text] : null,
])
```

- `JSON.stringify` of an array of strings and numbers is injective, which fixes gap 3.
- Hash the file instead of signing it directly: `fileData` can be up to 15M characters (`MAX_INCOMING_FILE_CHARS`). Signing a 32 byte digest keeps signing cheap. The receiver hashes what it received and compares before accepting.
- The domain prefix `oc-msg-sig-v2` prevents a v1 signature from being replayed as v2.
- Inline data URLs (GIFs, small files) are hashed as is. Placeholders such as `__session__...` are replaced locally after receipt, so verify before that replacement.

## Receiver behavior

| Message has | Result | UI |
| --- | --- | --- |
| `sig2` valid | verified, full coverage | nothing |
| `sig2` invalid | tampered | warning (as today) |
| only `sig`, valid | verified, partial coverage | nothing (old client) |
| only `sig`, invalid | tampered | warning (as today) |
| neither | unsigned | nothing |

Implemented after 3.8.2 (`_checkSig2Downgrade`): instead of relying on `peerVersions`, the receiving device remembers (per account and sender, in `localStorage`) that it has seen a valid `sig2` from that sender. A later message without `sig2` is marked `_sigDowngrade` and shows a soft "Old signature format" badge. It is deliberately not the red warning, because a real user can also write from an older device or tab.

## Independent of the signature: fix the fake quote locally

Gap 2 can be reduced with no protocol change. When rendering a reply preview, look up `replyTo.id` in the local message list. If found, show the local author and text and ignore the ones in the message. If not found, show the quote marked as unverified. This is a small change in `renderChat` and could ship first.

## Rollout and tests

1. Local reply lookup (no wire change).
2. Add `_msgSigCanonV2` and `sig2` creation and verification. Keep `sig` untouched.
3. Tests, in `tests/protocol.test.js`:
   - v2 detects tampering of `fileData`, `replyTo.*` and every field, including boundary shifting.
   - v1 vectors stay byte for byte identical (so old clients keep verifying).
   - A message with both signatures verifies on a simulated old client (v1 only code path).
   - Downgrade table above.
4. Release note: mixed version conversations are fully supported; coverage is complete only between updated clients.
5. Optional later step: flag missing `sig2` from peers known to support it.

## Decision needed

Pick A, B or C. Recommendation: do the local reply lookup now and implement A afterwards.
