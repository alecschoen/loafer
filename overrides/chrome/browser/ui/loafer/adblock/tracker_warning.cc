#include "chrome/browser/ui/loafer/adblock/tracker_warning.h"

#include <algorithm>
#include <memory>
#include <set>

#include "base/callback_list.h"
#include "base/functional/bind.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/adblock/adblock_factory.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/shell/lucide_icons.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/security_interstitials/content/security_interstitial_controller_client.h"
#include "components/security_interstitials/content/security_interstitial_page.h"
#include "components/security_interstitials/content/security_interstitial_tab_helper.h"
#include "components/security_interstitials/content/settings_page_helper.h"
#include "components/security_interstitials/core/controller_client.h"
#include "components/security_interstitials/core/metrics_helper.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/loafer_connect_ahead.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_user_data.h"
#include "net/base/net_errors.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace loafer::adblock {

namespace {

// The source a site's root is checked from: no site's, so a rule for third
// parties applies.
constexpr char kElsewhere[] = "https://loafer.invalid/";

// The sites a tab was let through to, once ("Open it anyway"): for the tab's
// life, so its back and forward don't ask again.
class Passed : public content::WebContentsUserData<Passed> {
 public:
  ~Passed() override = default;
  std::set<std::string> hosts;

 private:
  friend class content::WebContentsUserData<Passed>;
  explicit Passed(content::WebContents* contents)
      : content::WebContentsUserData<Passed>(*contents) {}
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(Passed);

PrefService* PrefsFor(content::BrowserContext* context) {
  // The original profile's, so a private window follows the normal one.
  return Profile::FromBrowserContext(context)->GetOriginalProfile()->GetPrefs();
}

PrefService* PrefsFor(content::WebContents* contents) {
  return PrefsFor(contents->GetBrowserContext());
}

// Whether the settings leave |url|'s site to the lists: the warning on, and
// the site neither opened without one since nor allowed in its site controls.
bool MayWarn(PrefService* prefs, const GURL& url) {
  if (!url.SchemeIsHTTPOrHTTPS() || url.host().empty() ||
      url.HostIsIPAddress()) {
    return false;
  }
  return prefs->GetBoolean(kWarnTrackersPref) &&
         !prefs->GetDict(kWarnSkipPref).contains(url.host()) &&
         LevelFor(prefs, url.host()) != SiteLevel::kAllowBoth;
}

// What the lists have |url|'s site as.
Kind SiteKind(PrefService* prefs, const GURL& url) {
  const std::string host(url.host());
  return Service::Get().Check(
      GURL(std::string(url.scheme()) + "://" + host + "/"), GURL(kElsewhere),
      "other", LevelFor(prefs, host));
}

std::string Icon() {
  std::string out;
  for (const char* d : loafer::lucide::kShieldAlert) {
    out += "<path d=\"";
    out += d;
    out += "\"/>";
  }
  return out;
}

// What Go back, Open it anyway and the box do.
class Client : public security_interstitials::SecurityInterstitialControllerClient {
 public:
  Client(content::WebContents* contents, const GURL& url)
      : SecurityInterstitialControllerClient(
            contents,
            std::make_unique<security_interstitials::MetricsHelper>(
                url,
                [] {
                  security_interstitials::MetricsHelper::ReportDetails d;
                  d.metric_prefix = "loafer_tracker";
                  return d;
                }(),
                nullptr),
            PrefsFor(contents),
            g_browser_process->GetApplicationLocale(),
            GURL(url::kAboutBlankURL),
            /*settings_page_helper=*/nullptr),
        host_(url.host()) {}

  void set_remember(bool remember) { remember_ = remember; }

  // Back where the link was; with nowhere to go back to (a new tab), an
  // empty one, which is Loafer's.
  void GoBack() override {
    if (CanGoBack()) {
      web_contents()->GetController().GoBack();
    } else {
#if BUILDFLAG(IS_ANDROID)
      // Loafer Mobile (LOAF-440, LMOB-53): the phone's new tab page, as
      // Chromium's own Android warnings go to (chrome::kChromeUINewTabURL);
      // about:blank is a white page there.
      OpenUrlInCurrentTab(GURL("chrome://newtab/"));
#else
      OpenUrlInCurrentTab(GURL(url::kAboutBlankURL));
#endif
    }
  }

