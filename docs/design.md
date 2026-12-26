# Designing Loafer's UI

How Loafer looks, and how a change to it gets made. Everything here is
already in the code. This guide gathers it and points at where each rule
lives, so the code stays the source of truth: change a value there, then
here. (LOAF-323)

## The process

- **A mockup, approved before any UI code.** Anything visible -- a new
  piece of UI or a change to one -- starts as a plain HTML mockup, iterated
  in minutes. Show **options side by side** (A/B/C). Only the version the
  maintainer approves becomes the WebUI page, and its C++ is written against
  a design that already exists (docs/milestone-3.md, "Prototype-first
  rule"). The picks are recorded in the code's comments (pick B4d in
  gen-devtools.py, for example).
- **The plan before the code.** The change is written up in its issue first
  and the maintainer agrees before code is written. An issue that is mainly
  visual gets the `look` flag.
- **Icons are Lucide's**, and their picks are shown too (see Icons).
- **A visual rule gets a check.** Most of what follows is guarded by a
  verifier reading real pixels (window dumps via `--ozone-dump-file`,
  `scripts/lib/png.mjs`) or real bounds (UI DevTools). When a look is fixed,
  extend the verifier so it can't come back. Each section names its guards.

## Colour: the space is the panel

Every surface takes its colours from the space on screen: its colour, an
optional second colour for a gradient, and its text ("auto", "light" or
"dark"). Nothing is Chromium's grey or Material's blue.

- **Text.** "auto" gives dark text (`#0E1621`) once the colour's luminance
  is above 0.45, so mid colours get white. On a gradient whose
  ends fall either side of 0.45, auto picks whichever text has the better
  worst-case contrast. "light" and "dark" force it (`darkText()` in
  loafer_space_colors.ts; `SidebarDarkText()` in spaces_service.cc). The
  colour sheet warns below 2.1:1 and its fix aims for 3:1.
- **Shades are white laid over the colour, never the colour pushed towards
  black** (LOAF-76, "Zen surfaces"). The tokens, set by `spaceShades()`:

  | Token | Dark space | Light space | Use |
  |---|---|---|---|
  | `--pill` | white .16 | white .72 | selected row, current choice |
  | `--hover` | white .07 | white .26 | hover |
  | `--field` | white .08 | white .34 | inputs, secondary buttons, cards |
  | `--line` | white .14 | black .14 | borders, separators |
  | `--text-dim` | text at 62% | text at 62% | secondary text |

  **Near white, the glow can't show** (LOAF-356, 2026-10-30): on a
  space whose every channel is 240 or more (either end of a gradient) --
  by channel, not brightness, as a bright lemon yellow still has blue to
  lift -- `--field` is #0E1621 at .06, `--hover` at .05, and `--pill` a
  solid white card with Zen's shadow, `--lift` `0 1px 3px rgba(0,0,0,.18),
  0 0 0 .5px rgba(0,0,0,.10)` (`nearWhite()`). Natively the pill is the
  dark tint at .09 too, as a native menu draws no shadow (`GlowShades()`).

  The same derivation exists natively in `AddLoaferSpaceColorMixer`
  (loafer_space_color_mixer.cc) for menus, dialogs, buttons, fields, tables,
  the infobar and the find bar. Loafer's pages have **one copy**,
  `spaceShades()` in chrome://resources' `loafer_space_colors.js`
  (LOAF-588); `verify-space-colors.mjs` feeds it and the native one the same
  spaces and compares them, so change both together. Natively, a page's
  second-line text is the text at 70%.
- **Gradients.** The window paints both colours at 165°. A floating surface
  (menu, Undo bar, dragged row) paints the same gradient with
  `background-attachment: fixed`, so it shows the slice it lies over
  (`--surface`, LOAF-216). A native menu or dialog takes the gradient's
  colour where it opens (a `GetColorProviderKey` hook, gen-shell.py).
- **Pages.** Loafer's own pages, and Chromium's WebUI through
  `PageColorProvider()`, are the space **7% towards black**, except the
  Settings window, which is the space itself. On a gradient a page paints
  both ends, its fields and pills turn into overlays, and its menus and
  dialogs stay solid (`PageGradientCss`, page_colors.cc). Error pages,
  warnings and the crashed page take `--loafer-*` variables set by the
  browser (gen-error-page.py).
- **The empty window** is the space lightened 25% towards white
  (`kLoaferEmptyPageLighten`). A private window is `#000000`; a breakout
  window starts at `#1e2b4a`.
- **Buttons.** The main one is a solid pill in the text colour with the
  space's colour on it; the others are `--field`.
- **Contrast floor.** Text, links and buttons are at least 3:1. The
  sidebar's own text on a mid colour is a known ~3:1, taken on purpose
  (LOAF-166).

Guards: verify-window-colour, verify-webui-colors, verify-page-colors,
verify-error-page, verify-popup-text, verify-autofill-popup,
verify-commandbar (gradient ends), verify-devtools.

## Space and corners

- **The page is a card in a margin.**
  - The margin is 14 px by default, 4–24 in Settings (step 2), and 0 in
    fullscreen (`kDefaultContentMargin`, shell_prefs.h). It is at the top,
    the right and the bottom; at the left the sidebar itself reaches the page
    (LOAF-597), and only with the sidebar hidden is the margin there too.
  - The page's corners are **10 px** (`ContentCornerRadius()`). The window's
    are the page's plus the margin, and square when maximised, tiled or
    fullscreen.
  - A split's gap equals the margin, and is its divider.
