#include "chrome/browser/ui/loafer/shell/blocked_pages.h"

#include <memory>
#include <string_view>

#include "base/command_line.h"
#include "base/containers/fixed_flat_set.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/common/pref_names.h"
#include "chrome/common/webui_url_constants.h"
#include "components/prefs/pref_service.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/url_constants.h"
#include "net/base/net_errors.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace loafer::blocked_pages {

namespace {

// The hosts blocked in a tab, from the loafer:// page tour (LOAF-285).
constexpr auto kBlockedHosts = base::MakeFixedFlatSet<std::string_view>({
    // A dialog's insides that crash the browser in a tab: each sends a
    // chrome.send no handler answers (WebUIImpl's NOTREACHED, fatal).
    "history-sync-optin",
    "managed-user-profile-notice",
    "profile-customization",
    "signin-dice-web-intercept.top-chrome",
    "signout-confirmation",
    "sync-confirmation",
    // Google accounts, sync, the Web Store, Windows-only: dead here.
    "batch-upload",
    "browser-switch",
    "default-browser-modal",
    "extensions-zero-state",
    "feedback",
    "intro",
    "signin-email-confirmation",
    "terms",
    // Ungoogled's welcome page: Loafer's first run has its own guide.
    "ungoogled-first-run",
    // Loafer's own pieces, only whole in their window, sidebar or bubble.
    "loafer-commandbar.top-chrome",
    "loafer-settings.top-chrome",
    "loafer-sidebar.top-chrome",
    "loafer-sitecontrols.top-chrome",
});

// Decided at the response, not the start: a new tab's first navigation
// starts before Navigate() puts its contents in the tab strip, so only by
// now is a tab a tab.
class BlockedPageThrottle : public content::NavigationThrottle {
 public:
  using content::NavigationThrottle::NavigationThrottle;

  ThrottleCheckResult WillProcessResponse() override {
    // Only in a tab: the same pages load in their dialogs and top-chrome
    // views.
    if (!tabs::TabInterface::MaybeGetFromContents(
            navigation_handle()->GetWebContents())) {
      return PROCEED;
    }
    // CANCEL, not BLOCK_RESPONSE: that one must carry ERR_BLOCKED_BY_RESPONSE.
    return ThrottleCheckResult(CANCEL, net::ERR_BLOCKED_BY_CLIENT);
  }
  const char* GetNameForLogging() override {
    return "LoaferBlockedPageThrottle";
  }
};

// Chromium's settings page (LOAF-215): everything on it has its place in
// Loafer's Settings window, so loafer://settings -- typed, a link, Chromium's
// own code -- opens the window there instead. A sub-page the window has no
// place for opens it where it was; the certificates stay Chromium's
// certificate manager (ShowForChromiumSubPage). The tab keeps the page it
// had; one opened for this alone, with nothing in it yet, goes. A window
// without the sidebar keeps Chromium's page.
class SettingsPageThrottle : public content::NavigationThrottle {
 public:
  using content::NavigationThrottle::NavigationThrottle;

  ThrottleCheckResult WillProcessResponse() override {
    content::WebContents* contents = navigation_handle()->GetWebContents();
    tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
    BrowserWindowInterface* browser =
        tab ? tab->GetBrowserWindowInterface() : nullptr;
    BrowserView* view =
        browser ? BrowserView::GetBrowserViewForBrowser(browser) : nullptr;
    if (!view || !view->HasLoaferSidebar()) {
      return PROCEED;
    }
    // Chromium's way of naming a place: the path, a site as the query, a
    // content type as the fragment (LOAF-273).
    const GURL& url = navigation_handle()->GetURL();
    const std::string path(url.path());
    std::string sub_page = path.empty() ? std::string() : path.substr(1);
    if (url.has_query()) {
      sub_page += "?" + std::string(url.query());
    }
    if (url.has_ref()) {
      sub_page += "#" + std::string(url.ref());
    }
    // Nothing shown in it yet but a blank page, and not the empty window's
    // placeholder (which closing would only make again): it was opened for
    // this, and goes.
    const content::NavigationEntry* entry =
        contents->GetController().GetLastCommittedEntry();
    const GURL& shown = contents->GetLastCommittedURL();
    const bool fresh = !entry || entry->IsInitialEntry() || shown.is_empty() ||
                       shown.IsAboutBlank();
    base::WeakPtr<content::WebContents> gone;
    if (fresh && !loafer::shell::IsPlaceholderTab(contents)) {
      gone = contents->GetWeakPtr();
    }
    // Once the navigation is done with: opening a window or closing the tab
    // from inside its throttle isn't safe.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](base::WeakPtr<BrowserWindowInterface> window,
               const std::string& sub_page,
               base::WeakPtr<content::WebContents> gone) {
              if (!window) {
                return;
              }
              if (!LoaferSettingsWindow::ShowForChromiumSubPage(window.get(),
                                                                sub_page)) {
                LoaferSettingsWindow::Show(window.get());
              }
              TabStripModel* model = window->GetTabStripModel();
              const int index =
                  gone && model ? model->GetIndexOfWebContents(gone.get())
                                : TabStripModel::kNoTab;
              if (index != TabStripModel::kNoTab) {
                model->CloseWebContentsAt(index, TabCloseTypes::CLOSE_NONE);
              }
            },
            browser->GetWeakPtr(), sub_page, gone));
    return CANCEL_AND_IGNORE;
  }
  const char* GetNameForLogging() override {
    return "LoaferSettingsPageThrottle";
  }
};

}  // namespace

void MaybeAddThrottle(content::NavigationThrottleRegistry& registry) {
  content::NavigationHandle& handle = registry.GetNavigationHandle();
  const GURL& url = handle.GetURL();
  if (!url.SchemeIs(content::kChromeUIScheme) ||
      !handle.IsInPrimaryMainFrame()) {
    return;
  }
  if (url.host() == chrome::kChromeUISettingsHost) {
    registry.AddThrottle(std::make_unique<SettingsPageThrottle>(registry));
    return;
  }
  if (kBlockedHosts.contains(url.host())) {
    registry.AddThrottle(std::make_unique<BlockedPageThrottle>(registry));
  }
}

bool RewriteNewTab(GURL* url, content::BrowserContext* browser_context) {
  if (!url->SchemeIs(content::kChromeUIScheme) ||
      (url->host() != chrome::kChromeUINewTabHost &&
       url->host() != chrome::kChromeUINewTabPageHost &&
       url->host() != chrome::kChromeUINewTabPageThirdPartyHost)) {
    return false;
  }
  // Ungoogled's own new tab page, when one is set, wins.
  if (base::CommandLine::ForCurrentProcess()->HasSwitch("custom-ntp") ||
      !Profile::FromBrowserContext(browser_context)
           ->GetPrefs()
           ->GetString(prefs::kNewTabPageLocationOverride)
           .empty()) {
    return false;
  }
  *url = GURL(url::kAboutBlankURL);
  return false;
}

}  // namespace loafer::blocked_pages
