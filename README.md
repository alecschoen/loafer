<p align="center">
  <img src="brand/kit/png/app-icon/loafer-256.png" width="128" alt="Loafer icon">
</p>

<h1 align="center">Loafer</h1>

<p align="center">
<strong>A quieter way through the web.</strong><br>
A privacy-first, Arc-style browser for Windows and Linux, built on Chromium —
spaces and a calm interface, with the Google integration removed rather than
merely toggled off.
</p>

<p align="center">
<a href="https://github.com/alecschoen/loafer/releases/latest"><strong>Download for Windows</strong></a> ·
<a href="#getting-loafer">Loafer on Linux</a> ·
<a href="CHANGELOG.md">What's new</a>
</p>

<p align="center">
  <img src="docs/screenshots/main.png" width="800" alt="Loafer: the sidebar with a space's pins, a folder and favourites, beside a page">
</p>

Loafer is calmer than a productivity browser, warmer than a security browser,
and more explicit about privacy than a mainstream one. Your tabs live in a
sidebar, grouped into **spaces** that each have their own colour, pins and
tabs; the page sits in a rounded card; and everything else stays out of the
way until you ask for it. Pick one of six **themes**, or make your own.

## Why

Loafer started as a hobby project: an Arc-style browser built on Chromium,
for Linux, that puts privacy first and stays easy to use while helping you
get things done. Arc showed that a browser can be calm: a sidebar instead of
a tab strip, spaces instead of windows full of tabs, a command bar instead of
an address bar. But it never came to Linux and was never open source, and
the alternatives never quite fit.

It has since grown into a lot more than a hobby project: a browser of its
own, on Linux and Windows, built on
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium)
so that nothing talks to Google, and kept on Chromium's current release,
security fixes included.

## A tour

### Spaces

Each space is its own little browser: its own colour or gradient, its own
pins and tabs. Switch with the icons at the bottom of the sidebar, a sideways
swipe, or Ctrl+Alt+← and →; Alt+1 to 9 picks one. The whole window takes the
space's colour, down to the menus, popups and Chromium's own dialogs — on a
gradient, each one takes the gradient's colour where it opens.

<p align="center">
  <img src="docs/screenshots/gradient-space.png" width="720" alt="A space with a purple-to-coral gradient">
</p>

Click a space's name to edit it: name, icon or emoji, a solid colour or a
gradient, light or dark text, or a theme — previewed live on the window as
you pick.

<p align="center">
  <img src="docs/screenshots/space-sheet.png" width="720" alt="The space editor, open in the sidebar">
</p>

A space can have a profile of its own, with its own logins, cookies and site
data: Work signed in to your work accounts while Home stays on yours, side by
side in one window. Spaces can share a profile, and each profile can keep
its own favourites; history and saved passwords stay shared.

<p align="center">
  <img src="docs/screenshots/profiles.png" width="720" alt="Settings' Profiles page: Personal with its spaces, and Acme Co with Work">
</p>

### Themes

A space can wear a theme: its own font, corners, lines and layout, not only a
colour. **Oxford** has serif names and thin lines, **Slipper** is round and
soft, **Plimsoll** is handwriting on squared paper, **Clog** is loud, and
**Brogue** is square and tight, and each of the five comes in two looks.
Pick one for all of Loafer in Settings, or for a single space from its
editor.

<p align="center">
  <img src="docs/screenshots/themes.png" width="720" alt="The same space in all six themes: Loafer, Oxford, Slipper, Plimsoll, Clog and Brogue">
</p>

Or make your own: choose the colours, fonts, corners and the look of each
part, and watch your sidebar change as you do. Export it to a file to share
it, or add one someone gave you.

<p align="center">
  <img src="docs/screenshots/theme-creator.png" width="720" alt="Making a theme in Settings, with a preview of the sidebar beside its colours">
</p>

### Pins, folders and favourites

Pins are the sites a space keeps: they stay put, open where they left off,
and can be renamed or pointed at a different address. Group them in folders.
Favourites, the tiles at the top, are shared by every space, or kept per
profile. Below the line are the day's tabs: they stay until you clear them,
or tidy themselves away after a time you choose (in a space's editor, or
Settings).

