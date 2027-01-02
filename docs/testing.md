# Testing Loafer

Loafer's checks drive real browsers on throwaway profiles and look at what a
person would see: the sidebar, spaces, pins, restore, crashes, extensions,
the command bar, permissions, windows, and the window's framing and colours
read from real window dumps. This file is how to run them, the rules every
check follows, and a list of them all. What a check does exactly, step by
step, is at the top of its own file. How to build what they run against is
in [DEVELOPING.md](DEVELOPING.md); the visual rules they guard are in
[design.md](design.md) and [themes.md](themes.md).

## Running the checks

- **The full suite** is `LOAFER_OUT=Dev ./scripts/verify-sidebar.sh`: its
  own sidebar checks, then the verifiers listed below, on throwaway
  profiles, headless (Ozone's headless platform), over DevTools. `LOAFER_OUT=Dev
  ./scripts/verify-internal-urls.sh` goes beside it. A verifier the suite
  neither runs nor names as left out, with its reason, fails the run
  (LOAF-635): a new one is added to `verify-sidebar.sh` in the same change.
- **One verifier**: `VERIFY_ONLY="verify-x.mjs verify-y.mjs"
  ./scripts/verify-sidebar.sh` runs only those (the suite's own checks
  between them, each launch's clean exit among them, still run);
  `verify-win.sh` takes the names after its out dir. One with a browser of
  its own also runs by itself: `node scripts/verify-x.mjs <binary> <port>`.
- **Reading a run**: each verifier ends with a `  ran <verifier>: exit N, M
  failed` line, and each ">>" section and the whole run with a `  time` line.
- **Verify the symptom, not the patch**, and **extend a check when fixing a
  bug**: a regression guard that reproduces the original failure is worth
  more than the fix.
- **Never rebuild an out dir while a suite runs against it**: the run then
  mixes two builds, and its results mean nothing.
- **Layout questions** -- margins, what is visible, corner radii -- are
  `verify-framing.mjs`'s: real view bounds over UI DevTools
  (`--enable-ui-devtools`, WebSocket only, at `ws://127.0.0.1:PORT/0`).
- **Pixels** come from headless window dumps (`--ozone-dump-file`), decoded
  with `scripts/lib/png.mjs`. Verifiers reach Loafer's Settings window with
  `scripts/lib/settings-window.mjs`.

## Which checks to run

Not the full suite for every Dev build. For a change: its own new checks,
the verifiers of the areas it touches, and any a search shows exercising the
touched files, keys or features (grep `scripts/verify-*`). Passing those is
enough to commit.

The full suite takes about an hour (59 minutes and some 4,200 checks on
2026-12-26). It runs only:

- for a big change that affects everything (the layer and patch machinery,
  the accelerator table, startup and session restore as a whole, a rework of
  the sidebar's core render);
- before a Release build, and for a Chromium upgrade (both run it anyway);
- when it has been a while: many changes since the last full run.

Touching SpacesService, the sidebar handler or a window's layout is not by
itself a reason for one. The Release build gives the suite two hours: read
the `time` lines before trimming it, or when it nears that.

## A wrong test is fixed, not rebuilt for

When a check fails because the test is wrong (LOAF-322), fix the test and
run it again against the build that's there -- never rebuild, or bump the
version, for it. `scripts/version.sh` counts only commits that change what
goes into the browser (its `NOT_BUILT` list leaves out the checks, docs and
the build's tooling; a new file counts until it's listed there), so a
test-only commit keeps the version and hash, and `version.sh
--unchanged-since` says whether a kept out dir's commit has every built file
as it is now.

## Rules for every test launch

These hold for every browser a check, a watch or a measurement starts. A new
verifier follows them too.

- **Keep the key in the profile** (LOAF-324): every launch passes
  `--password-store=basic`. Without it, on KDE, each launch with a fresh
  profile asks KWallet for its key over the real session bus, and the person
  at the desktop gets a prompt per launch. `grep -o -- '--user-data-dir=' |
  wc -l` and the same for the flag, over `scripts/verify-*` and
  `scripts/watch`, should give the same count.
- **Animations off** (LOAF-331): every such launch passes
  `--loafer-no-animations` too, so no check waits on, or races with, an
  animation. Only an animation's own check runs without it, slowed with
  `--loafer-motion-scale=N` to catch it part-way, and once with
  `--force-prefers-reduced-motion`. A new animation goes through `motion()`
  (chrome://resources/js/loafer_motion.js), the loafer_motion.css tokens, or
  `loafer::motion::Duration()` natively, so the switches and the system's
  reduced motion apply to it.
- **Silent**: any check whose browser plays media passes
  `--disable-audio-output` (with a fake device where it needs one), so
  nothing is ever heard through the machine's speakers. `--mute-audio` is
  not a substitute: it makes a tab not audible at all, and the checks that
  look at audible tabs then see nothing.
- **Every launch ends with a clean exit** (LOAF-165): exit code 0, no
  signal, and no "dangling pointer", "Received signal" or "Check failed" in
  the browser's log. `verify-sidebar.sh`'s `stop` checks it; a verifier that
  runs its own browser quits it with `quitCleanly()` from
  `scripts/lib/browser-exit.mjs`. Only a deliberate kill is exempt. Waiting
  for the process to go is not enough: LOAF-8's first version aborted at
  every quit of the Dev build, and 754 checks passed.
- **Nothing in a verifier waits forever** (LOAF-169): every DevTools
  request's helper gives up after 60 s, resolving `{timedOut: true}`, and
  the suite's `run_verifier` stops a verifier after 5 minutes, with a named
  FAIL. One that needs longer says so on a `// Timeout: <seconds>` line of its
  own at the top (LOAF-637), and one that passes but took more than half its
  limit gets a `  slow` line, to look at before it fails on time. A
  verifier with a browser of its own exits on SIGTERM, so its exit handler
  takes that browser down. One lost reply once held a suite, and the Release
  build behind it, for a night.
- **No notification reaches the desktop**: a check that has some shown gives
  its browser a session bus of its own, with a stand-in for the desktop's
  service, from `scripts/lib/stand-in-notifier.mjs`.
- **The binary** is `loafer`, the build target still `chrome`; scripts take
  an out dir's binary from `loafer_bin` (config.sh). See DEVELOPING.md,
  "The binary".

## Headless drives the touchpad swipe for real

LOAF-345: launch with `--enable-gpu-benchmarking` and
`--ozone-override-screen-size` (headless's screen is 1x1, and the overscroll
threshold comes out negative), then `chrome.gpuBenchmarking.swipe(dir, px,
cb, x, y, speed, fling, 2)` from the page. `'right'` is back, a fling of 0
becomes 1000 (pass 1 for none), and the callback never fires once the page
navigates. DevTools' synthesizeScrollGesture can't do it: it sends no fling,
so a swipe never completes. For swipes between spaces it is the right one:
its gestures begin and end as a touchpad's do.

## Checks on a real compositor

Headless has no window manager, so what needs a real pointer, real keys or a
real desktop runs on a nested KWin: `kwin_wayland --virtual` on its own
D-Bus session with a throwaway config, a window rule placing the window
under test, and a pointer and keys through KWin's fake-input protocol
(`scripts/lib/fake-pointer.c`, built each run); the browser on it with
`--ozone-platform=wayland`. `scripts/lib/drop-target.c` stands in for a file
manager's folder. These checks are marked "nested KWin" below, and are
skipped, saying so, without `kwin_wayland`.

## Watches

A Chromium bug re-tested on each upgrade gets a watch:
`scripts/watch/<name>.mjs`, with a `// Watch: LOAF-N` line, taking `<binary>
<port>`, ending with one `WATCH LOAF-N: …` line (exit 0 not seen, 1 still
there, 2 couldn't run). The upgrade runs every watch against out/Dev after a
green build; watches never fail an upgrade. There are two:
`split-opacity-dcheck.mjs` (LOAF-177) and `uvpaa-opaque-dcheck.mjs`
(LOAF-317: a sandboxed frame asking for a passkey authenticator aborts the
Dev browser).

## Windows checks

LOAF-473: `scripts/verify-win.sh [Win-Dev|Win-Release] [verify-x.mjs ...]`
runs the checks against a Windows build in a Windows 11 virtual machine under
libvirt.

- **Which run where**: a verifier's second line says `// Platforms: linux
  win`; none means Linux only. Mark a new one for Windows when it doesn't
  need Linux's own (window dumps, KWin, /proc, Docker, a local download
  path). The `verify-win-*.mjs` are Windows' own (`// Platforms: win`). A
  verifier has at least 15 minutes here; one that needs more says so on its
  `// Timeout: <seconds>` line.
- **The VM.** `scripts/win/vm.sh` starts it (from its `clean` snapshot when
  there is one), installs the out dir's runtime files into `C:\lt\bin`, and
  resets it between verifiers. Run by hand: `vm.sh up`, `install <out>`,
  `reset`, `down`, `snapshot`, `setup`, `ssh [cmd]`, `shot <file.png>`. The
  VM is set up once by hand: a test account that signs in by itself, SSH
  with a key used for the VM alone, its firewall letting SSH in from the
  host only. When `agent.ps1` changed: `vm.sh setup`, then `vm.sh snapshot`
  for a new `clean`.
- **How a check runs in it.** The verifiers run on the host unchanged, with
  `scripts/win/loafer-vm.mjs` as their binary: a stand-in that sends the
  profile and file arguments up, has the agent in the test account's desktop
  session (`scripts/win/agent.ps1`, the LoaferAgent task, started at
  sign-in) start loafer.exe there, forwards the ports both ways, and ends as
  Loafer does, with its exit code, the log on stdout and the profile back.
  SSH can't reach that desktop session itself, which is why the agent is
  there.
- **Windows' side of a check** -- WM_NCHITTEST, the real pointer and
  keyboard, menus, the registry -- is a PowerShell script run in the session
  through the agent: `sessionRun()` in `scripts/win/vm-ssh.mjs`, with
  `scripts/win/probe.ps1`'s `[LoaferProbe]` prepended.
- **A file a check and a running Loafer both use** -- a theme it exports, say
  -- goes through `scripts/lib/browser-file.mjs`: on Linux a file beside the
  profile, for the VM one on its own disk, read and written over SSH.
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
    scripts themselves.

## The verifier catalogue

Every check, by area, with a line on what it looks at. The rest is at the top
of its file in `scripts/`: each case, the ports and arguments it takes, and
what it leaves to be checked by hand. **A new check gets its line here, and
its detail there.**

"Not in the suite" means `verify-sidebar.sh` doesn't run it.

### The runners

- **`verify-sidebar.sh`**: The full suite.
- **`verify-win.sh`**: The checks on Windows, in the VM.
- **`verify-internal-urls.sh`**: Runs `verify-internal-urls.mjs` on a
  profile of its own. Not in the suite.
- **`verify-args.sh`**: Every GN argument Loafer sets still exists in the
  tree. Run before a build, not by the suite.

### The sidebar's rows: tabs, pins, folders, favourites

- **`verify-sidebar.mjs`**: Spaces made and switched, folders, and tabs and
  pins dragged into and out of them.
- **`verify-sidebar-overflow.mjs`**: A full sidebar: pins and Today scroll
  together, no row squashed, New Tab and the space's name staying put.
- **`verify-lasttab.mjs`**: The last tab closed every way keeps the window;
  closing the window quits.
- **`verify-pins.mjs`**: A pin's tab stays the pin's wherever it goes;
  renaming, and editing a pin's address.
- **`verify-folder-migration.mjs`**: An old profile's Today folders are
  dissolved, its pins kept in order.
- **`verify-row-room.mjs`**: A row's text has its whole width, its buttons
  floating over the end.
- **`verify-row-actions.mjs`**: Duplicate, middle-click, and Undo for a
  removed pin or folder.
- **`verify-tab-behind.mjs`**: A tab opened behind lights its row, or the
  window's edge when the sidebar is hidden.
- **`verify-favorites.mjs`**: Favourites in two full rows, "+N", dragging
  them; three players folding into one strip.
- **`verify-fav-swap.mjs`**: The favourites changing with the profile: the
  shared ones glide, the others fade.
- **`verify-media-player.mjs`**: The player above the footer, several at
  once, and a playing tab's sound button.

### The sidebar itself: width, menus, per window

- **`verify-resize.mjs`**: The handle, the narrowest and widest, and a width
  per window, kept over a restart.
- **`verify-resize-pointer.mjs`**: Which pixels resize it, beside a
  scrollbar and a row's x. Nested KWin.
- **`verify-sidebar-per-window.mjs`**: Shown or hidden is each window's own.
- **`verify-sidebar-drag-area.mjs`**: The sidebar is never the window's title
  bar: its lower rows drag, and open Loafer's menu. Nested KWin.
- **`verify-top-buttons.mjs`**: The menu's row beside the window's buttons or
  under them, one setting for every space.
- **`verify-menu.mjs`**: The ⋯ menu, all of it, and the footer's +
  right-clicked.
- **`verify-menu-dismiss.mjs`**: Menus close when the focus goes to the page,
  and Tab never leaves the sidebar for it.
- **`verify-menu-overhang.mjs`**: In a narrow sidebar a menu reaches over the
  page, which doesn't move.
- **`verify-drag-space.mjs`**: A tab, pin or link held at the edge or on a
  space's icon switches space mid-drag; icons reordered.

### The hidden sidebar's peek

- **`verify-peek.mjs`**: Out at the window's edge, away again, what holds it
  out, its card and shadow, and F11.
- **`verify-peek-pointer.mjs`**: The same with a real pointer: quick flicks,
  overshoots, a tiled window. Nested KWin.
- **`verify-peek-edge.mjs`**: No pale line between the card and its shadow at
  fractional scales.
- **`verify-peek-theme.mjs`**: The card wears its theme's line and shadow.
- **`verify-empty-peek.mjs`**: An empty window holds the peek out, painted
  from its very first frame.

### Spaces and profiles

- **`verify-space-switch.mjs`**: A switch shows the space's last tab, and the
  tab keys stay within the space.
- **`verify-space-swipe.mjs`**: Where a drag or a two-finger swipe between
  spaces ends, and the colours on the way.
- **`verify-space-swipe-motion.mjs`**: Every frame of a swipe: one space
  each, never backwards or past its place.
- **`verify-footer-follow.mjs`**: With more spaces than fit, the footer keeps
  the lit one in its middle.
- **`verify-space-head.mjs`**: The space's name shrinks before it's cut
  short, and shows its profile's letter.
- **`verify-space-profiles.mjs`**: Each profile's cookies and favourites
  apart, however a page is opened, a tab moved between two, and Settings >
  Profiles.
- **`verify-notifications.mjs`**: A site's notifications in two spaces with
  their own logins: pressed, answered and closed, each reaches its own, and
  opens there. On a bus of its own; none shows on the desktop. Linux only.
- **`verify-white-space.mjs`**: On a white space the search field, hover and
  the chosen tab still show.
- **`verify-popup-text.mjs`**: A popup's text is its sidebar's, light or
  dark.

### Keys and shortcuts

- **`verify-keys.mjs`**: The default keys, Arc for Windows'.
- **`verify-sidebar-keys.mjs`**: Shortcuts work with the focus in the
  sidebar; copying a link.
- **`verify-copy-link.mjs`**: A copied link without what only tracks it, by
  each command that copies one, the rest of it untouched; both messages, and
  the switch in Settings.
- **`verify-shortcuts.mjs`**: Settings > Shortcuts: its groups, chips, the
  folded spaces and the search.
- **`verify-settings-keys.mjs`**: The Settings window has the keyboard from
  the start, and its key closes it. Nested KWin.

### Windows: startup, restore, tear-outs, shared tabs

- **`verify-startup.mjs`**: A plain launch opens an empty window.
- **`verify-first-launch.mjs`**: A new install started as a person does, with
  no bar of Chromium's across the window.
- **`verify-restore.mjs`**: Tabs, spaces, folders, pins and names survive a
  restart.
- **`verify-crash-restart.mjs`**: A crash reopens the tabs; one soon after
  that asks first.
- **`verify-private-window.mjs`**: One black space, nothing saved, nothing
  shared with normal windows.
- **`verify-tearout.mjs`**: A tab or pin dragged out of the window, and into
  another window's sidebar.
- **`verify-breakout-restart.mjs`**: A dragged-out window is forgotten on a
  restart; a second normal one is merged into the first.
- **`verify-shared-windows.mjs`**: Every normal window lists the same tabs,
  a tab living in one at a time.
- **`verify-window-look.mjs`**: The look chosen for a dragged-out window is
  kept for the next.
- **`verify-link-window.mjs`**: A link from another app opens in a small
  window, and moves into a space from there.
- **`verify-popup-close.mjs`**: A popup that closes itself leaves no empty
  window.
- **`verify-popup-look.mjs`**: A page's popup window in the colours of the
  space it came from.
- **`verify-identity.mjs`**: The names the desktop sees: processes, folders,
  the systemd scope; a second launch joins the first.
- **`verify-debug-port.mjs`**: The everyday profile can't be debugged, however
  its folder is named; any other can. Nor the folder of a Loafer installed from
  its own build.
- **`verify-proxy-file.mjs`**: The file that sets the proxy is used up to a
  size, and one without an end isn't.

### The window's frame, colour and layout

- **`verify-framing.mjs`**: The page floats in an even margin with rounded
  corners, at scale 1 and 1.45.
- **`verify-window-corners.mjs`**: The window's corners: rounded, and square
  when maximised or fullscreen.
- **`verify-corner-resize.mjs`**: Resizing takes hold where the rounded
  corner is drawn. Nested KWin.
- **`verify-window-buttons.mjs`**: The window's buttons light up together,
  and the strip beside them moves the window. Nested KWin.
- **`verify-window-colour.mjs`**: The space's colour or gradient, as the
  window really paints it.
- **`verify-margin-slider.mjs`**: "Space around the page" moves the page's
  card, and a split's gap, at once.
- **`verify-infobar.mjs`**: An infobar is the rounded top of the page's card.

### Split view, picture-in-picture and screenshots

- **`verify-split.mjs`**: A split made, framed, moved, resized and taken
  apart, and kept over a restart.
- **`verify-pip.mjs`**: A playing video pops out and comes back; its buttons
  on the page, and the small window's own; a site's own window asks first.
- **`verify-pip-resize.mjs`**: The small window keeps the video's shape as
  it's resized. Nested KWin.
- **`verify-screenshot.mjs`**: The page alone, or the whole of it, saved,
  copied and listed; a private window only copies.

### Navigating and loading pages

- **`verify-back-to-opener.mjs`**: Back on a link's tab closes it and shows
  the page it came from; when the arrows are dimmed.
- **`verify-swipe-nav.mjs`**: The touchpad's swipe back and forward, the
  page's picture beneath.
- **`verify-reload-stop.mjs`**: Reload is Stop while the page loads.
- **`verify-loading-line.mjs`**: The loading line's place, size and colours,
  and when it stays away.
- **`verify-dns-retry.mjs`**: "Retry without private DNS", for that name alone,
  and names that skip secure DNS.
- **`verify-error-page.mjs`**: The error page, certificate warnings and the
  crashed page in the space's colours, the offline page's dinosaur, and the
  search bar's padlock; pages that name the browser say Loafer, in Finnish and
  Korean too.
- **`verify-reader.mjs`**: The reader view: which pages have its book, an
  article read in the space's colours with nothing of the site running in it,
  "Aa", and the way back.
- **`verify-app-links.mjs`**: A page's link for another app reaches the app,
  and leaves no empty window.
- **`verify-scrollbars.mjs`**: The overlay scrollbar takes no room; a page's
  own scrollbar stays.
- **`verify-autoscroll.mjs`**: Middle-click scrolling, and its switch.

### The command bar, history and downloads

- **`verify-commandbar.mjs`**: What the bar opens with, how it looks, site
  searches, and @tabs, @spaces and @settings; a tab by its number only from
  its own kind of window.
- **`verify-bar-toggle.mjs`**: Its key pressed again closes it, and twice at
  once never crashes.
- **`verify-site-dupes.mjs`**: A site is offered once, after a visit too.
- **`verify-inline-completion.mjs`**: The grey rest of an address, never left
  over, and taken with →.
- **`verify-history.mjs`**: History in the command bar, and Loafer's history
  page.
- **`verify-downloads.mjs`**: The downloads sheet, its button in the footer,
  the card while something downloads, and no download bubble of Chromium's.
- **`verify-keep.mjs`**: A program asks before it's kept: which files, on which
  sites, Keep and Delete in the card and the list, and two at once.
- **`verify-download-drag.mjs`**: A download dragged out to a folder, and
  "Moved" after. Nested KWin.

### The quick start and What's new

- **`verify-quick-start.mjs`**: The guide's thirteen steps, who sees it, and
  bringing it back.
- **`verify-quick-start-import.mjs`**: "Moving in": the default browser, and
  bringing things over from another one.
- **`verify-whats-new.mjs`**: The card after an update and its pages, after
  skipped updates too, and the switches on them, the same as Settings'.

### Settings and your data

- **`verify-settings.mjs`**: The Settings window: how it opens, looks and
  closes, its switches, and Site settings.
- **`verify-managed-settings.mjs`**: Settings an administrator locked are
  shown locked.
- **`verify-memory-saver.mjs`**: Unloading tabs, by time, by space or by
  hand, and what is kept loaded.
- **`verify-profile-transfer.mjs`**: Export and import: what is in the file,
  its password, one that asks for too much or can't be stored, merging and
  replacing, and what a stranger's file would change of your privacy. Site
  searches only picked up from a site stay out of it.
- **`verify-sync.mjs`**: Devices paired and kept in step, through a meeting
  point and on the home network; each keeps its own order of pins and folders,
  a site search changed on one changes on the other, a page removed from the
  history doesn't come back from a device that hadn't heard, one sent before
  its title was known gets it later, and a relayed link comes back after its
  pass ran out. Skipped without Go; the relay part without Docker.
- **`verify-spellcheck.mjs`**: Dictionaries from the system's own files, none
  downloaded.
- **`verify-ui-font.mjs`**: The font each surface is really drawn in, and
  that web pages can't see it.

### Extensions, site controls and permissions

- **`verify-site-controls.mjs`**: The panel under the search bar, and that
  what it changes really changes.
- **`verify-extensions.mjs`**: Extensions listed, pinned and run without
  Chromium's toolbar; their options.
- **`verify-extension-access.mjs`**: Which sites an extension may run on, and
  how it asks.
- **`verify-extension-popup.mjs`**: An extension's popup has rounded corners.
- **`verify-permission-prompt.mjs`**: A site's prompt under the search bar in
  the space's colours; the page's right-click menu.
- **`verify-cert-viewer.mjs`**: The certificate viewer in the space's
  colours.

### Privacy, the Web Store, Widevine, the ad blocker and updates

- **`verify-sandbox.mjs`**: Web pages are locked in by the system, and no port
  is open, on a Loafer started as a person does.
- **`verify-hostile-pages.mjs`**: Pages that try to reach Loafer's own, fake an
  address, read another profile, or change the wrong site's controls; and an
  extension asking for pages it can't have.
- **`verify-network.mjs`**: An idle launch asks no Google host for anything,
  read from the net log.
- **`verify-google.mjs`**: Loafer itself asks Google nothing while it is used,
  but for Widevine once it's on; websites still can.
- **`verify-cancelled-certs.mjs`**: A site whose certificate was cancelled
  doesn't open, nor one whose authority's was; both lists fetched, kept, and a
  bad one refused.
- **`verify-location.mjs`**: A site allowed the location hears it isn't
  available, and Google isn't asked.
- **`verify-webstore.mjs`**: The Web Store's three modes, what each sends,
  and extension files: from a link, sent by a page itself, and sent on from
  one site to another.
- **`verify-extension-updates.mjs`**: What the store marks as malware goes off
  and comes back with the store's word, and Loafer says so once, and in
  Settings; an extension from elsewhere updates from its own site with the
  store off, and nothing goes to Google.
- **`verify-clear-on-quit.mjs`**: Cookies cleared on quit, but for the sites
  kept; what isn't a site can't be.
- **`verify-recognise.mjs`**: What a page reads back of a picture it drew: exact
  with the setting off, and on a little different by site, by space, in a
  private window and after a restart; its switches.
- **`verify-third-party-cookies.mjs`**: Blocked, and allowed for one site.
- **`verify-widevine.mjs`**: Widevine's three modes against a stand-in
  service; the real download is checked by hand ([widevine.md](widevine.md)).
- **`verify-widevine-prompt.mjs`**: The prompt for a site that asks for
  Widevine, and for a module that no longer works.
- **`verify-adblock.mjs`**: What is blocked and hidden, frames from listed
  sites too, each site's own choice, and the warning before a tracker's site,
  which isn't connected to ahead with "Preload pages" on. The same choices for
  files a site names before its page (HTTP 103).
- **`verify-adblock-updates.mjs`**: The lists kept current, a bad or damaged
  one refused, and scriptlets.
- **`verify-report-problem.mjs`**: The forms on GitHub, and that nothing is
  sent before a person asks.
- **`verify-updates.mjs`**: Loafer's own updates against a stand-in release:
  signatures, the card, the three modes, and an old Loafer saying so.
- **`verify-lists.sh`**: The newest certificate log list and key pins are taken
  for a Release, and damaged, old or shrunken ones refused. Offline.

### Chromium's own surfaces in the space's colours

- **`verify-internal-urls.mjs`**: Internal pages show as loafer://, and stay
  out of the history. Run by `verify-internal-urls.sh`.
- **`verify-blocked-pages.mjs`**: Chromium's pages that crash or do nothing
  here don't open in a tab.
- **`verify-page-colors.mjs`**: loafer://flags, version and five more, in the
  space's colours.
- **`verify-webui-colors.mjs`**: Bookmarks, Chromium's history, the PDF
  viewer and print preview.
- **`verify-devtools.mjs`**: Docked DevTools: its colours, cards, panel menu
  and device mode.
- **`verify-autofill-popup.mjs`**: The autofill drop-down's colours, and
  quitting with it open.

### Themes and shared look values

- **`verify-tokens.mjs`**: Every corner, text size, line and shadow in
  Loafer's pages is a shared value.
- **`verify-space-colors.mjs`**: A space's shades come out the same in
  Loafer's pages and natively.
- **`verify-themes.mjs`**: Theme files read strictly, and spaces saved by an
  older or newer Loafer.
- **`verify-theme-parts.mjs`**: Each part's choice changes that part alone.
- **`verify-theme-values.mjs`**: What a theme's data can say, with Slipper,
  Plimsoll and Clog.
- **`verify-theme-copies.mjs`**: A built-in theme has nothing a copy of it
  can't have.
- **`verify-theme-creator.mjs`**: A theme made in Settings, worn, changed,
  exported, deleted and added back.
- **`verify-oxford.mjs`**: Oxford, for one space and for everywhere.
- **`verify-terminal.mjs`**: Brogue: its lines, its font, and the theme
  picker.

### Motion

- **`verify-motion.mjs`**: The shared timings, and the switches that slow,
  reduce or stop them.
- **`verify-sidebar-motion.mjs`**: Tabs, pins, folders, the footer's drop,
  dragging and the Undo bar, each caught part-way.
- **`verify-bar-motion.mjs`**: The command bar and site controls opening and
  closing.
- **`verify-window-motion.mjs`**: The window's colour between two spaces, and
  the sidebar sliding away.
- **`verify-prompt-motion.mjs`**: A prompt grows from where it points, and
  answers at once.
- **`verify-tab-switch-motion.mjs`**: One page fades into the next, never on
  a new tab's first paint.

### Windows' own

These run only in the VM.

- **`verify-win-frame.mjs`**: Windows' buttons and the strip they are in,
  with the sidebar shown, hidden and in F11, the page's corners under it, each
  half's in a split and the page's beside DevTools, and one line, never two,
  while it slides.
- **`verify-win-identity.mjs`**: The names Windows sees, and the profile's
  folder.
- **`verify-win-mark.mjs`**: Windows' mark on a file from the internet, without
  an address, and the question before a program is kept.
- **`verify-win-look.mjs`**: The screen's own pixels, at 100% and 150%.
- **`verify-win-settings-drag.mjs`**: The Settings window moves by its whole
  top, the theme maker's too, and its title lines up with the page's.
- **`verify-win-settings-resize.mjs`**: The Settings window resizes by every
  edge and corner, and snaps to the screen's sides.
- **`verify-win-sandbox.mjs`**: Web pages are locked in by Windows, and no
  port is open.
- **`verify-win-tab-drag.mjs`**: A tab dragged out of the sidebar and back,
  into a split and out to a window of its own; the card that follows the
  pointer is solid and keeps up.
- **`verify-win-touchpad.mjs`**: Two-finger swipes with Windows' own glide.
- **`verify-win-installer.mjs`**: The installer's card, from a first install
  to uninstalling.
- **`verify-win-update.mjs`**: An installed Loafer updates itself.
