# Contributing to Loafer

Loafer is built by one maintainer. This file is how changes are made here:
how commits are written, the rules a change has to keep, and the traps
already paid for. How to build is in [docs/DEVELOPING.md](docs/DEVELOPING.md),
how to test in [docs/testing.md](docs/testing.md), and how Loafer looks in
[docs/design.md](docs/design.md).

## Reporting problems and contributions

- **Issues are welcome**: a bug, a crash, a site that breaks, something that
  reads wrong. Say what you did, what you expected and what happened, with
  Loafer's version from Settings > About (it names the Chromium version
  too).
- **Pull requests are not accepted for now.** The code is public to read,
  build and learn from, but changes are made in the maintainer's own
  repository and exported here at each release. A fix described in an issue
  is just as useful.

## Commits

- Split work into **coherent commits, one concern each**, rather than one
  large commit.
- **Put the reasoning in the body**: what broke, why, and what the fix turns
  on. Record rejected approaches too -- a commit that says "tried X, it
  collapsed the sidebar to 126px" saves the next person a day.
- **The subject names its issue**: `LOAF-<n> <what changed>`, for example
  `LOAF-511 A tab dragged out of the peeking sidebar keeps its round
  corners`. The release notes go by the subject: an issue is in a release
  when a commit's *subject* names it; a body's mentions are only references.

## A UI change updates the design guide in the same commit

How Loafer looks and how a UI change is made is in
[docs/design.md](docs/design.md) (LOAF-323): the space's colours and their
tokens, spacing and corners, components, icons, motion, words, and the check
that guards each. The themes are in [docs/themes.md](docs/themes.md). Both
point at the code, which stays the source of truth:
**a UI change that moves one of its values updates the guide in the same
commit.** What the guide doesn't settle is the maintainer's to decide before
anything is picked. Anything visible starts as a mockup the
maintainer approves before UI code is written (design.md, "The process").

## Icons are Lucide's, first

Any icon Loafer draws -- its WebUI pages, DevTools' menu, anything new -- is
looked for in Lucide (lucide.dev) first. On 2026-10-18, 50 of the UI's 60
icons turned out to be hand-drawn copies, some commented "Lucide's" while
being older or redrawn shapes (LOAF-294).

- **Generated, never copied by hand**: `scripts/gen-space-icons.py` writes
  them from the pinned lucide-static package (its version is in the output),
  `LICENSE.lucide` beside them. A new icon is a name added to the
  generator's table and a re-run, not a pasted path.
- **Show the pick first**: for a new icon, or one changing, the Lucide
  candidates are shown to the maintainer side by side, and the maintainer
  picks before it goes in.
- **Only when Lucide has nothing that fits** is an icon drawn, and then only
  after saying so in the issue and the maintainer agreeing; the issue names
  it.

## The quick start stays current

A new profile's first window shows the quick start (LOAF-181): thirteen steps in
the command bar's popup, its texts in
`overrides/chrome/browser/resources/loafer_commandbar/quickstart.ts`. It
must always cover what Loafer can do:

- **A feature isn't finished until it's checked against the guide**: does a
  step need adding or changing? Update `quickstart.ts` and the `STEPS` list
  in `scripts/verify-quick-start.mjs` in the same change, or file a
  follow-up linked on LOAF-181. The feature's issue says which.
- **Before each Release** (its question asks), read the guide against what
  the Release ships; a big new feature gets its step, a changed or removed
  one is fixed.

Keys in the guide are never typed into its text: a chip names a command and
reads its live key (`QuickStartKeys`), so a rebinding or a new default shows
by itself.

## What's new stays current

After an update, the first window's sidebar shows a "Loafer updated" card
for a few minutes; clicked, the release notes open as pages in the command
bar's popup (LOAF-279). The notes are `kNotes` in
`overrides/chrome/browser/ui/loafer/whats_new/whats_new.cc`, newest first,
kept right per Release by the release process (LOAF-281):

- **A feature isn't finished until it has its note**, added at the top in
  the same commit, **unreleased** (`.release = ""`) and naming the issues it
  covers (`.issues = "278"`), in the exact shape the others have -- the
  scripts read it. New / Better / Fixed, a title and a sentence or two in
  plain words: no issue numbers, no file names, what a person would want to
  know. A New note is a page of its own with its icon (a name from
  `space_icons.ts`, or one of the command bar's own in `lucide_icons.ts`);
  Better and Fixed share the last page. After skipped updates the pages
  cover every Release since the one last run, each feature naming its own
  (LOAF-558).
- **A note about something with a setting names it** (LOAF-670), after the
  icon: `.setting = "top-buttons-row"`, the row's id in Loafer's Settings,
  and for a Better or Fixed note `.setting_text`, a line of a few words. The
  switch, or its few choices, then shows in What's new as it is set, so a
  person can change it right there; the words needn't say where in Settings
  it is. What is more than a switch gets a button instead: `.button = "Make a
  theme", .route = "look/make-theme"`, a place in Settings.
- **Work no one using Loafer sees** gets a line in `no_note.txt` beside it
  instead: `LOAF-<n> developer-only: <what>.`
- **Never write a version on a note.** A release is the commits since the
  last Release's tag (`v1.0.1`, or `release-0.8.66` before 0.9.0); an
  issue is in it when a commit's *subject* names it (a body's mentions are
  references). `scripts/release-notes.py check` says which issues since the
  last Release no note or no_note line covers. The notes also pick the
  Release's version: any New note makes it a MINOR, else a PATCH
  (DEVELOPING.md, "Versions"). At each Release the built commit is tagged
  `v<version>` and the notes it shipped are stamped with that version in a
  commit of their own.
- Before the first tag the last Release is the installed build's version
  file (`out/<dir>/loafer_version.txt`).
- Before each Release, read the notes against what it ships, as the quick
  start is. Chromium's line ("Chromium's latest
  security fixes", "Now on Chromium 156") is made from the version by
  itself; Chromium's own "Chrome was updated" toast is off (LOAF-280).

## Traps already paid for

- `pgrep -f` matches the shell running your own command; use `pgrep -x` or a
  character class.
- **zsh does not word-split an unquoted `$VAR`.** If your shell is zsh,
  `for f in $FILES` loops once over the whole string, and `cmd $FILES`
  passes one argument. That made a 26-file syntax check silently compile one
  file and read as an all-clear; the next build failed on a file it had
  "passed". Use an array, `${=FILES}`, or run the loop under `bash -c`. For
  any multi-file check, **count what was actually covered** and treat a
  mismatch as a failure.
- A WebUI bubble page is cached and reused: module-level code runs once, not
  once per open.
- A WebUI bubble needs `ShouldAutoResizeHost() { return true; }` or it is a
  25 px circle.
- Browser-chrome WebUI cannot show `prompt()` / `confirm()` -- build inline
  UI.
- `[hidden]` loses to any class with `display:`; keep the `[hidden] {
  display: none !important }` rule.
- `render()` in `sidebar.ts` keeps rows keyed by tab, pin and folder and
  updates them in place (LOAF-37). A row's listeners must read its state
  object, never values captured when the row was made -- the row outlives
  them. Inline UI that is not a row (a folder being named, the drop slot)
  stays unkeyed, and `reconcile()` leaves it where it is.
- `base::DictValue` / `base::ListValue` are the names (since M152).
- A generated file has **one owner layer**; a file ungoogled-chromium also
  edits must live in a layer after 05 (`scripts/lib/gen-layer.sh` enforces
  it). See docs/DEVELOPING.md, "One generator per file".
