# What's new in Loafer

Every version, newest first. Yours is in Settings, under About.

## 1.2.0 (2027-01-01)

### New

- **Just the article.** When a page has an article, a small book shows in the
  search bar. Press it, or F9, to read only the words and pictures, in your
  space's colours. Under Aa you pick the size, the width, or paper. Press the
  book again, or Esc, and you're back on the page.

### Better

- **Make Loafer harder to recognise.** Sites can tell browsers apart by how
  they draw a picture. Loafer can now change a few dots in what they read
  back, differently on every site and after every restart. It makes following
  you harder, not impossible. If drawings or photos look wrong on a site, turn
  it off there, in its site controls.
- **On Windows, the Settings window snaps.** Drag it to the side or the top of
  the screen and it takes half of it, or all of it, as your other windows do.
- **Notifications in every space.** Sites in a space with its own profile can
  show notifications now, once you allow them. Press one and the site opens
  with that space's logins, whichever space you are in.
- **Links you copy without tracking.** Many links carry extra parts that only
  say where you got them, such as utm_source and fbclid. When you copy a link,
  Loafer now leaves those out and tells you so. The rest of the link stays the
  same.
- **Extensions from other sites update.** An extension you got from its own
  site now updates from there, whatever you chose for the Chrome Web Store.
  And one the store calls malware is switched off for as long as it says so.
  Loafer tells you, and Settings says why.
- **More cancelled certificates are noticed.** A site's certificate is signed
  by an authority, which has a certificate too. Loafer now also keeps a site
  closed when the authority's was cancelled, with Mozilla's list for those, on
  your own computer.
- **Programs ask before you keep them.** When downloads are saved without
  asking where, a program waits for your answer if a page started it by
  itself, or if you first opened that site today. Keep it or delete it, above
  your spaces.
- **An old Loafer tells you.** Part of Loafer's protection comes in lists that
  stop counting after 70 days. When yours is two months old and a newer Loafer
  is out, a card above your spaces says so.
- **See how far a download is.** A download that takes longer than a second
  shows in a card above your spaces: how much is in, and how long it still
  takes. Point at it to pause or cancel. When it's done, you can open it from
  there.
- **Pins keep their letter.** In themes with letters, a pin keeps its own
  letter when its tab goes to another page. Point at it for an arrow back to
  the pin's page. The letter also follows the name you give a pin.
- **An imported file asks before it changes your privacy.** Another DNS
  server, another search engine, the ad blocker switched off: each is named
  before you import, with its own switch, off until you turn it on.

### Fixed

- **Only real sites in the sites you keep.** The list of sites that stay
  logged in when Loafer quits took endings such as co.uk, which kept every
  site under it. It now takes only a site, and whatever isn't one stays in the
  field.
- **The ad blocker can't close Loafer any more.** Damaged text in a page or in
  one of the ad blocker's lists could close the whole browser. Loafer now
  skips it and carries on.
- **The padlock tells the truth.** A page you opened after a certificate
  warning still showed a padlock in the sidebar. It shows a warning sign now,
  as the site controls did already.
- **A space keeps its logins to itself.** In a space with its own profile, a
  page opened from your history or from a file, a download you retry, and a
  tab a page opens after you have moved on all stay signed in as that space.
  An address typed in an empty space opens there, not in the one you emptied
  before it.
- **Some pages stay out of private windows.** Settings, extensions and a few
  other pages could be asked for in a private window by their loafer://
  address, and Loafer could close. They open in a normal window now, and
  extensions can't ask for them.
- **A site's own floating window asks first.** A playing video still pops out
  when you switch tabs. If a site wants to float a window of its own making
  instead, it asks you first.
- **Extensions only when you ask.** A page that sends an extension by itself
  no longer brings up the question to add it. The file waits in your
  downloads, and opening it there asks.
- **Small safety fixes.** Site controls close when the page goes to another
  site. Pasted code stays harmless. The tracker warning also shows on the
  first page you open. Retrying without private DNS counts for that one site.
  And files you import, or the ad blocker fetches, are checked more closely.
- **Sync: site searches and history.** Add, change or remove a site search and
  your other devices follow right away. Ones Loafer only noticed on sites you
  visited stay on this one. A page you remove from the history stays out, and
  pages from your other devices keep their titles.
- **Small things that looked wrong.** On Windows, a split keeps its round
  corners, a tab you drag out keeps its look, and only one line slides in with
  the top bar. In themes with hard shadows, these stay in the sidebar. And the
  last pages that said Chromium say Loafer.

## 1.1.2 (2026-12-28)

### Better

- **Sites with a cancelled certificate don't open.** A certificate proves a
  website is the real one. When it was stolen, for example, it gets cancelled.
  Loafer now knows which were, from Mozilla's list, and looks on your own
  computer, so nobody hears which site you open.
- **Safer pairing between your devices.** The six digits you compare when
  pairing two devices now protect you better against someone in between. Both
  devices need this version to pair. Devices you've paired already stay
  paired.
