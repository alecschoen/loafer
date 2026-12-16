#!/usr/bin/env bash
# The README's screenshots (LOAF-161, LOAF-318), made from the real browser: a
# throwaway demo profile (spaces, pins, a folder, favourites -- no personal
# data) on a nested KWin, each shot Spectacle's picture of the active window
# as KWin draws it -- its shadow, its see-through rounded corners and its
# popups. Until LOAF-318 they were the headless platform's window dumps,
# with flat edges and no shadow.
#
#   ./scripts/screenshots.sh                  the build the launcher runs
#   LOAFER_OUT=Dev ./scripts/screenshots.sh   another build
#
# Writes docs/screenshots/*.png. Needs the network: the demo pages and their
# icons are real sites. Needs kwin_wayland, spectacle, dbus-run-session, gcc,
# wayland-scanner, pkg-config and openssl. Rerun after a UI change and commit
# the new images.
#
# Nothing reaches the desktop it's run from: the script runs itself again in
# a D-Bus session of its own, with only the nested KWin's display, so no
# service it starts can open a window on the real screen; and the browser
# keeps its passwords' key in the profile (--password-store=basic), so it
# never asks KWallet -- once for every launch, before.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${LOAFER_SHOTS_NESTED:-}" != 1 ]]; then
  for c in kwin_wayland spectacle dbus-run-session gcc wayland-scanner pkg-config gdbus openssl; do
    command -v "$c" >/dev/null || { echo "error: $c is needed" >&2; exit 1; }
  done
  CFG="$(mktemp -d)"
  mkdir -p "$CFG/config"
  # New windows (Settings, a private window, a breakout) take the focus as
  # they open, so the active window is the one just opened.
  printf '[Windows]\nFocusStealingPreventionLevel=0\n' >"$CFG/config/kwinrc"
  trap 'rm -rf "$CFG"' EXIT
  env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
    LOAFER_SHOTS_NESTED=1 WAYLAND_DISPLAY="loafer-shots-$$" \
    XDG_CONFIG_HOME="$CFG/config" XDG_DATA_HOME="$CFG/data" KWIN_WAYLAND_NO_PERMISSION_CHECKS=1 \
    dbus-run-session -- "$0" "$@"
  exit $?
fi

