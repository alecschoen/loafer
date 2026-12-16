package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

type config struct {
	Host         string // the name devices sign for: sync.example.com
	Password     string // the server's password, shared with its users
	TurnSecret   string // coturn's static-auth-secret
	TurnURLs     []string
	Listen       string
	TrustedProxy string // the reverse proxy's address or name; X-Forwarded-For is read only from it
	Debug        bool

	TurnTTL     time.Duration
	AuthTimeout time.Duration
	RoomTTL     time.Duration
	PingEvery   time.Duration
	PerIP       int
	Rate, Burst float64
}

func defaults(c config) config {
	if c.Listen == "" {
		c.Listen = "127.0.0.1:8085"
	}
	if c.TurnTTL == 0 {
		c.TurnTTL = 10 * time.Minute
	}
	if c.AuthTimeout == 0 {
		c.AuthTimeout = 10 * time.Second
	}
	if c.RoomTTL == 0 {
		c.RoomTTL = 5 * time.Minute
	}
	if c.PingEvery == 0 {
		c.PingEvery = 30 * time.Second
	}
	if c.PerIP == 0 {
		c.PerIP = 16
	}
	if c.Rate == 0 {
		c.Rate, c.Burst = 20, 40
	}
	return c
}

// The hub: who is connected, by key, and the open pairing rooms. Nothing
// else is kept, and nothing at all once a device goes.
type hub struct {
	cfg   config
	proxy *proxyMatcher
	ips   *perIP
	mu    sync.Mutex
	conns map[string]*client
	rooms map[string]*room
	pass  [32]byte
}

type client struct {
	h      *hub
	ws     *websocket.Conn
	ip     string
	key    string
	peers  map[string]bool
	room   *room
	send   chan []byte
	ctx    context.Context
	cancel context.CancelFunc
	once   sync.Once
}

type room struct {
	id      string
	members []*client
	full    bool // has had two members: no one else gets in
	timer   *time.Timer
}

func newHub(cfg config) *hub {
	cfg = defaults(cfg)
	return &hub{
		cfg:   cfg,
		proxy: newProxyMatcher(cfg.TrustedProxy, net.LookupHost),
		ips:   newPerIP(cfg.PerIP),
		conns: map[string]*client{},
		rooms: map[string]*room{},
		pass:  sha256.Sum256([]byte(cfg.Password)),
	}
}

// The trusted reverse proxy: an address, or a name looked up through DNS --
// a Docker container's, say, whose address can change when it's recreated --
// kept for a minute.
type proxyMatcher struct {
	name   string
	ip     net.IP // when the name is an address
	lookup func(string) ([]string, error)
	mu     sync.Mutex
	addrs  map[string]bool
	at     time.Time
}

func newProxyMatcher(name string, lookup func(string) ([]string, error)) *proxyMatcher {
	return &proxyMatcher{name: name, ip: net.ParseIP(name), lookup: lookup}
}

func (p *proxyMatcher) is(host string) bool {
	ip := net.ParseIP(host)
	if p.name == "" || ip == nil {
		return false
	}
	if p.ip != nil {
		return p.ip.Equal(ip)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.addrs == nil || time.Since(p.at) > time.Minute {
		// A failed lookup keeps the last answer: the proxy is still there.
		if found, err := p.lookup(p.name); err == nil {
			p.addrs = map[string]bool{}
			for _, a := range found {
				if fip := net.ParseIP(a); fip != nil {
					p.addrs[fip.String()] = true
				}
			}
			p.at = time.Now()
		}
	}
	return p.addrs[ip.String()]
}

func (h *hub) debugf(format string, args ...any) {
	if h.cfg.Debug {
		log.Printf(format, args...)
	}
}

func (h *hub) counts() (conns, rooms int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.conns), len(h.rooms)
}

