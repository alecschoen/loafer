// The meeting point for Loafer's device sync (LOAF-209, LOAF-427): a small
// WebSocket service that introduces paired Loafers to each other and hands
// them short-lived relay credentials. It never sees what they sync -- that
// goes device to device, end-to-end encrypted -- and stores nothing.
//
// Configuration is the environment; see .env.example and docs/sync-server.md.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func configFromEnv() (config, error) {
	c := config{
		Host:         os.Getenv("SYNC_HOST"),
		Password:     os.Getenv("SYNC_PASSWORD"),
		TurnSecret:   os.Getenv("SYNC_TURN_SECRET"),
		Listen:       os.Getenv("SYNC_LISTEN"),
		TrustedProxy: os.Getenv("SYNC_TRUSTED_PROXY"),
		Debug:        os.Getenv("SYNC_LOG") == "debug",
	}
	for _, u := range strings.Split(os.Getenv("SYNC_TURN_URLS"), ",") {
		if u = strings.TrimSpace(u); u != "" {
			c.TurnURLs = append(c.TurnURLs, u)
		}
	}
	// How long a relay pass lasts, for scripts/verify-sync.mjs: ten minutes
	// unless given (LOAF-640).
	if v := os.Getenv("SYNC_TURN_TTL"); v != "" {
		ttl, err := time.ParseDuration(v)
		if err != nil || ttl < time.Second {
			return c, errorf("SYNC_TURN_TTL must be a duration of at least a second, e.g. 10m")
		}
		c.TurnTTL = ttl
	}
	switch {
	case c.Host == "":
		return c, errorf("SYNC_HOST is required: the name devices connect to, e.g. sync.example.com")
	case len(c.Password) < 16:
		return c, errorf("SYNC_PASSWORD is required, at least 16 characters")
	case len(c.TurnURLs) > 0 && len(c.TurnSecret) < 32:
		return c, errorf("SYNC_TURN_SECRET is required with SYNC_TURN_URLS, at least 32 characters")
	}
	return defaults(c), nil
}

type configError string

func (e configError) Error() string { return string(e) }
func errorf(s string) error         { return configError(s) }

func main() {
	log.SetFlags(log.LstdFlags | log.LUTC)
	cfg, err := configFromEnv()
	if err != nil {
		log.Fatal(err)
	}
	h := newHub(cfg)
	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           h.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		MaxHeaderBytes:    8 << 10,
	}
	log.Printf("loafer sync: %s on %s, relay %s", cfg.Host, cfg.Listen, map[bool]string{true: "on", false: "off"}[len(cfg.TurnURLs) > 0])
	// Counts only, every ten minutes: never keys, rooms or contents.
	go func() {
		for range time.Tick(10 * time.Minute) {
			n, r := h.counts()
			log.Printf("devices connected %d, pairing rooms open %d", n, r)
		}
	}()
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	srv.Shutdown(ctx)
}
