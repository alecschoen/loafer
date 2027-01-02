#!/usr/bin/env bash
# End-to-end check of the Loafer sidebar (spaces, folders, pins) on a
# throwaway profile over DevTools, then the window framing (margin, page
# corners, floating corners) over UI DevTools at a whole and a fractional
# display scale. LOAFER_OUT=Dev ./scripts/verify-sidebar.sh
#
# VERIFY_ONLY="verify-x.mjs verify-y.mjs" runs only those verifiers (the
# suite's own checks between them -- each launch's clean exit, the build's
# files -- still run): to run again only what a fix to the checks changed
# (LOAF-564). "none" runs none of them.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
OUT="${LOAFER_OUT:-$OUT_DIR}"; BIN="$(loafer_bin "$CHROMIUM_SRC/out/$OUT")"; PORT="${PORT:-9334}"
UI_PORT=$((PORT + 1))
PROFILE=""; PID=""; RC=0
# Runs one verifier with a time limit (LOAF-169): a verifier waiting on a
# reply that never comes once held the whole suite from 21:07 to 08:56. Past
# its limit it is stopped, the suite says which, and moves on. The limit is 5
# minutes, or what the verifier's own `// Timeout: <seconds>` line asks
# (LOAF-637). One that passes but took more than half of it gets a "  slow"
# line: verify-pins once took 7 minutes for weeks, green, and no one saw.
# One that stops with an error names no check (LOAF-197): the Release
# chain's message then listed nothing under "Failing:". It gets a FAIL line.
# Each ">>" section's time, from its header to the next, and the whole run's
# at the end: where the suite's time goes, to know what to trim and whether it
# fits the Release chain's two hours. "  time" lines, which the chains' "  ok"
# counts don't see.
SUITE_T0=$SECONDS
SECTION_NAME=""
SECTION_T0=$SECONDS
section_time() {
  [[ -n "$SECTION_NAME" ]] && printf '  time %4ss  %s\n' "$((SECONDS - SECTION_T0))" "$SECTION_NAME"
  return 0
}
section() {
  section_time
  SECTION_NAME="$1"
  SECTION_T0=$SECONDS
  echo ">> $1"
}
suite_time() {
  section_time
  local t=$((SECONDS - SUITE_T0))
  printf '  time %4ss  the whole suite (%dm%02ds)\n' "$t" "$((t / 60))" "$((t % 60))"
}

# Each ends with a "  ran <verifier>: exit N, M failed" line, so a run's
# failures can be told apart by verifier (and run again alone, LOAF-564).
# Whether VERIFY_ONLY leaves a verifier in: a check of the suite's own that
# reads what one did (the window-close case's quit) is skipped with it.
selected() { [[ -z "${VERIFY_ONLY:-}" || " $VERIFY_ONLY " == *" $1 "* ]]; }
run_verifier() {
  local rc=0 out n limit t0 took
  selected "${1##*/}" || return 0
  out="$(mktemp)"
  limit="$(sed -n 's#^// Timeout: *\([0-9]*\).*#\1#p' "$1" | head -1)"; limit="${limit:-300}"
  t0=$SECONDS
  timeout "$limit" node "$@" 2>&1 | tee "$out"
  rc=${PIPESTATUS[0]}
  took=$((SECONDS - t0))
  if (( rc == 124 )); then
    echo "  FAIL ${1##*/} timed out after $((limit / 60)) minutes" | tee -a "$out"
  elif (( rc != 0 )) && ! grep -q "FAIL" "$out"; then
    echo "  FAIL ${1##*/} stopped with an error (exit $rc)" | tee -a "$out"
  fi
  if (( rc == 0 && took * 2 > limit )); then
    echo "  slow ${1##*/} took ${took}s, more than half its limit of ${limit}s"
  fi
  n=$(grep -cE '^\s*FAIL' "$out" || true)
  echo "  ran ${1##*/}: exit $rc, $n failed"
  rm -f "$out"
  return "$rc"
}
# Quits the browser as a person does, and checks that it went cleanly
# (LOAF-165): Browser.close over DevTools, then SIGTERM after 20 s and SIGKILL
# after 5 more, both unclean. A browser a verifier already quit is judged on
# the exit it had. Clean: exit 0, no signal, nothing in chrome.log a clean
# exit never prints (scripts/lib/browser-exit.mjs) -- LOAF-8's first version
# aborted at every quit and the suite passed. crash() below is the one
# deliberate kill, and is exempt.
stop() {
  if [[ -n "$PID" ]]; then
    local status=0 hung=""
    if kill -0 "$PID" 2>/dev/null; then
      node scripts/lib/browser-close.mjs "$PORT" >/dev/null 2>&1 || true
      for _ in $(seq 1 40); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
      if kill -0 "$PID" 2>/dev/null; then
        hung=1; kill "$PID" 2>/dev/null || true; sleep 5; kill -9 "$PID" 2>/dev/null || true
      fi
    fi
    wait "$PID" 2>/dev/null || status=$?
    if [[ -n "$hung" ]]; then echo "  FAIL the browser quits cleanly (hung, killed)"; RC=1
    else node scripts/lib/browser-exit.mjs "$PROFILE/chrome.log" "$status" || RC=1; fi
  fi
  [[ -n "$PROFILE" && -z "${PROFILE_DIR:-}" ]] && rm -rf "$PROFILE"
  PID=""; PROFILE=""
}
# Stop any browser left running, and print the section times (above).
WEB_PID=""
trap '[[ -z "$WEB_PID" ]] || kill "$WEB_PID" 2>/dev/null; stop; suite_time' EXIT
[[ -x "$BIN" ]] || { echo "error: no binary at $BIN" >&2; exit 1; }
# --headless=new does not build the Views sidebar; the headless Ozone platform
# runs the full browser UI without a display and does. The shell feature is
# forced on so the check does not depend on the build's default.
# START_URL (default about:blank; empty for no URL at all), SEED_PREFS (a
# Preferences JSON) and PROFILE_DIR (reuse this profile, and keep it) are
# optional, per launch.
launch() {
  PROFILE="${PROFILE_DIR:-$(mktemp -d)}"
  if [[ -n "${SEED_PREFS:-}" ]]; then mkdir -p "$PROFILE/Default"; printf '%s' "$SEED_PREFS" >"$PROFILE/Default/Preferences"; fi
  if [[ -n "${SEED_LOCAL_STATE:-}" ]]; then printf '%s' "$SEED_LOCAL_STATE" >"$PROFILE/Local State"; fi
  "$BIN" --ozone-platform=headless --enable-features=LoaferShell --no-sandbox --disable-gpu --password-store=basic --loafer-no-animations --user-data-dir="$PROFILE" --remote-debugging-port="$PORT" \
    --no-first-run --no-default-browser-check --window-size=1600,1000 \
    --disable-features=OptimizationHints,MediaRouter "$@" ${START_URL:+"$START_URL"} >"$PROFILE/chrome.log" 2>&1 &
  PID=$!
  for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && break; sleep 0.5; done
  curl -sf "http://127.0.0.1:$PORT/json/version" >/dev/null || { echo "error: DevTools port never came up"; tail -20 "$PROFILE/chrome.log"; exit 1; }
}

# Every check in scripts/ is run below, or left out here with its reason
# (LOAF-635): five were written and never added, the updater's among them, and
# the suite was green without them. Windows' own (verify-win-*) are found by
# verify-win.sh itself.
LEFT_OUT=(
  "verify-internal-urls.mjs run by verify-internal-urls.sh"
)
section "every check is in the suite"
ALL_NAMED=1
for v in scripts/verify-*.mjs; do
  v="${v##*/}"
  [[ "$v" == verify-win-* ]] && continue
  why=""
  for l in "${LEFT_OUT[@]}"; do [[ "$l" == "$v "* ]] && why="${l#* }"; done
  if grep -qE "^[^#]*run_verifier scripts/${v//./\\.}( |\$)" scripts/verify-sidebar.sh; then
    [[ -z "$why" ]] || { echo "  FAIL $v is run, and still listed as left out"; ALL_NAMED=0; RC=1; }
  elif [[ -z "$why" ]]; then
    echo "  FAIL $v is never run by the suite: add it, or say in LEFT_OUT why not"; ALL_NAMED=0; RC=1
  fi
done
(( ALL_NAMED )) && echo "  ok   every check in scripts/ is run, or left out with a reason"

START_URL=about:blank launch
section "verifying sidebar on out/$OUT"
run_verifier scripts/verify-sidebar.mjs "$PORT" || RC=1
stop

