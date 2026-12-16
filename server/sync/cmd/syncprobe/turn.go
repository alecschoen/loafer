package main

// Just enough TURN (RFC 5766, over UDP) to check the relay: an Allocate
// with the meeting point's credentials, then CreatePermission for a private
// peer (refused: 403) and a public one (allowed).

import (
	"crypto/hmac"
	"crypto/md5"
	"crypto/rand"
	"crypto/sha1"
	"encoding/binary"
	"fmt"
	"net"
	"time"
)

const (
	cookie            = 0x2112A442
	attrUsername      = 0x0006
	attrIntegrity     = 0x0008
	attrErrorCode     = 0x0009
	attrRealm         = 0x0014
	attrNonce         = 0x0015
	attrPeerAddress   = 0x0012
	attrTransport     = 0x0019
	methodAllocate    = 0x0003
	methodPermission  = 0x0008
	classSuccess      = 0x0100
	classErrorRespons = 0x0110
)

type attr struct {
	t uint16
	v []byte
}

func build(method uint16, attrs []attr, key []byte) []byte {
	tx := make([]byte, 12)
	rand.Read(tx)
	body := []byte{}
	for _, a := range attrs {
		h := make([]byte, 4)
		binary.BigEndian.PutUint16(h, a.t)
		binary.BigEndian.PutUint16(h[2:], uint16(len(a.v)))
		body = append(body, h...)
		body = append(body, a.v...)
		for len(body)%4 != 0 {
			body = append(body, 0)
		}
	}
	hdr := make([]byte, 20)
	binary.BigEndian.PutUint16(hdr, method)
	binary.BigEndian.PutUint32(hdr[4:], cookie)
	copy(hdr[8:], tx)
	if key == nil {
		binary.BigEndian.PutUint16(hdr[2:], uint16(len(body)))
		return append(hdr, body...)
	}
	// MESSAGE-INTEGRITY: the length counts it, the HMAC covers all before it.
	binary.BigEndian.PutUint16(hdr[2:], uint16(len(body)+24))
	m := append(hdr, body...)
	mac := hmac.New(sha1.New, key)
	mac.Write(m)
	mi := make([]byte, 4)
	binary.BigEndian.PutUint16(mi, attrIntegrity)
	binary.BigEndian.PutUint16(mi[2:], 20)
	return append(append(m, mi...), mac.Sum(nil)...)
}

type reply struct {
	class uint16
	code  int
	attrs map[uint16][]byte
}

func parse(b []byte) (reply, error) {
	if len(b) < 20 || binary.BigEndian.Uint32(b[4:]) != cookie {
		return reply{}, fmt.Errorf("not a STUN reply")
	}
	r := reply{class: binary.BigEndian.Uint16(b) & 0x0110, attrs: map[uint16][]byte{}}
	n := int(binary.BigEndian.Uint16(b[2:]))
	p := b[20 : 20+n]
	for len(p) >= 4 {
		t, l := binary.BigEndian.Uint16(p), int(binary.BigEndian.Uint16(p[2:]))
		if 4+l > len(p) {
			break
		}
		r.attrs[t] = p[4 : 4+l]
		p = p[4+((l+3)&^3):]
	}
	if e := r.attrs[attrErrorCode]; len(e) >= 4 {
		r.code = int(e[2])*100 + int(e[3])
	}
	return r, nil
}

func roundTrip(c net.Conn, m []byte) (reply, error) {
	c.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := c.Write(m); err != nil {
		return reply{}, err
	}
	buf := make([]byte, 1500)
	n, err := c.Read(buf)
	if err != nil {
		return reply{}, err
	}
	return parse(buf[:n])
}

func peerAddr(ip net.IP) []byte {
	v := make([]byte, 8)
	v[1] = 0x01
	binary.BigEndian.PutUint16(v[2:], 3478^uint16(cookie>>16))
	ck := make([]byte, 4)
	binary.BigEndian.PutUint32(ck, cookie)
	for i, b := range ip.To4() {
		v[4+i] = b ^ ck[i]
	}
	return v
}

func checkRelay(addr, user, pass string) error {
	c, err := net.Dial("udp", addr)
	if err != nil {
		return err
	}
	defer c.Close()
	transport := []byte{17, 0, 0, 0}
	r, err := roundTrip(c, build(methodAllocate, []attr{{attrTransport, transport}}, nil))
	if err != nil {
		return fmt.Errorf("allocate: %v", err)
	}
	if r.code != 401 {
		return fmt.Errorf("allocate without credentials: want 401, got %d", r.code)
	}
	realm, nonce := r.attrs[attrRealm], r.attrs[attrNonce]
	sum := md5.Sum([]byte(user + ":" + string(realm) + ":" + pass))
	key := sum[:]
	auth := func(extra ...attr) []attr {
		return append(extra, attr{attrUsername, []byte(user)}, attr{attrRealm, realm}, attr{attrNonce, nonce})
	}
	r, err = roundTrip(c, build(methodAllocate, auth(attr{attrTransport, transport}), key))
	if err != nil || r.class != classSuccess {
		return fmt.Errorf("allocate with the meeting point's credentials: %v (code %d)", err, r.code)
	}
	fmt.Println("ok   the relay accepts the meeting point's credentials")
	r, err = roundTrip(c, build(methodAllocate, []attr{{attrTransport, transport}, {attrUsername, []byte(user)}, {attrRealm, realm}, {attrNonce, nonce}}, []byte("wrong-key-0123456")))
	if err == nil && r.class == classSuccess {
		return fmt.Errorf("the relay accepted a wrong credential")
	}
	r, err = roundTrip(c, build(methodPermission, auth(attr{attrPeerAddress, peerAddr(net.ParseIP("10.20.30.40"))}), key))
	if err != nil || r.code != 403 {
		return fmt.Errorf("permission to a private peer: want 403, got %v (code %d)", err, r.code)
	}
	fmt.Println("ok   the relay refuses a peer on a private network (403)")
	r, err = roundTrip(c, build(methodPermission, auth(attr{attrPeerAddress, peerAddr(net.ParseIP("9.9.9.9"))}), key))
	if err != nil || r.class != classSuccess {
		return fmt.Errorf("permission to a public peer: %v (code %d)", err, r.code)
	}
	fmt.Println("ok   and allows a public one")
	return nil
}
