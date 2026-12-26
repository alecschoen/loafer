#!/usr/bin/env python3
"""The touchpad on the hidden sidebar's card (LOAF-500).

  win/gen-touchpad.py <chromium work tree>

On Windows every page has a child window of its own in the browser's
(LegacyRenderWidgetHostHWND), unseen, for accessibility and the touchpad: the
one on top under the pointer when two fingers land gets the gesture, whatever
is drawn there. Chromium puts a page's on top each time it places it, as its
pages never overlap. Loafer's do: with the sidebar hidden, its card is drawn
over the page, and the page's window lay over the sidebar's. A swipe on the
card went to the page, and as the space switched that page was hidden with the
gesture still running: the rest of the swipe was lost, and what was left of it
was added to the next one there, sometimes sending it the other way.

  - legacy_render_widget_host_win.cc: a page inside an aura window ordered
    above normal (aura::client::kZOrderingKey; LoaferSidebarWebView sets it on
    the sidebar's) is marked, and every other page's window goes just below
    the marked one instead of on top.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-touchpad (win): anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: win/gen-touchpad.py <chromium_src_root>")
    f = sys.argv[1] + "/content/browser/renderer_host/legacy_render_widget_host_win.cc"
    edit(f,
         '#include "ui/aura/window.h"\n',
         '#include "ui/aura/client/aura_constants.h"\n'
         '#include "ui/aura/window.h"\n',
         "include aura_constants.h")
    edit(f,
         '#include "ui/base/ui_base_features.h"\n',
         '#include "ui/base/ui_base_features.h"\n'
         '#include "ui/base/ui_base_types.h"\n',
         "include ui_base_types.h")
    edit(f,
         'static constexpr int kIdScreenReaderHoneyPot = 1;\n',
         'static constexpr int kIdScreenReaderHoneyPot = 1;\n'
         '\n'
         '// Loafer (LOAF-500): the page whose window stays above the others\', the\n'
         '// sidebar\'s: its card is drawn over the page, and the touchpad goes to\n'
         '// the window on top.\n'
         'static constexpr wchar_t kLoaferStaysAbove[] = L"LoaferStaysAbove";\n'
         '\n'
         '// What a page\'s window goes below as it is placed: the marked one beside\n'
         '// it, or nothing, on top. Marks `hwnd` if it is the one.\n'
         'static HWND LoaferPlaceBelow(HWND hwnd, const aura::Window* page) {\n'
         '  for (const aura::Window* w = page; w; w = w->parent()) {\n'
         '    if (w->parent() && w->GetProperty(aura::client::kZOrderingKey) !=\n'
         '                           ui::ZOrderLevel::kNormal) {\n'
         '      ::SetProp(hwnd, kLoaferStaysAbove, reinterpret_cast<HANDLE>(1));\n'
         '      return HWND_TOP;\n'
         '    }\n'
         '  }\n'
         '  for (HWND w = ::GetWindow(hwnd, GW_HWNDFIRST); w;\n'
         '       w = ::GetWindow(w, GW_HWNDNEXT)) {\n'
         '    if (w != hwnd && ::GetProp(w, kLoaferStaysAbove)) {\n'
         '      return w;\n'
         '    }\n'
         '  }\n'
         '  return HWND_TOP;\n'
         '}\n',
         "LoaferPlaceBelow")
    edit(f,
         '  ::SetWindowPos(hwnd(), nullptr, bounds_in_pixel.x(), bounds_in_pixel.y(),\n'
         '                 bounds_in_pixel.width(), bounds_in_pixel.height(),\n'
         '                 SWP_NOREDRAW);\n',
         '  ::SetWindowPos(hwnd(), LoaferPlaceBelow(hwnd(), host_->GetNativeView()),\n'
         '                 bounds_in_pixel.x(), bounds_in_pixel.y(),\n'
         '                 bounds_in_pixel.width(), bounds_in_pixel.height(),\n'
         '                 SWP_NOREDRAW);\n',
         "SetBounds")
    edit(f,
         'LRESULT LegacyRenderWidgetHostHWND::OnNCDestroy(UINT message,\n'
         '                                                WPARAM w_param,\n'
         '                                                LPARAM l_param) {\n',
         'LRESULT LegacyRenderWidgetHostHWND::OnNCDestroy(UINT message,\n'
         '                                                WPARAM w_param,\n'
         '                                                LPARAM l_param) {\n'
         '  ::RemoveProp(hwnd(), kLoaferStaysAbove);\n',
         "OnNCDestroy")


if __name__ == "__main__":
    main()