# Nothing talks to Google (LOAF-164): an idle launch with the component
# updater on its fast schedule, its net log read for the hosts it reached.
# Only the DoH resolver is expected. Loafer relies on the patches' explicit
# blocks rather than ungoogled's domain substitution; this shows they hold.
section "verifying no request goes to Google"
NETLOG="$(mktemp)"
DOH_HOST="$(sed -E 's#^[a-z]+://([^/:]+).*#\1#' <<<"$DOH_TEMPLATE")"
START_URL=about:blank launch --test-type --log-net-log="$NETLOG" --net-log-capture-mode=Default \
  --component-updater=fast-update
sleep "${NETWORK_IDLE_SECS:-60}"
stop
run_verifier scripts/verify-network.mjs "$NETLOG" "$DOH_HOST" || RC=1
rm -f "$NETLOG"

# Google's Widevine CDM is never built in or shipped (LOAF-8): its licence
# forbids distributing it without an agreement with Google. Users fetch it
# from Google themselves (Settings, or a site's prompt).
section "verifying the build carries no Widevine CDM"
CDM_FOUND="$(find "$(dirname "$BIN")" -maxdepth 3 \( -iname 'WidevineCdm' -o -iname 'libwidevinecdm*' \) \
  -not -path '*/obj/*' -not -path '*/gen/*' -print -quit)"
if [[ -z "$CDM_FOUND" ]]; then echo "  ok   no WidevineCdm/ or libwidevinecdm in out/$OUT"
else echo "  FAIL out/$OUT carries Widevine: $CDM_FOUND"; RC=1; fi

# Framing. The expected values come from the prefs the build uses, so the
# check cannot drift from them. --test-type hides the "unsupported flag"
# infobar that --no-sandbox raises: it sits above the page and would be
# measured as margin. The headless screen defaults to 1x1, so fullscreen
# needs a real size. 1.45 is a fractional scale, where upstream slides the
# page 1 DIP under the sidebar -- that made the left margin 13px once.
PREFS=overrides/chrome/browser/ui/loafer/shell/shell_prefs.cc
# The margin's default since it's a setting (LOAF-250): what the framing
# checks measure on a fresh profile.
MARGIN=$(grep -oE 'kDefaultContentMargin = [0-9]+' "${PREFS%.cc}.h" | grep -oE '[0-9]+$')
RADIUS=$(grep -A1 '^int ContentCornerRadius()' "$PREFS" | grep -oE '[0-9]+' | head -1)
[[ -n "$MARGIN" && -n "$RADIUS" ]] || { echo "error: could not read ContentMargin/ContentCornerRadius from $PREFS" >&2; exit 1; }
for SCALE in 1 1.45; do
  START_URL=about:blank launch --test-type --ozone-override-screen-size=1920,1200 \
    --enable-ui-devtools="$UI_PORT" --force-device-scale-factor="$SCALE"
  section "verifying framing at scale $SCALE (margin ${MARGIN}px, corners ${RADIUS}px)"
  run_verifier scripts/verify-framing.mjs "$PORT" "$UI_PORT" "$MARGIN" "$RADIUS" || RC=1
  stop
done

# An infobar is the top of the page's card (LOAF-62). No --test-type: the
# "unsupported command-line flag" infobar that --no-sandbox raises is the one
# measured.
START_URL=about:blank launch --ozone-override-screen-size=1920,1200 --enable-ui-devtools="$UI_PORT"
section "verifying an infobar inside the frame"
run_verifier scripts/verify-infobar.mjs "$PORT" "$UI_PORT" "$MARGIN" "$RADIUS" || RC=1
stop

# The space's colour and a gradient space's gradient as the window paints
# them, read from the headless platform's window dumps (LOAF-73): the
# sidebar is see-through, and one paint runs behind it and around the page.
section "verifying the window's colour"
DUMP="$(mktemp -d)"
START_URL="" launch --test-type --ozone-dump-file="$DUMP"
run_verifier scripts/verify-window-colour.mjs "$PORT" "$DUMP" || RC=1
stop
rm -rf "$DUMP"

# Closing the last tab keeps the window, however it is closed; closing the
# window still quits. A fresh browser per case: the regression was a crash.
# The "sites" are this browser's own DevTools endpoint, so no network is
# needed: the pin is on 127.0.0.1, the ordinary tab on localhost. The pin
# cases open the pin's tab through the pin (verify-lasttab.mjs).
PIN_URL="http://127.0.0.1:$PORT/json/version"
OTHER_URL="http://localhost:$PORT/json/version"
SEED='{"loafer":{"spaces":{"favorites":[],"next_id":2,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[],"pins":[{"title":"Pinned","url":"'"$PIN_URL"'"}]}]}}}'
section "verifying last-tab close"
for CASE in tab-x tab-ctrlw pin-x pin-ctrlw ctrlw-thrice window-close; do
  START_URL="$OTHER_URL" SEED_PREFS="$SEED" launch --test-type
  run_verifier scripts/verify-lasttab.mjs "$PORT" "$CASE" || RC=1
  if [[ "$CASE" == window-close ]] && selected verify-lasttab.mjs && kill -0 "$PID" 2>/dev/null; then
    sleep 2; kill -0 "$PID" 2>/dev/null && { echo "  FAIL window-close: browser process still running"; RC=1; }
  fi
  stop
done

# A pin's tab stays bound wherever it navigates (LOAF-60). The seeded pin has
# no id -- the stored format before pins had ids -- so the load-time
# migration has to give it one before it can bind a tab at all.
section "verifying pins"
START_URL="$OTHER_URL" SEED_PREFS="$SEED" launch --test-type
run_verifier scripts/verify-pins.mjs "$PORT" "$PIN_URL" "$OTHER_URL" || RC=1
stop

# Duplicate (LOAF-109), and middle-click with Undo (LOAF-120): pins, a folder
# holding a pin and a subfolder with a pin of its own, and a favourite.
section "verifying Duplicate, middle-click and Undo"
O="http://127.0.0.1:$PORT/json/version"
ROWS_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[{"url":"'"$O"'?fav","title":"Fav"}],"next_id":30,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[{"id":20,"name":"Work","parent":0,"pos":1},{"id":21,"name":"Deep","parent":20,"pos":1}],"pins":[{"id":10,"url":"'"$O"'?alpha","title":"","name":"Alpha","folder":0,"pos":0},{"id":11,"url":"'"$O"'?bravo","title":"","name":"Bravo","folder":20,"pos":0},{"id":12,"url":"'"$O"'?charlie","title":"","name":"Charlie","folder":21,"pos":0},{"id":13,"url":"'"$O"'?delta","title":"","name":"Delta","folder":0,"pos":2}]}]}}}'
START_URL="$OTHER_URL" SEED_PREFS="$ROWS_SEED" launch --test-type
run_verifier scripts/verify-row-actions.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
stop

# Folders moved from Today to the pinned area (LOAF-82): a profile from
# before then, with a folder that held tabs, comes up with the folder
# dissolved and its pins in order.
section "verifying the folder migration"
OLD_FOLDERS='{"loafer":{"spaces":{"favorites":[],"next_id":5,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[{"id":4,"name":"Old","parent":0,"color":"","collapsed":false}],"pins":[{"id":2,"title":"First","url":"'"$PIN_URL"'"},{"id":3,"title":"Second","url":"'"$OTHER_URL"'"}]}]}}}'
START_URL="" SEED_PREFS="$OLD_FOLDERS" launch --test-type
run_verifier scripts/verify-folder-migration.mjs "$PORT" || RC=1
stop

# The site-controls panel (LOAF-13) on an http page whose site has
# notifications allowed, seeded as a content-setting exception.
section "verifying site controls"
SITE_SEED='{"profile":{"content_settings":{"exceptions":{"notifications":{"http://127.0.0.1:'"$PORT"',*":{"setting":1}}}}}}'
START_URL="$PIN_URL" SEED_PREFS="$SITE_SEED" launch --test-type
run_verifier scripts/verify-site-controls.mjs "$PORT" || RC=1
stop

# The certificate viewer, from the panel's connection row, in Loafer's look
# (LOAF-141): an https page of the script's own, on a throwaway certificate.
section "verifying the certificate viewer's look"
CERT_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":2,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#1e2b4a","folders":[],"pins":[]}]}}}'
START_URL="" SEED_PREFS="$CERT_SEED" launch --test-type --ignore-certificate-errors
run_verifier scripts/verify-cert-viewer.mjs "$PORT" "$((PORT + 8))" || RC=1
stop

