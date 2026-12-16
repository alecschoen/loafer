#!/usr/bin/env python3
"""The Loafer shell's window frame on Linux (patches/30-linux).

  linux/gen-frame.py <chromium work tree>

Split out of gen-shell.py (LOAF-464), numbered as they were there:

  12d. browser_native_widget_aura_linux.cc: always Loafer's own frame, for a
       normal window and a website's popup.
  12e. browser_desktop_window_tree_host_linux.cc: no global (desktop) menu.
  12h. browser_frame_view_linux.cc: no system caption buttons; 18, all four
       corners rounded; 30, the Settings window's shadow.
       browser_frame_view_layout_linux.cc: no strip above a popup's bar.
  20c. wayland_data_drag_controller.cc: a drag's unknown formats answered
       empty (LOAF-143).

Missing anchor = hard error.
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%-34s already applied" % what
    if old not in src:
        sys.exit("error: anchor for %s not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%-34s done" % what


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: linux/gen-frame.py <chromium_src_root>")
    root = sys.argv[1]

    # 12d. The Loafer shell always draws its own frame. The pref default is
    #      not enough: a profile that has ever stored "use system title bar"
    #      keeps it forever, and a system title bar on a window whose chrome
    #      is a coloured sidebar reads as a foreign strip bolted to the top.
    nwl = root + "/chrome/browser/ui/views/frame/browser_native_widget_aura_linux.cc"
    print("   " + edit(nwl, '#include "chrome/common/pref_names.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_popup_bar.h"\n'
                       '#include "chrome/common/pref_names.h"\n',
                       "native widget linux include"))
    print("   " + edit(nwl, "  // Normal browser windows get a custom frame (per the user's preference).\n"
                            "  if (use_custom_frame_pref_.GetValue() && browser_view()->GetIsNormalType()) {\n"
                            "    return true;\n"
                            "  }\n",
                       "  // Loafer: the shell owns the whole window, so a normal window never\n"
                       "  // wears the system title bar, whatever the profile remembers.\n"
                       "  if (browser_view()->GetIsNormalType() &&\n"
                       "      (loafer::shell::AlwaysCustomFrame() ||\n"
                       "       use_custom_frame_pref_.GetValue())) {\n"
                       "    return true;\n"
                       "  }\n"
                       "  // Nor does a website's popup (LOAF-268): it has Loafer's bar.\n"
                       "  if (LoaferPopupBar::WantsBar(browser_view()->browser())) {\n"
                       "    return true;\n"
                       "  }\n",
                       "native widget linux custom frame"))

    # 12e. No global (desktop) application menu. Loafer's menu lives in the
    #      sidebar footer, so exporting a File/Edit/View menu bar to the
    #      desktop contradicts the one-piece window -- and stock Chromium's
    #      teardown of that D-Bus menu frees an object a raw_ptr still points
    #      at, which traps on every window close in a DCHECK build. Verified
    #      2026-09-22 to reproduce with --disable-features=LoaferShell, so it
    #      is upstream's bug; not creating the menu is both the fix and what
    #      the product wants.
    host = root + "/chrome/browser/ui/views/frame/browser_desktop_window_tree_host_linux.cc"
    print("   " + edit(host, "bool ShouldCreateGlobalMenuBar() {\n"
                             "  return ui::OzonePlatform::GetInstance()\n"
                             "      ->GetPlatformRuntimeProperties()\n"
                             "      .supports_global_application_menus;\n"
                             "}\n",
                       "bool ShouldCreateGlobalMenuBar() {\n"
                       "  // Loafer: the shell carries its own menu; see the note in gen-shell.py.\n"
                       "  if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "    return false;\n"
                       "  }\n"
                       "  return ui::OzonePlatform::GetInstance()\n"
                       "      ->GetPlatformRuntimeProperties()\n"
                       "      .supports_global_application_menus;\n"
                       "}\n",
                       "no global menu bar"))
    print("   " + edit(host, '#include "ui/ozone/public/ozone_platform.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "ui/ozone/public/ozone_platform.h"\n',
                       "host linux include"))

    # 12h. Window buttons to the leading edge. The desktop puts them on the
    #      right, where -- with no toolbar and the page running to the window
    #      edge -- they float over the web page and cannot be clicked. On the
    #      left they sit over the sidebar, which is Loafer's own chrome.
    bfvl = root + "/chrome/browser/ui/views/frame/browser_frame_view_linux.cc"
    print("   " + edit(bfvl, '#include "ui/views/window/window_button_order_provider.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "ui/views/window/window_button_order_provider.h"\n',
                       "frame view linux include"))
    print("   " + edit(bfvl, "  auto* provider = views::WindowButtonOrderProvider::GetInstance();\n"
                             "  layout_->SetButtonOrdering(provider->leading_buttons(),\n"
                             "                             provider->trailing_buttons());\n",
                       "  auto* provider = views::WindowButtonOrderProvider::GetInstance();\n"
                       "  if (loafer::shell::HideFrameCaptionButtons()) {\n"
                       "    // None at all: the sidebar draws its own at the top left, where\n"
                       "    // they sit over Loafer's colour instead of over the page.\n"
                       "    layout_->SetButtonOrdering({}, {});\n"
                       "  } else {\n"
                       "    layout_->SetButtonOrdering(provider->leading_buttons(),\n"
                       "                               provider->trailing_buttons());\n"
                       "  }\n",
                       "frame view linux button ordering"))
    # 18. All four window corners rounded (LOAF-56). Upstream rounds a
    #     restored window's top two only, at its own metric; Loafer rounds
    #     all four at the page's radius plus the margin, so the window's
    #     curve runs around the page's. Upstream's tiled, compositing and
    #     custom-frame checks, and maximised and fullscreen being square,
    #     stay as they are.
    print("   " + edit(bfvl, "  return views::GetRestoredClipRegion(\n"
                             "      gfx::RectF(GetLocalBounds()), border,\n"
                             "      gfx::RoundedCornersF(radius, radius, 0, 0));\n",
                       "  return views::GetRestoredClipRegion(\n"
                       "      gfx::RectF(GetLocalBounds()), border,\n"
                       "      loafer::shell::AlwaysCustomFrame()\n"
                       "          ? gfx::RoundedCornersF(radius)\n"
                       "          : gfx::RoundedCornersF(radius, radius, 0, 0));\n",
                       "frame view linux clip, four corners"))
    print("   " + edit(bfvl, "  return ChromeLayoutProvider::Get()->GetCornerRadiusMetric(\n"
                             "      views::Emphasis::kHigh);\n",
                       "  if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "    return loafer::shell::WindowCornerRadius();\n"
                       "  }\n"
                       "  return ChromeLayoutProvider::Get()->GetCornerRadiusMetric(\n"
                       "      views::Emphasis::kHigh);\n",
                       "frame view linux radius"))
    print("   " + edit(bfvl, "    const float radius_dip = GetRestoredCornerRadiusDip();\n"
                             "    return gfx::RoundedCornersF(radius_dip, radius_dip, 0, 0);\n",
                       "    const float radius_dip = GetRestoredCornerRadiusDip();\n"
                       "    if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "      return gfx::RoundedCornersF(radius_dip);\n"
                       "    }\n"
                       "    return gfx::RoundedCornersF(radius_dip, radius_dip, 0, 0);\n",
                       "frame view linux window corners"))

    # The Linux frame's extra strip above a window without a tab strip (3
    # DIPs of the frame colour, for a title bar's sake): a popup showed it as
    # a dark band across its top (LOAF-268). Every window in Loafer's frame
    # draws its own top.
    fll = root + "/chrome/browser/ui/views/frame/browser_frame_view_layout_linux.cc"
    print("   " + edit(fll, '#include "chrome/browser/ui/views/frame/browser_frame_view_linux.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/browser_frame_view_linux.h"\n',
                       "frame layout linux include"))
    print("   " + edit(fll, "int BrowserFrameViewLayoutLinux::NonClientExtraTopThickness() const {\n"
                            "  return delegate_->IsTabStripVisible() ? 0 : kExtraTopBorder;\n",
                       "int BrowserFrameViewLayoutLinux::NonClientExtraTopThickness() const {\n"
                       "  // Loafer (LOAF-268): no strip of frame colour above a popup's bar.\n"
                       "  if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "    return 0;\n"
                       "  }\n"
                       "  return delegate_->IsTabStripVisible() ? 0 : kExtraTopBorder;\n",
                       "frame layout linux top strip"))

    # 20c. A tab dragged onto the desktop (LOAF-125) carries a marker in a
    #      format of Loafer's own, application/x-loafer-tab. KDE asks a
    #      drag's source for data it was never going to take, as Chromium
    #      notes for its own window-drag marker just above, and ExtractData()
    #      DCHECKs on a format it can't serve: a Dev build aborted mid-drag
    #      (LOAF-143). Release sends nothing and logs it; so does this, in
    #      both, for any format the data can't give.
    wdd = root + "/ui/ozone/platform/wayland/host/wayland_data_drag_controller.cc"
    print("   " + edit(wdd, "  if (mime_type == ui::kMimeTypeWindowDrag) {\n"
                            "    std::move(callback).Run(\"\");\n"
                            "    return;\n"
                            "  }\n",
                       "  if (mime_type == ui::kMimeTypeWindowDrag) {\n"
                       "    std::move(callback).Run(\"\");\n"
                       "    return;\n"
                       "  }\n"
                       "  // Loafer (LOAF-143): nor a format the data can't give, such as a\n"
                       "  // Loafer tab drag's own marker, which KDE asks for too.\n"
                       "  if (!ui::IsMimeTypeSupported(mime_type)) {\n"
                       "    std::move(callback).Run(\"\");\n"
                       "    return;\n"
                       "  }\n",
                       "wayland drag: unknown formats"))

    # 30. The browser window lifted as the Settings window is (LOAF-205,
    #     Alec 2026-09-30: "the same thing around the window frame"). While
    #     it floats, Chromium's client-side frame draws a Material shadow --
    #     big and diffuse when active, next to nothing when not. Loafer's is
    #     the Settings window's (LOAF-204): 0 10px 26px at .30 and 0 2px 6px
    #     at .20, a little softer inactive, so a window behind another still
    #     stands apart. gfx::ShadowValue's blur is twice CSS's. The frame's
    #     shadow room and input region follow from these values; maximised,
    #     fullscreen and tiled windows have none, as before.
    print("   " + edit(bfvl, "gfx::ShadowValues BrowserFrameViewLinux::GetShadowValues(bool active) {\n",
                       "gfx::ShadowValues BrowserFrameViewLinux::GetShadowValues(bool active) {\n"
                       "  // Loafer (LOAF-205): the Settings window's shadow.\n"
                       "  if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "    return {gfx::ShadowValue(gfx::Vector2d(0, 10), 52,\n"
                       "                             SkColorSetA(SK_ColorBLACK, active ? 0x4d : 0x33)),\n"
                       "            gfx::ShadowValue(gfx::Vector2d(0, 2), 12,\n"
                       "                             SkColorSetA(SK_ColorBLACK, active ? 0x33 : 0x24))};\n"
                       "  }\n",
                       "window shadow as the Settings window's"))


if __name__ == "__main__":
    main()
