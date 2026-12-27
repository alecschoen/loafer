# Running a meeting point for Loafer's sync

Loafer syncs directly between your devices, end-to-end encrypted. To find
each other away from home, they need a **meeting point**: a small server you
run. Loafer ships with none set; nothing connects until you set one in
Settings › Your data › Sync between your devices (LOAF-209).

The meeting point is two containers, in `server/sync/` of Loafer's repo:

- **the meeting service** (Go): your Loafers connect to it, prove their keys,
  and it introduces paired devices to each other;
- **coturn**, a relay for the connections that can't go direct (strict
  mobile networks, hotel Wi-Fi). It carries only encrypted bytes.

## What the server sees, and doesn't

- **Sees:** which of your devices are connected, when, and from which
  address; that two of them are paired (each lists the other's public key);
  a pairing code's hash for the five minutes a pairing takes.
- **Never sees:** what you sync. That goes device to device, end-to-end
  encrypted and pinned to the keys your devices exchanged when you paired
  them: the server can't read it, and can't step in between without the six
  digits shown on both screens differing.
- **Stores:** nothing. No database, no files. Restarting it forgets all.
- **Logs:** a count of connected devices every ten minutes. No keys, no
  addresses, no codes. `SYNC_LOG=debug` adds a line per connection and
  disconnection, still without either.

Anyone with the server's password can use it to find their own devices and
relay through it; no one can read what anyone else syncs.

## How pairing protects you

Pairing is the one moment your devices don't know each other yet, so it's
the moment someone could try to step in between. This works the same through
a meeting point and on your home network (LOAF-639).

![Pairing two computers: you start it, type the code and compare the digits; the computers swap sealed numbers, then open them. With someone in between, the digits differ](images/pairing.svg)

**The code brings your two devices together. The digits prove it's really
them.** That's why you compare them, even when the code worked.

| What could happen | What protects you |
|---|---|
| Someone in between, even the meeting point itself, poses as your other device | The two screens show different digits |
| They try to make the digits match | Each device seals its number before it sees the other's, so nobody can pick one that fits |
| They keep trying | A pairing takes one device and one seal. Anything else ends it, and you need a new code |
| Someone uses your code before you do | Your other device shows no digits: click "They don't match" |
| Your other device has an older Loafer, without the seals | Loafer refuses to pair and tells you to update it |

**What it can't do:** compare the digits for you. If you click "They match"
without looking, someone in between can still get in. If you do compare,
their chance is one in a million per code.

The exact messages are in [PROTOCOL.md](../server/sync/PROTOCOL.md).

## What you need

- A machine reachable from the internet, with Docker and Docker Compose.
- A name for it (e.g. `sync.example.com`) and a TLS certificate for the name.
- A reverse proxy that does TLS for the name (nginx below).
- Ports forwarded to the machine: **3478** UDP and TCP, **5349** TCP, and
  **49160–49200** UDP. 443 is the reverse proxy's, as usual.

## Setting it up

1. Copy `server/sync/` to the machine. In it, `cp .env.example .env` and fill
   in `.env`:
   - `SYNC_HOST`: the name, exactly as you'll type it into Loafer;
   - `SYNC_PASSWORD` and `SYNC_TURN_SECRET`: each from
     `openssl rand -base64 32`. The password goes into each Loafer; the
     secret never leaves the server;
   - `SYNC_TLS_CERT`, `SYNC_TLS_KEY`: the certificate files for the name,
     for the relay's TLS port.
2. `docker compose up -d --build`
3. The reverse proxy: send `wss://<name>/v1/ws` to `127.0.0.1:8085`, with
   the WebSocket upgrade and a long read timeout. nginx:

   ```nginx
   server {
       listen 443 ssl;
       server_name sync.example.com;
       ssl_certificate     /etc/letsencrypt/live/sync.example.com/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/sync.example.com/privkey.pem;

       location /v1/ws {
           proxy_pass http://127.0.0.1:8085;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection "upgrade";
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_read_timeout 1h;
           proxy_send_timeout 1h;
       }
       location / { return 404; }
   }
   ```

   If your proxy runs in a Docker container (Nginx Proxy Manager, say), it
   can't reach the machine's 127.0.0.1. Put the meeting point on the
   proxy's Docker network instead, and forward to it by name:
   `cp compose.override.example.yaml compose.override.yaml`, then in `.env`
   set `SYNC_PROXY_NETWORK` to the proxy's network and `SYNC_TRUSTED_PROXY`
   to the proxy container's name. The proxy forwards to `loafer-sync`, port
   `8085`, with WebSockets on. Both files are git-ignored. The name is
   looked up through Docker's DNS each minute, so a recreated proxy container
   is still trusted, and the per-address limits see your devices' real
   addresses.
4. The router: forward the ports above to the machine. Behind a router,
   also tell the relay its public address in `.env`, as `public/private`:
   `SYNC_EXTERNAL_IP=203.0.113.7/192.168.1.10`. Without it, a device away
   from home is handed the relay's home address and can't reach it. Then
   `docker compose up -d` again.
5. In each Loafer: Settings › Your data › Sync between your devices, the
   name and the password, then pair them.

## Checking it

`server/sync/check.sh` builds and runs the stack on loopback only and checks
it from outside: two test devices pair and signal, a wrong password is
refused, and the relay takes the meeting point's credentials, refuses a
wrong one, refuses to relay into a private network and allows a public
address. `go test ./...` in `server/sync/` checks the service's rules one by
one. Both need Go and Docker.

## Keeping it up to date

Both containers face the internet. Update when Loafer does:
`git pull` (or copy the new `server/sync/`), then
`docker compose pull && docker compose up -d --build`. coturn's image is
pinned to an exact release (`coturn/coturn:4.19.1`), so a pull never moves
it: bump the tag in `compose.yaml` when coturn releases, after reading its
upgrade notes for removed options.

## Without one: the home network

You don't need a meeting point if your devices are on the same network.
In Settings › Your data › Sync, "Or only on your home network" (or "On
your home network" beside a meeting point) has them find each other there
directly; off, the default, nothing listens or announces (LOAF-431).

- They use one multicast group of the local network, `239.255.70.83`, UDP
  port **47671**, one hop: it never leaves the network. A firewall (ufw,
  firewalld) needs that port allowed in, and WebRTC's own UDP ports
  between the devices.
- What they send there names no one: each message has a fresh random
  nonce and, for each paired device, a tag only that device can recognise.
  Pairing, while a code is typed, is the one time keys are exchanged.
- Away from home they wait until they're back, unless a meeting point is
  set too.
