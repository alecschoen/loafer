#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_page_handler.h"

#include <algorithm>
#include <functional>
#include <optional>
#include <utility>
#include <variant>
#include <vector>

#include "base/barrier_closure.h"
#include "base/strings/escape.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/data/kept_sites.h"
#include "chrome/browser/ui/loafer/dns/dns_names.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "chrome/browser/ui/page_info/chrome_page_info_delegate.h"
#include "chrome/browser/ui/page_info/chrome_page_info_ui_delegate.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/browser/ui/views/frame/loafer_sitecontrols_host.h"
#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_ui.h"
#include "components/browsing_data/content/browsing_data_model.h"
#include "components/content_settings/browser/page_specific_content_settings.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_pattern.h"
#include "components/content_settings/core/common/content_settings_utils.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace {

// The line icon the panel draws for a permission.
std::string IconFor(ContentSettingsType type) {
  switch (type) {
    case ContentSettingsType::MEDIASTREAM_CAMERA:
      return "camera";
    case ContentSettingsType::MEDIASTREAM_MIC:
      return "mic";
    case ContentSettingsType::GEOLOCATION:
    case ContentSettingsType::GEOLOCATION_WITH_OPTIONS:
      return "location";
    case ContentSettingsType::NOTIFICATIONS:
      return "notifications";
    case ContentSettingsType::POPUPS:
      return "popups";
    case ContentSettingsType::SOUND:
      return "sound";
    default:
      return "other";
  }
}

std::string ValueOf(ContentSetting setting) {
  switch (setting) {
    case CONTENT_SETTING_ALLOW:
      return "allow";
    case CONTENT_SETTING_ASK:
      return "ask";
    case CONTENT_SETTING_BLOCK:
      return "block";
    default:
      return "";
  }
}

std::optional<ContentSetting> SettingOf(const std::string& value) {
  if (value == "allow") {
    return CONTENT_SETTING_ALLOW;
  }
  if (value == "ask") {
    return CONTENT_SETTING_ASK;
  }
  if (value == "block") {
    return CONTENT_SETTING_BLOCK;
  }
  return std::nullopt;
}

// The blocker's levels as the panel names them (LOAF-381).
std::string LevelName(loafer::adblock::SiteLevel level) {
  switch (level) {
    case loafer::adblock::SiteLevel::kBlockBoth:
      return "block_both";
    case loafer::adblock::SiteLevel::kAllowAds:
      return "allow_ads";
    case loafer::adblock::SiteLevel::kAllowBoth:
      return "allow_both";
  }
}

// A setting the user made themselves, which Reset would undo -- the rule of
// page info's own Reset button.
bool IsUsersOwn(const PageInfo::PermissionInfo& permission) {
  return permission.source == content_settings::SettingSource::kUser &&
         permission.setting.has_value();
}

}  // namespace

