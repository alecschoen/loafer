#!/usr/bin/env bash
# Windows' icons and Start menu tiles from the brand kit (LOAF-475), from
# the sources render-icons.sh uses for every product_logo. Run by
# render-icons.sh, or alone for these only.
#
#   chromium/win/chromium.ico      the executable's and the windows' icon
#   chromium/win/chromium_doc.ico  an .html file's icon once Loafer is the
#   chromium/win/chromium_pdf.ico    default browser; the app's, as Linux's
#   chromium/win/app_list.ico        files show the app's own
#   chromium/win/tiles/*.png       the Start menu tile, at Chromium's sizes
#
# incognito.ico, isolated.ico and omnibox_everywhere.ico carry no logo and
# stay Chromium's. Every .ico holds 16 to 256 as PNG entries, as the kit's
# own platform/windows/loafer.ico, written by the kit's create-ico.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."
KIT="$PWD/kit"
ROOT="$(cd .. && pwd)"
OVR="$ROOT/overrides/chrome/app/theme/chromium/win"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
command -v rsvg-convert >/dev/null || { echo "error: needs rsvg-convert (librsvg)" >&2; exit 1; }

# librsvg, not render-icons.sh's headless screenshot: Loafer's own build
# screenshots nothing headless (its shell has no page at that size), and an
# icon needs no browser.
render() { rsvg-convert -w "$2" -h "$3" -o "$4" "$1"; }
icon_src() { [[ "$1" -lt 48 ]] && echo "$KIT/svg/loafer-favicon.svg" || echo "$KIT/svg/loafer-app-icon-rounded.svg"; }

mkdir -p "$OVR/tiles"
pngs=()
for s in 16 24 32 48 64 128 256; do
  render "$(icon_src "$s")" "$s" "$s" "$TMP/icon-$s.png"
  pngs+=("$TMP/icon-$s.png")
done
for ico in chromium.ico chromium_doc.ico chromium_pdf.ico app_list.ico; do
  node "$KIT/scripts/create-ico.mjs" "$OVR/$ico" "${pngs[@]}"
  printf '  %-58s %s\n' "chromium/win/$ico" "16-256"
done
render "$KIT/svg/loafer-app-icon-rounded.svg" 600 600 "$OVR/tiles/Logo.png"
printf '  %-58s %s\n' "chromium/win/tiles/Logo.png" "600x600"
render "$KIT/svg/loafer-app-icon-rounded.svg" 176 176 "$OVR/tiles/SmallLogo.png"
printf '  %-58s %s\n' "chromium/win/tiles/SmallLogo.png" "176x176"