  void Proceed() override {
    if (remember_) {
      ScopedDictPrefUpdate(PrefsFor(web_contents()), kWarnSkipPref)
          ->Set(host_, base::Time::Now().InMillisecondsFSinceUnixEpoch());
    }
    Passed::CreateForWebContents(web_contents());
    Passed::FromWebContents(web_contents())->hosts.insert(host_);
    // The page shown is the error page at the site's address: loading it
    // again goes there, let through now.
    Reload();
  }

 private:
  const std::string host_;
  bool remember_ = false;
};

class Page : public security_interstitials::SecurityInterstitialPage {
 public:
  static const TypeID kTypeForTesting;

  Page(content::WebContents* contents, const GURL& url, Kind kind)
      : SecurityInterstitialPage(contents,
                                 url,
                                 std::make_unique<Client>(contents, url)),
        kind_(kind) {}

  // In the space's colours, as Loafer's error and warning pages are: the
  // browser puts them on a committed error page as --loafer-* properties
  // with the class loafer-space (shell::TintErrorPage, gen-error-page.py).
  // Without them, Chromium's light page.
  std::string GetHTMLContents() override {
    const std::string host = base::EscapeForHTML(request_url().host());
    const bool tracker = kind_ == Kind::kTracker;
    const std::string heading =
        tracker ? host + " follows people across the web"
                : host + " is an ad server";
    const std::string why =
        tracker ? "It's on EasyPrivacy, the tracker list Loafer's blocker "
                  "uses. Sites like this one aren't usually meant to be "
                  "opened: you may have followed a tracking link in an email "
                  "or an ad. Opening it lets it set cookies that recognise "
                  "you on other sites."
                : "It's on the ad lists Loafer's blocker uses. Sites like "
                  "this one aren't usually meant to be opened: you may have "
                  "followed a link in an ad. Opening it lets it set cookies "
                  "that recognise you on other sites.";
    return std::string("<!doctype html><html lang=\"en\"><head>"
                       "<meta charset=\"utf-8\">"
                       "<meta name=\"viewport\" content=\"width=device-width\">"
                       "<title>Warning: ") +
           host +
           "</title><style>"
           ":root{--page:#fff;--text:#1f1f1f;--dim:#474747;--button-text:#fff;"
           "--field:#f0f4f9;--pill:#dde3ea;--warn:#b3261e}"
           "html.loafer-space{--page:var(--loafer-page);--text:var(--loafer-text);"
           "--dim:var(--loafer-dim-text);--button-text:var(--loafer-button-text);"
           "--field:var(--loafer-field);--pill:var(--loafer-pill);"
           "--warn:var(--loafer-warn-text);"
           "background:var(--loafer-page-gradient,var(--loafer-page))}"
           "html{min-height:100%;background:var(--page)}"
           "body{margin:0;min-height:100vh;display:flex;align-items:center;"
           "justify-content:center;background:none;color:var(--dim);"
           "font-family:var(--loafer-ui-font,system-ui,sans-serif)}"
           "main{width:min(560px,calc(100vw - 48px));display:flex;"
           "flex-direction:column;gap:18px;padding:24px 0}"
           ".icon{width:48px;height:48px;fill:none;stroke:var(--warn);"
           "stroke-width:2;stroke-linecap:round;stroke-linejoin:round}"
           "h1{margin:0;font-size:28px;font-weight:700;line-height:1.25;"
           "color:var(--text);overflow-wrap:anywhere}"
           "p{margin:0;font-size:15px;line-height:1.6}"
           "label{display:flex;align-items:center;gap:10px;font-size:14px}"
           "input{width:18px;height:18px;margin:0;accent-color:var(--text)}"
           ".buttons{display:flex;gap:10px;padding-top:4px;flex-wrap:wrap}"
           "button{font:inherit;font-size:14px;border:0;border-radius:999px;"
           "padding:10px 20px;cursor:pointer}"
           "#back{font-weight:600;color:var(--button-text);background:var(--text)}"
           "#open{color:var(--text);background:var(--field)}"
           "#open:hover{background:var(--pill)}"
           "button:focus-visible{outline:2px solid var(--text);outline-offset:2px}"
           ".why{font-size:12.5px}"
#if BUILDFLAG(IS_ANDROID)
           // Loafer Mobile (LOAF-440, LMOB-53; Round 13 of its mockups):
           // the page fills the tab, the text from the top, Go back then
           // Open it anyway full width at the bottom, near the thumb, and
           // the footnote under them.
           "body{display:block}"
           "main{width:auto;min-height:100vh;box-sizing:border-box;gap:0;"
           "padding:70px 24px 22px}"
           ".icon{width:64px;height:64px;stroke-width:1.5}"
           "h1{margin:34px 0 14px;font-size:22px;line-height:1.3}"
           "p{font-size:14px}"
           "label{margin-top:18px;min-height:44px;gap:12px;color:var(--text)}"
           "input{width:20px;height:20px}"
           ".buttons{margin-top:auto;padding-top:24px;flex-direction:column;"
           "flex-wrap:nowrap;gap:10px}"
           "button{height:48px;padding:0 20px;border-radius:24px;font-size:15px;"
           "font-weight:600}"
           "#open:hover{background:var(--field)}"
           ".why{padding-top:12px;font-size:12px;line-height:1.45;"
           "text-align:center}"
#endif
           "</style></head><body><main aria-label=\"This site tracks people\">"
           "<svg class=\"icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">" +
           Icon() + "</svg><h1>" + heading + "</h1><p>" + why +
           "</p><label><input type=\"checkbox\" id=\"remember\">"
           "Don't warn me about this site again</label>"
           "<div class=\"buttons\"><button type=\"button\" id=\"back\">Go "
           "back</button><button type=\"button\" id=\"open\">Open it "
           "anyway</button></div><div class=\"why\">Warned because Settings "
           "&rsaquo; Privacy &rsaquo; Ads and trackers &rsaquo; &ldquo;Warn "
           "before a tracker's site&rdquo; is on.</div></main><script>"
           // The controller is the interstitial's, there once the page has
           // loaded: read it at the click.
           "const c = () => window.certificateErrorPageController;"
           "document.getElementById('back').onclick = () => c()?.dontProceed();"
           "document.getElementById('open').onclick = () => {"
           "  if (!c()) return;"
           "  if (document.getElementById('remember').checked) c().doReport();"
           "  c().proceed();"
           "};"
           "document.getElementById('back').focus();"
           "</script></body></html>";
  }

