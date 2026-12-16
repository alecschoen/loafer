#!/usr/bin/env bash
# Rasterise the brand SVGs into EVERY Chromium product_logo asset.
#
# Two lessons are baked into this script.
#
# 1. The kit's own build-assets.sh screenshotted each SVG with
#    --window-size=N,N. That does not scale -- it renders at the file's
#    intrinsic size (928-1024px) and captures the top-left NxN corner of
#    transparent padding. Every raster below ~256px came out blank.
#
# 2. Chromium keeps 25 product_logo assets across FIVE directories, not one.
#    The Linux window icon comes from default_100_percent/chromium/ and
#    chromium/linux/ -- not from chromium/, which is the obvious-looking
#    directory and the one an earlier pass wrongly assumed was the whole set.
#
# So this script does not carry a hand-written size list. It enumerates the
# assets that actually exist in the tree and replaces each at its own exact
# pixel dimensions. Anything upstream adds is picked up automatically.
set -euo pipefail
cd "$(dirname "$0")/.."
KIT="$PWD/kit"
ROOT="$(cd .. && pwd)"
OVR="$ROOT/overrides/chrome/app/theme"
source "$ROOT/config.sh"
CHROME="${CHROME:-$CHROMIUM_SRC/out/Default/chrome}"
THEME="${THEME:-$CHROMIUM_SRC/chrome/app/theme}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

[[ -x "$CHROME" ]] || { echo "error: no chrome at $CHROME" >&2; exit 1; }
[[ -d "$THEME"  ]] || { echo "error: no theme dir at $THEME (run scripts/sync.sh)" >&2; exit 1; }

# render <svg> <w> <h> <out.png> [white]
render() {
  local svg="$1" w="$2" h="$3" out="$4" white="${5:-}"
  # A fully transparent PNG is near-constant in size regardless of dimensions
  # (~108-300 bytes) because it is one uniform colour, while a real icon is
  # several times that even at 16px. So the floor barely scales -- an earlier
  # (w*h)/8 formula demanded 8312 bytes of a genuine 7519-byte 256px icon.
  local floor=$(( 250 + (w * h) / 500 ))
  local filt="" attempt=1 bytes=0
  [[ -n "$white" ]] && filt="filter:brightness(0) invert(1);"

  cat > "$TMP/page.html" <<HTML
<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}
img{display:block;width:${w}px;height:${h}px;${filt}}</style>
<img src="file://$svg">
HTML

  while [[ $attempt -le 3 ]]; do
    rm -rf "$TMP/profile"
    # Hard timeout: a headless instance can occasionally wedge and never exit,
    # which would stall the whole run on a single asset. Kill it and retry.
    timeout -k 5 45 \
    "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
      --force-device-scale-factor=1 --default-background-color=00000000 \
      --virtual-time-budget=3000 --user-data-dir="$TMP/profile" \
      --window-size="$w,$h" --screenshot="$out" "file://$TMP/page.html" >/dev/null 2>&1 || true
    bytes=$(stat -c%s "$out" 2>/dev/null || echo 0)
    [[ $bytes -ge $floor ]] && return 0
    attempt=$(( attempt + 1 ))
  done
  echo "!! $(basename "$out") blank after 3 tries ($bytes bytes, floor $floor)" >&2
  return 1
}

# Pick the source by size: the kit's favicon.svg is drawn for small sizes and
# is measurably crisper below 48 (compared side by side when the kit came in).
icon_src() { [[ "$1" -lt 48 ]] && echo "$KIT/svg/loafer-favicon.svg" || echo "$KIT/svg/loafer-app-icon-rounded.svg"; }

count=0
while IFS= read -r src; do
  rel="${src#$THEME/}"
  dims=$(file -b "$src" | grep -oE '[0-9]+ x [0-9]+' | head -1)
  w="${dims%% x *}"; h="${dims##* x }"
  [[ -n "$w" && -n "$h" ]] || { echo "!! no dimensions for $rel" >&2; continue; }
  out="$OVR/$rel"; mkdir -p "$(dirname "$out")"

  case "$rel" in
    *product_logo_name_22_white.png)
      # Wordmark, white. Keep our own aspect rather than distorting into
      # Chromium's 97x22; the 2x file stays exactly twice the 1x.
      nw=$(( h * 80 / 22 ))
      render "$KIT/svg/loafer-wordmark.svg" "$nw" "$h" "$out" white ;;
    *product_logo_name_22.png)
      nw=$(( h * 80 / 22 ))
      render "$KIT/svg/loafer-wordmark.svg" "$nw" "$h" "$out" ;;
    *product_logo_22_mono.png)
      # Monochrome tray icon -- must NOT get the colour mark. Light (white)
      # variant, since Linux tray panels are dark far more often than not.
      render "$KIT/svg/loafer-mark-one-color-light.svg" "$w" "$h" "$out" ;;
    *)
      render "$(icon_src "$w")" "$w" "$h" "$out" ;;
  esac
  printf '  %-58s %sx%s\n' "$rel" "$w" "$h"
  count=$(( count + 1 ))
done < <(find "$THEME" -path '*chromium*' -name 'product_logo*.png' | sort)

echo ">> settings favicon (tab icon for loafer://settings -- its own asset,"
echo "   IDR_SETTINGS_FAVICON, separate from every product_logo)"
mkdir -p "$OVR/default_100_percent/common" "$OVR/default_200_percent/common"
render "$KIT/svg/loafer-favicon.svg" 16 16 "$OVR/default_100_percent/common/favicon_settings.png"
printf '  %-58s %s\n' "default_100_percent/common/favicon_settings.png" "16x16"
render "$KIT/svg/loafer-favicon.svg" 32 32 "$OVR/default_200_percent/common/favicon_settings.png"
printf '  %-58s %s\n' "default_200_percent/common/favicon_settings.png" "32x32"

echo ">> version favicon (tab icon for loafer://version -- IDR_PRODUCT_FAVICON,"
echo "   lives under components/resources, not chrome/app/theme)"
CRES="$ROOT/overrides/components/resources"
mkdir -p "$CRES/default_100_percent/chromium" "$CRES/default_200_percent/chromium"
render "$KIT/svg/loafer-favicon.svg" 16 16 "$CRES/default_100_percent/chromium/favicon_product.png"
printf '  %-58s %s\n' "components/.../default_100_percent/chromium/favicon_product.png" "16x16"
render "$KIT/svg/loafer-favicon.svg" 32 32 "$CRES/default_200_percent/chromium/favicon_product.png"
printf '  %-58s %s\n' "components/.../default_200_percent/chromium/favicon_product.png" "32x32"

# product_logo.svg is shipped as vector; hand over the vector.
cp "$KIT/svg/loafer-app-icon-rounded.svg" "$OVR/chromium/product_logo.svg"
echo "  chromium/product_logo.svg                                  (vector)"

echo ">> $count raster assets + 1 vector staged into overrides/"
echo ">> Windows icons and tiles (LOAF-475)"
./scripts/render-win-icons.sh
echo "   NOTE: chromium/linux/product_logo_32.xpm is NOT replaced -- it has no"
echo "   build references (packaging only). Revisit when building .deb/.rpm."
