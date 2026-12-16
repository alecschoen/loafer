#!/usr/bin/env python3
"""Loafer's uninstall card in place of Chromium's dialog (LOAF-496).

  win/gen-uninstall.py <chromium work tree>

Settings > Apps > Loafer > Uninstall runs setup.exe, which starts the
browser with --uninstall to ask first (DoUninstallTasks,
ShowUninstallBrowserPrompt). The maintainer picked Loafer's own card for
1.0.0, in the installer card's look (LOAF-512):
overrides/chrome/browser/ui/views/loafer_uninstall_card_win.{h,cc}.

  - uninstall_view.cc: ShowUninstallBrowserPrompt asks with the card, and
    with Chromium's dialog only if the card can't show.
  - chrome/browser/ui/views/BUILD.gn: the card in the uninstall prompt's
    source set, with gdiplus.lib.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-uninstall (win): anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: win/gen-uninstall.py <chromium_src_root>")
    root = sys.argv[1]
    views = root + "/chrome/browser/ui/views"

    cc = views + "/uninstall_view.cc"
    edit(cc,
         '#include "chrome/browser/ui/views/chrome_layout_provider.h"\n',
         '#include "chrome/browser/ui/views/chrome_layout_provider.h"\n'
         '#include "chrome/browser/ui/views/loafer_uninstall_card_win.h"\n',
         "uninstall_view.cc: include")
    edit(cc,
         'int ShowUninstallBrowserPrompt() {\n'
         '  CHECK(base::CurrentUIThread::IsSet(), base::NotFatalUntil::M162);\n'
         '  int result = content::RESULT_CODE_NORMAL_EXIT;\n',
         'int ShowUninstallBrowserPrompt() {\n'
         '  CHECK(base::CurrentUIThread::IsSet(), base::NotFatalUntil::M162);\n'
         '  int result = content::RESULT_CODE_NORMAL_EXIT;\n'
         '  // Loafer (LOAF-496): its own card; Chromium\'s dialog only if the\n'
         '  // card can\'t show.\n'
         '  if (loafer::ShowUninstallCard(&result)) {\n'
         '    return result;\n'
         '  }\n',
         "uninstall_view.cc: Loafer's card")

    gn = views + "/BUILD.gn"
    edit(gn,
         '  source_set("uninstall_browser_prompt") {\n'
         '    public = [ "uninstall_view.h" ]\n'
         '    sources = [ "uninstall_view.cc" ]\n',
         '  source_set("uninstall_browser_prompt") {\n'
         '    public = [ "uninstall_view.h" ]\n'
         '    sources = [\n'
         '      # Loafer (LOAF-496): its own uninstall card.\n'
         '      "loafer_uninstall_card_win.cc",\n'
         '      "loafer_uninstall_card_win.h",\n'
         '      "uninstall_view.cc",\n'
         '    ]\n'
         '    libs = [ "gdiplus.lib" ]  # Loafer (LOAF-496)\n',
         "views BUILD.gn: the card")


if __name__ == "__main__":
    main()
