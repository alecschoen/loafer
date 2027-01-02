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

"Preload pages" and the tracker warning (LOAF-694): content/ connects to a
site, looks its name up or fetches it before the warning's throttle is asked.
Each place that does asks content::MayConnectAhead first
(content/public/browser/loafer_connect_ahead.h, overrides/), which the
warning answers (tracker_warning.h), set beside the ad blocker's start in
chrome_browser_main_extra_parts_profiles.cc:

  - navigation_request.cc: the tab's own navigation, connected to as it
    starts. A frame's is the blocker's (above).
  - preconnect_manager_impl.cc: a link pressed or pointed at, a page's
    preconnect and dns-prefetch hints, what the browser learnt a page needs.
  - navigation_early_hints_manager.cc: the hints in a 103 answer, connected
    to or fetched before the page is there, "Preload pages" on or off. A file
    is also checked as the page's own request for it would be (LOAF-702,
    adblock_factory.h): they don't pass the blocker's proxy.
  - prefetch_service.cc: a page fetched ahead, each redirect too (speculation
    rules, on a site the blocker is off for).

A page loaded ahead whole (a prerender) is a navigation: the warning's own
throttle stops it.

And chrome_browser_main.cc: a first launch no longer opens ungoogled's
welcome page (chrome://ungoogled-first-run, ungoogled's first-run-page
patch). Loafer's own quick start covers a first run (2026-10-18), and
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
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n',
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
         "  // Loafer (LOAF-681): a link from a file goes to its space's storage.\n"
         "  loafer::MaybeAddStorageThrottle(registry);\n"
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

    connect_ahead(sys.argv[1])


