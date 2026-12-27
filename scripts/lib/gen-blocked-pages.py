#!/usr/bin/env python3
"""loafer:// pages that don't open in a tab, and loafer://newtab as Loafer's
empty tab (LOAF-302, from the page tour LOAF-285).

  gen-blocked-pages.py <chromium work tree>

The blocking and the rewrite live in loafer/shell/blocked_pages.cc
(overrides/, its sources in gen-shell.py's ui target list). Here, the
places Chromium calls them, all in chrome_content_browser_client.cc:

  - CreateThrottlesForNavigation: the throttle, after Chromium's own. It
    blocks a listed host (six crash the browser in a tab) only in a tab,
    with ungoogled's "blocked by Loafer" page. Beside it, the tracker
    warning's (LOAF-421), on Android too (LOAF-440, for Loafer Mobile), and
    the ad blocker's for a page's frames (LOAF-647), on both.
  - ShouldPreconnectNavigation: no connection opened ahead for a frame the
    blocker has yet to check (LOAF-647).
  - BrowserURLHandlerCreated: chrome://newtab and Chromium's new tab pages
    to about:blank. After the extensions' handlers (a new tab page an
    extension sets wins) and ungoogled's custom new tab page, before
    Chromium's own newtab rewrite.

And chrome_browser_main.cc: a first launch no longer opens ungoogled's
welcome page (chrome://ungoogled-first-run, ungoogled's first-run-page
patch). Loafer's own quick start covers a first run (Alec, 2026-10-18), and
the page joins the blocked list.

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
        sys.exit("usage: gen-blocked-pages.py <chromium_src_root>")
    ccbc = sys.argv[1] + "/chrome/browser/chrome_content_browser_client.cc"
    main_cc = sys.argv[1] + "/chrome/browser/chrome_browser_main.cc"

    edit(ccbc, '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         '#include "chrome/browser/ui/loafer/adblock/adblock_frames.h"\n'
         '#include "chrome/browser/ui/loafer/adblock/tracker_warning.h"\n'
         '#include "chrome/browser/ui/loafer/dns/dns_names.h"\n'
         '#include "chrome/browser/ui/loafer/shell/blocked_pages.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "chrome_content_browser_client.cc: include")

    edit(ccbc,
         "    content::NavigationThrottleRegistry& registry) {\n"
         "  CreateAndAddChromeThrottlesForNavigation(registry);\n",
         "    content::NavigationThrottleRegistry& registry) {\n"
         "  CreateAndAddChromeThrottlesForNavigation(registry);\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-302): pages that crash or are dead don't open in a tab.\n"
         "  loafer::blocked_pages::MaybeAddThrottle(registry);\n"
         "  // Loafer (LOAF-421): a tracker's site warns before it opens.\n"
         "  loafer::adblock::MaybeAddTrackerWarning(registry);\n"
         "  // Loafer (LOAF-412): the names a tab's lookups couldn't find, for\n"
         "  // its site controls' \"Use normal DNS for it\".\n"
         "  loafer::dns_names::WatchFailures(\n"
         "      registry.GetNavigationHandle().GetWebContents(),\n"
         "      g_browser_process->local_state());\n"
         "#else\n"
         "  // Loafer Mobile (LOAF-440, LMOB-53): the tracker warning on the phone\n"
         "  // too; desktop's call above stays where it was.\n"
         "  loafer::adblock::MaybeAddTrackerWarning(registry);\n"
         "#endif\n"
         "  // Loafer (LOAF-647): a page's frames from sites on the blocker's lists.\n"
         "  loafer::adblock::MaybeAddFrameThrottle(registry);\n",
         "chrome_content_browser_client.cc: the throttle")

    edit(ccbc,
         "bool ChromeContentBrowserClient::ShouldPreconnectNavigation(\n"
         "    content::RenderFrameHost* render_frame_host) {\n",
         "bool ChromeContentBrowserClient::ShouldPreconnectNavigation(\n"
         "    content::RenderFrameHost* render_frame_host) {\n"
         "  // Loafer (LOAF-647): no connection to a frame's site before the\n"
         "  // blocker has checked it.\n"
         "  if (!loafer::adblock::MayPreconnect(render_frame_host)) {\n"
         "    return false;\n"
         "  }\n",
         "chrome_content_browser_client.cc: no connection ahead for a frame")

    edit(ccbc,
         "  handler->AddHandlerPair(&HandleChromeAboutAndChromeSyncRewrite,\n"
         "                          BrowserURLHandler::null_handler());\n",
         "  handler->AddHandlerPair(&HandleChromeAboutAndChromeSyncRewrite,\n"
         "                          BrowserURLHandler::null_handler());\n"
         "\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-302): chrome://newtab is Loafer's empty tab, unless an\n"
         "  // extension or ungoogled's custom new tab page took it above.\n"
         "  handler->AddHandlerPair(&loafer::blocked_pages::RewriteNewTab,\n"
         "                          BrowserURLHandler::null_handler());\n"
         "#endif\n",
         "chrome_content_browser_client.cc: the newtab rewrite")

    edit(main_cc,
         '      browser_creator_->AddFirstRunTabs({GURL("chrome://ungoogled-first-run")});\n',
         '      // Loafer (LOAF-302): no ungoogled welcome page; Loafer has its own.\n',
         "chrome_browser_main.cc: no ungoogled welcome tab")


if __name__ == "__main__":
    main()
