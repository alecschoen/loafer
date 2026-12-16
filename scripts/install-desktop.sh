#!/usr/bin/env bash
# Install the .desktop entry and hicolor icons for the local user.
#
#   ./scripts/install-desktop.sh                 the launcher follows config.sh
#   ./scripts/install-desktop.sh --out Release   the launcher runs out/Release
#
# This is NOT part of the build. The binary sets WM_CLASS from the patched
# GetDesktopName(), but a taskbar only shows a proper name and icon if a
# matching .desktop file exists on disk with StartupWMClass pointing back at
# that class. Both halves are required; patching the source alone is why a
# branded build can still show a generic entry.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/desktop-entries.sh

# Which build the installed Loafer runs (LOAF-99). Without --out it follows
# config.sh's OUT_DIR, as it always did; with it, the launcher pins that
# build, so the icon runs Release while scripts/run.sh (LOAFER_OUT=Dev) keeps
# running test builds.
PIN_OUT=""
if [[ "${1:-}" == "--out" ]]; then
  PIN_OUT="${2:?usage: $0 [--out <out dir name>]}"
  [[ -x "$(loafer_bin "$CHROMIUM_SRC/out/$PIN_OUT")" ]] \
    || { echo "error: no browser binary in $CHROMIUM_SRC/out/$PIN_OUT" >&2; exit 1; }
fi

APPS="$HOME/.local/share/applications"
ICONS="$HOME/.local/share/icons/hicolor"
KIT="$PWD/brand/kit/platform/linux/hicolor"
LAUNCHER="$HOME/.local/bin/$PRODUCT_NAME_LOWER"

[[ -d "$KIT" ]] || { echo "error: no icons at $KIT" >&2; exit 1; }
# Any out dir's browser will do. Not `ls out/*/chrome out/*/loafer`: ls
# fails when either pattern matches nothing, and only stale pre-0.2
# "chrome" binaries kept that passing (LOAF-155).
built=0
for d in "$CHROMIUM_SRC"/out/*/; do [[ -x "$(loafer_bin "${d%/}")" ]] && built=1; done
(( built )) || { echo "error: no built binary under $CHROMIUM_SRC/out -- build first" >&2; exit 1; }

# The entry does not point at a specific out/ dir. It goes through a stable
# launcher that runs scripts/run.sh, which picks the build from config.sh
# (override per launch with LOAFER_OUT=Release). Rebuilding never needs a
# reinstall.
mkdir -p "$(dirname "$LAUNCHER")"
if [[ -n "$PIN_OUT" ]]; then
  cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
# The installed Loafer runs out/$PIN_OUT (scripts/install-desktop.sh --out).
LOAFER_OUT="$PIN_OUT" exec "$PWD/scripts/run.sh" "\$@"
EOF
else
  cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
exec "$PWD/scripts/run.sh" "\$@"
EOF
fi
chmod 755 "$LAUNCHER"
echo ">> $LAUNCHER -> scripts/run.sh${PIN_OUT:+ (out/$PIN_OUT)}"
BIN="$LAUNCHER"

# The menu entry, and a hidden one named after the app id (LOAF-179).
write_desktop_entries "$BIN" "$APPS"
echo ">> $APPS/$PRODUCT_NAME_LOWER.desktop, and $BUNDLE_ID.desktop (hidden)"

n=0
for d in "$KIT"/*/apps; do
  [[ -d "$d" ]] || continue
  size="$(basename "$(dirname "$d")")"
  src="$d/loafer.png"
  [[ -f "$src" ]] || continue
  mkdir -p "$ICONS/$size/apps"
  cp "$src" "$ICONS/$size/apps/$PRODUCT_NAME_LOWER.png"
  n=$(( n + 1 ))
done
echo ">> installed $n icon sizes into $ICONS"

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true
command -v gtk-update-icon-cache   >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$ICONS" 2>/dev/null || true

echo ">> done. Log out and back in if the taskbar still shows the old entry --"
echo "   some shells cache WM_CLASS to .desktop mappings for the session."
