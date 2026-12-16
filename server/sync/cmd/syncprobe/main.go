// syncprobe: check.sh's client for a running meeting point and relay. Not
// shipped in the container.
//
//	syncprobe pair  <ws url> <password> <host>    two devices pair, list each other, signal
//	syncprobe deny  <ws url> <host>               a wrong password is refused
//	syncprobe relay <ws url> <password> <host> <turn host:port>
//	                                              the relay's credentials work, and it refuses
//	                                              a private peer while allowing a public one
package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"time"

	"github.com/coder/websocket"
)

type msg map[string]any

type dev struct {
	ws   *websocket.Conn
	key  string
	priv ed25519.PrivateKey
	turn map[string]any
}

func fail(f string, a ...any) {
	fmt.Fprintf(os.Stderr, "FAIL "+f+"\n", a...)
	os.Exit(1)
}

func (d *dev) send(m msg) {
	b, _ := json.Marshal(m)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := d.ws.Write(ctx, websocket.MessageText, b); err != nil {
		fail("write: %v", err)
	}
}

func (d *dev) read() msg {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, b, err := d.ws.Read(ctx)
	if err != nil {
		return msg{"t": "closed", "err": err.Error()}
	}
	var m msg
	json.Unmarshal(b, &m)
	return m
}

func (d *dev) expect(t string) msg {
	m := d.read()
	if m["t"] != t {
		fail("want %s, got %v", t, m)
	}
	return m
}

func connect(url, pass, host string) (*dev, msg) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		fail("dial %s: %v", url, err)
	}
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	d := &dev{ws: ws, key: base64.StdEncoding.EncodeToString(pub), priv: priv}
	ch := d.expect("challenge")
	nonce, _ := base64.StdEncoding.DecodeString(ch["nonce"].(string))
	m := append([]byte("loafer-sync-v1\x00"+host+"\x00"), nonce...)
	d.send(msg{"t": "hello", "key": d.key, "password": pass, "sig": base64.StdEncoding.EncodeToString(ed25519.Sign(priv, m))})
	w := d.read()
	if t, _ := w["turn"].(map[string]any); t != nil {
		d.turn = t
	}
	return d, w
}

func main() {
	if len(os.Args) < 2 {
		fail("usage: see the header")
	}
	switch os.Args[1] {
	case "pair":
		url, pass, host := os.Args[2], os.Args[3], os.Args[4]
		a, w := connect(url, pass, host)
		if w["t"] != "welcome" {
			fail("a not welcomed: %v", w)
		}
		b, w := connect(url, pass, host)
		if w["t"] != "welcome" {
			fail("b not welcomed: %v", w)
		}
		sum := sha256.Sum256([]byte("probe-" + a.key))
		room := hex.EncodeToString(sum[:])
		a.send(msg{"t": "pair-open", "room": room})
		a.expect("pair-opened")
		b.send(msg{"t": "pair-join", "room": room})
		if a.expect("pair-peer")["key"] != b.key || b.expect("pair-peer")["key"] != a.key {
			fail("pairing introduced the wrong keys")
		}
		a.send(msg{"t": "pair-close"})
		a.expect("pair-closed")
		b.expect("pair-closed")
		a.send(msg{"t": "peers", "keys": []string{b.key}})
		b.send(msg{"t": "peers", "keys": []string{a.key}})
		b.expect("presence")
		a.expect("presence")
		a.send(msg{"t": "signal", "to": b.key, "data": msg{"probe": 1}})
		if s := b.expect("signal"); s["from"] != a.key {
			fail("signal from the wrong key: %v", s)
		}
		fmt.Println("ok   two devices paired, listed each other, and signalled")
	case "deny":
		url, host := os.Args[2], os.Args[3]
		_, w := connect(url, "certainly-not-the-password", host)
		if w["t"] != "error" || w["code"] != "password" {
			fail("a wrong password was let in: %v", w)
		}
		fmt.Println("ok   a wrong password is refused")
	case "relay":
		url, pass, host, turnAddr := os.Args[2], os.Args[3], os.Args[4], os.Args[5]
		d, w := connect(url, pass, host)
		if w["t"] != "welcome" || d.turn == nil {
			fail("no relay credentials: %v", w)
		}
		if err := checkRelay(turnAddr, d.turn["username"].(string), d.turn["credential"].(string)); err != nil {
			fail("%v", err)
		}
	default:
		fail("unknown command %q", os.Args[1])
	}
}