- **Widevine tells Google less.** When Loafer looks for a new Widevine, it no
  longer says how much memory you have, what processor, which version of your
  system, your language or when it last looked. Nor does it report how a
  download went.
- **Players and the theme picker fit every theme.** A player keeps its theme's
  own background when you point at it, and in Settings the ring round a theme
  follows the drawing's shape, for the mouse and the Tab key.

### Fixed

- **The ad blocker stops frames too.** Small pages from ad and tracking sites,
  built into the page you're on, could still load and see your IP address. The
  ad blocker now stops them as well.
- **Links that open another app.** On KDE, some of these links came back as a
  website that couldn't be reached. They now go to the app, and the empty
  window they opened in closes by itself.
- **A long site name shows whose site it is.** A name too long for the search
  bar now loses its start instead of its end, which is the part that says
  whose site you're on.
- **Small things that looked wrong.** Permission prompts are one colour on a
  space with a gradient, the chosen space's icon has its whole shadow, the
  offline dinosaur is always in your space's colours, and no bar across the
  window asks to continue where you left off, to be your default browser or,
  on Windows, to be pinned or open your PDFs.
- **Windows: Settings and Oxford.** The Settings window can be made larger or
  smaller by its edges and corners, moves by its top while you make a theme,
  and scrolls its list when it's small. In Oxford the line round the page is
  no longer doubled at the top left.
- **Sync keeps your order, and finds its way back.** Pairing two devices, or
  renaming a pin on one, no longer changes the order of the pins and folders
  on the other. And devices that sync through your server's relay find each
  other again when the connection drops after more than ten minutes.
- **Nothing to Google by itself.** A few things still asked Google when you
  used them: your location, a site that turns speech into text, and filling in
  a saved address. Loafer now stops anything it would send to Google itself,
  unless you switched on the Web Store or Widevine. Websites that use Google
  work as before.

## 1.1.1 (2026-12-26)

### Better

- **Profile icons that match your theme.** The profile's letter beside a
  space's name can be a circle, a tile, a ring or just the letter, in the
  profile's colour or the theme's. Each theme has its own, and you choose
  yours when you make a theme.
- **Drag past more than one space.** Dragging the sidebar with the mouse no
  longer stops at the next space: keep going for the one after it. At the
  window's left edge, hold still and the spaces keep coming.

### Fixed

- **Swiping past the last space or Downloads.** On Windows, a hard swipe past
  the last space could leave the sidebar standing half open, and one past
  Downloads made it jump twice. Both now give a little and settle.
- **Moving the Settings window.** In Oxford you could hardly take hold of the
  Settings window to move it. Its whole top works again, in every theme.
- **Swiping between spaces on a hidden sidebar.** On Windows, two-finger
  swipes on the sidebar that slides out from the edge could stop halfway or go
  the wrong way. They now follow your fingers, as they do when it's always
  shown.

## 1.1.0 (2026-12-26)

### New

- **Make your own theme.** Pick the colours, corners, lines, fonts and the
  look of each part, and see your sidebar change as you do. It's in Settings,
  under Look and feel: Make a theme. Export yours to a file to share it, or
  add one someone gave you.
- **Five new themes.** Oxford has serif names and thin lines, Slipper is round
  and soft, Plimsoll is handwriting on squared paper, Clog is loud, and Brogue
  is square and tight. Each comes in two looks. Turn one on for all of Loafer
  in Settings, under Look and feel, or for one space: click its name and pick
  a theme.
- **Report a problem.** Something wrong in Loafer? Type "report" in the
  command bar, or look in Settings, under About. It opens a form on GitHub
  with Loafer's version and your system filled in, for you to check and send.
  There's one for ideas too.

### Better

- **Linux: told when a new Loafer is out.** Installed Loafer from the Arch
  package on GitHub? A small card in the sidebar now says when there's a newer
  one, and opens its page. Loafer downloads nothing by itself. Settings, under
  About, has the switch.
- **More room in the sidebar.** The empty strip between the sidebar and the
  page is the sidebar's now, so names and titles get more room and the page
  stays where it was. Drag the sidebar's edge to resize it, as before.
- **Tidier space names.** A long space name now shrinks to fit before it is
  cut short, and a space's profile is a small circle with its first letter in
  its colour. Don't want the circle? Turn it off in Settings, under Profiles.
- **Top buttons on one line.** The menu, back and reload can sit beside the
  window buttons, which leaves more room for your tabs. Choose it in Settings,
  under Look and feel. It is the same in every space.

### Fixed

- **Window buttons on an empty page on Windows.** With the sidebar hidden and
  no page open, minimise, maximise and close couldn't be reached. Move the
  pointer to the top of the window and they slide out, as they do over a page.
- **Window buttons that don't flicker.** Close, minimise and maximise light up
  together, but blinked off as the pointer went from one to the next. They
  stay lit now.

## 1.0.1 (2026-12-24)

### Better

- **Catch up on the updates you skipped.** Skipped an update or two? What's
  new now shows everything since the version you last used, each feature
  marked with the version it came in. And from the menu, Earlier Releases
  lists every Loafer Release and what it brought.

