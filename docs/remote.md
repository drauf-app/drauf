# Remote access (iOS app) — wire contract v1

Remote access (#142) lets the native iOS app reach a home-hosted drauf
instance from anywhere, without a domain, certificate, port forwarding or
VPN. The transport is a WebRTC data channel terminated by the drauf server
itself; the only publicly exposed component is a tiny, content-blind
signaling relay ([drauf-app/drauf-signal](https://github.com/drauf-app/drauf-signal)).

This document freezes protocol v1 between the server and the iOS app.
Changing any shape below requires bumping the version and coordinating a
client release.

## Security model

- **DTLS is the end-to-end transport security.** The data channel is
  encrypted between the app and the home server; TURN servers and relays
  forward ciphertext.
- **Every signaling payload is encrypted with a per-device pre-shared key
  before it reaches the relay.** The SDP — including the DTLS fingerprint —
  travels inside this envelope, so even a fully compromised relay cannot
  read sessions or mount a man-in-the-middle; the worst case is denial of
  service.
- The PSK is provisioned by scanning a QR code at home, once per device.
  Devices are individually revocable; revoking one rotates nothing else.
- The server connects **outbound** to the relay. The drauf instance itself
  stays unexposed.

## Configuration (server)

| Variable                                             | Default         | Meaning                                                                                                                       |
| ---------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `REMOTE_ENABLED`                                     | `false`         | Master switch; everything below is inert without it.                                                                          |
| `REMOTE_SIGNAL_URL`                                  | –               | WebSocket URL of the signaling relay, e.g. `wss://relay.example/v1`. Required when enabled.                                   |
| `REMOTE_ICE_SERVERS`                                 | Cloudflare STUN | JSON array of `{urls, username?, credential?}`. Included in pairing payloads.                                                 |
| `REMOTE_TURN_CF_KEY_ID` / `REMOTE_TURN_CF_API_TOKEN` | –               | Optional pair: mint short-lived Cloudflare TURN credentials on demand (served via `ice-request`, never embedded in QR codes). |

The bridge targets the server's own loopback port, so `HOST` must include
the loopback interface (the default `0.0.0.0` does).

Reliability expectation: STUN-only hole punching fails on symmetric
carrier-grade NAT (measured on a German mobile network); configuring TURN
is the reliability knob.

A failed credential mint never blocks a connection attempt: peers fall back
to STUN only (or to still-valid earlier credentials). The typical symptom is
that remote access works on WiFi but not on mobile data. To make that
visible, `GET /api/admin/remote/status` reports `turn.state`:
`unconfigured`, `unknown` (keys set, nothing minted yet), `ok` or `failing`.
When it fails, it also includes `lastError` and `lastErrorAt`. The admin
settings show it next to the relay status.

Requesting the status triggers a mint attempt when none has been made yet,
or when the last failure is older than a minute. A wrong token therefore
shows up as soon as an admin opens the settings, not only after the first
phone fails.

## Pairing payload (QR code)

Rendered by the admin settings, scanned once by the app, returned exactly
once by `POST /api/admin/remote/devices`:

```json
{
  "v": 1,
  "type": "drauf-remote",
  "instance": "<22-char base64url instance id>",
  "device": "<device id>",
  "psk": "<base64url, 32 bytes>",
  "signalUrl": "wss://relay.example/v1",
  "iceServers": [{ "urls": ["stun:stun.cloudflare.com:3478"] }]
}
```

`instance` is derived from the server's Ed25519 public key
(`base64url(sha256(raw key))`, truncated to 22 chars) — the relay verifies
a signature over its connection nonce before accepting the registration,
so the id cannot be squatted.

## Signaling envelopes

The relay shuttles opaque strings. Each one is:

```json
{ "v": 1, "d": "<device id>", "n": "<base64url 12-byte IV>", "c": "<base64url ciphertext+tag>" }
```

- Cipher: AES-256-GCM, key = the device's 32-byte PSK.
- Plaintext: `deflate-raw(JSON(message))` (compression keeps SDPs well
  under the relay's 6144-char payload limit).
- AAD: `drauf-remote/1:<device id>:<direction>` with direction `c2s`
  (app → server) or `s2c` (server → app). An envelope can neither be
  re-targeted at another device nor reflected back at its sender.

Messages (after decryption):

| Direction    | Message                                                        |
| ------------ | -------------------------------------------------------------- |
| app → server | `{ "t": "ice-request", "ts": <unix ms> }`                      |
| server → app | `{ "t": "ice-config", "iceServers": [...] }`                   |
| app → server | `{ "t": "offer", "sdp": "...", "ts": <unix ms> }`              |
| server → app | `{ "t": "answer", "sdp": "..." }`                              |
| server → app | `{ "t": "error", "code": "stale" \| "busy" \| "bad_message" }` |

- `ts` guards against replayed captures; the server rejects a skew beyond
  5 minutes with `error: stale`.
- **Vanilla ICE:** offer and answer carry the complete candidate set (wait
  for gathering to finish before sending). No trickle messages exist in v1.
- `ice-request` before offering returns the current ICE server list,
  including freshly minted short-lived TURN credentials when configured.
- A new offer for a device replaces its previous session.

## Relay protocol

The app talks to the relay as an anonymous client; the frames
(`challenge → hello → ok → msg/gone/err`) are specified in the
[drauf-signal README](https://github.com/drauf-app/drauf-signal). The app
only needs: send `{"t":"hello","v":1,"role":"client","instance":"<id>"}`
after the challenge, then exchange `{"t":"msg","payload":"<envelope>"}`
frames. Signaling is needed only at session setup — a relay outage never
drops an established data channel.

## Mux protocol (inside the data channel)

One data channel per session; every message is one binary frame:

```
byte 0        frame type
bytes 1..4    stream id (big-endian u32)
bytes 5..     payload (max 16384 bytes)
```

| Type   | Name  | Semantics                                                        |
| ------ | ----- | ---------------------------------------------------------------- |
| `0x00` | CTRL  | Stream id 0 only; JSON payload (below).                          |
| `0x01` | OPEN  | App opens a stream; the server connects it to its own HTTP port. |
| `0x02` | DATA  | Stream bytes (chunk to ≤ 16384).                                 |
| `0x03` | END   | Half-close (TCP FIN).                                            |
| `0x04` | RESET | Hard close. Receiving RESET for an unknown stream is a no-op.    |

- Only the app opens streams in v1; stream ids are app-chosen, > 0.
- Each stream carries **plain HTTP 1.1** against the server — the full
  REST and WebSocket API works unchanged, auth stays bearer tokens. No TLS
  inside the channel: DTLS already covers it.
- CTRL messages: `{"t":"ping"}` → `{"t":"pong"}`, and
  `{"t":"ice-request"}` → `{"t":"ice-config","iceServers":[...]}` (lets the
  server push rotated TURN credentials without re-pairing).

## Scope notes

- The web app/PWA stays LAN/VPN-only by design; browsers cannot run
  WebRTC from service workers. The tunnel/reverse-proxy route (#141)
  remains the documented ops alternative.
- A fresh OIDC login needs the identity provider reachable (true on every
  transport). Refresh tokens rotate with a 30-day window, so pairing and
  logging in at home once suffices for a regularly used device; local
  accounts work as a remote fallback.