LoaferSiteControlsPageHandler::LoaferSiteControlsPageHandler(
    mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_sitecontrols::mojom::Page> page,
    BrowserWindowInterface* browser,
    LoaferSiteControlsUI* ui)
    : receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      browser_(browser),
      ui_(ui) {
  own_themes_ = loafer::shell::PushOwnThemes(base::BindRepeating(
      [](LoaferSiteControlsPageHandler* self, const std::string& themes) {
        self->page_->OnThemes(themes);
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
  base::flat_map<std::string, std::string> look;
  if (auto* host = LoaferSiteControlsHost::ForBrowser(browser_)) {
    host->SetPageHandler(this);
    look = host->look();
  }
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    extensions_changed_ = bridge->AddChangedCallback(
        base::BindRepeating(&LoaferSiteControlsPageHandler::PushExtensions,
                            base::Unretained(this)));
  }
  // The blocker's switch and the sites' choices: the original profile's,
  // which a private window follows.
  if (browser_) {
    adblock_prefs_.Init(browser_->GetProfile()->GetOriginalProfile()->GetPrefs());
    for (const char* name :
         {loafer::adblock::kEnabledPref, loafer::adblock::kSitesPref,
          loafer::adblock::kLeaveOwnBoxesPref,
          loafer::adblock::kSiteOwnBoxesPref, loafer::recognise::kEnabledPref,
          loafer::recognise::kSitesOffPref}) {
      adblock_prefs_.Add(
          name,
          base::BindRepeating(&LoaferSiteControlsPageHandler::OnAdblockChanged,
                              base::Unretained(this)));
    }
  }
  Open(look);
}

LoaferSiteControlsPageHandler::~LoaferSiteControlsPageHandler() {
  if (auto* host = LoaferSiteControlsHost::ForBrowser(browser_)) {
    host->SetPageHandler(nullptr);
  }
}

void LoaferSiteControlsPageHandler::Open(
    const base::flat_map<std::string, std::string>& look) {
  page_->OnLook(look);
  PushExtensions();
  Refresh();
}

void LoaferSiteControlsPageHandler::PushExtensions() {
  std::vector<loafer_sitecontrols::mojom::ExtensionPtr> list;
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    for (LoaferExtensionsBridge::Action& action : bridge->List()) {
      auto out = loafer_sitecontrols::mojom::Extension::New();
      out->id = std::move(action.id);
      out->name = std::move(action.name);
      out->icon = std::move(action.icon);
      out->pinned = action.pinned;
      out->enabled = action.enabled;
      out->access = std::move(action.access);
      out->access_options = std::move(action.access_options);
      out->wants_access = action.wants_access;
      out->can_dismiss = action.can_dismiss;
      list.push_back(std::move(out));
    }
  }
  page_->OnExtensions(std::move(list));
}

void LoaferSiteControlsPageHandler::RunExtension(const std::string& id) {
  // Closed first: the popup takes the focus, and the panel would close on
  // losing it anyway, after the popup had opened over it.
  Close();
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    bridge->Run(id, gfx::Rect(),
                ToolbarActionViewModel::InvocationSource::kMenuEntry);
  }
}

void LoaferSiteControlsPageHandler::SetExtensionPinned(const std::string& id,
                                                       bool pinned) {
  // The bridge reports the change back, and the list is sent again.
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    bridge->SetPinned(id, pinned);
  }
}

void LoaferSiteControlsPageHandler::ManageExtensions() {
  Close();
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    bridge->Manage(std::string());
  }
}

// Site access (LOAF-94). The bridge reports the change back and the list is
// sent again; a change the page only takes on reload shows "Reload to apply".
void LoaferSiteControlsPageHandler::SetExtensionSiteAccess(
    const std::string& id,
    const std::string& access) {
  if (!IsForTabOnScreen()) {
    return;
  }
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_);
      bridge && bridge->SetSiteAccess(id, access)) {
    needs_reload_ = true;
    Push();
  }
}

void LoaferSiteControlsPageHandler::AllowExtensionAccess(const std::string& id) {
  if (!IsForTabOnScreen()) {
    return;
  }
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_);
      bridge && bridge->AllowAccess(id)) {
    needs_reload_ = true;
    Push();
  }
}

void LoaferSiteControlsPageHandler::DismissExtensionRequest(
    const std::string& id) {
  if (!IsForTabOnScreen()) {
    return;
  }
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    bridge->DismissRequest(id);
  }
}

void LoaferSiteControlsPageHandler::ManageExtension(const std::string& id) {
  Close();
  if (auto* bridge = LoaferExtensionsBridge::ForBrowser(browser_)) {
    bridge->Manage(id);
  }
}

content::WebContents* LoaferSiteControlsPageHandler::ActiveTab() {
  TabStripModel* model = browser_->GetTabStripModel();
  content::WebContents* contents =
      model ? model->GetActiveWebContents() : nullptr;
  // A web page only: never the placeholder, and never one of Chromium's own
  // pages, which PageInfo must not be built for.
  return LoaferSiteControlsHost::CanShowFor(contents) ? contents : nullptr;
}

