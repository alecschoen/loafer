# How Loafer fits together

What Loafer's parts are, how they talk to each other, and where the code for
each is. How to build and change them is in [DEVELOPING.md](DEVELOPING.md).

## The idea

Chromium does the browsing: loading pages, running them, keeping them apart,
storing cookies and history. Loafer replaces what is around the page, and adds
a few services of its own.

Most of what you see of Loafer is itself web pages: the sidebar, the command
bar, the site controls and Settings are written in TypeScript and CSS. They
only draw and pass on clicks. What is true, such as which tabs are open or
what a space is called, is kept by the browser, in C++.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 640}}}%%
flowchart TB
  P["<b>Loafer's pages</b>, in TypeScript and CSS<br>sidebar · command bar · site controls · Settings · history"]
  B["<b>Loafer's browser code</b>, in C++<br>a page handler for each page<br>spaces · themes · ad blocker · sync · updates · shortcuts"]
  C["<b>Chromium</b><br>tabs · windows · network · storage · extensions · web pages"]
  P -- "do this" --> B
  B -- "this is how it is now" --> P
  B -- "do this" --> C
  C -- "this changed" --> B
  classDef loafer fill:#1c314e,stroke:#93c2de,color:#ffffff
  classDef chromium fill:#f2f5f8,stroke:#93c2de,color:#101a2a
  class P,B loafer
  class C chromium
```

## What a click does

Take a click on a tab in the sidebar:

```mermaid
sequenceDiagram
  actor You
  participant S as Sidebar page
  participant H as Page handler
  participant T as Chromium's tab strip
  You->>S: click a tab
  S->>H: activateTab(id)
  H->>T: show this tab
  T-->>H: the tab strip changed
  H-->>S: the whole list of tabs, as it is now
  S-->>You: draws what is different
