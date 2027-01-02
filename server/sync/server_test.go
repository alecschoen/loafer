package main

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const testPass = "a-test-password-long-enough"
const testSecret = "a-test-turn-secret-that-is-long-enough!!"

func testHub(t *testing.T, mod func(*config)) (*hub, string) {
	t.Helper()
	cfg := config{Host: "sync.test", Password: testPass, TurnSecret: testSecret,
		TurnURLs: []string{"turn:sync.test:3478"}}
	if mod != nil {
		mod(&cfg)
	}
	h := newHub(cfg)
	srv := httptest.NewServer(h.routes())
	t.Cleanup(srv.Close)
	return h, "ws" + strings.TrimPrefix(srv.URL, "http") + "/v1/ws"
}

type tclient struct {
	t    *testing.T
	ws   *websocket.Conn
	key  string
	priv ed25519.PrivateKey
}

func newKey() (string, ed25519.PrivateKey) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	return base64.StdEncoding.EncodeToString(pub), priv
}

func dial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, resp, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		code := 0
		if resp != nil {
			code = resp.StatusCode
		}
		t.Fatalf("dial: %v (%d)", err, code)
	}
	t.Cleanup(func() { ws.CloseNow() })
	return ws
}

func (c *tclient) send(m any) {
	c.t.Helper()
	b, _ := json.Marshal(m)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := c.ws.Write(ctx, websocket.MessageText, b); err != nil {
		c.t.Fatalf("write: %v", err)
	}
}

func readMsg(ws *websocket.Conn, d time.Duration) (serverMsg, error) {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	_, b, err := ws.Read(ctx)
	if err != nil {
		return serverMsg{}, err
	}
	var m serverMsg
	return m, json.Unmarshal(b, &m)
}

func (c *tclient) expect(t string) serverMsg {
	c.t.Helper()
	m, err := readMsg(c.ws, 3*time.Second)
	if err != nil {
		c.t.Fatalf("waiting for %q: %v", t, err)
	}
	if m.T != t {
		c.t.Fatalf("got %q (%s), want %q", m.T, m.Code, t)
	}
	return m
}

// Connected and authenticated, with a hello signed as given.
func connectAs(t *testing.T, url, pass, host string) (*tclient, serverMsg) {
	t.Helper()
	ws := dial(t, url)
	key, priv := newKey()
	c := &tclient{t: t, ws: ws, key: key, priv: priv}
	ch := c.expect("challenge")
	nonce, _ := base64.StdEncoding.DecodeString(ch.Nonce)
	sig := ed25519.Sign(priv, authMessage(host, nonce))
	c.send(clientMsg{T: "hello", Key: key, Password: pass, Sig: base64.StdEncoding.EncodeToString(sig)})
	m, err := readMsg(ws, 3*time.Second)
	if err != nil {
		t.Fatalf("after hello: %v", err)
	}
	return c, m
}

func connect(t *testing.T, url string) *tclient {
	t.Helper()
	c, m := connectAs(t, url, testPass, "sync.test")
	if m.T != "welcome" {
		t.Fatalf("got %q (%s), want welcome", m.T, m.Code)
	}
	return c
}

func closed(ws *websocket.Conn) bool {
	for i := 0; i < 200; i++ {
		if _, err := readMsg(ws, 2*time.Second); err != nil {
			return true
		}
	}
	return false
}

func TestAuthWelcomesWithRelayCredentials(t *testing.T) {
	_, url := testHub(t, nil)
	c, m := connectAs(t, url, testPass, "sync.test")
	if m.T != "welcome" || m.Turn == nil || len(m.Turn.URLs) != 1 || m.Turn.TTL != 600 {
		t.Fatalf("welcome: %+v", m)
	}
	_ = c
}

func TestAuthRefusesWrongPassword(t *testing.T) {
	_, url := testHub(t, nil)
	c, m := connectAs(t, url, "not-the-password-at-all", "sync.test")
	if m.T != "error" || m.Code != "password" || !closed(c.ws) {
		t.Fatalf("wrong password: %+v", m)
	}
}

func TestAuthRefusesBadSignature(t *testing.T) {
	_, url := testHub(t, nil)
	ws := dial(t, url)
	c := &tclient{t: t, ws: ws}
	c.expect("challenge")
	key, _ := newKey()
	_, other := newKey()
	sig := ed25519.Sign(other, []byte("anything"))
	c.send(clientMsg{T: "hello", Key: key, Password: testPass, Sig: base64.StdEncoding.EncodeToString(sig)})
	if m := c.expect("error"); m.Code != "signature" || !closed(ws) {
		t.Fatalf("bad signature: %+v", m)
	}
}