Right-click a tab to rename it, pin it, make it a favourite, duplicate it or
move it to another space; Ctrl+D pins the one you're on. Back on a tab you
opened from a link closes it and takes you to the page it came from.

Right-click also unloads a tab, or every other one, freeing its memory until
you open it again; a space's icon unloads the whole space, and Settings can
unload the spaces you haven't used for a while.

<p align="center">
  <img src="docs/screenshots/tab-menu.png" width="480" alt="The right-click menu on a tab in the sidebar, with Unload tab">
</p>

### The command bar

There's no address bar. Ctrl+L, or a click on the address, opens the command
bar on the page you're on; type to search your history or the web. Type a
site's name — YouTube, Wikipedia, GitHub — and Tab searches that site, or add
site searches of your own with their letters in Settings. `@tabs`,
`@history`, `@spaces` and `@settings` search just those.

<p align="center">
  <img src="docs/screenshots/command-bar.png" width="720" alt="The command bar with results for a query">
</p>

`@settings` finds any setting by a word: Enter opens Settings right on it,
and Space flips a switch without leaving the bar.

<p align="center">
  <img src="docs/screenshots/settings-search.png" width="720" alt="The command bar searching settings for &quot;cook&quot;, listing the cookie settings and where each lives">
</p>

Ctrl+H opens your history the same way, latest first; type to search it.
All history, at the bottom, opens the whole of it by day or by site, to
remove several pages or a whole site at once.

<p align="center">
  <img src="docs/screenshots/history.png" width="720" alt="Recent history in the command bar">
</p>

A space with no tab open is simply empty, in the space's own shade. New Tab
opens the command bar on it.

### Split view

Two pages side by side, or one above the other: Alt+Shift+N and choose the
second, or drag a tab onto the page's edge. In the sidebar the pair is one
row, and it moves, stays and comes back as one.

<p align="center">
  <img src="docs/screenshots/split.png" width="720" alt="Two pages of the Python documentation side by side in a dark space">
</p>

### The ⋯ menu

Everything else is in the ⋯ menu at the top of the sidebar, in Loafer's own
look: a new window or a private one, find and print, the page's zoom, and
side menus for the page (save it, copy its link), your data (history,
bookmarks, passwords, clearing it), tools (the task manager, developer
tools) and help. Every shortcut it shows is the one you have set. Right-click
the + at the bottom for a new space, window or private window.

<p align="center">
  <img src="docs/screenshots/menu.png" width="560" alt="The ⋯ menu: four big buttons, the zoom row and its rows, with This page's side menu open">
</p>

Ctrl+Shift+S takes a screenshot of the page, saved to your downloads and
copied, ready to paste; "screenshot" in the command bar takes the whole page,
top to bottom.

### Site controls and permissions

The button beside the address opens the site's controls: whether the
connection is secure, what the site may do, its cookies and data (cleared in
one click), and your extensions — each with where it may run, asked on every
visit by default.

<p align="center">
  <img src="docs/screenshots/site-controls.png" width="560" alt="The site-controls panel under the address">
</p>

When a site asks for something — notifications, your location, the camera —
the question appears in the same place, in the space's colours.

### Out of the way

Hide the sidebar (Ctrl+S) and the page takes the whole window. Move the
pointer to the left edge and the sidebar slides out over the page, then away
again.

<p align="center">
  <img src="docs/screenshots/peek.png" width="720" alt="The hidden sidebar peeking out over the page">
</p>

### What's playing

Music or a video playing in another tab shows at the bottom of the sidebar:
hover it for play and pause, the previous and next track and a scrub bar,
and click it to go back to the tab. The tab's own row shows sound bars,
which become a speaker on hover: click it to mute the tab.

<p align="center">
  <img src="docs/screenshots/media-player.png" width="480" alt="A tab's sound bars in the sidebar, and the player at its bottom, opened">
</p>

Switch away from a playing video and it pops out into a small window of its
own, then back when you return. Or pop it out yourself, with the button on
the video or Alt+P; while it's out, "Bring it back" waits in the page where
it was.

<p align="center">
  <img src="docs/screenshots/pip.png" width="720" alt="A video playing in a small window over the page">
</p>

### Downloads

