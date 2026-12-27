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

What Loafer's devices say to each other in `pair-msg` (LOAF-639), each way,
in this order. The server only passes it on.

1. `{"t":"commit","commit":"<base64>"}`, once introduced. Each device picks a
   number, 32 random bytes, and sends only its seal: SHA-256 of
   `loafer-commit-v1`, a zero byte, its own key, the other's key, a zero byte,
   the room, a zero byte and the number. Keys are their 32 bytes; the room is
   its 64 digits.
2. `{"t":"hello","name":"...","nonce":"<base64>","sig":"<base64>"}`, once the
   other's seal is in: the number itself, and the signature of
   `loafer-pair-v2`, a zero byte, its own key, the other's key, a zero byte,
   the room, a zero byte, its own seal and the other's. The device receiving
   it checks the number against the seal and the signature against the key.
3. `{"t":"confirm","match":true|false}`, once its user has compared.

The six digits to compare are the first four bytes, as a big-endian number
modulo 1,000,000, of SHA-256 of `loafer-sas-v2`, a zero byte, each device's
key followed by its number (the smaller of the two first), a zero byte and
the code. No side can choose its number knowing the other's, so a server that
swapped the keys it introduced makes the digits differ, but for one chance in
a million per code: that is why they have to be compared.

A pairing takes one device and one seal each way. A second of either, or a
number or signature that doesn't fit, ends it, and trying again takes a new
code. A `hello` without a number is a Loafer from before this, and is refused:
the user is told to update that device.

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
