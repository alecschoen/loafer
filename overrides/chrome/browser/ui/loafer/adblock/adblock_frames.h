// The ad and tracker blocker for the frames on a page (LOAF-647): a page of
// another site's, built into this one.
//
// adblock_factory.cc checks what a page and its frames ask for; what a frame
// itself opens is a navigation, and goes past it. This throttle checks
// those: a frame's address as it starts, and each redirect on the way, as
// the lists' "sub_frame", for the site in the address bar, by the same
// switch and the same site's choice. One on the lists is stopped before
// anything is sent to it and its box collapses, so no error page is left in
// the page; it counts in the site controls as any blocked request does.
// Before the lists are first loaded a frame waits for them, at most
// kHoldLimit, as requests do (LOAF-545). The tab's own navigation isn't
// this one's: a tracker's site there gets a warning (tracker_warning.h).

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FRAMES_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FRAMES_H_

namespace content {
class NavigationThrottleRegistry;
class RenderFrameHost;
}

namespace loafer::adblock {

// From CreateThrottlesForNavigation: a frame's navigation gets the throttle.
void MaybeAddFrameThrottle(content::NavigationThrottleRegistry& registry);

// From ShouldPreconnectNavigation: with Settings' "Preload pages" on,
// Chromium connects to an address before the throttles are asked, which
// would show a listed site the user's address all the same. Not for a frame,
// then, on a page the blocker works on; the tab's own is the warning's
// (MayReachAhead, tracker_warning.h).
bool MayPreconnect(content::RenderFrameHost* frame);

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FRAMES_H_