```

1. The sidebar's page calls `activateTab()` with the tab's id. It changes
   nothing itself.
2. The call arrives at the sidebar's page handler in the browser. If the tab
   is in another window, the handler brings it to this one. Then it asks
   Chromium's tab strip to show the tab.
3. Chromium switches tabs, and tells everyone watching the tab strip. The page
   handler is one of them.
4. The handler sends the sidebar the whole list of tabs as it is now, and the
   sidebar redraws what is different.

A tab that changes any other way, by a key, by the page or in another window,
starts at step 3. So the sidebar can't fall out of step: it never has to work
out what happened, only to draw what it is sent.

The other pages work in the same way. What a page can ask, and what it can be
told, is listed in its `.mojom` file. That file is the best place to start
reading about any of them.

## The pages

Each page has a folder of the same name in two places: the page itself in
`overrides/chrome/browser/resources/`, and its browser half, with its `.mojom`
file and page handler, in `overrides/chrome/browser/ui/webui/`.

| Page | Folder | Shown |
|---|---|---|
| Sidebar: spaces, tabs, pins, downloads, what is playing | `loafer_sidebar` | in each window, popups aside |
| Command bar, and in the same page the quick start and What's new | `loafer_commandbar` | over the window |
| Site controls | `loafer_sitecontrols` | in a panel below the search bar |
| Settings | `loafer_settings` | in a window of its own |
| History | `loafer_history` | in a tab |
| Sync's network side | `loafer_sync` | never: it runs hidden while sync is on |

What the pages share, the colours, fonts, sizes, motion and themes, is in
`overrides/ui/webui/resources/`, in files that start with `loafer_`.

Some things can't be drawn by a page, because they lie outside it or have to
be there before it loads. They are native code in
`overrides/chrome/browser/ui/views/frame/`: the hidden sidebar sliding out,
the resize handle, a tab being dragged over the window, the loading line and
Windows' own buttons. What holds the sidebar, the command bar, the site
controls and Settings in place is there too.

## The services

All in `overrides/chrome/browser/ui/loafer/`, unless a path is given.

| Part | What it does | Where |
|---|---|---|
| Spaces | Keeps the spaces, their pins, folders and favourites, and which space each tab is in | `spaces/` |
| Window and page look | The settings for the window's look, Chromium's own pages in the space's colours, link windows, screenshots | `shell/` |
| Themes | The one list of themes, and Chromium's menus and dialogs in a space's colours | `overrides/chrome/browser/ui/color/`; the ones people make, `shell/own_themes` |
| Shortcuts | The keys people changed, laid over Chromium's own | `shortcuts/` |
| Ad blocker | Checks what a page asks for against its lists, hides what is left of the ads, and keeps the lists current | `adblock/`; the part inside the page, `overrides/chrome/renderer/loafer/` |
| Cancelled certificates | Keeps Mozilla's two lists of them, checks their signatures, and has a site refused whose certificate, or an authority's behind it, is on one | `certs/`; the check itself, `overrides/net/cert/`; the copy on GitHub, `server/cancelled-certificates/` |
| Secure DNS | The names that skip it, and "Retry without private DNS" | `dns/` |
| Sync | The device's key, the paired devices, and merging what arrives | `sync/`; the meeting point, `server/sync/` |
| Export and import | A profile as one file, for another device | `data/` |
| Updates | Finds a new version, and on Windows installs it | `update/` |
| What's new | The release notes, and when to show them | `whats_new/` |
| Widevine | Asks before Google's DRM module is downloaded | `widevine/` |

### Three things worth knowing

- **A space is a label, not a container.** All tabs of a window are in
  Chromium's one tab strip. Each carries the number of its space, and the
  sidebar shows the ones that match.
- **A space's profile isn't a Chromium profile.** It is a separate store for
  cookies, site data and logins inside the same one. History, saved passwords,
  autofill and site settings are shared by all spaces. A tab can't change its
  store, so moving it to a space with another profile reopens it. A
  notification's id names the store it came from, so a press finds its way
  back.
- **Sync's page does the talking, the service decides.** The hidden page
  connects to the other device. The service holds the key, signs, checks the
  other side, and chooses what is sent and what is accepted.

## Where things are saved

| Where | What |
|---|---|
| **The profile** (`Preferences`) | Spaces, pins, folders and favourites; the ad blocker's switch and its choice for each site; sync's devices and what it sends |
| **The whole browser** (`Local State`) | Window look, theme and font, themes people made, shortcuts, how updates are checked for, the Widevine choice, names that skip secure DNS, the switch for cancelled certificates |
| **A folder beside them** (`Loafer Certificates`) | Mozilla's lists of cancelled certificates; switched off, they are deleted |
| **Chromium's session files** | The open tabs, each with its space and pin, so they come back after a restart |
| **Chromium's own files** | History, cookies, passwords, bookmarks |

With sync on, a device sends its spaces, favourites, settings, the sites you
blocked something on, the list of open tabs and the list of extensions.
History, and keeping the same tabs open everywhere, are off until chosen.
Cookies and passwords are never sent.

A private window has one space of its own, and nothing of it is saved.

## How it gets into Chromium

Everything above is new files, copied into Chromium's source as they are. What
connects them, such as putting the sidebar where the tab strip was, is a set of
small edits to Chromium's files. Those are written by the generators in
`scripts/lib/`, mostly `gen-shell.py`, and kept as patches in `patches/20-ui/`.
[DEVELOPING.md](DEVELOPING.md) explains why, and [patching.md](patching.md) how.

## Where to go next

| To | Read |
|---|---|
| Build it and change something | [DEVELOPING.md](DEVELOPING.md) |
| Change how something looks | [design.md](design.md) |
| Change a theme, or what a theme can choose | [themes.md](themes.md) |
| Check that it works | [testing.md](testing.md) |
| Know what Loafer sends, and to whom | [privacy.md](privacy.md) |
| Run a meeting point for sync | [sync-server.md](sync-server.md) |
| Read about the DRM module | [widevine.md](widevine.md) |