# A site's prompts and Chromium's own menus (LOAF-131, LOAF-14): where a
# permission prompt opens, docked and hidden; its colours and its buttons;
# the page's right-click menu in each window's own space colour, always
# (LOAF-195). Headless, Chromium turns permission
# requests down unasked; --loafer-headless-prompts lets the prompt show.
section "verifying a site's prompts and native menus"
PROMPT_DUMP="$(mktemp -d)"
PROMPT_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":3,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#1e2b4a","folders":[],"pins":[]},{"id":2,"name":"Sun","emoji":"","color":"#f2d479","folders":[],"pins":[]},{"id":3,"name":"Dusk","emoji":"","color":"#3fae6a","color2":"#7b4fd6","text":"auto","folders":[],"pins":[]}]}}}'
START_URL="$PIN_URL" SEED_PREFS="$PROMPT_SEED" launch --test-type --loafer-headless-prompts \
  --enable-ui-devtools="$UI_PORT" --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events \
  --ozone-dump-file="$PROMPT_DUMP" --ozone-override-screen-size=1920,1200 \
  --use-fake-device-for-media-stream --force-dark-mode
run_verifier scripts/verify-permission-prompt.mjs "$PORT" "$UI_PORT" "$PROMPT_DUMP" "http://127.0.0.1:$PORT" || RC=1
stop
rm -rf "$PROMPT_DUMP"

# Copied links leave out what only tracks where they came from (LOAF-601):
# by the key, the ⋯ menu and a page's right-click menu, with both messages
# and the switch. Its own browser, a site on <port>+1, UI DevTools on +2.
section "verifying copied links"
run_verifier scripts/verify-copy-link.mjs "$BIN" "$PORT" || RC=1

# What a page reads back of a picture it drew (LOAF-629): exact by default,
# and with the switch on a little different by site. Its own browser, the
# sites on <port>+1.
section "verifying harder to recognise"
run_verifier scripts/verify-recognise.mjs "$BIN" "$PORT" || RC=1

# The reader view (LOAF-600): where its book is, an article read in the
# space's colours with nothing of the site running, "Aa", and the way back.
# Its own browser, the site on <port>+1.
section "verifying the reader view"
run_verifier scripts/verify-reader.mjs "$BIN" "$PORT" || RC=1

# The Chrome Web Store behind a choice (LOAF-91): off until the first "Add to
# Chrome" asks; then automatic, or updates only when asked; and .crx links
# (LOAF-93). It runs its own browsers, against a stand-in store, update
# service and self-hosting site on <port>+2, +3 and +4.
section "verifying the Chrome Web Store modes"
CHROMIUM_SRC="$CHROMIUM_SRC" run_verifier scripts/verify-webstore.mjs "$BIN" "$PORT" || RC=1

# What the store marks as malware goes off, and an extension from elsewhere
# updates from its own site whatever the store's mode is (LOAF-675). Its own
# browser over four launches, the stand-ins on <port>+2 to +5.
section "verifying extension updates and the store's marks"
CHROMIUM_SRC="$CHROMIUM_SRC" run_verifier scripts/verify-extension-updates.mjs "$BIN" "$PORT" || RC=1

# Clear cookies and site data on quit, but for the sites kept (LOAF-69). Its
# own browser over four launches of one profile, the sites on <port>+1.
section "verifying clear on quit"
run_verifier scripts/verify-clear-on-quit.mjs "$BIN" "$PORT" || RC=1

# Widevine behind a choice (LOAF-8): off sends nothing and removes a CDM left
# from before; on request checks only when asked, automatic on Loafer's own
# schedule, and never another component. Its own browsers, against a stand-in
# update service on <port>+1.
section "verifying the Widevine modes"
run_verifier scripts/verify-widevine.mjs "$BIN" "$PORT" || RC=1

# Widevine's prompts (LOAF-8): a site that needs it asks while it's off --
# download with automatic updates or on request, not now, or never on this
# site -- and, on request, an old one offers a check. Its own browsers,
# against the stand-in update service and two stand-in sites on <port>+2..4.
section "verifying Widevine's prompts"
run_verifier scripts/verify-widevine-prompt.mjs "$BIN" "$PORT" || RC=1

# A popup's text is its sidebar's (LOAF-166): the space's light or dark
# choice, or the sidebar's "auto" rule, not a colour pushed to 4.5:1. Four
# spaces, the title read from window dumps. Its own browsers.
section "verifying a popup's text is its sidebar's"
run_verifier scripts/verify-popup-text.mjs "$BIN" "$PORT" || RC=1

# On a white space the see-through parts show (LOAF-356): every channel at
# 240 or more takes a faint dark tint and a white pill with a shadow; an
# off-white and a lemon yellow keep the white glow. Sidebar, Settings window
# and loafer://history. Its own browser.
section "verifying a white space's see-through parts"
run_verifier scripts/verify-white-space.mjs "$BIN" "$PORT" || RC=1

# Favourites changing with the profile on a space switch (LOAF-420): a site
# both lists have glides, the rest fade; nothing between spaces on one
# profile, nothing with animations off. Its own browser, twice.
section "verifying the favourites' change of profile"
run_verifier scripts/verify-fav-swap.mjs "$BIN" "$PORT" || RC=1

# The autofill drop-down in the space's colours (LOAF-251): a datalist's
# options on blue, light yellow and navy, read from the popup's own dump.
# Its own browsers.
section "verifying the autofill drop-down's colours"
run_verifier scripts/verify-autofill-popup.mjs "$BIN" "$PORT" || RC=1

# Chromium's WebUI pages, the PDF viewer and print preview in the space's
# colours (LOAF-253, LOAF-247's 3b): blue, light yellow and navy -- the page
# the space's shade, its text the space's, every pair readable, from
# colors.css and window dumps. Its own browsers.
section "verifying Chromium's pages are in the space's colours"
run_verifier scripts/verify-webui-colors.mjs "$BIN" "$PORT" || RC=1

# loafer://flags, version and five more pages in the space's colours
# (LOAF-303), on solid and gradient spaces, following a move to another one.
# Its own browsers.
section "verifying loafer://flags and its like are in the space's colours"
run_verifier scripts/verify-page-colors.mjs "$BIN" "$PORT" || RC=1

# Chromium's pages that crash the browser in a tab, or do nothing in Loafer,
# show the blocked page instead; loafer://newtab is Loafer's empty tab
# (LOAF-302). Its own browsers.
section "verifying the pages that don't open in a tab"
run_verifier scripts/verify-blocked-pages.mjs "$BIN" "$PORT" || RC=1

# The quick start (LOAF-181): a new profile's card of thirteen steps, the
# first picking the theme, the second making the first space with the user; the ring, the live keys, every
# way out, shown once, ⋯ > Quick start; never by itself on an existing
# profile or under DevTools without --loafer-quick-start. Its own browsers.
section "verifying the quick start"
run_verifier scripts/verify-quick-start.mjs "$BIN" "$PORT" || RC=1

# Its "Moving in" (LOAF-527): the default browser through a stand-in, as
# Windows asks and set by policy; a fake Chrome and Brave brought over --
# bookmarks, history, an engine, autofill, a passwords export -- counted,
# the old bookmarks bar pinned in the space. Its own browsers.
section "verifying the quick start's moving in"
run_verifier scripts/verify-quick-start-import.mjs "$BIN" "$PORT" || RC=1

# What's new (LOAF-279): after an update the sidebar's card, its pages in the
# command bar's popup, once; ⋯ and Settings > About open them again; none for
# a new profile. Chromium's own update toast stays off (LOAF-280).
section "verifying what's new"
run_verifier scripts/verify-whats-new.mjs "$BIN" "$PORT" || RC=1

# A popup that closes itself goes, not kept as an empty window (LOAF-256):
# the last-tab rule keeps normal windows only. Its own browser.
section "verifying a popup that closes itself goes"
run_verifier scripts/verify-popup-close.mjs "$BIN" "$PORT" || RC=1

# Popups in Loafer's look (LOAF-268): the bar and the rounded page card in
# the colours of the space each came from -- solid, light, gradient, edited
# while open, private. Read from window dumps. Its own browser.
section "verifying popups in Loafer's look"
run_verifier scripts/verify-popup-look.mjs "$BIN" "$PORT" || RC=1