// A challenge answered for another server's name is refused: a hostile
// server can't relay its challenge to ours.
func TestAuthBindsTheHost(t *testing.T) {
	_, url := testHub(t, nil)
	c, m := connectAs(t, url, testPass, "evil.example")
	if m.T != "error" || m.Code != "signature" || !closed(c.ws) {
		t.Fatalf("other host: %+v", m)
	}
}

func TestAuthTimesOut(t *testing.T) {
	_, url := testHub(t, func(c *config) { c.AuthTimeout = 200 * time.Millisecond })
	ws := dial(t, url)
	(&tclient{t: t, ws: ws}).expect("challenge")
	if !closed(ws) {
		t.Fatal("still open without a hello")
	}
}

func TestSignalsOnlyBetweenMutualPeers(t *testing.T) {
	_, url := testHub(t, nil)
	a, b := connect(t, url), connect(t, url)
	a.send(clientMsg{T: "peers", Keys: []string{b.key}})
	// b doesn't list a yet: nothing gets through.
	a.send(clientMsg{T: "signal", To: b.key, Data: json.RawMessage(`{"sdp":"x"}`)})
	if m := a.expect("error"); m.Code != "unreachable" {
		t.Fatalf("one-sided: %+v", m)
	}
	b.send(clientMsg{T: "peers", Keys: []string{a.key}})
	if m := b.expect("presence"); m.Key != a.key || !*m.Online {
		t.Fatalf("b presence: %+v", m)
	}
	if m := a.expect("presence"); m.Key != b.key || !*m.Online {
		t.Fatalf("a presence: %+v", m)
	}
	a.send(clientMsg{T: "signal", To: b.key, Data: json.RawMessage(`{"sdp":"x"}`)})
	if m := b.expect("signal"); m.From != a.key || string(m.Data) != `{"sdp":"x"}` {
		t.Fatalf("signal: %+v", m)
	}
	// a stops listing b: both hear it, and signals stop.
	a.send(clientMsg{T: "peers", Keys: []string{}})
	if m := a.expect("presence"); *m.Online {
		t.Fatalf("a off: %+v", m)
	}
	if m := b.expect("presence"); *m.Online {
		t.Fatalf("b off: %+v", m)
	}
	b.send(clientMsg{T: "signal", To: a.key, Data: json.RawMessage(`1`)})
	if m := b.expect("error"); m.Code != "unreachable" {
		t.Fatalf("after unpairing: %+v", m)
	}
}

func TestPresenceWhenAPeerLeaves(t *testing.T) {
	_, url := testHub(t, nil)
	a, b := connect(t, url), connect(t, url)
	a.send(clientMsg{T: "peers", Keys: []string{b.key}})
	b.send(clientMsg{T: "peers", Keys: []string{a.key}})
	b.expect("presence")
	a.expect("presence")
	b.ws.Close(websocket.StatusNormalClosure, "")
	if m := a.expect("presence"); m.Key != b.key || *m.Online {
		t.Fatalf("left: %+v", m)
	}
}

func TestPairingRoom(t *testing.T) {
	_, url := testHub(t, nil)
	a, b, c := connect(t, url), connect(t, url), connect(t, url)
	sum := sha256.Sum256([]byte("maple-river-42"))
	room := hex.EncodeToString(sum[:])
	b.send(clientMsg{T: "pair-join", Room: room})
	if m := b.expect("error"); m.Code != "no-room" {
		t.Fatalf("no room yet: %+v", m)
	}
	a.send(clientMsg{T: "pair-open", Room: room})
	a.expect("pair-opened")
	a.send(clientMsg{T: "pair-open", Room: room})
	if m := a.expect("error"); m.Code != "busy" {
		t.Fatalf("second room: %+v", m)
	}
	b.send(clientMsg{T: "pair-join", Room: room})
	if m := a.expect("pair-peer"); m.Key != b.key {
		t.Fatalf("a's peer: %+v", m)
	}
	if m := b.expect("pair-peer"); m.Key != a.key {
		t.Fatalf("b's peer: %+v", m)
	}
	c.send(clientMsg{T: "pair-join", Room: room})
	if m := c.expect("error"); m.Code != "room-full" {
		t.Fatalf("third member: %+v", m)
	}
	a.send(clientMsg{T: "pair-msg", Data: json.RawMessage(`{"confirm":true}`)})
	if m := b.expect("pair-msg"); string(m.Data) != `{"confirm":true}` {
		t.Fatalf("pair-msg: %+v", m)
	}
	b.send(clientMsg{T: "pair-close"})
	a.expect("pair-closed")
	b.expect("pair-closed")
}