void LoaferSiteControlsPageHandler::Refresh() {
  content::WebContents* contents = ActiveTab();
  if (contents != contents_.get()) {
    // Another tab: a reload it needed is not this one's.
    needs_reload_ = false;
  }
  contents_ = contents ? contents->GetWeakPtr() : nullptr;
  Observe(contents);
  adblock_changed_ = {};
  if (contents) {
    loafer::adblock::TabData::CreateForWebContents(contents);
    adblock_changed_ =
        loafer::adblock::TabData::FromWebContents(contents)->AddChangedCallback(
            base::BindRepeating(&LoaferSiteControlsPageHandler::OnAdblockChanged,
                                base::Unretained(this)));
  }
  Forget();
  if (!contents) {
    Push();
    return;
  }
  const GURL url = contents->GetLastCommittedURL();
  site_ = url;
  ui_delegate_ = std::make_unique<ChromePageInfoUiDelegate>(contents, url);
  presenter_ = std::make_unique<PageInfo>(
      std::make_unique<ChromePageInfoDelegate>(contents), contents, url);
  presenter_->InitializeUiState(
      this, base::BindOnce(
                [](base::WeakPtr<LoaferSiteControlsPageHandler> self) {
                  if (self) {
                    self->ready_ = true;
                    self->Push();
                  }
                },
                weak_factory_.GetWeakPtr()));
}

void LoaferSiteControlsPageHandler::Forget() {
  presenter_.reset();
  ui_delegate_.reset();
  permissions_.clear();
  summary_.clear();
  secure_ = false;
  certificate_ = nullptr;
  cookie_sites_ = 0;
  third_party_state_ = CookieControlsState::kHidden;
  third_party_enforcement_ = CookieControlsEnforcement::kNoEnforcement;
  ready_ = false;
}

// The page went to another site under the open panel (LOAF-680): what it
// shows, and what a press would change, is the site before. It lets go of
// that at once, so a press already on its way changes nothing, and closes. A
// reload, or another page of the same site, leaves it open.
void LoaferSiteControlsPageHandler::PrimaryPageChanged(content::Page& page) {
  content::WebContents* contents = contents_.get();
  if (!contents) {
    return;
  }
  const GURL url = contents->GetLastCommittedURL();
  if (url.scheme() == site_.scheme() && url.host() == site_.host() &&
      url.EffectiveIntPort() == site_.EffectiveIntPort()) {
    return;
  }
  Forget();
  adblock_changed_ = {};
  contents_ = nullptr;
  needs_reload_ = false;
  if (auto* host = LoaferSiteControlsHost::ForBrowser(browser_);
      host && host->IsShowing()) {
    host->Close();
  }
}

bool LoaferSiteControlsPageHandler::IsForTabOnScreen() {
  return contents_ && contents_.get() == ActiveTab();
}

void LoaferSiteControlsPageHandler::WebContentsDestroyed() {
  // Nothing is sent: the panel reads the tab afresh as it next opens, and
  // the page going is mid-destruction, no time to read anything else.
  Forget();
  adblock_changed_ = {};
  contents_ = nullptr;
  needs_reload_ = false;
  Observe(nullptr);
}

