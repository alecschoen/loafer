#!/usr/bin/env bash
# Loafer's checks on Windows (LOAF-473), in the win11 VM, driven from here:
#
#   scripts/verify-win.sh [Win-Dev|Win-Release] [verify-x.mjs ...]
#
# The VM starts at its clean snapshot, the build goes in (scripts/win/vm.sh),
# and the checks run here as they do on Linux, given scripts/win/loafer-vm.mjs
# as their binary: it runs Loafer in the VM's desktop session, forwarding
# DevTools here and the checks' own servers there. Every launch must end
# cleanly, as on Linux (LOAF-165): exit 0, nothing in chrome_debug.log a
# clean exit never prints.
#
# Which checks: every verifier whose `// Platforms:` line names win. One
# that starts its own browser is run with the stand-in and a port, as
# verify-sidebar.sh runs it; one driven over a browser this script starts
# has a section below. Names after the out dir run only those.
# LOAFER_VM_KEEP=1 leaves the VM running at the end, to look at.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source scripts/win/vm.sh
OUT="${1:-Win-Dev}"; shift || true
ONLY=("$@")
BIN="$PWD/scripts/win/loafer-vm.mjs"; PORT="${PORT:-9334}"; UI_PORT=$((PORT + 1))
PROFILE=""; PID=""; RC=0

SUITE_T0=$SECONDS; SECTION_NAME=""; SECTION_T0=$SECONDS
section_time() {
  [[ -n "$SECTION_NAME" ]] && printf '  time %4ss  %s\n' "$((SECONDS - SECTION_T0))" "$SECTION_NAME"
  return 0
}
section() { section_time; SECTION_NAME="$1"; SECTION_T0=$SECONDS; echo ">> $1"; }
suite_time() {
  section_time
  local t=$((SECONDS - SUITE_T0))
  printf '  time %4ss  the whole Windows run (%dm%02ds)\n' "$t" "$((t / 60))" "$((t % 60))"
}
# As verify-sidebar.sh's, but 15 minutes each (LOAF-169), the VM being slower,
# or what a verifier's own `// Timeout: <seconds>` line asks when that is more
# (the installer's runs it again and again, LOAF-512; a shorter one is meant
# for Linux, LOAF-637); and a FAIL line for one that stops with an error and
# names no check (LOAF-197).
# And as there, a "  ran <verifier>: exit N, M failed" line after each.
run_verifier() {
  local rc=0 out limit n
  out="$(mktemp)"
  limit="$(sed -n 's#^// Timeout: *\([0-9]*\).*#\1#p' "$1" | head -1)"
  limit=$(( ${limit:-0} > 900 ? limit : 900 ))
  timeout "$limit" node "$@" 2>&1 | tee "$out"
  rc=${PIPESTATUS[0]}
  if (( rc == 124 )); then echo "  FAIL ${1##*/} timed out after $((limit / 60)) minutes" | tee -a "$out"
  elif (( rc != 0 )) && ! grep -q "FAIL" "$out"; then echo "  FAIL ${1##*/} stopped with an error (exit $rc)" | tee -a "$out"; fi
  n=$(grep -cE '^\s*FAIL' "$out" || true)
  echo "  ran ${1##*/}: exit $rc, $n failed"
  rm -f "$out"
  return "$rc"
}
# verify-sidebar.sh's launch and stop, without Linux's headless platform:
# Windows' Loafer has a real window on the VM's screen.
stop() {
  if [[ -n "$PID" ]]; then
    local status=0 hung="" sent=yes ended
    if kill -0 "$PID" 2>/dev/null; then
      node scripts/lib/browser-close.mjs "$PORT" >/dev/null 2>&1 || sent=no
      for _ in $(seq 1 40); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
      if kill -0 "$PID" 2>/dev/null; then
        # What hung, for the log: loafer.exe, or the stand-in after it
        # (its <id>.exit is written as loafer.exe ends).
        ended=no; vm_ssh 'dir /b C:\lt\q\*.exit' 2>/dev/null | grep -q '\.exit' && ended=yes
        hung=1; kill "$PID" 2>/dev/null || true; sleep 5; kill -9 "$PID" 2>/dev/null || true
      fi
    fi
    wait "$PID" 2>/dev/null || status=$?
    if [[ -n "$hung" ]]; then
      echo "  FAIL the browser quits cleanly (hung, killed)"; RC=1
      echo "       close request sent: $sent; loafer.exe had ended: $ended; the end of its log:"
      tail -15 "$PROFILE/chrome.log" 2>/dev/null | cut -c1-300 | sed 's/^/       | /' || true
    else node scripts/lib/browser-exit.mjs "$PROFILE/chrome.log" "$status" || RC=1; fi
  fi
  [[ -n "$PROFILE" && -z "${PROFILE_DIR:-}" ]] && rm -rf "$PROFILE"
  PID=""; PROFILE=""
}
launch() {
  PROFILE="${PROFILE_DIR:-$(mktemp -d)}"
  if [[ -n "${SEED_PREFS:-}" ]]; then mkdir -p "$PROFILE/Default"; printf '%s' "$SEED_PREFS" >"$PROFILE/Default/Preferences"; fi
  if [[ -n "${SEED_LOCAL_STATE:-}" ]]; then printf '%s' "$SEED_LOCAL_STATE" >"$PROFILE/Local State"; fi
  "$BIN" --enable-features=LoaferShell --no-sandbox --disable-gpu --loafer-no-animations --disable-audio-output \
    --user-data-dir="$PROFILE" --remote-debugging-port="$PORT" --no-first-run --no-default-browser-check \
    --window-size=1600,1000 --disable-features=OptimizationHints,MediaRouter "$@" ${START_URL:+"$START_URL"} \
    >"$PROFILE/chrome.log" 2>&1 &
  PID=$!
  for _ in $(seq 1 "${LAUNCH_WAIT:-90}"); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && break; sleep 0.5; done
  curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null || { echo "error: DevTools port never came up"; tail -20 "$PROFILE/chrome.log"; exit 1; }
}