# Links from other apps in a small window (LOAF-504): a second launch's URL
# in a link window -- back, forward, the space chip and its menu, its size
# kept, its key, none after a relaunch, a tab with the switch off. Its own
# browser, twice.
section "verifying links from other apps in a small window"
run_verifier scripts/verify-link-window.mjs "$BIN" "$PORT" || RC=1

# Spell-check dictionaries (LOAF-270): American English shipped, Dutch
# converted from a stand-in system Hunspell folder, again when it's newer.
# No network. Its own browser, twice.
section "verifying spell-check dictionaries"
run_verifier scripts/verify-spellcheck.mjs "$BIN" "$PORT" || RC=1

# Private windows (LOAF-140): Ctrl+Shift+N's black "Private" space on the
# empty window, nothing to save in its menus, whatever would save refused,
# no tab crossing between private and normal windows, a torn-out tab still
# private, none back after a crash, nothing kept. Its own browser.
section "verifying private windows"
run_verifier scripts/verify-private-window.mjs "$BIN" "$PORT" || RC=1

# Split view (LOAF-112): Alt+Shift+N opens the command bar first and splits
# once something is chosen; a tab or closed pin dropped at the page's edge
# splits, left, right or below; each half its own card in the margin, the
# gap the space's colour, square in fullscreen, no outline or mini toolbar.
# Its own browser.
section "verifying split view"
run_verifier scripts/verify-split.mjs "$BIN" "$PORT" || RC=1

# Picture-in-picture on a switch (LOAF-116): a playing video pops out when
# another tab or space shows, and back; the Settings > Appearance switches;
# none when muted or switched off. Its own browser, silent (a fake audio
# device), on an https page of its own.
section "verifying picture-in-picture"
run_verifier scripts/verify-pip.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-screenshot.mjs "$BIN" "$PORT" || RC=1

# "Report a problem" and "Suggest an idea" (LOAF-518), from the command bar and
# Settings > About: GitHub's forms, a stand-in in its place. Its own browser.
section "verifying reporting a problem"
run_verifier scripts/verify-report-problem.mjs "$BIN" "$PORT" || RC=1

# A site allowed the location never makes Loafer ask Google (LOAF-630), a
# stand-in in place of everyone. Its own browser.
section "verifying the location"
run_verifier scripts/verify-location.mjs "$BIN" "$PORT" || RC=1

# Used, not idle (LOAF-633): speech, a saved address, push messages, a
# redirect and DevTools' own page never reach Google; websites and Widevine
# do. Its own browser, twice.
section "verifying that Loafer itself never asks Google"
run_verifier scripts/verify-google.mjs "$BIN" "$PORT" || RC=1

# Resizing the small window keeps the video's shape (LOAF-116), on Wayland:
# a nested, throwaway KWin of its own on a virtual output, driven by a
# pointer through its fake-input protocol, as headless has no compositor.
# Skipped, saying so, without kwin_wayland.
section "verifying picture-in-picture resizing"
run_verifier scripts/verify-pip-resize.mjs "$BIN" "$PORT" || RC=1

# The hidden sidebar's peek with a real pointer (LOAF-298), on a nested KWin
# as above: x on the tab on screen from the card, the pointer onto the page
# that comes up, and the peek slides away -- it stayed out. Skipped, saying
# so, without kwin_wayland.
section "verifying the peek with a real pointer"
run_verifier scripts/verify-peek-pointer.mjs "$BIN" "$PORT" || RC=1

# The window buttons with a real pointer (LOAF-591), on a nested KWin: lit all
# the way from one to the next, in Loafer's look and in Oxford, and the strip
# beside them still moves and maximises the window. Skipped, saying so,
# without kwin_wayland.
section "verifying the window buttons with a real pointer"
run_verifier scripts/verify-window-buttons.mjs "$BIN" "$PORT" || RC=1

# The sidebar resized with a real pointer (LOAF-597), on a nested KWin as
# above: the pixels before the page that are the handle's, with a scrollbar
# beside them and without. Skipped, saying so, without kwin_wayland.
section "verifying resizing the sidebar with a real pointer"
run_verifier scripts/verify-resize-pointer.mjs "$BIN" "$PORT" || RC=1

# The Settings window's keys with a real keyboard (LOAF-408), on a nested
# KWin as above: Ctrl+, opens it with its page focused and closes it, after
# Alt+Tab and a press on its drag strip too -- with nothing focused in it,
# keys reached nothing. Skipped, saying so, without kwin_wayland.
section "verifying the Settings window's real keys"
run_verifier scripts/verify-settings-keys.mjs "$BIN" "$PORT" || RC=1

# A download dragged out of the sheet (LOAF-314), on a nested KWin as above,
# onto a drop target of our own: moved, copied, moved after the drop as
# Dolphin does, a running one, and a restart. Skipped, saying so, without
# kwin_wayland.
section "verifying a download dragged out of the sheet"
run_verifier scripts/verify-download-drag.mjs "$BIN" "$PORT" || RC=1

# Resizing from a rounded window corner (LOAF-353), on a nested KWin as
# above: a press on the drawn curve resizes both ways, 20 px in doesn't.
# Skipped, saying so, without kwin_wayland.
section "verifying resizing from a rounded corner"
run_verifier scripts/verify-corner-resize.mjs "$BIN" "$PORT" || RC=1

# A full sidebar (LOAF-355): 20 pins and 25 tabs in one scroller, rows
# whole, the divider and New Tab stuck, scrolled into view and by a drag.
section "verifying a full sidebar"
run_verifier scripts/verify-sidebar-overflow.mjs "$BIN" "$PORT" || RC=1

# Favourites and players when there are many (LOAF-357): two rows that fill
# the width, "+N" and its card, a favourite dragged into place, three
# players folding into one strip in a short window.
section "verifying favourites and players"
run_verifier scripts/verify-favorites.mjs "$BIN" "$PORT" || RC=1

# The interface font (LOAF-326): the face each page actually draws in --
# Open Sans by default, Settings' choice followed at once, the system font,
# a restart. Its own browser, twice.
section "verifying the interface font"
run_verifier scripts/verify-ui-font.mjs "$BIN" "$PORT" || RC=1

# The motion groundwork (LOAF-331): the timings, the helper, and its
# switches -- --loafer-no-animations (as the suite runs), --loafer-motion-
# scale, --force-prefers-reduced-motion. Its own browser, four times.
section "verifying the motion timings and switches"
run_verifier scripts/verify-motion.mjs "$BIN" "$PORT" || RC=1

# The shared look values (LOAF-586), the groundwork of themes: every corner
# of Loafer's pages from loafer_tokens.css, each today's size, and
# --loafer-corners reaching them all. Its own browser.
section "verifying the shared look values"
run_verifier scripts/verify-tokens.mjs "$BIN" "$PORT" || RC=1

# A space's shades (LOAF-588): one rule for Loafer's pages, and the native
# copy the same, over thirteen spaces. Its own browser.
section "verifying a space's shades, on the pages and natively"
run_verifier scripts/verify-space-colors.mjs "$BIN" "$PORT" || RC=1

# Oxford, the second theme (LOAF-589): its two looks for one space and for
# everywhere, in the sidebar, the window, Settings, history and the command
# bar; a space in Loafer's look beside them untouched. Its own browser, twice.
section "verifying Oxford, the second theme"
run_verifier scripts/verify-oxford.mjs "$BIN" "$PORT" || RC=1

# The themes as data (LOAF-594): the list the pages get, the strict reader of
# theme files, and spaces saved by an older Loafer or in a theme this one
# doesn't have. Then Brogue, the first that is only data: its values, the
# lines on its background, its contrast, and the picker. Then every other
# value a theme can have, with Slipper, Plimsoll and Clog. Each its own browser.
section "verifying the themes' data"
run_verifier scripts/verify-themes.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-terminal.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-theme-values.mjs "$BIN" "$PORT" || RC=1

# A theme's parts (LOAF-593): each choice there is alone on Loafer's look, and
# each alone on Oxford's, changes that part and no other, with
# everything in its place, in the sidebar and in Settings. Its own browser.
section "verifying a theme's parts, one at a time"
run_verifier scripts/verify-theme-parts.mjs "$BIN" "$PORT" || RC=1

# The space's name's line and the slid-out sidebar's edge, in each theme
# (LOAF-597). Browsers of their own.
section "verifying the space's name and the hidden sidebar's edge in each theme"
run_verifier scripts/verify-space-head.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-peek-theme.mjs "$BIN" "$PORT" || RC=1