### Fixed

- **Moving a page to a space on another profile.** Moving a page into a space
  signed in as another profile, from its menu or from a link's small window,
  could close Loafer a few seconds later. The page moves and stays open now,
  and Undo still brings back the very page.
- **The footer keeps your space in view.** With more spaces than fit in the
  footer, the one you were on could be cut off or out of sight. The footer now
  glides along to keep it in the middle.
- **Installing over a removed Loafer on Windows.** If an older Loafer's folder
  had been deleted by hand, the installer stopped with "unspecified error". It
  now installs as usual.
- **Swiping through spaces on Windows.** A two-finger swipe could be ignored,
  jump the wrong way or push on past the last space. Each swipe now moves you
  one space, smoothly, however quickly they follow each other.
- **Extension popups open promptly on Windows.** An extension's popup, a
  password manager's say, could open late or seem not to open at all while a
  page was busy. It now loads at full speed as soon as you click it.
- **Site icons in the command bar.** The ready-made site searches and the
  search engines showed a globe until you had visited them, and a site's icon
  only appeared after a restart. They have their own icons from the start now,
  and a site's icon shows the next time you open the bar.
- **No empty search in the command bar.** Typing a site's name or keyword also
  offered an empty "<Type search term>" row. Only the site is offered now, and
  Tab still searches it.

## 1.0.0 (2026-12-19)

### Better

- **Signed downloads for Windows.** Each Release now comes for Windows too, as
  an installer or a folder to unpack, signed so Windows can tell it's really
  from Loafer. From this version on, Loafer can find and install these updates
  by itself.

## 0.9.0 (2026-12-16)

### New

- **Moving in from another browser.** The quick start can now make Loafer your
  default browser, and bring over your bookmarks, history, search engines and
  autofill from Chrome, Edge, Brave, Vivaldi or Firefox. Your old bookmarks
  bar is pinned in your space as a folder, and Chrome's passwords come over
  from the file it exports. Settings' import finds those browsers too.
- **Loafer updates itself on Windows.** Loafer on Windows now looks for a
  newer version twice a day, downloads it, checks it was signed by Loafer, and
  installs it in the background. A card in the sidebar says when it's ready:
  restart, and your windows and tabs stay open. Settings > About lets you
  choose updates on request, or none.
- **The Windows installer shows how it's going.** Installing or updating
  Loafer on Windows now shows a small card with a bar and the step it's on,
  then how it ended: Loafer opens after a first install, and an update offers
  to open or restart it. Uninstalling asks with the same card, and keeps your
  spaces, tabs and settings unless you tick "Also delete them".
- **Links from other apps open in a small window.** A link you click in
  another app now opens in a small window of its own, with back and forward.
  "Open in" puts it in a space, the one you used last or any other from its
  arrow, and Ctrl+O does the same; or just close it. "New small window" in the
  command bar opens an empty one. You can turn it off in Settings, under Look
  and feel.

### Better

- **A closed folder keeps its open pages.** Closing a folder used to hide
  every pin in it but the page on screen. Pins that are still open now stay
  listed under it, so you can see what's open; the closed ones fold away.
- **Folder names get the whole row.** A folder's name now runs to the end of
  its row, as a tab's does. Its new subfolder and delete buttons appear over
  the end when you point at it.

### Fixed

- **The blocker on the first page.** The page Loafer opens with could show its
  ads and load its trackers, as they sometimes came before the blocker's lists
  were ready. That page now waits the moment it takes for them.
- **Dragging a tab into a space on another profile.** Dragging a tab into a
  space signed in as another profile, into its tabs or its pins, closed
  Loafer, or lost the pin. It reopens there now, as moving it from its menu
  does, and let go on the pins it's pinned.
- **Going to a page open in another space.** Opening a page that's already
  open in another space, from the command bar, now goes to that space with it,
  instead of showing the tab without its space.
- **Round corners on a tab dragged from the peek.** A tab dragged out of the
  sidebar while it peeked out had square corners, filled with the space's
  colour. They're round again.
- **Dragging tabs out of the sidebar on Windows.** On Windows, a tab dragged
  onto the page and back to the sidebar opened in a new window, and the window
  stood still while you dragged, so splitting a tab beside the page showed
  nowhere for it to go. The tab now lands back in the sidebar, and the split
  shows where it will open.
- **A pin's page comes back to its pin.** Reopening a pinned tab's closed page
  with Ctrl+Shift+T brought it back as an ordinary tab in Today, in whichever
  space was on screen. It now comes back on its pin, in its own space, with
  its name. Tabs closed from the sidebar can be reopened too.
- **Links open in spaces with their own profile.** In a space with a profile
  of its own, some links that a page opens in a new tab left that tab blank,
  on about:blank. They now open their page.

---

The versions below are from before Loafer was public. Their notes were written
for developers, and their `LOAF-n` numbers are issues in the maintainer's own
tracker.

## 0.8 — Ads blocked, spaces with their own logins (2026-10-30)