void LoaferSiteControlsPageHandler::Push() {
  auto info = loafer_sitecontrols::mojom::SiteInfo::New();
  info->has_page = !!presenter_;
  info->cookie_sites = 0;
  if (presenter_) {
    info->page_url = presenter_->site_url().spec();
    info->host = base::UTF16ToUTF8(presenter_->GetSubjectNameForDisplay());
    info->security_summary = summary_;
    info->secure = secure_;
    info->has_certificate = !!certificate_;
    info->cookie_sites = cookie_sites_;
    // Third-party cookies (LOAF-199): page info's cookie controls, as the
    // location bar's eye icon shows them -- hidden where the block doesn't
    // apply.
    switch (third_party_state_) {
      case CookieControlsState::kHidden:
        break;
      case CookieControlsState::kBlocked3pc:
        info->third_party = "blocked";
        break;
      case CookieControlsState::kAllowed3pc:
        info->third_party = "allowed";
        break;
    }
    switch (third_party_enforcement_) {
      case CookieControlsEnforcement::kNoEnforcement:
        break;
      case CookieControlsEnforcement::kEnforcedByPolicy:
        info->third_party_locked_by = "policy";
        break;
      case CookieControlsEnforcement::kEnforcedByExtension:
        info->third_party_locked_by = "extension";
        break;
      case CookieControlsEnforcement::kEnforcedByCookieSetting:
        info->third_party_locked_by = "setting";
        break;
    }
    info->blocked_sites = BlockedSites();
    info->adblock = Adblock();
    info->dns_failed = loafer::dns_names::FailedNames(
        contents_.get(), g_browser_process->local_state());
    info->needs_reload = needs_reload_;
    // Clear on quit (LOAF-69): the cookies default is session-only, and a
    // site of the user's own allowed is one kept through it.
    HostContentSettingsMap* map = ContentSettingsMap();
    info->clear_on_quit =
        map && map->GetDefaultContentSetting(ContentSettingsType::COOKIES) ==
                   CONTENT_SETTING_SESSION_ONLY;
    if (map) {
      content_settings::SettingInfo setting_info;
      const GURL site = presenter_->site_url();
      info->kept = map->GetContentSetting(site, site,
                                          ContentSettingsType::COOKIES,
                                          &setting_info) ==
                       CONTENT_SETTING_ALLOW &&
                   !setting_info.primary_pattern.MatchesAllHosts();
    }
    for (const PageInfo::PermissionInfo& p : permissions_) {
      auto out = loafer_sitecontrols::mojom::Permission::New();
      out->type = static_cast<int32_t>(p.type);
      out->icon = IconFor(p.type);
      out->label = base::UTF16ToUTF8(PageInfoUI::PermissionTypeToUIString(p.type));
      std::u16string state =
          PageInfoUI::PermissionMainPageStateToUIString(ui_delegate_.get(), p);
      if (state.empty()) {
        state = PageInfoUI::PermissionStateToUIString(ui_delegate_.get(), p);
      }
      out->state = base::UTF16ToUTF8(state);
      // Allow / Ask / Block where the setting is a plain one the user may
      // change; anything else (location's own kind of setting, a policy)
      // is changed in site settings.
      const bool changeable =
          std::holds_alternative<ContentSetting>(p.default_setting) &&
          (p.source == content_settings::SettingSource::kUser ||
           p.source == content_settings::SettingSource::kNone);
      if (changeable) {
        const ContentSetting effective = std::get<ContentSetting>(
            p.setting.value_or(p.default_setting));
        out->current = ValueOf(effective);
        if (ui_delegate_->ShouldShowAllow(p.type)) {
          out->options.push_back("allow");
        }
        // Ask as well where it is the default (the maintainer's mockup has
        // Allow / Ask / Block): choosing it clears the site's own setting, as
        // Reset does for it -- page info itself only toggles Allow and Block.
        if (ui_delegate_->ShouldShowAsk(p.type) ||
            std::get<ContentSetting>(p.default_setting) ==
                CONTENT_SETTING_ASK) {
          out->options.push_back("ask");
        }
        out->options.push_back("block");
      }
      info->can_reset = info->can_reset || IsUsersOwn(p);
      info->permissions.push_back(std::move(out));
    }
  }
  page_->OnSiteInfo(std::move(info));
}

void LoaferSiteControlsPageHandler::SetCookieInfo(
    const CookiesInfo& cookie_info) {
  cookie_sites_ = std::max(0, cookie_info.allowed_sites_count);
  third_party_state_ = cookie_info.controls_state;
  third_party_enforcement_ = cookie_info.enforcement;
  if (ready_) {
    Push();
  }
}

void LoaferSiteControlsPageHandler::SetPermissionInfo(
    const PermissionInfoList& permission_info_list,
    ChosenObjectInfoList chosen_object_info_list) {
  permissions_ = permission_info_list;
  if (ready_) {
    Push();
  }
}

