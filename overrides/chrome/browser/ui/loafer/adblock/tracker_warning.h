// A warning before opening a tracker's or ad server's site (LOAF-421, Brave's
// Aggressive domain blocking; the mockup the maintainer approved, 2026-11-05).
//
// A page's own requests to trackers are blocked without asking (adblock_
// factory.cc). This is the other case: the tab itself going to a site on
// the lists -- a tracking link in an email, a redirect through an ad server.
// Before it loads, Chromium's interstitial machinery shows Loafer's page
// instead: "<site> follows people across the web", with Go back, Open it
// anyway, and "Don't warn me about this site again".
//
// "On the lists" is the site's root, https://host/, blocked as a third
// party's request: the lists' ||host^ entries, which don't name a page
// itself (adblock-rust matches only $document rules to one), and not their
// address-part rules, which a page's own address can happen to match. On
// while Settings > Privacy > Ads and trackers' "Warn before a tracker's site"
// is, and the blocker; a site allowed in its site controls isn't warned
// about. On desktop it's built with core's sources (gen-shell.py); on
// Android, in the ad blocker's own target, for Loafer Mobile (LOAF-440,
// LMOB-53), whose Settings reads and sets the same prefs.
//
// With Settings' "Preload pages" on, Chromium connects to a site before a
// navigation's throttles are asked, or before there is a navigation (a link
// pressed, a page's hints); for the hints in a 103 answer, with it off too.
// None of that goes to a site this warns about (LOAF-694): it only happens
// once the person said to open it.
#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_TRACKER_WARNING_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_TRACKER_WARNING_H_

#include <string>
#include <utility>
#include <vector>

class PrefService;

namespace content {
class BrowserContext;
class NavigationThrottleRegistry;
}

class GURL;

namespace loafer::adblock {

// From CreateThrottlesForNavigation: a primary main frame's navigation gets
// the throttle that warns. A page loaded ahead (a prerender) of a site with a
// warning is dropped instead: opening it then starts afresh, and warns.
void MaybeAddTrackerWarning(content::NavigationThrottleRegistry& registry);

// Whether a connection may be opened to |url|'s site, its name looked up or a
// page of it fetched before anyone goes there. No for a site that would get
// the warning, and for any the warning could be for while the lists are still
// loading. A tab's "Open it anyway" isn't known here: that tab goes on without
// connections ahead.
bool MayReachAhead(content::BrowserContext* context, const GURL& url);
// At start: content/ asks MayReachAhead, and MayFetchHintedFile
// (adblock_factory.h) for a 103 answer's files (loafer_connect_ahead.h).
void WatchConnectionsAhead();

// The sites opened without a warning ("Don't warn me about this site
// again"), newest first: (host, when added, ms since the epoch).
std::vector<std::pair<std::string, double>> TrackerSkips(PrefService* prefs);
// "Warn again".
void RemoveTrackerSkip(PrefService* prefs, const std::string& host);

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_TRACKER_WARNING_H_
