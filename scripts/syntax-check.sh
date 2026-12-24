#!/usr/bin/env bash
# Compile-check C++ WITHOUT a build and WITHOUT touching the tree: takes the
# Dev build's real compiler command line for one chrome/browser/ui object,
# points it at a scratch copy of each file with our 20-ui patch applied (10-privacy's
# and 30-linux's too, or
# at the file in overrides/), adds -fsyntax-only, and runs it. Catches type
# and API errors in seconds instead of after a 2h build. Mojo-generated
# headers for NEW mojom methods do not exist until a build, so the sidebar
# page handler cannot be checked this way; everything else can.
#
#   ./scripts/syntax-check.sh chrome/browser/ui/loafer/spaces/spaces_service.cc \
#                             chrome/browser/ui/accelerator_table.cc ...
set -uo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
export PATH="$HOME/depot_tools:$PATH"
OUT="$CHROMIUM_SRC/out/Dev"
S="$(mktemp -d)"; trap 'rm -rf "$S"' EXIT
REPO="$PWD"; OV="$REPO/overrides"
# The object whose command line is borrowed: chrome/browser/ui's sources
# moved into chrome/browser:core upstream, and the old target's left-over
# ui.ninja is no longer in the build -- ninja then calls it unknown.
CMD=""
for REF in obj/chrome/browser/core/loafer_sidebar_web_view.o obj/chrome/browser/ui/ui/loafer_sidebar_web_view.o; do
  CMD=$(ninja -C "$OUT" -t commands "$REF" 2>/dev/null | grep -E "clang\+\+.*loafer_sidebar_web_view\.cc" | tail -1)
  [[ -n "$CMD" ]] && break
done
[[ -n "$CMD" ]] || { echo "error: no compile command for $REF (build out/Dev once)" >&2; exit 1; }
CMD=$(printf '%s' "$CMD" | sed 's/ -o [^ ]* / -o \/dev\/null /; s/^ccache //; s/ -MMD -MF [^ ]*//; s/ -fdebug-compilation-dir=[^ ]*//')

# Headers our patches change must be visible too: stage every patched header.
stage() {  # stage <tree-relative path>  -> path of the checked copy
  local f="$1"
  if [[ -f "$OV/$f" ]]; then echo "$OV/$f"; return; fi
  mkdir -p "$S/$(dirname "$f")"; cp "$CHROMIUM_SRC/$f" "$S/$f"
  local p
  for p in "$REPO/patches/20-ui/${f//\//-}.patch" "$REPO/patches/10-privacy/${f//\//-}.patch" \
           "$REPO/patches/30-linux/${f//\//-}.patch"; do
    [[ -f "$p" ]] && patch -s -p1 --no-backup-if-mismatch -d "$S" < "$p" >/dev/null 2>&1
  done
  echo "$S/$f"
}
for h in chrome/app/chrome_command_ids.h chrome/browser/ui/views/frame/browser_view.h; do stage "$h" >/dev/null; done

rc=0
for f in "$@"; do
  SRC=$(stage "$f")
  echo "=== $f"
  ( cd "$OUT" && eval "$(printf '%s' "$CMD" | sed -E "s#(-c )[^ ]*loafer_sidebar_web_view\.cc#\1$SRC#; s#clang\+\+ #clang++ -fsyntax-only -I$S -I$OV #")" ) 2>&1 \
    | sed 's/\x1b\[[0-9;]*m//g' | grep -E "error|warning: unused" | head -12
  [[ ${PIPESTATUS[0]} -eq 0 ]] || rc=1
done
exit $rc
