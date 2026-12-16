#!/bin/zsh
set -euo pipefail

KIT_ROOT="${0:A:h:h}"
SVG_DIR="$KIT_ROOT/svg"
PNG_DIR="$KIT_ROOT/png"
PLATFORM_DIR="$KIT_ROOT/platform"
WEB_DIR="$KIT_ROOT/web"
CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SIPS_BIN="/usr/bin/sips"
BUILD_TMP="$(mktemp -d /private/tmp/loafer-assets.XXXXXX)"

cleanup() {
  if [[ "$BUILD_TMP" == /private/tmp/loafer-assets.* ]]; then
    /bin/rm -rf -- "$BUILD_TMP"
  fi
}
trap cleanup EXIT

render_svg() {
  local input_svg="$1"
  local output_png="$2"
  local width_px="$3"
  local height_px="$4"
  "$CHROME_BIN" --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
    --force-device-scale-factor=1 --default-background-color=00000000 \
    --window-size="$width_px,$height_px" --screenshot="$output_png" "file://$input_svg" >/dev/null 2>&1
}

resize_png() {
  local input_png="$1"
  local output_png="$2"
  local width_px="$3"
  local height_px="$4"
  "$SIPS_BIN" -z "$height_px" "$width_px" "$input_png" --out "$output_png" >/dev/null
}

mkdir -p "$PNG_DIR/app-icon" "$PNG_DIR/favicon" "$PNG_DIR/logo" "$PLATFORM_DIR/macos/Loafer.iconset" \
  "$PLATFORM_DIR/windows" "$PLATFORM_DIR/linux/hicolor/scalable/apps" "$WEB_DIR"

render_svg "$SVG_DIR/loafer-app-icon-rounded.svg" "$BUILD_TMP/app-rounded-2048.png" 2048 2048
render_svg "$SVG_DIR/loafer-app-icon-square.svg" "$BUILD_TMP/app-square-2048.png" 2048 2048
render_svg "$SVG_DIR/loafer-favicon.svg" "$BUILD_TMP/favicon-2048.png" 2048 2048
render_svg "$SVG_DIR/loafer-mark-moonlit.svg" "$BUILD_TMP/mark-2048.png" 2048 2048
render_svg "$SVG_DIR/loafer-wordmark.svg" "$BUILD_TMP/wordmark-3040x840.png" 3040 840
render_svg "$SVG_DIR/loafer-lockup-horizontal.svg" "$BUILD_TMP/horizontal-2800x840.png" 2800 840
render_svg "$SVG_DIR/loafer-lockup-stacked.svg" "$BUILD_TMP/stacked-2048x2640.png" 2048 2640
render_svg "$SVG_DIR/loafer-lockup-approved.svg" "$BUILD_TMP/approved-2508.png" 2508 2508

for size_px in 16 24 32 48 64 128 180 192 256 512 1024; do
  resize_png "$BUILD_TMP/app-rounded-2048.png" "$PNG_DIR/app-icon/loafer-${size_px}.png" "$size_px" "$size_px"
done

for size_px in 16 32 48; do
  resize_png "$BUILD_TMP/favicon-2048.png" "$PNG_DIR/favicon/favicon-${size_px}.png" "$size_px" "$size_px"
done

resize_png "$BUILD_TMP/mark-2048.png" "$PNG_DIR/logo/loafer-mark-512.png" 512 512
resize_png "$BUILD_TMP/wordmark-3040x840.png" "$PNG_DIR/logo/loafer-wordmark-760x210.png" 760 210
resize_png "$BUILD_TMP/horizontal-2800x840.png" "$PNG_DIR/logo/loafer-lockup-horizontal-1400x420.png" 1400 420
resize_png "$BUILD_TMP/stacked-2048x2640.png" "$PNG_DIR/logo/loafer-lockup-stacked-1024x1320.png" 1024 1320
resize_png "$BUILD_TMP/approved-2508.png" "$PNG_DIR/logo/loafer-lockup-approved-1254.png" 1254 1254

resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_16x16.png" 16 16
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_16x16@2x.png" 32 32
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_32x32.png" 32 32
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_32x32@2x.png" 64 64
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_128x128.png" 128 128
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_128x128@2x.png" 256 256
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_256x256.png" 256 256
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_256x256@2x.png" 512 512
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_512x512.png" 512 512
resize_png "$BUILD_TMP/app-square-2048.png" "$PLATFORM_DIR/macos/Loafer.iconset/icon_512x512@2x.png" 1024 1024
iconutil -c icns "$PLATFORM_DIR/macos/Loafer.iconset" -o "$PLATFORM_DIR/macos/Loafer.icns"

node "$KIT_ROOT/scripts/create-ico.mjs" "$PLATFORM_DIR/windows/loafer.ico" \
  "$PNG_DIR/app-icon/loafer-16.png" "$PNG_DIR/app-icon/loafer-24.png" \
  "$PNG_DIR/app-icon/loafer-32.png" "$PNG_DIR/app-icon/loafer-48.png" \
  "$PNG_DIR/app-icon/loafer-64.png" "$PNG_DIR/app-icon/loafer-128.png" \
  "$PNG_DIR/app-icon/loafer-256.png"

cp "$SVG_DIR/loafer-app-icon-rounded.svg" "$PLATFORM_DIR/linux/hicolor/scalable/apps/loafer.svg"
for size_px in 16 24 32 48 64 128 256 512; do
  mkdir -p "$PLATFORM_DIR/linux/hicolor/${size_px}x${size_px}/apps"
  cp "$PNG_DIR/app-icon/loafer-${size_px}.png" "$PLATFORM_DIR/linux/hicolor/${size_px}x${size_px}/apps/loafer.png"
done

cp "$SVG_DIR/loafer-favicon.svg" "$WEB_DIR/favicon.svg"
cp "$PNG_DIR/favicon/favicon-16.png" "$WEB_DIR/favicon-16x16.png"
cp "$PNG_DIR/favicon/favicon-32.png" "$WEB_DIR/favicon-32x32.png"
node "$KIT_ROOT/scripts/create-ico.mjs" "$WEB_DIR/favicon.ico" \
  "$PNG_DIR/favicon/favicon-16.png" "$PNG_DIR/favicon/favicon-32.png" "$PNG_DIR/favicon/favicon-48.png"
cp "$PNG_DIR/app-icon/loafer-180.png" "$WEB_DIR/apple-touch-icon.png"
cp "$PNG_DIR/app-icon/loafer-192.png" "$WEB_DIR/icon-192.png"
cp "$PNG_DIR/app-icon/loafer-512.png" "$WEB_DIR/icon-512.png"

echo "Loafer assets built in $KIT_ROOT"