Downloads live in a sheet left of the first space: the button at the bottom
left, Ctrl+J, or a swipe past the first space. The button shows a filling
ring while one runs. Drag a finished download onto a folder, the desktop or
a page; moved into a folder, its file goes there.

<p align="center">
  <img src="docs/screenshots/downloads.png" width="720" alt="The downloads sheet in the sidebar, listing an ebook and a paper">
</p>

### Windows

Every window shows the same tabs, in the same order. Use a tab from another
window and it moves over; the window it left keeps a dimmed picture of it,
and a click brings it back.

<p align="center">
  <img src="docs/screenshots/shared-windows.png" width="800" alt="Two windows: the left one shows a dimmed picture of a tab now open in the right one">
</p>

Drag a tab out of the window to give it one of its own: a window outside
your spaces, in dark blue, for the thing you want side by side.

<p align="center">
  <img src="docs/screenshots/breakout.png" width="720" alt="A tab dragged out into a window of its own">
</p>

A link you click in another app opens in a small window of its own, with back
and forward: "Open in" moves it into a space, or just close it.

<p align="center">
  <img src="docs/screenshots/small-window.png" width="720" alt="A link from another app in a small window of its own, over the main window">
</p>

Ctrl+Shift+N opens a private window: one black "Private" space, no
favourites or pins, and nothing of it kept — not after a crash, and not in
your profile.

<p align="center">
  <img src="docs/screenshots/private.png" width="720" alt="A private window, black, with a page open">
</p>

### Your devices

Your Loafers can keep each other up to date: spaces, pins and folders,
favourites and profiles, settings, open tabs, and history if you want it.
They talk to each other directly, end-to-end encrypted, through a meeting
point you run yourself ([docs/sync-server.md](docs/sync-server.md)) or on
your home network with none: no account, and no one else's cloud. Pair a
device in Settings: one shows a code, the other types it, both show the same
six digits, and you choose whose setup to keep. Switch on the same open tabs
everywhere, and a tab opened on one device opens on the others.

<p align="center">
  <img src="docs/screenshots/sync.png" width="720" alt="Settings' Your data page, syncing with a paired laptop on the home network">
</p>

### Settings

Ctrl+, opens Loafer's own Settings, a window in the space's colours: themes,
the sidebar and tabs, the top buttons on one line or two, the space around
the page, the font, profiles, search engines and site searches, privacy and
security keys, every site's permissions, languages and spell check,
downloads, extensions, performance, and every shortcut, which you can change
by pressing the keys you want.
loafer://settings opens it too. Your data imports from another browser,
Chrome and its family among them, and exports your spaces, pins, settings
and extensions to one file, locked with a password, to take to another
browser or keep as a backup.

<p align="center">
  <img src="docs/screenshots/settings.png" width="720" alt="The Look and feel page of Loafer's Settings window">
</p>

### Chromium's pages, in Loafer's colours

What Loafer keeps of Chromium wears the space's colours too: history and
bookmarks, the PDF viewer and print preview, loafer://flags, error pages and
certificate warnings, windows a site opens — and the developer tools, docked
beside the page as cards, in dark mode on a dark space.

<p align="center">
  <img src="docs/screenshots/devtools.png" width="720" alt="The developer tools docked beside a page, in a gradient space's colours">
</p>

### The first time, and after an update

The first window of a new profile opens a quick start: thirteen short steps,
the first picking a theme, the second making your first space with you, the
third making Loafer your default browser and bringing over your bookmarks,
history, search engines, autofill and passwords from Chrome, Edge, Brave,
Vivaldi, Chromium or Firefox — your old bookmarks bar pinned in your space.
After an update, a card in the sidebar says what's new, a page per new
feature. Both are in ⋯ > Help whenever you want them again.

<p align="center">
  <img src="docs/screenshots/quick-start.png" width="720" alt="The quick start's first step: picking one of the six themes">
</p>

<sub>Every screenshot here is the real browser on a demo profile, taken by
Spectacle on a KWin of its own with <code>./scripts/screenshots.sh</code>.
The pages shown are from Wikipedia (text under CC BY-SA 4.0, images under
their own licences) and the Python documentation (PSF License); the video is
<i>Big Buck Bunny</i> (Blender Foundation, CC BY 3.0), the music Satie's
first Gymnopédie (Musopen, public domain), and the downloads a Project
Gutenberg ebook and an arXiv paper; the news page is a demo of Loafer's own,
its ads and trackers never fetched. Site names and logos belong to their
owners; <a href="CREDITS.md#in-the-screenshots">CREDITS.md</a> has the
details.</sub>

