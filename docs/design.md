# Designing Loafer's UI

How Loafer looks, and how a change to it gets made. Everything here is
already in the code. This guide gathers it and points at where each rule
lives, so the code stays the source of truth: change a value there, then
here. (LOAF-323)

This is Loafer's own look. The other five, and how a theme is made, are in
[themes.md](themes.md).

- [The process](#the-process)
- [Colour](#colour-the-space-is-the-panel)
- [Space and corners](#space-and-corners)
- [Components](#components)
- [Type](#type)
- [Icons](#icons)
- [Motion](#motion)
- [Words](#words)

## The process

- **A mockup, approved before any UI code.** Anything visible -- a new
  piece of UI or a change to one -- starts as a plain HTML mockup, iterated
  in minutes. Show **options side by side** (A/B/C). Only the version the
  maintainer approves becomes the WebUI page, and its C++ is written against
  a design that already exists. The picks are recorded in the code's comments (pick B4d in
  gen-devtools.py, for example).
- **The plan before the code.** The change is written up in its issue first
  and the maintainer agrees before code is written. An issue that is mainly
  visual gets the `look` flag.
- **Icons are Lucide's**, and their picks are shown too (see Icons).
- **A visual rule gets a check.** Most of what follows is guarded by a
  verifier reading real pixels (window dumps via `--ozone-dump-file`,
  `scripts/lib/png.mjs`) or real bounds (UI DevTools). When a look is fixed,
  extend the verifier so it can't come back. Each section names its guards.
- **The brand kit follows the product.** Its corners, timings and interface
  font (`brand/kit/tokens.css`) are the ones here; when one changes, the kit
  changes with it.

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

  ![The same sidebar on a dark and on a light space, with the token each surface uses](images/colours.svg)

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
- **The reader view** (`Shade()`, reader.cc) is the space lightened 25% with
  dark text, 6% with light text, and darker where light text would read below
  4.5:1. "Paper" is `#fcfbf8` with `#1d1d1f`, or `#1b1b1d` with `#e8e6e3` when
  the computer is set to dark.
- **Buttons.** The main one is a solid pill in the text colour with the
  space's colour on it; the others are `--field`.
- **Contrast floor.** Text, links and buttons are at least 3:1. The
  sidebar's own text on a mid colour is a known ~3:1, taken on purpose
  (LOAF-166).

Guards: verify-window-colour, verify-webui-colors, verify-page-colors,
verify-error-page, verify-popup-text, verify-autofill-popup,
verify-commandbar (gradient ends), verify-devtools, verify-reader.

## Space and corners

![A Loafer window with its sizes: margins, corners, rows and favourites](images/spacing.svg)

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
  - **12 px** for the Settings window, on Linux, and its cards
    (`--loafer-radius-lg`);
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
  The sidebar itself has 10/12 px padding and an 8 px gap between its parts.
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
  - the Settings window has 36 px of shadow room, on Linux;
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
  corners; the strip starts the line's width left of the page, to lie over
  the page's own (LOAF-650). While it slides, the line and the corners stay
  the page's until the strip's bottom reaches them, and move with it from
  there: one line at any moment (LOAF-667). Under its two ends it curves into
  the page, the card's 10 px corners (`ContentCornerRadius()`) drawn in
  the strip's colour, so the page reads as a card with rounded top corners
  while the strip is out (LOAF-490, 2026-12-02). In a split it curves so
  round each half that reaches the top, the theme's line with it, and fills
  the gap between them down to the corners' foot; the page beside docked
  DevTools keeps its corner there too (LOAF-705). Only the band is
  the strip: a press in a corner is the page's. No dots in the sidebar there. The
  window's corners are **8 px**, as Windows 11 draws them.
  - **A popup** (LOAF-481) has Loafer's bar there too, with no title bar
    of Windows' and no dots: the address pill from the card's edge, the
    round buttons, a 6 px gap, then Windows' three buttons, 46 px each,
    the bar's full height, at its right end.
  - **The Settings window** (LOAF-481) has no dots either: Windows'
    buttons, 46×32, in the card's top right corner over the content's drag
    strip, which grows to 32 px. The page scrolls below them, its
    first line still 44 px down, and the title is on that line (LOAF-664).
    Its corners, shadow and border are Windows' own (LOAF-669), so it snaps
    to the screen's sides and resizes as any window there.
  - Both hover as the main window's do, with Loafer's tooltips, and keep
    Snap Layouts on maximise.

Guards: verify-framing (scale 1 and 1.45), verify-margin-slider,
verify-split, verify-resize, verify-peek, verify-peek-edge,
verify-window-corners, verify-settings, verify-tokens (no corner, text size,
line or soft shadow written into a page).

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
  page as a tab of its own at the end of Today, shown. In a theme with
  letters the pin's own letter stays throughout, and hovered it is an arrow,
  Lucide's `undo-2` (LOAF-648). sidebar.css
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
- **The download card** (LOAF-666) is the "Loafer updated" card's shape above
  the footer, over the players: the name, "42 of 66 MB · 8 s left" and a
  3 px line filling along its foot, a quarter of it going back and forth
  when the size isn't known. It comes after a second, so a quick download
  shows none; several share one card. Pointed at, pause and cancel; done,
  "Downloaded" and Open for 6 seconds. Never while the Downloads sheet is
  open. The footer's button only has the dot for a finished one.
  A program that needs a yes first (LOAF-671) asks in the same card: a
  triangle, "Keep setup.exe?", the site it is from over as many lines as it
  takes, and Keep and Delete side by side in equal widths. It comes at once
  and stays until it's answered; a press in its first 700 ms doesn't count.
  Several share it, "Keep 2 programs?" with Show them, and each has its own
  two in the list. An old Loafer's update card (LOAF-672) is the same shape
  with one button, Update.
- **Cards** are `--field`, in Settings, the certificate viewer and DevTools.
  DevTools' panels are cards in the space's lighter shade.
- **The theme cards in Settings** are marked on their drawing, never round the
  whole card: a ring in the page's text colour round the chosen one, a fainter
  one under the pointer, and a ring with a soft halo for Tab (LOAF-644).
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
    `0 2px 6px` at .2, with hairlines. On Windows the Settings window has
    Windows' own shadow.
  - The peek: elevation 16, key .3 and ambient .2 (LOAF-205), under its
    card (LOAF-313).
  - Menus are kept tight.
- **Dialogs and bubbles** are the space's colour with a raised footer. Each
  window's outline follows its own space (gen-bubbles.py). Extension popups
  are rounded (LOAF-299).
- **A site's name too long for its place** loses its start, never its end,
  which says whose site it is: the search bar, the site controls (LOAF-646)
  and a popup's bar. Any other address (`about:`, a file) loses its end.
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
  [themes.md](themes.md)). Its name is the tooltip. Settings > Profiles has a switch for it, on to start.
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
| Space swipe settle | 200 ms, ease-out cubic; starts at 8 px; switches past a third or on a 0.5 px/ms flick; a drag goes on past the next space, one for each sidebar's width, and lands on the nearest | there at once, the space fading in over 120 ms (the Downloads sheet too) | sidebar.ts `SWIPE_*` |
| Peek | out at once in a window, after 300 ms in F11; 300 ms grace, 180 ms slide, ease-out; left through a floating window's left edge, held 700 ms more first | no slide: it fades in and out where it rests, 120 ms; the delay and grace the same | loafer_sidebar_peek.h |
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
| Drag | lift 150 ms to 1.04 (the browser's ghost's shadow deepening to 0 10px 28px at 50 %); no tilt -- one by sideways speed was tried and taken out, "a bit tacky" (LOAF-351); settle 200 ms from the drop | no lift; the ghost fades in, upright | sidebar.ts `liftGhost`, `settleDrop`; the browser's ghost and the desktop drag's picture (Wayland) or window (Windows, LOAF-683), `LoaferGhostMotion` in loafer_drag_ghost_view.cc |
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
| Swipe back / forward | follows the fingers, the page's picture beneath at 30 % parallax; completes past 40 % of the page's width or on an 1100 px/s flick; slide-out and spring-back 200 ms ease-out cubic; picture held until the new page paints (1 s at most), then a 150 ms fade | a cross-fade only | loafer_swipe_nav.cc |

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
- **A setting in What's new** (LOAF-670) is Settings' own, under its name
  there, as it is set now: a new feature's on its page, the others together
  on "Yours to choose", before "And also", each with a line of a few words.
  Nothing asks for an answer; closing the card changes nothing.
- **The quick start** covers what Loafer can do; a feature is checked against
  it (CONTRIBUTING.md, "The quick start stays current").
