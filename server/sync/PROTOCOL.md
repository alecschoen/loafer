# Loafer sync: the meeting point's protocol (v1)

The meeting point introduces paired Loafers to each other and hands them
short-lived relay credentials. What they sync never passes through it: that
goes device to device over WebRTC data channels, end-to-end encrypted and
pinned to the paired keys (LOAF-209, LOAF-428). The server stores nothing.

One WebSocket per device: `wss://<host>/v1/ws`. (`/healthz` answers `ok` to a
plain request while the server is up.) Every message is one JSON
object with its type in `"t"`, and an error is
`{"t":"error","code":"<what>"}`; all of them are listed at the end. Keys are the standard base64 of the 32-byte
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

Anything but a `hello`, or none in time, closes the connection without an
error. A second connection with the same key replaces the first.

## Paired devices

`{"t":"peers","keys":["<key>", ...]}` -- the keys this device is paired with
(at most 64), replacing the last list. One wrong key in it, or the device's
own, refuses the whole list (`bad-key`), and more than 64 do too
(`too-many-peers`); the last list then stays. The server forwards between two
devices only when each lists the other; it then sends both
`{"t":"presence","key":"<the other>","online":true}`, and `false` when that
stops: one goes, or drops the other from its list.

## Signals

`{"t":"signal","to":"<key>","data":<any JSON, at most 16 KiB>}` reaches that
device as `{"t":"signal","from":"<key>","data":...}`. If it isn't online, or
the two don't both list each other, the sender gets
`{"t":"error","code":"unreachable","to":"<key>"}` -- the same either way.

Loafer uses signals to set up a WebRTC connection. The server doesn't look at
their `data`:

- `{"t":"offer","sdp":"..."}` and `{"t":"answer","sdp":"..."}`, the two sides'
  descriptions;
- `{"t":"cand","c":{...}}`, an ICE candidate as WebRTC writes it.

## Pairing

For two devices not yet paired, meeting through a one-time code.

- Device A: `{"t":"pair-open","room":"<hex SHA-256 of the code, 64 digits>"}`
  → `{"t":"pair-opened","expires":<unix>}`. The digits are lower-case. Errors: `bad-room`, `busy` (it
  already has one), `room-taken`.
- Device B, with the same code: `{"t":"pair-join","room":"..."}`. Both then
  get `{"t":"pair-peer","key":"<the other's key>"}`. Errors: `no-room`,
  `room-full` (it has had two members), `busy`.
- Either: `{"t":"pair-msg","data":<JSON, at most 16 KiB>}` reaches the other
  as `{"t":"pair-msg","data":...}`. With no one else in the room: `no-peer`.
- `{"t":"pair-close"}`, five minutes passing, or either going ends it:
  both get `{"t":"pair-closed"}`.

The room's name is a hash so the code isn't written out, not to hide it: a code
is two words from a short list and two digits, and whoever sees the hash finds
the code by trying them all. Nothing rests on the code staying secret from the
server. The digits below are what proves the other device.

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

## Between two linked devices

This never passes through the server. The device that offers opens one ordered
data channel, `loafer-sync`, and each message on it is a JSON object too:

1. `{"t":"auth","sig":"<base64>"}`, from both, first: the signature, with the
   device's key, of `loafer-dtls-v1`, a zero byte, its own key, the other's
   key, a zero byte, its own certificate's fingerprint, a zero byte and the
   other's. A fingerprint is the one in the description, as
   `sha-256 AB:CD:...`. A server that put itself in between has a certificate
   of its own on each side, so the signature doesn't fit and the link is
   closed. Nothing else is read before both have proved their keys.
2. `{"t":"state","json":"...","reply":true|false}`: what this device syncs, as
   the parts switched on in Settings have it. With `reply` the other answers
   with its own.
3. `{"t":"setup","mode":"..."}`, once after pairing, when one side chose how
   the two start out.

A message over 60,000 characters goes in pieces,
`{"t":"chunk","id":"...","i":<which>,"n":<how many>,"s":"..."}`, 200 at most.

## On the home network

Without a meeting point, two devices on one network find each other
themselves (LOAF-431). The signals, the pairing messages and the link above
stay the same; only the way they travel differs, and there is no relay.

They go as UDP datagrams to the multicast group `239.255.70.83`, port 47671,
one hop. A datagram is the base64 signature, a line break, and a JSON object,
32 KiB at most together. The signature is of `loafer-lan-v1`, a zero byte and
the JSON as sent. Every object has:

- `"v":1` and its type in `"t"`;
- `"n"`, 16 random bytes in base64;
- `"s"`, the time in milliseconds. Two minutes off, or not newer than the
  sender's last, and the datagram is dropped.

It names no sender. `"k"` holds a tag for each paired device it is for: the
first 12 bytes, in base64, of SHA-256 of `loafer-lan-tag-v1`, a zero byte, the
sender's key, the receiver's key and the 16 random bytes. Only the two can tell
whose it is.

| Type | When | What it adds |
|---|---|---|
| `beacon` | Every 4 seconds; 13 without one and the device is gone | `"r"`, the room, while a code is shown |
| `signal` | As above, to one device | `"d"`, the data |
| `pair-join` | The device where the code is typed, once it hears the room | `"r"`, and its key in `"f"` |
| `pair-ack` | The device showing the code | `"r"`, `"f"`, and the other's key in `"o"` |
| `pair-msg` | As above | `"r"`, `"f"`, `"o"`, and `"d"`, the data |
| `pair-close` | Either ends it | `"r"`, `"f"`, `"o"` |

The pairing types have no tags: the two aren't paired yet, so they carry the
keys themselves. That is the only time a key is sent there. A code no one
answers within 9 seconds is given up.

## Relay credentials

`{"t":"turn"}` → `{"t":"turn","turn":{...}}`, fresh. They are coturn's
`use-auth-secret` kind: the username `<expiry>:<random id>` (never the key),
the password base64 HMAC-SHA1 of it under the secret the server shares with
coturn.

## Limits

- A message: 16 KiB of data (`too-big`). One that is larger still, by 4 KiB for
  the rest of the message, closes the connection.
- 20 messages a second, bursts of 40: past it, the connection closes.
- 16 connections from one address. One more gets HTTP 429 instead of a
  WebSocket.
- The server pings every 30 s, and a device has 10 s to answer before the
  connection closes.
- A device that doesn't read what it is sent, 64 messages behind or 10 s on
  one, is let go.
- Malformed JSON closes the connection.

## Errors

| Code | After | Why |
|---|---|---|
| `password`, `signature` | `hello` | Refused, and the connection closes |
| `too-many-peers` | `peers` | More than 64 keys |
| `bad-key` | `peers` | A key that isn't one, or the device's own |
| `unreachable` | `signal` | Not online, not paired both ways, or no data; `to` says which device |
| `bad-room` | `pair-open` | The name isn't 64 lower-case hex digits |
| `room-taken` | `pair-open` | Another device has a room of that name |
| `busy` | `pair-open`, `pair-join` | This device is in a room already |
| `no-room` | `pair-join` | No such room, or its five minutes passed |
| `room-full` | `pair-join` | It has had two members |
| `no-peer` | `pair-msg` | No one else in the room, or no data |
| `too-big` | Any | More than 16 KiB of data |
| `unknown` | Any | A type the server doesn't know |

After all but the first two the connection stays open.
