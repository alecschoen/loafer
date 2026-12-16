// loafer:// pages that don't open in a tab (LOAF-302), and loafer://newtab
// as Loafer's empty tab.
//
// Some of Chromium's internal pages are dialogs' insides, Google-only or
// dead in ungoogled; six of them crash the whole browser when typed in
// (their page sends a message nothing answers, which is fatal). Loafer's
// own top-chrome pages opened as a tab are broken fragments. In a tab, all
// of them get the "blocked by Loafer" page (ERR_BLOCKED_BY_CLIENT), as
// ungoogled gives loafer://app-settings. Where they belong -- a dialog, the
// sidebar, the Settings window -- they load as before.
//
// Chromium's settings page is Loafer's Settings window now (LOAF-215):
// loafer://settings, at any of its places, opens the window there instead,
// from a tab of a window with the sidebar.
//
// Chromium's new tab page (Google's logo and "Search Google") is never
// Loafer's: its empty tab is about:blank. An extension's tabs.create({})
// still asks for chrome://newtab, so that is rewritten, not blocked --
// unless ungoogled's custom new tab page is set.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_BLOCKED_PAGES_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_BLOCKED_PAGES_H_

class GURL;

namespace content {
class BrowserContext;
class NavigationThrottleRegistry;
}  // namespace content

namespace loafer::blocked_pages {

// Adds the blocking throttle to a main-frame navigation to a listed
// chrome:// host -- it blocks only in a tab -- or the one sending
// chrome://settings to the Settings window. Called from
// CreateThrottlesForNavigation.
void MaybeAddThrottle(content::NavigationThrottleRegistry& registry);

// A BrowserURLHandler: chrome://newtab and Chromium's new tab pages become
// about:blank. Always returns false, so the other handlers still run.
bool RewriteNewTab(GURL* url, content::BrowserContext* browser_context);

}  // namespace loafer::blocked_pages

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_BLOCKED_PAGES_H_
