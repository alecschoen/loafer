# Themes

A theme changes how Loafer looks as a whole: fonts, corners, lines, shadows and
how each part is drawn. This page is what each theme is made of and how one
works. Loafer's own look, and the rules every theme keeps, are in
[design.md](design.md).

A theme is set for everywhere in Settings > Look and feel, or for one space in
its editor. A space without one of its own follows everywhere's. A private
window stays black, in Loafer's look.

- [The six themes](#the-six-themes)
- [What a theme can choose](#what-a-theme-can-choose)
- [Themes people make](#themes-people-make)
- [The file](#the-file)
- [How it works in the code](#how-it-works-in-the-code)

## The six themes

All are named after shoes, in the order Settings and the quick start show them.
Four have another name in the code and in what is saved.

The same space in each:

| Loafer | Oxford | Slipper |
|---|---|---|
| ![A Loafer window in Loafer](screenshots/tour/theme-loafer.webp) | ![A Loafer window in Oxford](screenshots/tour/theme-oxford.webp) | ![A Loafer window in Slipper](screenshots/tour/theme-slipper.webp) |
| **Plimsoll** | **Clog** | **Brogue** |
| ![A Loafer window in Plimsoll](screenshots/tour/theme-plimsoll.webp) | ![A Loafer window in Clog](screenshots/tour/theme-clog.webp) | ![A Loafer window in Brogue](screenshots/tour/theme-brogue.webp) |

| | Loafer | Oxford | Slipper | Plimsoll | Clog | Brogue |
|---|---|---|---|---|---|---|
| In the code | `loafer` | `oxford` | `pastel` | `notebook` | `poster` | `terminal` |
| Looks | each space's own colours | Dark, Gold | Candy, Sea | Paper, Kraft | Yellow, Pink | Green, Amber |
| Font | the one in Settings | Inter Tight | Nunito | Atkinson Hyperlegible Next | Inter Tight | JetBrains Mono |
| Names in | the same | DM Serif Display, Instrument Serif in Gold | Fredoka | Caveat | Archivo Black, capitals | JetBrains Mono |
| Corners | 10 px | 6 px | 20 px | 3 px | square | square |
| Lines | 1 px | 1 px | none | 1 px | 3 px | 1 px |
| Shadows | soft | none | soft, light | soft, light | hard | none |
| Spacing | normal | normal | roomy | normal | roomy | tight |
| Background | the space's | plain | a fade | a fine grid | plain | fine lines |

A theme with looks has colours of its own, and each space picks a look. The
space's own colour, icon and text are kept underneath, and come back with
Loafer's look.

What is particular to one:

- **Oxford** is lines, not fills: a hairline under each row but the last, one
  round the page's card. A fill is only for what the pointer is on, 9% of the
  text colour. All its text is a step larger, and Loafer's icons are thinner.
  The address is a line of text with its shortcut at the end; site controls
  take the shortcut's place when they are pointed at, focused, open or have
  something to say.
- **Brogue** has one typeface for everything. Menus and dialogs leave out the
  lines on the background, so they stand out.

Their exact colours are in `chrome/browser/ui/color/loafer_themes.cc`. The rules
those keep:

- **Text** reads at 4.5:1 or more, quiet text and text on an accent too,
  everywhere it can lie: on the pattern, at both ends of a fade, under a
  hovered row.
- **Quiet text** is the text at 76% over the background where that is enough,
  and more where it isn't: 79% in Paper, 81% in Amber, 84% in Candy, 86% in
  Kraft, 87% in Sea.
- **Text on an accent** is `#111111` or white, whichever reads at 4.5, and
  black if neither does.
- **Lines** are the text at 32% over the background, or the text's own colour
  above 2 px.

Oxford's quiet text and lines were picked by hand, before these rules.

## What a theme can choose

**No theme has a rule of its own.** What a theme Loafer comes with has, one made
in Settings can have. `verify-theme-copies.mjs` keeps it so, by comparing each
with an exact copy of it.

### The parts

| Part | Its choices, Loafer's first | Oxford | Slipper | Plimsoll | Clog | Brogue |
|---|---|---|---|---|---|---|
| `names` | small, large, banner | large | large | large | banner | small |
| `sites`: favourites, pinned sites | icons, letters | letters | icons | letters | icons | letters |
| `tiles`: favourites, cards, buttons | filled, outlined, round | outlined | round | outlined | outlined | outlined |
| `rows` | plain, lined | lined | plain | plain | plain | plain |
| `fields`: address, search | filled, lined, box | lined | filled | lined | box | lined |
| `spaces`, at the bottom | icons, names | names | icons | names | names | names |
| `chosen`: what is chosen | soft, reversed, accent, bar | reversed | accent | bar | accent | reversed |
| `buttons`: the window's | dots, rings | rings | dots | dots | dots | dots |
| `profile`, beside a space's name | circle, tile, ring, letter | ring | circle | letter | tile | tile |
| `profile_color` | profile, theme | theme | profile | profile | profile | theme |

What the less obvious ones are:

- **banner**: the name across the sidebar, on the accent.
- **round**: favourites as circles of 44 px.
- **lined** rows are 36 px and against each other, their text and lines on the
  address's edges, what is chosen reaching 8 px further each side. The page
  has a line round it.
- **box**: a field on white or black, with a line all round.
- **reversed**: what is chosen is the look turned round, the page's colour on
  the text's: a row, a menu item, the main button. **bar**: a bar at its left,
  in the accent.
- **rings** are 11 px, with a line of 1 to 1.5 px.
- **A profile** is 18 px as a circle; 18 as a tile, up to 21 with a thick line
  round it; 19 as a ring, its line 1 to 2 px; and 19 as a letter, in the names'
  font. In the theme's colour, that is its accent, or the text's colour in a
  banner and in Loafer's look. A ring or a letter stands on the space itself,
  so its colour is moved towards the text's until its contrast is 3.6; on a
  circle or a tile the letter is white where that reads at 3, else `#111111`.

### The values

| Value | What it takes |
|---|---|
| `font`, `heading_font` | one of Loafer's own, by its name in `kFonts`; empty, the one chosen in Settings, and the same for names |
| `text_size` | small, normal or large: a row's text is 12, 13 or 14 px and the rest in proportion, but not names drawn large |
| `icon_lines` | normal (1.5 px) or thin (1.1), for Loafer's own icons |
| `corners` | 0 to 22 px |
| `lines` | 0 to 4 px, in halves |
| `shadow`, `shadow_kind` | 0 to 100%, soft or hard |
| `spacing` | tight, normal or roomy: rows of 30, 38 or 45 px, or 36 when lined |
| `caps` | names and headings in capitals, drawn at 80% of their size |
| `pattern` | plain, gradient, dots, grid or lines |
| `number`, `icon` | "1 of 3" and the space's icon beside its name; left out, the number is beside a large name and the icon beside a small one |

- **A hard shadow** has no blur and the text's colour, moved right and down by
  7% of `shadow` in px, 7 at most. Outlined tiles, cards and an open tab that
  isn't soft have it, and the last tile in a row its room, so it ends before
  the page (LOAF-665).
- **Pointed at**, a player and a card get lighter where the tiles are filled.
  Outlined ones, and those with a hard shadow, keep their background: a fill
  there is a colour the theme doesn't have (LOAF-643).
- **Patterns** are painted in the look's `mark` over its background: lines of
  two pixels in four, a grid of 1 px lines every 20 px, dots of 3 px every
  14 px. A gradient runs corner to corner, as a space's own does.

**Not a theme's**: whether the menu's row is beside the window's buttons or
under them. It is one choice for every space, "Top buttons" in Settings > Look
and feel. By theme, everything under it moved with each switch between two.

## Themes people make

Settings > Look and feel has them under "Your themes", at most 24, each with
Edit, Export and Delete. "Make a theme" and "Add from a file" are under the
cards.

- **Making one** takes the whole Settings window, with the controls at the left
  and a preview at the right, or above them in a window under 820 px. Nothing
  outside the preview changes before Save.
- **Picked for each look** are its name, the names' font, and its colours: the
  background, a second one for a fade or a pattern, the text, the lines and the
  accent.
- **Loafer works out the rest**: whether the text is dark, and the quiet text,
  from 62% of the text over the background and more where that is under 4.5.
  Lines nobody picked follow the rule above.
- **Text under 4.5** is said to be hard to read, with "Make it readable" beside
  it: white or `#111111`, and the background only as far from it as it takes.
  It never keeps a theme from being saved.
- **With its colours from each space**, a theme has no looks. Its text, quiet
  text, line and accent are worked out from the space's colours.

## The file

An exported theme ends in `.loafer-theme`. It is JSON, 32 KB at most, in the
same shape as the themes Loafer comes with.

| In the JSON | What |
|---|---|
| `loafer_theme` | the format, 1 |
| `id`, `name`, `description` | the id is small letters, digits and dashes; the others are what people see |
| `made_by` | who made it, if they said so; never filled in by itself |
| `parts`, `values` | the choices above |
| `looks` | 4 at most; none means every space has its own colours |

Each look has an `id`, the theme's own or starting with it and a dash, and a
`name`; the colours `bg` (and `bg2` for a gradient), `on`, `dim`, `line` and
`accent`, as `#rrggbb`; `mark` for the pattern, a faint shade of the text when
left out; `dark_text`; and a `heading_font` over the theme's.

**A file can't bring code, addresses or fonts.** One strict reader,
`ParseTheme()`, reads every theme, Loafer's own too. It checks types, colours
and limits, drops what it doesn't know, and reads a choice it doesn't know, a
newer Loafer's, as Loafer's own. A theme is shown before it is added, with what
this Loafer doesn't have named.

## How it works in the code

**One list.** The built-in themes are JSON in `loafer_themes.cc`; the ones people
made are in Local State (`loafer/shell/own_themes`), read again at every start,
their ids starting with `own-` and made up, never from the name. Loafer's pages
have the list in their load-time data (`THEMES` in `loafer_space_colors.ts`) and
are told when it changes.

**On a page.** `wearTheme()` puts the theme's choices in `data-parts` and a class
for its values, `wears-<look>`. The rules for those classes are written once, as
the page loads (`themeRules()`), over the values of `loafer_tokens.css`, so
changing theme is a class. A value that changes what is drawn is a word in
`data-parts` too: `spacing-tight`, `caps-on`, `number-on`, `icon-off`.

**The styles.** Loafer's choices are the pages' own stylesheets, which know
nothing about themes. Every other choice is one block in that page's
`themes.css`, under `@scope ([data-parts~='rows-lined'])` and so on, and answers
to nothing else, so any of them go together. Inside a page in a theme, `.plain`
is a part in Loafer's look and `.worn` one in another theme, as the next space
is during a swipe.

**Natively** the look comes from `SpacesService::ShownLook()` and
`loafer_space_color_mixer`. A space keeps its theme and its look by id, and in
the window's colour key a look has a mark of its own (`LoaferSpaceMark()`), so
nothing works a theme out from a colour. A theme without looks is
`<theme>:light` or `<theme>:dark` there.

**The pattern** is painted by whoever paints the space's colour: the window, the
hidden sidebar's card and Windows' caption strip natively
(`loafer/shell/space_pattern`), Loafer's pages from `spacePattern()`. Both start
at the window's top left, so they meet. Between two spaces it fades as far as the
colour has. Chromium's own pages have the colour without the pattern.

**Previews** are drawn from the same data (`dressSample()`): Settings' and the
quick start's cards (`themePicture()`) and the space editor's "Aa". The one
beside a theme being made has the sidebar's own stylesheets over a still copy of
its markup (`theme_preview.ts`), so a new part of the sidebar that a theme can
change belongs in it too.

**Older and newer Loafers.** A theme or look this Loafer doesn't have, from a
newer one on another device, shows as Loafer's look, and is kept and passed on;
the space's editor says it isn't on this device. `oxford_gold` is saved beside
the look for a Loafer from before looks had names.

**Fonts** are fetched only once something on the page wears them. `kFonts` also
says how large and heavy to draw each, as faces of one size aren't equally
large.

Guards: verify-themes, verify-theme-values, verify-theme-parts,
verify-theme-copies, verify-theme-creator, verify-oxford, verify-terminal,
verify-peek-theme, verify-space-head, verify-space-colors, verify-top-buttons.