def connect_ahead(root):
    """LOAF-694: no connection ahead to a site the tracker warning is for."""
    include = '#include "content/public/browser/loafer_connect_ahead.h"\n'

    edit(root + "/content/public/browser/BUILD.gn",
         '    "preconnect_manager.h",\n',
         '    "loafer_connect_ahead.cc",  # Loafer (LOAF-694)\n'
         '    "loafer_connect_ahead.h",\n'
         '    "preconnect_manager.h",\n',
         "content/public BUILD.gn: loafer_connect_ahead")

    nav = root + "/content/browser/renderer_host/navigation_request.cc"
    edit(nav, '#include "content/public/browser/navigation_controller.h"\n',
         include + '#include "content/public/browser/navigation_controller.h"\n',
         "navigation_request.cc: include")
    edit(nav,
         "            frame_tree_node_->current_frame_host()) &&\n"
         "        IsAllowedByConnectionAllowlist(/*is_redirect=*/false,\n",
         "            frame_tree_node_->current_frame_host()) &&\n"
         "        // Loafer (LOAF-694): not to a site that gets a warning first.\n"
         "        (!IsInOutermostMainFrame() ||\n"
         "         MayConnectAhead(controller->GetBrowserContext(),\n"
         "                         common_params_->url)) &&\n"
         "        IsAllowedByConnectionAllowlist(/*is_redirect=*/false,\n",
         "navigation_request.cc: the tab's own connection")

    manager = (root + "/content/browser/preloading/preconnect/"
               "preconnect_manager_impl.cc")
    edit(manager, '#include "content/public/browser/preconnect_request.h"\n',
         include + '#include "content/public/browser/preconnect_request.h"\n',
         "preconnect_manager_impl.cc: include")
    edit(manager,
         "  auto [it, inserted] = preresolve_info_.try_emplace(url);\n",
         "  // Loafer (LOAF-694): not to a site that gets a warning first.\n"
         "  std::erase_if(requests, [this](const PreconnectRequest& request) {\n"
         "    return !MayConnectAhead(browser_context_, request.origin.GetURL());\n"
         "  });\n"
         "  if (requests.empty()) {\n"
         "    return;\n"
         "  }\n"
         "  auto [it, inserted] = preresolve_info_.try_emplace(url);\n",
         "preconnect_manager_impl.cc: what a page is expected to need")
    edit(manager,
         "  if (!url.SchemeIsHTTPOrHTTPS()) {\n"
         "    return;\n"
         "  }\n"
         "  PreresolveJobId job_id",
         "  if (!url.SchemeIsHTTPOrHTTPS() ||\n"
         "      !MayConnectAhead(browser_context_, url)) {  // Loafer (LOAF-694)\n"
         "    return;\n"
         "  }\n"
         "  PreresolveJobId job_id",
         "preconnect_manager_impl.cc: one name looked up")
    edit(manager,
         "    if (!url.SchemeIsHTTPOrHTTPS()) {\n"
         "      continue;\n",
         "    if (!url.SchemeIsHTTPOrHTTPS() ||\n"
         "        !MayConnectAhead(browser_context_, url)) {  // Loafer (LOAF-694)\n"
         "      continue;\n",
         "preconnect_manager_impl.cc: names looked up")
    edit(manager,
         "  if (!url.SchemeIsHTTPOrHTTPS()) {\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  if (base::FeatureList::IsEnabled(\n",
         "  if (!url.SchemeIsHTTPOrHTTPS() ||\n"
         "      !MayConnectAhead(browser_context_, url)) {  // Loafer (LOAF-694)\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  if (base::FeatureList::IsEnabled(\n",
         "preconnect_manager_impl.cc: a connection")

    hints = root + "/content/browser/loader/navigation_early_hints_manager.cc"
    edit(hints, '#include "content/public/browser/storage_partition.h"\n',
         include + '#include "content/public/browser/storage_partition.h"\n',
         "navigation_early_hints_manager.cc: include")
    edit(hints,
         "      // TODO(crbug.com/40496584): Support other `rel` attributes.\n",
         "      // Loafer (LOAF-694): not to a site that gets a warning first.\n"
         "      if (!MayConnectAhead(&*browser_context_, link->href)) {\n"
         "        continue;\n"
         "      }\n"
         "\n"
         "      // TODO(crbug.com/40496584): Support other `rel` attributes.\n",
         "navigation_early_hints_manager.cc: its hints")
    edit(hints,
         "  if (!CheckContentSecurityPolicyForPreload(link, content_security_policies)) {\n"
         "    return;\n"
         "  }\n",
         "  if (!CheckContentSecurityPolicyForPreload(link, content_security_policies)) {\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  // Loafer (LOAF-702): not one the ad blocker stops on this page.\n"
         "  if (!MayFetchHintedFile(&*browser_context_, origin_, link->href,\n"
         "                          *destination)) {\n"
         "    return;\n"
         "  }\n",
         "navigation_early_hints_manager.cc: its files")

    prefetch = root + "/content/browser/preloading/prefetch/prefetch_service.cc"
    edit(prefetch, '#include "content/public/browser/network_service_instance.h"\n',
         include + '#include "content/public/browser/network_service_instance.h"\n',
         "prefetch_service.cc: include")
    edit(prefetch,
         "  // Prefetch to an URL not allowed by connection allowlist is not eligible.\n",
         "  // Loafer (LOAF-694): nor to a site that gets a warning first.\n"
         "  if (!MayConnectAhead(browser_context_, params.url)) {\n"
         "    return std::move(params).Finish(\n"
         "        PreloadingEligibility::kPreloadingDisabled);\n"
         "  }\n"
         "\n"
         "  // Prefetch to an URL not allowed by connection allowlist is not eligible.\n",
         "prefetch_service.cc: a page fetched ahead")

    parts = (root + "/chrome/browser/profiles/"
             "chrome_browser_main_extra_parts_profiles.cc")
    edit(parts, '#include "chrome/browser/ui/loafer/adblock/adblock_service.h"\n',
         '#include "chrome/browser/ui/loafer/adblock/adblock_service.h"\n'
         '#include "chrome/browser/ui/loafer/adblock/tracker_warning.h"\n',
         "chrome_browser_main_extra_parts_profiles.cc: include")
    edit(parts, "  loafer::adblock::Service::Get().Prewarm();\n",
         "  loafer::adblock::Service::Get().Prewarm();\n"
         "  loafer::adblock::WatchConnectionsAhead();  // LOAF-694\n",
         "chrome_browser_main_extra_parts_profiles.cc: the check set")


if __name__ == "__main__":
    main()
