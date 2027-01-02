#!/usr/bin/env bash
# Package a Release build as an Arch package, for installing Loafer on another
# Arch machine (LOAF-156): copy the file over, then `sudo pacman -U` it.
#
#   ./scripts/package-arch.sh                 the build the launcher runs
#   ./scripts/package-arch.sh --out Release2  a specific out/ dir
#   ./scripts/package-arch.sh --rel 2         the same build packed again
#   ./scripts/package-arch.sh --force         replace a package of the same
#                                             name that's already there, or
#                                             pack a build from uncommitted
#                                             changes
#   ./scripts/package-arch.sh --release       the package a GitHub release
#                                             carries (LOAF-584), below
#
# --release: packed in an empty Arch container (docker, archlinux:latest),
# because makepkg writes the folder it worked in, the packager and every
# package installed on the machine into what it makes; a package that still
# names this machine's home folder is refused and deleted. It also carries the
# marker (LOAF-602) by which Loafer knows to tell its user about a newer
# release: a package made without --release never looks for one.
#
# Writes $LOAFER_PKG_DIR (default $HOME/src/.pkgs)/loafer-<Loafer version>-<rel>-x86_64.pkg.tar.zst, e.g.
# loafer-0.4.12-1 (LOAF-220): Loafer's own version, the one Settings > About
# shows. The commit and Chromium's version are in the package's description.
# Packages before LOAF-220 carried Chromium's (154.0.8037.57-5), which pacman
# ranks above 0.x: the first of these installs on a machine with an old one
# as a "downgrade", once. The maintainer chose that over an epoch.
# Nothing is compiled: the files are the ones Chromium's own Linux installer
# ships (chrome/installer/linux/common/installer.py), staged with reflink
# copies, and makepkg strips and packs them. The build is portable to any
# current x86-64 Arch system: target_cpu = "x64" with no -march, and built
# against Chromium's pinned Debian sysroot.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/desktop-entries.sh

OUT=""; REL=1; FORCE=0; RELEASE=0
while (( $# )); do
  case "$1" in
    --out) OUT="${2:?}"; shift 2 ;;
    --rel) REL="${2:?}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --release) RELEASE=1; shift ;;
    *) echo "usage: $0 [--out <out dir>] [--rel N] [--force] [--release]" >&2; exit 2 ;;
  esac
done
# Default: the build the installed launcher runs.
[[ -n "$OUT" ]] || OUT=$(sed -n 's/.*LOAFER_OUT="\([^"]*\)".*/\1/p' "$HOME/.local/bin/$PRODUCT_NAME_LOWER" 2>/dev/null | head -1)
[[ -n "$OUT" ]] || { echo "error: no --out given and no installed launcher to follow" >&2; exit 1; }
B="$CHROMIUM_SRC/out/$OUT"
EXE="$(loafer_bin "$B")"
[[ -x "$EXE" ]] || { echo "error: no build at $B" >&2; exit 1; }
# Loafer's own names since 0.2 (LOAF-179); the launcher runs /opt/loafer/loafer.
[[ "$(basename "$EXE")" == "$PRODUCT_NAME_LOWER" ]] \
  || { echo "error: out/$OUT's binary is still named $(basename "$EXE"); rebuild it" >&2; exit 1; }
# A component build (Dev) can't be packaged (LOAF-167): its chrome needs
# hundreds of separate libraries, and the package takes the handful a
# monolithic build has. One from out/Dev had 6 and wouldn't have started.
# args.gn can set it twice (the common args, then dev.gni's); the last wins.
if grep '^is_component_build' "$B/args.gn" | tail -1 | grep -q 'true'; then
  echo "error: out/$OUT is a component build (Dev), which can't be packaged: build Release" >&2
  exit 1
fi
grep -q '^is_official_build = true' "$B/args.gn" ||
  echo "warning: out/$OUT is not an official (Release) build; it will be slower" >&2

CHROMIUM_VER=$("$EXE" --version | awk '{print $NF}')
[[ "$CHROMIUM_VER" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "error: can't read Chromium's version ('$CHROMIUM_VER')" >&2; exit 1; }
# Loafer's version is the build's, never the repo's, which may have moved on
# since: build.sh records it in the out dir once a build succeeds. A build
# from before that has it only in the binary, as kLoaferVersion's UTF-16
# string (loafer_version.h); finding it there reads the whole file, ~30 s.
STAMP="$(cat "$B/loafer_version.txt" 2>/dev/null || true)"
if [[ -z "$STAMP" ]]; then
  echo ">> no loafer_version.txt in out/$OUT (built before LOAF-220): reading the version from the binary"
  STAMP="$(python3 - "$EXE" <<'PY'
import mmap, re, sys
with open(sys.argv[1], 'rb') as f:
    m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
    pat = re.compile(rb'(?:[0-9]\x00){1,3}\.\x00(?:[0-9]\x00){1,3}\.\x00(?:[0-9]\x00){1,5} \x00\(\x00(?:[0-9a-f]\x00){7}(?:\+\x00)?\)\x00')
    found = {x.group().decode('utf-16le') for x in pat.finditer(m)}
    if len(found) == 1: print(found.pop())
PY
)"
fi
[[ "$STAMP" =~ ^([0-9]+\.[0-9]+\.[0-9]+)(\+([0-9]+))?\ \(([0-9a-f]{7})(\+?)\)$ ]] \
  || { echo "error: can't read Loafer's version from out/$OUT ('$STAMP')" >&2; exit 1; }
