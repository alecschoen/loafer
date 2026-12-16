#!/usr/bin/env python3
"""Private windows' wording (LOAF-140): "New private window", not Chromium's
"New Incognito window", in the "More…" menu.

  gen-private-window.py <chromium work tree>

English for now: the message's id follows its text, so its old translations
no longer match it and other languages show this English until Loafer's own
are done (LOAF-17's i18n pass). The anchor is Chromium's text; a missing
anchor is an error, not a silent skip.
"""
import sys


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-private-window.py <chromium_src_root>")
    path = sys.argv[1] + "/chrome/app/generated_resources.grd"
    src = open(path, encoding="utf-8").read()
    old = ('<message name="IDS_NEW_INCOGNITO_WINDOW" desc="The text label of a menu item for opening a new Incognito window">\n'
           '          New &amp;Incognito window\n')
    new = ('<message name="IDS_NEW_INCOGNITO_WINDOW" desc="The text label of a menu item for opening a new Incognito window">\n'
           '          New &amp;private window\n')
    if src.count(old) != 1:
        sys.exit("error: IDS_NEW_INCOGNITO_WINDOW found %d times in %s" % (src.count(old), path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   generated_resources.grd: New private window: done")


if __name__ == "__main__":
    main()
