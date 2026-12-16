#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"

#include "base/functional/callback_helpers.h"
#include "base/memory/ptr_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "ui/gfx/color_utils.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace loafer::shell {

namespace {

constexpr char kUserDataKey[] = "loafer.placeholder_tab";

bool IsBlankURL(const GURL& url) {
  return url.is_empty() || url.IsAboutBlank();
}

// Rides on the placeholder's WebContents: marks it, carries its space tint
// (LOAF-66), and watches for it becoming a real tab.
//
// The tint is applied twice over. As the page *base* background, which
// shows from the first paint -- but only in light mode: under a dark colour
// scheme Blink paints a blank document with its own dark background and
// ignores the base colour. And as the blank document's own background
// style, injected once it has loaded, which wins in either scheme. The base
// colour must be cleared when the tab navigates, or it would stay behind
// every site that relies on the default white; the injected style goes with
// the blank document by itself.
class PlaceholderMarker : public base::SupportsUserData::Data,
                          public content::WebContentsObserver {
 public:
  explicit PlaceholderMarker(content::WebContents* contents)
      : content::WebContentsObserver(contents) {}

  void SetTint(std::optional<SkColor> tint, std::optional<SkColor> tint_to) {
    tint_ = tint;
    tint_to_ = tint ? tint_to : std::nullopt;
    // The base colour cannot be a gradient: for a gradient space it is the
    // midpoint, for the first paint only; the injected style draws the rest.
    web_contents()->SetPageBaseBackgroundColor(
        tint_ && tint_to_ ? std::optional<SkColor>(color_utils::AlphaBlend(
                                *tint_, *tint_to_, 0.5f))
                          : tint_);
    InjectTint();
  }

  void DidFinishLoad(content::RenderFrameHost* rfh,
                     const GURL& validated_url) override {
    if (rfh->IsInPrimaryMainFrame() && IsBlankURL(validated_url)) {
      InjectTint();
    }
  }

  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->HasCommitted() || !handle->IsInPrimaryMainFrame() ||
        IsBlankURL(handle->GetURL())) {
      return;
    }
    content::WebContents* contents = web_contents();
    contents->SetPageBaseBackgroundColor(std::nullopt);
    contents->RemoveUserData(kUserDataKey);  // Deletes |this|; return now.
  }

 private:
  void InjectTint() {
    content::RenderFrameHost* rfh = web_contents()->GetPrimaryMainFrame();
    if (!rfh || !rfh->IsRenderFrameLive() ||
        !IsBlankURL(rfh->GetLastCommittedURL())) {
      return;  // DidFinishLoad will call again once the blank page is up.
    }
    auto hex = [](SkColor c) {
      return base::StringPrintf("#%02x%02x%02x", SkColorGetR(c),
                                SkColorGetG(c), SkColorGetB(c));
    };
    // The same 165-degree gradient the window's frame and sidebar draw. The
    // root is stretched to the viewport: a gradient is sized to the element
    // it paints, and a blank document's root is a few pixels tall, which
    // would repeat it in bands.
    const std::string value =
        !tint_     ? std::string()
        : tint_to_ ? "linear-gradient(165deg, " + hex(*tint_) + " 0%, " +
                         hex(*tint_to_) + " 100%)"
                   : hex(*tint_);
    // An isolated world shares the DOM, so the style lands on the page, but
    // runs apart from anything the page itself might run.
    rfh->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16("document.documentElement.style.background = '" +
                          value + "';" +
                          "document.documentElement.style.minHeight = '" +
                          (tint_to_ ? "100%" : "") + "';"),
        base::NullCallback(), ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  std::optional<SkColor> tint_;
  std::optional<SkColor> tint_to_;
};

constexpr char kStartupPlaceholder[] = "about:blank#loafer-start";

bool IsBlank(content::WebContents* contents) {
  // Any about:blank counts, fragment or not: the startup placeholder carries
  // one. A navigation that has not committed yet leaves the URL empty.
  return IsBlankURL(contents->GetLastCommittedURL());
}

}  // namespace

void MarkPlaceholderTab(content::WebContents* contents) {
  if (!contents) {
    return;
  }
  contents->SetUserData(kUserDataKey,
                        std::make_unique<PlaceholderMarker>(contents));
  if (loafer::SpacesService* spaces = loafer::SpacesServiceFactory::GetForProfile(
          Profile::FromBrowserContext(contents->GetBrowserContext()))) {
    spaces->TintPlaceholder(contents);
  }
}

void ClearPlaceholderTab(content::WebContents* contents) {
  if (contents && contents->GetUserData(kUserDataKey)) {
    contents->SetPageBaseBackgroundColor(std::nullopt);
    contents->RemoveUserData(kUserDataKey);
  }
}

void SetPlaceholderTint(content::WebContents* contents,
                        std::optional<SkColor> tint,
                        std::optional<SkColor> tint_to) {
  if (IsPlaceholderTab(contents)) {
    static_cast<PlaceholderMarker*>(contents->GetUserData(kUserDataKey))
        ->SetTint(tint, tint_to);
  }
}

bool IsPlaceholderTab(content::WebContents* contents) {
  // The URL test is what makes this self-clearing: the moment the tab goes
  // somewhere it counts as a real tab, whether the command bar sent it there
  // or a link did.
  return contents && contents->GetUserData(kUserDataKey) && IsBlank(contents);
}

GURL StartupPlaceholderURL() {
  return GURL(kStartupPlaceholder);
}

bool IsStartupPlaceholderURL(const GURL& url) {
  return url == GURL(kStartupPlaceholder);
}

}  // namespace loafer::shell
