#!/usr/bin/env python3
"""The interface font's other alphabets in Linux's font fallback (LOAF-330).

  linux/gen-native-font.py <chromium work tree>

GetFallbackFont looks in Loafer's other alphabets first, then fontconfig, so
Cyrillic and Greek stay in the face. Split out of gen-native-font.py
(LOAF-464), which keeps Loafer's typefaces themselves.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-native-font (linux): anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: linux/gen-native-font.py <chromium_src_root>")
    root = sys.argv[1]

    ffl = root + "/ui/gfx/font_fallback_linux.cc"
    edit(ffl,
         '#include "ui/gfx/platform_font.h"\n',
         '#include "ui/gfx/platform_font.h"\n'
         '#include "ui/gfx/platform_font_skia.h"\n',
         "font_fallback_linux.cc: include")
    edit(ffl,
         '  // The text passed must be at least length 1.\n'
         '  if (text.empty())\n'
         '    return false;\n'
         '\n'
         '  FallbackFontEntriesCache* cache = GetFallbackFontEntriesCacheInstance();\n',
         '  // The text passed must be at least length 1.\n'
         '  if (text.empty())\n'
         '    return false;\n'
         '\n'
         '  // Loafer (LOAF-330): the interface font\'s other alphabets first --\n'
         '  // Loafer\'s own files, which fontconfig doesn\'t know.\n'
         '  if (sk_sp<SkTypeface> loafer = PlatformFontSkia::LoaferUiFallbackTypeface(\n'
         '          font.GetFontName(), static_cast<int>(font.GetWeight()), text)) {\n'
         '    *result = Font(PlatformFont::CreateFromSkTypeface(\n'
         '        std::move(loafer), font.GetFontSize(), font.GetFontRenderParams()));\n'
         '    return true;\n'
         '  }\n'
         '\n'
         '  FallbackFontEntriesCache* cache = GetFallbackFontEntriesCacheInstance();\n',
         "font_fallback_linux.cc: GetFallbackFont")


if __name__ == "__main__":
    main()
