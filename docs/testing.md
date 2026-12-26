# Testing Loafer

Loafer's checks drive real browsers on throwaway profiles and look at what a
person would see: the sidebar, spaces, pins, restore, crashes, extensions,
the command bar, permissions, windows, and the window's framing and colours
read from real window dumps. This file is how to run them, the rules every
check follows, and what each one covers. How to build what they run against
is in [DEVELOPING.md](DEVELOPING.md); the visual rules they guard are in
[design.md](design.md).

## Running the checks

- **Verify the symptom, not the patch.** `LOAFER_OUT=Dev
  ./scripts/verify-sidebar.sh` and `LOAFER_OUT=Dev
  ./scripts/verify-internal-urls.sh` drive a throwaway profile over
  DevTools, headless (Ozone's headless platform). `verify-sidebar.sh` is the
  full suite: its own sidebar checks, then every verifier in the catalogue
  below.
- **`verify-framing.mjs`** reads real view bounds over UI DevTools
  (`--enable-ui-devtools`, WebSocket only, at `ws://127.0.0.1:PORT/0`) at
  scale 1 and 1.45. It is the tool for any layout question: margins, what is
  visible, and layer corner radii.
- **Pixels** come from headless window dumps (`--ozone-dump-file`), decoded
  with `scripts/lib/png.mjs`. Verifiers reach Loafer's Settings window with
  `scripts/lib/settings-window.mjs`.
- **Extend them when fixing a bug** -- a regression guard that reproduces
  the original failure is worth more than the fix.
- **Never rebuild an out dir while a suite runs against it**: the run then
  mixes two builds, and its results mean nothing.
- **Part of the suite**: `VERIFY_ONLY="verify-x.mjs verify-y.mjs"
  ./scripts/verify-sidebar.sh` runs only those verifiers (the suite's own
  checks between them, each launch's clean exit among them, still run);
  `verify-win.sh` takes the names after its out dir. Each verifier's run
  ends with a `  ran <verifier>: exit N, M failed` line, so a run's
  failures can be told apart by verifier. The Release uses both to run
  again only what a fix to the checks changed (LOAF-564).

## Which checks to run

Not the full suite for every Dev build. While working, run the verifiers for
what changed, plus any a search shows exercising the touched files, keys or
features (grep `scripts/verify-*`). Passing those is enough to commit.

Touching SpacesService, the sidebar handler or a window's layout is not by
itself a reason for a full run -- four full runs in one day for four
features was an hour of lost building each. The full suite
(`verify-sidebar.sh`, about 30 minutes: 28m13s on 2026-10-16 -- its last
`time` line says) runs only:

- for a big change that affects everything (the layer and patch machinery,
  the accelerator table, startup and session restore as a whole, a rework of
  the sidebar's core render);
- before a Release build, and for a Chromium upgrade (both run it anyway);
- when it has been a while: many changes since the last full run.

For a feature in progress: its own new checks plus the existing verifiers of
the areas it touches, nothing more.

In weeks of full runs, the only things it caught beyond the targeted
verifiers were flaky checks. Each of its ">>" sections ends with a `  time`
line, header to header, and the run with its total (2026-10-15): read those
before trimming it, or when it nears the Release build's two-hour limit for
the suite (an hour until 2026-11-08, when 157's failing run reached it:
47m37s on 156).

## A wrong test is fixed, not rebuilt for

When a check fails because the test is wrong (LOAF-322), fix the test and
run it again against the build that's there -- never rebuild, or bump the
version, for it. `scripts/version.sh` counts only commits that change what
goes into the browser (its `NOT_BUILT` list leaves out the checks, docs and
the build's tooling; a new file counts until it's listed there), so a
test-only commit keeps the version and hash, and `version.sh
--unchanged-since` says whether a kept out dir's commit has every built file
as it is now. A test fixed on an upgrade branch once made 0.6.1 into 0.6.2
and cost a 48-minute rebuild of nothing.

## Rules for every test launch

These hold for every browser a check, a watch or a measurement starts. A new
verifier follows them too.

- **Keep the key in the profile** (LOAF-324): every launch passes
  `--password-store=basic`. Without it, on KDE, each launch with a fresh
  profile asks KWallet for its key over the real session bus, and the person
  at the desktop gets a KWallet prompt per launch. `grep -o --
  '--user-data-dir=' | wc -l` and the same for the flag, over
  `scripts/verify-*` and `scripts/watch`, should give the same count.
- **Animations off** (LOAF-331): every launch that passes
  `--password-store=basic` passes `--loafer-no-animations` too, so no check
  waits on, or races with, an animation. Only an animation's own check runs
  without it, slowed with `--loafer-motion-scale=N` to catch it part-way,
  and once with `--force-prefers-reduced-motion`. A new animation goes
  through `motion()` (chrome://resources/js/loafer_motion.js), the
  loafer_motion.css tokens, or `loafer::motion::Duration()` natively, so the
  switches and the system's reduced motion apply to it.
- **Silent**: any check whose browser plays media passes
  `--disable-audio-output` (with a fake device where it needs one), so
  nothing is ever heard through the machine's speakers. `--mute-audio` is
  not a substitute: it makes a tab not audible at all, and the checks that
  look at audible tabs then see nothing.
- **Every launch ends with a clean exit** (LOAF-165): exit code 0, no
  signal, and no "dangling pointer", "Received signal" or "Check failed" in
  the browser's log. `verify-sidebar.sh`'s `stop` quits with Browser.close
  and checks it; a verifier that runs its own browser quits it with
  `quitCleanly()` from `scripts/lib/browser-exit.mjs`. Only a deliberate
  kill (`crash()` in the crash-restart section) is exempt. Waiting for the
  process to go is not enough: LOAF-8's first version aborted at every quit
  of the Dev build, and 754 checks passed.
- **Nothing in a verifier waits forever** (LOAF-169): every DevTools
  request's helper gives up after 60 s, resolving `{timedOut: true}`, and
  `verify-sidebar.sh` runs each verifier through `run_verifier`, a 15-minute
  limit ending in a named FAIL. A verifier with a browser of its own exits
  on SIGTERM, so its exit handler takes that browser down. One lost UI
  DevTools reply once held the suite, and the Release build queued behind
  it, from 21:07 to 08:56. A new verifier's helper needs the same timeout.
- **The binary** is `loafer`, the build target still `chrome`; scripts take
  an out dir's binary from `loafer_bin` (config.sh). See DEVELOPING.md,
  "The binary".

## Headless drives the touchpad swipe for real

LOAF-345: launch with `--enable-gpu-benchmarking` and
`--ozone-override-screen-size` (headless's screen is 1x1, and the overscroll
threshold comes out negative), then `chrome.gpuBenchmarking.swipe(dir, px,
cb, x, y, speed, fling, 2)` from the page; `'right'` is back, a fling of 0
becomes 1000 (pass 1 for none), and the callback never fires once the page
navigates. CDP's synthesizeScrollGesture can't: it sends no fling, so a
swipe never completes. The swipe slide is `LoaferSwipeNav`
(overrides/content/browser/web_contents/aura/), installed by gen-swipe-nav.py
in place of GestureNavSimple while the shell is on.

## Checks on a real compositor

Headless has no window manager, so what needs a real pointer, real keys or a
real desktop runs on a nested KWin: `kwin_wayland --virtual` started on its
own D-Bus session with a throwaway config, a window rule placing the window
under test, and a pointer (and keys, "kdown"/"kup") through KWin's
fake-input protocol, `scripts/lib/fake-pointer.c`, built each run; the
browser on it with `--ozone-platform=wayland`. `scripts/lib/drop-target.c`
stands in for a file manager's folder as a drop target. These checks are
skipped, saying so, without `kwin_wayland`. The catalogue names each one
("on a nested KWin").

## Watches

A Chromium bug re-tested on each upgrade gets a watch:
`scripts/watch/<name>.mjs`, with a `// Watch: LOAF-N` line, taking `<binary>
<port>`, ending with one `WATCH LOAF-N: …` line (exit 0 not seen, 1 still
there, 2 couldn't run). The upgrade runs every watch against out/Dev after a
green build; watches never fail an upgrade. First one:
`split-opacity-dcheck.mjs` (LOAF-177); then `uvpaa-opaque-dcheck.mjs`
(LOAF-317: a sandboxed frame asking for a passkey authenticator aborts the
Dev browser).

## Windows checks

LOAF-473: `scripts/verify-win.sh [Win-Dev|Win-Release] [verify-x.mjs ...]`
runs the suite against a Windows build in a Windows 11 virtual machine under
libvirt.

- **The VM.** `scripts/win/vm.sh` starts it (from its `clean` snapshot when
  there is one), installs the out dir's runtime files into `C:\lt\bin`, and
  resets it between verifiers. Run by hand: `vm.sh up`, `install <out>`,
  `reset`, `down`, `snapshot`, `setup`, `ssh [cmd]`, `shot <file.png>`. The
  VM is set up once by hand: a test account that signs in by itself, SSH
  with a key used for the VM alone, its firewall letting SSH in from the
  host only.
- **How a check runs in it.** The verifiers run on the host unchanged, with
  `scripts/win/loafer-vm.mjs` as their binary: a stand-in that sends the
  profile and file arguments up, has the agent in the test account's desktop
  session (`scripts/win/agent.ps1`, the LoaferAgent task, started at
  sign-in) start loafer.exe there, forwards DevTools' and UI DevTools' ports
  down and the check's own servers up, and ends as Loafer does, with its
  exit code, the log on stdout and the profile back. SSH can't reach that
  desktop session itself, which is why the agent is there.
- **Its settings**, all optional:
  - `LOAFER_VM_NAME` -- the libvirt domain (default `win11`);
  - `LOAFER_VM_USER` -- the test account (default `loafer-test`);
  - `LOAFER_VM_KEY` -- the SSH key (default `~/.ssh/loafer_vm`);
  - `LOAFER_VM_SNAPSHOT` -- the snapshot `up` reverts to (default `clean`);
  - `LOAFER_VM_IP` -- the VM's address, when libvirt's lease can't say it;
  - `LOAFER_VM_EXE` -- loafer.exe inside the VM (default
    `C:\lt\bin\loafer.exe`);
  - `LOAFER_VM_KEEP=1` -- leave the VM running at the end, to look at;
  - `LOAFER_VM_DEBUG=1` -- log every command;
  - `LOAFER_VM_BUILD`, `LOAFER_VM_ROOT` and `LOAFER_VM_PORTS` are set by the
    scripts themselves (the out dir the VM runs, the check's process, the
    ports to forward).
- **Which run where**: a verifier's second line says `// Platforms: linux
  win`; none means Linux only. Mark a new one for Windows when it doesn't
  need Linux's own (window dumps, KWin, /proc, Docker, a local download
  path). `verify-win-*.mjs` are Windows' own (`// Platforms: win`): the
  frame's strip and buttons -- in an empty window with the sidebar hidden too,
  LOAF-507, and with a theme's line along the strip --, the names Windows
  sees, the installer's card
  (`verify-win-installer.mjs`, LOAF-512: the out dir's real
  mini_installer.exe run in the session, first install, repair, an update
  while Loafer runs, a newer one installed, --silent, and over a Loafer
  whose folder was deleted by hand (LOAF-571); its window text says
  what the card shows; LOAF-496, uninstalling by Windows' own uninstall
  command: Loafer's card asks, and pressed with the real pointer Cancel
  keeps Loafer, Uninstall keeps the profile, and with "Also delete them"
  ticked the profile goes too), and the updater (`verify-win-update.mjs`,
  LOAF-498: the installed Loafer finds a newer version at a stand-in
  release, downloads and installs it in the background, shows "Update
  ready", and its Restart brings it up on the new version, the page still
  open), and how it looks (`verify-win-look.mjs`, LOAF-570: the screen's
  own pixels as Windows composed them, at 100% and at 150% -- the sidebar
  and the margins in a solid space's colour, the card's rounded bottom
  corners, a sidebar menu on its own background with its shadow beside it,
  the command bar its own colour to its very edges with no dark
  frame or Windows border, and a gradient space's margins running from its
  first colour to its second; a screenshot of each in
  `$LOAFER_LOG_DIR/win-look`), and the touchpad (`verify-win-touchpad.mjs`,
  LOAF-500: two-finger swipes from Windows 11's imitated touchpad,
  `scripts/win/touchpad.ps1`, with Windows' own glide after them, which
  DevTools' gestures don't have -- on the sidebar and on its card when it's
  hidden, one space per swipe, the way it was made, to and fro, two in a row
  and quickly, a page open in every space; a flick past the last space or
  past Downloads gives once and is back in its place, frame by frame,
  LOAF-605, LOAF-606; and with the card away, two fingers up over the same
  place scroll the page), and taking hold of the Settings window
  (`verify-win-settings-drag.mjs`, LOAF-609: in every theme its top moves it,
  up to Windows' buttons, and in Oxford it is pulled there with the pointer).
- **Windows' side of a check** -- WM_NCHITTEST, the real pointer and
  keyboard, menus, the registry -- is a PowerShell script run in the session
  through the agent: `sessionRun()` in `scripts/win/vm-ssh.mjs`, with
  `scripts/win/probe.ps1`'s `[LoaferProbe]` prepended.
- **A file a check and a running Loafer both use** -- a theme it exports, say
  -- goes through `scripts/lib/browser-file.mjs`: on Linux a file beside the
  profile, for the VM one on its own disk, read and written over SSH.
- **Setting the VM up again** (agent.ps1 changed): `scripts/win/vm.sh
  setup`, then `scripts/win/vm.sh snapshot` for a new `clean`.

## The verifier catalogue

What each verifier checks, by area. "Its own browser" means the verifier
launches and quits a browser of its own rather than sharing the suite's.

### The sidebar's rows: tabs, pins, folders, favourites

- **`verify-lasttab.mjs`**: Closing the last tab every way.
- **`verify-pins.mjs`**: A pin's tab stays bound wherever it navigates;
  renaming tabs and pins, Edit URL… and Pin this page, and no dot on an open
  pin.
- **`verify-folder-migration.mjs`**: A profile's old Today folders are
  dissolved on load, its pins kept in order.
- **`verify-row-room.mjs`**: LOAF-227: a tab's, open pin's and download's
  text has the row's whole width -- the sound and buttons float over its end
  in a `.acts` cluster, the text fading out beneath them with a mask set by
  the row's `--fade`. At rest a title reaches the row's edge and one that
  fits there shows whole; in every state -- active, hovered, playing, an
  open pin, split halves, a download hovered -- the cluster's width is the
  fade, nothing reserved for what doesn't show; the close and Remove from
  the list still work, pressed with the real pointer. Its own browser,
  silent; with a shots dir, crops at rest and hovered.
- **`verify-row-actions.mjs`**: Duplicate on tabs and pins; middle-click
  closes a tab, an open pin's tab, a closed pin or a folder, with Undo that
  restores a folder whole and re-binds its tabs; no autoscroll in the
  sidebar; a closed pin dragged into Today becomes a background tab, and
  over Today shows the drop slot and lands where it showed, LOAF-352.
- **`verify-tab-behind.mjs`**: LOAF-376: a middle-clicked link's tab arrives
  with its row lit in the pill's shade, fading over 1.8 s, the tab on screen
  and the list's scroll unchanged; one opened in front lights nothing; with
  the sidebar hidden, the middle of the hot zone lights for a moment in the
  window dumps, not the edge above it or near the top, and goes. Its own
  browser, animations on, then reduced motion.
- **`verify-favorites.mjs`**: LOAF-357: twelve favourites are two rows of
  four, the last "+5", each row filling the width, and "+5" opens the other
  five in a card; removed one by one to one, each count laid out right (1-3
  one row, then two, the top never shorter); six again, added from a tab's
  menu, three and three; one dragged with the real mouse onto the fifth
  place moves there, the others making room, its place an empty tile in the
  tiles' own shade, and let go it stays -- the order kept across a reload --
  while Esc mid-drag puts it back; three tone pages playing in a 640 px
  window are one "3 playing" strip, their strips shown on hover, and in a
  1150 px one three strips. Its own browser, silent.
- **`verify-fav-swap.mjs`**: LOAF-420: with separate favourites, a space
  switch to another profile brings its list with motion, the pick of six
  mockups -- GitHub, in both lists, glides to its new place (a transform),
  the others fade out and in; Home -> Lab on one profile moves nothing;
  under --loafer-no-animations nothing animates. Slowed 8x, the favourites'
  animations sampled in the page every 30 ms. Its own browser, twice.
- **`verify-media-player.mjs`**: The sidebar's media player, LOAF-206: from
  another tab, the playing page's title, artist and site at rest, sound
  bars, and for a video the picture-in-picture button, none for music;
  hidden on the playing tab; open on hover, pause and play, the page's own
  previous and next track and the scrub bar reach it, picture-in-picture
  goes in and out; the newest session at the bottom of the stack; paused, it
  stays; a click opens the tab back in its own space; with its tabs closed,
  it goes. LOAF-212, the tab's own row: sound bars while it plays, the
  speaker in their place on hover, pressed as a person presses (120 ms) it
  mutes without switching to the tab, the slashed speaker staying while
  muted -- paused too -- and unmuting; the menu's Mute tab / Unmute tab,
  none on a silent tab; paused, the bars held for the 2 s grace, then gone;
  an open pin's row the same. LOAF-213: a page that skips tracks by swapping
  its source keeps the player on screen through the gap, sampled every 15
  ms; a source that never comes back is let go after the 3 s hold; a closed
  tab at once. LOAF-207: with the sidebar hidden (Ctrl+S) and music playing,
  the sidebar page is parked -- still visible to itself, nothing animating
  -- and two peeks over UI DevTools each show the card with its content in
  the first dumped frame it appears in, the page moving again while out.
  LOAF-223, the stack: three pages playing, three strips, newest at the
  bottom; on one's tab only its strip hides, and back in its place after;
  the middle strip's pause and next reach its page alone, paused it stays in
  its place; a closed tab takes only its strip; past three, "+1 more", the
  rest shown while hovered; a track change on one keeps both strips on
  screen. Its own browser, generated test pages, `--disable-audio-output` --
  nothing is heard; with a shots dir, the player at rest and open.

### The sidebar itself: width, menus, per window

- **`verify-resize.mjs`**: The resize handle, the sidebar's last 12 px up to
  the page, LOAF-86: the width follows a drag, stops at 150 and 500 (164 and
  514 up to the page, LOAF-597) and never collapses, double-click gives the
  standard 254; below 190 the top row keeps ⋯ ▯ and ← →
  ↻ move into ⋯; a width per window, a new window at the width set last, and
  a window's own width across a restart; on hover a 48 px pill in the middle
  of the handle, as a split's grip is, in a selected row's colour, from a
  window dump, LOAF-145 and LOAF-175.
- **`verify-resize-pointer.mjs`**: LOAF-597, the same handle with a real
  pointer, on a nested KWin as verify-peek-pointer's: pressed and carried from
  each pixel near the page, the last 12 resize and no other, the last 6 where
  a list scrolls, in Loafer's look and in Oxford; the scrollbar beside them
  scrolls and a row's x closes its tab; at the top it resizes and doesn't move
  the window; pressed twice the width is the standard one again.
- **`verify-sidebar-per-window.mjs`**: LOAF-378: the sidebar shown or hidden
  is each window's own. With two windows, ▯ in one hides that window's
  sidebar -- its page grows -- and leaves the other's; the other's ▯ hides
  its own. A new window opens as last left, and so does the window after a
  restart. Its own browser, twice.
- **`verify-sidebar-drag-area.mjs`**: LOAF-382: the sidebar is never the
  window's title bar, with a real pointer on a nested KWin. Chromium 156
  asks the region whether a point is caption, and the region asked
  upstream's own rows first -- hidden under the sidebar page but keeping
  their bounds -- so the lower sidebar, under the hidden bottom row, moved
  the window: no tab drag, no swipe, Chromium's frame menu on a right-click.
  With Today reaching into that row, a row above it and two inside it each
  drag and open Loafer's menu. Skipped without kwin_wayland.
- **`verify-menu.mjs`**: The sidebar's ⋯ menu, Loafer's own, LOAF-316: four
  big buttons -- New window, New private window, Find, Print -- the zoom row
  and New folder, This page, Your data, Tools, Settings, Help, Quit Loafer;
  no More… or Profile; live keys; side menus on hover and →, ← back to their
  row, a menu row hovered putting one away; zoom's + takes the page to 110%
  and back; Window and Private open their windows, the private one's menu
  without New folder, History or Quick start; no Cast, as Loafer builds
  without device discovery; LOAF-171: the footer's + right-clicked offers
  New space, New private window and New window, its click still the new
  space's editor. Its own browser.
- **`verify-menu-dismiss.mjs`**: The sidebar's menus close when the focus
  goes to the page, as a click there takes it; moved with F6, since DevTools
  clicks move no focus; and LOAF-174: a page's "Skip to content" link, shown
  on keyboard focus only, stays hidden when the sidebar hides with the focus
  in it and through Tab and Shift+Tab round the sidebar, which loop inside
  it.
- **`verify-menu-overhang.mjs`**: At 150px a menu keeps its size and reaches
  over the page, LOAF-142: the view grows by the overhang, the page stays
  put, the menu's colour in a window dump over the page, a press beside it
  closes it.
- **`verify-drag-space.mjs`**: Holding a dragged tab, pin or link at the
  sidebar's edge or on a space icon switches space, LOAF-139: after the hold
  only, space by space to the last, dropped in the new space, Esc back to
  where it started, a link's slot gone once its drag is over; and a space's
  icon reordered live, the bottom bar staying put, LOAF-144.

### The hidden sidebar's peek

- **`verify-peek.mjs`**: The hidden sidebar's peek: the left-edge hot zone
  -- out at once in a window, LOAF-404, after a delay in F11 -- and the
  grace, drawn above the page in a window dump while the page stays put,
  held by menus and panels, and docked again by ▯; out, a card inset like
  the page, its corners rounded and a shadow beside it -- LOAF-205: still
  there 16px out, as deep as the Settings window's, and fading round its
  bottom-left corner into the margin once out, not cut at its edge; sliding
  away across the margin, never past the window's edge (LOAF-214: it came
  out of the margin line before, its shadow cut there) -- the launch slows
  the slide with `--loafer-peek-slide-ms=1000` so the dumps catch it
  mid-way; in F11 the hot zone at the screen's edge and a flush card, none
  in a page's own fullscreen, docked again after; out, the strip beside the
  card keeps it out, LOAF-138; a gradient edited while peeking shows on the
  card at once, LOAF-136; LOAF-298: nothing that takes no input holds it out
  -- the status bubble with the address of a link under the pointer held it
  for as long as the pointer rested on one; links in a local page, the
  page's own mouse events.
- **`verify-peek-pointer.mjs`**: The peek with a real pointer, LOAF-298, on
  a nested KWin as verify-pip-resize's: out from the window's edge, away
  again off a row; and x pressed on the tab on screen's row, the next tab
  up, the pointer onto the page: away -- it stayed out, the region told by
  views the pointer had entered as it laid out under it, never that it left
  for the page's native window; LOAF-346: out of the window leftwards off
  the card, floating, a quick overshoot and back keeps it, away it goes
  after the 700 ms edge hold, and quick-tiled to the right half by a KWin
  script (qdbus6) the same -- it stayed out over the app beside it;
  LOAF-404: hidden, a quick move from the page straight out past the left
  edge, skipping the hot zone, brings it out and it goes after the hold,
  floating and tiled -- the window's own leave, a kMouseExited not
  synthesized, aimed at whatever window is under its last position (seldom
  the root), read with the pointer's last step; LOAF-422: floating, out past
  the left edge and straight back, the first point back in on the margin and
  the next on the card, or on the card and the next on the page, it goes --
  Wayland's own enter wasn't remembered by aura as the window under the
  pointer, so the next move sent that window no exit and the margin's keeper
  or the card stayed hovered (gen-shell's edit to
  window_event_dispatcher.cc, its enter and its leave); a flick out whose
  last point is on the hot zone where the card lands goes too; and in a
  second browser with animations on, 21 flicks out at many speeds each go --
  aura's synthesized move after the card's layout, inside the window though
  the pointer had left, entered the hot zone. The peek clears its hover on
  the window's own leave and checks each real move's target, as on a
  two-screen desktop the card sliding in under the pointer was entered and
  never left; LOAF-607: a space dragged on past the next one, to the window's
  edge or well onto the page, keeps the card out until let go. Skipped, saying so, without kwin_wayland.
- **`verify-window-buttons.mjs`**: LOAF-591, the window buttons with a real
  pointer, on a nested KWin as verify-peek-pointer's: over all three a pixel
  at a time they stay lit, in Loafer's look and in Oxford, in the sidebar
  and in the Settings window, and the strip beside them still moves the
  window and maximises it when pressed twice; and the Settings window's top
  edge over the settings moves that one (LOAF-609).
- **`verify-peek-edge.mjs`**: LOAF-313: at 1.25 and 1.45, on a light page,
  the peek's card meets its shadow with no pale column between -- the page
  showed through one, the card and the shadow's hollow rounding to different
  pixels; the shadow now lies under the card, its hollow 1 DIP inside the
  card's right edge. Window dumps, its own browser, twice.
- **`verify-peek-theme.mjs`**: LOAF-597: the card out over a white page has
  its theme's edge, in the window as painted: Oxford's thin line all round
  with the soft shadow, Clog's 3 px and its hard shadow, neither in
  Loafer's look or Slipper but the soft shadow; changed as the space is while
  it's out, nothing of it left once it's away, and flush with the screen in
  F11 at its right alone, where the top row starts in the window buttons'
  place. Its own browser, window dumps. A third argument is a folder for
  pictures.
- **`verify-empty-peek.mjs`**: With the sidebar hidden, the empty window
  holds the peek out: at launch, after the last tab closes, in a space with
  no tabs, and in F11; a page from the command bar or a tab lets it go;
  LOAF-172: a private window opened then, peeking before its sidebar page
  connected, still has its card painted black, not see-through -- from its
  very first frame in the window dumps, as the browser paints the card
  natively under the page until the page's own card covers it; LOAF-211: its
  page #404040 from that first frame too, never Material's mauve, and a
  normal Ctrl+N window, opened with no tab in any space, has its card out
  from its first frame. Frames are caught by watching the dump every 5 ms
  and decoding only a changed file, the new window's dump found by its
  number: decoding every look missed the first frame as often as not.

### Spaces and profiles

- **`verify-space-switch.mjs`**: A switch shows the space's last tab or the
  empty window; Ctrl+Tab, Ctrl+PgUp/PgDn and Ctrl+1..9 stay within the
  space, in the sidebar's order.
- **`verify-space-swipe.mjs`**: A sideways drag or touchpad swipe slides the
  neighbouring space in, in its own colours; threshold, flick, spring-back,
  the ends, one space per swipe; not from a row or with a menu open.
  LOAF-607: a drag goes on past the next space, a space for each sidebar's
  width, lands on the nearest and never switches to the ones gone past; held
  at the window's left edge it goes on by itself, to the last.
  LOAF-500: a second swipe 50 ms after the first, inside the lock that
  swallows the momentum, moves one more space, each way -- the browser tells
  the sidebar when a new gesture begins after one that moved; DevTools'
  synthesizeScrollGesture, whose gestures begin and end as a touchpad's do.
- **`verify-space-swipe-motion.mjs`**: LOAF-500: how a two-finger swipe
  moves, every frame, animations on: one space per swipe, the way it was
  made, to and fro, past the last space and back, and three in a row each
  while the last still lands; never against the swipe -- it jolted back up
  to 6 px as it settled -- nor past its place; the footer's drop gliding
  each time. DevTools' synthesizeScrollGesture. Not the glide Windows sends
  after the fingers lift: on Linux Chromium drops it once the sidebar takes
  the swipe, so that needs a touchpad, or Windows 11's imitated one
  (CreateSyntheticPointerDevice2). Its own browser.
- **`verify-footer-follow.mjs`**: LOAF-576: with seven spaces, more than the
  footer fits, the row keeps the lit space's icon in its middle, as far as
  its ends allow -- by swipes through all seven and back, Ctrl+Alt+Right /
  Left, and a click; once settled the icon wholly in view, every frame the
  drop inside the row (from the fifth space on it ran on over the +), the
  icons gliding with each switch; a narrower row and wide again keep it in
  the middle; with the spaces' names there, a name fades only where more
  follows, after a glide too (LOAF-597: the last one stayed faded); with
  --loafer-no-animations there at once, no glide. Its own browser, three
  times.
- **`verify-space-head.mjs`**: LOAF-597, the line with the space's name, in
  every theme: a name that doesn't fit is drawn smaller, whole, down to 60%,
  and only then cut short, "Downloads" too; tails and accents are drawn
  whole; the profile's first letter in the
  shape and colour the theme has for it, seen on what is under it (LOAF-608),
  none on the default; a space sliding in has the whole
  line exactly where it stays; and Settings > Profiles' switch takes the
  circle away at once, still after a restart. Its own browser, twice. A third
  argument is a folder for pictures.
- **`verify-space-profiles.mjs`**: LOAF-301: Home on the default profile,
  Work and Lab on one of their own; a cookie set in one isn't sent in the
  other. Tabs opened in Work stay in Work's storage, by every way there is:
  a new tab, a middle-click, a target=_blank noopener link, window.open
  noopener, Ctrl+Shift+T, a page typed into Lab's empty window -- its blank
  tab swapped for one in Work's storage -- and after a restart. A tab moved
  from Home to Work by its menu, which says "reopens as Work", reopens in
  Work's storage with an undo bar, and Undo brings back the very page. A
  page navigating itself four times a second, moved to Work, comes back
  with Undo after navigating in the hold, and another left moved past the
  hold and its tab's first ten seconds: the browser still running after
  both (LOAF-578: the original, held as a tab outside every window, crashed
  it on its next navigation's end, or at the tab's ten-second metric). A
  page with a beforeunload handler moves without asking, a playing one asks
  first in the sidebar ("Move it to Work?") -- Cancel leaves it playing,
  Move reopens it. Home given Work in its editor, "As I open them": the
  header names Work, its tabs' icons fade and they reopen in Work's storage
  as opened. A Home tab dragged into Work's Today or its pins reopens there,
  the fresh tab placed and pinned (LOAF-515: the drop went on with the
  original, out of the window, and crashed; let go inside the window, the
  sidebar pinned it by the original's id after the move, and the pin was
  lost: that id finds the reopened tab while the original is held) -- on
  Windows a real drag held on Work's switcher button, headless a handler's,
  the in-window drop as its moveTabToSpace then pinTab. Settings > Profiles,
  a card per profile with its spaces and the chosen one's details beside
  them: a profile made from "+ New profile" in the colour picked as it's
  named, recoloured and deleted after a question; the default renamed and
  recoloured, kept after a reload, and the space editor's chips following.
  Settings' Clear browsing data reaches Work: an open Work page watching its
  cookie every few ms sees it gone within 100 ms of Settings being told done
  (LOAF-406: nothing orders the two, measured 12 ms before to 3 ms after),
  and a page opened after has none. Favourites for each profile (LOAF-380),
  on Home and Work: Shared, one list in both; Settings > Profiles' "Each its
  own" asks first (Cancel keeps them shared), and "today's favourites" gives
  both the list, the cards counting each; one added from a Work tab's menu
  isn't in Home, one removed in Home stays in Work, and a restart keeps both
  -- the default's still saved as `favorites`, for older builds; Delete on
  Work mentions "its 4 favourites". Shared again: one list, Home's first,
  then Work's, no doubles. On again with "Start the others empty": Work has
  none. Its own browser, four times.
- **`verify-white-space.mjs`**: LOAF-356: on a space whose every channel is
  240 or more -- #ffffff and #fafafa -- `--field` and `--hover` are the dark
  tint, `--pill` a solid white card with Zen's shadow, the search field
  painted with it; off-white #f3f2ee and lemon #ffff99 keep the white glow,
  by channel and not brightness; the Settings window and loafer://history
  the same on white. Its own browser.
- **`verify-popup-text.mjs`**: A popup's text is its sidebar's, LOAF-166: a
  mid-blue space on "auto" gives white, the same blue set to "dark" dark, a
  light yellow set to "light" white, and on "auto" dark -- the title's
  colour from window dumps.

### Keys and shortcuts

- **`verify-keys.mjs`**: The default keys, Arc for Windows', LOAF-186:
  Ctrl+S shows and hides the sidebar and Ctrl+B no longer does -- on a page
  with a Ctrl+S of its own, the first press is the page's and a second
  within 500 ms the sidebar's, as in Arc; Ctrl+Alt+Right / Left the next and
  previous space, Alt+1..9 one by its place, nothing past the last;
  Ctrl+Alt+Down / Up the space's tabs; Ctrl+D pins the tab on screen and
  unpins it, its tab kept; Ctrl+Shift+K clears the space, the tab on screen
  and the pins kept; a split's Ctrl+Shift+1 / 2 focus its halves,
  Alt+Shift+W separates it -- keys sent to a page, as the keyboard sends
  them.
- **`verify-sidebar-keys.mjs`**: Shortcuts work with focus in the sidebar;
  Ctrl+Shift+C copies the link, loafer:// for internal pages, and inspect is
  on Ctrl+Alt+C; "Link copied" inside the page at its bottom left, in the
  space's colours, windowed and in F11.
- **`verify-shortcuts.mjs`**: LOAF-405: Settings › Shortcuts in groups -- a
  heading and card per group in order, each command under its own, Full page
  screenshot and the toolbar's toggle listed with no key; a chip per group,
  one pressed bringing its heading up under the chips, which stay on top,
  and lit; Space 1 to 9 folded into one row, opened, a rebound key named in
  the folded summary; search hiding the chips and opening the fold to its
  match. Its own browser.
- **`verify-settings-keys.mjs`**: LOAF-408: the Settings window's keys with
  a real keyboard, on a nested KWin as verify-peek-pointer's, keys through
  lib/fake-pointer.c's "kdown"/"kup": Ctrl+, pressed on a page opens it with
  its page focused, and Ctrl+, closes it, three times; after Alt+Tab away
  and back; after a press on its drag strip, the card's place from a KWin
  script's print; Ctrl+W too. The window took the keyboard with nothing in
  it focused and keys reached nothing until a click in the page --
  verify-settings' DevTools keys go straight to the page and never saw it.
  Skipped, saying so, without kwin_wayland.

### Windows: startup, restore, tear-outs, shared tabs

- **`verify-startup.mjs`**: A plain launch opens an empty window.
- **`verify-restore.mjs`**: Tabs, spaces, pinned folders and pins, and tab
  and pin names and an edited pin URL, survive a restart.
- **`verify-crash-restart.mjs`**: The browser killed for real: a crash
  reopens the tabs, a crash soon after that asks with "Restore pages?"
  instead, and that popup no longer takes the browser down.
- **`verify-private-window.mjs`**: Ctrl+Shift+N, LOAF-140: one black masked
  "Private" space on the empty window, then New Tab and the tabs -- no
  favourites, pinned section or divider -- and no Pin / favourite / New
  folder in menus; a handler made from the private page asks to save
  favourites, spaces, folders and pins and is refused, while a tab rename
  works; no tab dragged between private and normal windows either way; a
  torn-out tab lands in a second private window; none back after a crash;
  the normal profile's Preferences and session hold nothing of it.
- **`verify-tearout.mjs`**: A dragged tab or pin floats over the page in a
  window dump; dropped outside the window, a tab moves to a new window --
  the same page, in that window's own space, "New window" in dark blue, with
  no switcher or "+", which the main window doesn't list -- the old window
  left on the empty window if it was the last; a pin stays, its tab or its
  URL an ordinary tab in the new window; dropped on another window's
  sidebar, it moves there, to the slot, and back again; on its pinned area,
  a pin there, into a folder too, and a pin's own drag into a window of its
  space moves it rather than copying it -- headless has no desktop drag, so
  the image outside the window and the drop between real windows are checked
  by hand.
- **`verify-breakout-restart.mjs`**: A restart brings back the main window
  alone: not the dragged-out window or its tab, but the tabs dragged from
  one into the main window, one that only ever lived out there included; a
  second normal window is merged into it, one window with every tab,
  LOAF-129.
- **`verify-shared-windows.mjs`**: Normal windows share one list of tabs
  (LOAF-129): the same tabs in one order in every window, marked where they
  live elsewhere; a click moves one over, its page as it was; a pin has one
  tab; a reorder or a close from the other window shows in both; the window
  a tab is pulled out of keeps a dimmed picture of it -- a child window
  found and clicked over UI DevTools, its pixels in a window dump -- which
  brings it back, and goes when another tab shows there or the tab closes;
  closing a window keeps its tabs, moved into another, a pin's tab still its
  -- live, as they were (LOAF-379): a page keeps what was set in it and its
  load, its pagehide never runs, and it isn't discarded; LOAF-386: a tab
  pulled from a window that showed it goes back there, on screen in its
  picture's place and live, when the window it went to switches away from
  it, and when that window closes -- with more windows open, to its
  picture's window, not the one used last; LOAF-391: the first window's
  sidebar hidden, its peek is drawn over the picture, the space's green
  beside the dimmed page in a window dump -- the picture is a view in the
  card now, its pages taking no pointer while it shows, not a window of its
  own that drew over the peek; Ctrl+Tab walks the shared list, bringing the
  other window's tab here; a new window, Ctrl+N included, opens on the space
  of the window used last, on the empty window.
- **`verify-window-look.mjs`**: A breakout window's look, LOAF-127: its name
  opens its space's editor as "Edit window", no Delete or All spaces; the
  colour and text saved there are every later breakout window's, and after a
  restart, from `loafer.window_space_look`; one already open and the main
  window's spaces keep theirs; #1e2b4a until one is chosen; a private
  window's name opens nothing. Tear-outs by DevTools' mouse past the
  window's edge, as verify-tearout's.
- **`verify-popup-close.mjs`**: LOAF-256: a page's window.open popup that
  calls window.close() goes, leaving no empty window with the placeholder;
  the last-tab rule keeps normal windows only. Its own browser.
- **`verify-popup-look.mjs`**: LOAF-268: a popup in Loafer's look, read from
  its own window dump -- each popup sized differently to tell the dumps
  apart, since headless opens them at their minimum size: the bar over a
  rounded card in the margin, in the colours of the space it came from --
  solid, light, gradient, edited while open, private black -- and, pressed
  over UI DevTools with ui-debug-tools-enable-synthetic-events, site
  controls in its colours, Open as a tab into the opener's window and space,
  the margin slider followed, and the close dot. Its own browser.
- **`verify-identity.mjs`**: The names the desktop sees, LOAF-179: every
  process of a launch, the re-parented crash handler found by
  `--crashpad-handler-pid`, is named `loafer` -- `loafer_crashpad`, the
  kernel keeps 15 characters -- none `chrome`; the crash database under
  `~/.config/loafer`, not a Chromium's `~/.config/chromium`, LOAF-180; the
  systemd scope `app-shoes.alec.Loafer-<pid>.scope`, skipped where none is
  made; a second launch hands over to the running browser; with
  `LOAFER_OLD_BIN`, a build from before 0.2, named `chrome`, holding the
  profile, the same. The lock's name check only runs when its socket doesn't
  answer, a race this can't stage, so the old build's handover passes with
  or without the fix.

### The window's frame, colour and layout

- **`verify-window-corners.mjs`**: The window's four corners from window
  dumps: rounded when restored, for a solid and a gradient space; square
  when maximised or fullscreen.
- **`verify-corner-resize.mjs`**: LOAF-353: on a nested KWin as
  verify-peek-pointer's, a press 4 px in from the window box's bottom-right
  and bottom-left corners -- on the drawn, rounded curve -- dragged out
  resizes both ways; upstream's diagonal zones lay out in the shadow beyond
  the curve, and there it was the sidebar or the page. 20 px in, inside the
  page, it doesn't. Skipped, saying so, without kwin_wayland.
- **`verify-window-colour.mjs`**: The space's colour and gradients as the
  window really paints them, from headless window dumps via
  `--ozone-dump-file`; decode with `scripts/lib/png.mjs`; LOAF-216: on a
  gradient space, a menu opened on a row near the top and one near the
  bottom each match the sidebar beside them, and differ.
- **`verify-margin-slider.mjs`**: LOAF-250: Settings > Look and feel's
  "Space around the page" at 14 px on a fresh profile, the card 14 from
  every edge but the left, where the sidebar reaches it (LOAF-597; UI
  DevTools bounds); dragged to 24 the card moves at once, a
  split's gap and divider 24 too -- the divider keeps its width as a set
  preferred size, refreshed by BrowserView::LoaferContentMarginChanged --
  then 6 the same; a restart keeps it. ContentMargin() reads
  loafer.shell.content_margin (Local State, clamped 4-24), and
  verify-sidebar.sh measures framing against kDefaultContentMargin. Its own
  browser, twice.
- **`verify-infobar.mjs`**: An infobar is the rounded top of the page's
  card; launched without --test-type so --no-sandbox's infobar shows.

### Split view, picture-in-picture and screenshots

- **`verify-split.mjs`**: Split view, LOAF-112: Alt+Shift+N opens the
  command bar, "Open in split view…", and nothing splits until a URL is
  chosen -- then beside the page, on the right; an open tab chosen joins
  instead; over the empty window it is New Tab; a sidebar tab dropped on the
  page's right, left or bottom edge shows Chromium's drop target and splits
  there, a closed pin too, opened as its tab; none from the middle; each
  half its own card, the margin outside, a 14 px gap that is the divider, 10
  px corners, square in fullscreen, no outline or mini toolbar, the gap the
  space's colour in a window dump; the drop target the sidebar's dashed drop
  slot. LOAF-113 to 115: a split is one row in the sidebar, its halves side
  by side, both lit while it shows, in the pin's place when a pin's tab is
  in it, and so in the picture of a space sliding in; dragged, it moves
  whole, and a tab dropped on it lands beside it; its menu swaps, stacks and
  separates; the divider's ratio holds; a tab dropped on a half replaces it;
  kept whole through another window and back -- which keeps a picture of
  both halves -- a tear-out, Clear, a restart and a crash, while Move to
  space on a half and closing the pin's half let that half go; LOAF-187: the
  divider held 150 px past a half's minimum dims that half with its scrim --
  set after each resize step, as ScrimViewController sets every scrim again
  on a split change -- dragged back it doesn't, and let go there the split
  ends, both tabs kept, the other half on screen. The divider's events are
  placed relative to it where it is now, and it moves with the drag: steps
  add up.
- **`verify-pip.mjs`**: Picture-in-picture, LOAF-116: a playing, audible
  video pops out when another tab or space shows, no prompt, and back when
  its tab does; none with its switch off in the Settings window (Look and
  feel), none when muted; LOAF-388: borrowed into a second window and
  switched away from there, it goes home playing and never pops out, sampled
  every 100 ms -- the plain case still does, and so does a borrowed one with
  no picture left to go home to; LOAF-389: the video out -- popped out by
  the page itself -- has "Bring it back" in the page, centred on the video's
  box (Loafer's element, its closed shadow root found with DOM.getDocument's
  pierce), anchored to it: through a real wheel scroll with the page's main
  thread busy, window dumps watched every 4 ms, on the box in every frame
  (moved by script it trailed 8-17 px), and on it in an absolutely
  positioned player too; clicked with the real pointer it brings the video
  in and goes; LOAF-390: the pointer on a video, the toggle in its top right
  corner (Loafer's element again, anchored), none off it or on one under 200
  px wide, its tooltip naming the key; LOAF-425, on a stand-in player: down
  the right edge to the first spot clear of the player's own buttons, not
  shown with the edge all buttons, in the corner over a click-to-pause layer
  with a pointing hand; pinned once chosen -- sampled through a scroll under
  a sticky header it never moves, hides once the header covers it and is
  never drawn over it -- and moved once by a button of the player's turning
  up on its spot later; pressed with the real pointer it pops the video out,
  the page hearing nothing, and out on purpose it stays out when its tab
  shows again; Alt+P back, out and back; rebound in the Settings window's
  Shortcuts, the new key works and the tooltip names it without a reload;
  the command bar's "pip" offers it with its key and Enter runs it; the
  second switch, "when minimised", off as it starts -- whether it pops out a
  covered window is checked by hand, headless has no window manager; an
  https page of its own, and silent: --disable-audio-output, a fake device,
  as --mute-audio makes a tab not audible at all; the small window itself:
  corners rounded at 10 px from a window dump, where see-through dumps
  #1f2020 rather than black, a 56 px play/pause, 40 px buttons and 32 px top
  pills over UI DevTools, the play/pause pill's pixels a blend of the video
  and the #1c1c1e glass -- its controls held shown with
  `--loafer-pip-controls-shown`, as UI DevTools' mouse events reach a view
  and not the window, which shows them.
- **`verify-pip-resize.mjs`**: Resizing the small window keeps the video's
  16:9, LOAF-116: from a corner, the right edge out and in, the bottom edge
  -- the other side follows, during the drag and after. On a real KWin: a
  nested `kwin_wayland --virtual` it starts on its own D-Bus session and a
  throwaway config, a window rule placing the small window, and a pointer
  through KWin's fake-input protocol, `lib/fake-pointer.c`, built each run;
  the browser on it with --ozone-platform=wayland. The controls, LOAF-182:
  shown by the pointer moving over the window, still after 0.6 s, gone by
  1.5 s, and gone at once when the pointer leaves -- Wayland's leave has no
  position, and upstream's inside-the-window test kept them; the container's
  layer opacity over UI DevTools. Skipped, saying so, without kwin_wayland.
- **`verify-screenshot.mjs`**: Screenshots of a page, LOAF-395: Ctrl+Shift+S
  saves a PNG in Downloads the viewport's size, the page alone -- no
  sidebar, margin or corner -- copies it (read back with
  navigator.clipboard.read()), lists it in the downloads sheet, and the
  toast says "Screenshot saved and copied", its labels over UI DevTools; the
  command bar's "screenshot" offers both with the key, its picture without
  the bar; "Full page screenshot" the page's whole height, its last band at
  the bottom; over loafer://history neither is offered and the key saves
  nothing; a private window -- a DevTools browser context -- only copies,
  "Screenshot copied". Its own browser, a page of colour bands.

### Navigating and loading pages

- **`verify-back-to-opener.mjs`**: Back on a tab opened from a link,
  LOAF-184: a real click on a `target=_blank` link opens B; back walks B's
  pages, and on its first page closes B and shows A -- from the sidebar's
  arrow, Alt+Left and the mouse's back button (DevTools' `button: 'back'`
  reaches WebContentsImpl::HandleMouseEvent through the input ack), and
  after switching away and back; moved to another space or pinned, back
  leaves it open; a tab DevTools opened never closes on back. The arrows,
  LOAF-185: dimmed and disabled exactly when they'd do nothing, back's
  tooltip "Close and go back to <A>" on B's first page. The touchpad swipe
  too, driven for real with --enable-gpu-benchmarking (LOAF-345): back on
  B2, then on B1 closes B and shows A.
- **`verify-swipe-nav.mjs`**: LOAF-345: Loafer's swipe slide -- the 40 %
  threshold, a flick, spring-back, back and forward, window dumps mid-slide
  with the page's picture beneath, the card for a pushState entry,
  back-to-opener with the opener beneath, a private window's pictures in
  memory only, --loafer-no-animations, reduced motion's cross-fade, and
  GestureNavSimple with the shell off. Its own browser, four times.
- **`verify-reload-stop.mjs`**: LOAF-225: the top row's ↻ is an × "Stop
  loading" while the page on screen loads; pressed as a person presses (120
  ms) it stops the load -- the server sees the request dropped and never
  asked for again, which a reload would -- and is ↻ again; ↻ after a normal
  load; it follows the tab on screen, × on one still loading, ↻ on a loaded
  one and once that one finishes; at 160 px, where ↻ is in the ⋯ menu, the
  item is "Stop" while loading and "Reload" after. Its own browsers, a
  server that holds /slow/* open.
- **`verify-loading-line.mjs`**: LOAF-278: while the page on screen loads, a
  pill 40% of the top margin's height in its middle, centred on the card,
  popping in from its middle to 15% of the card's width and looping there,
  in the empty window's shade of the space (kColorWebContentsBackground),
  its lighter glint moving; shrinking into its middle and gone once loaded;
  never in any frame for a page that loads at once (the line waits 150 ms);
  in F11, just inside the page's top edge -- all from window dumps, the
  headless screen given a real size for F11. Its own browser, a server that
  holds /slow/* open.
- **`verify-dns-retry.mjs`**: LOAF-9: a DoH server of its own, https on
  127.0.0.1 with a throwaway certificate, answers NXDOMAIN -- but for
  Chromium's DoH probe name, www.gstatic.com, which must resolve or the
  network service DCHECKs -- and counts queries per name; Local State puts
  secure DNS on it. nas.home.arpa's error page offers "Retry without private
  DNS" and the line why, a refused connection's doesn't; the button clicked
  (element.click(): headless, DevTools mouse presses don't reach error
  pages, Reload's neither) reloads without asking DoH, to an ordinary
  failure with no button, and a second visit skips DoH too; another name and
  another browser context still ask it; after a restart the list is empty.
  LOAF-360: a name whose A answers and whose AAAA gets SERVFAIL resolves,
  and so does the other way round -- Quad9 SERVFAILs *.plex.direct's AAAA,
  and one failed address query used to fail the lookup -- while both
  failing, or A empty, still don't (gen-privacy's
  gen-dns-address-failure.py). LOAF-412, names that skip secure DNS: the
  site controls offer the name DoH couldn't find, and "Use normal DNS for
  it" lists it and reloads without asking DoH; Settings > Privacy lists it,
  takes *.skip.home.arpa and refuses a non-name; a page's and a fetch()'s
  name under it never reach DoH, skip.home.arpa itself and other names do, a
  private context the same; Remove; kept across a restart
  (gen-dns-exceptions.py). Its own browser, three times.
- **`verify-scrollbars.mjs`**: Web pages get the overlay scrollbar, taking
  no room; a page's own ::-webkit-scrollbar and scrollbar-color stay -- the
  thumb's space colour is eyeballed, headless shows no overlay thumb on
  hover.
- **`verify-autoscroll.mjs`**: Middle-click autoscroll in four directions,
  held and clicked; not on links or in text; the Settings window's switch
  stops it in an open tab.

### The command bar, history and downloads

- **`verify-commandbar.mjs`**: Ctrl+L and the URL chip open the command bar
  on the page's address, selected; New Tab and the empty window open it
  empty; it is drawn in the space's menu colours and follows a switch; one
  card, its field 30% down the page and staying put as results grow, with no
  dark frame at its edges in a window dump; LOAF-16: a site's name or
  keyword offers the site, one row -- youtube.com and "Tab to search";
  LOAF-200: arrowing onto a match keeps it on top, "youtube" and Enter open
  YouTube itself, its own match isn't listed twice -- Tab makes it a pill,
  Backspace and Escape take it away, Enter in the pill searches the site --
  answered by a stand-in over DevTools' Fetch, so the suite reaches no one;
  @tabs, @history and @spaces list and open their items, and @tabs to a tab
  in another space goes to that space too (LOAF-208), as does that page's
  address typed whole, "switch to tab" and Enter (LOAF-514); @settings
  (LOAF-315), answered by a hidden copy of the Settings page (?index): its
  groups with nothing typed, "cook" finding "Block third-party cookies" in
  Privacy, chosen, "All settings" last; Space flips "Preload pages" in place
  (the window then has it so), not Do Not Track, which asks first; Enter
  opens the window on Privacy with the row ringed; "All settings" opens it
  searching; Settings > Search's suggestions switch, off to start; on a
  gradient space the bar paints the window's gradient, its two ends,
  LOAF-216. LOAF-573: a ready-made site's row has the icon Loafer ships,
  YouTube's red in a window dump on a profile that never visited it; a
  stand-in site visited with no icon has none in its row, and once it has
  one the next opening shows it, no restart. LOAF-574: "yt" and "you"
  offer YouTube and no empty "<Type search term>" row.
- **`verify-site-dupes.mjs`**: LOAF-222: a site is offered once -- the
  ready-made GitHub `gh` and YouTube `yt` beside the engines Chromium adds
  after a visit (`github.com`, `youtube.com`, `safe_for_autoreplace`),
  written into the profile's Web Data with sqlite3 between two launches;
  "git" and "you" offer each once, the ready-made entry winning, and YouTube
  Music, another site, keeps its own row. Its own browser, twice; skipped
  without sqlite3.
- **`verify-inline-completion.mjs`**: LOAF-249: an address typed and opened
  twice, so the history offers it inline; its first letters show the grey
  rest; ArrowDown fills a suggestion in with no grey text left after it --
  it used to read "…/desktop/#!/sh.test:…/desktop/#!/" -- ArrowUp leaves
  none stale, and typing again brings it back; LOAF-402: → with the caret at
  the end takes the grey rest, the caret after it, End too, and → with the
  caret mid-text takes nothing. Its own browser.
- **`verify-history.mjs`**: History of Loafer's own, LOAF-283: Ctrl+H on a
  page opens the command bar on @history (LOAF-312: the sidebar's history
  sheet and its clock went) -- no history page opens -- the pages newest
  first, an older one (moved three days back with sqlite3 between two
  launches) after today's, "All history" last; Ctrl+H in the bar or Escape
  shuts it; typing searches, nothing found leaves "All history"; Enter opens
  a page in the tab on screen, Ctrl+Enter in a new tab; a page visited since
  comes first; "All history" opens loafer://history searching what was
  typed. The footer is Downloads, the spaces, +, the spaces centred between
  them; the downloads sheet covers the favourites (decided 2026-10-17); with
  the sidebar hidden Ctrl+H still opens the bar. The page,
  chrome://loafer-history shown as loafer://history (DevTools lists it by
  that address): the space's colours, a run of one site folded and opened, ×
  and two rows picked by their icons removed, gone after a reload; by site
  most visited first, Today / This week / All, a site removed after asking;
  ⋯ > History opens it, chrome://history is still Chromium's; a private
  window's @history lists none. Its own browser, twice, a.test to e.test on
  a local server.
- **`verify-downloads.mjs`**: The downloads sheet, LOAF-83: like one more
  space left of the first, over the space's own area, in the colours of the
  space it came from, no blend while sliding; opened by the footer's button
  from any space, a drag, flick or two-finger swipe past the first space --
  from the second, that brings the first -- and shut by one back, its ›,
  Escape, or another space coming on screen. A download starting only
  changes the button: a ring filling, dimmed when paused, spinning with no
  size; a dot once one finishes with the sheet shut. The list newest first
  under Today and a date -- a download moved three days back in the History
  database with sqlite3 across a restart, skipped without it -- pause,
  resume, cancel, retry, remove with the file kept, Clear leaving a running
  one; a private window's sheet lists none of the normal window's. The sheet
  is Loafer's downloads page: no link to Chromium's, Ctrl+J opens and shuts
  it -- a hidden sidebar peeking out, held while it's open -- and
  chrome://downloads still opens by its address. While it's open its button
  is the footer's one lit, the space's icon at rest (LOAF-311). Chromium's
  download bubble never shows, looked for over UI DevTools as a download
  starts and ends, nor Settings' switch for it; both reproduced as failing
  with the fix taken out. Its own browser, a local server sending files
  slowly.
- **`verify-download-drag.mjs`**: LOAF-314: a finished download dragged out
  of the downloads sheet with a real pointer, on a nested KWin as
  verify-peek-pointer's, onto `lib/drop-target.c`, a window of our own
  taking text/uri-list as a file manager's folder does: the drop is the
  file's path offered to copy or move; moved, the row says "Moved", dimmed,
  only Remove; copied, it stays a file; reported as a copy and moved 1.5 s
  later, as Dolphin's menu does, "Moved" too -- the browser watches the file
  a minute after a drop, as what a drop reports can't say; a running one
  doesn't drag; after a restart still "Moved" (loafer.downloads.moved), a
  file put back while the browser was closed is a file again as the sheet
  opens (put back after the sheet saw it gone, Chromium keeps it removed
  until a restart: LOAF-321), one removed leaves the saved list. Dolphin and
  GNOME Files themselves checked by hand. Skipped, saying so, without
  kwin_wayland.

### The quick start and What's new

- **`verify-quick-start.mjs`**: LOAF-181: a new profile, with
  `--loafer-quick-start`, shows the guide over its first window, in the
  space's colours (window dump); its first step has the six themes and puts
  the one clicked on the whole window at once (LOAF-597), the second makes
  the first space with the user -- name, colour and icon, or in a theme its
  looks, reach the sidebar and the window at once and are saved -- the card
  the same size on both; the ring in the sidebar follows the steps, the
  thirteen titles match its `STEPS`, the chips read the keys as bound; LOAF-527's
  "Moving in" makes the stand-in default browser the default and, with no
  other browser in its import root, offers a bookmarks and a passwords file,
  "Import your Loafer" at its bottom; Back, the dots, "Open Privacy
  settings", "Start browsing" turning the card into the command bar;
  seen for good after, ⋯ > Help > Quick start brings it back, Esc ends it; a
  fresh profile under DevTools without the switch, and a profile from before
  the guide, never show it by themselves. The guide is a second mode of the
  command bar's page (LoaferCommandBarHost::ShowQuickStart). The card's
  outline follows a colour picked in it -- Chromium cached a bubble's
  outline by its shadow alone (gen-bubbles.py) -- and a new private window
  opens with the command bar, black, its outline black's; the bar's page
  counts as visible before it has its colours, so the check waits for them
  on the page itself. Its own browser, four launches.
- **`verify-quick-start-import.mjs`**: LOAF-527, the quick start's "Moving
  in": the default browser through a stand-in, `--loafer-default-browser`
  (no / ask / yes / policy / none), so a check never changes the machine's
  own -- "ask" as Windows does: Make default says to pick Loafer in Windows'
  settings with "Open again", and the step, looking every two seconds, finds
  it done; "policy" says an administrator decides, no button. The other
  browsers from a fake computer under `--loafer-import-root` (`<dir>/<key>`
  a browser's user-data folder -- `chrome`, `edge`, `brave`, `vivaldi`,
  `chromium` -- `<dir>/<key>/icon.png` its icon, `<dir>/default` the default
  browser's key; nothing else on the machine is looked at): a Chrome of two
  profiles, the default, with its icon, and a Brave with none -- a card per
  profile, Chrome's first and chosen, "Your default", each Chrome card
  naming its profile and Brave's, its only one, none, Brave's letter tile,
  "A file"; Bookmarks and History on; Passwords on shows Chrome's export
  steps, and its Choose file… (`--loafer-import-passwords-file` in the
  picker's place; `--loafer-import-file` for a bookmarks HTML file) brings
  the CSV over through Chromium's password importer, the cards staying;
  Bring over with engines and autofill: "Brought over from Chrome: 3
  bookmarks, 2 pages of history, 1 search engine, 2 autofill entries and 2
  passwords", the bar pinned in Home as "From Chrome", collapsed, its folder
  inside; Brave after, counted on its own. Then Loafer's profile, read with
  node:sqlite: the bookmarks in Bookmarks, the pages in History (not
  chrome://), the user's engine but not one Chrome made from a visit, the
  autofill entries, the two logins; Chromium's bookmarks bar not switched
  on. Its own browser, twice.
- **`verify-whats-new.mjs`**: LOAF-279: a profile whose Local State says an
  older Loafer and an older patch of Chromium gets the "Loafer updated" card
  above the players; clicked, the pages -- one per new feature, then "And
  also" with Chromium's line -- Next to Got it, which closes them; Local
  State then holds this build's versions and a restart shows no card; left
  alone the card goes after --loafer-whats-new-seconds; a new profile gets
  no card but its version recorded; DevTools without --loafer-whats-new
  gets none and records nothing. LOAF-558, updates skipped: the pages it
  expects are worked out from kNotes in the source. Seeded at 0.4.50 the
  card says "New since 0.4.50", the pages open on an overview of the
  features by Release whose rows open their pages, each feature's page
  says "New in" its own Release, and "And also" tags each line with its
  version; ⋯ > Help > What's new and Settings > About show the same, still
  after a restart, and end on "Earlier Releases": every Release, newest
  first, the update's marked, a feature opening its Release's pages there
  and Back returning to the list where it was scrolled. A profile seeded
  two Releases back gets those two Releases' notes, and Local State keeps
  where it came from. LOAF-280: Chromium's
  "Chrome was updated" toast never runs -- its Local State version stays as
  seeded. Its own browsers.

### Settings and your data

- **`verify-settings.mjs`**: Loafer's own Settings, LOAF-190 to 192: Ctrl+,
  opens one window, and again brings it back, from a private window too; no
  frame -- the page is the window, in the opener's space's colours,
  following its switches, rounded and see-through at the corners in a window
  dump -- LOAF-204: the card in 36px of shadow room, its shadow there (where
  the dump keeps alpha), none maximised; groups, search, About; no Advanced
  settings, and loafer://settings -- by its address, or over a page, which
  stays -- opening this window at its place, never Chromium's page
  (LOAF-215); Clear browsing data and the licences open in the main window;
  its close button, Ctrl+W, and Settings' own key pressed in it (LOAF-408:
  as Shortcuts binds it -- rebound, the new key shuts it and Ctrl+, doesn't,
  a key being recorded is recorded, switched off nothing shuts it; in a
  browser window, private too, the key only brings it back). LOAF-407: every
  frame of the window opening, watched from its first as verify-empty-peek's
  are, is see-through or the space's colour -- the page painted its dark
  blue defaults before its colours came, so it is hidden until they do and
  the window shows only then (PageReady, a 1 s fallback). Look and feel's
  switches -- the sidebar hides and Ctrl+S's change shows back, auto-archive
  reaches the space sheet, no "Colour the window too" (LOAF-195), Ctrl+T
  without the command bar; Privacy's secure DNS, cookies, Web Store and
  Widevine; Shortcuts rebound and reset; the search engine, downloads and
  startup through settingsPrivate; LOAF-271's Site settings -- a category's
  default and its Allowed and Blocked lists really reaching a page (pop-ups,
  notifications), All sites and a site's page with its usage, permissions,
  Reset and Clear data, third-party cookie exceptions apart from Privacy's
  kept sites, zoom per site set with Ctrl and + and removed, the links
  switch, the PDF pref and Privacy's links into the group. Moving and
  resizing it are checked by hand. Verifiers reach the window with
  `scripts/lib/settings-window.mjs`.
- **`verify-managed-settings.mjs`**: LOAF-215: settings an administrator
  locked are drawn locked -- third-party cookies, secure DNS (locked only
  for parental controls before) and secure connections, each card dimmed and
  taking no pointer, its "Your administrator chose…" note shown, the
  policy's value, the pref enforced -- and an unset one free. Not On
  startup: RestoreOnStartup is one of Chromium's "sensitive" policies,
  dropped on an unmanaged machine. The policies through Chromium's local
  test policies, on for this build's "unknown" channel: Local State's
  `local_test_policies_for_next_startup`, no root or /etc file. Its own
  browser.
- **`verify-memory-saver.mjs`**: LOAF-233: Settings > Performance all off by
  default; Memory Saver's switch and 2/4/6 h choice set Chromium's prefs,
  the idle-spaces choice and the restart switch are kept. With
  --loafer-space-unload-seconds=5 standing in for minutes, a space left long
  enough has its plain tab unloaded -- dimmed in the sidebar -- while the
  tab playing sound, the one with typed input, the shown one and the space
  on screen's tabs stay; opened, it reloads (document.wasDiscarded). After a
  restart with "load only when opened" on, only the shown tab runs; off,
  Chromium loads some in the background again. LOAF-248: the keep-loaded
  list in Settings (added, one with no host refused -- Chromium's check is
  lenient --, an open tab's site suggested and added, removed), a tab's
  right-click "Keep this site loaded" only while something unloads and "Stop
  keeping this site loaded" once listed, a listed site's tab kept in an idle
  space. DevTools attached to a page keeps Chromium from unloading it, so
  the test lets go of pages before leaving them. Memory Saver's own switch
  is a Local State pref, not the profile's. LOAF-401, unloading on demand:
  "Unload tab" only on a loaded tab not on screen, playing nothing, nothing
  typed in; "Unload other tabs" while another would go; an open pin's menu
  too; a space's footer icon "Unload this space", keeping the tab on screen,
  the playing one and the typed one, and no menu once nothing would go; each
  unload dims the row and ends a renderer process, and the page reopened has
  document.wasDiscarded; the command bar's "unload" offers each only while
  it would unload something, with no key; Settings › Shortcuts lists both,
  and one bound there runs. Its own browser, three times.
- **`verify-profile-transfer.mjs`**: Settings > Your data, LOAF-157: profile
  A -- spaces, a folder, a renamed pin, a favourite, a camera permission, a
  setting, site searches, two pages of history -- exports plain (readable,
  no history, nothing of cookies or passwords) and locked with a password
  and history: scrypt N 2^20 and AES-256-GCM, opened here with Node's own
  from the header alone; profile B imports: one changed byte or a wrong
  password won't open it, the right one shows what's in it, merged B keeps
  its space and gains A's without doubling on a second import, replaced it
  has A's alone; a newer file and a non-export are refused; imported Web
  Store extensions wait under Extensions > From your other device -- the
  list holding still (LOAF-210: it rebuilt itself hundreds of times a
  second, and no click landed), Install and the x side by side, and each
  pressed as a person presses, 120 ms: Install opens the store page, the x
  takes it off. B's state read back by exporting B. LOAF-380: A's favourites
  are each profile's own, Work with a list of its own; the export carries
  both, B's shared favourites merge them into one list, a second import
  doubling none, and replaced B has A's switch and each list. Two browsers
  of its own, --loafer-transfer-file standing in for the file dialog.
- **`verify-sync.mjs`**: Sync between devices, LOAF-428 to 431: the meeting
  point built from server/sync and run on loopback with its password;
  Settings > Your data > Sync asks for one and offers the home network
  alone, a wrong password refused; pairing -- a code on A typed on B, the
  same six digits on both, "They don't match" stopping both, a code no one
  shows failing -- then the device that typed the code asks whose setup to
  keep (LOAF-433), "Use Laptop's" chosen to start, each choice's preview
  listing the spaces that come and go, and the other device waiting; then
  each lists the other. Spaces and pins both ways as they pair (combined),
  spaces made apart arriving live, B's row saying what arrived and listing
  it (LOAF-436), one deleted on A going on B and staying gone; a setting
  from A on B, the sidebar's width not, a profile from A on B, the ad
  blocker off on B staying on on A (only towards stronger); a block from A
  on B, an allowance not; a site A keeps from clearing on quit offered in
  B's Privacy and kept on Keep (LOAF-434); A's pin's icon on B, read from
  B's own chrome://favicon2, and never fetched by B (LOAF-435); A's tab in
  B's @tabs under "On Laptop", opened as a copy; LOAF-437's same tabs
  everywhere, off to start and switched on on both: a tab opened on A opens
  on B asleep (the test server never sees B load it), closed on A it closes
  on B, one from B reaches A, and the one on screen on B that A closes stays
  with its "Closed on Laptop" note until B leaves it, its "Keep it open"
  opening it on A again and "Close now" closing it; a tab going to another
  page followed, a private window's tab never sent, nothing with the switch
  off on B and A's tabs arriving as it's switched on again (a close noted as
  a peer's state came was once never sent); history off to start, then A's
  pages in B's @history and one removed on A gone there; an unpaired C on
  the same meeting point getting nothing; Remove ending it; paired again
  with B's "Use this device's", A becoming B's and Undo on A putting its
  space back. With Docker, coturn on loopback and --loafer-sync-relay-only
  on both; then the meeting point stopped and D and E paired on the home
  network alone (--loafer-sync-lan-port, on the loopback interface with
  --loafer-sync-lan-loopback, as firewalld drops multicast), E taking D's
  setup -- its own space gone, D's settings with it -- and syncing, switched
  off after. A loads an extension watching every request: with one, Connect
  once aborted Dev. Each browser's state is read from its own plain export.
  VERIFY_SYNC_ONLY=lan runs the home network alone, VERIFY_SYNC_DEBUG=1 logs
  more. Its own browsers, skipped without Go.
- **`verify-spellcheck.mjs`**: LOAF-270: spell-check dictionaries as Arch's
  Firefox gets them -- American English from the shipped file, Dutch
  converted from a stand-in system Hunspell folder (LOAFER_HUNSPELL_DIR,
  filled from third_party/hunspell_dictionaries), converted again when the
  system's file is newer; read through languageSettingsPrivate in Loafer's
  Settings window. Its own browser, twice.
- **`verify-ui-font.mjs`**: LOAF-326: the face each surface actually draws
  in, read with DevTools' CSS.getPlatformFontsForNode, not the family asked
  for -- Open Sans by default on the sidebar's tab titles, the command bar,
  Settings, Loafer's history page and Chromium's chrome://history; Inter
  picked in Settings > Look and feel > Text and every one of them following
  at once, Chromium's page by its colors.css fetched again; the system font
  drawing none of the bundled faces; Inter kept across a restart; a Japanese
  tab title's CJK in a system font, skipped without one. LOAF-330, in each
  of Open Sans, Inter and the system font: the page's right-click menu and
  an alert()'s dialog, native, read over UI DevTools from the typeface
  itself (a "Loafer" group, gen-native-font.py), each opened again after a
  change; the error page (a refused connection) and DevTools' interface
  following at once, its Elements tree still monospace; and a web page
  probing for Open Sans and Inter -- text measured in them, a local() face
  -- finds neither installed, the same probe finding the system's own
  sans-serif. Its own browser, twice.

### Extensions, site controls and permissions

- **`verify-site-controls.mjs`**: The search bar's site-controls panel:
  where it opens, its colour, and that a permission changed or data cleared
  there really changes for the page, and "All permissions and site settings"
  opens the Settings window on the site's own page, LOAF-271.
- **`verify-extensions.mjs`**: Extensions without the native toolbar: the
  site-controls panel lists, pins and runs them; the search bar shows three
  pinned, then "+N" and its menu, and right-click Unpin; popups -- from a
  click, the extension's own openPopup(), or its shortcut -- open below what
  was clicked or the search bar, inside the window; LOAF-414: with the
  sidebar hidden, openPopup() and the shortcut open it on the page's
  top-left corner, at a non-negative x -- it hung from the parked sidebar's
  search bar, off the window; pins survive a restart; LOAF-193: Manage and
  Manage extension open the Settings window's Extensions, on that
  extension's details -- its list and switches, a shortcut and options
  shown, pinned from there, developer mode's buttons -- its Options opening
  the options page without aborting the browser (LOAF-202); LOAF-203:
  embedded options show over the extension's details in the Settings window,
  the page loaded in them, and close with their button, and the extension's
  own openOptionsPage() brings the Settings window up on them -- never
  chrome://extensions -- and chrome://extensions still loads by its address.
- **`verify-extension-access.mjs`**: Extensions' site access, LOAF-94: in
  the site-controls panel, under each extension that wants the page's site,
  its access in Chrome's words and, clicked, the choices Chrome allows; "No
  access needed", and nothing on a Loafer page; loaded unpacked it starts
  held back, "Ask on each site" being the default; held back it "wants
  access", Allow gives it the site and "Reload to apply" shows, and the
  reload really runs its content script, as "Ask" really stops it; its own
  chrome.permissions.addHostAccessRequest shows Allow and Dismiss; its link
  opens its page in the Settings window; Settings > Extensions > Sites lists
  the site with it, a search, and Remove; LOAF-201: run while held back,
  Chromium's "reload this page" dialog opens below the search bar, inside
  the window. Its own browser, two extensions it writes.
- **`verify-permission-prompt.mjs`**: LOAF-131 and LOAF-14: a permission
  prompt below the search bar, or on the page's corner with the sidebar
  hidden, in the space's colour with readable text, Allow and Block
  answering the page; the page's right-click menu in each window's own space
  colour, always -- "Colour the window too" went, LOAF-195; LOAF-198: a
  camera and microphone request on the light space, the desktop theme dark,
  shows the preview in a shade of the space and its camera list readable,
  not the dark theme's black -- launched with `--loafer-headless-prompts`,
  as headless Chromium denies every request unasked, and a fake camera and
  `--force-dark-mode`.
- **`verify-cert-viewer.mjs`**: The certificate viewer opened from the
  site-controls panel, in the space's colours with readable text, pill tabs
  and its trees on cards of the empty window's shade, black reading on them,
  LOAF-141 -- an https page of its own, on a throwaway openssl certificate,
  the launch ignoring its errors.

### Privacy, the Web Store, Widevine and the ad blocker

- **`verify-webstore.mjs`**: The Chrome Web Store's three modes against a
  stand-in store and update service: off asks and sends nothing; on request
  checks only when the user asks; automatic checks at launch; never a ping
  or a cookie to the update service; and the block in the Settings window's
  Privacy (LOAF-191): switching there, Check for updates, "last checked" and
  its note; LOAF-93: a .crx link from the store asks first while the store
  is off -- Cancel installs nothing and leaves no file -- and goes straight
  to the install prompt once it's on; one from another site, self.test, gets
  the prompt with "Not from the Chrome Web Store" and no asking; ungoogled's
  flag on "Download as regular file" makes it a plain download; downloads
  land in the profile's own folder; LOAF-94: the install prompt asks where
  it may run, a store install too, "Ask on each site" chosen, and installs
  it held back; "On all sites" doesn't.
- **`verify-clear-on-quit.mjs`**: LOAF-69: off to start; switched on in the
  Settings window's Privacy, a site kept from its site-controls panel or
  typed into Settings' list, each showing the other's change; after a quit
  and relaunch the kept site has its cookie and local storage, the other
  neither, even as its restored tab first loads; both tabs back, history
  kept, sqlite3 read; a restart -- AttemptRestart, sent from the Settings
  window's restart, as an update's relaunch -- keeps everything; switched
  off nothing is cleared. Its own browser, a.test and b.test on a local
  server.
- **`verify-third-party-cookies.mjs`**: LOAF-199: blocked by default -- an
  https frame from embed.test in a top.test page keeps no cookie -- the
  site-controls panel shows "Third-party cookies" off with the blocked site
  counted; on, "Allowed on this site" and "Reload to apply", and after the
  reload the frame keeps its cookie under top.test only, not under
  other.test; off again, blocked; allowed everywhere in Settings, no switch.
  Its own browser, three https stand-ins on a throwaway certificate.
- **`verify-widevine.mjs`**: Widevine's three modes against a stand-in
  update service: off sends nothing and removes a CDM left from before; on
  request checks at once when chosen, then only when asked; automatic on
  Loafer's own schedule; no check ever names another component, and no
  Google host in any net log -- the real download is checked by hand,
  docs/widevine.md.
- **`verify-widevine-prompt.mjs`**: A site asking for Widevine: while off,
  the prompt under the search bar with its four buttons, the page's answer
  not held up, one prompt per page, Not now asking again on reload, Never
  per site and Settings' "Let them ask", each download button's mode and
  check; on request and 30 days unchecked, the update prompt, once per
  session -- with `--loafer-widevine-test-version`, as the suite never
  downloads the real CDM; LOAF-168: a fake module that no longer fits --
  manifest with an unsupported interface version, and its hint file -- told
  "no longer works", and on with nothing downloaded "hasn't finished"; with
  Clear Key standing in (`--loafer-widevine-test-key-system`), a licence
  turned down or never answered gets "couldn't play" at 8 days unchecked,
  once per session, nothing at 3 days.
- **`verify-adblock.mjs`**: The built-in ad and tracker blocker, LOAF-381:
  ad and tracker hosts mapped to a local server that counts what arrives --
  blocked by default, a private window too, the page's own image loads;
  "Allow ads" and "Allow both" seeded, the switch off; the first page after
  launch blocked, the lists loading as the browser starts; LOAF-383's hiding
  -- on firstpost.com, mapped to the local server, its own EasyList rule's
  element and a generic rule's hidden, a near-miss class kept, one added
  after load caught by a rescan, a frame's too, only the generic rule on
  another site, nothing with "Allow ads" or the switch off; LOAF-396's
  sites' own ad boxes on canyoublockit-style bait: Hide, the default, hiding
  all of it; Leave (Brave's Standard) hiding first, then showing an empty
  first-party .ad-widget, an empty dfp-ad div, a box with the page's own
  image and one with six words again, while an ad server's image's box, a
  div-gpt-ad slot and the site's own rule stay hidden; one site's own choice
  either way round the setting; the site controls' row folded and open, the
  hosts by list, "Allow ads" chosen and the reload letting the ad through,
  "Leave this site's own ad boxes" only while ads are blocked; Settings >
  Privacy's one switch, the panel's row opening it, and "Sites' own ad
  boxes", Hide / Leave, beside it; Leave for every site and one site's own
  Hide from its panel; all of it kept across a restart. LOAF-421's warning
  before a tracker's site: the tab going to r42tag.com, or to the ad server,
  or through the tracker on a redirect, gets Loafer's warning page and the
  host nothing; Go back goes back; Open it anyway opens it, that tab not
  asked again; the box lists it in Settings and Warn again takes it off; the
  switch off, no warning. Its own browsers.
- **`verify-adblock-updates.mjs`**: The blocker's lists kept current,
  LOAF-385, against a stand-in list server -- `--loafer-adblock-lists-url`,
  and `--loafer-adblock-update-delay` for the first look: off asks for
  nothing; on request nothing until Settings' "Check for updates", then both
  lists; automatic, the default, all four (EasyList, EasyPrivacy, uBO's
  filters and quick fixes) soon after launch with no cookie, a newer
  EasyList's new rule blocking without a restart, nothing asked for again
  the same day; a list cut short refused; off deleting the update.
  LOAF-384's scriptlets, from quick fixes served with test rules:
  set-constant and json-prune run before the page's first script, uBO's
  trusted-set-constant from uBO's list but not from EasyList, none with
  "Allow ads". A launch with `--test-type` never checks without that switch,
  so the suite never reaches the lists' hosts. Its own browsers.

- **`verify-report-problem.mjs`**: LOAF-518, the forms for a problem and an
  idea on Loafer's GitHub page, with a stand-in answering for every host. The
  command bar offers "Report a problem" for report, bug, problem, issue and
  feedback, over a page and an empty tab, and About has it and "Suggest an
  idea" in a card, last on the page. Each opens one new tab: the problem's with
  the version as About shows it and the system by name in its address and
  nothing else, the idea's with nothing filled in. The stand-in sees those
  four pages asked for and nothing more. Its own browser. A third argument is
  a folder for pictures.
- **`verify-updates.mjs`**: Loafer's own updates, LOAF-498, against a
  stand-in for its GitHub releases -- `--loafer-update-url`, a key made for
  the run passed with `--loafer-update-key` (scripts/sign-update.mjs signs
  the stand-in's latest.json with it), and `--loafer-update-delay` for the
  first look: on request nothing until Settings > About's "Check for
  updates", then latest.json and its signature and "Up to date"; off asks
  for nothing, About says "Updates are off" with the releases link;
  automatic, the default, a newer version found soon after launch, its
  installer downloaded with no cookie, checked and kept, About's "Loafer
  99.0.0 is ready" with Restart, the sidebar's "Update ready" card, put away
  by its x, and the command bar's "update" offering "Restart to update" in
  place of "Check for updates"; relaunched, not asked again within the
  twelve hours; a latest.json signed by another key refused before any
  download, an installer that doesn't match it refused and deleted; on
  Linux without the switch, no Updates block. LOAF-602, Linux's package from
  a GitHub release, its marker stood in for by `--loafer-update-marker`: the
  card says which version is out and nothing is downloaded; clicked, the
  release's page opens and the card is back at the next start; its x lasts
  until a version newer still; no card for a release without a package, and
  nothing asked for without the marker. Its own browsers; Linux
  only -- the install on Windows is `verify-win-update.mjs`'s. A third argument
  is a folder for pictures.

### Chromium's own surfaces in the space's colours

- **`verify-devtools.mjs`**: Docked DevTools in the space's colours,
  LOAF-292: opened by Ctrl+Shift+I on a page, on a green space and a navy
  one -- its panels the space's lighter shade, not Chrome's white or grey,
  with the space's text, light or dark mode as the space's text says, and
  those pixels in a window dump. DevTools kept its own surfaces on Chrome's
  default theme, and picked its mode before it was docked: page_colors.cc's
  DevToolsCss() outranks the one and asks again for the other. Docked, on
  the window: the margin between the page's card and DevTools in the space's
  colour, the Elements tree and Styles two cards, the drawer a third, no
  empty status bar; the gap between the tree and Styles all handle -- it was
  DevTools' 6 px resizer on Styles' edge, its bottom line alone draggable --
  a pill in it on hover only (window dump), a drag from its top moving it;
  the main tabs one "Elements" chip first in the bar -- an empty pill once,
  TabbedPane sizing its tabs inline, and gone after a switch, as they fitted
  no room -- that opens a menu of DevTools' own (a GlassPane: a native one
  has no icons) in the space's colour, each panel with its icon, the open
  one a pill, picked by click or keys, shut by Escape or the chip; docked at
  the bottom the same, and undocked Chromium's own DevTools, asked for its
  colours again on the dock change (devtools_window.cc). LOAF-295, device
  mode (Ctrl+Shift+M): its toolbar and size presets one rounded card, the
  presets labelled chips on one row, the emulated screen rounded with no
  grip at rest, and the page in it its whole emulated width in a window dump
  -- Loafer's margin cut 14 px off it once, taken for the page beside
  DevTools. LOAF-300: on a green-to-purple space the chip's menu lies on the
  gradient DevTools' page does (fixed to its view, as Loafer's pages' are),
  its top and bottom the colour beside them -- it was one solid midpoint.
  gen-devtools.py makes it all. Its own browser, three times.
- **`verify-webui-colors.mjs`**: LOAF-253, LOAF-247's 3b: Chromium's history
  and bookmarks in the space's colours (its settings page too, until
  LOAF-215 sent loafer://settings to Loafer's window), as Loafer's Settings
  window is -- its WebUI redesign switched on, so they load
  chrome://theme/colors.css, made by loafer::shell::PageColorProvider() from
  Loafer's page mixer (a key marked as a page's), plus Google's grey and
  blue fallbacks mapped onto the space, and dark mode where the space's text
  is white -- on blue, light yellow and navy: the page is the space 7%
  towards black, its text the space's, text, links and buttons at least 3:1,
  those on a pill no worse than the sidebar's selected row, Google's blue is
  the text colour, the colour scheme follows the text, and in window dumps
  the history card, the PDF viewer's toolbar and print preview's settings
  are the page's shade, the area around print preview's paper the lighter
  field. LOAF-259 to 262 and 255: no Save to Google Drive in the PDF viewer;
  a PDF moved to another space takes its colours (WatchPageColors -- with it
  off, the check fails); the viewer's calm top, its dock fixed at the bottom
  with the thumbnails' button, the rail of tinted glass open, the button
  pressed and the chosen page ringed in the accent, read in the viewer's own
  frame; on a green-to-purple space the page paints the gradient -- its own
  shade transparent, its fields overlays, dialogs and menus solid, text
  readable at both ends, green at its top and purple at its bottom in the
  window, the PDF rail too; print preview rounded, the page's full height 16
  px in, rows on cards, pill choices and full-width buttons. Its own
  browsers.
- **`verify-autofill-popup.mjs`**: LOAF-251: the autofill drop-down -- a
  datalist's options, and with them saved addresses and passwords -- in the
  space's colours on blue, light yellow and navy, its text the sidebar's,
  read from the popup's own window dump; it was white on Material's white.
  The drop-down is closed before quitting: quitting with it open crashes
  Chromium itself, LOAF-254. Its own browsers.

### Shared look values

- **`verify-tokens.mjs`**: LOAF-586, the groundwork of themes: every corner
  Loafer's five pages draw (the sidebar, the command bar, site controls,
  Settings, history) is one of chrome://resources/css/loafer_tokens.css's
  values, a size scaled by `--loafer-corners`, or a round shape or thin
  bar's end -- none written in, read from the source; the sidebar loads the
  sheet and each value is today's size (rows 10, the field 11, buttons 8,
  small 7, cards 12, chips 6, icons 5, the page 10); New Tab, the address
  field, the top bar's and the footer's buttons wear them; `--loafer-corners`
  at 0 leaves nothing in the sidebar rounded but its round shapes, at 2
  doubles them, and the peek's card stays on the page's own corners; the
  Settings window loads the sheet and its card is 12. The same for text
  sizes, lines and shadows (LOAF-587): none written into a page, each text
  value today's size; the text scale, the heading font, the line width and
  `--loafer-shadows` at 0 each reach what they should. Its own browser.

### A space's shades

- **`verify-space-colors.mjs`**: LOAF-588: a space's colour becomes its
  shades by one rule, in `loafer_space_colors.js` for Loafer's pages and in
  C++ for native menus and Chromium's own pages. Thirteen spaces -- solid,
  gradient, nearly white, black, the text forced -- through both: the
  sidebar wears what the module works out, and Chromium's history page, in
  each space, has the same text, field, pill, hover and line. In the source,
  no page has a copy of the rule. Every theme's looks go through both as well
  (LOAF-589), taken from the source (`scripts/lib/themes.mjs`). Its own
  browser.

### Oxford

- **`verify-oxford.mjs`**: LOAF-589, the second theme. A space in its dark
  look and one in its gold: colours, both faces loaded from Loafer's files,
  letters for favourites and pinned sites, a real icon on an open tab, the
  chosen row turned round, the footer's names, the address's key and site
  controls in its place from the keyboard, and in the window as painted the
  colour and the line round the page. A space in Loafer's look has none of
  it. Settings sets it for everywhere, which a space with its own theme
  ignores; the space's editor previews, cancels and saves it with the
  space's own colours untouched; Settings, history and the command bar wear
  it; a private window doesn't; and it is all there after a restart. Its own
  browser, twice. A third argument is a folder for pictures.
- **`verify-themes.mjs`**: LOAF-594, the themes as data. The pages have the
  list as the source has it, and each theme read as a file comes back whole.
  The reader keeps a full theme, drops what it doesn't know, takes an unknown
  choice as Loafer's and refuses over forty wrong files, saying what is wrong.
  Spaces saved by an older Loafer (`oxford_gold`), by this one, by an older
  one after this one, and in a theme or look this one doesn't have show what
  they should, in the sidebar and natively, and are all still there on disk
  after an edit. Its own browser. The same goes from device to device in
  `verify-sync.mjs`, through a file in `verify-profile-transfer.mjs`, and for
  a window pulled out in `verify-window-look.mjs`.
- **`verify-terminal.mjs`**: LOAF-594, a theme that is only data, and with it
  what every such theme needs. Its colours by contrast, on the background, on
  the lines over it and under a hovered row. No theme's font is fetched until
  something wears it. Its font, corners, lines, shadows and spacing in both
  looks, and none of them in Loafer's look or Oxford beside it, a sliding one
  too. The lines on the background in the window as painted, from its top edge
  down, under the page as well; the command bar's, history's and Settings' at
  the same height; and halfway four swipes, where they fade as far as the
  colour has. The picker: Settings' cards three to a row, each in its own
  theme, and the space editor's menu and looks. Its own browser, twice. A third
  argument is a folder for pictures.
- **`verify-theme-values.mjs`**: LOAF-594, everything else a theme's data can
  say, with Slipper, Plimsoll and Clog and two themes made for the check
  (`--loafer-themes`, a list of theme files added at launch). Every look's
  text, quiet text and text on its accent by contrast. Fonts, corners, lines
  up to 3 px, all three spacings, hard shadows, capitals and the banner as
  each theme has them, nothing past the sidebar's edge. Between every two
  themes, a space slides in exactly where it stays. A theme without looks
  keeps each space's own colours. A theme that isn't registered, drawn in a
  sample, is what it would be if it were. Settings' line under the font
  choice. Then, at 100% and 145%, the window's fade, grid and dots against
  the pages', pixel by pixel. Its own browser, three times. A third argument
  is a folder for pictures.
- **`verify-theme-parts.mjs`**: LOAF-593, a theme as a choice per part. A
  space wears its theme's ten choices; each other choice there is, put on
  Loafer's look alone and on Oxford's, shows, changes none of the others and
  leaves every row, tile and field in its place, in the sidebar and in
  Settings; so do spacing, hard shadows and capitals. LOAF-597: the number
  and the icon beside a space's name by themselves, at each size of it, and
  the top row on one line, Settings' choice, and in the window buttons'
  place where the sidebar has none. Its own browser.
- **`verify-theme-copies.mjs`**: LOAF-597, no theme has anything the ones
  people make can't. Each theme Loafer comes with beside an exact copy under
  another name: everything drawn in the sidebar, the space's editor, the
  command bar and Settings has the same place, size, font, colours, lines,
  corners and shadow in both. Two browsers of its own at once.
- **`verify-top-buttons.mjs`**: LOAF-597, the menu's row beside the window's
  buttons or under them, one setting for every space. Two lines on a new
  profile, the address at one height in every theme; "One line" in Settings
  takes it up in both windows at once, again at one height; still so after a
  restart, known before the first paint; and the preview of a theme being made
  follows it. Its own browser, twice.
- **`verify-theme-creator.mjs`**: LOAF-592, themes of one's own. One made in
  Settings from a copy of Clog: every control named and reached by Tab, no
  label running into what is beside it at seven widths of the window, the
  preview following, nothing outside it changing; text that is hard to read
  said and made readable; a font for each look's names, a colour for its lines
  that stays when the others change, text sizes and thin icons; saved, worn
  nowhere until chosen; worn by a space and
  for everywhere, and changed while two windows wear it, both on the new
  colours at once, natively too; with its colours from each space instead; and
  changed sixty times in a row. The file it exports says nothing of who made
  it; deleting names the spaces; added back it is the same, again it asks to
  replace, a part or an id this Loafer can't take is handled, code in a name is
  text, and wrong files are refused in words. Leaving unsaved asks. 24 fit.
  After a restart all are there, one that doesn't read left out and kept. Its
  own browser, twice. A third argument is a folder for pictures. Between
  devices they are in `verify-sync.mjs`, through an export in
  `verify-profile-transfer.mjs`.

### Motion

- **`verify-motion.mjs`**: LOAF-331: the motion groundwork -- under
  --loafer-no-animations the sidebar, command bar and site controls are
  html.no-motion, the timings scale to 0 and `motion()` resolves at once;
  with no switch the tokens are 150/200/300/120 ms and the helper runs its
  keyframes eased out; --loafer-motion-scale=4 makes them four times longer;
  --force-prefers-reduced-motion keeps only opacity over 120 ms and skips a
  move with no fade. Its own browser, four times.
- **`verify-sidebar-motion.mjs`**: LOAF-332..338: tabs growing and folding,
  a pin's flight, folders, a space's colours merging in, the footer's drop,
  press and drag, the Undo bar -- each caught part-way at
  --loafer-motion-scale=8, opacity-only under reduced motion, nothing under
  --loafer-no-animations; LOAF-351: the browser's own ghost over the page
  lifting, and neither ghost tilting -- LoaferDragGhostView's Lift over UI
  DevTools, the card's width and level top edge in window dumps -- and flat
  in the other two; LOAF-511: one dragged out of the peeking sidebar keeps
  its round corners, the page in them and not the space's navy the row's
  picture caught; the desktop drag's picture, Wayland's, is seen by hand.
- **`verify-bar-motion.mjs`**: LOAF-339, LOAF-340: the command bar's card
  fading in from 0.97 and its rows' stagger, Esc's fade before the close,
  site controls growing from their button, a switch's knob and a choice pill
  mid-slide; Esc closes at once with animations off. Window dumps and UI
  DevTools.
- **`verify-bar-toggle.mjs`**: The command bar's key pressed again closes it
  as Escape does, fading out -- Ctrl+T and Ctrl+L, as the user binds them --
  and Ctrl+T twice at once never crashes: the second press once destroyed
  the bar's widget inside views' own key handling, FocusManager::
  RedirectAcceleratorToParentWidget, 2026-10-20. Slowed and with animations
  off.
- **`verify-window-motion.mjs`**: LOAF-341, LOAF-342: the window's colour
  between two spaces mid-switch, solid and gradient; the docked sidebar
  mid-slide with the card between its widths, margin kept; reduced motion
  fades; everything at once with animations off.
- **`verify-prompt-motion.mjs`**: LOAF-343: a permission prompt's first
  frame partly faded and short of its settled edges, growing from its
  anchor; the answer applied at once while its picture fades; full size
  under reduced motion; settled at once with animations off.
- **`verify-tab-switch-motion.mjs`**: LOAF-344: a dump mid-switch is a blend
  of the two pages, the old share falling, then the new page alone; no blend
  on a new tab's first paint; a second switch mid-fade leaves nothing of the
  first page; no blend with animations off.
