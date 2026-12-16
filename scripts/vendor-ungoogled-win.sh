#!/usr/bin/env bash
# Vendor the patches Loafer takes from ungoogled-chromium-windows into
# patches/05-ungoogled-win/ (LOAF-466).
#
# Unlike vendor-ungoogled.sh, which takes the whole series, this takes a
# chosen few: the Windows repo's other patches exist to build *on* Windows
# (Microsoft's resource compiler, ungoogled's own clang and Rust), and Loafer
# cross-compiles from Linux with Chromium's own tools. Every patch here goes
# onto every tree (docs/patching.md, platform layers), a Linux one too; the
# ones that can't are among those left out. The layer sorts right after
# 05-ungoogled, whose series these are written on top of.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

DEST="patches/05-ungoogled-win"
SUB="ungoogled-chromium/windows"

# Taken, in their series' order. Privacy, and building without Safe Browsing.
# Outside Windows code they touch only Safe Browsing (forced off, as every
# Loafer build already sets it), a header in a source list and an include;
# those files were compiled for Linux with them in (LOAF-466).
TAKE=(
  windows-disable-encryption.patch
  windows-disable-machine-id.patch
  windows-compile-mini-installer.patch
  windows-disable-event-log.patch
  windows-disable-rlz.patch
  windows-fix-building-without-safebrowsing.patch
  windows-fix-remove-unused-preferences-fields.patch
  windows-fix-missing-includes.patch
)

# Left out, and why. Any of the build fixes comes back if the first cross
# build shows it's needed.
declare -A LEAVE=(
  [windows-disable-reorder-fix-linking.patch]="building on Windows; rewrites chrome/BUILD.gn under Loafer's branding edit, so can't go onto every tree"
  [windows-disable-win-build-output.patch]="building on Windows"
  [windows-disable-rcpy.patch]="building on Windows (Microsoft's resource compiler)"
  [windows-fix-building-gn.patch]="building on Windows (gn bootstrap)"
  [windows-no-unknown-warnings.patch]="ungoogled's own clang"
  [windows-fix-rc.patch]="building on Windows (Microsoft's resource compiler)"
  [windows-fix-clang-format-exe.patch]="building on Windows"
  [windows-fix-command-ids.patch]="turns the Linux and Android blocks of chrome_command_ids.h into #if (0): can't go onto every tree"
  [windows-disable-download-warning-prompt.patch]="marks every download as safe, on Linux too; a decision for the Windows ports step"
  [windows-fix-rc-terminating-error.patch]="building on Windows (Microsoft's resource compiler)"
  [windows-disable-clang-version-check.patch]="ungoogled's own clang"
  [windows-fix-licenses-gn-path.patch]="building on Windows"
  [windows-fix-building-with-rust.patch]="ungoogled's own Rust"
  [windows-fix-complex-builtins.patch]="ungoogled's own clang"
  [windows-fix-unsupported-llvm-flags.patch]="ungoogled's own clang"
  [windows-fix-python.patch]="building on Windows"
  [windows-fix-typescript-lib-dom.patch]="building on Windows"
)

# --- the pinned upstream checkout ------------------------------------------
if [[ -d "$UNGOOGLED_WIN_CHECKOUT/.git" ]]; then
  git -C "$UNGOOGLED_WIN_CHECKOUT" fetch -q --tags
else
  echo ">> cloning ungoogled-chromium-windows"
  git clone -q "$UNGOOGLED_WIN_REPO" "$UNGOOGLED_WIN_CHECKOUT"
fi
git -C "$UNGOOGLED_WIN_CHECKOUT" checkout -q "$UNGOOGLED_WIN_TAG"
echo ">> ungoogled-chromium-windows @ $UNGOOGLED_WIN_TAG"

SRC="$UNGOOGLED_WIN_CHECKOUT/patches"
[[ -f "$SRC/series" ]] || { echo "error: no series file at $SRC" >&2; exit 1; }

# Every upstream patch is either taken or left out with a reason: a new one
# stops the run rather than being silently skipped.
declare -A TAKEN=()
for p in "${TAKE[@]}"; do TAKEN[$p]=1; done
NEW=()
mapfile -t UPSTREAM < <(sed -e 's/#.*//' -e 's/[[:space:]]*$//' "$SRC/series" | grep -v '^$')
for rel in "${UPSTREAM[@]}"; do
  name="${rel#"$SUB/"}"
  [[ -n "${TAKEN[$name]:-}" || -n "${LEAVE[$name]:-}" ]] || NEW+=("$rel")
done
if (( ${#NEW[@]} )); then
  echo "!! upstream has patches this script doesn't know; take or leave each:" >&2
  printf '   %s\n' "${NEW[@]}" >&2
  exit 1
fi

# --- rebuild the vendored layer from scratch --------------------------------
rm -rf "$DEST"
mkdir -p "$DEST/$SUB"
# Their licence travels with their patches (CREDITS.md).
cp "$UNGOOGLED_WIN_CHECKOUT/LICENSE" "$DEST/LICENSE"
{
  echo "# Vendored from ungoogled-chromium-windows $UNGOOGLED_WIN_TAG: the patches Loafer takes."
  echo "# Regenerate with scripts/vendor-ungoogled-win.sh -- do not hand-edit."
  echo
} > "$DEST/series"
COPIED=0
for rel in "${UPSTREAM[@]}"; do
  name="${rel#"$SUB/"}"
  [[ -n "${TAKEN[$name]:-}" ]] || continue
  [[ -f "$SRC/$rel" ]] || { echo "error: $rel is in the series but not on disk" >&2; exit 1; }
  cp "$SRC/$rel" "$DEST/$rel"
  echo "$rel" >> "$DEST/series"
  COPIED=$(( COPIED + 1 ))
done
(( COPIED == ${#TAKE[@]} )) || {
  echo "error: took $COPIED of ${#TAKE[@]}; upstream dropped or renamed one of TAKE" >&2; exit 1; }

{
  echo "Vendored from ungoogled-chromium-windows \`$UNGOOGLED_WIN_TAG\` by"
  echo "\`scripts/vendor-ungoogled-win.sh\` (LOAF-466). Do not edit by hand."
  echo
  echo "**Taken** (${#TAKE[@]}): privacy, and building without Safe Browsing."
  for p in "${TAKE[@]}"; do echo "- \`$p\`"; done
  echo
  echo "**Left out** (${#LEAVE[@]}): Loafer cross-compiles from Linux with Chromium's own tools."
  for rel in "${UPSTREAM[@]}"; do
    name="${rel#"$SUB/"}"
    [[ -n "${LEAVE[$name]:-}" ]] && echo "- \`$name\`: ${LEAVE[$name]}"
  done
} > "$DEST/VENDORED.md"
echo ">> vendored $COPIED patches (${#LEAVE[@]} left out) -> $DEST"