void LoaferSiteControlsPageHandler::SetIdentityInfo(
    const IdentityInfo& identity_info) {
  std::unique_ptr<SecurityDescription> description =
      GetSecurityDescription(identity_info);
  summary_ = description ? base::UTF16ToUTF8(description->summary) : "";
  secure_ = description &&
            description->summary_style != SecuritySummaryColor::RED;
  certificate_ = identity_info.certificate;
  if (ready_) {
    Push();
  }
}

void LoaferSiteControlsPageHandler::SetPermission(int32_t type,
                                                  const std::string& value) {
  const std::optional<ContentSetting> setting = SettingOf(value);
  if (!presenter_ || !setting) {
    return;
  }
  for (const PageInfo::PermissionInfo& p : permissions_) {
    if (static_cast<int32_t>(p.type) != type ||
        !std::holds_alternative<ContentSetting>(p.default_setting)) {
      continue;
    }
    // The default is no setting of the site's own: choosing it clears the
    // site's, as page info's reset does, rather than pinning a copy of it.
    std::optional<PermissionSetting> chosen;
    if (*setting != std::get<ContentSetting>(p.default_setting)) {
      chosen = *setting;
    }
    needs_reload_ = true;
    // The presenter reports the new state back through SetPermissionInfo.
    presenter_->OnSitePermissionChanged(p.type, chosen, p.requesting_origin,
                                        /*is_one_time=*/false);
    return;
  }
}

void LoaferSiteControlsPageHandler::ResetPermissions() {
  if (!presenter_) {
    return;
  }
  // A copy: each change reports back and replaces permissions_.
  const PermissionInfoList permissions = permissions_;
  for (const PageInfo::PermissionInfo& p : permissions) {
    if (IsUsersOwn(p)) {
      needs_reload_ = true;
      presenter_->OnSitePermissionChanged(p.type, std::nullopt,
                                          p.requesting_origin,
                                          /*is_one_time=*/false);
    }
  }
}

void LoaferSiteControlsPageHandler::ClearSiteData() {
  content::WebContents* contents = contents_.get();
  auto* settings =
      contents ? content_settings::PageSpecificContentSettings::GetForFrame(
                     contents->GetPrimaryMainFrame())
               : nullptr;
  BrowsingDataModel* model =
      settings ? settings->allowed_browsing_data_model() : nullptr;
  if (!model) {
    return;
  }
  // What the count counts: every site that stored something while on this
  // page. Listed first -- removing invalidates the model's iterators.
  std::vector<BrowsingDataModel::DataOwner> owners;
  for (const auto& entry : *model) {
    if (!std::ranges::contains(owners, *entry.data_owner)) {
      owners.push_back(*entry.data_owner);
    }
  }
  if (owners.empty()) {
    return;
  }
  base::RepeatingClosure done = base::BarrierClosure(
      owners.size(),
      base::BindOnce(&LoaferSiteControlsPageHandler::Refresh,
                     weak_factory_.GetWeakPtr()));
  for (const BrowsingDataModel::DataOwner& owner : owners) {
    model->RemoveBrowsingData(owner, done);
  }
}

HostContentSettingsMap* LoaferSiteControlsPageHandler::ContentSettingsMap() {
  return browser_ ? HostContentSettingsMapFactory::GetForProfile(
                        browser_->GetProfile())
                  : nullptr;
}

