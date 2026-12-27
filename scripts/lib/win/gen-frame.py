#!/usr/bin/env python3
"""Windows' frame in Loafer's window (LOAF-471, Alec's option B).

  win/gen-frame.py <chromium work tree>

The Windows counterpart of linux/gen-frame.py. Windows keeps its own caption
buttons -- Snap Layouts lives on the maximise button -- in a 32px strip along
the top of the window: above the page column while the sidebar is docked,
slid out over the page from the window's top edge while it is hidden
(LoaferCaptionStrip, overrides/.../loafer_caption_strip_win.cc). The page's
offset under the strip is common code (gen-shell.py 12f, 19).

  - browser_frame_view_win.{h,cc}: the strip made and laid out with the
    buttons; the buttons and the strip asked first in the hit test, as
    BrowserView covers the frame and answers HTCAPTION over its margin; no
    leading or trailing exclusion for them, which would clamp the sidebar
    (rejected on Linux on 2026-09-22 for the same reason).
  - browser_frame_view_win.cc, a website's popup (LOAF-481): Loafer's bar
    with no title bar of Windows', its buttons at the bar's right end.
  - windows_caption_button.cc: close hovers with the same soft tint as
    minimise and maximise, not Windows' red (Alec, 2026-12-01, LOAF-481).
  - browser_caption_button_container_win.cc: the buttons paint to a layer
    of their own, see-through, so they draw above BrowserView's -- as
    upstream does for window controls overlay.
  - chrome/browser/ui/views/frame/BUILD.gn: the strip in the Windows
    frame's target.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-frame (win): anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: win/gen-frame.py <chromium_src_root>")
    root = sys.argv[1]
    frame = root + "/chrome/browser/ui/views/frame"

    # --- the frame's header: the strip it owns -------------------------------
    h = frame + "/browser_frame_view_win.h"
    edit(h,
         '#include <array>\n',
         '#include <array>\n'
         '#include <memory>\n',
         "browser_frame_view_win.h: include")
    edit(h,
         'class BrowserView;\n'
         'class BrowserCaptionButtonContainer;\n',
         'class BrowserView;\n'
         'class BrowserCaptionButtonContainer;\n'
         'class LoaferCaptionStrip;\n',
         "browser_frame_view_win.h: forward declaration")
    edit(h,
         '  raw_ptr<BrowserCaptionButtonContainer> caption_button_container_;\n',
         '  raw_ptr<BrowserCaptionButtonContainer> caption_button_container_;\n'
         '\n'
         '  // Loafer (LOAF-471): the strip the caption buttons live in.\n'
         '  std::unique_ptr<LoaferCaptionStrip> loafer_strip_;\n',
         "browser_frame_view_win.h: member")

    cc = frame + "/browser_frame_view_win.cc"
    edit(cc,
         '#include "chrome/browser/ui/layout_constants.h"\n',
         '#include "chrome/browser/ui/layout_constants.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "chrome/browser/ui/views/frame/loafer_caption_strip_win.h"\n',
         "browser_frame_view_win.cc: includes")
    edit(cc,
         '#include "base/trace_event/trace_event.h"\n',
         '#include "base/trace_event/trace_event.h"\n'
         '#include "base/win/windows_version.h"\n',
         "browser_frame_view_win.cc: windows_version include")

    # The strip, made once the buttons are: it goes below them.
    edit(cc,
         '  caption_button_container_ =\n'
         '      AddChildView(std::make_unique<BrowserCaptionButtonContainer>(this));\n'
         '}\n',
         '  caption_button_container_ =\n'
         '      AddChildView(std::make_unique<BrowserCaptionButtonContainer>(this));\n'
         '  loafer_strip_ = std::make_unique<LoaferCaptionStrip>(\n'
         '      this, caption_button_container_, browser_view);\n'
         '}\n',
         "browser_frame_view_win.cc: the strip")

    # No exclusions: the buttons are in the strip, above the page, not
    # beside a toolbar. Upstream's vertical tab strip takes the trailing one
    # as room to leave, and clamped the sidebar.
    edit(cc,
         'BrowserLayoutParams BrowserFrameViewWin::GetBrowserLayoutParams() const {\n'
         '  BrowserLayoutParams params;\n'
         '  params.visual_client_area = client_view_bounds_;\n',
         'BrowserLayoutParams BrowserFrameViewWin::GetBrowserLayoutParams() const {\n'
         '  BrowserLayoutParams params;\n'
         '  params.visual_client_area = client_view_bounds_;\n'
         '  // Loafer (LOAF-471): the buttons are in their strip, which the page\n'
         '  // makes room for itself (shell::CaptionStripExtra()).\n'
         '  if (loafer_strip_ && loafer_strip_->Applies()) {\n'
         '    return params;\n'
         '  }\n',
         "browser_frame_view_win.cc: GetBrowserLayoutParams")

    # The buttons and the strip before BrowserView: it covers the frame and
    # answers HTCAPTION over its margin, so they were never reached. The
    # window's top edge stays a resize edge over the strip, as upstream keeps
    # it over the tab strip; the buttons start a pixel below it.
    edit(cc,
         '  const int frame_component =\n'
         '      browser_widget()->client_view()->NonClientHitTest(point);\n',
         '  // Loafer (LOAF-471): Windows\' buttons and their strip lie over\n'
         '  // BrowserView, which would answer first.\n'
         '  if (loafer_strip_ && loafer_strip_->Applies()) {\n'
         '    if (caption_button_container_->GetVisible()) {\n'
         '      const gfx::Point in_buttons =\n'
         '          ConvertPointToTarget(parent(), caption_button_container_, point);\n'
         '      if (caption_button_container_->HitTestPoint(in_buttons)) {\n'
         '        const int button =\n'
         '            caption_button_container_->NonClientHitTest(in_buttons);\n'
         '        if (button != HTNOWHERE && button != HTCAPTION) {\n'
         '          // Loafer (LOAF-476): as upstream\'s window controls overlay\n'
         '          // does, only maximise keeps its own code on Windows 11 -- it\n'
         '          // brings Snap Layouts. The others are content: they take\n'
         '          // the click as views buttons and show Loafer\'s tooltip, not\n'
         '          // Windows\' own.\n'
         '          return (button == HTMAXBUTTON &&\n'
         '                  base::win::GetVersion() >= base::win::Version::WIN11)\n'
         '                     ? HTMAXBUTTON\n'
         '                     : HTCLIENT;\n'
         '        }\n'
         '      }\n'
         '    }\n'
         '    if (loafer_strip_->IsOnStrip(point)) {\n'
         '      return (window_component == HTTOP && !IsMaximized()) ? HTTOP\n'
         '                                                            : HTCAPTION;\n'
         '    }\n'
         '  }\n'
         '\n'
         '  const int frame_component =\n'
         '      browser_widget()->client_view()->NonClientHitTest(point);\n',
         "browser_frame_view_win.cc: NonClientHitTest")

    # The buttons in the strip: 32 tall from the window's top, sliding with
    # it, shown while the sidebar is docked or the strip is out.
    edit(cc,
         '  caption_button_container_->SetBounds(width() - preferred_size.width(),\n'
         '                                       WindowTopY(), preferred_size.width(),\n'
         '                                       height);\n'
         '}\n',
         '  // Loafer (LOAF-471): in the strip -- its height from the window\'s\n'
         '  // top, sliding with it -- right of the sidebar\'s hot zone, and only\n'
         '  // while the sidebar is docked or the strip is out.\n'
         '  if (loafer_strip_ && loafer_strip_->Applies()) {\n'
         '    loafer_strip_->Layout(loafer::shell::ContentMargin());\n'
         '    caption_button_container_->SetVisible(\n'
         '        caption_button_container_->GetVisible() &&\n'
         '        loafer_strip_->ButtonsShown());\n'
         '    const int top = WindowTopY() + loafer_strip_->Offset();\n'
         '    caption_button_container_->SetBounds(\n'
         '        width() - preferred_size.width(), top, preferred_size.width(),\n'
         '        std::max(0, loafer::shell::CaptionStripHeight() - WindowTopY()));\n'
         '    return;\n'
         '  }\n'
         '  caption_button_container_->SetBounds(width() - preferred_size.width(),\n'
         '                                       WindowTopY(), preferred_size.width(),\n'
         '                                       height);\n'
         '}\n',
         "browser_frame_view_win.cc: LayoutCaptionButtons")

    # --- a website's popup (LOAF-481) ----------------------------------------
    # Loafer's popup bar (LoaferPopupBar) on Windows too: no title bar of
    # Windows' -- no icon, no title, no top inset while restored, as the main
    # window's tab strip path has none -- and Windows' buttons at the bar's
    # right end, its full height. They're asked first in the hit test, as in
    # the main window's strip: maximise keeps HTMAXBUTTON for Snap Layouts,
    # the others are content with Loafer's tooltips.
    edit(cc,
         '#include "chrome/browser/ui/views/frame/loafer_caption_strip_win.h"\n',
         '#include "chrome/browser/ui/views/frame/loafer_caption_strip_win.h"\n'
         '#include "chrome/browser/ui/views/frame/loafer_popup_bar.h"  // nogncheck\n',
         "browser_frame_view_win.cc: popup bar include")
    edit(cc,
         'namespace {\n'
         '\n'
         '// If nothing has been added to the left of the window title, match native\n',
         'namespace {\n'
         '\n'
         '// Loafer (LOAF-481): a website\'s popup in Loafer\'s frame -- its bar on top,\n'
         '// the page a card below it, Windows\' buttons at the bar\'s right end.\n'
         'bool IsLoaferPopup(const BrowserView* browser_view) {\n'
         '  return browser_view && LoaferPopupBar::WantsBar(browser_view->browser());\n'
         '}\n'
         '\n'
         '// If nothing has been added to the left of the window title, match native\n',
         "browser_frame_view_win.cc: IsLoaferPopup")
    edit(cc,
         '  if (loafer_strip_ && loafer_strip_->Applies()) {\n'
         '    return params;\n'
         '  }\n',
         '  if ((loafer_strip_ && loafer_strip_->Applies()) ||\n'
         '      IsLoaferPopup(GetBrowserView())) {\n'
         '    return params;\n'
         '  }\n',
         "browser_frame_view_win.cc: popup's layout params")
    edit(cc,
         'int BrowserFrameViewWin::GetTopInset(bool restored) const {\n'
         '  if (GetBrowserView()->GetTabStripVisible()) {\n',
         'int BrowserFrameViewWin::GetTopInset(bool restored) const {\n'
         '  if (GetBrowserView()->GetTabStripVisible() ||\n'
         '      IsLoaferPopup(GetBrowserView())) {  // Loafer (LOAF-481)\n',
         "browser_frame_view_win.cc: popup's top inset")
    edit(cc,
         '  if (!is_fullscreen && GetBrowserView()->GetTabStripVisible()) {\n',
         '  if (!is_fullscreen && (GetBrowserView()->GetTabStripVisible() ||\n'
         '                         IsLoaferPopup(GetBrowserView()))) {  // LOAF-481\n',
         "browser_frame_view_win.cc: popup's top border")
    edit(cc,
         '  return GetBrowserView()->ShouldShowWindowIcon();\n',
         '  // Loafer (LOAF-481): a popup\'s bar shows the site, not Windows\'.\n'
         '  return !IsLoaferPopup(GetBrowserView()) &&\n'
         '         GetBrowserView()->ShouldShowWindowIcon();\n',
         "browser_frame_view_win.cc: popup's icon")
    edit(cc,
         '  return GetBrowserView()->ShouldShowWindowTitle();\n',
         '  return !IsLoaferPopup(GetBrowserView()) &&  // Loafer (LOAF-481)\n'
         '         GetBrowserView()->ShouldShowWindowTitle();\n',
         "browser_frame_view_win.cc: popup's title")
    edit(cc,
         '  // Loafer (LOAF-471): Windows\' buttons and their strip lie over\n'
         '  // BrowserView, which would answer first.\n'
         '  if (loafer_strip_ && loafer_strip_->Applies()) {\n'
         '    if (caption_button_container_->GetVisible()) {\n',
         '  // Loafer (LOAF-471): Windows\' buttons and their strip lie over\n'
         '  // BrowserView, which would answer first -- and a popup\'s buttons over\n'
         '  // its bar (LOAF-481).\n'
         '  const bool loafer_strip = loafer_strip_ && loafer_strip_->Applies();\n'
         '  if (loafer_strip || IsLoaferPopup(GetBrowserView())) {\n'
         '    if (caption_button_container_->GetVisible()) {\n',
         "browser_frame_view_win.cc: popup's hit test")
    edit(cc,
         '    if (loafer_strip_->IsOnStrip(point)) {\n',
         '    if (loafer_strip && loafer_strip_->IsOnStrip(point)) {\n',
         "browser_frame_view_win.cc: the strip, main window only")
    edit(cc,
         '    return;\n'
         '  }\n'
         '  caption_button_container_->SetBounds(width() - preferred_size.width(),\n',
         '    return;\n'
         '  }\n'
         '  // Loafer (LOAF-481): a popup\'s at its bar\'s right end, the bar\'s height.\n'
         '  if (IsLoaferPopup(GetBrowserView())) {\n'
         '    const int bar_bottom =\n'
         '        GetTopInset(false) + 2 * LoaferPopupBar::BarPadding() +\n'
         '        LoaferPopupBar::kPillHeight;\n'
         '    caption_button_container_->SetBounds(\n'
         '        width() - preferred_size.width(), WindowTopY(),\n'
         '        preferred_size.width(), std::max(0, bar_bottom - WindowTopY()));\n'
         '    return;\n'
         '  }\n'
         '  caption_button_container_->SetBounds(width() - preferred_size.width(),\n',
         "browser_frame_view_win.cc: popup's buttons")

    # --- the buttons on a layer of their own ---------------------------------
    cbc = frame + "/browser_caption_button_container_win.cc"
    edit(cbc,
         '#include "chrome/browser/ui/frame/window_frame_util.h"\n',
         '#include "chrome/browser/ui/frame/window_frame_util.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "ui/compositor/layer.h"\n',
         "browser_caption_button_container_win.cc: include")
    # Loafer's own tooltip on each button (LOAF-476): minimise and close are
    # content to Windows now, so it shows none of its own over them.
    edit(cbc,
         '  return std::make_unique<WindowsCaptionButton>(\n'
         '      std::move(callback), frame_view, button_type,\n'
         '      l10n_util::GetStringUTF16(accessible_name_resource_id));\n'
         '}\n',
         '  auto button = std::make_unique<WindowsCaptionButton>(\n'
         '      std::move(callback), frame_view, button_type,\n'
         '      l10n_util::GetStringUTF16(accessible_name_resource_id));\n'
         '  // Loafer (LOAF-476): Loafer\'s tooltip, in its font, not Windows\'.\n'
         '  if (loafer::shell::AlwaysCustomFrame()) {\n'
         '    button->SetTooltipText(\n'
         '        l10n_util::GetStringUTF16(accessible_name_resource_id));\n'
         '  }\n'
         '  return button;\n'
         '}\n',
         "browser_caption_button_container_win.cc: tooltips")
    edit(cbc,
         '  } else {\n'
         '    SetBackground(nullptr);\n'
         '    DestroyLayer();\n'
         '  }\n',
         '  } else if (loafer::shell::AlwaysCustomFrame()) {\n'
         '    // Loafer (LOAF-471): over BrowserView in its strip, see-through.\n'
         '    SetBackground(nullptr);\n'
         '    SetPaintToLayer();\n'
         '    layer()->SetFillsBoundsOpaquely(false);\n'
         '  } else {\n'
         '    SetBackground(nullptr);\n'
         '    DestroyLayer();\n'
         '  }\n',
         "browser_caption_button_container_win.cc: overlay changed")
    edit(cbc,
         '    // BrowserView paints to a layer, so this must do the same to ensure that it\n'
         '    // paints on top of the BrowserView.\n'
         '    SetPaintToLayer();\n'
         '  }\n',
         '    // BrowserView paints to a layer, so this must do the same to ensure that it\n'
         '    // paints on top of the BrowserView.\n'
         '    SetPaintToLayer();\n'
         '  } else if (loafer::shell::AlwaysCustomFrame()) {\n'
         '    // Loafer (LOAF-471): BrowserView covers the whole window, its margin\n'
         '    // the strip the buttons sit in: above it on a layer, see-through,\n'
         '    // the space\'s colour showing behind them.\n'
         '    SetPaintToLayer();\n'
         '    layer()->SetFillsBoundsOpaquely(false);\n'
         '  }\n',
         "browser_caption_button_container_win.cc: AddedToWidget")

    # --- close hovers soft, as the other two do (LOAF-481) ---------------------
    # Alec, 2026-12-01, after a hover test of both on the mockups: Windows'
    # red on close spoilt the space's colours; the glyph's own colour at 10%
    # (20% pressed), as minimise and maximise, and the glyph keeps its colour.
    wcb = frame + "/windows_caption_button.cc"
    edit(wcb,
         '#include "chrome/browser/ui/frame/window_frame_util.h"\n',
         '#include "chrome/browser/ui/frame/window_frame_util.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "windows_caption_button.cc: include")
    edit(wcb,
         '  if (button_type_ == VIEW_ID_CLOSE_BUTTON) {\n'
         '    base_color =\n',
         '  // Loafer (LOAF-481): close hovers soft, as the other two.\n'
         '  if (button_type_ == VIEW_ID_CLOSE_BUTTON &&\n'
         '      !loafer::shell::AlwaysCustomFrame()) {\n'
         '    base_color =\n',
         "windows_caption_button.cc: close's background")
    edit(wcb,
         '  } else if (button_type_ == VIEW_ID_CLOSE_BUTTON &&\n'
         '             hover_animation().is_animating()) {\n',
         '  } else if (button_type_ == VIEW_ID_CLOSE_BUTTON &&\n'
         '             !loafer::shell::AlwaysCustomFrame() &&  // LOAF-481\n'
         '             hover_animation().is_animating()) {\n',
         "windows_caption_button.cc: close's glyph, animating")
    edit(wcb,
         '  } else if (button_type_ == VIEW_ID_CLOSE_BUTTON &&\n'
         '             (GetState() == STATE_HOVERED || GetState() == STATE_PRESSED)) {\n',
         '  } else if (button_type_ == VIEW_ID_CLOSE_BUTTON &&\n'
         '             !loafer::shell::AlwaysCustomFrame() &&  // LOAF-481\n'
         '             (GetState() == STATE_HOVERED || GetState() == STATE_PRESSED)) {\n',
         "windows_caption_button.cc: close's glyph, hovered")

    # --- the strip in the Windows frame's target -----------------------------
    gn = frame + "/BUILD.gn"
    edit(gn,
         '  source_set("browser_frame_view_win_impl") {\n'
         '    sources = [ "browser_frame_view_win.cc" ]\n',
         '  source_set("browser_frame_view_win_impl") {\n'
         '    sources = [\n'
         '      "browser_frame_view_win.cc",\n'
         '\n'
         '      # Loafer (LOAF-471): the caption buttons\' strip.\n'
         '      "loafer_caption_strip_win.cc",\n'
         '      "loafer_caption_strip_win.h",\n'
         '\n'
         '      # Loafer (LOAF-481): Windows\' buttons for the Settings window.\n'
         '      "loafer_window_buttons_win.cc",\n'
         '      "loafer_window_buttons_win.h",\n'
         '\n'
         '      # Loafer (LOAF-662): the edges of a see-through window.\n'
         '      "loafer_window_resizer_win.cc",\n'
         '      "loafer_window_resizer_win.h",\n'
         '    ]\n',
         "frame BUILD.gn: the strip")
    edit(gn,
         '      ":safe_invoke",\n'
         '      "//chrome/app:chrome_dll_resources",\n',
         '      ":safe_invoke",\n'
         '      ":windows_icon_painter",  # Loafer (LOAF-481)\n'
         '      "//chrome/app:chrome_dll_resources",\n',
         "frame BUILD.gn: the buttons' glyphs")


if __name__ == "__main__":
    main()