## Privacy

Loafer starts from [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium)'s
patches, so the Google integration is **removed**, not switched off: no
Google account or sync, no field trials or variations, no connectivity
beacons, no preconnecting to links you hover. On top of that:

- **Ads and trackers blocked**, built in, with no extension: EasyList,
  EasyPrivacy and uBlock Origin's own lists, kept current from their own
  hosts. The site controls show what a page had blocked and let you allow a
  site's ads. A tracking link, or a redirect through an ad server, stops on
  a warning first, so the tracker sets no cookie unless you choose to go on.
- **No Safe Browsing lookups**: no URL, or hash of one, goes to Google.
  Instead, **DNS over HTTPS** to [Quad9](https://quad9.net), a Swiss
  non-profit that doesn't log and blocks known-malicious domains, in
  *secure* mode: lookups never fall back to cleartext, so your network sees
  no hostnames. (The cost: hotel and airport wifi logins need the mode
  switched in Settings. A name only your own network knows, such as a NAS,
  gets a "Retry without private DNS" button on its error page.)
- **Updates that don't identify you**: on Windows, and from the Arch package,
  Loafer asks GitHub twice a day whether there's a newer version, with no
  cookie and nothing that tells one install from another. On request or off,
  if you'd rather. A build of your own never asks.
- **No crash or usage reporting**, no network prediction or preloading, no
  local-network (mDNS) broadcasts.
- **Third-party cookies are blocked**; allow them on one site from its
  site-controls panel when it needs them.
- **Permissions you stopped using are taken back** from sites you haven't
  visited in a while; the ⋯ menu says so, and Settings lists them.
- **Clear on quit**, if you want it: cookies and site data go when Loafer
  quits, except for the sites you choose to keep.
- **The Chrome Web Store is your choice**: off, checked only when you ask, or
  automatic — and while it's off, nothing is sent at all.
- **Some fingerprinting defences** from ungoogled-chromium, such as noise in
  canvas image data.
- **DRM streaming is your choice**: Google's Widevine module (what Netflix
  and Spotify use) isn't shipped. When a site needs it, Loafer asks; say yes
  there or in Settings, and it's fetched from Google, then updated
  automatically or only when you ask. While it's off, nothing is sent
  ([docs/widevine.md](docs/widevine.md)).

<p align="center">
  <img src="docs/screenshots/adblock.png" width="560" alt="The site controls on a news page: ads and trackers blocked, listed by site">
</p>
<p align="center">
  <img src="docs/screenshots/tracker-warning.png" width="720" alt="Loafer's warning before an ad server's site">
</p>

What's off and what it costs: [docs/privacy.md](docs/privacy.md).

## Getting Loafer

