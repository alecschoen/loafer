#!/usr/bin/env python3
"""Loafer's shared WebUI resources: the interface font in Chromium's own
WebUI (LOAF-326), the motion timings and helper (LOAF-331), and the shared
look values (LOAF-586).

  gen-ui-font.py <chromium work tree>

Chromium's WebUI pages (settings, history, bookmarks, downloads, extensions,
flags...) take their text font from text_defaults_md.css, whose
`$i18nRaw{fontfamilyMd}` is webui::GetFontFamilyMd(): on Linux "Roboto, <the
desktop's font>", Roboto bundled in chrome://resources. Loafer's pages and
Chromium's should share one font, the one Settings > Look and feel > Font
picks (Open Sans by default):

  - The faces are bundled beside Roboto: ui/webui/resources/fonts/loafer/
    (woff2, per alphabet; copied in from overrides/) and css/loafer_fonts.css
    (an @font-face per face and alphabet), listed in the two BUILD.gn files.
    A face is only fetched when a page uses it.
  - text_defaults_md.css imports loafer_fonts.css.
  - GetFontFamilyMd() returns `var(--loafer-ui-font, <the choice>)`. The
    placeholder values of chrome://resources are filled once per profile, so
    the value inside is only the choice at that moment; the live one comes
    from chrome://theme/colors.css's --loafer-ui-font (gen-webui-colors.py),
    fetched again when the choice changes. ui/base can't read prefs: chrome/
    hands in a getter (loafer::shell::RegisterLocalStatePrefs).

The motion timings, css/loafer_motion.css, and the helper that reads the
browser's motion switches, js/loafer_motion.ts, are listed in the css and js
BUILD.gn files too; Loafer's own pages load them (LOAF-331). So is
css/loafer_tokens.css, the look values Loafer's pages share, the groundwork
of themes (LOAF-586), css/loafer_theme_pic.css, a theme's drawing on a card
(LOAF-597), and js/loafer_space_colors.ts, a space's shades (LOAF-588).

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import os
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-ui-font: anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    root = sys.argv[1]
    here = os.path.dirname(os.path.abspath(__file__))
    fonts = os.path.join(here, "..", "..", "overrides", "ui", "webui", "resources", "fonts", "loafer")
    files = sorted(
        f"fonts/loafer/{face}/{name}"
        for face in os.listdir(fonts)
        for name in os.listdir(os.path.join(fonts, face))
        if name.endswith(".woff2"))
    if not files:
        sys.exit("gen-ui-font: no fonts under overrides/ui/webui/resources/fonts/loafer")

    build = root + "/ui/webui/resources/BUILD.gn"
    listed = "".join(f'    "{f}",\n' for f in files)
    edit(build,
         '      "roboto/roboto-regular.woff2",\n'
         '    ]\n'
         '  }\n',
         '      "roboto/roboto-regular.woff2",\n'
         '    ]\n'
         '  }\n'
         '\n'
         '  # Loafer (LOAF-326): the interface fonts Settings offers, Open Sans by\n'
         '  # default (css/loafer_fonts.css).\n'
         '  input_files += [\n' + listed + '  ]\n',
         "ui/webui/resources/BUILD.gn: the fonts")

    css = root + "/ui/webui/resources/css/BUILD.gn"
    edit(css,
         '  if (is_linux) {\n'
         '    in_files += [ "roboto.css" ]\n'
         '  }\n',
         '  if (is_linux) {\n'
         '    in_files += [ "roboto.css" ]\n'
         '  }\n'
         '\n'
         '  # Loafer: the interface fonts (LOAF-326), the motion timings\n'
         '  # (LOAF-331) and the shared look values (LOAF-586).\n'
         '  in_files += [\n'
         '    "loafer_fonts.css",\n'
         '    "loafer_motion.css",\n'
         '    "loafer_theme_pic.css",\n'
         '    "loafer_tokens.css",\n'
         '  ]\n',
         "css/BUILD.gn: loafer_fonts.css, loafer_motion.css, loafer_theme_pic.css, loafer_tokens.css")

    # The motion helper beside them (LOAF-331): chrome://resources/js/
    # loafer_motion.js, shared by the sidebar, the command bar and site
    # controls; and a space's colour turned into its shades (LOAF-588), shared
    # by the sidebar, Settings and history.
    js = root + "/ui/webui/resources/js/BUILD.gn"
    edit(js,
         '    "load_time_data_deprecated.js",\n',
         '    "load_time_data_deprecated.js",\n'
         '    "loafer_motion.ts",\n'
         '    "loafer_space_colors.ts",\n',
         "js/BUILD.gn: loafer_motion.ts, loafer_space_colors.ts")

    defaults = root + "/ui/webui/resources/css/text_defaults_md.css"
    edit(defaults,
         '<if expr="is_linux">\n'
         '@import url(//resources/css/roboto.css);\n'
         '</if>\n',
         '<if expr="is_linux">\n'
         '@import url(//resources/css/roboto.css);\n'
         '</if>\n'
         '/* Loafer (LOAF-326): the interface font, $i18nRaw{fontfamilyMd}. */\n'
         '@import url(//resources/css/loafer_fonts.css);\n',
         "text_defaults_md.css: import loafer_fonts.css")

    util_h = root + "/ui/base/webui/web_ui_util.h"
    edit(util_h,
         'COMPONENT_EXPORT(UI_BASE) std::string GetFontFamily();\n',
         'COMPONENT_EXPORT(UI_BASE) std::string GetFontFamily();\n'
         '\n'
         '// Loafer (LOAF-326): the CSS stack of the interface font Settings picks,\n'
         '// for GetFontFamilyMd(). ui/base can\'t read prefs; chrome/ hands in the\n'
         '// getter once Local State exists.\n'
         'COMPONENT_EXPORT(UI_BASE)\n'
         'void SetLoaferUiFontStackGetter(std::string (*getter)());\n',
         "web_ui_util.h: the getter's setter")

    util = root + "/ui/base/webui/web_ui_util.cc"
    edit(util,
         'std::string GetFontFamilyMd() {\n'
         '#if BUILDFLAG(IS_LINUX)\n',
         '// Loafer (LOAF-326): see SetLoaferUiFontStackGetter.\n'
         'std::string (*g_loafer_ui_font_stack)() = nullptr;\n'
         '\n'
         'std::string GetFontFamilyMd() {\n'
         '  // Loafer (LOAF-326): the interface font, with chrome://theme/colors.css\'s\n'
         '  // --loafer-ui-font taking over on the pages that load it, so a change\n'
         '  // shows without a restart (this value is filled once per profile).\n'
         '  if (g_loafer_ui_font_stack) {\n'
         '    return "var(--loafer-ui-font, " + g_loafer_ui_font_stack() + ")";\n'
         '  }\n'
         '#if BUILDFLAG(IS_LINUX)\n',
         "web_ui_util.cc: GetFontFamilyMd")
    edit(util,
         'std::string GetFontSize() {\n',
         'void SetLoaferUiFontStackGetter(std::string (*getter)()) {\n'
         '  g_loafer_ui_font_stack = getter;\n'
         '}\n'
         '\n'
         'std::string GetFontSize() {\n',
         "web_ui_util.cc: SetLoaferUiFontStackGetter")


if __name__ == "__main__":
    main()