  void OnInterstitialClosing() override {}

  void CommandReceived(const std::string& command) override {
    if (command == "\"pageLoadComplete\"") {
      return;
    }
    int cmd = 0;
    if (!base::StringToInt(command, &cmd)) {
      return;
    }
    switch (cmd) {
      case security_interstitials::CMD_DONT_PROCEED:
        controller()->GoBack();
        break;
      // The box ticked: the page sends this just before proceeding.
      case security_interstitials::CMD_DO_REPORT:
        static_cast<Client*>(controller())->set_remember(true);
        break;
      case security_interstitials::CMD_PROCEED:
        controller()->Proceed();
        break;
      default:
        break;
    }
  }

  TypeID GetTypeForTesting() override { return kTypeForTesting; }

 protected:
  void PopulateInterstitialStrings(base::DictValue&) override {}

 private:
  const Kind kind_;
};

const security_interstitials::SecurityInterstitialPage::TypeID
    Page::kTypeForTesting = &Page::kTypeForTesting;

class Throttle : public content::NavigationThrottle {
 public:
  explicit Throttle(content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override { return Check(); }
  // A hop through an ad server or a tracking link's redirect.
  ThrottleCheckResult WillRedirectRequest() override { return Check(); }

  const char* GetNameForLogging() override {
    return "LoaferTrackerWarningThrottle";
  }

 private:
  // How long a page waits for the lists, right after launch (as a frame does,
  // adblock_frames.cc).
  static constexpr base::TimeDelta kHoldLimit = base::Seconds(5);

  ThrottleCheckResult Check() {
    content::NavigationHandle* handle = navigation_handle();
    content::WebContents* contents = handle->GetWebContents();
    const GURL& url = handle->GetURL();
    PrefService* prefs = PrefsFor(contents);
    if (!MayWarn(prefs, url)) {
      return PROCEED;
    }
    if (const Passed* passed = Passed::FromWebContents(contents);
        passed && passed->hosts.contains(std::string(url.host()))) {
      return PROCEED;
    }
    // The first page after launch can come before the lists do; it waits for
    // them, or a tracker's page would open without the warning (LOAF-686).
    Service& service = Service::Get();
    if (!service.ready() && !hold_expired_) {
      service.Prewarm();
      lists_loaded_ = service.AddListsChangedCallback(
          base::BindRepeating(&Throttle::Release, base::Unretained(this)));
      hold_limit_.Start(
          FROM_HERE, kHoldLimit,
          base::BindOnce(&Throttle::OnHoldLimit, base::Unretained(this)));
      return DEFER;
    }
    const Kind kind = SiteKind(prefs, url);
    if (kind == Kind::kNone) {
      return PROCEED;
    }
    auto page = std::make_unique<Page>(contents, url, kind);
    std::string html = page->GetHTMLContents();
    security_interstitials::SecurityInterstitialTabHelper::
        AssociateBlockingPage(handle, std::move(page));
    return ThrottleCheckResult(CANCEL, net::ERR_BLOCKED_BY_CLIENT,
                               std::move(html));
  }

  void OnHoldLimit() {
    hold_expired_ = true;  // the lists didn't come: the page goes on
    Release();
  }

  // The held page, checked now (or let through, past kHoldLimit).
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

// A page loaded ahead, whole, before anyone opens it.
class PrerenderThrottle : public content::NavigationThrottle {
 public:
  explicit PrerenderThrottle(content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override { return Check(); }
  ThrottleCheckResult WillRedirectRequest() override { return Check(); }

  const char* GetNameForLogging() override {
    return "LoaferTrackerPrerenderThrottle";
  }

 private:
  ThrottleCheckResult Check() {
    content::NavigationHandle* handle = navigation_handle();
    return MayReachAhead(handle->GetWebContents()->GetBrowserContext(),
                           handle->GetURL())
               ? PROCEED
               : CANCEL;
  }
};

}  // namespace

bool MayReachAhead(content::BrowserContext* context, const GURL& url) {
  PrefService* prefs = PrefsFor(context);
  if (!MayWarn(prefs, url)) {
    return true;
  }
  Service& service = Service::Get();
  if (!service.ready()) {
    service.Prewarm();
    return false;
  }
  return SiteKind(prefs, url) == Kind::kNone;
}

void WatchConnectionsAhead() {
  content::SetConnectAheadCheck(&MayReachAhead);
  content::SetHintedFileCheck(&MayFetchHintedFile);
}

void MaybeAddTrackerWarning(content::NavigationThrottleRegistry& registry) {
  content::NavigationHandle& handle = registry.GetNavigationHandle();
  if (handle.IsInPrerenderedMainFrame()) {
    registry.AddThrottle(std::make_unique<PrerenderThrottle>(registry));
    return;
  }
  // The interstitial's tab helper is made as the first one shows
  // (AssociateBlockingPage), not with the tab.
  if (!handle.IsInPrimaryMainFrame()) {
    return;
  }
  registry.AddThrottle(std::make_unique<Throttle>(registry));
}

std::vector<std::pair<std::string, double>> TrackerSkips(PrefService* prefs) {
  std::vector<std::pair<std::string, double>> out;
  for (const auto [host, when] : prefs->GetDict(kWarnSkipPref)) {
    out.emplace_back(host, when.GetIfDouble().value_or(0));
  }
  std::sort(out.begin(), out.end(),
            [](const auto& a, const auto& b) { return a.second > b.second; });
  return out;
}

void RemoveTrackerSkip(PrefService* prefs, const std::string& host) {
  ScopedDictPrefUpdate(prefs, kWarnSkipPref)->Remove(host);
}

}  // namespace loafer::adblock