# Themes of one's own (LOAF-592): made in Settings with a preview, worn,
# changed while two windows wear one, exported, deleted, added from files, and
# there after a restart. Its own browser, twice.
section "verifying making a theme"
run_verifier scripts/verify-theme-creator.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-theme-copies.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-top-buttons.mjs "$BIN" "$PORT" || RC=1

# The animations (LOAF-332 to 344), each slowed with --loafer-motion-scale to
# catch it part-way, under reduced motion (a fade), and with
# --loafer-no-animations (nothing moves). Each its own browser, three times.
section "verifying the sidebar's animations"
run_verifier scripts/verify-sidebar-motion.mjs "$BIN" "$PORT" "$UI_PORT" || RC=1
section "verifying the command bar's and site controls' entrances"
run_verifier scripts/verify-bar-motion.mjs "$BIN" "$PORT" "$UI_PORT" || RC=1
section "verifying the command bar's key pressed again"
run_verifier scripts/verify-bar-toggle.mjs "$BIN" "$PORT" || RC=1
section "verifying the window's colour fade and the sidebar's slide"
run_verifier scripts/verify-window-motion.mjs "$BIN" "$PORT" "$UI_PORT" || RC=1
section "verifying prompts growing from their anchor"
run_verifier scripts/verify-prompt-motion.mjs "$BIN" "$PORT" || RC=1
section "verifying the tab switch's cross-fade"
run_verifier scripts/verify-tab-switch-motion.mjs "$BIN" "$PORT" || RC=1

# The touchpad swipe (LOAF-345), driven for real with
# --enable-gpu-benchmarking: the threshold, a flick, spring-back, the page's
# picture beneath mid-slide, back-to-opener, a private window, reduced motion
# and the shell off. Its own browser, four times.
section "verifying the swipe back and forward"
run_verifier scripts/verify-swipe-nav.mjs "$BIN" "$PORT" || RC=1

# The names the desktop sees (LOAF-179): every process loafer, none chrome;
# the systemd scope named after the app id; one browser to a profile. With
# LOAFER_OLD_BIN (a build from before 0.2, named chrome), the handover from
# that one too.
section "verifying the process names and app id"
run_verifier scripts/verify-identity.mjs "$BIN" "$PORT" ${LOAFER_OLD_BIN:+"$LOAFER_OLD_BIN"} || RC=1

# No remote debugging on the everyday profile (LOAF-697), however its folder
# is named; any other as before. Its own browsers, each in a home of its own.
section "verifying what can be debugged"
run_verifier scripts/verify-debug-port.mjs "$BIN" "$PORT" || RC=1

# The file a network sets the proxy with is used up to 16 MB (LOAF-690).
section "verifying the proxy file's limit"
run_verifier scripts/verify-proxy-file.mjs "$BIN" "$PORT" || RC=1

# Back on a tab opened from a link closes it for the tab it came from
# (LOAF-184), from the sidebar's arrow, Alt+Left and the mouse's back button;
# a space move or a pin ends it. The arrows dim only when they'd do nothing
# (LOAF-185). Its own browser, with two spaces.
section "verifying back to the opener, and the arrows"
run_verifier scripts/verify-back-to-opener.mjs "$BIN" "$PORT" || RC=1

# ↻ is Stop while the page loads (LOAF-225): × while it loads, a press stops
# it -- dropped, not asked for again -- and ↻ again after; it follows the tab
# on screen; at 160 px the ⋯ menu's item swaps the same way. Its own
# browsers, and a server that holds a page open.
section "verifying reload and stop"
run_verifier scripts/verify-reload-stop.mjs "$BIN" "$PORT" || RC=1

# The loading line (LOAF-278): 40% of the top margin's height, popping in, in its middle, while
# the page loads, centred on the card, in the empty window's shade, its
# glint moving; gone after; never for a page that loads at once; inside the
# page's top edge in F11. From window dumps; its own browser and server.
section "verifying the loading line"
run_verifier scripts/verify-loading-line.mjs "$BIN" "$PORT" || RC=1
run_verifier scripts/verify-loading-line.mjs "$BIN" "$PORT" --reduced || RC=1

# A row's text gets the room its hidden buttons held (LOAF-227): titles to
# the row's edge at rest, the buttons over a fade on hover, the fade exactly
# what shows in every state; the buttons still work. Its own browser, silent.
section "verifying the room a row's text gets"
run_verifier scripts/verify-row-room.mjs "$BIN" "$PORT" || RC=1

# The default keys follow Arc for Windows (LOAF-186): Ctrl+S the sidebar,
# Ctrl+Alt+arrows and Alt+1..9 spaces and tabs, Ctrl+D pin, Ctrl+Shift+K
# clear, Ctrl+Shift+1 / 2 and Alt+Shift+W a split's halves and close. Its own
# browser, with three spaces.
section "verifying the default keys"
run_verifier scripts/verify-keys.mjs "$BIN" "$PORT" || RC=1

# The downloads sheet (LOAF-83): like one more space left of the first, opened
# by the footer's button or a swipe past the first space; the button's ring
# and dot; the list by day, its buttons, Clear; after a restart; a private
# window's own. Its own browser, with a local file server.
section "verifying the downloads sheet"
run_verifier scripts/verify-downloads.mjs "$BIN" "$PORT" || RC=1

# A program asks before it is kept (LOAF-671): which kinds, on which sites,
# Keep and Delete in the card and the list. Its own browser and made-up sites.
section "verifying the question before a program is kept"
run_verifier scripts/verify-keep.mjs "$BIN" "$PORT" || RC=1

# History (LOAF-283): the sidebar's history sheet (Ctrl+H, the footer's
# clock) and Loafer's history page, loafer://history -- by day with folds,
# by site, search, removing, a private window's none; Chromium's page still
# at chrome://history. Its own browser, twice; an older day with sqlite3.
section "verifying history"
run_verifier scripts/verify-history.mjs "$BIN" "$PORT" || RC=1

# Docked DevTools in Loafer's look (LOAF-292, LOAF-295): its panels the
# space's lighter shade with its text, dark where the text is white; cards on
# the window a margin from the page, the gaps its handles; one chip for the
# panels and its menu; device mode a card and an uncut screen; undocked
# Chromium's own. On a light and a dark space. Its own browser, twice.
section "verifying DevTools"
run_verifier scripts/verify-devtools.mjs "$BIN" "$PORT" || RC=1

# A breakout window's look (LOAF-127): its name opens its space's editor, and
# the colour and text chosen there are the next breakout windows', across a
# restart; one already open keeps its own; a private window's stays fixed.
# Its own browser, with two spaces.
section "verifying a breakout window's look"
run_verifier scripts/verify-window-look.mjs "$BIN" "$PORT" || RC=1

# Extensions without the native toolbar (LOAF-87): the site-controls panel
# lists, runs and pins them; popups open below the search bar. Its own
# browser, with four unpacked test extensions it writes.
section "verifying extensions in the panel"
run_verifier scripts/verify-extensions.mjs "$BIN" "$PORT" || RC=1

# Extensions' site access (LOAF-94): in the site-controls panel -- the
# access line and its choices, "wants access" with Allow and Dismiss, a
# reload that really changes whether the content script runs -- and
# Settings > Extensions > Sites. Its own browser, its own two extensions.
section "verifying extensions' site access"
run_verifier scripts/verify-extension-access.mjs "$BIN" "$PORT" || RC=1

# An extension's popup has rounded corners, its page clipped to them
# (LOAF-299), on a dark and a light space. Its own browsers.
section "verifying an extension popup's corners"
run_verifier scripts/verify-extension-popup.mjs "$BIN" "$PORT" || RC=1

# Third-party cookies on one site (LOAF-199): blocked by default, the
# site-controls panel lets one site through, only that one; switched back,
# blocked; no switch where they're allowed everywhere. Its own browser, three
# https stand-in sites on a throwaway certificate.
section "verifying third-party cookies on one site"
run_verifier scripts/verify-third-party-cookies.mjs "$BIN" "$PORT" || RC=1

# The sidebar's media player (LOAF-206): shows what plays in another tab --
# music, a video with picture-in-picture -- its buttons and scrub bar reach
# the page, a click opens the tab in its space. Its own browser, playing to a
# fake audio output: nothing is heard.
section "verifying the sidebar's media player"
run_verifier scripts/verify-media-player.mjs "$BIN" "$PORT" || RC=1