- **Radii in the UI** come from one shared sheet, `loafer_tokens.css` in
  chrome://resources (LOAF-586), never written into a page:
  - **10 px** for rows, folders, cards in the sidebar and menus
    (`--loafer-radius-md`);
  - **11 px** for the URL chip and favourites (`--loafer-radius-field`);
  - **8 px** for 30 px buttons (`--loafer-radius-button`);
  - **7 px** for small buttons and menu items (`--loafer-radius-sm`);
  - **12 px** for the Settings window and its cards (`--loafer-radius-lg`);
  - 6 px for chips and a field inside a row (`--loafer-radius-xs`), 5 px
    for a site's icon in a row (`--loafer-radius-icon`).

  Each is its size times `--loafer-corners` (1), which a theme can set
  (LOAF-585); a rare size with no name scales the same way where it is.
  Round things -- dots, knobs, the drop line -- and the thin bars' 1-2 px
  ends are written as they are. The peek's corners follow the page's own
  (`--loafer-radius-page`), which doesn't scale until the native card does.
- **Type, lines and shadows** come from the same sheet (LOAF-587):
  - Text is 10, 11, 11.5, 12, 12.5, 13, 14, 15 or 16 px, named by what it
    is mostly for (`--loafer-text-row` is 13), times `--loafer-text-scale`
    (1). A rare size scales where it is. A letter or symbol drawn as a
    picture -- a site's initial, an emoji -- keeps its own size: it fits
    its box.
  - Headings -- the space's name, a sheet's, dialog's or page's title -- are
    in `--loafer-heading-font`, which is the interface font.
  - A line that separates or outlines is `--loafer-line-width` (1 px).
    Marks that say something (the focus ring, what's chosen, a wrong entry,
    a swatch's edge) are written as they are, so no theme can hide them.
  - Every soft shadow is a `--loafer-shadow-*`, its darkness times
    `--loafer-shadows` (1; 0 is none). A white space's lift keeps its hair
    edge, which is what shows the pill there.
- **The sidebar's rows** are 38 px high (tabs, folders, New tab),
  favourites 44, downloads 46 at least, buttons 30×30 and small ones 24–26.
- **Where a dragged row lands** is one look everywhere (LOAF-354): a 14 px
  gap with a 4 px fully rounded line across it, at the row's depth, in
  `--drop-line`, the space sheet's scrollbar's shade (`--field`) -- in Today,
  the pinned area and inside a folder, which lights up in that shade
  when dropped into. No dashed outlines; while a drag is on,
  the pinned area is tinted 6 %. Placement still counts Today's gap as a
  full row, so the tab under the pointer stays put.
- **A full sidebar** (LOAF-355): the pins, the divider and Today are one
  scroller (`.lists`); rows never shrink, they run on past the bottom. Scrolled
  past the pins, the divider and New Tab stick at the top, in `--surface`.
  A 22 px fade at an edge with more beyond it (not under the stuck ones).
  The scrollbar is the shared one, 5 px wide between the rows and the resize
  handle, its gutter kept, so rows line up with the search bar either way; in
  a theme with lined rows, which run nearly to the page, the rows give way. Dragging
  within 32 px of an edge scrolls; the tab on screen is scrolled into view
  when it changes; a space switched to starts at its top.
- **Favourites** (LOAF-357): at most two rows, each filling the width -- 1,
  2 or 3 in one row, then two, the top never shorter (4 is 2 + 2 ... 8 is
  4 + 4). More than eight: seven and "+N", which opens the rest in a card
  drawn as the menus are. Dragged, the others make room, its place a plain
  tile in `--field`, the tile lifted as a dragged tab is.
- **Players** fold when the pins and tabs would be left fewer than five
  rows (LOAF-357): two or more become one strip, their icons stacked and
  "3 playing"; hovered, their strips show above it.
  - The body has 10/12 px padding with an 8 px gap.
  - Text is 13 px `Segoe UI, system-ui`; menu items 12.5 px.
- **The sidebar's width** is 150–500 px, and 14 more up to the page
  (`kLoaferPageRoom`, LOAF-597); a double-click resets it to 240 + 14. The
  room is the same whatever the page's margin is, and the width that is saved
  leaves it out. Below 190, ← → ↻ move into ⋯ (a container query).
  - Its text and buttons end 12 px before the page, with lined rows 4 px.
  - What fills a bar across it, a banner, runs to the page, or to the line
    round it.
- **The resize handle** lies on the sidebar's last 12 px; on its last 6 while
  a list, the downloads or an editor in it scrolls, the scrollbar beside it.
- **The peek** is a card inset by the margin, reaching 1 px past the page to
  cover its corners (`border-radius: 11px 10px 10px 11px`). In F11 it is
  flush with the screen, square on that side. In a theme with a line round
  the page the card has that line too, on the page's own: it reaches past the
  page by the line's width instead of 1 px (LOAF-597). A theme's hard shadow
  takes the soft one's place, moved down and right as its tiles' are.
- **Fixed sizes:**
  - the command bar is 640 px wide, its field 30% down the page;
  - the Settings window has 36 px of shadow room;
  - the resize pill is 4×48.
- **On Windows** (LOAF-471, option B): Windows' own minimise,
  maximise and close, in a **32 px** strip along the window's top
  (`CaptionStripHeight()`), in the space's text colour on the space's
  colour (high contrast keeps Windows'). All three hover alike, close too:
  the glyph's colour at 10 %, 20 % pressed -- never Windows' red
  (2026-12-01, LOAF-481). With the sidebar docked the page's
  card starts right at the strip's bottom, its top corners still rounded,
  with no margin between them whatever the margin is (`CaptionStripExtra()`,
  2026-12-01); hidden, the
  page has the window and the strip slides out over it from a 6 px top
  edge, never together with the peek -- but in an empty window, which holds
  the peek out: there it slides out under the sidebar's card, which stays
  (LOAF-507). A theme's line round the page follows its bottom and its
  corners. Under its two ends it curves into
  the page, the card's 10 px corners (`ContentCornerRadius()`) drawn in
  the strip's colour, so the page reads as a card with rounded top corners
  while the strip is out (LOAF-490, 2026-12-02). Only the band is
  the strip: a press in a corner is the page's. No dots in the sidebar there. The
  window's corners are **8 px**, as Windows 11 draws them.
  - **A popup** (LOAF-481) has Loafer's bar there too, with no title bar
    of Windows' and no dots: the address pill from the card's edge, the
    round buttons, a 6 px gap, then Windows' three buttons, 46 px each,
    the bar's full height, at its right end.
  - **The Settings window** (LOAF-481) has no dots either: Windows'
    buttons, 46×32, in the card's top right corner over the content's drag
    strip, which grows to 32 px. Close's hover is clipped to the card's
    12 px corner while restored. The title moves up into their row, and
    the page scrolls below them, its first line still 44 px down.
  - Both hover as the main window's do, with Loafer's tooltips, and keep
    Snap Layouts on maximise.

Guards: verify-framing (scale 1 and 1.45), verify-margin-slider,
verify-split, verify-resize, verify-peek, verify-peek-edge,
verify-window-corners, verify-settings.

## Components

- **Selected is a pill, never a tick.** The active tab, the current menu
  choice and the open DevTools panel are `--pill`, the active tab with
  `--lift`. Menus show no checkmarks. In Settings the chosen option is bold
  with no tick beside it (LOAF-293). Hover is `--hover`.
- **Menus** (`.ctx`, `openMenu()`):
  - The background is the space's own colour, or its gradient slice, with a
    1 px `--line` border (2026-09-23). The shadow stays within 12 px.
  - Items are 12.5 px with 7 px radius; disabled ones are at .4.
  - Keys sit right-aligned and dimmed.
  - Section heads are the only uppercase: 10–12 px with .12em spacing.
- **Chips** name a thing you can open: the URL chip, DevTools' panel chip
  (it replaced Chromium's tabs), and the quick start's key chips. Key chips
  read the live key and are never typed into the text.
  Settings › Shortcuts' group chips (LOAF-405) jump to their group and
  stay on top while it scrolls, stuck at the scrolling area's top edge --
  below Windows' buttons there, as the area's top padding (`--scroll-top`)
  sets both (LOAF-487) -- the one in view lit in `--pill`, the rest
  `--field`, 999 px round.
- **A page that isn't running** fades its icon to .45 and never its title:
  an unloaded tab, and one waiting to reopen under its space's new profile
  (pick E, LOAF-233). A pin fades nothing, closed or not (LOAF-387).
  verify-pins.
- **A pin away from its page** (LOAF-484, the pick of five mockups: Zen's
  way): while its tab is off the pin's address -- origin and path, so a
  fragment or a query isn't away -- the row shows the page's own icon, a
  2 x 14 px bar slanted 15deg in the text at 30 %, then the page's title,
  6 px further right than at home. Hovering the icon: the pin's own icon
  fades in over the page's, the bar out, the title rises 6 px and "Back to
  the pinned page" (Ctrl held: "Keep this page in a new tab") shows under
  it, 11 px at 60 %. A click there goes back; Ctrl-click first keeps the
  page as a tab of its own at the end of Today, shown. sidebar.css
  `.pin-slot.wandered`, verify-pins.
- **Hover-only controls.** What isn't needed at rest isn't drawn:
  - A row's × and Pin float over its title's end in an `.acts` cluster, and
    the title fades under them by `--fade` (LOAF-227). A folder's + and ×
    the same, its name the row's whole width (LOAF-501).
  - The resize pill shows after 200 ms in the middle of the handle, in a
    selected row's colour; DevTools' gap pill the same.
  - Window controls are neutral until the cluster is hovered, then red,
    yellow and green.
  - The media player unfolds on hover; folded, the strips show above the
    "N playing" strip on hover.
- **Cards** are `--field`, in Settings, the certificate viewer and DevTools.
  DevTools' panels are cards in the space's lighter shade.
- **A row that opens** shows a chevron at its end, turned down while open,
  and what it opens sits under it in a `--field` box, 8 px radius, inset
  4 px: the site controls' ads and trackers (LOAF-381). Its choices are the
  usual pill row; a hidden list inside it has its own smaller chevron head.
  A yes-or-no for this site alone is the panel's usual switch row inside
  the box, a line under its label: "Leave this site's own ad boxes"
  (LOAF-396), shown only while the site's ads are blocked.
- **Two or three short choices in a Settings row** are a pill row (`.seg`)
  at the row's end, the line under the label saying what the chosen one
  does: Privacy's "Sites' own ad boxes", Hide / Leave (LOAF-396).
- **Shadows.**
  - The window and the Settings window: `0 10px 26px` at .3 and
    `0 2px 6px` at .2, with hairlines.
  - The peek: elevation 16, key .3 and ambient .2 (LOAF-205), under its
    card (LOAF-313).
  - Menus are kept tight.
- **Dialogs and bubbles** are the space's colour with a raised footer. Each
  window's outline follows its own space (gen-bubbles.py). Extension popups
  are rounded (LOAF-299).
- **A popup's bar** (LOAF-268): the dots, the address in a `--field` pill
  with the host bold, then 26 px round buttons, 6 apart: site controls and
  Open as a tab. **A link window** (LOAF-504, mockup A, 2026-12-03) --
  a link from another app -- adds back and forward before the address,
  Lucide's arrows, at 35 % with nowhere to go, and puts an "Open in
  <space>" chip at the end instead of Open as a tab: 28 px and round, a
  12 px swatch of the space with 4 px corners, its name semibold, Lucide's
  chevron-down. The chip sends the page at once, and so does Ctrl+O in a link window (Open file's key elsewhere; 2026-12-04); its arrow opens a menu of
  the spaces, "Open in" at its head, each with its swatch, the window's
  own in bold. The window opens at the size the last one was left at,
  else 55 % of the screen's width and two thirds of its height, centred.
  `loafer_popup_bar.cc`, `link_window.cc`.
- **Questions in place, never dialogs** (LOAF-301): a question about
  something under way sits where its answer will show -- the space editor
  asks about a profile change inside itself, a move to another profile asks
  where the undo bar goes -- in the undo bar's card, its answers small
  buttons, the one that goes ahead in `--pill`.
- **A space's profile** shows beside the space's name in the header as an
  18 px circle in the profile's colour with its first letter in white, as
  Settings > Profiles has it, and only when it isn't the default (LOAF-597;
  it was its name in a chip, which took the space's name its room). A theme
  can have it as a tile, a ring or a letter, and in its own colour (LOAF-608,
  "Themes" below). Its name
  is the tooltip. Settings > Profiles has a switch for it, on to start.
- **A space's name that doesn't fit** is drawn smaller, by half pixels down to
  60% of its size, and only then ends in "…" (LOAF-597): in every theme, in a
  sliding space too, and "Downloads" as well.
- **The top row** (LOAF-597) goes by whether the sidebar has the window's
  buttons at that moment, not by theme or system: where it has none -- on
  Windows, and in F11 -- ⋯ and ▯ start in their place, with nothing empty
  before or above them.
- **Scrollbars** are 8 px with a transparent track, the thumb `--field` and
  `--pill` on hover (LOAF-81). Web pages get the overlay scrollbar, its
  thumb at least 3:1.

Guards: verify-row-room, verify-resize, verify-devtools, verify-menu,
verify-cert-viewer, verify-infobar, verify-popup-look, verify-link-window,
verify-scrollbars, verify-settings, verify-adblock.

## Type

- **Open Sans**, picked by knockout from 52 open-licensed faces
  (LOAF-326). Bundled in chrome://resources
  (`ui/webui/resources/fonts/loafer/`, `css/loafer_fonts.css`), never fetched;
  a face is only loaded when a page uses it.
- **Settings > Look and feel > Text** offers Open Sans, the system font,
  Inter, Atkinson Hyperlegible Next, Nunito and Source Sans 3
  (`loafer::shell::kUiFonts`, Local State `loafer.shell.ui_font`).
- **One variable, `--loafer-ui-font`**: every Loafer page's root is
  `font-family: var(--loafer-ui-font, 'Open Sans', system-ui, sans-serif)`.
  The value rides each page's look (the sidebar's `OnUiFont`, handed on to the
  command bar and site controls with `SetLook`; Settings' prefs; history's
  Look). Chromium's own pages get it through `text_defaults_md.css`
  (`GetFontFamilyMd()`) and `chrome://theme/colors.css` (gen-ui-font.py,
  gen-webui-colors.py). A change applies at once.
- **Every stack ends in `system-ui, sans-serif`**, so a character the face
  hasn't got (CJK, Arabic, emoji) is drawn in the system font, per character.
- **Size: 13 px text is drawn at the x-height Open Sans has at 13.5 px**
  (`font-size-adjust: 0.556` at each page's root), which also keeps the other
  faces at the same apparent size. Sizes in the CSS stay as written.
- **The rest of the browser too** (LOAF-330):
  native menus, dialogs, bubbles and tooltips, the error and warning pages,
  and DevTools' interface (its code stays monospace), at the desktop's size
  in native views. **Never registered with fontconfig**, so no website can
  tell the faces are installed: the browser process decodes the same woff2
  files for native views (`loafer/shell/ui_font.cc`, gen-native-font.py),
  and the error page and DevTools get them inline as data: URLs. "System
  font" leaves all of them as Chromium draws them. In native views a word
  mixing two of the files' alphabets (Polish "Łódź") is drawn in the system
  font.

Guards: verify-ui-font (the face each page actually draws in, by default,
switched live, the system font, after a restart; native menus and dialogs
over UI DevTools, the error page and DevTools; a web page finding neither
face installed), verify-row-room (text measured in the page, after the fonts
load).

## Icons

- **Lucide first, generated, never copied by hand** (CONTRIBUTING.md,
  "Icons are Lucide's, first").
  - `scripts/gen-space-icons.py` writes each page's `lucide_icons.ts`,
    `space_icons.ts` and DevTools' set from the pinned lucide-static.
  - A new icon is a name added to its table and a re-run. Show the
    maintainer the candidates first.
  - An icon is drawn only when Lucide has nothing, and after the maintainer
    agrees.
- **16 px at a 1.5 px stroke**, round caps and joins,
  `vector-effect: non-scaling-stroke`. Lucide's grid is 24 px at 2 px. At
  17 px with a 1.8 stroke, lines blurred to 1.3 px (LOAF-294).
- **Colour:** icons are drawn in the text colour, dimmed where secondary.
  On error pages the main icon is red for a dangerous warning.

## Motion

Short and eased-out; nothing loops for show.

| What | Timing | Reduced motion | Where |
|---|---|---|---|
| Space swipe settle | 200 ms, ease-out cubic; starts at 8 px; switches past a third or on a 0.5 px/ms flick | there at once, the space fading in over 120 ms (the Downloads sheet too) | sidebar.ts `SWIPE_*` |
| Peek | 150 ms delay (300 in F11), 300 ms grace, 180 ms slide, ease-out; left through a floating window's left edge, held 700 ms more first | no slide: it fades in and out where it rests, 120 ms; the delays and grace the same | loafer_sidebar_peek.h |
| Drag-hold to change space | 600 ms on the edge or an icon | the same: a wait, not motion | sidebar.ts `HOP_*` |
| Loading line | waits 150 ms, pops in 320, out 260, glint sweep 1100 | still: the whole line, no pop and no glint, a 120 ms fade in and out | loafer_loading_line.cc |
| Row reorder | 150 ms ease-out cubic (FLIP, `motion()`) | none: the rows are in their new places at once | sidebar.ts |
| Resize pill | shows after 200 ms | the same | loafer_resize_handle.cc |
| Tab opened behind (middle- or Ctrl+click on a link) | its row arrives in the pill's shade and fades to what it is over 1.8 s, ease-out; hidden, a 4 x 64 px bar in the hot zone, the pill's shade, fades in 150 ms, stays 1.2 s, fades out 200 ms; not for New Tab, a restore or a tab moved in | the same fades: nothing moves | sidebar.ts `lightBehind`, loafer_sidebar_peek.cc `NoteTabOpenedBehind` |
| Undo bar / delete confirm | 5 s / 4 s | the same | sidebar.ts |
| Media player through a track change | held 3 s | the same | loafer_media_bridge.cc |
| Tab opens / closes | 200 ms ease-out: grows from 0 with a 4 px drop; a copy folds away | a 120 ms fade, whole rows | sidebar.ts `animateRows` |
| A pin away from its page, its icon hovered | 150 ms ease-out: the icons cross-fade, the bar fades, the title and hint rise 6 px | the fades only, 120 ms; the title and hint in place at once | sidebar.css `.pin-slot.wandered` |
| Pin / unpin | 300 ms flight, 1.06 and a shadow at 45 %; its places open and close as it goes | no flight: the pin's row fades in, 120 ms | sidebar.ts `flyRow` |
| Folder opens / shuts | 200 ms, rows grow or fold; the picture turns over | its rows fade in and out, whole | sidebar.ts `animateRows`, `updateFolderRow` |
| Space by its icon or a key | the sidebar's colours blend into the new space's over 200 ms, ease-out cubic, in step with the window's cross-fade -- one change, as a swipe blends them (a circle from the icon was tried and was too busy, LOAF-349). The text turns once, half-way, and only when the two spaces' text differs: each end's as it shows settled, Auto never judged on the colours part-way (LOAF-483) | a 120 ms blend | sidebar.ts `runSpread` |
| Footer highlight | 340 ms, `cubic-bezier(.5, 0, .3, 1)`; a drop spanning both buttons, 6 px thinner, at 45 %; with more spaces than fit, the row glides with it, same length and easing, to keep the lit icon in the middle as far as its ends allow (LOAF-576) | fades in on the new button, no travel; the row is there at once | sidebar.ts `moveFootLit`, `footRowTo` |
| Press | 90 ms to scale .95 (`:active`) | dims to 80 % instead of shrinking | sidebar.css, `--loafer-motion-press` |
| Drag | lift 150 ms to 1.04 (the browser's ghost's shadow deepening to 0 10px 28px at 50 %); no tilt -- one by sideways speed was tried and taken out, "a bit tacky" (LOAF-351); settle 200 ms from the drop | no lift; the ghost fades in, upright | sidebar.ts `liftGhost`, `settleDrop`; the browser's ghost and the desktop drag's picture (Wayland), `LoaferGhostMotion` in loafer_drag_ghost_view.cc |
| Undo bar | in 200 ms (10 px up, fading); out 150 ms fade | fades in and out, no rise | sidebar.ts `showUndo`, `hideUndo` |
| Command bar opens (and quick start, What's new) | 180 ms fade from 0.97, ease-out; first rows drop 4 px, 150 ms each, 60 ms in, 30 ms apart | a fade without the grow; its rows fade in together | loafer_commandbar_host.cc `kFadeIn*`, commandbar.ts `ROWS_*` |
| Command bar Esc | 120 ms fade-out, then closes | the same fade | loafer_commandbar_host.cc `kFadeOutLength` |
| Site controls open | 180 ms fade from 0.94 about its button | a fade without the grow | loafer_sitecontrols_host.cc `kGrow*` |
| Switches and choice pills | 150 ms (`--loafer-motion-fast`), ease-out | the knob and pill there at once, the colour fading briefly | sitecontrols.css, settings.css, sitecontrols.ts `slidePills` |
| The quick start's import bar ("Moving in", LOAF-527) | fills step by step, 200 ms (`--loafer-motion`) ease-out each | jumps to each step | commandbar.css `.qs-bar-fill` |
| A row's chevron opening (site controls' ads and trackers) | turns 90° in 150 ms (`--loafer-motion-fast`), ease-out; the box under it appears at once | no turn: it points the new way | sitecontrols.css `.chev` |
| Window colour on a space switch | 200 ms cross-fade, ease-out cubic | a 120 ms cross-fade | spaces_service.cc `WindowBackground` |
| Hide / show the docked sidebar (Ctrl+S, ▯) | 200 ms slide and fade, ease-out cubic, the card growing with it | a fade in place, layout at once | loafer_sidebar_slide.cc |
| Prompts (permissions, Widevine, extension dialogs) | grow from 0.92 at their anchor with a 6 px drop, fading in, 200 ms ease-out; fade out on closing 120 ms | a fade, no grow or drop | shell/prompt_motion.cc |
| Tab switch | 160 ms ease-out: the old page's own layers fade out over the new; not on a new tab's first paint, between a split's halves, or under a frozen picture | the same fade, 120 ms | loafer_tab_fade.h `kFade` |
| Swipe back / forward | follows the fingers, the page's picture beneath at 30 % parallax; completes past 40 % of the page's width or on an 800 px/s flick; slide-out and spring-back 200 ms ease-out cubic; picture held until the new page paints (1 s at most), then a 150 ms fade | a cross-fade only | loafer_swipe_nav.cc |

Rejected and recorded: 350 and 700 ms holds, a glow and a countdown bar for
the space hop (sidebar.ts comment).

**The timings** (LOAF-331) are one set, in
`chrome://resources/css/loafer_motion.css` for the pages and
`loafer::motion` (shell/motion.h) natively: press 90 ms, fast 150, standard
200, travel 300, ease-out cubic `cubic-bezier(.33, 1, .68, 1)`. Pages animate
through `chrome://resources/js/loafer_motion.js`'s `motion()`.

**Reduced motion follows the system** (on Linux, the desktop's animations
switched off): each animation keeps only a fade of 120 ms at most --
reduced, not off. No flight, no circle, no slide.

**Switches for checks:** `--loafer-no-animations` (every suite launch: nothing
moves, the page is `html.no-motion`), `--loafer-motion-scale=N` (every length
times N, to catch frames), `--force-prefers-reduced-motion`.

Guards: verify-motion, verify-sidebar-motion, verify-bar-motion,
verify-window-motion, verify-prompt-motion, verify-tab-switch-motion,
verify-swipe-nav,
verify-space-swipe, verify-peek (the slide is slowed with
`--loafer-peek-slide-ms` to catch it), verify-loading-line,
verify-drag-space, verify-media-player.

## Words

- **Plain words, sentence case**, British spelling ("colour", "Minimise").
  No all-caps outside tiny section heads.
- **loafer://**, never chrome://, in anything a person sees, copies or types
  (docs/internal-urls.md).
- **Tooltips** are a verb phrase with the key or the consequence in
  brackets: "Hide the sidebar (Ctrl+S)", "Close (keeps the pin)", "Delete
  this space (click twice)".
- **What's new notes** are New, Better or Fixed: a title of a few words in
  sentence case with no full stop, then a sentence or two, short, warm and
  concrete. No issue numbers or file names; `release-notes.py` flags them.
  See CONTRIBUTING.md, "What's new stays current".
- **The quick start** covers what Loafer can do; a feature is checked against
  it (CONTRIBUTING.md, "The quick start stays current").

## Decided, 2026-10-19

The brand kit (brand/kit) and the product disagreed in five places. The
maintainer's picks:

- **Corners: the product's 10 / 12 px.** The kit now says the same.
- **Motion: the product's 180–200 ms ease-out cubic.** The kit now says the
  same.
- **Fonts: Open Sans, bundled, the same on every machine**, with a choice in
  Settings (LOAF-326); see Type.
- **The command bar's built-in colours become the sidebar's tokens**
  (LOAF-327). Done: its first paint is
  the sidebar's, letters on its pills in the text colour.
- **"Reduce motion" is respected everywhere**, not only in Settings
  (LOAF-328), as the brand guide already
  asks. Done: every animation's reduced form is in the Motion table's
  "Reduced motion" column.

Done (LOAF-586, LOAF-587): every corner, text size, line and soft shadow
of Loafer's pages -- the sidebar, the command bar, site controls, Settings
and history -- comes from the shared values; `verify-tokens.mjs` keeps it so.

## Oxford, the second theme

LOAF-589. Everything above is Loafer's own look; Oxford is the second, set
for everywhere in Settings > Look and feel or for one space in its editor.
A space without a theme of its own follows everywhere's. A private window
stays black, in Loafer's look.

- **Two looks**, and each space picks one: dark (`#0b0b0c`, text `#efe9dc`,
  quieter text `#a9a397`, lines `#45413a`) and gold (`#d8c194`, `#17120a`,
  `#544730`, `#8f7c55`). The space's own colour, icon and text are kept
  underneath and come back with Loafer's look.
- **Lines, not fills.** No shadows and no cards: a hairline under each row but
  the last, one round the page's card (painted by the window), outlines for
  favourites. Fills are for what the pointer is on (9% of the text colour).
  Loafer's own icons are drawn thinner, 1.1 px, and all text is a step larger.
- **What is chosen is the look turned round**: the page's colour on the text's,
  for a row, a menu item, the main button (`--loafer-chosen-text` on
  `--loafer-chosen`).
- **Names are serif**: DM Serif Display in the dark look, Instrument Serif
  italic in the gold one, a fifth larger because it is drawn small. The rest
  is Inter Tight. A space's name is 35 px, with its place ("1 of 3") beside
  it; the footer lists the spaces by name.
- **Letters for favourites and pinned sites, real icons on open tabs** -- and
  on a pin's tab that is on another page.
- **Corners** are 6 px (rows, fields, buttons), 5 px (menu items) and 8 px
  (menus and cards).
- **The address** is a line of text with its shortcut at the end; site
  controls take the shortcut's place when they are pointed at, focused, open
  or have something to say.

## Brogue

LOAF-594, `terminal` in the code. One typeface, JetBrains Mono, for everything; square, thin lines, no
shadows, rows 30 px instead of 38. Its parts are Oxford's but for two: names
are small and rows have no lines.

- **Two looks**: green (`#050a06`, text `#5df28a`, quieter text `#48ba6b`,
  lines `#215430`) and amber (`#0b0703`, `#ffb347`, `#d1923a`, `#593e19`). The
  quieter text is 76% of the text over the background, 81% in amber, and the
  lines 32%, so the least contrast text has anywhere, on the pattern under a
  hovered row, is over 4.5.
- **Lines on the background**: two pixels in `mark` (`#0d1c11`, `#1f1407`), two
  clear, from the window's top. Menus and dialogs are plain, so they stand out.

## Slipper, Plimsoll and Clog

LOAF-594; `pastel`, `notebook` and `poster` in the code and in what is saved.
Three light themes, each only data, each with two looks. All the themes are
named after shoes, in the order Settings and the quick start show them: Loafer,
Oxford, Slipper, Plimsoll, Clog, Brogue.

| | Slipper | Plimsoll | Clog |
|---|---|---|---|
| Looks | Candy (pink to blue), Sea (green to blue) | Paper, Kraft | Yellow, Pink |
| Font, names | Nunito, Fredoka | Atkinson Hyperlegible, Caveat | Inter Tight, Archivo Black in capitals |
| Shape | corners 20 px, no lines, soft shadows, roomy | corners 3 px, thin lines, a fine grid | square, 3 px lines, hard shadows, roomy |
| Names | large | large | banner |
| Favourites | round | outlined, letters | outlined, icons |
| Address | filled | lined | box |
| Open tab | accent | bar | accent |

- **Quiet text** is the text at 76% over the background where that reads at
  4.5 everywhere it can lie (the pattern, both ends of a fade, a hovered
  row), and more where it doesn't: 84% in Candy, 87% in Sea, 79% in Paper,
  86% in Kraft.
- **Text on an accent** is `#111111` or white, whichever reads better, black
  if neither reaches 4.5.
- **Lines** are the text's own colour above 2 px, else 32% of it.

## How a theme is made

A theme is data (LOAF-594): a choice for each part of the interface, a set of
values, and the looks a space can pick from. The built-in ones are JSON in
`chrome/browser/ui/color/loafer_themes.cc`, in the shape a theme's file
has, read by the same strict reader (`ParseTheme()`): right types, colours as
`#rrggbb`, limits on lengths, numbers and looks (4). It drops what it doesn't
know, so a file can't bring code, addresses or fonts, and reads a choice it
doesn't know, a newer Loafer's, as Loafer's own.

| In the JSON | What |
|---|---|
| `loafer_theme` | the format, 1 |
| `id`, `name`, `description` | small letters, digits and dashes; what people see |
| `made_by` | who made it, if they said so; never filled in by itself |
| `parts` | the ten choices below |
| `values` | `font` (empty: the one chosen in Settings), `heading_font` for names (empty: the same), `text_size` (small, normal, large) of everything but names drawn large, `icon_lines` (normal, thin) of Loafer's own icons, `corners` 0-22 px, `lines` 0-4 px in halves, `shadow` 0-100 % and `shadow_kind` (soft, hard), `spacing` (tight, normal, roomy), `caps`, `pattern` (plain, gradient, dots, grid, lines), and beside a space's name `number` ("1 of 3") and `icon`, whichever size the name has. Left out, as in a theme from before them: the number beside a large name, the icon beside a small one |
| `looks` | each an `id` that is the theme's or starts with it and a dash, a `name`, the colours `bg` (`bg2` for a gradient), `on`, `dim`, `line` and `accent`, `mark` for the pattern (left out: a faint shade of the text), `dark_text`, and a `heading_font` over the theme's. None: every space has its own colours |

A font is one of `kFonts` in the same file, Loafer's own files
(`loafer_fonts.css`), with how large and heavy to draw it: faces of one size
aren't equally large. A page fetches one only once something on it wears it.

What the values do:

- **Rows** are 30, 38 or 45 px (tight, normal, roomy), 36 with lines between
  them; a favourite's circle is 44 px.
- **Text** is a row's 13 px, 12 small and 14 large, and everything beside it in
  proportion. **Icons** are drawn with 1.5 px, 1.1 thin.
- **A hard shadow** has no blur and the text's colour, and is moved right and
  down by 7% of `shadow` in px, 7 at most. Outlined tiles, cards and an open
  tab that isn't soft have it.
- **Patterns** are painted in `mark` over `bg`: lines two pixels in four, a
  grid of 1 px lines every 20 px, dots of 3 px every 14 px. A gradient runs
  from `bg` to `bg2`, corner to corner, as a space's own does.
- **Capitals** are for names and headings, drawn at 80% of their size.

No theme has a rule of its own, Oxford neither since LOAF-597: what a theme
Loafer comes with has, one made in Settings can have. `verify-theme-copies.mjs`
keeps it so, by comparing each with an exact copy of it.

Everything reads that one list. Loafer's pages have it in their load-time data
(`THEMES` in `loafer_space_colors.ts`). A space keeps its theme and its look by
id; the look's id is its `text` wherever its colours go, and in the window's
colour key a mark of its own (`LoaferSpaceMark()`), so nothing works a theme out
from a colour. `oxford_gold` is saved beside the look for a Loafer from before
looks had names. A theme or look this Loafer doesn't have, from a newer one on
another device, shows as Loafer's look and is kept and passed on; the space's
editor says it isn't on this device.

`wearTheme()` names the choices in `data-parts` on a page, from the space's
look, and puts a class on it for the values, `wears-<look>`. Those rules are
written from the data once, as the page loads (`themeRules()`), over the
values of `loafer_tokens.css`: changing theme is a class, and nothing is set
again while two spaces blend. A value that changes what is drawn is a word in
`data-parts` too, where it isn't Loafer's: `spacing-tight`, `caps-on`,
`number-on`, `icon-off`.

A theme without looks has one of its own making for each space: its colours,
with the text light or dark as the space says, and the quiet text, line and
accent worked out from them. Its text in the colour key is `<theme>:light` or
`<theme>:dark`.

The pattern is painted with the space's colour, by whoever paints that: the
window, the hidden sidebar's card and Windows' caption strip natively
(`loafer/shell/space_pattern`), and the command bar, site controls, Settings and
history from `spacePattern()`. Both start at the window's top left, so they meet.
While two spaces blend it goes as far as the colour has: from one colour to the
other, or in or out; the accent stays the one of the theme the page wears.
Chromium's own pages have the colour without the pattern.

| Part | Its choices, Loafer's first | Oxford | Brogue |
|---|---|---|---|
| `names` | small, large, banner (across the sidebar, on the accent) | large | small |
| `sites`: favourites and pinned sites | icons, letters | letters | letters |
| `tiles`: favourites, cards, buttons | filled, outlined, round (favourites as circles) | outlined | outlined |
| `rows` | plain, lined (36 px and against each other, their text and lines on the address's edges, what is chosen reaching 8 px further each side; a line round the page in Settings) | lined | plain |
| `fields`: address, search | filled, lined, box (on white or black, with a line all round) | lined | lined |
| `spaces` at the bottom | icons, names | names | names |
| `chosen`: what is chosen | soft, reversed, accent, bar (at the left, in the accent) | reversed | reversed |
| `buttons`: the window's | dots, rings (11 px, a line of 1-1.5 px) | rings | dots |
| `profile`: a space's, beside its name | circle (18 px), tile (18 px, up to 21 with a thick line round it), ring (19 px, a line of 1-2 px), letter (19 px, in the names' font) | ring | tile |
| `profile_color`: what that is in | profile, theme (its accent; the text's colour in a banner, or in Loafer's look) | theme | theme |

A profile's ring or letter stands on the space itself, so its colour is moved
towards the text's until its contrast there is 3.6; on a circle or a tile the
letter is white where that reads at 3, else `#111111` (`profileShades()`,
LOAF-608).

The menu's row under the window's buttons or beside them is no theme's: it is
one choice for every space, "Top buttons" in Settings > Look and feel, two lines
to start (`loafer.shell.top_one_line`, the class `top-one` on the sidebar). By
theme, everything under it moved with each switch between two (LOAF-597). One
line is two where the sidebar is too narrow.

Where a theme is picked, it is drawn from the same data (`dressSample()`):
Settings' cards and the quick start's, one drawing with a dot for each look
(`themePicture()`, `loafer_theme_pic.css`), and the space editor's "Aa". It
takes a theme that isn't registered as well, one still being made.

### Themes of one's own

LOAF-592. Settings > Look and feel has them under "Your themes", at most 24,
each with Edit, Export and Delete; "Make a theme" and "Add from a file" are
under the cards. They are in Local State (`loafer/shell/own_themes`), read by
`ParseTheme()` again at every start, and every page is told when they change.
Their ids start with `own-` and are made up, never from the name.

- **Making one** takes the whole Settings window: 72 px of header, the
  controls 572 wide at the left, the preview at the right, or above them under
  820 px. The preview has the sidebar's own stylesheets over a still copy of
  its markup (`theme_preview.ts`): a new part of the sidebar that a theme can
  change belongs in it too. Nothing outside it changes before Save.
- **Picked for each look** are its name, the font of the names, and its
  colours: the background, a second one for a fade or a pattern, the text, the
  lines and the accent. Loafer works out the rest: quiet text from 62% of the
  text over the background, more where that is under 4.5; and whether the text
  is dark. Lines nobody picked are at 32%, or the text's own colour above 2 px.
- **Text under 4.5** is said to be hard to read, with "Make it readable"
  beside it: white or `#111111`, and the background only as far from it as it
  takes. It never keeps a theme from being saved.
- **A file** ends in `.loafer-theme`, is JSON to be read, and 32 KB at most.
  It is shown before it is added, with what this Loafer doesn't have named.
  Everything in it is only ever text or a value the reader checked.

Loafer's choices are the pages' own stylesheets. Every other choice is one
block in that page's `themes.css`, under `@scope ([data-parts~='rows-lined'])`
and so on, and answers to nothing else, so any of them go together.
`.plain` is a part in Loafer's look inside a page in a theme, as the
next space is during a swipe, `.worn` one in any other theme, and a
block stops at whatever wears choices of its own. Nothing in a page's own
stylesheet knows about a theme. Natively the look comes from
`SpacesService::ShownLook()` and `loafer_space_color_mixer`.