void LoaferSiteControlsPageHandler::SetKept(bool kept) {
  HostContentSettingsMap* map = ContentSettingsMap();
  if (!map || !presenter_) {
    return;
  }
  const GURL site = presenter_->site_url();
  if (kept) {
    // The whole site, its subdomains too -- a login often lives on one
    // (accounts.example.com) -- on any scheme and port: [*.]example.com,
    // or the address itself for an IP, or for an ending with a page of its
    // own (LOAF-699).
    std::string domain = net::registry_controlled_domains::GetDomainAndRegistry(
        site, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
    if (domain.empty()) {
      domain = site.GetHost();
    }
    const ContentSettingsPattern pattern =
        loafer::KeptSitePattern(domain).value_or(
            ContentSettingsPattern::FromString(domain));
    map->SetContentSettingCustomScope(pattern, ContentSettingsPattern::Wildcard(),
                                      ContentSettingsType::COOKIES,
                                      CONTENT_SETTING_ALLOW);
  } else {
    // Every one of the user's own that keeps this site, whoever added it:
    // the panel's, or one typed in Settings.
    for (const ContentSettingPatternSource& s :
         map->GetSettingsForOneType(ContentSettingsType::COOKIES)) {
      if (s.source == content_settings::ProviderType::kPrefProvider &&
          !s.incognito && !s.primary_pattern.MatchesAllHosts() &&
          s.primary_pattern.Matches(site) &&
          content_settings::ValueToContentSetting(s.setting_value) ==
              CONTENT_SETTING_ALLOW) {
        map->SetContentSettingCustomScope(s.primary_pattern,
                                          s.secondary_pattern,
                                          ContentSettingsType::COOKIES,
                                          CONTENT_SETTING_DEFAULT);
      }
    }
  }
  Push();
}

int LoaferSiteControlsPageHandler::BlockedSites() {
  content::WebContents* contents = contents_.get();
  auto* settings =
      contents ? content_settings::PageSpecificContentSettings::GetForFrame(
                     contents->GetPrimaryMainFrame())
               : nullptr;
  BrowsingDataModel* model =
      settings ? settings->blocked_browsing_data_model() : nullptr;
  if (!model) {
    return 0;
  }
  std::vector<BrowsingDataModel::DataOwner> owners;
  for (const auto& entry : *model) {
    if (!std::ranges::contains(owners, *entry.data_owner)) {
      owners.push_back(*entry.data_owner);
    }
  }
  return static_cast<int>(owners.size());
}

void LoaferSiteControlsPageHandler::SetThirdPartyCookiesAllowed(bool allowed) {
  if (!presenter_ ||
      third_party_state_ == CookieControlsState::kHidden ||
      third_party_enforcement_ != CookieControlsEnforcement::kNoEnforcement) {
    return;
  }
  // The eye icon's toggle: a per-site exception, or none again. Page info
  // reports the new state back through SetCookieInfo().
  presenter_->OnThirdPartyToggleClicked(/*block_third_party_cookies=*/!allowed);
  needs_reload_ = true;
  Push();
}

loafer_sitecontrols::mojom::AdblockPtr LoaferSiteControlsPageHandler::Adblock() {
  content::WebContents* contents = contents_.get();
  if (!presenter_ || !contents || !browser_ ||
      !presenter_->site_url().SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  PrefService* prefs = browser_->GetProfile()->GetOriginalProfile()->GetPrefs();
  auto out = loafer_sitecontrols::mojom::Adblock::New();
  out->enabled = prefs->GetBoolean(loafer::adblock::kEnabledPref);
  // The host the blocker keys a site by: the page's own, as its requests'
  // top frame has it.
  out->level = LevelName(loafer::adblock::SiteChoice(
      prefs, contents->GetLastCommittedURL().host()));
  out->leave_own_boxes = loafer::adblock::LeavesOwnBoxes(
      prefs, contents->GetLastCommittedURL().host());
  out->recognise_enabled = prefs->GetBoolean(loafer::recognise::kEnabledPref);
  out->recognise_here = loafer::recognise::OnFor(
      prefs, loafer::recognise::SiteOf(contents->GetLastCommittedURL()));
  if (auto* data = loafer::adblock::TabData::FromWebContents(contents)) {
    out->ads = data->ads();
    out->trackers = data->trackers();
    for (const auto& [host, entry] : data->hosts()) {
      auto blocked = loafer_sitecontrols::mojom::BlockedHost::New();
      blocked->host = host;
      blocked->kind =
          entry.kind == loafer::adblock::Kind::kAd ? "ad" : "tracker";
      blocked->count = entry.count;
      out->hosts.push_back(std::move(blocked));
    }
    std::ranges::stable_sort(out->hosts, std::ranges::greater(),
                             [](const auto& h) { return h->count; });
  }
  return out;
}

void LoaferSiteControlsPageHandler::OnAdblockChanged() {
  if (adblock_push_pending_) {
    return;
  }
  adblock_push_pending_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(
          [](base::WeakPtr<LoaferSiteControlsPageHandler> self) {
            if (self) {
              self->adblock_push_pending_ = false;
              if (self->ready_) {
                self->Push();
              }
            }
          },
          weak_factory_.GetWeakPtr()),
      base::Milliseconds(150));
}

void LoaferSiteControlsPageHandler::SetAdblockLevel(const std::string& level) {
  content::WebContents* contents = contents_.get();
  if (!presenter_ || !contents || !browser_) {
    return;
  }
  loafer::adblock::SiteLevel chosen;
  if (level == "block_both") {
    chosen = loafer::adblock::SiteLevel::kBlockBoth;
  } else if (level == "allow_ads") {
    chosen = loafer::adblock::SiteLevel::kAllowAds;
  } else if (level == "allow_both") {
    chosen = loafer::adblock::SiteLevel::kAllowBoth;
  } else {
    return;
  }
  // What's on the page was loaded under the old choice: a reload applies
  // the new one to it.
  needs_reload_ = true;
  loafer::adblock::SetLevel(
      browser_->GetProfile()->GetOriginalProfile()->GetPrefs(),
      contents->GetLastCommittedURL().host(), chosen);
  Push();
}

void LoaferSiteControlsPageHandler::SetLeaveOwnBoxes(bool leave) {
  content::WebContents* contents = contents_.get();
  if (!presenter_ || !contents || !browser_) {
    return;
  }
  needs_reload_ = true;
  loafer::adblock::SetSiteLeavesOwnBoxes(
      browser_->GetProfile()->GetOriginalProfile()->GetPrefs(),
      contents->GetLastCommittedURL().host(), leave);
  Push();
}

void LoaferSiteControlsPageHandler::SetRecogniseHere(bool on) {
  content::WebContents* contents = contents_.get();
  if (!presenter_ || !contents || !browser_) {
    return;
  }
  // A page keeps the number it started with.
  needs_reload_ = true;
  loafer::recognise::SetSiteOff(
      browser_->GetProfile()->GetOriginalProfile()->GetPrefs(),
      loafer::recognise::SiteOf(contents->GetLastCommittedURL()), !on);
  Push();
}

void LoaferSiteControlsPageHandler::OpenAdblockSettings() {
  if (!browser_) {
    return;
  }
  LoaferSettingsWindow::Show(browser_, "row/adblock-row");
  Close();
}

void LoaferSiteControlsPageHandler::OpenCertificate() {
  if (presenter_ && certificate_) {
    presenter_->OpenCertificateDialog(certificate_.get());
    Close();
  }
}

// The site's own page in Loafer's Settings window (LOAF-271), where
// Chromium's page info opened chrome://settings/content/siteDetails; a page
// that isn't a web site gets Site settings' index.
void LoaferSiteControlsPageHandler::OpenSiteSettings() {
  content::WebContents* contents = contents_.get();
  if (!browser_ || !contents) {
    return;
  }
  const GURL url = contents->GetLastCommittedURL();
  std::string route = "site-settings";
  if (url.SchemeIsHTTPOrHTTPS()) {
    route += "/site/" + base::EscapeAllExceptUnreserved(
                            url::Origin::Create(url).GetURL().spec());
  }
  LoaferSettingsWindow::Show(browser_, route);
  Close();
}

void LoaferSiteControlsPageHandler::Reload() {
  if (content::WebContents* contents = contents_.get()) {
    contents->GetController().Reload(content::ReloadType::NORMAL,
                                     /*check_for_repost=*/true);
    needs_reload_ = false;
  }
  Close();
}

void LoaferSiteControlsPageHandler::UseNormalDns(const std::string& name) {
  if (loafer::dns_names::Add(g_browser_process->local_state(), name)) {
    Reload();
  }
}

void LoaferSiteControlsPageHandler::Show() {
  if (auto embedder = ui_->embedder()) {
    embedder->ShowUI();
  }
}

void LoaferSiteControlsPageHandler::Close() {
  if (auto embedder = ui_->embedder()) {
    embedder->CloseUI();
  }
}