Everything since 0.7 (2026-10-21), on **Chromium 156.0.8078.47**, the
upgrade from 155 landing with it. What's new has the plain-words notes; this
is the developer's record.

- **Ads and trackers blocked, built in** (LOAF-381, LOAF-383, LOAF-384, LOAF-385): Brave's
  adblock-rust through Chromium's own crate tool; EasyList, EasyPrivacy and
  uBlock Origin's filters and quick fixes, kept current from their own hosts
  (off / on request / automatic); request blocking, element hiding and uBO's
  scriptlets; a row in site controls, a switch in Settings > Privacy.
- **Spaces with their own logins** (LOAF-301): a space can have a profile of its
  own, its own cookies and site data, and tabs stay in their space's
  storage whichever way they open; Settings > Profiles.
- **Videos** (LOAF-388 to LOAF-390): pop a video out yourself with a button on it,
  Alt+P or "pip"; "Bring it back" in the page while it's out; a video going
  home with its tab doesn't pop out on the way.
- **Screenshots** (LOAF-395): Ctrl+Shift+S takes the page as shown, the command bar
  the whole page too; saved and copied, a private window's only copied.
- **Tabs on demand** (LOAF-401): unload a tab, the other tabs or a space, from the
  sidebar and the command bar.
- **The hidden sidebar** (LOAF-404, LOAF-391, LOAF-359): out with no delay in a window, and on a
  leftward exit past the window's edge, as Zen's; over a moved tab's picture.
- **Windows and tabs** (LOAF-376, LOAF-378, LOAF-379, LOAF-382, LOAF-386): a tab opened behind
  lights where it went; the sidebar shown or hidden per window; a closed
  shared window hands its tabs over live; a borrowed tab goes home to the
  window showing its picture; the lower sidebar is no longer a title bar.
- **Sidebar and command bar** (LOAF-357, LOAF-387, LOAF-399, LOAF-327, LOAF-347, LOAF-402, LOAF-329):
  favourites fill the width and drag into place; pins at full strength; the
  bar's first paint in the space's colours, Esc stepping back, → taking the
  grey completion; a ⋯ side menu staying open under a resting pointer.
- **Settings** (LOAF-405, LOAF-407, LOAF-408): Shortcuts in groups with chips; opens in the
  space's colours; its own key closes it.
