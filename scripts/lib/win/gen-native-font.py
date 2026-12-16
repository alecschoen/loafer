#!/usr/bin/env python3
"""The interface font on Windows' own font paths (LOAF-476).

  win/gen-native-font.py <chromium work tree>

The Windows counterpart of linux/gen-native-font.py. The typefaces themselves
are gen-native-font.py's, common to both: Loafer's files decoded in memory and
never registered with the system, so no web page can find them installed.
Two Windows-only files ask the system for fonts of their own:

  - font_fallback_win.cc: GetFallbackFont looks in Loafer's other alphabets
    first, then DirectWrite, so Cyrillic and Greek stay in the face.
  - menu_config_win.cc: menus take Windows' menu font (Segoe UI) rather
    than the default; they take Loafer's family instead, at that font's size.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-native-font (win): anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: win/gen-native-font.py <chromium_src_root>")
    root = sys.argv[1]

    ffw = root + "/ui/gfx/font_fallback_win.cc"
    edit(ffw,
         '#include "ui/gfx/platform_font.h"\n',
         '#include "ui/gfx/platform_font.h"\n'
         '#include "ui/gfx/platform_font_skia.h"\n',
         "font_fallback_win.cc: include")
    edit(ffw,
         '  sk_sp<SkTypeface> fallback_typeface =\n'
         '      GetSkiaFallbackTypeface(font, locale, text);\n',
         '  // Loafer (LOAF-476): the interface font\'s other alphabets first --\n'
         '  // Loafer\'s own files, which DirectWrite doesn\'t know.\n'
         '  if (sk_sp<SkTypeface> loafer = PlatformFontSkia::LoaferUiFallbackTypeface(\n'
         '          font.GetFontName(), static_cast<int>(font.GetWeight()), text)) {\n'
         '    *result = Font(PlatformFont::CreateFromSkTypeface(\n'
         '        std::move(loafer), font.GetFontSize(), font.GetFontRenderParams()));\n'
         '    return true;\n'
         '  }\n'
         '\n'
         '  sk_sp<SkTypeface> fallback_typeface =\n'
         '      GetSkiaFallbackTypeface(font, locale, text);\n',
         "font_fallback_win.cc: GetFallbackFont")

    menu = root + "/ui/views/controls/menu/menu_config_win.cc"
    edit(menu,
         '#include "ui/gfx/system_fonts_win.h"\n',
         '#include "ui/gfx/platform_font_skia.h"\n'
         '#include "ui/gfx/system_fonts_win.h"\n',
         "menu_config_win.cc: include")
    edit(menu,
         '  context_menu_font_list = font_list =\n'
         '      gfx::FontList(gfx::win::GetSystemFont(gfx::win::SystemFont::kMenu));\n',
         '  // Loafer (LOAF-476): the interface font Settings picks, at Windows\'\n'
         '  // menu size; Windows\' own menu font for the system font.\n'
         '  gfx::Font menu_font = gfx::win::GetSystemFont(gfx::win::SystemFont::kMenu);\n'
         '  if (const std::string loafer = gfx::PlatformFontSkia::LoaferUiFamily();\n'
         '      !loafer.empty()) {\n'
         '    menu_font = gfx::Font(loafer, menu_font.GetFontSize());\n'
         '  }\n'
         '  context_menu_font_list = font_list = gfx::FontList(menu_font);\n',
         "menu_config_win.cc: InitPlatform")


if __name__ == "__main__":
    main()
