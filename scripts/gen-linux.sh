#!/usr/bin/env bash
# Generate the Linux layer (patches/30-linux): Loafer's edits to files only a
# Linux build compiles -- the window frame's *_linux.cc, Wayland's ozone host,
# Linux's font fallback, and the names the Linux desktop sees. Split out of
# gen-shell.sh and gen-branding.sh (LOAF-464) so that a Windows or macOS
# layer sits beside it (31-win, 32-mac) and the common layers stay common.
#
# Every patch still applies on every platform's tree: these files exist
# everywhere, they are only compiled on Linux. The generators are under
# scripts/lib/linux/. Baseline reconstruction and the guarded tree sync come
# from scripts/lib/gen-layer.sh (docs/patching.md).
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/gen-layer.sh
layer_init "$@"

layer_target patches/30-linux \
  components/crash/core/app/crashpad_linux.cc \
  base/version_info/nix/version_extra_utils.cc \
  chrome/browser/shell_integration_linux.cc \
  chrome/browser/platform_util_linux.cc \
  components/system_media_controls/linux/system_media_controls_linux.cc \
  chrome/installer/linux/BUILD.gn \
  chrome/common/chrome_paths_linux.cc \
  chrome/browser/ui/views/frame/browser_native_widget_aura_linux.cc \
  chrome/browser/ui/views/frame/browser_desktop_window_tree_host_linux.cc \
  chrome/browser/ui/views/frame/browser_frame_view_linux.cc \
  chrome/browser/ui/views/frame/browser_frame_view_layout_linux.cc \
  ui/ozone/platform/wayland/host/wayland_data_drag_controller.cc \
  ui/ozone/platform/wayland/host/wayland_window.h \
  ui/ozone/platform/wayland/host/wayland_window.cc \
  ui/ozone/platform/wayland/host/xdg_toplevel.cc \
  ui/ozone/platform/wayland/host/wayland_toplevel_window.h \
  ui/ozone/platform/wayland/host/wayland_toplevel_window.cc \
  ui/ozone/platform/wayland/host/wayland_pointer.cc \
  ui/gfx/font_fallback_linux.cc

echo ">> the names the Linux desktop sees: desktop file, app id, icon, data folder (LOAF-179, LOAF-180)"
python3 ./scripts/lib/linux/gen-identity.py "$WORK" "$PRODUCT_NAME_LOWER" "$BUNDLE_ID"

echo ">> the shell's own frame: no system title bar or menu, four round corners, its shadow"
python3 ./scripts/lib/linux/gen-frame.py "$WORK"

echo ">> picture-in-picture on Wayland keeps the video's shape (LOAF-116)"
python3 ./scripts/lib/linux/gen-pip.py "$WORK"

echo ">> links for other apps reach them on KDE (LOAF-550)"
python3 ./scripts/lib/linux/gen-app-links.py "$WORK"

echo ">> the touchpad swipe knows which way the scroll runs (LOAF-345)"
python3 ./scripts/lib/linux/gen-swipe-nav.py "$WORK"

echo ">> the interface font's other alphabets in Linux's font fallback (LOAF-330)"
python3 ./scripts/lib/linux/gen-native-font.py "$WORK"

layer_save
layer_sync