- **Secure DNS** (LOAF-360): one address query's server failure no longer fails
  the lookup (Quad9's AAAA for `*.plex.direct`), so Plex connects directly.
- **Reduced motion everywhere** (LOAF-328).
- **Developer-only:** a memory soak (LOAF-234); the upgrade's automatic fixes'
  shared time budget (LOAF-374); checks fixed or sharpened (LOAF-398, LOAF-400, LOAF-403,
  LOAF-406); the build errors and checks Chromium 156 brought.

## 0.7 — A sidebar that moves (2026-10-21)

Everything since 0.6.2 (2026-10-19), on **Chromium 155.0.8059.84**. What's
new has the plain-words notes; this is the developer's record.

- **Motion, one set of timings** (LOAF-331): `loafer_motion.css`/`.js` and
  `loafer::motion` share the durations and easings; `motion()` is the one
  helper. Reduced motion is honoured, and `--loafer-no-animations` /
  `--loafer-motion-scale` stop or slow everything for the checks.
- **A sidebar that moves** (LOAF-332 to LOAF-338, LOAF-350, LOAF-351): rows slide when
  they're reordered, opened or closed; a dragged row lifts, in the sidebar and
  as the browser's own ghost in a real window; the footer's drop follows the
  pointer and a space swipe.
- **Spaces, tabs and pages ease** (LOAF-339 to LOAF-345, LOAF-349): the command bar and
  site controls ease in, prompts grow from where they point, the window and
  the sidebar blend between spaces' colours, tabs cross-fade, the sidebar
  slides out of the way, and swiping back and forward slides the page with
  the last one beneath.
- **Dragging rows** (LOAF-352, LOAF-354): a pin dragged into Today shows where it
  lands and lands there; where any row lands is one look everywhere, a gap
  with a rounded line in the space's colour.
- **A full sidebar scrolls as one list** (LOAF-355): pins, the divider and Today
  in one scroller; rows never squash; the divider and New Tab stick;
  dragging near an edge scrolls; the tab on screen is scrolled into view.
  `verify-sidebar-overflow.mjs` checks it.
- **One font** (LOAF-326): Open Sans, bundled, everywhere Loafer draws text, with a
  choice in Settings; the design guide's type section (LOAF-323).
- **Lighter on memory** (LOAF-230): no hidden omnibox popups in Loafer's windows;
  `measure-memory.mjs` reads each process's own memory beside PSS.
- **Fixes:** the rounded corners resize where they're drawn (LOAF-353); back from
  Downloads with the space's own icon (LOAF-348); the peek lets go when the
  pointer leaves into another app (LOAF-346); a download put back is a file
  again at once (LOAF-321); "New private window" in the desktop entry (LOAF-325).
- **Developer-only:** test launches never ask KWallet (LOAF-324); the nightly
  upgrade starts from GitHub's main (LOAF-319); a watch for the Dev build's
  passkey DCHECK (LOAF-317); README screenshots retaken in Open Sans (LOAF-318).

## 0.6 — Settings everywhere, history in the command bar and DevTools in your colours (2026-10-19)

Everything since 0.5 (2026-10-16), on **Chromium 155.0.8059.79**, the
upgrade to 155.0.8059.84 landing with it. What's new has the plain-words
notes; this is the developer's record.

- **Loafer's Settings, finished** (LOAF-272, LOAF-273, LOAF-215). Clear
  browsing data as Loafer's own dialog; search engines and site searches as
  two lists; an Autofill group (addresses, passwords, cards and IBANs,
  LOAF-286); import from another browser; certificates and the proxy from
  Privacy; security keys (LOAF-287); a switch to keep running in the
  background (LOAF-288); pages to open at startup. Every way into settings,
  loafer://settings included, opens Loafer's window, and settings a policy
  sets are shown locked. Fixes: no text selection on a drag (LOAF-284),
  dropdowns in the space's colours (LOAF-293), the spelling list says why a
  word isn't added (LOAF-289), and "Block third-party cookies" blocks them
  again (LOAF-277).
- **@settings in the command bar** (LOAF-315): find a setting, open Settings
  on it, or flip a switch with Space without leaving the bar.
- **History in the command bar** (LOAF-283, LOAF-312): Ctrl+H searches it,
  latest first; loafer://history is Loafer's own page, by day or by site.
  The sidebar's history sheet came and went in this version.
- **Permissions Loafer took back** (LOAF-290), shown in the ⋯ menu and Site
  settings, to allow again.
- **The ⋯ menu is Loafer's own** (LOAF-316, LOAF-171): everything Chromium's
  menu had, no "More…", no Cast; one live key per command.
- **Drag a download into a folder** (LOAF-314): a finished download's row
  drags its file out, to copy or move; a moved one says "Moved", watched
  for a minute after the drop as Dolphin asks after it.
  `verify-download-drag.mjs` drags it for real on a nested KWin.
- **DevTools in Loafer's look** (LOAF-292, LOAF-295, LOAF-300): docked as cards
  in the space's colours, one chip naming the open panel, device mode as a
  card of its own.
- **Chromium's pages in the space's colours** (LOAF-303, LOAF-304, LOAF-306,
  LOAF-307, LOAF-308): flags, version and five more, error pages,
  certificate warnings, the crashed page and the offline game, following a
  move to another space.
- **Icons are Lucide's** (LOAF-294): all 50 hand-drawn icons replaced,
  generated by `gen-space-icons.py`; a rule in CONTRIBUTING.md to look there first.
- **Fixes:** the peek slides away after a tab is closed from it, or with the
  pointer on a link (LOAF-298); no pale sliver beside it at fractional scales
  (LOAF-313); prompts take clicks with a video popped out (LOAF-297); pages
  that crashed Loafer or are dead are blocked, and newtab is Loafer's
  (LOAF-302); no secure-connection dialog over a page that can't load
  (LOAF-305); extension popups rounded (LOAF-299); only the downloads button
  lit while its sheet is open (LOAF-311).
- **The README catches up** (LOAF-318), its screenshots taken by Spectacle on
  a nested KWin.

## 0.5 — Loafer's own Settings, a quick start and What's new (2026-10-16)

Everything since 0.4.x's last entry (2026-10-09), on **Chromium
155.0.8059.79**. From 0.5 on, each Release's plain-words notes are
What's new's (LOAF-279); this file stays the developer's record.

- **What's new** (LOAF-279). After an update the first window's sidebar
  shows a card for a few minutes; clicked, the notes open as pages, as the
  quick start does: a page per new feature, then what got better, what was
  fixed and what changed in Chromium. ⋯ > What's new and Settings > About
  open them again. Chromium's own "Chrome was updated" toast is gone
  (LOAF-280).
- **Release notes kept right per release** (LOAF-281). The Release chain
  tags each Release, checks every issue it ships has a note, drafts the
  missing ones for the maintainer's approval before building,
  stamps the shipped notes and sets "Released in" on the issues.
- **A quick start the first time Loafer opens** (LOAF-181): ten steps in the
  command bar's popup, the first making the first space with you.
- **Loafer's own Settings, step by step** (LOAF-215).
  - The small switches from Chromium's page (LOAF-269): secure connections,
    Do Not Track, preloading, the graphics card, light or dark pages,
    accessibility, the default browser, resetting settings.
  - Languages, spell check and text size (LOAF-270), with spell-check
    dictionaries from the system's Hunspell packages, as Arch's Firefox.
  - Site settings (LOAF-271): every permission's default and exceptions,
    all sites and a page per site, third-party cookies, zoom per site,
    email links and PDFs; the site controls lead there.
  - The colour of a new window, edited as a space is (LOAF-276); subpages'
    back arrow inside the panel (LOAF-265); search keeps hidden rows hidden.
- **A loading line** in the margin above the page (LOAF-278): a pill that
  pops in while the page loads, its glint looping.
- **Pop-up windows in Loafer's look** (LOAF-268), in the colours of the space
  they came from, with a slim bar; one that closes itself goes (LOAF-256).
- **Chromium's pages in Loafer's look**: history, bookmarks, settings, the
  PDF viewer and print preview in the space's colours (LOAF-253, LOAF-259:
  no Save to Google Drive); the autofill drop-down readable on any space
  (LOAF-251).
