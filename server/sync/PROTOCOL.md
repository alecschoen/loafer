# Loafer sync: the meeting point's protocol (v1)

The meeting point introduces paired Loafers to each other and hands them
short-lived relay credentials. What they sync never passes through it: that
goes device to device over WebRTC data channels, end-to-end encrypted and
pinned to the paired keys (LOAF-209, LOAF-428). The server stores nothing.

One WebSocket per device: `wss://<host>/v1/ws`. Every message is one JSON
object with its type in `"t"`. Keys are the standard base64 of the 32-byte
Ed25519 public key, canonical form.

## Connecting

1. Server: `{"t":"challenge","v":1,"nonce":"<base64, 32 bytes>"}`
2. Device, within 10 s:
   `{"t":"hello","key":"<key>","password":"<the server's password>","sig":"<base64 signature>"}`
   The signature is Ed25519 over the bytes
   `"loafer-sync-v1" 0x00 <host> 0x00 <nonce>`, where `<host>` is the name the
   device connected to, as the server is configured (`SYNC_HOST`).
3. Server: `{"t":"welcome","v":1,"turn":{"urls":[...],"username":"...","credential":"...","ttl":600}}`
   (`turn` absent when the server runs no relay), or `{"t":"error","code":"password"}`
   / `{"t":"error","code":"signature"}` and the connection closes.

A second connection with the same key replaces the first.

## Paired devices

`{"t":"peers","keys":["<key>", ...]}` -- the keys this device is paired with
(at most 64), replacing the last list. The server forwards between two
devices only when each lists the other; it then sends both
`{"t":"presence","key":"<the other>","online":true}`, and `false` when that
stops: one goes, or drops the other from its list.

## Signals

`{"t":"signal","to":"<key>","data":<any JSON, at most 16 KiB>}` reaches that
device as `{"t":"signal","from":"<key>","data":...}`. If it isn't online, or
the two don't both list each other, the sender gets
`{"t":"error","code":"unreachable","to":"<key>"}` -- the same either way.
Loafer uses signals for WebRTC offers, answers and ICE candidates.

## Pairing

For two devices not yet paired, meeting through a one-time code.

- Device A: `{"t":"pair-open","room":"<hex SHA-256 of the code, 64 digits>"}`
  → `{"t":"pair-opened","expires":<unix>}`. Errors: `bad-room`, `busy` (it
  already has one), `room-taken`.
- Device B, with the same code: `{"t":"pair-join","room":"..."}`. Both then
  get `{"t":"pair-peer","key":"<the other's key>"}`. Errors: `no-room`,
  `room-full` (it has had two members), `busy`.
- Either: `{"t":"pair-msg","data":<JSON, at most 16 KiB>}` reaches the other
  as `{"t":"pair-msg","data":...}`.
- `{"t":"pair-close"}`, five minutes passing, or either going ends it:
  both get `{"t":"pair-closed"}`.

The six digits Loafer shows to compare are made on the devices from both
keys and the code; the server can't influence them. A server that swapped
the keys it introduced would make the digits differ.

## Relay credentials

`{"t":"turn"}` → `{"t":"turn","turn":{...}}`, fresh. They are coturn's
`use-auth-secret` kind: the username `<expiry>:<random id>` (never the key),
the password base64 HMAC-SHA1 of it under the secret the server shares with
coturn.

## Limits

- A message: 16 KiB of data (the frame a little more).
- 20 messages a second, bursts of 40: past it, the connection closes.
- 16 connections from one address.
- The server pings every 30 s; no answer closes the connection.
- Unknown types: `{"t":"error","code":"unknown"}`. Malformed JSON closes.
