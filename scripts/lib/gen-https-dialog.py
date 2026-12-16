#!/usr/bin/env python3
"""No "This site doesn't support a secure connection" over an error page
(LOAF-305).

  gen-https-dialog.py <chromium work tree>

Chromium 155's Ask-before-HTTP dialog (kHttpsFirstDialogUi) follows an
HTTPS upgrade that fell back to http. For a site that really is http-only,
the throttle cancels the http load with ERR_BLOCKED_BY_CLIENT and a blank
page, and the dialog asks over it. But when the http load itself fails --
a name that doesn't resolve, which Loafer's HTTPS-First setting falls back
from -- the dialog sat over the real error page, never went away, and both
its buttons left it: the page and its "Retry without private DNS" (LOAF-9)
were out of reach. The dialog now asks only over that blank page.

  - https_only_mode_tab_helper.cc: DidFinishNavigation shows the dialog
    unless the navigation ended on an error page of its own -- any net
    error but the throttle's ERR_BLOCKED_BY_CLIENT.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-https-dialog.py <chromium_src_root>")
    helper = sys.argv[1] + "/chrome/browser/ssl/https_only_mode_tab_helper.cc"

    edit(helper, '#include "url/gurl.h"\n',
         '#include "net/base/net_errors.h"\n'
         '#include "url/gurl.h"\n',
         "https_only_mode_tab_helper.cc: include")
    edit(helper,
         "      is_navigation_fallback_ &&\n"
         "      !navigation_handle->GetURL().SchemeIsCryptographic()) {\n",
         "      is_navigation_fallback_ &&\n"
         "      !navigation_handle->GetURL().SchemeIsCryptographic() &&\n"
         "      // Loafer (LOAF-305): not over an error page of the http load's own\n"
         "      // (a name that doesn't resolve): there's nothing to continue to, and\n"
         "      // the page says what's wrong. The throttle's blank page, over which\n"
         "      // the dialog asks for an http-only site, is ERR_BLOCKED_BY_CLIENT.\n"
         "      (!navigation_handle->IsErrorPage() ||\n"
         "       navigation_handle->GetNetErrorCode() == net::ERR_BLOCKED_BY_CLIENT)) {\n",
         "https_only_mode_tab_helper.cc: not over a real error page")


if __name__ == "__main__":
    main()