- **Unloading tabs no one is looking at**, all off by default (LOAF-233,
  LOAF-248), and a repeatable memory measurement (LOAF-231).
- **A slider for the margin around the page** (LOAF-250).
- **The command bar**: a site offered once (LOAF-222), grey completion only
  while the field holds what was typed (LOAF-249).
- **The media player is a stack** (LOAF-223): every playing tab gets its
  strip.
- **Retry without private DNS** from the error page (LOAF-9).
- **No Google links** in autofill settings (LOAF-266).
- **Build and upgrades**: upgrades ask for ✅ before they build
  (LOAF-229); dated upgrade logs (LOAF-226); ccache for Chromium's module
  compiles (LOAF-218); a Monitoring status and watches re-run on each
  upgrade (LOAF-177); landings delete the build they replaced and say how
  far they got (LOAF-155, LOAF-245); the Release chain builds into the idle
  Release dir (LOAF-263); the Dev build on its own profile (LOAF-274); overrides
  deleted from the repo leave the tree too (LOAF-267); the full suite timed
  per section, and run only for big changes.

## 0.4.x — since 0.4.0 (2026-10-01 to 2026-10-02)

Builds after 0.4.0 count up from it (0.4.1 and later). The Chromium
upgrade queued for the night of 2026-10-02 moves them to **Chromium
154.0.8037.92** (LOAF-194).

- **Sound on a tab's row** (LOAF-212).
  - A tab playing sound shows the media player's moving bars on its row.
  - Hovered, they become a speaker that mutes the tab; muted, it shows a
    slashed speaker until unmuted.
  - The tab's menu has "Mute tab" and "Unmute tab". Open pins and split
    halves get it too.
- **The peek comes out with its content, at once** (LOAF-207).
  - With music playing, a peek could slide out as an empty coloured card
    for a second or two. The hidden sidebar's page is now kept drawn out
    of sight, its animations paused, so a peek shows it straight away.
  - The peek stays out while the pointer is on it, even with a busy page,
    and when the pointer is pushed past the window's left edge.
- **The peek slides in from the window's edge** (LOAF-214), its shadow with
  it, inside the window's rounded corners. It used to come out of a line
  inside the window, its shadow cut there.
- **The media player stays through a track change** (LOAF-213) instead of
  vanishing until the next song starts.
- **Gradient spaces: menus in the gradient behind them** (LOAF-216). The
  sidebar's menus, the site-controls panel, the command bar and Chromium's
  own menus and dialogs take the gradient's colour where they open, not one
  colour for the whole space.
- **Fix:** "Back to tab" in picture-in-picture, a page's own focus
  request and a notification bring the tab's space on screen with the tab
  (LOAF-217).
- **Build and checks:** the suite has about 1450 checks. Test browsers
  never reach Google's Web Store, and every one that plays media is silent.
- **The Arch package is named after Loafer's version** (LOAF-220):
  `loafer-0.4.12-1`, not `loafer-154.0.8037.57-5`, with the Chromium version
  and commit in its description. pacman ranks it below the old naming, so the
  first one installs as a "downgrade", once.
- **Fix:** a pin dragged to another space and let go while that space was
  still sliding in was removed instead of dropped
  (LOAF-228). The drop now waits for the
  space to land and goes where the pointer is.
- **A row's text gets the room** (LOAF-227). Tab, pin
  and download rows no longer keep space for buttons that only show on
  hover: the title runs to the row's edge, and on hover the buttons float
  over its end while the text fades out beneath them.
- **↻ is Stop while the page loads** (LOAF-225). The reload
  button turns into an × while the page on screen is loading; pressed, the
  load stops, and once the page is done it's ↻ again. Too narrow for it,
  the ⋯ menu has Stop the same way.
- **Fix:** a new window opened with the sidebar hidden no longer flashes
  for one frame without its peek card, and a private one no longer flashes
  mauve (LOAF-211). It showed on
  Release builds, which draw the first frame sooner, and blocked every
  upgrade's checks.
- **The README catches up** (LOAF-221):
  split view, what's playing, picture-in-picture, downloads, private
  windows and the Settings window in the tour, the current keys, and every
  screenshot retaken on this build.

## 0.4 — Your data, now playing and extension access (2026-10-01)

Everything since 0.3, on the same **Chromium 154.0.8037.57**.