source ./config.sh
OUT="${LOAFER_OUT:-$(sed -n 's/.*LOAFER_OUT="\([^"]*\)".*/\1/p' "$HOME/.local/bin/$PRODUCT_NAME_LOWER" 2>/dev/null | head -1)}"
OUT="${OUT:-$OUT_DIR}"
BIN="$(loafer_bin "$CHROMIUM_SRC/out/$OUT")"
[[ -x "$BIN" ]] || { echo "error: no binary at $BIN" >&2; exit 1; }
PORT="${PORT:-9391}"; UI_PORT=$((PORT + 1))
DEST="${DEST:-docs/screenshots}"; mkdir -p "$DEST"
WORK="$(mktemp -d)"; PID=""; KWIN=""
trap '[[ -n "$PID" ]] && kill "$PID" 2>/dev/null; [[ -n "$KWIN" ]] && kill "$KWIN" 2>/dev/null; sleep 1; rm -rf "$WORK"' EXIT
mkdir -p "$WORK/profile/Default" "$WORK/downloads"
DL_DIR="$WORK/downloads" node scripts/screenshots.mjs seed >"$WORK/profile/Default/Preferences"

# The ad blocker's shots: scripts/lib/demo-news.html, served by
# screenshots.mjs as https://news.example on a throwaway certificate the
# browser trusts by its key; it and every ad and tracker host it asks for
# point at 127.0.0.1, so nothing it asks for leaves the machine. The home
# network's sync stays on the loopback interface, for the sync shot's two
# browsers.
DEMO_PORT=$((PORT + 3)); SYNC_LAN_PORT=$((PORT + 2))
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=news.example \
  -addext subjectAltName=DNS:news.example -keyout "$WORK/demo.key" -out "$WORK/demo.crt" 2>/dev/null
SPKI="$(openssl x509 -in "$WORK/demo.crt" -pubkey -noout | openssl pkey -pubin -outform der |
  openssl dgst -sha256 -binary | base64)"
DEMO_HOSTS=(news.example '*.doubleclick.net' '*.googlesyndication.com' '*.googletagmanager.com'
  connect.facebook.net '*.scorecardresearch.com' '*.chartbeat.com' '*.amazon-adsystem.com'
  '*.taboola.com' '*.criteo.net' r42tag.com bat.bing.com)
RULES=""; for h in "${DEMO_HOSTS[@]}"; do RULES+="${RULES:+, }MAP $h 127.0.0.1"; done

# The nested KWin, on a virtual screen of its own.
# kwin_scripting's lines are let through, to stderr (Qt sends them to the
# journal otherwise): screenshots.mjs reads its scripts'
# answers (which windows there are, where) from this log.
WAYLAND_DISPLAY= QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_RULES='kwin_scripting=true' kwin_wayland --virtual --socket "$WAYLAND_DISPLAY" --width 1920 --height 1200 --no-lockscreen \
  >"$WORK/kwin.log" 2>&1 &
KWIN=$!
for _ in $(seq 1 75); do [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break; sleep 0.2; done
[[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] || { echo "error: the nested KWin never came up" >&2; tail -20 "$WORK/kwin.log" >&2; exit 1; }

# The synthetic-events feature lets UI DevTools press the permission
# prompt's button. The media player and picture-in-picture shots play real
# media: silent, as every test browser is (--disable-audio-output still
# counts the tab as audible, where --mute-audio wouldn't), and without a
# gesture.
launch() {
  "$BIN" --ozone-platform=wayland --password-store=basic --loafer-no-animations --test-type \
    --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events \
    --user-data-dir="$WORK/profile" --remote-debugging-port="$PORT" --enable-ui-devtools="$UI_PORT" \
    --no-first-run --no-default-browser-check --window-size=1600,1000 \
    --disable-features=OptimizationHints,MediaRouter \
    --disable-audio-output --autoplay-policy=no-user-gesture-required \
    --host-resolver-rules="$RULES" --ignore-certificate-errors-spki-list="$SPKI" \
    --loafer-sync-lan-port="$SYNC_LAN_PORT" --loafer-sync-lan-loopback --loafer-link-window \
    "https://en.wikipedia.org/wiki/Loafer" >>"$WORK/chrome.log" 2>&1 &
  PID=$!
  for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && break; sleep 0.5; done
  curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null || { echo "error: DevTools never came up" >&2; tail -20 "$WORK/chrome.log" >&2; exit 1; }
}
# Two launches on one profile. The first visits the demo sites so their icons
# are in the profile; the sidebar asks for a pin's icon when it first draws it
# and keeps the answer, so it has to find them there from the start.
echo ">> warming the demo profile (the sites' icons)"
launch
node scripts/screenshots.mjs warm "$PORT"
kill "$PID"; wait "$PID" 2>/dev/null || true; PID=""
launch

echo ">> screenshots from out/$OUT ($("$BIN" --version))"
FAKE_INPUT_XML="$CHROMIUM_SRC/third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml" \
  LOAFER_BIN="$BIN" SHOTS_PROFILE="$WORK/profile" DEMO_PORT="$DEMO_PORT" SYNC_LAN_PORT="$SYNC_LAN_PORT" \
  DEMO_CERT="$WORK/demo.crt" DEMO_KEY="$WORK/demo.key" SPKI="$SPKI" \
  node scripts/screenshots.mjs shoot "$PORT" "$UI_PORT" "$WORK" "$DEST"
# Smaller files for the repo, when pngquant is installed (sudo pacman -S pngquant):
# a palette of 256 colours per image, invisible at this size.
if command -v pngquant >/dev/null; then
  pngquant --quality=80-98 --skip-if-larger --force --ext .png "$DEST"/*.png || true
else
  echo "   (install pngquant to shrink them to about a third)"
fi
du -h "$DEST"/*.png