# A Release's 1.0.1 is pkgver 1.0.1; a build 47 commits after it, 1.0.1+47
# (LOAF-418), is 1.0.1.r47.g<commit> -- pacman puts it after 1.0.1 and before
# 1.0.2, as vercmp says (pkgver can't hold the "+").
VER="${BASH_REMATCH[1]}"; COMMIT="${BASH_REMATCH[4]}${BASH_REMATCH[5]}"
[[ -n "${BASH_REMATCH[3]}" ]] && VER="$VER.r${BASH_REMATCH[3]}.g${BASH_REMATCH[4]}"
# A build from uncommitted changes has no commit that says what's in it.
if [[ "$COMMIT" == *+ && $FORCE -eq 0 ]]; then
  echo "error: out/$OUT was built from uncommitted changes ($STAMP); commit and rebuild, or --force to pack it anyway" >&2
  exit 1
fi
[[ "$REL" =~ ^[0-9]+$ ]] || { echo "error: --rel must be a number" >&2; exit 1; }

DEST="${LOAFER_PKG_DIR:-$HOME/src/.pkgs}"; WORK="$DEST/work-$VER"
# A package already there isn't replaced unasked (LOAF-167): one from a
# broken build once silently replaced the good package of the same name.
PKG="$DEST/$PRODUCT_NAME_LOWER-$VER-$REL-x86_64.pkg.tar.zst"
if [[ -f "$PKG" && $FORCE -eq 0 ]]; then
  echo "error: $(basename "$PKG") is already there; use --rel $((REL + 1)) for a new one, or --force to replace it" >&2
  exit 1
fi
rm -rf "$WORK"; mkdir -p "$WORK/stage/opt/locales" "$WORK/stage/icons"
trap 'rm -rf "$WORK"' EXIT

echo ">> staging Loafer $STAMP (Chromium $CHROMIUM_VER) from out/$OUT"
FILES=("$PRODUCT_NAME_LOWER" "${PRODUCT_NAME_LOWER}_crashpad_handler"
       libEGL.so libGLESv2.so libvk_swiftshader.so vk_swiftshader_icd.json libvulkan.so.1
       libqt5_shim.so libqt6_shim.so
       resources.pak chrome_100_percent.pak chrome_200_percent.pak
       icudtl.dat v8_context_snapshot.bin snapshot_blob.bin)
for f in "${FILES[@]}"; do
  [[ -e "$B/$f" ]] || { echo "error: out/$OUT has no $f" >&2; exit 1; }
  cp --reflink=auto -p "$B/$f" "$WORK/stage/opt/"
done
cp --reflink=auto -p "$B"/locales/*.pak "$WORK/stage/opt/locales/"
n_loc=$(ls "$WORK/stage/opt/locales" | wc -l)
(( n_loc > 0 )) || { echo "error: no locales in out/$OUT" >&2; exit 1; }
# The blocker's lists as this Loafer shipped them (LOAF-381), read from
# loafer_adblock/ beside the binary: without them it blocks nothing until an
# update downloads lists (LOAF-486).
mkdir -p "$WORK/stage/opt/loafer_adblock"
for f in easylist.txt easyprivacy.txt ublock-filters.txt ublock-quick-fixes.txt resources.json; do
  [[ -s "$B/loafer_adblock/$f" ]] || { echo "error: out/$OUT has no loafer_adblock/$f" >&2; exit 1; }
  cp --reflink=auto -p "$B/loafer_adblock/$f" "$WORK/stage/opt/loafer_adblock/"
done
# American English spell checking, shipped as Arch's Firefox ships it
# (LOAF-270); other languages come from the system's hunspell-* packages.
[[ -d "$B/dictionaries" ]] || { echo "error: out/$OUT has no dictionaries/ (built before LOAF-270?)" >&2; exit 1; }
mkdir -p "$WORK/stage/opt/dictionaries"
cp --reflink=auto -p "$B"/dictionaries/*.bdic "$WORK/stage/opt/dictionaries/"

# update_service.h's kMarkerFile.
(( RELEASE )) && echo "From https://github.com/alecschoen/loafer/releases: Loafer tells you when a newer one is out." \
  >"$WORK/stage/opt/loafer_from_github"

cp packaging/arch/loafer.sh "$WORK/stage/loafer.sh"
# The menu entry, and a hidden one named after the app id (LOAF-179).
write_desktop_entries "/usr/bin/$PRODUCT_NAME_LOWER" "$WORK/stage/applications"
KIT=brand/kit/platform/linux/hicolor
for d in "$KIT"/*/apps; do
  size="$(basename "$(dirname "$d")")"
  for src in "$d"/loafer.png "$d"/loafer.svg; do
    [[ -f "$src" ]] || continue
    mkdir -p "$WORK/stage/icons/hicolor/$size/apps"
    cp "$src" "$WORK/stage/icons/hicolor/$size/apps/$PRODUCT_NAME_LOWER.${src##*.}"
  done