// The client's address: the connection's, or -- only when that is the
// trusted reverse proxy -- the last address it added to X-Forwarded-For.
func (h *hub) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if h.proxy.is(host) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			if ip := strings.TrimSpace(parts[len(parts)-1]); net.ParseIP(ip) != nil {
				return ip
			}
		}
	}
	return host
}

func (h *hub) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/ws", h.serveWS)
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok\n"))
	})
	return mux
}

func (h *hub) serveWS(w http.ResponseWriter, r *http.Request) {
	ip := h.clientIP(r)
	if !h.ips.acquire(ip) {
		http.Error(w, "too many connections", http.StatusTooManyRequests)
		return
	}
	defer h.ips.release(ip)
	// Devices authenticate by key below; no cookie or browser session is
	// involved, so the Origin check (against cross-site requests riding a
	// browser's cookies) has nothing to protect. Loafer's own page is a
	// chrome:// origin.
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	ws.SetReadLimit(maxMessage + 4096)
	ctx, cancel := context.WithCancel(r.Context())
	c := &client{h: h, ws: ws, ip: ip, peers: map[string]bool{}, send: make(chan []byte, 64), ctx: ctx, cancel: cancel}
	defer c.close(websocket.StatusNormalClosure, "")
	if !c.authenticate() {
		return
	}
	h.register(c)
	defer h.unregister(c)
	go c.writer()
	go c.pinger()
	c.reader()
}

func (c *client) close(code websocket.StatusCode, reason string) {
	c.once.Do(func() {
		c.cancel()
		c.ws.Close(code, reason)
	})
}

func (c *client) write(m serverMsg) error {
	b, _ := json.Marshal(m)
	ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
	defer cancel()
	return c.ws.Write(ctx, websocket.MessageText, b)
}

// Queued for the writer. A device that doesn't keep up is let go rather
// than buffered for.
func (c *client) push(m serverMsg) {
	b, _ := json.Marshal(m)
	select {
	case c.send <- b:
	default:
		go c.close(websocket.StatusPolicyViolation, "too slow")
	}
}

func (c *client) writer() {
	for {
		select {
		case <-c.ctx.Done():
			return
		case b := <-c.send:
			ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
			err := c.ws.Write(ctx, websocket.MessageText, b)
			cancel()
			if err != nil {
				c.close(websocket.StatusGoingAway, "")
				return
			}
		}
	}
}

func (c *client) pinger() {
	t := time.NewTicker(c.h.cfg.PingEvery)
	defer t.Stop()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-t.C:
			ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
			err := c.ws.Ping(ctx)
			cancel()
			if err != nil {
				c.close(websocket.StatusGoingAway, "no pong")
				return
			}
		}
	}
}

// The challenge and the device's hello: its key, the server's password,
// and its signature over the label, this server's name and the nonce.
func (c *client) authenticate() bool {
	nonce := make([]byte, nonceSize)
	if _, err := rand.Read(nonce); err != nil {
		return false
	}
	if c.write(serverMsg{T: "challenge", V: protocolVersion, Nonce: base64.StdEncoding.EncodeToString(nonce)}) != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(c.ctx, c.h.cfg.AuthTimeout)
	defer cancel()
	_, b, err := c.ws.Read(ctx)
	if err != nil {
		c.close(websocket.StatusPolicyViolation, "no hello")
		return false
	}
	var m clientMsg
	if json.Unmarshal(b, &m) != nil || m.T != "hello" {
		c.close(websocket.StatusPolicyViolation, "expected hello")
		return false
	}
	given := sha256.Sum256([]byte(m.Password))
	if subtle.ConstantTimeCompare(given[:], c.h.pass[:]) != 1 {
		c.write(serverMsg{T: "error", Code: "password"})
		c.close(websocket.StatusPolicyViolation, "password")
		return false
	}
	key, err := parseKey(m.Key)
	sig, serr := base64.StdEncoding.DecodeString(m.Sig)
	if err != nil || serr != nil || len(sig) != ed25519.SignatureSize ||
		!ed25519.Verify(key, authMessage(c.h.cfg.Host, nonce), sig) {
		c.write(serverMsg{T: "error", Code: "signature"})
		c.close(websocket.StatusPolicyViolation, "signature")
		return false
	}
	c.key = m.Key
	c.write(serverMsg{T: "welcome", V: protocolVersion, Turn: makeTurn(c.h.cfg.TurnSecret, c.h.cfg.TurnURLs, c.h.cfg.TurnTTL, time.Now())})
	return true
}

