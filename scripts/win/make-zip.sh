#!/usr/bin/env bash
# The portable Windows zip (LOAF-497): a Windows out dir's runtime files
# under Loafer/, for an install by hand or the test VM. The installer is
# the way to install; this is the folder it installs, to unpack anywhere.
#
#   scripts/win/make-zip.sh <out dir name> <zip>     e.g. Win-Release Loafer-1.0.1-win-x64.zip
#
# What goes in is what the browser needs at run time, as GN lists it
# (`gn desc ... runtime_deps`), less what only builds and debugs use: .pdb,
# .lib, .exp, .ilk, gen/ and pyproto/. Run after scripts/win/sign.sh, the
# zip holds the signed files. Refuses an out dir without loafer.exe or the
# ad blocker's lists, which the browser needs (LOAF-486).
#
# The version's assembly manifest (<a.b.c.d>.manifest, beside loafer.exe,
# which won't start without it: "side-by-side configuration is incorrect")
# is the out dir's own, named by the version it was built at: GN names the
# one of the tree's version now, which isn't there when the tree has moved
# on since. The one loafer.exe asks for (scripts/win/exe-manifest.py, from
# its own manifest, LOAF-552) must be in the zip, and so must every DLL its
# programs import (scripts/win/pe-deps.py).
set -euo pipefail
cd "$(dirname "$0")/../.."
source ./config.sh
[[ $# == 2 ]] || { echo "usage: make-zip.sh <out dir name> <zip>" >&2; exit 2; }
OUT_NAME="$1"; ZIP="$(realpath -m "$2")"
RT="$CHROMIUM_SRC/out/$OUT_NAME"
[[ -f "$RT/loafer.exe" ]] || { echo "make-zip: no loafer.exe in out/$OUT_NAME" >&2; exit 1; }
command -v bsdtar >/dev/null || { echo "make-zip: bsdtar isn't installed" >&2; exit 1; }
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/loafer-zip.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
LIST="$STAGE/list"
( cd "$CHROMIUM_SRC" && gn desc "out/$OUT_NAME" //chrome:chrome runtime_deps ) \
  | sed 's#^\./##' | grep -v -E '\.pdb$|^gen/|^pyproto/|\.lib$|\.exp$|\.ilk$' \
  | ( cd "$RT" && while read -r f; do [[ -e "$f" ]] && echo "$f"; done ) >"$LIST" || true
grep -v -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\.manifest$' "$LIST" >"$LIST.x" || true
mv "$LIST.x" "$LIST"
ASM="$(python3 scripts/win/exe-manifest.py "$RT")" || exit 1
echo "$ASM" >>"$LIST"
python3 scripts/win/pe-deps.py "$RT" >>"$LIST" || exit 1
sort -u -o "$LIST" "$LIST"
for need in loafer.exe chrome.dll loafer_adblock/easylist.txt; do
  grep -qx "$need" "$LIST" || { echo "make-zip: $need isn't among the runtime files" >&2; exit 1; }
done
mkdir "$STAGE/Loafer"
tar -C "$RT" --hard-dereference -cf - -T "$LIST" | tar -C "$STAGE/Loafer" -xf -
rm -f "$ZIP"
( cd "$STAGE" && bsdtar --format zip -cf "$ZIP" Loafer )
echo "make-zip: $(wc -l <"$LIST") files, $(du -sh "$STAGE/Loafer" | cut -f1) unpacked, $(du -h "$ZIP" | cut -f1) zipped: $ZIP"
