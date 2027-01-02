#!/usr/bin/env bash
# Loafer's own version. VERSION holds one of two forms:
#
# - MAJOR.MINOR (LOAF-170, up to the first Release of LOAF-418's versions):
#   "0.8.47 (a7e7f28)", BUILD counting the built commits since VERSION last
#   changed, bumped by hand before 0.9.0.
# - MAJOR.MINOR.PATCH (LOAF-418): the last Release's version, written by the
#   Release in a commit of its own. That commit is "1.0.1 (a7e7f28)"; a build
#   after it "1.0.1+47 (c0ffee1)", 47 built commits since that Release. The
#   next Release's version is picked at that Release, from its notes.
#
# The count is of the commits since VERSION last changed that change what
# goes into the browser, and the hash is the last such commit, with "+" when
# those files have uncommitted changes. Chromium's version stays what sites
# see (the user agent).
#
# A commit that only touches the checks, the docs or the tooling around the
# build (NOT_BUILT below) moves neither (LOAF-322): a test fixed on an
# upgrade branch once made 0.6.1 into 0.6.2 and the resumed chain rebuilt
# Dev and Release for 48 minutes with nothing in the browser changed. The
# hash still says exactly what's in a build: the last commit that changed it.
#
#   scripts/version.sh                        0.1.47 (a7e7f28), 1.0.1+47 (c0ffee1)
#   scripts/version.sh --short                0.1.47, 1.0.1+47
#   scripts/version.sh --unchanged-since SHA  exit 0 when nothing built has
#                                             changed from SHA to the working
#                                             tree, 1 when it has
#   scripts/version.sh --built-changed A B    the built files that differ
#                                             between commits A and B, one a
#                                             line (the export between
#                                             Releases, LOAF-520)
set -euo pipefail
cd "$(dirname "$0")/.."

# Never part of the browser: the checks and their helpers, the screenshot and
# memory scripts, the build's own tooling, packaging and the docs -- the brand
# kit's guide, tokens, references, proofs and sources too, as gen-branding.sh
# reads only its SVGs (and packaging its PNGs and platform icons). Anything
# not listed counts -- a new file is built until it's added here.
NOT_BUILT=(
  ':(exclude)scripts/verify-*' ':(exclude)scripts/watch/'
  ':(exclude)scripts/lib/png.mjs' ':(exclude)scripts/lib/png-write.mjs'
  ':(exclude)scripts/lib/browser-exit.mjs' ':(exclude)scripts/lib/browser-close.mjs'
  ':(exclude)scripts/lib/settings-window.mjs' ':(exclude)scripts/lib/space-sheet.mjs'
  ':(exclude)scripts/lib/profile-file.mjs' ':(exclude)scripts/lib/browser-file.mjs'
  # An empty file Release 1.1.1 shipped, deleted since (LOAF-613). The line
  # stays until the next Release: without it the deletion counts as built, and
  # a --docs export is refused.
  ':(exclude)scripts/tmp-ssh-probe.mjs'
  ':(exclude)scripts/lib/fake-pointer.c' ':(exclude)scripts/lib/drop-target.c'
  ':(exclude)scripts/screenshots.sh' ':(exclude)scripts/screenshots.mjs'
  # The made-up websites in the pictures, and the page they replaced (LOAF-611).
  ':(exclude)scripts/lib/demo/' ':(exclude)scripts/lib/demo-news.html'
  ':(exclude)scripts/measure-memory.mjs' ':(exclude)scripts/soak-memory.mjs'
  ':(exclude)scripts/gen-ubo-scriptlets.mjs' ':(exclude)scripts/gen-ubo-resources.py'
  # The update manifest's signing (LOAF-498): the release's, not the browser's.
  ':(exclude)scripts/sign-update.mjs'
  # Fetches the newest lists into overrides/, which count (LOAF-672).
  ':(exclude)scripts/refresh-lists.sh' ':(exclude)scripts/lib/check-lists.py'
  ':(exclude)scripts/chain/' ':(exclude)scripts/publish/' ':(exclude)scripts/win/' ':(exclude)scripts/version.sh' ':(exclude)scripts/release-notes.py'
  ':(exclude)overrides/chrome/browser/ui/loafer/whats_new/no_note.txt'
  ':(exclude)scripts/package-arch.sh' ':(exclude)scripts/install-desktop.sh'
  ':(exclude)scripts/lib/desktop-entries.sh' ':(exclude)packaging/'
  # Every document, wherever it is: no .md goes into the browser (LOAF-626).
  ':(exclude)*.md' ':(exclude)docs/'
  ':(exclude)brand/kit/tokens.*'
  ':(exclude)brand/kit/checksums.sha256'
  ':(exclude)brand/kit/reference/' ':(exclude)brand/proofs/' ':(exclude)brand/src/'
  ':(exclude)brand/out/' ':(exclude)brand/scripts/' ':(exclude)brand/kit/scripts/'
  ':(exclude).claude/' ':(exclude)private/'
  ':(exclude).github/'
  # The sync meeting point (LOAF-427): a server of its own, not the browser.
  ':(exclude)server/'
)
BUILT=(. "${NOT_BUILT[@]}")