# Your data (LOAF-157): a profile exported -- plain, and locked with a
# password and history, opened independently with Node's scrypt and GCM --
# and imported into another: merged, replaced, refused when changed, wrong
# or too new. Two browsers of its own, on <port> and <port>+1.
section "verifying profile export and import"
run_verifier scripts/verify-profile-transfer.mjs "$BIN" "$PORT" || RC=1

# Sync between devices (LOAF-428 to 431): the meeting point built from
# server/sync and run on loopback, browsers of its own paired through
# Settings, each part synced; the relay with Docker's coturn, the home
# network with no meeting point; each device's own order (LOAF-628), relay
# passes that run out (LOAF-640). Skipped without Go.
section "verifying sync between devices"
run_verifier scripts/verify-sync.mjs "$BIN" "$PORT" || RC=1

# Loafer's own Settings (LOAF-190 to 193): the window, its colours and
# groups, Loafer's settings in it and Chromium's common ones. Its own
# browser, with two spaces and window dumps.
section "verifying the Settings window"
run_verifier scripts/verify-settings.mjs "$BIN" "$PORT" || RC=1

# Settings > Shortcuts in groups (LOAF-405): the headings, the chips, Space 1
# to 9 folded, search. Its own browser.
section "verifying Settings > Shortcuts' groups"
run_verifier scripts/verify-shortcuts.mjs "$BIN" "$PORT" || RC=1

# Settings an administrator locked are shown as locked (LOAF-215): Chromium's
# local test policies, through Local State. Its own browser.
section "verifying locked settings"
run_verifier scripts/verify-managed-settings.mjs "$BIN" "$PORT" || RC=1

# The sidebar's ⋯ menu, Loafer's own, and the + right-clicked (LOAF-316,
# LOAF-171). Its own browser.
section "verifying the ⋯ menu"
run_verifier scripts/verify-menu.mjs "$BIN" "$PORT" || RC=1

# The sidebar's menus close when the focus goes to the page, as a click
# there takes it (LOAF-95).
section "verifying sidebar menus close on a click elsewhere"
START_URL="$PIN_URL" launch --test-type
run_verifier scripts/verify-menu-dismiss.mjs "$PORT" || RC=1
stop

# At the narrowest sidebar, menus keep their size and reach over the page
# (LOAF-142): the sidebar's view grows by the overhang, the page stays put.
section "verifying menus reaching over the page"
OVERHANG_DUMP="$(mktemp -d)"
START_URL="$PIN_URL" SEED_PREFS='{"vertical_tabs":{"uncollapsed_width":150}}' launch --test-type \
  --enable-ui-devtools="$UI_PORT" --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events \
  --ozone-dump-file="$OVERHANG_DUMP"
run_verifier scripts/verify-menu-overhang.mjs "$PORT" "$UI_PORT" "$OVERHANG_DUMP" "http://127.0.0.1:$PORT" || RC=1
stop
rm -rf "$OVERHANG_DUMP"

# The window's four outer corners (LOAF-56): rounded when restored, square
# when maximised or fullscreen; read from window dumps. The radius is the
# page's plus the margin (shell_prefs WindowCornerRadius).
section "verifying the window's corners"
CORNERS_DUMP="$(mktemp -d)"
START_URL=about:blank launch --test-type --ozone-override-screen-size=1920,1200 \
  --ozone-dump-file="$CORNERS_DUMP"
run_verifier scripts/verify-window-corners.mjs "$PORT" "$CORNERS_DUMP" "$((MARGIN + RADIUS))" || RC=1
stop
rm -rf "$CORNERS_DUMP"

# The hidden sidebar's peek (LOAF-78): the pointer on the left edge slides
# it out over the page, drawn above it. UI DevTools sends the pointer to the
# sidebar's region and reads bounds; the window dumps show what is on top.
section "verifying the hidden sidebar's peek"
PEEK_DUMP="$(mktemp -d)"
START_URL="$PIN_URL" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events \
  --ozone-dump-file="$PEEK_DUMP" --loafer-peek-slide-ms=1000 --ozone-override-screen-size=1920,1200
run_verifier scripts/verify-peek.mjs "$PORT" "$UI_PORT" "$PEEK_DUMP" || RC=1
stop
rm -rf "$PEEK_DUMP"
# The empty window holds the peek out (LOAF-119): a plain launch with the
# sidebar hidden, which is a Local State pref.
section "verifying the empty window's peek"
EMPTY_PEEK_DUMP="$(mktemp -d)"
START_URL="" SEED_LOCAL_STATE='{"loafer":{"shell":{"sidebar_hidden":true}}}' launch --test-type \
  --enable-ui-devtools="$UI_PORT" --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events \
  --ozone-override-screen-size=1920,1200 --ozone-dump-file="$EMPTY_PEEK_DUMP"
run_verifier scripts/verify-empty-peek.mjs "$PORT" "$UI_PORT" "http://127.0.0.1:$PORT" "$EMPTY_PEEK_DUMP" || RC=1
stop
rm -rf "$EMPTY_PEEK_DUMP"
# The peek's card against its shadow at fractional scales (LOAF-313): no
# pale column of the bare page between them on a light page. Its own
# browser, at 1.25 and 1.45.
section "verifying the peek's edge at fractional scales"
run_verifier scripts/verify-peek-edge.mjs "$BIN" "$PORT" || RC=1
# The sidebar shown or hidden is each window's own (LOAF-378).
section "verifying the sidebar per window"
run_verifier scripts/verify-sidebar-per-window.mjs "$BIN" "$PORT" || RC=1
# The sidebar never becomes the window's title bar (LOAF-382).
section "verifying the sidebar's drag area"
run_verifier scripts/verify-sidebar-drag-area.mjs "$BIN" "$PORT" || RC=1
# Profiles for spaces (LOAF-301): each its own storage, by every way a tab
# opens, moves and comes back. Its own browser, twice.
section "verifying space profiles"
run_verifier scripts/verify-space-profiles.mjs "$BIN" "$PORT" || RC=1
# Notifications from two of them (LOAF-696): each pressed, answered and closed
# in its own. Its own browser, on a session bus of its own.
section "verifying notifications in spaces with their own logins"
run_verifier scripts/verify-notifications.mjs "$BIN" "$PORT" || RC=1
# A tab opened behind (LOAF-376): its row lit for a moment, nothing else
# changed; hidden, a short mark on the hot zone. Its own browser, twice.
section "verifying a tab opened behind"
run_verifier scripts/verify-tab-behind.mjs "$BIN" "$PORT" || RC=1
# The built-in ad and tracker blocker (LOAF-381): what reaches the network
# by default, per site and switched off, the first page after launch, the
# site controls' row and choice, Settings' switch, and a restart. Its own
# browsers, the hosts mapped to a local server.
section "verifying the ad and tracker blocker"
run_verifier scripts/verify-adblock.mjs "$BIN" "$PORT" || RC=1
# Its lists kept current (LOAF-385): off, on request and automatic against a
# stand-in list server, a newer list blocking without a restart, one cut short
# refused, off going back to the shipped lists. Its own browsers.
section "verifying the blocker's list updates"
run_verifier scripts/verify-adblock-updates.mjs "$BIN" "$PORT" || RC=1

# Loafer's own updates (LOAF-498, LOAF-602) against a stand-in release: off,
# on request and automatic, the signatures, the card, and Linux's package,
# which is only told of. Its own browsers.
section "verifying Loafer's own updates"
run_verifier scripts/verify-updates.mjs "$BIN" "$PORT" || RC=1

# The certificate log list and key pins a Release takes along (LOAF-672).
# No browser and no network.
section "verifying the lists a Release refreshes"
if selected verify-lists.sh; then ./scripts/verify-lists.sh || RC=1; fi

# Dragging out of the sidebar: the dragged row floats over the whole window
# (LOAF-122), and out of the window a tab moves to a new one (LOAF-123).
section "verifying dragging out of the sidebar"
O="http://127.0.0.1:$PORT/json/version"
TEAR_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":30,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[{"id":20,"name":"Stack","parent":0,"pos":1}],"pins":[{"id":10,"url":"'"$O"'?pin","title":"","name":"Pinned","folder":0,"pos":0}]}]}}}'
TEAR_DUMP="$(mktemp -d)"
START_URL="$O?start" SEED_PREFS="$TEAR_SEED" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --ozone-override-screen-size=1920,1200 --ozone-dump-file="$TEAR_DUMP"
run_verifier scripts/verify-tearout.mjs "$PORT" "$UI_PORT" "$TEAR_DUMP" "http://127.0.0.1:$PORT" || RC=1
stop
rm -rf "$TEAR_DUMP"