platforms() { sed -n 's#^// Platforms:##p' "$1" | head -1; }
wanted() {
  local v="$1"
  [[ " $(platforms "$v") " == *" win "* ]] || return 1
  (( ${#ONLY[@]} == 0 )) && return 0
  local o; for o in "${ONLY[@]}"; do [[ "${v##*/}" == "${o##*/}" ]] && return 0; done
  return 1
}

[[ -f "$CHROMIUM_SRC/out/$OUT/loafer.exe" ]] || { echo "error: no loafer.exe in out/$OUT" >&2; exit 1; }
# The build the VM runs, for a check that reads what ships beside the binary
# (its lists, its version): the stand-in's own folder has none of it.
export LOAFER_VM_BUILD="$CHROMIUM_SRC/out/$OUT"
trap 'stop; [[ -n "${LOAFER_VM_KEEP:-}" ]] || vm_down; suite_time' EXIT
section "starting the VM at its clean snapshot"
vm_up
vm_install "$OUT"

# The build's first launch, Windows' first sight of its files (Defender's
# real-time scan, first loads), takes minutes for a Win-Dev's 910 files --
# 4m40s before the browser started its first child, 2026-12-02 -- as the
# clean snapshot forgets what Defender has seen: longer than any check waits
# for DevTools, so the first check's launches all failed (LOAF-489). One
# launch here, given up to 10 minutes (a try a second or so), a clean
# close; every check's launch is then a warm one.
section "warming the VM up: the build's first launch"
LAUNCH_WAIT=600 START_URL=about:blank launch --test-type
stop; vm_reset

# Driven over a browser started here, as in verify-sidebar.sh, whose
# sections these are (its comments say why each is as it is); any other
# verifier marked for Windows starts its own.
PORT_DRIVEN=(verify-sidebar.mjs verify-framing.mjs verify-infobar.mjs verify-lasttab.mjs verify-pins.mjs
  verify-row-actions.mjs verify-folder-migration.mjs verify-site-controls.mjs verify-cert-viewer.mjs
  verify-menu-dismiss.mjs verify-startup.mjs verify-autoscroll.mjs verify-space-switch.mjs verify-restore.mjs
  verify-drag-space.mjs)
PIN_URL="http://127.0.0.1:$PORT/json/version"
OTHER_URL="http://localhost:$PORT/json/version"
O="http://127.0.0.1:$PORT/json/version"
SEED='{"loafer":{"spaces":{"favorites":[],"next_id":2,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[],"pins":[{"title":"Pinned","url":"'"$PIN_URL"'"}]}]}}}'
PREFS=overrides/chrome/browser/ui/loafer/shell/shell_prefs.cc
MARGIN=$(grep -oE 'kDefaultContentMargin = [0-9]+' "${PREFS%.cc}.h" | grep -oE '[0-9]+$')
RADIUS=$(grep -A1 '^int ContentCornerRadius()' "$PREFS" | grep -oE '[0-9]+' | head -1)

if wanted scripts/verify-sidebar.mjs; then
  section "verifying sidebar on out/$OUT"
  START_URL=about:blank launch
  run_verifier scripts/verify-sidebar.mjs "$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-framing.mjs; then
  for SCALE in 1 1.45; do
    section "verifying framing at scale $SCALE (margin ${MARGIN}px, corners ${RADIUS}px)"
    START_URL=about:blank launch --test-type --enable-ui-devtools="$UI_PORT" --force-device-scale-factor="$SCALE"
    run_verifier scripts/verify-framing.mjs "$PORT" "$UI_PORT" "$MARGIN" "$RADIUS" || RC=1
    stop; vm_reset
  done
fi
if wanted scripts/verify-infobar.mjs; then
  section "verifying an infobar inside the frame"
  START_URL=about:blank launch --enable-ui-devtools="$UI_PORT"
  run_verifier scripts/verify-infobar.mjs "$PORT" "$UI_PORT" "$MARGIN" "$RADIUS" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-lasttab.mjs; then
  section "verifying last-tab close"
  for CASE in tab-x tab-ctrlw pin-x pin-ctrlw ctrlw-thrice window-close; do
    START_URL="$OTHER_URL" SEED_PREFS="$SEED" launch --test-type
    run_verifier scripts/verify-lasttab.mjs "$PORT" "$CASE" || RC=1
    # As verify-sidebar.sh's, but $PID is the stand-in, which outlives
    # loafer.exe by its teardown -- the log, a PowerShell or two, the profile
    # tarred back over SSH -- and that alone took it past these 2 s on
    # 1.0.0's Release. So what's asked is whether loafer.exe has ended: the
    # agent's <id>.exit, written as it goes and kept until the stand-in ends
    # (the stand-in gone means loafer.exe went before it).
    if [[ "$CASE" == window-close ]] && kill -0 "$PID" 2>/dev/null; then
      sleep 2
      if kill -0 "$PID" 2>/dev/null && ! vm_ssh 'dir /b C:\lt\q\*.exit' 2>/dev/null | grep -q '\.exit' \
         && kill -0 "$PID" 2>/dev/null; then
        echo "  FAIL window-close: browser process still running"; RC=1
      fi
    fi
    stop; vm_reset
  done
fi
if wanted scripts/verify-pins.mjs; then
  section "verifying pins"
  START_URL="$OTHER_URL" SEED_PREFS="$SEED" launch --test-type
  run_verifier scripts/verify-pins.mjs "$PORT" "$PIN_URL" "$OTHER_URL" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-row-actions.mjs; then
  section "verifying Duplicate, middle-click and Undo"
  ROWS_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[{"url":"'"$O"'?fav","title":"Fav"}],"next_id":30,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[{"id":20,"name":"Work","parent":0,"pos":1},{"id":21,"name":"Deep","parent":20,"pos":1}],"pins":[{"id":10,"url":"'"$O"'?alpha","title":"","name":"Alpha","folder":0,"pos":0},{"id":11,"url":"'"$O"'?bravo","title":"","name":"Bravo","folder":20,"pos":0},{"id":12,"url":"'"$O"'?charlie","title":"","name":"Charlie","folder":21,"pos":0},{"id":13,"url":"'"$O"'?delta","title":"","name":"Delta","folder":0,"pos":2}]}]}}}'
  START_URL="$OTHER_URL" SEED_PREFS="$ROWS_SEED" launch --test-type
  run_verifier scripts/verify-row-actions.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-folder-migration.mjs; then
  section "verifying the folder migration"
  OLD_FOLDERS='{"loafer":{"spaces":{"favorites":[],"next_id":5,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[{"id":4,"name":"Old","parent":0,"color":"","collapsed":false}],"pins":[{"id":2,"title":"First","url":"'"$PIN_URL"'"},{"id":3,"title":"Second","url":"'"$OTHER_URL"'"}]}]}}}'
  START_URL="" SEED_PREFS="$OLD_FOLDERS" launch --test-type
  run_verifier scripts/verify-folder-migration.mjs "$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-site-controls.mjs; then
  section "verifying site controls"
  SITE_SEED='{"profile":{"content_settings":{"exceptions":{"notifications":{"http://127.0.0.1:'"$PORT"',*":{"setting":1}}}}}}'
  START_URL="$PIN_URL" SEED_PREFS="$SITE_SEED" launch --test-type
  run_verifier scripts/verify-site-controls.mjs "$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-cert-viewer.mjs; then
  section "verifying the certificate viewer's look"
  CERT_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":2,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#1e2b4a","folders":[],"pins":[]}]}}}'
  START_URL="" SEED_PREFS="$CERT_SEED" launch --test-type --ignore-certificate-errors
  run_verifier scripts/verify-cert-viewer.mjs "$PORT" "$((PORT + 8))" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-menu-dismiss.mjs; then
  section "verifying sidebar menus close on a click elsewhere"
  START_URL="$PIN_URL" launch --test-type
  run_verifier scripts/verify-menu-dismiss.mjs "$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-startup.mjs; then
  LIGHTEN=$(grep -oE 'kLoaferEmptyPageLighten = [0-9]+\.[0-9]+' \
    overrides/chrome/browser/ui/color/loafer_space_color_mixer.h | grep -oE '[0-9]+\.[0-9]+' || true)
  for SCHEME in light dark; do
    section "verifying startup ($SCHEME)"
    DARK=(); [[ "$SCHEME" == dark ]] && DARK=(--force-dark-mode)
    START_URL="" launch --test-type "${DARK[@]}"
    run_verifier scripts/verify-startup.mjs "$PORT" "$OTHER_URL" "${LIGHTEN:-0.25}" || RC=1
    stop; vm_reset
  done
