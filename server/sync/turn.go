package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"time"
)

// TURN credentials in coturn's use-auth-secret scheme: the username is
// "<expiry unix>:<id>", the password base64(HMAC-SHA1(secret, username)).
// coturn checks both against the same secret and the clock, so nothing is
// stored. The id is random, never the device's key: the relay can't tell
// which device it carries.
func makeTurn(secret string, urls []string, ttl time.Duration, now time.Time) *turnCreds {
	if secret == "" || len(urls) == 0 {
		return nil
	}
	id := make([]byte, 8)
	if _, err := rand.Read(id); err != nil {
		return nil
	}
	user := fmt.Sprintf("%d:%s", now.Add(ttl).Unix(), hex.EncodeToString(id))
	mac := hmac.New(sha1.New, []byte(secret))
	mac.Write([]byte(user))
	return &turnCreds{
		URLs:       urls,
		Username:   user,
		Credential: base64.StdEncoding.EncodeToString(mac.Sum(nil)),
		TTL:        int(ttl / time.Second),
	}
}