# Normal windows share one list of tabs (LOAF-129): the same tabs in one
# order in every window, dimmed where they don't live, moved over when used.
section "verifying windows sharing their tabs"
SHARED_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":30,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[],"pins":[{"id":10,"url":"'"$O"'?pin","title":"","name":"Pinned","folder":0,"pos":0}]},{"id":2,"name":"Work","emoji":"","color":"#e06c75","folders":[],"pins":[]}]}}}'
SHARED_DUMP="$(mktemp -d)"
START_URL="$O?start" SEED_PREFS="$SHARED_SEED" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events --ozone-dump-file="$SHARED_DUMP"
run_verifier scripts/verify-shared-windows.mjs "$PORT" "$UI_PORT" "http://127.0.0.1:$PORT" "$SHARED_DUMP" || RC=1
stop
rm -rf "$SHARED_DUMP"

# Shortcuts pressed while the sidebar has focus reach the browser (LOAF-63).
section "verifying shortcuts from the sidebar"
KEYS_DUMP="$(mktemp -d)"
START_URL="$OTHER_URL" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --ozone-override-screen-size=1920,1200 --ozone-dump-file="$KEYS_DUMP"
run_verifier scripts/verify-sidebar-keys.mjs "$PORT" "$PIN_URL" "$UI_PORT" "$KEYS_DUMP" || RC=1
stop
rm -rf "$KEYS_DUMP"

# A plain launch starts as an empty window, not with a "New tab" tab
# (LOAF-65). That tab was also the chrome://newtab/ whose every visibility
# change logged "incorrect profile type" (LOAF-58).
# The empty page's lightening, from the colour mixer's header, which keeps
# it since LOAF-211 (EmptyPageLighten() returns it). A grep finding nothing
# ends the suite under set -e, so it's checked by name.
LIGHTEN=$(grep -oE 'kLoaferEmptyPageLighten = [0-9]+\.[0-9]+' \
  overrides/chrome/browser/ui/color/loafer_space_color_mixer.h | grep -oE '[0-9]+\.[0-9]+' || true)
[[ -n "$LIGHTEN" ]] || { echo "  FAIL can't read kLoaferEmptyPageLighten from loafer_space_color_mixer.h"; RC=1; LIGHTEN=0.25; }
# Both colour schemes: under a dark scheme Blink paints a blank page with its
# own dark background, which is how the first version of the tint (LOAF-66)
# passed here in light mode and stayed black on a dark desktop.
for SCHEME in light dark; do
  section "verifying startup ($SCHEME)"
  DARK=(); [[ "$SCHEME" == dark ]] && DARK=(--force-dark-mode)
  START_URL="" launch --test-type "${DARK[@]}"
  run_verifier scripts/verify-startup.mjs "$PORT" "$OTHER_URL" "$LIGHTEN" || RC=1
  if grep -q 'incorrect profile type' "$PROFILE/chrome.log"; then
    echo "  FAIL the startup log mentions chrome://newtab (\"incorrect profile type\")"; RC=1
  else
    echo "  ok   the startup log has no chrome://newtab error"
  fi
  stop
done

# The command bar opens on the page's address, and in the space's colours
# (LOAF-107, LOAF-88).
section "verifying the command bar"
CB_DUMP="$(mktemp -d)"
START_URL="http://127.0.0.1:$PORT/json/version?cb" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --ozone-override-screen-size=1920,1200 --ozone-dump-file="$CB_DUMP"
run_verifier scripts/verify-commandbar.mjs "$PORT" "http://127.0.0.1:$PORT" "$UI_PORT" "$CB_DUMP" || RC=1
stop
rm -rf "$CB_DUMP"

# A site offered once (LOAF-222): the ready-made GitHub and YouTube beside the
# engines Chromium adds after a visit (written into Web Data with sqlite3),
# "git" and "you" offer each once. Its own browser, launched twice.
section "verifying a site is offered once"
run_verifier scripts/verify-site-dupes.mjs "$BIN" "$PORT" || RC=1

# The command bar's grey inline completion only while the field holds what
# was typed (LOAF-249): arrowing onto a suggestion left the old one drawn
# after its address. Its own browser.
section "verifying the command bar's inline completion"
run_verifier scripts/verify-inline-completion.mjs "$BIN" "$PORT" || RC=1

# Retry without private DNS (LOAF-9): its own DoH server answering NXDOMAIN,
# the error page's button, the retry skipping DoH for that host alone, for
# this profile and session. Its own browser, launched twice.
section "verifying retry without private DNS"
run_verifier scripts/verify-dns-retry.mjs "$BIN" "$PORT" || RC=1

# The margin around the page, from a slider (LOAF-250): the card, a split's
# gap and divider follow it live, and it holds through a restart. Its own
# browser, twice.
section "verifying the margin slider"
run_verifier scripts/verify-margin-slider.mjs "$BIN" "$PORT" || RC=1

# Unloading tabs nobody is looking at (LOAF-233): Settings > Performance,
# idle spaces (5 s standing in for minutes), and loading tabs only when
# opened after a restart. Its own browser, three times.
section "verifying unloading idle tabs"
run_verifier scripts/verify-memory-saver.mjs "$BIN" "$PORT" || RC=1

# A new install as a person starts it, without the flags below (LOAF-572).
section "verifying a first launch"
run_verifier scripts/verify-first-launch.mjs "$BIN" "$PORT" || RC=1

# The error page, the warnings and the crashed page in the space's colours
# (LOAF-304), and links for other apps (LOAF-550). A browser of its own each.
section "verifying the error pages"
run_verifier scripts/verify-error-page.mjs "$BIN" "$PORT" || RC=1
section "verifying links for other apps"
run_verifier scripts/verify-app-links.mjs "$BIN" "$PORT" || RC=1

# Sites whose certificate was cancelled, against a stand-in list (LOAF-614).
section "verifying cancelled certificates"
run_verifier scripts/verify-cancelled-certs.mjs "$BIN" "$PORT" || RC=1

# Pages locked in by the system's own sandbox, on a browser started as a person
# does (LOAF-615); and hostile pages against Loafer's own controls (LOAF-617).
section "verifying the sandbox"
run_verifier scripts/verify-sandbox.mjs "$BIN" "$PORT" || RC=1
section "verifying hostile pages"
run_verifier scripts/verify-hostile-pages.mjs "$BIN" "$PORT" || RC=1

# Web pages' default scrollbar: overlay, in the space's colour, a page's own
# style untouched (LOAF-104); and middle-click autoscroll (LOAF-103).
section "verifying page scrollbars"
SB_DUMP="$(mktemp -d)"
START_URL="$PIN_URL" launch --test-type --enable-ui-devtools="$UI_PORT" --ozone-dump-file="$SB_DUMP"
run_verifier scripts/verify-scrollbars.mjs "$PORT" "$UI_PORT" "$SB_DUMP" || RC=1
stop
rm -rf "$SB_DUMP"
section "verifying middle-click autoscroll"
START_URL="$PIN_URL" launch --test-type
run_verifier scripts/verify-autoscroll.mjs "$PORT" || RC=1
stop

# Swiping between spaces (LOAF-72): three spaces, the middle one a gradient,
# each with a pin to recognise it by.
section "verifying swiping between spaces"
O="http://127.0.0.1:$PORT/json/version"
SWIPE_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":30,"spaces":[{"id":1,"name":"Home","emoji":"","color":"#2fda85","folders":[],"pins":[{"id":10,"url":"'"$O"'?alpha","title":"","name":"Alpha","folder":0,"pos":0}]},{"id":2,"name":"Work","emoji":"","color":"#e06c75","color2":"#61afef","text":"light","folders":[{"id":20,"name":"Projects","parent":0,"pos":1}],"pins":[{"id":11,"url":"'"$O"'?bravo","title":"","name":"Bravo","folder":0,"pos":0},{"id":13,"url":"'"$O"'?delta","title":"","name":"Delta","folder":20,"pos":0}]},{"id":3,"name":"Play","emoji":"","color":"#f5d76e","text":"auto","folders":[],"pins":[{"id":12,"url":"'"$O"'?charlie","title":"","name":"Charlie","folder":0,"pos":0}]}]}}}'
SWIPE_DUMP="$(mktemp -d)"
START_URL="$O?home" SEED_PREFS="$SWIPE_SEED" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --ozone-override-screen-size=1920,1200 --ozone-dump-file="$SWIPE_DUMP"
run_verifier scripts/verify-space-swipe.mjs "$PORT" "$UI_PORT" "$SWIPE_DUMP" || RC=1
stop
rm -rf "$SWIPE_DUMP"
# How it moves on the way, animations on (LOAF-500): a browser of its own.
section "verifying how a swipe between spaces moves"
run_verifier scripts/verify-space-swipe-motion.mjs "$BIN" "$PORT" || RC=1