**Windows** (64-bit): download `Loafer-<version>-setup.exe` from the
[latest release](https://github.com/alecschoen/loafer/releases/latest).
It installs for your own account, so it needs no administrator. From then on
Loafer keeps itself up to date: it looks for a new version twice a day,
checks that it's really Loafer's, and a card in the sidebar says when to
restart. Settings > About can change that to on request, or off.

The downloads are signed, but Loafer is still new to Windows, so the first
time it may show "Windows protected your PC". More info names the publisher,
and Run anyway installs it. The `.zip` beside the installer is the same
program, to run from a folder without installing it, and `SHA256SUMS.txt`
has the hash of every file.

**Arch Linux** (64-bit): download
`loafer-<version>-1-x86_64.pkg.tar.zst` from the same
[latest release](https://github.com/alecschoen/loafer/releases/latest), then,
in the folder it's in:

```bash
sudo pacman -U loafer-*-x86_64.pkg.tar.zst
```

When a newer version is out, a small card in the sidebar says so and opens
its page; download and install that package the same way. Loafer asks GitHub
twice a day, downloads nothing by itself, and Settings, under About, switches
it off. An AUR package, which updates with the rest of your system, and a
download for other distros are next.

**Other Linux distros**: until then, Loafer is built from source. The build
is made on Arch Linux; with Chromium's checkout in place
([docs/DEVELOPING.md](docs/DEVELOPING.md) has the setup), from this
repository's folder:

```bash
./scripts/sync.sh && ./scripts/build.sh --release
```

Then `./scripts/install-desktop.sh --out Release` puts it in your app menu,
and `./scripts/package-arch.sh` makes a pacman package for your other
machines. A build takes 3–4 hours the first time. Windows builds come from
the same tree, cross-compiled on Linux, with an installer
([docs/DEVELOPING.md](docs/DEVELOPING.md), "Build for Windows").

**macOS** is planned, not built yet: Chromium only builds for macOS on a Mac.
The build scripts already know the Mac target ([docs/macos.md](docs/macos.md)).

## Status

| # | Milestone | |
|---|---|---|
| 0–2 | Chromium builds; branding; ungoogled patches and privacy defaults | **done** |
| 3 | The Loafer shell: sidebar, spaces, themes, pins, folders, command bar, peek, shared windows | **built** — polish ongoing |
| 4 | Everyday browsing: split view, a downloads panel, Loafer's own Settings and Extensions pages, picture-in-picture, private windows | **built** |
| 5 | macOS build | planned |
| 6 | Automatic upgrades against Chromium stable | **built** — checks several times a day, upgrades when a new Chromium is out |
| 7 | Windows build | **built** |
| 8 | Downloads for everyone | Windows: **done**, signed, and updating by itself. Arch Linux: a package with each release; the AUR and other distros are next |

What each version brought is in [CHANGELOG.md](CHANGELOG.md); a running
Loafer shows its own version, and the Chromium it's built on, in Settings >
About. The live plan is the **LOAF** project in the maintainer's own issue
tracker, which isn't public; the `LOAF-n` numbers in commits and docs are its
issues. The reasoning is in [docs/roadmap.md](docs/roadmap.md).

## Documentation

- [docs/DEVELOPING.md](docs/DEVELOPING.md) — how the repo works, building,
  the everyday loop, the automatic upgrades, packaging.
- [CONTRIBUTING.md](CONTRIBUTING.md) — how changes are made, the rules they
  keep, and the traps already paid for.
- [docs/testing.md](docs/testing.md) — the checks, how to run them, and what
  each covers.
- [docs/design.md](docs/design.md) — how Loafer looks, and how a UI change
  is made.
- [docs/privacy.md](docs/privacy.md) — what is turned off, and what it costs.
- [docs/roadmap.md](docs/roadmap.md) — the milestones and the reasoning.
- [CHANGELOG.md](CHANGELOG.md) — what each Loafer version brought; the
  version is in Settings > About.

## Issues and contributions

Issues are welcome: a bug, a crash, a site that breaks, something that reads
wrong. Pull requests aren't accepted for now: changes are made in the
maintainer's own repository and published here with each release.
In Loafer, **Report a problem** (in the command bar, or Settings > About)
opens the form with the version and your system filled in.
[CONTRIBUTING.md](CONTRIBUTING.md) says what to put in an issue.

## Credits and licence

Built on [Chromium](https://www.chromium.org) and
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium)
(both BSD 3-Clause) and some of ungoogled-chromium-windows' patches (BSD
3-Clause); among ungoogled-chromium's patches are some from Bromite (GPLv3)
and one from Debian. The ad blocker is Brave's adblock-rust
(MPL-2.0) with the EasyList, EasyPrivacy and uBlock Origin lists (CC BY-SA
3.0 and GPLv3); the interface fonts are under the SIL Open Font License; the
icons are [Lucide](https://lucide.dev)'s (ISC, some from Feather, MIT). Its
way of browsing is inspired by [Arc](https://arc.net) and
[Zen](https://zen-browser.app); neither is affiliated with Loafer. The
licences of Chromium's third-party libraries are in the browser at
`loafer://credits`; everything else, file by file, is in
[CREDITS.md](CREDITS.md).

Loafer's own code is licensed under the
[Mozilla Public License 2.0](LICENSE); CREDITS.md lists the files that aren't
Loafer's. The name "Loafer" and its logo are not covered by the licence, and
neither are the search engines' icons, which belong to their owners.
