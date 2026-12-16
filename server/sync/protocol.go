package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
)

// The wire protocol (PROTOCOL.md): JSON objects over one WebSocket, each
// with its type in "t". Everything a client sends is untrusted: decoded
// into these shapes, checked, and never echoed back except as opaque
// "data" passed between two devices that both asked for it.

const (
	protocolVersion = 1
	authLabel       = "loafer-sync-v1"
	maxMessage      = 16 * 1024 // a client message, and a signal's data
	maxPeers        = 64
	nonceSize       = 32
)

// A message from a client. Only the fields its type uses are read.
type clientMsg struct {
	T        string          `json:"t"`
	Key      string          `json:"key,omitempty"`
	Password string          `json:"password,omitempty"`
	Sig      string          `json:"sig,omitempty"`
	Keys     []string        `json:"keys,omitempty"`
	To       string          `json:"to,omitempty"`
	Room     string          `json:"room,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
}

type turnCreds struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username"`
	Credential string   `json:"credential"`
	TTL        int      `json:"ttl"`
}

// A message to a client.
type serverMsg struct {
	T       string          `json:"t"`
	V       int             `json:"v,omitempty"`
	Nonce   string          `json:"nonce,omitempty"`
	Turn    *turnCreds      `json:"turn,omitempty"`
	Key     string          `json:"key,omitempty"`
	From    string          `json:"from,omitempty"`
	To      string          `json:"to,omitempty"`
	Online  *bool           `json:"online,omitempty"`
	Expires int64           `json:"expires,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
	Code    string          `json:"code,omitempty"`
}

var errBadKey = errors.New("bad key")

// A device key on the wire: standard base64 of the 32-byte Ed25519 public
// key. Canonical form only, so one key has one spelling in the maps.
func parseKey(s string) (ed25519.PublicKey, error) {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil || len(b) != ed25519.PublicKeySize || base64.StdEncoding.EncodeToString(b) != s {
		return nil, errBadKey
	}
	return ed25519.PublicKey(b), nil
}

// What a device signs to prove its key: the label, the server's own name
// (so a challenge can't be relayed to another server) and the nonce.
func authMessage(host string, nonce []byte) []byte {
	m := make([]byte, 0, len(authLabel)+1+len(host)+1+len(nonce))
	m = append(m, authLabel...)
	m = append(m, 0)
	m = append(m, host...)
	m = append(m, 0)
	return append(m, nonce...)
}

// A pairing room's name: the hex SHA-256 of the one-time code, made on
// the device. Exactly 64 lower-case hex digits.
func validRoom(s string) bool {
	if len(s) != 64 {
		return false
	}
	b, err := hex.DecodeString(s)
	return err == nil && hex.EncodeToString(b) == s
}
