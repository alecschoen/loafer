#include "chrome/browser/ui/loafer/adblock/adblock_frames.h"

#include <memory>

#include "base/callback_list.h"
#include "base/functional/bind.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace loafer::adblock {

namespace {

// The site in the address bar for a frame anywhere in the page, or an empty
// URL for a page without one (a sandboxed page's), as adblock_factory.cc.
GURL SourceFor(content::RenderFrameHost* frame) {
  const url::Origin& top =
      frame->GetOutermostMainFrame()->GetLastCommittedOrigin();
  return top.opaque() ? GURL() : top.GetURL();
}

// The original profile's, so a private window follows the normal one.
SiteLevel LevelAt(content::RenderFrameHost* frame, const GURL& source) {
  return LevelFor(Profile::FromBrowserContext(frame->GetBrowserContext())
                      ->GetOriginalProfile()
                      ->GetPrefs(),
                  source.host());
}

class FrameThrottle : public content::NavigationThrottle {
 public:
  explicit FrameThrottle(content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override { return Check(); }
  // An address that isn't on the lists sending the frame on to one that is.
  ThrottleCheckResult WillRedirectRequest() override { return Check(); }

  const char* GetNameForLogging() override {
    return "LoaferAdblockFrameThrottle";
  }

 private:
  ThrottleCheckResult Check() {
    content::NavigationHandle* handle = navigation_handle();
    const GURL& url = handle->GetURL();
    if (!url.SchemeIsHTTPOrHTTPS()) {
      return PROCEED;
    }
    // A frame's parent, or the page a fenced frame is in; it's there for as
    // long as this navigation is.
    content::RenderFrameHost* parent = handle->GetParentFrameOrOuterDocument();
    const GURL source = SourceFor(parent);
    if (source.is_empty()) {
      return PROCEED;
    }
    const SiteLevel level = LevelAt(parent, source);
    if (level == SiteLevel::kAllowBoth) {
      return PROCEED;
    }
    Service& service = Service::Get();
    if (!service.ready() && !hold_expired_) {
      service.Prewarm();
      lists_loaded_ = service.AddListsChangedCallback(base::BindRepeating(
          &FrameThrottle::Release, base::Unretained(this)));
      hold_limit_.Start(FROM_HERE, kHoldLimit,
                        base::BindOnce(&FrameThrottle::OnHoldLimit,
                                       base::Unretained(this)));
      return DEFER;
    }
    const Kind kind = service.Check(url, source, "sub_frame", level);
    if (kind == Kind::kNone) {
      return PROCEED;
    }
    content::WebContents* contents = handle->GetWebContents();
    TabData::CreateForWebContents(contents);
    TabData::FromWebContents(contents)->Record(kind, url.host());
    return BLOCK_REQUEST_AND_COLLAPSE;  // ERR_BLOCKED_BY_CLIENT
  }

  void OnHoldLimit() {
    hold_expired_ = true;  // the lists didn't come: this frame goes on
    Release();
  }

  // The held frame, checked now (or let through, past kHoldLimit).
  void Release() {
    lists_loaded_ = {};
    hold_limit_.Stop();
    const ThrottleCheckResult result = Check();
    // Either may delete `this`.
    if (result.action() == PROCEED) {
      Resume();
    } else if (result.action() != DEFER) {
      CancelDeferredNavigation(result);
    }
  }

  base::CallbackListSubscription lists_loaded_;
  base::OneShotTimer hold_limit_;
  bool hold_expired_ = false;
};

}  // namespace

void MaybeAddFrameThrottle(content::NavigationThrottleRegistry& registry) {
  if (registry.GetNavigationHandle().IsInOutermostMainFrame()) {
    return;
  }
  registry.AddThrottle(std::make_unique<FrameThrottle>(registry));
}

bool MayPreconnect(content::RenderFrameHost* frame) {
  if (!frame->GetParentOrOuterDocument()) {
    return true;
  }
  const GURL source = SourceFor(frame);
  return source.is_empty() || LevelAt(frame, source) == SiteLevel::kAllowBoth;
}

}  // namespace loafer::adblock
