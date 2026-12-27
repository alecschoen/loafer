#!/usr/bin/env bash
# The pictures of the tour and of docs/themes.md (LOAF-161, LOAF-318, LOAF-611,
# LOAF-638), made from the real
# browser: a throwaway demo profile -- eight spaces of somebody called Robin,
# on websites that don't exist (scripts/lib/demo/), no personal data -- on a
# nested KWin, each picture Spectacle's of a window as KWin draws it: its
# shadow, its see-through rounded corners and its popups. Then each is set on
# a background in its space's colour (scripts/lib/demo/frame.mjs).
#
#   ./scripts/screenshots.sh                    the build the launcher runs
#   LOAFER_OUT=Dev ./scripts/screenshots.sh     another build
#   ./scripts/screenshots.sh split peek         only these
#   ./scripts/screenshots.sh --frame [name ...] only the backgrounds again
#
# Writes docs/screenshots/tour/*.webp; the pictures before framing stay in
# $LOAFER_LOG_DIR/shots. Needs no network: every site is served here, and
# every other host the pages name is this machine. Needs kwin_wayland,
# spectacle, dbus-run-session, gcc, wayland-scanner, pkg-config and openssl.
# Rerun after a UI change and commit the new images.
#
# The pictures are shared out over JOBS browsers at once (5), each on a KWin
# and a profile of its own. Nothing reaches the desktop it's run from: each
# runs in a D-Bus session of its own, with only the nested KWin's display, so
# no service it starts can open a window on the real screen; and the browser
# keeps its passwords' key in the profile (--password-store=basic), so it
# never asks KWallet.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
KEEP="${LOAFER_LOG_DIR:-$HOME/src/.logs}/shots"; DEST="${DEST:-docs/screenshots/tour}"
PORT="${PORT:-9391}"
OUT="${LOAFER_OUT:-$(sed -n 's/.*LOAFER_OUT="\([^"]*\)".*/\1/p' "$HOME/.local/bin/$PRODUCT_NAME_LOWER" 2>/dev/null | head -1)}"
OUT="${OUT:-$OUT_DIR}"
BIN="$(loafer_bin "$CHROMIUM_SRC/out/$OUT")"
[[ -x "$BIN" ]] || { echo "error: no binary at $BIN" >&2; exit 1; }

if [[ "${LOAFER_SHOTS_NESTED:-}" != 1 ]]; then
  mkdir -p "$KEEP" "$DEST"
  FRAME=("$@")
  if [[ "${1:-}" == --frame ]]; then shift; FRAME=("$@")
  else
    for c in kwin_wayland spectacle dbus-run-session gcc wayland-scanner pkg-config gdbus openssl; do
      command -v "$c" >/dev/null || { echo "error: $c is needed" >&2; exit 1; }
    done
    STEPS=("$@")
    if [[ ${#STEPS[@]} == 0 ]]; then
      mapfile -t STEPS < <(sed -n "/^const steps = {/,/^};/s/^  async '\{0,1\}\([a-z-]*\)'\{0,1\}() {.*/\1/p" scripts/screenshots.mjs)
    fi
    JOBS="${JOBS:-5}"; (( JOBS > ${#STEPS[@]} )) && JOBS=${#STEPS[@]}
    echo ">> ${#STEPS[@]} pictures from out/$OUT ($("$BIN" --version)), $JOBS at a time"
    # Kept until the sites or the browser change.
    if [[ ! -f "$KEEP/profile/warm" || -n "$(find scripts/lib/demo/sites.mjs "$BIN" -newer "$KEEP/profile/warm" 2>/dev/null)" || -n "${REWARM:-}" ]]; then
    LOAFER_SHOTS_NESTED=1 WARM=1 RAW="$KEEP" PORT=$((PORT + 95)) LOAFER_OUT="$OUT" "$0" 2>"$KEEP/log-warm.txt"; fi
    PIDS=()
    for ((j = 0; j < JOBS; j++)); do
      MINE=(); for ((i = j; i < ${#STEPS[@]}; i += JOBS)); do MINE+=("${STEPS[i]}"); done
      CFG="$(mktemp -d)"; mkdir -p "$CFG/config"
      # New windows (Settings, a private window, a breakout) take the focus as
      # they open, so the active window is the one just opened.
      printf '[Windows]\nFocusStealingPreventionLevel=0\n' >"$CFG/config/kwinrc"
      # A sharp screen: 1600x950 at three times the size. KWin's own --scale
      # makes the virtual screen bigger, not sharper.
      cat >"$CFG/config/kwinoutputconfig.json" <<'JSON'
[{"name": "outputs", "data": [{"connectorName": "Virtual-0", "scale": 3, "mode": {"width": 4800, "height": 2850, "refreshRate": 60000}}]},
 {"name": "setups", "data": [{"lidClosed": false, "outputs": [{"enabled": true, "outputIndex": 0, "position": {"x": 0, "y": 0}, "priority": 0, "replicationSource": ""}]}]}]
JSON
      { env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
          LOAFER_SHOTS_NESTED=1 WAYLAND_DISPLAY="loafer-shots-$$-$j" PORT=$((PORT + j * 20)) RAW="$KEEP" LOAFER_OUT="$OUT" \
          XDG_CONFIG_HOME="$CFG/config" XDG_DATA_HOME="$CFG/data" KWIN_WAYLAND_NO_PERMISSION_CHECKS=1 \
          dbus-run-session -- "$0" "${MINE[@]}" 2>"$KEEP/log-$j.txt" | sed "s/^/[$j] /"; rm -rf "$CFG"; } &
      PIDS+=($!)
    done
    FAILED=0; for p in "${PIDS[@]}"; do wait "$p" || FAILED=1; done
    (( FAILED )) && echo "warning: some pictures weren't taken, see above" >&2
  fi
  node scripts/lib/demo/frame.mjs "$BIN" $((PORT + 90)) "$KEEP" "$DEST" "${FRAME[@]}"
  exit "${FAILED:-0}"
fi

WORK="$(mktemp -d)"; PID=""; KWIN=""; SITES=""
trap 'for p in $PID $KWIN $SITES; do kill "$p" 2>/dev/null || true; done; sleep 1; rm -rf "$WORK"' EXIT
mkdir -p "$WORK/profile/Default" "$WORK/downloads" "$WORK/raw"
[[ -n "${WARM:-}" ]] || cp -r "$RAW/profile/." "$WORK/profile/"
DL_DIR="$WORK/downloads" node scripts/screenshots.mjs seed >"$WORK/profile/Default/Preferences"

# The sites, on a throwaway certificate the browser trusts by its key; they and
# every ad and tracker host they ask for are 127.0.0.1, so nothing leaves the
# machine. The home network's sync stays on the loopback interface, for the
# sync picture's two browsers.
SITES_PORT=$((PORT + 3)); SYNC_LAN_PORT=$((PORT + 2))
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=demo \
  -keyout "$WORK/demo.key" -out "$WORK/demo.crt" 2>/dev/null
SPKI="$(openssl x509 -in "$WORK/demo.crt" -pubkey -noout | openssl pkey -pubin -outform der |
  openssl dgst -sha256 -binary | base64)"
node scripts/lib/demo/serve.mjs "$SITES_PORT" "$WORK/demo.key" "$WORK/demo.crt" >"$WORK/sites.log" 2>&1 &
SITES=$!
RULES="MAP * 127.0.0.1:$SITES_PORT, EXCLUDE 127.0.0.1"

if [[ -z "${WARM:-}" ]]; then
# The nested KWin, on a virtual screen of its own.
# kwin_scripting's lines are let through, to stderr (Qt sends them to the
# journal otherwise): screenshots.mjs reads its scripts'
# answers (which windows there are, where) from this log.
WAYLAND_DISPLAY= QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_RULES='kwin_scripting=true' kwin_wayland --virtual --socket "$WAYLAND_DISPLAY" --width 4800 --height 2850 --no-lockscreen \
  >"$WORK/kwin.log" 2>&1 &
KWIN=$!
for _ in $(seq 1 75); do [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break; sleep 0.2; done
[[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] || { echo "error: the nested KWin never came up" >&2; tail -20 "$WORK/kwin.log" >&2; exit 1; }
fi

# The media player and picture-in-picture shots play real media: silent, as
# every test browser is (--disable-audio-output still counts the tab as
# audible, where --mute-audio wouldn't), and without a gesture.
launch() {
  "$BIN" --ozone-platform="${1:-wayland}" --password-store=basic --loafer-no-animations --test-type \
    --enable-features=LoaferShell \
    --user-data-dir="$WORK/profile" --remote-debugging-port="$PORT" \
    --no-first-run --no-default-browser-check --window-size=1182,723 \
    --disable-features=OptimizationHints,MediaRouter \
    --disable-audio-output --autoplay-policy=no-user-gesture-required \
    --host-resolver-rules="$RULES" --ignore-certificate-errors-spki-list="$SPKI" \
    --loafer-sync-lan-port="$SYNC_LAN_PORT" --loafer-sync-lan-loopback --loafer-link-window \
    about:blank >>"$WORK/chrome.log" 2>&1 &
  PID=$!
  for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && break; sleep 0.5; done
  curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null || { echo "error: DevTools never came up" >&2; tail -20 "$WORK/chrome.log" >&2; exit 1; }
}
# Two launches on one profile. The first, headless and once for all the
# browsers, visits the demo sites so their icons are in the profile; the
# sidebar asks for a pin's icon when it first draws it and keeps the answer, so
# it has to find them there from the start.
if [[ -n "${WARM:-}" ]]; then
  launch headless
  node scripts/screenshots.mjs warm "$PORT"
  kill "$PID"; wait "$PID" 2>/dev/null || true; PID=""
  rm -rf "$RAW/profile"; cp -r "$WORK/profile" "$RAW/profile"; rm -rf "$RAW/profile/Default/Sessions" "$RAW/profile"/Singleton*; touch "$RAW/profile/warm"
  exit 0
fi
launch
FAKE_INPUT_XML="$CHROMIUM_SRC/third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml" \
  LOAFER_BIN="$BIN" SHOTS_PROFILE="$WORK/profile" SYNC_LAN_PORT="$SYNC_LAN_PORT" SHOTS_SCALE=3 \
  node scripts/screenshots.mjs shoot "$PORT" "$WORK" "$@" || CODE=$?
cp "$WORK"/raw/* "$RAW"/ 2>/dev/null || true
exit "${CODE:-0}"