- **Take Loafer to another device** (LOAF-157, LOAF-210). Settings > Your
  data exports one file you move yourself: no cloud, no account.
  - In it: spaces, folders, pins and favourites, Loafer's settings and
    shortcuts, search engines and site searches, the site settings you set,
    the extension list and, if chosen, history. Never passwords or login
    cookies.
  - Locked with a password by default: scrypt and AES-256-GCM, so the file
    can't be read or changed unnoticed without it. "Suggest one" makes a
    strong password.
  - Import shows what's in the file first, then merges it (spaces by name,
    pins by address) or replaces this profile's spaces with it.
  - The other device's Web Store extensions wait under Settings >
    Extensions > "From your other device", each with Install (its store
    page) and ×. An installed one leaves the list by itself.
- **What's playing, at the bottom of the sidebar** (LOAF-206).
  - Music or a video playing in another tab shows as a small player with
    the tab's icon, the title and sound bars.
  - Hovered, it opens up: play and pause, previous and next, a scrub bar,
    and picture-in-picture for a video.
  - A click opens the playing tab, in its own space. The player stays while
    paused, and hides on the playing tab itself.
- **Extensions choose where they run** (LOAF-94, LOAF-199).
  - The site-controls panel lists each extension that wants the page's
    site, with Chrome's choices: ask on every visit, always on this site,
    on all sites. A held-back one that wants the page gets Allow.
  - The install prompt asks where a new extension may run.
  - Settings > Extensions > Sites lists the sites each one may use.
  - Third-party cookies can be allowed on one site from its site-controls
    panel. They stay blocked everywhere else.
- **Extensions' own pages and dialogs** (LOAF-201 to LOAF-203).
  - Embedded options open over the extension's details in the Settings
    window, never on chrome://extensions.
  - Extension options from Settings no longer abort the browser.
  - Extension dialogs open below the search bar, not off the screen's
    left edge.
- **Shadows** (LOAF-204, LOAF-205). The browser window, the Settings window
  and the peeking sidebar cast a real shadow, square and gone when
  maximised or fullscreen.
- **The space's colours in more places** (LOAF-198). The camera and
  microphone preview, the screen-share picker and the media controls take
  the space's colours, not the desktop theme's.
- **The command bar** (LOAF-200, LOAF-208).
  - A site is one row: its name, its address and "Tab to search". Enter
    opens the site, Tab searches it.
  - `@tabs` to a tab in another space switches to that space too.
- **Fixes:**
  - A new window opens on the space of the window used last, even right
    after a space switch (LOAF-173).
  - A private window opened while the sidebar is hidden peeks with its card
    drawn from the first frame, not all grey (LOAF-172).
- **Build and checks:**
  - Test browsers that play media are silent (`--disable-audio-output`).
  - The suite has about 1420 checks.

## 0.3 — Settings, downloads and site search (2026-09-30)

Everything since 0.2, on the same **Chromium 154.0.8037.57**.

- **Loafer's own Settings** (LOAF-190
  to LOAF-193). Ctrl+, or ⋯ >
  Settings opens a window of its own, drawn by the page in the space's
  colours, with no frame.
  - Groups: Look and feel, Search, Privacy, Downloads, Shortcuts, On
    startup, Extensions and About Loafer.
  - The settings people change most use Chromium's own handlers: the
    search engine, the download folder, secure DNS and cookies.
  - Extensions, with each one's details, its switches and developer
    mode, open there from the site-controls panel.
  - Chromium's settings page no longer carries Loafer's blocks.
  - "Show Chromium's toolbar" and Alt+T are gone from the defaults.
- **The downloads sheet** (LOAF-83).
  - Downloads live in a sheet left of the first space, opened by the
    footer's button, Ctrl+J or a swipe past the first space.
  - While a download runs, the button shows a filling ring. Once one
    finishes with the sheet shut, it shows a dot.
  - Chromium's download bubble never shows.
- **Site search in the command bar**
  (LOAF-16).
  - Typing a site's name or keyword offers "Search YouTube" and the like,
    and Tab searches that site. Thirty sites come ready-made, each
    searched on its own site.
  - `@tabs`, `@history` and `@spaces` search open tabs, history and
    spaces.
  - Search suggestions have a switch in Settings > Search, off by default.
- **Clear on quit** (LOAF-69), opt-in
  in Settings > Privacy. Loafer deletes cookies and site data when it
  quits, except for the sites you keep: from their site-controls panel or
  a list in Settings. Tabs and history stay, and a crash or an update's
  restart clears nothing.
- **Extensions from a `.crx` link**
  (LOAF-93).
  - One from the Chrome Web Store asks how the store may be used first,
    while it's off.
  - One from another site installs after the usual prompt, which says
    it isn't from the store.
- **Arc for Windows' keys** are the defaults
  (LOAF-186).
  - Ctrl+S shows and hides the sidebar; on a page with its own Ctrl+S, a
    second press within half a second is the sidebar's.
  - Ctrl+Alt+arrows move through spaces and tabs, Alt+1..9 picks a space.
  - Ctrl+D pins the tab, Ctrl+Shift+K clears the space.
- **Back on a tab opened from a link**
  (LOAF-184,
  LOAF-185).
  - On its first page, back closes the tab and shows the tab it came
    from.
  - The arrows are dimmed only when they'd do nothing.