// A key connected twice: the newer connection wins, the older is closed.
func (h *hub) register(c *client) {
	h.mu.Lock()
	old := h.conns[c.key]
	h.conns[c.key] = c
	h.mu.Unlock()
	if old != nil {
		h.leaveRoom(old)
		old.close(websocket.StatusPolicyViolation, "replaced")
	}
	h.debugf("device connected")
}

func (h *hub) unregister(c *client) {
	h.leaveRoom(c)
	h.mu.Lock()
	if h.conns[c.key] != c {
		h.mu.Unlock()
		return
	}
	delete(h.conns, c.key)
	gone := h.mutualLocked(c)
	h.mu.Unlock()
	off := false
	for _, p := range gone {
		p.push(serverMsg{T: "presence", Key: c.key, Online: &off})
	}
	h.debugf("device left")
}

// The online devices that c lists and that list c. Holds h.mu.
func (h *hub) mutualLocked(c *client) []*client {
	var out []*client
	for k := range c.peers {
		if p := h.conns[k]; p != nil && p != c && p.peers[c.key] {
			out = append(out, p)
		}
	}
	return out
}

func (c *client) reader() {
	b := newBucket(c.h.cfg.Rate, c.h.cfg.Burst, time.Now())
	for {
		_, data, err := c.ws.Read(c.ctx)
		if err != nil {
			return
		}
		if !b.take(time.Now()) {
			c.close(websocket.StatusPolicyViolation, "rate")
			return
		}
		var m clientMsg
		if json.Unmarshal(data, &m) != nil {
			c.close(websocket.StatusUnsupportedData, "bad json")
			return
		}
		if len(m.Data) > maxMessage {
			c.push(serverMsg{T: "error", Code: "too-big"})
			continue
		}
		c.h.handle(c, m)
	}
}

func (h *hub) handle(c *client, m clientMsg) {
	switch m.T {
	case "peers":
		h.setPeers(c, m.Keys)
	case "signal":
		h.signal(c, m)
	case "pair-open":
		h.pairOpen(c, m.Room)
	case "pair-join":
		h.pairJoin(c, m.Room)
	case "pair-msg":
		h.pairMsg(c, m.Data)
	case "pair-close":
		h.leaveRoom(c)
	case "turn":
		c.push(serverMsg{T: "turn", Turn: makeTurn(h.cfg.TurnSecret, h.cfg.TurnURLs, h.cfg.TurnTTL, time.Now())})
	default:
		c.push(serverMsg{T: "error", Code: "unknown"})
	}
}

// The keys c is paired with. Presence goes both ways for each pair that
// becomes, or stops being, mutual and online.
func (h *hub) setPeers(c *client, keys []string) {
	if len(keys) > maxPeers {
		c.push(serverMsg{T: "error", Code: "too-many-peers"})
		return
	}
	next := map[string]bool{}
	for _, k := range keys {
		if _, err := parseKey(k); err != nil || k == c.key {
			c.push(serverMsg{T: "error", Code: "bad-key"})
			return
		}
		next[k] = true
	}
	h.mu.Lock()
	before := map[*client]bool{}
	for _, p := range h.mutualLocked(c) {
		before[p] = true
	}
	c.peers = next
	after := map[*client]bool{}
	for _, p := range h.mutualLocked(c) {
		after[p] = true
	}
	h.mu.Unlock()
	on, off := true, false
	for p := range after {
		if !before[p] {
			c.push(serverMsg{T: "presence", Key: p.key, Online: &on})
			p.push(serverMsg{T: "presence", Key: c.key, Online: &on})
		}
	}
	for p := range before {
		if !after[p] {
			c.push(serverMsg{T: "presence", Key: p.key, Online: &off})
			p.push(serverMsg{T: "presence", Key: c.key, Online: &off})
		}
	}
}

