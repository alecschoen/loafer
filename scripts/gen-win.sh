#!/usr/bin/env bash
# Generate the Windows layer (patches/31-win): Loafer's edits to files only a
# Windows build compiles -- the install mode and the names Windows sees, the
# frame's *_win.cc, Windows' font fallback and menu font. The counterpart of
# gen-linux.sh (LOAF-464); started with the Windows ports (LOAF-467).
#
# Every patch still applies on every platform's tree: these files exist
# everywhere, they are only compiled on Windows. The generators are under
# scripts/lib/win/. Baseline reconstruction and the guarded tree sync come
# from scripts/lib/gen-layer.sh (docs/patching.md).
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/gen-layer.sh
layer_init "$@"

layer_target patches/31-win \
  chrome/install_static/chromium_install_modes.h \
  chrome/installer/util/util_constants.h \
  chrome/chrome_proxy/chrome_proxy_main_win.cc \
  chrome/app/chrome_exe.ver \
  chrome/installer/setup/setup_constants.cc \
  chrome/installer/setup/install_worker.cc \
  build/win/reorder-imports.py \
  chrome/installer/mini_installer/BUILD.gn \
  chrome/installer/mini_installer/chrome.release \
  chrome/installer/mini_installer/mini_installer.cc \
  ui/gfx/font_fallback_win.cc \
  ui/views/controls/menu/menu_config_win.cc \
  chrome/browser/ui/views/frame/browser_frame_view_win.h \
  chrome/browser/ui/views/frame/browser_frame_view_win.cc \
  chrome/browser/ui/views/frame/browser_caption_button_container_win.cc \
  chrome/browser/ui/views/frame/windows_caption_button.cc \
  chrome/browser/ui/views/frame/BUILD.gn \
  chrome/tools/build/win/create_installer_archive.py \
  chrome/process_version_rc_template.gni \
  chrome/app/version_assembly/BUILD.gn \
  chrome/browser/ui/views/uninstall_view.cc \
  chrome/browser/ui/views/BUILD.gn \
  content/browser/renderer_host/legacy_render_widget_host_win.cc

echo ">> the names Windows sees: loafer.exe, its data folder, registry key, app id and ProgIds (LOAF-475)"
python3 ./scripts/lib/win/gen-identity.py "$WORK" "$PRODUCT_NAME" "$PRODUCT_NAME_LOWER" "$BUNDLE_ID"

echo ">> the interface font in Windows' font fallback and menus (LOAF-476)"
python3 ./scripts/lib/win/gen-native-font.py "$WORK"

echo ">> Windows' caption buttons in a strip above the page (LOAF-471)"
python3 ./scripts/lib/win/gen-frame.py "$WORK"

echo ">> Chromium's Windows installer, built on Linux (LOAF-495)"
python3 ./scripts/lib/win/gen-installer.py "$WORK"

echo ">> Loafer's uninstall card in place of Chromium's dialog (LOAF-496)"
python3 ./scripts/lib/win/gen-uninstall.py "$WORK"

echo ">> the touchpad on the hidden sidebar's card: its window above the pages' (LOAF-500)"
python3 ./scripts/lib/win/gen-touchpad.py "$WORK"

layer_save
layer_sync