fi
if wanted scripts/verify-autoscroll.mjs; then
  section "verifying middle-click autoscroll"
  START_URL="$PIN_URL" launch --test-type
  run_verifier scripts/verify-autoscroll.mjs "$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-space-switch.mjs; then
  section "verifying space switching"
  START_URL="" launch --test-type
  run_verifier scripts/verify-space-switch.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
  stop; vm_reset
fi
if wanted scripts/verify-restore.mjs; then
  section "verifying restore across a restart"
  RESTORE_PROFILE="$(mktemp -d)"
  PROFILE_DIR="$RESTORE_PROFILE" START_URL="" SEED_PREFS="$SEED" launch --test-type
  run_verifier scripts/verify-restore.mjs "$PORT" setup "http://127.0.0.1:$PORT" || RC=1
  for _ in $(seq 1 60); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
  PROFILE_DIR="$RESTORE_PROFILE" stop
  PROFILE_DIR="$RESTORE_PROFILE" START_URL="" launch --test-type
  run_verifier scripts/verify-restore.mjs "$PORT" check "http://127.0.0.1:$PORT" || RC=1
  PROFILE_DIR="$RESTORE_PROFILE" stop
  rm -rf "$RESTORE_PROFILE"; vm_reset
fi
if wanted scripts/verify-drag-space.mjs; then
  section "verifying space switches mid-drag"
  HOP_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":30,"spaces":[{"id":1,"name":"One","emoji":"","color":"#5b8def","folders":[],"pins":[{"id":10,"url":"'"$O"'?pin","title":"Pinned One","name":"Pinned One","folder":0,"pos":0},{"id":11,"url":"'"$O"'?late","title":"Pinned Late","name":"Pinned Late","folder":0,"pos":1}]},{"id":2,"name":"Two","emoji":"","color":"#2fda85","folders":[],"pins":[]},{"id":3,"name":"Three","emoji":"","color":"#e0706b","folders":[],"pins":[]}]}}}'
  START_URL="$O?start" SEED_PREFS="$HOP_SEED" launch --test-type
  run_verifier scripts/verify-drag-space.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
  stop; vm_reset
fi

for v in scripts/verify-*.mjs; do
  wanted "$v" || continue
  [[ " ${PORT_DRIVEN[*]} " == *" ${v##*/} "* ]] && continue
  section "${v##*/}"
  run_verifier "$v" "$BIN" "$PORT" || RC=1
  vm_reset
done

exit "$RC"