- **Smaller things:**
  - A breakout window's colour and text are chosen in its own editor,
    and kept for the next ones
    (LOAF-127).
  - Drag a split's divider to the edge and the split ends, both tabs
    kept (LOAF-187).
  - Picture-in-picture's controls hide sooner, and its dead captions
    button is gone (LOAF-182).
- **Fixes:**
  - Chromium's dialogs and menus always take the space's colours. With
    the old "Colour the window too" off, they took the desktop's accent
    instead. The switch is gone
    (LOAF-195).
  - Dialogs open just below the page's top edge. They used to open under
    the toolbar Loafer doesn't have, off the top of the screen on Wayland
    (LOAF-93).
  - The Linux installer's build names `loafer`, so an official build
    passes gn gen again (LOAF-179).
- **Build and checks:**
  - While working, only the verifiers for what changed run. The full
    suite runs before a Release and for shared code.
  - The suite has about 1270 checks.

## 0.2 — Split view and picture-in-picture (2026-09-28)

Everything since 0.1, on the same **Chromium 154.0.8037.57**.

- **Split view** (LOAF-110 to
  LOAF-115). Two pages side by side,
  or one above the other, as two cards in the margin. How to start one:
  - Alt+Shift+N opens the command bar, and the split happens once
    something is chosen;
  - or drag a tab or pin onto the page's edge, where the drop target is
    the sidebar's own drop slot.

  In the sidebar a split is one pill, its halves side by side and both lit
  while it shows. It moves as one, including to a space. Its menu swaps,
  stacks and separates it, and a tab dropped on a half replaces it. It
  stays whole through other windows, tidy-up, Clear, a restart and a crash.
- **Picture-in-picture** (LOAF-116).
  - A playing video pops out into a small window when you switch tab or
    space, with no prompt, and comes back when you return.
  - Two switches in Settings > Appearance: this one on, and "Also pop out
    when Loafer is minimised" off.
  - The window has rounded corners and bigger controls on dark glass.
  - Resizing it keeps the video's shape on Wayland.
- **Private windows** (LOAF-140).
  Ctrl+Shift+N opens a window with one black "Private" space. It has no
  favourites or pins, and nothing of it is kept: not after a crash, and
  not in the normal profile.
- **Loafer's own names** (LOAF-179,
  LOAF-180).
  - Its processes are named `loafer`, not `chrome`, and the package
    installs `/opt/loafer/loafer`.
  - The desktop knows it as `shoes.alec.Loafer`, not
    `org.chromium.Chromium`: in systemd's scope, the portals and a hidden
    desktop entry. The default-browser setting stays where it was.
  - Crash reports stay in `~/.config/loafer` instead of a Chromium's
    folder.
- **Fixes:**
  - A page's "Skip to content" link no longer shows when the sidebar hides
    with the focus in it (LOAF-174).
  - Both resize handles have a 48 px grip in a selected row's colour
    (LOAF-175).
- **Build and checks:**
  - A verifier can no longer wait forever on one DevTools reply
    (LOAF-169).
  - A Dev build is never packaged, and a package is never overwritten
    unasked (LOAF-167).
  - The suite has about 1030 checks, one of them on a real, nested KWin.

## 0.1 — Everything so far (2026-09-27)

The first numbered version. It covers everything built from 29 August to 27
September 2026, on **Chromium 154.0.8037.57**.

- **Chromium, degoogled.** ungoogled-chromium's patches, so the Google
  integration is removed rather than switched off, and a check that nothing
  talks to Google (LOAF-164). Also:
  - DNS over HTTPS to Quad9 in secure mode;
  - no Safe Browsing lookups, crash or usage reporting, or preloading.
- **Branding and loafer://.** Loafer's name and icon, and `loafer://` for
  internal pages (M1).
- **The Loafer shell** (M3):
  - the sidebar, with spaces, pins, folders and favourites;
  - the command bar in place of an address bar;
  - the peek of a hidden sidebar, the resizable sidebar, and drag between
    spaces;
  - shared windows (one list of tabs), and tabs dragged out into windows of
    their own;
  - site controls and permission prompts under the search bar;
  - Settings' Shortcuts page.
- **The sidebar redesign.** Zen-style layout, space icons, a colour sheet
  with gradients, swiping between spaces, and every popup in the space's
  colours with the sidebar's text
  (LOAF-166).
- **Choices before Google.**
  - The Chrome Web Store: off, on request or automatic
    (LOAF-91).
  - Widevine for DRM streaming (LOAF-8,
    LOAF-168): off, on request or
    automatic. A site that needs it asks, and Loafer says when an old module
    may be why protected content won't play. The module is never shipped.
- **Automatic upgrades** against Chromium stable (M6): the check, the
  upgrade, automatic fixes for patches that no longer apply, Dev and Release
  builds, and the maintainer's approval before landing
  (LOAF-19).
- **Packaging and licence.** An Arch package for other machines
  (LOAF-156), and Loafer's own code
  under MPL-2.0.
- **The check suite.** About 880 end-to-end checks on throwaway profiles,
  with a clean exit required of every browser they start
  (LOAF-165).
