#!/usr/bin/env bash
# LOAF-427: the meeting point and relay as they ship -- the compose stack,
# built and run in Docker on loopback only -- checked from outside with
# syncprobe: two devices pair, list each other and signal; a wrong password
# is refused; the relay takes the meeting point's credentials, refuses a
# wrong one and a peer on a private network, and allows a public one.
# Torn down after, whatever happens.
set -euo pipefail
cd "$(dirname "$0")"
export SYNC_HOST=sync.check.local
SYNC_PASSWORD="$(openssl rand -hex 16)"
SYNC_TURN_SECRET="$(openssl rand -hex 24)"
export SYNC_PASSWORD SYNC_TURN_SECRET SYNC_LISTEN=127.0.0.1:18085
compose() { docker compose -p loafer-sync-check -f compose.yaml -f compose.check.yaml "$@"; }
trap 'compose down -v --remove-orphans >/dev/null 2>&1 || true' EXIT
compose up -d --build --quiet-pull >/dev/null
for _ in $(seq 1 60); do curl -sf "http://$SYNC_LISTEN/healthz" >/dev/null && break; sleep 0.5; done
curl -sf "http://$SYNC_LISTEN/healthz" >/dev/null || { compose logs; echo "FAIL the meeting point never came up"; exit 1; }
for _ in $(seq 1 20); do compose logs coturn 2>/dev/null | grep -q "listener opened" && break; sleep 0.5; done
WS="ws://$SYNC_LISTEN/v1/ws"
go run ./cmd/syncprobe pair "$WS" "$SYNC_PASSWORD" "$SYNC_HOST"
go run ./cmd/syncprobe deny "$WS" "$SYNC_HOST"
go run ./cmd/syncprobe relay "$WS" "$SYNC_PASSWORD" "$SYNC_HOST" 127.0.0.1:13478
echo "all sync server checks passed"