if [[ "${1:-}" == "--built-changed" ]]; then
  git diff --name-only "${2:?usage: version.sh --built-changed <A> <B>}" \
    "${3:?usage: version.sh --built-changed <A> <B>}" -- "${BUILT[@]}"
  exit $?
fi
if [[ "${1:-}" == "--unchanged-since" ]]; then
  sha="${2:?usage: version.sh --unchanged-since <commit>}"
  git cat-file -e "$sha^{commit}" 2>/dev/null || exit 1
  git diff --quiet "$sha" -- "${BUILT[@]}"
  exit $?
fi

base=$(tr -d '[:space:]' < VERSION)
[[ "$base" =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]] \
  || { echo "error: VERSION must be MAJOR.MINOR.PATCH (or, before LOAF-418's first Release, MAJOR.MINOR), not '$base'" >&2; exit 1; }
patch="${BASH_REMATCH[1]}"
since=$(git log -1 --format=%H -- VERSION)
# The commit a Release makes once it's installed, stamping the notes it
# shipped with its version (LOAF-281), counts as nothing (LOAF-568): it
# turns `.release = ""` into `.release = "<VERSION>"` in What's new's notes,
# and a note with no release is this build's own, so the browser does the
# same before and after. Counted, main read "1.0.0+1" the moment 1.0.0 was
# out. Anything else in such a commit, or a stamp with another version,
# counts.
NOTES_CC=overrides/chrome/browser/ui/loafer/whats_new/whats_new.cc
stamp_only() {
  [[ "$(git diff-tree --no-commit-id --name-only -r "$1" -- "${BUILT[@]}")" == "$NOTES_CC" ]] || return 1
  local re='s/\.release = "('"${base//./\\.}"')?"/.release = ""/g'
  cmp -s <(git show "$1^:$NOTES_CC" 2>/dev/null | sed -E "$re") <(git show "$1:$NOTES_CC" | sed -E "$re")
}
build=0
if [[ -n "$since" ]]; then
  while read -r c; do
    stamp_only "$c" || build=$(( build + 1 ))
  done < <(git rev-list "$since"..HEAD -- "${BUILT[@]}")
fi
if [[ -n "$patch" ]]; then
  short="$base"; (( build > 0 )) && short="$base+$build"
else
  short="$base.$build"
fi
if [[ "${1:-}" == "--short" ]]; then
  echo "$short"
  exit 0
fi
hash=""
while read -r c; do
  stamp_only "$c" && continue
  hash=$(git rev-parse --short=7 "$c"); break
done < <(git log --format=%H -- "${BUILT[@]}")
dirty=""
git diff --quiet HEAD -- "${BUILT[@]}" || dirty="+"
echo "$short ($hash$dirty)"