func TestPairingRoomExpires(t *testing.T) {
	_, url := testHub(t, func(c *config) { c.RoomTTL = 300 * time.Millisecond })
	a := connect(t, url)
	a.send(clientMsg{T: "pair-open", Room: strings.Repeat("ab", 32)})
	a.expect("pair-opened")
	a.expect("pair-closed")
}

func TestRefusesABadRoomName(t *testing.T) {
	_, url := testHub(t, nil)
	a := connect(t, url)
	a.send(clientMsg{T: "pair-open", Room: "maple-river-42"})
	if m := a.expect("error"); m.Code != "bad-room" {
		t.Fatalf("plain code as a room: %+v", m)
	}
}

// Every error PROTOCOL.md lists leaves the connection open, but for hello's.
func TestRefusedListKeepsTheLast(t *testing.T) {
	_, url := testHub(t, nil)
	a, b := connect(t, url), connect(t, url)
	a.send(clientMsg{T: "peers", Keys: []string{b.key}})
	b.send(clientMsg{T: "peers", Keys: []string{a.key}})
	a.expect("presence")
	b.expect("presence")
	other, _ := newKey()
	for _, list := range [][]string{{other, "not a key"}, {other, a.key}} {
		a.send(clientMsg{T: "peers", Keys: list})
		if m := a.expect("error"); m.Code != "bad-key" {
			t.Fatalf("a wrong key in the list: %+v", m)
		}
	}
	many := make([]string, maxPeers+1)
	for i := range many {
		many[i], _ = newKey()
	}
	a.send(clientMsg{T: "peers", Keys: many})
	if m := a.expect("error"); m.Code != "too-many-peers" {
		t.Fatalf("65 keys: %+v", m)
	}
	// Still paired with b.
	a.send(clientMsg{T: "signal", To: b.key, Data: json.RawMessage(`{"n":1}`)})
	b.expect("signal")
}

func TestPairMessageToNoOne(t *testing.T) {
	_, url := testHub(t, nil)
	a, b := connect(t, url), connect(t, url)
	room := strings.Repeat("ab", 32)
	a.send(clientMsg{T: "pair-open", Room: room})
	a.expect("pair-opened")
	a.send(clientMsg{T: "pair-msg", Data: json.RawMessage(`{}`)})
	if m := a.expect("error"); m.Code != "no-peer" {
		t.Fatalf("alone in the room: %+v", m)
	}
	b.send(clientMsg{T: "pair-open", Room: room})
	if m := b.expect("error"); m.Code != "room-taken" {
		t.Fatalf("a room of that name: %+v", m)
	}
	b.send(clientMsg{T: "pair-open", Room: strings.Repeat("AB", 32)})
	if m := b.expect("error"); m.Code != "bad-room" {
		t.Fatalf("upper-case digits: %+v", m)
	}
	b.send(clientMsg{T: "nonsense"})
	if m := b.expect("error"); m.Code != "unknown" {
		t.Fatalf("an unknown type: %+v", m)
	}
}

func TestSaysItIsUp(t *testing.T) {
	_, url := testHub(t, nil)
	resp, err := http.Get("http" + strings.TrimSuffix(strings.TrimPrefix(url, "ws"), "/v1/ws") + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if b, _ := io.ReadAll(resp.Body); resp.StatusCode != http.StatusOK || string(b) != "ok\n" {
		t.Fatalf("healthz: %d %q", resp.StatusCode, b)
	}
}

func TestMalformedAndHugeClose(t *testing.T) {
	_, url := testHub(t, nil)
	for _, raw := range []string{"{not json", `{"t":"pair-msg","data":"` + strings.Repeat("x", maxMessage+5000) + `"}`} {
		a := connect(t, url)
		if err := a.ws.Write(context.Background(), websocket.MessageText, []byte(raw)); err != nil {
			t.Fatal(err)
		}
		if m, err := readMsg(a.ws, 3*time.Second); err == nil {
			t.Fatalf("still open, and answered %+v", m)
		}
	}
}

func TestDataTooBig(t *testing.T) {
	_, url := testHub(t, nil)
	a := connect(t, url)
	big := `"` + strings.Repeat("x", maxMessage+10) + `"`
	a.send(clientMsg{T: "pair-msg", Data: json.RawMessage(big)})
	if m := a.expect("error"); m.Code != "too-big" {
		t.Fatalf("too big: %+v", m)
	}
}

func TestRateLimitCloses(t *testing.T) {
	_, url := testHub(t, nil)
	a := connect(t, url)
	for i := 0; i < 80; i++ {
		b, _ := json.Marshal(clientMsg{T: "turn"})
		if a.ws.Write(context.Background(), websocket.MessageText, b) != nil {
			break
		}
	}
	if !closed(a.ws) {
		t.Fatal("80 messages at once and still open")
	}
}

func TestConnectionsPerAddress(t *testing.T) {
	_, url := testHub(t, func(c *config) { c.PerIP = 2 })
	dial(t, url)
	dial(t, url)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, resp, err := websocket.Dial(ctx, url, nil)
	if err == nil || resp == nil || resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("third from one address: %v", err)
	}
}

