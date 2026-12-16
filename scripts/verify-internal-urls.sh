#!/usr/bin/env bash
# End-to-end check that internal pages present as loafer:// (docs/internal-urls.md
# section 4). Starts the chosen build headless on a THROWAWAY profile, drives it
# over the DevTools protocol, and exits non-zero on any failed check.
#
#   ./scripts/verify-internal-urls.sh            # out/$OUT_DIR
#   LOAFER_OUT=Dev ./scripts/verify-internal-urls.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

OUT="${LOAFER_OUT:-$OUT_DIR}"
BIN="$(loafer_bin "$CHROMIUM_SRC/out/$OUT")"
# The port must be free: something else answering on it is driven instead,
# and every check then reads the wrong browser. A container's headless
# Chromium 156 held 9333 on the host network from 2026-11-16, and the 158
# upgrade's run opened chrome://omnibox in it (LOAF-457). Given a PORT, one in
# use is an error; by default the next free one from 9333 is taken.
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if [[ -n ${PORT:-} ]]; then
  port_free "$PORT" || { echo "error: port $PORT is already in use" >&2; exit 1; }
else
  PORT=9333
  while ! port_free "$PORT"; do PORT=$((PORT + 1)); done
fi
PROFILE="$(mktemp -d)"
trap 'kill "$PID" 2>/dev/null || true; sleep 1; rm -rf "$PROFILE"' EXIT

[[ -x "$BIN" ]] || { echo "error: no binary at $BIN" >&2; exit 1; }
command -v node >/dev/null || { echo "error: node >= 22 required" >&2; exit 1; }

# chrome://omnibox is an "internal debugging page", off by default and
# switched on from chrome://chrome-urls. Seed the pref in both stores so the
# throwaway profile starts with it enabled.
mkdir -p "$PROFILE/Default"
echo '{"internal_only_uis_enabled": true}' > "$PROFILE/Local State"
echo '{"internal_only_uis_enabled": true}' > "$PROFILE/Default/Preferences"

# --disable-crash-on-webui-js-error works around an UPSTREAM M153 bug in the
# chrome://omnibox debug page: omnibox_output.ts still loads result icons from
# chrome://favicon/, but the default WebUI CSP (ui/webui/webui_util.cc) only
# allows chrome://favicon2 now. Every non-search result logs a CSP violation,
# and a DCHECK build treats any error-level WebUI console message as fatal --
# so the browser aborted mid-check. Our own checks pass with it off.
#
# Scoped on purpose: this verifier runs with LoaferShell off, so there's no
# Loafer sidebar or command bar and no Loafer-owned WebUI JavaScript runs
# here. (It is off by name: --headless=new once built no sidebar by itself,
# and now does, and then LOAF-215 sends chrome://settings to Loafer's
# Settings window and closes the tab this test waits on.) verify-sidebar.sh, which does exercise it, keeps crash-on-error ON.
# Drop the flag once upstream moves omnibox_output.ts to chrome://favicon2.
"$BIN" --headless=new --no-sandbox --disable-gpu --disable-crash-on-webui-js-error \
  --password-store=basic --loafer-no-animations --user-data-dir="$PROFILE" --remote-debugging-port="$PORT" \
  --no-first-run --no-default-browser-check \
  --disable-features=OptimizationHints,MediaRouter,LoaferShell \
  about:blank >"$PROFILE/chrome.log" 2>&1 &
PID=$!

for _ in $(seq 1 60); do
  curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null \
  || { echo "error: DevTools port never came up; see $PROFILE/chrome.log" >&2; cat "$PROFILE/chrome.log" | tail -20; exit 1; }

echo ">> verifying out/$OUT"
node scripts/verify-internal-urls.mjs "$PORT" "$PROFILE"