done

# Licences (LOAF-135): Loafer's (MPL-2.0) and its credits, Chromium's and
# ungoogled-chromium's (BSD-3). The third-party notices are compiled into the
# browser (loafer://credits).
mkdir -p "$WORK/stage/licenses"
cp LICENSE "$WORK/stage/licenses/LICENSE"
cp CREDITS.md "$WORK/stage/licenses/CREDITS.md"
cp "$CHROMIUM_SRC/LICENSE" "$WORK/stage/licenses/LICENSE.chromium"
cp "$UNGOOGLED_CHECKOUT/LICENSE" "$WORK/stage/licenses/LICENSE.ungoogled-chromium"
# What Loafer bundles that loafer://credits doesn't list: the interface fonts
# (OFL-1.1) and Lucide's icons (ISC, some Feather's, MIT) built into
# resources.pak; and the licences of the blocker's lists in loafer_adblock/.
for face in overrides/ui/webui/resources/fonts/loafer/*/; do
  cp "$face/OFL.txt" "$WORK/stage/licenses/OFL.$(basename "$face").txt"
done
cp overrides/chrome/browser/resources/loafer_sidebar/LICENSE.lucide "$WORK/stage/licenses/LICENSE.lucide"
cp overrides/chrome/browser/ui/loafer/adblock/third_party/easylist/LICENSE "$WORK/stage/licenses/LICENSE.easylist"
cp overrides/chrome/browser/ui/loafer/adblock/third_party/ublock/LICENSE "$WORK/stage/licenses/LICENSE.ublock-origin"

# Google's Widevine CDM never goes in a package (LOAF-8): its licence
# forbids distributing it without an agreement with Google. Users fetch it
# from Google themselves, from Settings or a site's prompt.
CDM_FOUND="$(find "$WORK/stage" \( -iname 'WidevineCdm' -o -iname 'libwidevinecdm*' \) -print -quit)"
[[ -z "$CDM_FOUND" ]] || { echo "error: the package would carry Widevine (${CDM_FOUND#"$WORK/stage/"}); it must never be shipped" >&2; exit 1; }

sed -e "s|@PKGVER@|$VER|" -e "s|@PKGREL@|$REL|" -e "s|@CHROMIUM@|$CHROMIUM_VER|" -e "s|@COMMIT@|$COMMIT|" \
  packaging/arch/PKGBUILD.in >"$WORK/PKGBUILD"
echo ">> makepkg (stripping and compressing takes a few minutes)"
if (( RELEASE )); then
  mkdir -p "$WORK/made"
  docker run --rm -v "$WORK:/in:ro" -v "$WORK/made:/out" archlinux:latest bash -ec "
    pacman -Syu --noconfirm --needed base-devel
    useradd -m build; mkdir /build; cp -a /in/PKGBUILD /in/stage /build/; chown -R build /build
    cd /build; su build -c 'PKGDEST=/build makepkg --nodeps --noconfirm --skipinteg'
    cp /build/*.pkg.tar.zst /out/; chown $(id -u):$(id -g) /out/*" >"$DEST/makepkg-$VER.log" 2>&1 || {
    echo "error: packing in the Arch container failed; see $DEST/makepkg-$VER.log" >&2; exit 1; }
  # Nothing of this machine in it: not its paths, not who packed it.
  mkdir "$WORK/look"; bsdtar -xf "$WORK/made/$(basename "$PKG")" -C "$WORK/look"
  if FOUND="$(grep -rlaF -- "$HOME" "$WORK/look")"; then
    echo "error: the package names this machine's home folder, in: ${FOUND//$WORK\/look\//}" >&2; exit 1
  fi
  grep -qx 'packager = Unknown Packager' "$WORK/look/.PKGINFO" && grep -qx 'builddir = /build' "$WORK/look/.BUILDINFO" || {
    echo "error: the package says who packed it, or where" >&2; exit 1; }
  mv "$WORK/made/$(basename "$PKG")" "$PKG"
else
  ( cd "$WORK" && PKGDEST="$DEST" makepkg --force --nodeps --noconfirm --skipinteg >"$WORK/../makepkg-$VER.log" 2>&1 ) || {
    echo "error: makepkg failed; see $DEST/makepkg-$VER.log" >&2; exit 1; }
fi

[[ -f "$PKG" ]] || { echo "error: makepkg made no $PKG" >&2; exit 1; }
echo ">> $PKG ($(du -h "$PKG" | cut -f1), $n_loc locales)"
echo "   on the laptop: sudo pacman -U $(basename "$PKG")"
