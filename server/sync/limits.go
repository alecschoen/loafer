package main

import (
	"sync"
	"time"
)

// A token bucket: rate per second, up to burst at once.
type bucket struct {
	rate, burst, tokens float64
	last                time.Time
}

func newBucket(rate, burst float64, now time.Time) *bucket {
	return &bucket{rate: rate, burst: burst, tokens: burst, last: now}
}

func (b *bucket) take(now time.Time) bool {
	b.tokens += now.Sub(b.last).Seconds() * b.rate
	if b.tokens > b.burst {
		b.tokens = b.burst
	}
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// Connections per address, at most max at once.
type perIP struct {
	mu    sync.Mutex
	max   int
	count map[string]int
}

func newPerIP(max int) *perIP { return &perIP{max: max, count: map[string]int{}} }

func (p *perIP) acquire(ip string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.count[ip] >= p.max {
		return false
	}
	p.count[ip]++
	return true
}

func (p *perIP) release(ip string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.count[ip]--; p.count[ip] <= 0 {
		delete(p.count, ip)
	}
}