# The footer keeps the lit space in its middle (LOAF-576): a browser of its own.
section "verifying the footer follows the lit space"
run_verifier scripts/verify-footer-follow.mjs "$BIN" "$PORT" || RC=1

# Switching space puts that space on screen (LOAF-68).
section "verifying space switching"
START_URL="" launch --test-type
run_verifier scripts/verify-space-switch.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
stop

# Tabs outlive a restart (LOAF-59): build a session, quit cleanly, relaunch
# the same profile and compare what comes back.
section "verifying restore across a restart"
RESTORE_PROFILE="$(mktemp -d)"
PROFILE_DIR="$RESTORE_PROFILE" START_URL="" SEED_PREFS="$SEED" launch --test-type
run_verifier scripts/verify-restore.mjs "$PORT" setup "http://127.0.0.1:$PORT" || RC=1
for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
PROFILE_DIR="$RESTORE_PROFILE" stop
PROFILE_DIR="$RESTORE_PROFILE" START_URL="" launch --test-type
run_verifier scripts/verify-restore.mjs "$PORT" check "http://127.0.0.1:$PORT" || RC=1
PROFILE_DIR="$RESTORE_PROFILE" stop
rm -rf "$RESTORE_PROFILE"

# A dragged-out window is forgotten on a restart, and the tabs dragged from
# one into the main window are not (LOAF-124).
section "verifying a dragged-out window across a restart"
BREAKOUT_PROFILE="$(mktemp -d)"
PROFILE_DIR="$BREAKOUT_PROFILE" START_URL="$O?start" SEED_PREFS="$TEAR_SEED" launch --test-type \
  --ozone-override-screen-size=1920,1200
run_verifier scripts/verify-breakout-restart.mjs "$PORT" setup "http://127.0.0.1:$PORT" || RC=1
for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
PROFILE_DIR="$BREAKOUT_PROFILE" stop
PROFILE_DIR="$BREAKOUT_PROFILE" START_URL="" launch --test-type
run_verifier scripts/verify-breakout-restart.mjs "$PORT" check "http://127.0.0.1:$PORT" || RC=1
PROFILE_DIR="$BREAKOUT_PROFILE" stop
rm -rf "$BREAKOUT_PROFILE"

# Switching space mid-drag (LOAF-139): three spaces and two pins in the first
# (the second let go mid-slide, LOAF-228).
section "verifying space switches mid-drag"
HOP_SEED='{"loafer":{"spaces":{"folders_v2":true,"favorites":[],"next_id":30,"spaces":[{"id":1,"name":"One","emoji":"","color":"#5b8def","folders":[],"pins":[{"id":10,"url":"'"$O"'?pin","title":"Pinned One","name":"Pinned One","folder":0,"pos":0},{"id":11,"url":"'"$O"'?late","title":"Pinned Late","name":"Pinned Late","folder":0,"pos":1}]},{"id":2,"name":"Two","emoji":"","color":"#2fda85","folders":[],"pins":[]},{"id":3,"name":"Three","emoji":"","color":"#e0706b","folders":[],"pins":[]}]}}}'
START_URL="$O?start" SEED_PREFS="$HOP_SEED" launch --test-type
run_verifier scripts/verify-drag-space.mjs "$PORT" "http://127.0.0.1:$PORT" || RC=1
stop

# The resizable sidebar (LOAF-86): the handle, its limits, the narrow top
# row, a width per window, and a window's own width across a restart.
section "verifying the sidebar's resize handle"
RESIZE_PROFILE="$(mktemp -d)"
RESIZE_DUMP="$(mktemp -d)"
PROFILE_DIR="$RESIZE_PROFILE" START_URL="" launch --test-type --enable-ui-devtools="$UI_PORT" \
  --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events --ozone-dump-file="$RESIZE_DUMP"
run_verifier scripts/verify-resize.mjs "$PORT" "$UI_PORT" setup "http://127.0.0.1:$PORT" "$RESIZE_DUMP" || RC=1
for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
PROFILE_DIR="$RESIZE_PROFILE" stop
PROFILE_DIR="$RESIZE_PROFILE" START_URL="" launch --test-type --enable-ui-devtools="$UI_PORT"
run_verifier scripts/verify-resize.mjs "$PORT" "$UI_PORT" check "http://127.0.0.1:$PORT" || RC=1
PROFILE_DIR="$RESIZE_PROFILE" stop
rm -rf "$RESIZE_PROFILE" "$RESIZE_DUMP"

# A launch after a crash (LOAF-89). Any crash used to make every later launch
# crash too ("Restore pages?" needs the hidden app menu button). Now a crash
# reopens the tabs, unless the last automatic reopen crashed within a minute.
# One profile, crashed for real (kill -9) between the phases.
section "verifying a restart after a crash"
CRASH_PROFILE="$(mktemp -d)"
# The tabs' pages come from a server of their own. They were the browser's own
# DevTools address, and a tab restored to that has no address for a moment,
# which no website's does: 12 runs of 12 against a server have both.
WEB_PORT=$((PORT + 2))
node -e 'require("http").createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<title>" + q.url + "</title>"); }).listen(+process.argv[1], "127.0.0.1")' "$WEB_PORT" &
WEB_PID=$!
ORIGIN="http://127.0.0.1:$WEB_PORT"
# The one deliberate kill: reaped, and exempt from stop's clean-exit check.
crash() {
  kill -9 "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
  PID=""
}
# UI DevTools reads "Restore pages?" and clicks it; its synthetic clicks are
# behind a feature, listed with LoaferShell (a second --enable-features would
# replace the first).
relaunch() {
  PROFILE_DIR="$CRASH_PROFILE" START_URL="" launch --test-type --enable-ui-devtools="$UI_PORT" \
    --enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events
}
crash_node() { run_verifier scripts/verify-crash-restart.mjs "$PORT" "$@" || RC=1; }
PROFILE_DIR="$CRASH_PROFILE" START_URL="" SEED_PREFS="$SEED" launch --test-type
crash_node open "$CRASH_PROFILE" "$ORIGIN" a b
crash
# 1. A crash reopens the tabs, and the reopen is watched for a minute.
relaunch
crash_node expect "$CRASH_PROFILE" reopened true "$UI_PORT" a b
crash
# 2. A crash inside that minute: no reopen this time, and the launch survives
#    the "Restore pages?" popup -- a crash loop seen once, anchored now.
relaunch
crash_node expect "$CRASH_PROFILE" fresh false "$UI_PORT" a b
crash_node open "$CRASH_PROFILE" "$ORIGIN" c
crash
# 3. The next crash reopens again; a clean quit inside the watched minute...
relaunch
crash_node expect "$CRASH_PROFILE" reopened true "$UI_PORT" c
crash_node quit
PROFILE_DIR="$CRASH_PROFILE" stop
FLAG=$(python3 -c 'import json,sys; print(str(json.load(open(sys.argv[1])).get("loafer",{}).get("shell",{}).get("crash_reopen_pending",False)).lower())' "$CRASH_PROFILE/Local State" 2>/dev/null || echo "?")
if [[ "$FLAG" == false ]]; then echo "  ok   a clean quit inside the watched minute clears the flag"; else echo "  FAIL a clean quit inside the watched minute clears the flag ($FLAG)"; RC=1; fi
# 4. ...so a crash any time later still reopens rather than asks.
relaunch
crash_node open "$CRASH_PROFILE" "$ORIGIN" d
crash
relaunch
crash_node expect "$CRASH_PROFILE" reopened true "$UI_PORT" d
# 5. LOAF-480: a crash inside that minute again, and "Restore pages?" left
#    unanswered. The window under it was the new tab page, a listed
#    "loafer://newtab" tab, saved with the session and back on every launch;
#    it's the empty window now, and nothing of it comes back.
crash
relaunch
crash_node carryon "$CRASH_PROFILE" "$UI_PORT"
crash_node quit
PROFILE_DIR="$CRASH_PROFILE" stop
relaunch
crash_node nonewtab
PROFILE_DIR="$CRASH_PROFILE" stop
kill "$WEB_PID" 2>/dev/null || true; WEB_PID=""
rm -rf "$CRASH_PROFILE"
exit $RC