// Opaque data to a device, only when the two list each other. Whether it
// is offline or doesn't list the sender looks the same.
func (h *hub) signal(c *client, m clientMsg) {
	h.mu.Lock()
	p := h.conns[m.To]
	ok := p != nil && p != c && c.peers[m.To] && p.peers[c.key]
	h.mu.Unlock()
	if !ok || len(m.Data) == 0 {
		c.push(serverMsg{T: "error", Code: "unreachable", To: m.To})
		return
	}
	p.push(serverMsg{T: "signal", From: c.key, Data: m.Data})
}

var errRoom = errors.New("room")

func (h *hub) pairOpen(c *client, id string) {
	if !validRoom(id) {
		c.push(serverMsg{T: "error", Code: "bad-room"})
		return
	}
	h.mu.Lock()
	if c.room != nil {
		h.mu.Unlock()
		c.push(serverMsg{T: "error", Code: "busy"})
		return
	}
	if h.rooms[id] != nil {
		h.mu.Unlock()
		c.push(serverMsg{T: "error", Code: "room-taken"})
		return
	}
	r := &room{id: id, members: []*client{c}}
	h.rooms[id] = r
	c.room = r
	r.timer = time.AfterFunc(h.cfg.RoomTTL, func() { h.closeRoom(r) })
	h.mu.Unlock()
	c.push(serverMsg{T: "pair-opened", Expires: time.Now().Add(h.cfg.RoomTTL).Unix()})
}

func (h *hub) pairJoin(c *client, id string) {
	h.mu.Lock()
	r := h.rooms[id]
	switch {
	case c.room != nil:
		h.mu.Unlock()
		c.push(serverMsg{T: "error", Code: "busy"})
		return
	case r == nil:
		h.mu.Unlock()
		c.push(serverMsg{T: "error", Code: "no-room"})
		return
	case r.full || len(r.members) != 1:
		h.mu.Unlock()
		c.push(serverMsg{T: "error", Code: "room-full"})
		return
	}
	a := r.members[0]
	r.members = append(r.members, c)
	r.full = true
	c.room = r
	h.mu.Unlock()
	a.push(serverMsg{T: "pair-peer", Key: c.key})
	c.push(serverMsg{T: "pair-peer", Key: a.key})
}

func (h *hub) pairMsg(c *client, data json.RawMessage) {
	h.mu.Lock()
	r := c.room
	var other *client
	if r != nil && len(r.members) == 2 {
		if r.members[0] == c {
			other = r.members[1]
		} else {
			other = r.members[0]
		}
	}
	h.mu.Unlock()
	if other == nil || len(data) == 0 {
		c.push(serverMsg{T: "error", Code: "no-peer"})
		return
	}
	other.push(serverMsg{T: "pair-msg", Data: data})
}

func (h *hub) leaveRoom(c *client) {
	h.mu.Lock()
	r := c.room
	h.mu.Unlock()
	if r != nil {
		h.closeRoom(r)
	}
}

// A room ends for both: expired, closed by either, or either gone.
func (h *hub) closeRoom(r *room) {
	h.mu.Lock()
	if h.rooms[r.id] != r {
		h.mu.Unlock()
		return
	}
	delete(h.rooms, r.id)
	r.timer.Stop()
	members := r.members
	for _, m := range members {
		m.room = nil
	}
	h.mu.Unlock()
	for _, m := range members {
		m.push(serverMsg{T: "pair-closed"})
	}
}