func TestANewConnectionReplacesTheOld(t *testing.T) {
	_, url := testHub(t, nil)
	ws := dial(t, url)
	key, priv := newKey()
	first := &tclient{t: t, ws: ws, key: key, priv: priv}
	ch := first.expect("challenge")
	nonce, _ := base64.StdEncoding.DecodeString(ch.Nonce)
	first.send(clientMsg{T: "hello", Key: key, Password: testPass,
		Sig: base64.StdEncoding.EncodeToString(ed25519.Sign(priv, authMessage("sync.test", nonce)))})
	first.expect("welcome")
	ws2 := dial(t, url)
	second := &tclient{t: t, ws: ws2, key: key, priv: priv}
	ch = second.expect("challenge")
	nonce, _ = base64.StdEncoding.DecodeString(ch.Nonce)
	second.send(clientMsg{T: "hello", Key: key, Password: testPass,
		Sig: base64.StdEncoding.EncodeToString(ed25519.Sign(priv, authMessage("sync.test", nonce)))})
	second.expect("welcome")
	if !closed(ws) {
		t.Fatal("the first connection stayed")
	}
}

func TestTurnCredentials(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	c := makeTurn(testSecret, []string{"turn:x"}, 10*time.Minute, now)
	parts := strings.SplitN(c.Username, ":", 2)
	exp, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || exp != now.Add(10*time.Minute).Unix() || len(parts[1]) != 16 {
		t.Fatalf("username %q", c.Username)
	}
	mac := hmac.New(sha1.New, []byte(testSecret))
	mac.Write([]byte(c.Username))
	if c.Credential != base64.StdEncoding.EncodeToString(mac.Sum(nil)) {
		t.Fatal("credential isn't HMAC-SHA1 of the username")
	}
	if makeTurn("", []string{"turn:x"}, time.Minute, now) != nil || makeTurn(testSecret, nil, time.Minute, now) != nil {
		t.Fatal("credentials without a relay configured")
	}
}

func TestKeysMustBeCanonical(t *testing.T) {
	raw := make([]byte, 32)
	good := base64.StdEncoding.EncodeToString(raw)
	if _, err := parseKey(good); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "abc", base64.StdEncoding.EncodeToString(raw[:31]), base64.RawStdEncoding.EncodeToString(raw)} {
		if _, err := parseKey(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

func TestTrustedProxyByAddressOrName(t *testing.T) {
	byAddr := newProxyMatcher("172.21.0.13", nil)
	if !byAddr.is("172.21.0.13") || byAddr.is("172.21.0.14") {
		t.Fatal("an address is trusted exactly")
	}
	answer := []string{"172.21.0.13"}
	lookups := 0
	byName := newProxyMatcher("nginx", func(string) ([]string, error) {
		lookups++
		return answer, nil
	})
	if !byName.is("172.21.0.13") || byName.is("172.21.0.14") {
		t.Fatal("a name is trusted at the address it resolves to")
	}
	if byName.is("not an address") {
		t.Fatal("a connection's address that isn't one is never trusted")
	}
	if lookups != 1 {
		t.Fatalf("looked up %d times within a minute, want 1", lookups)
	}
	// The container recreated with a new address: trusted once the minute
	// is up, the old one no longer.
	answer = []string{"172.21.0.20"}
	byName.at = byName.at.Add(-2 * time.Minute)
	if !byName.is("172.21.0.20") || byName.is("172.21.0.13") {
		t.Fatal("the name's new address is trusted after a minute")
	}
	// A lookup that fails keeps the last answer.
	failing := newProxyMatcher("nginx", func(string) ([]string, error) {
		return []string{"172.21.0.13"}, nil
	})
	failing.is("172.21.0.13")
	failing.lookup = func(string) ([]string, error) { return nil, errors.New("no DNS") }
	failing.at = failing.at.Add(-2 * time.Minute)
	if !failing.is("172.21.0.13") {
		t.Fatal("a failed lookup keeps trusting the last address")
	}
	if newProxyMatcher("", nil).is("127.0.0.1") {
		t.Fatal("no proxy set trusts no one")
	}
}
