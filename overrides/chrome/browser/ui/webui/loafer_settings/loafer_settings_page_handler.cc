// The browser's side of Loafer's own part of Settings: the window's buttons
// and colours, Loafer's switches, themes, profiles, export and import, the ad
// blocker's lists, Loafer's updates, and sync between devices.
//
// Chromium's own settings don't come through here: the page's groups reach
// them as Chromium's settings page does, through settingsPrivate and
// Chromium's handlers, which loafer_settings_ui.cc adds.

#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_page_handler.h"

#include "base/json/json_writer.h"
#include "base/functional/callback_helpers.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"

#include <algorithm>
#include <set>
#include <utility>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/version_info/version_info.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/extensions/extension_tab_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/singleton_tabs.h"
#include "chrome/common/webui_url_constants.h"
#include "url/gurl.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/path_service.h"
#include "base/strings/stringprintf.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/adblock/adblock_lists.h"
#include "chrome/browser/ui/loafer/certs/cancelled_certs.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/update/update_service.h"
#include "chrome/browser/ui/loafer/adblock/adblock_updater.h"
#include "chrome/browser/ui/loafer/adblock/tracker_warning.h"
#include "chrome/browser/ui/loafer/dns/dns_names.h"
#include "chrome/browser/ui/loafer/data/import_privacy.h"
#include "chrome/browser/ui/loafer/data/kept_sites.h"
#include "chrome/browser/ui/loafer/data/loafer_profile_transfer.h"
#include "chrome/browser/ui/select_file_policy/chrome_select_file_policy.h"
#include "chrome/common/chrome_paths.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "ui/shell_dialogs/selected_file_info.h"
#include "chrome/browser/ui/loafer/extensions/extension_access_prompt.h"
#include "chrome/browser/ui/loafer/report/report_problem.h"
#include "chrome/browser/ui/loafer/shell/copy_link.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/gpu/gpu_mode_manager.h"
#include "chrome/browser/themes/theme_service.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profile_resetter/brandcoded_default_settings.h"
#include "chrome/browser/profile_resetter/profile_resetter.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "chrome/common/pref_names.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_index.h"
#include "components/prefs/pref_service.h"
#include "base/strings/string_util.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/url_matcher/url_util.h"
#include "content/public/browser/web_contents.h"
#include "chrome/browser/ui/loafer/sync/sync_parts.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "ui/base/base_window.h"

namespace {

LoaferSettingsWindow* WindowOf(content::WebContents* contents) {
  return LoaferSettingsWindow::ForContents(contents);
}

// Test-only (verify-profile-transfer.mjs): the file an export writes and an
// import reads, with no dialog -- headless has none to answer.
constexpr char kTransferFileSwitch[] = "loafer-transfer-file";

// The largest file an import reads: history of years is a few tens of MB.
constexpr int64_t kMaxImportBytes = int64_t{256} << 20;

struct Decoded {
  loafer::DecodeResult result = loafer::DecodeResult::kNotAnExport;
  base::DictValue data;
};

std::string StatusOf(loafer::DecodeResult result) {
  switch (result) {
    case loafer::DecodeResult::kOk:
      return "ok";
    case loafer::DecodeResult::kNeedsPassword:
      return "needs_password";
    case loafer::DecodeResult::kWrongPassword:
      return "wrong_password";
    case loafer::DecodeResult::kTooNew:
      return "too_new";
    case loafer::DecodeResult::kNotAnExport:
      return "not_an_export";
  }
  return "not_an_export";
}

// SpacesService's own (spaces_service.cc): auto-archive, and a breakout
// window's look (LOAF-127).
constexpr char kArchiveHoursPref[] = "loafer.spaces_archive_hours";
constexpr char kWindowLookPref[] = "loafer.window_space_look";

constexpr const char* kLocalBools[] = {
    loafer::shell::kSidebarHiddenPref,
    loafer::shell::kNewTabOpensCommandBarPref,
    loafer::shell::kKeepWindowOnLastTabClosePref,
    loafer::shell::kLinkWindowPref,
    loafer::shell::kTopOneLinePref,
    loafer::certs::kBlockCancelledPref,
};

}  // namespace

LoaferSettingsPageHandler::LoaferSettingsPageHandler(
    mojo::PendingReceiver<loafer_settings::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_settings::mojom::Page> page,
    content::WebContents* contents)
    : receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      theme_files_(contents),
      contents_(contents) {
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  if (loafer::SpacesService* spaces =
          loafer::SpacesServiceFactory::GetForProfile(profile)) {
    spaces_observation_.Observe(spaces);
  }
  registry_observation_.Observe(extensions::ExtensionRegistry::Get(profile));
  if (loafer::sync::SyncService* sync = loafer::sync::SyncService::Get(profile)) {
    sync_observation_.Observe(sync);
  }
  // Installed while Settings was shut: off the list before the page asks.
  PrunePendingExtensions();
  // Loafer's settings change from elsewhere too -- Ctrl+S, the space sheet,
  // a breakout window's editor -- and the page follows.
  auto push = base::BindRepeating(&LoaferSettingsPageHandler::PushPrefs,
                                  base::Unretained(this));
  local_prefs_.Init(g_browser_process->local_state());
  for (const char* name : kLocalBools) {
    local_prefs_.Add(name, push);
  }
  local_prefs_.Add(loafer::shell::kContentMarginPref, push);
  local_prefs_.Add(loafer::shell::kUiFontPref, push);
  local_prefs_.Add(loafer::shell::kThemePref, push);
  local_prefs_.Add(loafer::dns_names::kInsecureNamesPref, push);
  // The sidebar shown or hidden is each window's own (LOAF-378): any
  // window's change, and the page shows its window's again.
  sidebar_hidden_subscription_ = LoaferSidebarPeek::AddHiddenChangedCallback(
      base::IgnoreArgs<BrowserWindowInterface*>(push));
  // The blocker's lists: a check starting or ending, a mode, a reload.
  const auto push_lists = base::BindRepeating(
      [](LoaferSettingsPageHandler* self) {
        self->page_->OnAdblockListsChanged(self->ReadAdblockLists());
      },
      base::Unretained(this));
  adblock_lists_subscription_ =
      loafer::adblock::Service::Get().AddListsChangedCallback(push_lists);
  adblock_updater_subscription_ =
      loafer::adblock::Updater::Get().AddChangedCallback(push_lists);
  // The list of cancelled certificates (LOAF-614).
  cancelled_certs_subscription_ =
      loafer::certs::CancelledCerts::Get().AddChangedCallback(
          base::BindRepeating(
              [](LoaferSettingsPageHandler* self) {
                self->page_->OnCancelledCertsChanged(
                    self->ReadCancelledCerts());
              },
              base::Unretained(this)));
  // Loafer's own updates (LOAF-498): a check, a download's progress, ready.
  update_subscription_ =
      loafer::update::UpdateService::Get().AddChangedCallback(
          base::BindRepeating(
              [](LoaferSettingsPageHandler* self) {
                self->page_->OnUpdateStatusChanged(self->ReadUpdateStatus());
              },
              base::Unretained(this)));
  profile_prefs_.Init(profile->GetPrefs());
  for (const char* name :
       {loafer::shell::kMiddleClickAutoscrollPref,
        loafer::shell::kPipOnTabSwitchPref, loafer::shell::kPipWhenCoveredPref,
        loafer::shell::kCopyCleanLinksPref,
        kArchiveHoursPref, kWindowLookPref,
        loafer::SpacesService::kSpaceUnloadMinutesPref,
        loafer::SpacesService::kLoadTabsWhenOpenedPref,
        loafer::SpacesService::kAskBeforeMovingLivePref,
        loafer::SpacesService::kShowProfilePref,
        prefs::kBrowserColorScheme, loafer::adblock::kEnabledPref,
        loafer::adblock::kLeaveOwnBoxesPref, loafer::recognise::kEnabledPref,
        loafer::adblock::kWarnTrackersPref, loafer::adblock::kWarnSkipPref}) {
    profile_prefs_.Add(name, push);
  }
  profile_prefs_.Add(
      loafer::kPendingExtensionsPref,
      base::BindRepeating(
          [](LoaferSettingsPageHandler* self) {
            self->page_->OnPendingExtensionsChanged();
          },
          base::Unretained(this)));
  profile_prefs_.Add(
      loafer::kExtensionNeverAskPref,
      base::BindRepeating(
          [](LoaferSettingsPageHandler* self) {
            self->page_->OnExtensionNeverSitesChanged();
          },
          // The registrar is ours and goes with us.
          base::Unretained(this)));
  own_themes_ = loafer::shell::PushOwnThemes(base::BindRepeating(
      [](LoaferSettingsPageHandler* self, const std::string& themes) {
        self->page_->OnThemes(themes);
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->SetOpenerChangedCallback(base::BindRepeating(
        &LoaferSettingsPageHandler::PushLook, weak_factory_.GetWeakPtr()));
    window->SetRouteCallback(base::BindRepeating(
        [](base::WeakPtr<LoaferSettingsPageHandler> self,
           const std::string& route) {
          if (self) {
            self->page_->OnRoute(route);
          }
        },
        weak_factory_.GetWeakPtr()));
    window->SetMaximizedCallback(base::BindRepeating(
        [](base::WeakPtr<LoaferSettingsPageHandler> self, bool maximized) {
          LoaferSettingsWindow* window =
              self ? WindowOf(self->contents_) : nullptr;
          if (window) {
            self->page_->OnFrame(maximized, window->ShadowMargin());
          }
        },
        weak_factory_.GetWeakPtr()));
    page_->OnFrame(window->IsMaximized(), window->ShadowMargin());
  }
  PushLook();
}

LoaferSettingsPageHandler::~LoaferSettingsPageHandler() {
  // The command bar's hidden page asks this one no more (LOAF-315).
  LoaferSettingsIndex::OnPageGone(contents_);
  if (file_dialog_) {
    file_dialog_->ListenerDestroyed();
  }
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->SetOpenerChangedCallback({});
    window->SetRouteCallback({});
    window->SetMaximizedCallback({});
  }
}

void LoaferSettingsPageHandler::Close() {
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->Close();
  }
}

void LoaferSettingsPageHandler::Minimize() {
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->Minimize();
  }
}

void LoaferSettingsPageHandler::ToggleMaximize() {
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->ToggleMaximize();
  }
}

void LoaferSettingsPageHandler::SetButtonsColor(const std::string& color) {
  uint32_t rgb = 0;
  if (color.size() != 7 || color[0] != '#' ||
      !base::HexStringToUInt(std::string_view(color).substr(1), &rgb)) {
    return;
  }
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->SetButtonsColor(SkColorSetA(rgb, SK_AlphaOPAQUE));
  }
}

void LoaferSettingsPageHandler::ShowUI() {
  if (LoaferSettingsWindow* window = WindowOf(contents_)) {
    window->PageReady();
  }
}

void LoaferSettingsPageHandler::OpenCredits() {
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* browser = window ? window->Opener() : nullptr;
  if (!browser) {
    return;
  }
  ShowSingletonTab(browser, GURL(chrome::kChromeUICreditsURL));
  if (ui::BaseWindow* base = browser->GetWindow()) {
    base->Activate();
  }
}

void LoaferSettingsPageHandler::OpenWhatsNew() {
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* browser = window ? window->Opener() : nullptr;
  if (!browser) {
    return;
  }
  if (ui::BaseWindow* base = browser->GetWindow()) {
    base->Activate();
  }
  LoaferCommandBarHost::ShowWhatsNew(browser, /*update=*/false);
}

void LoaferSettingsPageHandler::OpenPage(const std::string& page) {
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* browser = window ? window->Opener() : nullptr;
  GURL url;
  if (page == "passwords") {
    url = GURL("chrome://password-manager/passwords");
  } else if (page == "certificates") {
    url = GURL("chrome://certificate-manager/");
  } else if (page == "releases") {
    // "Updates are off" (LOAF-498): where new versions are.
    url = GURL("https://github.com/alecschoen/loafer/releases");
  } else if (page == "release") {
    // The newer version found, on Linux (LOAF-602).
    url = GURL(loafer::update::UpdateService::Get().ReleasePage());
  } else if (page == "problem") {
    loafer::report::OpenProblemForm(browser);
  } else if (page == "idea") {
    loafer::report::OpenIdeaForm(browser);
  }
  if (!browser || !url.is_valid()) {
    return;
  }
  ShowSingletonTab(browser, url);
  if (ui::BaseWindow* base = browser->GetWindow()) {
    base->Activate();
  }
}

void LoaferSettingsPageHandler::OpenExtensionOptions(
    const std::string& extension_id) {
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* browser = window ? window->Opener() : nullptr;
  const extensions::Extension* extension =
      extensions::ExtensionRegistry::Get(contents_->GetBrowserContext())
          ->enabled_extensions()
          .GetByID(extension_id);
  if (!browser || !extension ||
      !extensions::OptionsPageInfo::HasOptionsPage(extension)) {
    return;
  }
  extensions::ExtensionTabUtil::OpenOptionsPage(extension, browser);
  if (ui::BaseWindow* base = browser->GetWindow()) {
    base->Activate();
  }
}

void LoaferSettingsPageHandler::GetVersion(GetVersionCallback callback) {
  // As Settings > About's (LOAF-170).
  std::move(callback).Run(
      base::UTF16ToUTF8(loafer::report::VersionText()));
}

loafer_settings::mojom::LoaferPrefsPtr LoaferSettingsPageHandler::ReadPrefs() {
  PrefService* local = g_browser_process->local_state();
  PrefService* prefs = profile_prefs_.prefs();
  auto p = loafer_settings::mojom::LoaferPrefs::New();
  // The window Settings was opened from, its own (LOAF-378); the saved
  // setting, new windows' start, without one.
  LoaferSettingsWindow* window = WindowOf(contents_);
  const LoaferSidebarPeek* peek =
      window && window->Opener() ? LoaferSidebarPeek::ForBrowser(window->Opener())
                                 : nullptr;
  p->sidebar_hidden = peek ? peek->UserHidden()
                           : local->GetBoolean(loafer::shell::kSidebarHiddenPref);
  p->new_tab_opens_command_bar =
      local->GetBoolean(loafer::shell::kNewTabOpensCommandBarPref);
  p->keep_window_on_last_tab_close =
      local->GetBoolean(loafer::shell::kKeepWindowOnLastTabClosePref);
  p->link_window = local->GetBoolean(loafer::shell::kLinkWindowPref);
  p->top_one_line = loafer::shell::TopOneLine();
  p->middle_click_autoscroll =
      prefs->GetBoolean(loafer::shell::kMiddleClickAutoscrollPref);
  p->pip_on_tab_switch = prefs->GetBoolean(loafer::shell::kPipOnTabSwitchPref);
  p->pip_when_covered = prefs->GetBoolean(loafer::shell::kPipWhenCoveredPref);
  p->copy_clean_links = prefs->GetBoolean(loafer::shell::kCopyCleanLinksPref);
  p->adblock_enabled = prefs->GetBoolean(loafer::adblock::kEnabledPref);
  p->harder_to_recognise = prefs->GetBoolean(loafer::recognise::kEnabledPref);
  p->adblock_leave_own_boxes =
      prefs->GetBoolean(loafer::adblock::kLeaveOwnBoxesPref);
  p->adblock_warn_trackers =
      prefs->GetBoolean(loafer::adblock::kWarnTrackersPref);
  p->block_cancelled_certs =
      local->GetBoolean(loafer::certs::kBlockCancelledPref);
  p->dns_skips = loafer::dns_names::Names(local);
  for (const auto& [host, added] : loafer::adblock::TrackerSkips(prefs)) {
    p->tracker_skips.push_back(
        loafer_settings::mojom::TrackerSkip::New(host, added));
  }
  p->archive_hours = prefs->GetInteger(kArchiveHoursPref);
  p->content_margin = loafer::shell::ContentMargin();
  p->ui_font = loafer::shell::UiFont();
  p->ui_font_stack = loafer::shell::ChosenUiFontStack();
  p->theme = loafer::shell::Theme();
  p->space_unload_minutes =
      prefs->GetInteger(loafer::SpacesService::kSpaceUnloadMinutesPref);
  p->load_tabs_when_opened =
      prefs->GetBoolean(loafer::SpacesService::kLoadTabsWhenOpenedPref);
  p->ask_before_moving_live =
      prefs->GetBoolean(loafer::SpacesService::kAskBeforeMovingLivePref);
  p->show_space_profile =
      prefs->GetBoolean(loafer::SpacesService::kShowProfilePref);
  const base::DictValue& look = prefs->GetDict(kWindowLookPref);
  auto breakout = loafer_settings::mojom::Look::New();
  const std::string* color = look.FindString("color");
  const std::string* color2 = look.FindString("color2");
  const std::string* text = look.FindString("text");
  breakout->color = color && !color->empty()
                        ? *color
                        : loafer::SpacesService::kWindowSpaceColor;
  breakout->color2 = color && color2 ? *color2 : "";
  breakout->text = text && !text->empty() ? *text : "auto";
  p->breakout_look = std::move(breakout);
  if (ThemeService* theme = ThemeServiceFactory::GetForProfile(
          Profile::FromBrowserContext(contents_->GetBrowserContext()))) {
    p->page_color_scheme = static_cast<int32_t>(theme->GetBrowserColorScheme());
  }
  p->hardware_acceleration_at_startup =
      g_browser_process->gpu_mode_manager()->initial_gpu_mode_pref();
  return p;
}

void LoaferSettingsPageHandler::PushPrefs() {
  page_->OnLoaferPrefsChanged(ReadPrefs());
}

void LoaferSettingsPageHandler::GetLoaferPrefs(
    GetLoaferPrefsCallback callback) {
  std::move(callback).Run(ReadPrefs());
}

void LoaferSettingsPageHandler::SetLoaferBool(const std::string& name,
                                              bool value) {
  PrefService* local = g_browser_process->local_state();
  PrefService* prefs = profile_prefs_.prefs();
  if (name == "sidebar_hidden") {
    // The window Settings was opened from, which saves it for new windows
    // too (LOAF-378).
    LoaferSettingsWindow* window = WindowOf(contents_);
    if (LoaferSidebarPeek* peek =
            window && window->Opener()
                ? LoaferSidebarPeek::ForBrowser(window->Opener())
                : nullptr) {
      peek->SetUserHidden(value);
    } else {
      loafer::shell::SetSidebarHidden(value);
    }
  } else if (name == "new_tab_opens_command_bar") {
    local->SetBoolean(loafer::shell::kNewTabOpensCommandBarPref, value);
  } else if (name == "keep_window_on_last_tab_close") {
    local->SetBoolean(loafer::shell::kKeepWindowOnLastTabClosePref, value);
  } else if (name == "link_window") {
    local->SetBoolean(loafer::shell::kLinkWindowPref, value);
  } else if (name == "top_one_line") {
    local->SetBoolean(loafer::shell::kTopOneLinePref, value);
  } else if (name == "block_cancelled_certs") {
    local->SetBoolean(loafer::certs::kBlockCancelledPref, value);
  } else if (name == "middle_click_autoscroll") {
    prefs->SetBoolean(loafer::shell::kMiddleClickAutoscrollPref, value);
  } else if (name == "pip_on_tab_switch") {
    prefs->SetBoolean(loafer::shell::kPipOnTabSwitchPref, value);
  } else if (name == "pip_when_covered") {
    prefs->SetBoolean(loafer::shell::kPipWhenCoveredPref, value);
  } else if (name == "copy_clean_links") {
    prefs->SetBoolean(loafer::shell::kCopyCleanLinksPref, value);
  } else if (name == "load_tabs_when_opened") {
    prefs->SetBoolean(loafer::SpacesService::kLoadTabsWhenOpenedPref, value);
  } else if (name == "ask_before_moving_live") {
    prefs->SetBoolean(loafer::SpacesService::kAskBeforeMovingLivePref, value);
  } else if (name == "show_space_profile") {
    prefs->SetBoolean(loafer::SpacesService::kShowProfilePref, value);
  } else if (name == "adblock_enabled") {
    prefs->SetBoolean(loafer::adblock::kEnabledPref, value);
  } else if (name == "adblock_leave_own_boxes") {
    prefs->SetBoolean(loafer::adblock::kLeaveOwnBoxesPref, value);
  } else if (name == "harder_to_recognise") {
    prefs->SetBoolean(loafer::recognise::kEnabledPref, value);
  } else if (name == "adblock_warn_trackers") {
    prefs->SetBoolean(loafer::adblock::kWarnTrackersPref, value);
  }
}

// --- profiles (LOAF-301) -----------------------------------------------------

void LoaferSettingsPageHandler::GetSpaceProfiles(
    GetSpaceProfilesCallback callback) {
  std::vector<loafer_settings::mojom::SpaceProfilePtr> out;
  loafer::SpacesService* spaces = spaces_observation_.GetSource();
  if (!spaces) {
    std::move(callback).Run(std::move(out), false);
    return;
  }
  auto add = [&](int32_t id, const std::string& name, const std::string& color) {
    auto p = loafer_settings::mojom::SpaceProfile::New();
    p->id = id;
    p->name = name;
    p->color = color;
    p->favorites = static_cast<int32_t>(spaces->favorites(id).size());
    for (const loafer::Space& s : spaces->spaces()) {
      if (spaces->ProfileForSpace(s.id) == id) {
        p->spaces.push_back(s.name);
      }
    }
    out.push_back(std::move(p));
  };
  add(0, spaces->default_space_profile().name,
      spaces->default_space_profile().color);
  for (const loafer::SpaceProfile& p : spaces->space_profiles()) {
    add(p.id, p.name, p.color);
  }
  std::move(callback).Run(std::move(out), spaces->separate_favorites());
}

void LoaferSettingsPageHandler::CreateSpaceProfile(
    const std::string& name,
    CreateSpaceProfileCallback callback) {
  loafer::SpacesService* spaces = spaces_observation_.GetSource();
  std::move(callback).Run(spaces ? spaces->CreateSpaceProfile(name) : 0);
}

void LoaferSettingsPageHandler::RenameSpaceProfile(int32_t profile_id,
                                                   const std::string& name) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->RenameSpaceProfile(profile_id, name);
  }
}

void LoaferSettingsPageHandler::SetSpaceProfileColor(int32_t profile_id,
                                                     const std::string& color) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->SetSpaceProfileColor(profile_id, color);
  }
}

void LoaferSettingsPageHandler::ClearSpaceProfileData(int32_t profile_id) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->ClearSpaceProfileData(profile_id);
  }
}

void LoaferSettingsPageHandler::DeleteSpaceProfile(int32_t profile_id) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->DeleteSpaceProfile(profile_id);
  }
}

void LoaferSettingsPageHandler::SetSeparateFavorites(bool on, bool copy) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->SetSeparateFavorites(on, copy);
  }
}

loafer_settings::mojom::AdblockListsPtr
LoaferSettingsPageHandler::ReadAdblockLists() {
  const loafer::adblock::Updater& updater = loafer::adblock::Updater::Get();
  PrefService* local = g_browser_process->local_state();
  auto out = loafer_settings::mojom::AdblockLists::New();
  out->mode = local->GetInteger(loafer::adblock::kUpdateModePref);
  out->last_check = local->GetDouble(loafer::adblock::kLastCheckPref);
  out->checking = updater.checking();
  out->result = updater.result();
  const auto& states = loafer::adblock::Service::Get().lists();
  for (const loafer::adblock::ListInfo& info : loafer::adblock::Lists()) {
    auto list = loafer_settings::mojom::AdblockList::New();
    list->name = info.name;
    list->kind = info.kind == loafer::adblock::Kind::kAd ? "ads" : "trackers";
    for (const auto& state : states) {
      if (state.id == info.id) {
        list->version = base::NumberToString(state.version);
        list->downloaded = state.downloaded;
      }
    }
    out->lists.push_back(std::move(list));
  }
  return out;
}

void LoaferSettingsPageHandler::GetAdblockLists(
    GetAdblockListsCallback callback) {
  std::move(callback).Run(ReadAdblockLists());
}

void LoaferSettingsPageHandler::SetAdblockUpdateMode(int32_t mode) {
  loafer::adblock::Updater::Get().SetMode(mode);
}

void LoaferSettingsPageHandler::CheckAdblockLists() {
  loafer::adblock::Updater::Get().CheckNow();
}

loafer_settings::mojom::CancelledCertsPtr
LoaferSettingsPageHandler::ReadCancelledCerts() {
  const loafer::certs::CancelledCerts& certs =
      loafer::certs::CancelledCerts::Get();
  return loafer_settings::mojom::CancelledCerts::New(
      certs.has_list(),
      certs.updated().is_null()
          ? 0
          : certs.updated().InMillisecondsFSinceUnixEpoch(),
      certs.checking(), certs.failed());
}

void LoaferSettingsPageHandler::GetCancelledCerts(
    GetCancelledCertsCallback callback) {
  std::move(callback).Run(ReadCancelledCerts());
}

loafer_settings::mojom::UpdateStatusPtr
LoaferSettingsPageHandler::ReadUpdateStatus() {
  using loafer::update::State;
  const loafer::update::UpdateService& service =
      loafer::update::UpdateService::Get();
  auto out = loafer_settings::mojom::UpdateStatus::New();
  out->available = service.Available();
  out->tells = service.Tells();
  out->mode = service.mode();
  switch (service.state()) {
    case State::kIdle: out->state = "idle"; break;
    case State::kChecking: out->state = "checking"; break;
    case State::kDownloading: out->state = "downloading"; break;
    case State::kInstalling: out->state = "installing"; break;
    case State::kReady: out->state = "ready"; break;
    case State::kUnreachable: out->state = "unreachable"; break;
    case State::kRefused: out->state = "refused"; break;
    case State::kFailed: out->state = "failed"; break;
    case State::kOut: out->state = "out"; break;
  }
  out->version = service.version();
  out->received = static_cast<double>(service.received());
  out->total = static_cast<double>(service.total());
  const base::Time last = service.last_check();
  out->last_check = last.is_null() ? 0 : last.InMillisecondsFSinceUnixEpoch();
  out->reason = service.reason();
  return out;
}

void LoaferSettingsPageHandler::GetUpdateStatus(
    GetUpdateStatusCallback callback) {
  std::move(callback).Run(ReadUpdateStatus());
}

void LoaferSettingsPageHandler::SetUpdateMode(int32_t mode) {
  loafer::update::UpdateService::Get().SetMode(mode);
}

void LoaferSettingsPageHandler::CheckForUpdates() {
  loafer::update::UpdateService::Get().CheckNow();
}

void LoaferSettingsPageHandler::RestartToUpdate() {
  loafer::update::UpdateService::Get().Restart();
}

void LoaferSettingsPageHandler::RemoveTrackerSkip(const std::string& host) {
  loafer::adblock::RemoveTrackerSkip(profile_prefs_.prefs(), host);
}

void LoaferSettingsPageHandler::AddDnsSkip(const std::string& name,
                                           AddDnsSkipCallback callback) {
  std::move(callback).Run(
      loafer::dns_names::Add(g_browser_process->local_state(), name));
}

void LoaferSettingsPageHandler::RemoveDnsSkip(const std::string& name) {
  loafer::dns_names::Remove(g_browser_process->local_state(), name);
}

// --- sync between your devices (LOAF-428) -------------------------------------

loafer_settings::mojom::SyncStatePtr LoaferSettingsPageHandler::SyncState()
    const {
  auto state = loafer_settings::mojom::SyncState::New();
  const loafer::sync::SyncService* sync = sync_observation_.GetSource();
  if (!sync) {
    return state;
  }
  state->configured = sync->configured();
  state->server = sync->server();
  state->enabled = sync->enabled();
  state->connected = sync->connected();
  state->error = sync->error();
  state->device_name = sync->device_name();
  for (const auto& d : sync->devices()) {
    state->devices.push_back(loafer_settings::mojom::SyncDevice::New(
        d.key, d.name, d.last_sync, d.online, d.got, d.got_time));
  }
  const std::map<std::string, bool> parts = sync->parts();
  for (const loafer::sync::PartDefault& p : loafer::sync::kParts) {
    state->parts.push_back(
        loafer_settings::mojom::SyncPart::New(p.name, parts.at(p.name)));
  }
  const loafer::sync::SyncService::Pairing& pairing = sync->pairing();
  state->pairing_stage = pairing.stage;
  state->pairing_code = pairing.code;
  state->pairing_digits = pairing.digits;
  state->pairing_peer = pairing.peer_name;
  state->pairing_error = pairing.error;
  state->lan = sync->lan();
  state->lan_running = sync->lan_running();
  state->lan_error = sync->lan_error();
  for (const auto& c : sync->SetupPreview()) {
    auto choice = loafer_settings::mojom::SyncSetupChoice::New();
    choice->id = c.id;
    choice->title = c.title;
    choice->sub = c.sub;
    for (const auto& g : c.groups) {
      auto group = loafer_settings::mojom::SyncSetupGroup::New();
      group->title = g.title;
      for (const auto& i : g.items) {
        group->items.push_back(loafer_settings::mojom::SyncSetupItem::New(
            std::string(1, i.sign), i.text));
      }
      choice->groups.push_back(std::move(group));
    }
    state->setup_choices.push_back(std::move(choice));
  }
  state->undo_available = sync->undo_available();
  state->undo_device = sync->undo_device();
  return state;
}

void LoaferSettingsPageHandler::GetSyncState(GetSyncStateCallback callback) {
  std::move(callback).Run(SyncState());
}

void LoaferSettingsPageHandler::SetSyncServer(const std::string& server,
                                              const std::string& password,
                                              SetSyncServerCallback callback) {
  loafer::sync::SyncService* sync = sync_observation_.GetSource();
  std::move(callback).Run(sync ? sync->SetServer(server, password)
                               : std::string("Sync isn't available here."));
}

void LoaferSettingsPageHandler::SetSyncEnabled(bool on) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->SetEnabled(on);
  }
}

void LoaferSettingsPageHandler::SetSyncPart(const std::string& part, bool on) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->SetPart(part, on);
  }
}

void LoaferSettingsPageHandler::SetSyncDeviceName(const std::string& name) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->SetDeviceName(name);
  }
}

void LoaferSettingsPageHandler::SetSyncLan(bool on) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->SetLan(on);
  }
}

void LoaferSettingsPageHandler::StartSyncPairing() {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->StartPairing();
  }
}

void LoaferSettingsPageHandler::EnterSyncPairingCode(const std::string& code) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->EnterPairingCode(code);
  }
}

void LoaferSettingsPageHandler::ConfirmSyncPairing(bool match) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->ConfirmPairing(match);
  }
}

void LoaferSettingsPageHandler::CancelSyncPairing() {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->CancelPairing();
  }
}

void LoaferSettingsPageHandler::RemoveSyncDevice(const std::string& key) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->RemoveDevice(key);
  }
}

void LoaferSettingsPageHandler::SyncNow() {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->SyncNow();
  }
}

void LoaferSettingsPageHandler::ChooseSyncSetup(const std::string& choice) {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->ChooseSetup(choice);
  }
}

void LoaferSettingsPageHandler::UndoSyncSetup() {
  if (auto* sync = sync_observation_.GetSource()) {
    sync->UndoSetup();
  }
}

void LoaferSettingsPageHandler::GetSyncKept(GetSyncKeptCallback callback) {
  std::vector<loafer_settings::mojom::SyncKeptPtr> out;
  Profile* profile = Profile::FromBrowserContext(contents_->GetBrowserContext());
  for (const auto& [pattern, device] : loafer::sync::KeptSuggestions(profile)) {
    out.push_back(loafer_settings::mojom::SyncKept::New(pattern, device));
  }
  std::move(callback).Run(std::move(out));
}

void LoaferSettingsPageHandler::AnswerSyncKept(const std::string& pattern,
                                               bool keep) {
  loafer::sync::AnswerKept(
      Profile::FromBrowserContext(contents_->GetBrowserContext()), pattern,
      keep);
}

void LoaferSettingsPageHandler::OnSyncStateChanged() {
  if (page_) {
    page_->OnSyncStateChanged(SyncState());
  }
}

void LoaferSettingsPageHandler::GetExtensionNeverSites(
    GetExtensionNeverSitesCallback callback) {
  base::flat_map<std::string, std::vector<std::string>> out;
  for (auto& [id, sites] : loafer::ExtensionNeverAskSites(
           Profile::FromBrowserContext(contents_->GetBrowserContext()))) {
    out[id] = std::move(sites);
  }
  std::move(callback).Run(std::move(out));
}

void LoaferSettingsPageHandler::SetExtensionNeverSite(
    const std::string& extension_id,
    const std::string& origin,
    bool never) {
  loafer::SetExtensionNeverAsk(
      Profile::FromBrowserContext(contents_->GetBrowserContext()),
      extension_id, origin, never);
}

// --- Your data (LOAF-157) ----------------------------------------------------

void LoaferSettingsPageHandler::ExportProfile(bool include_history,
                                              const std::string& password,
                                              ExportProfileCallback callback) {
  // The page asks the same, and says why; this is the last word.
  if (file_ask_ != FileAsk::kNone ||
      (!password.empty() &&
       password.size() < loafer::kMinExportPasswordLength) ||
      (include_history && password.empty())) {
    std::move(callback).Run("error", std::string());
    return;
  }
  export_history_ = include_history;
  export_password_ = password;
  export_callback_ = std::move(callback);
  file_ask_ = FileAsk::kExport;
  AskForFile(ui::SelectFileDialog::SELECT_SAVEAS_FILE);
}

void LoaferSettingsPageHandler::ChooseImport(ChooseImportCallback callback) {
  if (file_ask_ != FileAsk::kNone) {
    std::move(callback).Run(Preview("cancelled"));
    return;
  }
  import_callback_ = std::move(callback);
  file_ask_ = FileAsk::kImport;
  AskForFile(ui::SelectFileDialog::SELECT_OPEN_FILE);
}

void LoaferSettingsPageHandler::AskForFile(ui::SelectFileDialog::Type type) {
  const base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
  if (command_line->HasSwitch(kTransferFileSwitch)) {
    FileSelected(ui::SelectedFileInfo(
                     command_line->GetSwitchValuePath(kTransferFileSwitch)),
                 0);
    return;
  }
  base::FilePath folder;
  if (!base::PathService::Get(chrome::DIR_USER_DOCUMENTS, &folder)) {
    base::PathService::Get(base::DIR_HOME, &folder);
  }
  base::FilePath suggested = folder;
  if (type == ui::SelectFileDialog::SELECT_SAVEAS_FILE) {
    base::Time::Exploded now;
    base::Time::Now().LocalExplode(&now);
    suggested = folder.AppendASCII(base::StringPrintf(
        "Loafer %04d-%02d-%02d.loafer", now.year, now.month, now.day_of_month));
  }
  ui::SelectFileDialog::FileTypeInfo types;
  types.extensions = {{FILE_PATH_LITERAL("loafer")}};
  types.include_all_files = true;
  file_dialog_ = ui::SelectFileDialog::Create(
      this, std::make_unique<ChromeSelectFilePolicy>(contents_));
  file_dialog_->SelectFile(
      type,
      type == ui::SelectFileDialog::SELECT_SAVEAS_FILE
          ? u"Export your Loafer"
          : u"Import a Loafer export",
      suggested, &types, 1, FILE_PATH_LITERAL("loafer"),
      contents_->GetTopLevelNativeWindow());
}

void LoaferSettingsPageHandler::FileSelected(const ui::SelectedFileInfo& file,
                                             int index) {
  file_dialog_ = nullptr;
  if (file_ask_ == FileAsk::kExport) {
    ExportTo(file.path());
  } else if (file_ask_ == FileAsk::kImport) {
    ReadImport(file.path());
  }
}

void LoaferSettingsPageHandler::FileSelectionCanceled() {
  file_dialog_ = nullptr;
  const FileAsk ask = std::exchange(file_ask_, FileAsk::kNone);
  if (ask == FileAsk::kExport && export_callback_) {
    export_password_.clear();
    std::move(export_callback_).Run("cancelled", std::string());
  } else if (ask == FileAsk::kImport && import_callback_) {
    std::move(import_callback_).Run(Preview("cancelled"));
  }
}

void LoaferSettingsPageHandler::ExportTo(const base::FilePath& path) {
  loafer::BuildProfileExport(
      Profile::FromBrowserContext(contents_->GetBrowserContext()),
      export_history_,
      base::BindOnce(&LoaferSettingsPageHandler::WriteExport,
                     weak_factory_.GetWeakPtr(), path));
}

void LoaferSettingsPageHandler::WriteExport(const base::FilePath& path,
                                            base::DictValue data) {
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
      base::BindOnce(
          [](base::DictValue data, std::string password, base::FilePath path) {
            const std::string bytes = loafer::EncodeProfileFile(data, password);
            return !bytes.empty() && base::WriteFile(path, bytes);
          },
          std::move(data), std::exchange(export_password_, std::string()),
          path),
      base::BindOnce(&LoaferSettingsPageHandler::ExportWritten,
                     weak_factory_.GetWeakPtr(), path));
}

void LoaferSettingsPageHandler::ExportWritten(const base::FilePath& path,
                                              bool ok) {
  file_ask_ = FileAsk::kNone;
  if (export_callback_) {
    std::move(export_callback_).Run(ok ? "saved" : "error", path.AsUTF8Unsafe());
  }
}

void LoaferSettingsPageHandler::ReadImport(const base::FilePath& path) {
  import_name_ = path.BaseName().AsUTF8Unsafe();
  import_bytes_.clear();
  import_data_ = base::DictValue();
  import_ready_ = false;
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
      base::BindOnce(
          [](base::FilePath path) -> std::optional<std::string> {
            std::string bytes;
            if (!base::ReadFileToStringWithMaxSize(path, &bytes,
                                                   kMaxImportBytes)) {
              return std::nullopt;
            }
            return bytes;
          },
          path),
      base::BindOnce(
          [](base::WeakPtr<LoaferSettingsPageHandler> self,
             std::optional<std::string> bytes) {
            if (!self) {
              return;
            }
            self->file_ask_ = FileAsk::kNone;
            if (!bytes) {
              std::move(self->import_callback_).Run(self->Preview("unreadable"));
              return;
            }
            self->import_bytes_ = std::move(*bytes);
            self->DecodeImport(std::string(), std::move(self->import_callback_));
          },
          weak_factory_.GetWeakPtr()));
}

void LoaferSettingsPageHandler::UnlockImport(const std::string& password,
                                             UnlockImportCallback callback) {
  if (import_bytes_.empty()) {
    std::move(callback).Run(Preview("not_an_export"));
    return;
  }
  DecodeImport(password, std::move(callback));
}

void LoaferSettingsPageHandler::DecodeImport(
    const std::string& password,
    base::OnceCallback<void(loafer_settings::mojom::ImportPreviewPtr)> reply) {
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
      base::BindOnce(
          [](std::string bytes, std::string password) {
            Decoded decoded;
            decoded.result =
                loafer::DecodeProfileFile(bytes, password, &decoded.data);
            return decoded;
          },
          import_bytes_, password),
      base::BindOnce(
          [](base::WeakPtr<LoaferSettingsPageHandler> self,
             base::OnceCallback<void(loafer_settings::mojom::ImportPreviewPtr)>
                 reply,
             Decoded decoded) {
            if (!self) {
              return;
            }
            if (decoded.result == loafer::DecodeResult::kOk) {
              self->import_data_ = std::move(decoded.data);
              loafer::RefuseUnsafe(self->import_data_);
              self->import_ready_ = true;
              self->import_bytes_.clear();
            } else if (decoded.result != loafer::DecodeResult::kNeedsPassword &&
                       decoded.result != loafer::DecodeResult::kWrongPassword) {
              self->import_bytes_.clear();
            }
            std::move(reply).Run(self->Preview(StatusOf(decoded.result)));
          },
          weak_factory_.GetWeakPtr(), std::move(reply)));
}

loafer_settings::mojom::ImportPreviewPtr LoaferSettingsPageHandler::Preview(
    const std::string& status) const {
  auto preview = loafer_settings::mojom::ImportPreview::New();
  preview->status = status;
  preview->file_name = import_name_;
  if (status == "ok" && import_ready_) {
    const loafer::ProfileSummary s = loafer::SummarizeProfileExport(import_data_);
    preview->spaces = s.spaces;
    preview->folders = s.folders;
    preview->pins = s.pins;
    preview->favorites = s.favorites;
    preview->engines = s.engines;
    preview->themes = s.themes;
    preview->sites = s.sites;
    preview->extensions = s.extensions;
    preview->history = s.history;
    preview->settings = s.settings;
    preview->made_by = s.made_by;
    preview->created = s.created;
    for (loafer::PrivacyChange& change : loafer::PrivacyChangesIn(
             Profile::FromBrowserContext(contents_->GetBrowserContext()),
             import_data_)) {
      preview->privacy.push_back(
          loafer_settings::mojom::ImportPrivacyChange::New(
              std::move(change.id), std::move(change.label),
              std::move(change.sub)));
    }
  }
  return preview;
}

void LoaferSettingsPageHandler::ApplyImport(
    bool replace,
    const std::vector<std::string>& privacy,
    ApplyImportCallback callback) {
  if (!import_ready_) {
    std::move(callback).Run("Nothing to import: choose a file first.");
    return;
  }
  import_ready_ = false;
  loafer::ApplyProfileImport(
      Profile::FromBrowserContext(contents_->GetBrowserContext()),
      import_data_,
      {.replace = replace,
       .privacy = std::set<std::string>(privacy.begin(), privacy.end())},
      std::move(callback));
  import_data_ = base::DictValue();
}

void LoaferSettingsPageHandler::GetPendingExtensions(
    GetPendingExtensionsCallback callback) {
  Profile* profile = Profile::FromBrowserContext(contents_->GetBrowserContext());
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  std::vector<loafer_settings::mojom::PendingExtensionPtr> out;
  // Only read here: installed ones are pruned when they're installed. A
  // write here would tell the page, which asks again -- a loop that rebuilt
  // the rows hundreds of times a second, too fast to click (LOAF-210).
  for (const base::Value& v :
       profile->GetPrefs()->GetList(loafer::kPendingExtensionsPref)) {
    const std::string* id = v.is_dict() ? v.GetDict().FindString("id") : nullptr;
    if (!id || registry->GetInstalledExtension(*id)) {
      continue;
    }
    const std::string* name = v.GetDict().FindString("name");
    out.push_back(loafer_settings::mojom::PendingExtension::New(
        *id, name ? *name : *id));
  }
  std::move(callback).Run(std::move(out));
}

void LoaferSettingsPageHandler::PrunePendingExtensions() {
  Profile* profile = Profile::FromBrowserContext(contents_->GetBrowserContext());
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  auto gone = [&](const base::Value& v) {
    const std::string* id = v.is_dict() ? v.GetDict().FindString("id") : nullptr;
    return !id || registry->GetInstalledExtension(*id);
  };
  if (std::ranges::none_of(
          profile->GetPrefs()->GetList(loafer::kPendingExtensionsPref), gone)) {
    return;
  }
  ScopedListPrefUpdate pending(profile->GetPrefs(),
                               loafer::kPendingExtensionsPref);
  pending->EraseIf(gone);
}

void LoaferSettingsPageHandler::OnExtensionInstalled(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension,
    bool is_update) {
  // Installed from its store page: off the list, and the page follows.
  PrunePendingExtensions();
}

void LoaferSettingsPageHandler::InstallPendingExtension(const std::string& id) {
  // An extension id: 32 letters a to p, and nothing else in the URL.
  if (id.size() != 32 ||
      !std::ranges::all_of(id, [](char c) { return c >= 'a' && c <= 'p'; })) {
    return;
  }
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* browser = window ? window->Opener() : nullptr;
  if (!browser) {
    return;
  }
  // Through the Web Store, and Loafer's install prompt from there.
  ShowSingletonTab(browser,
                   GURL("https://chromewebstore.google.com/detail/" + id));
  if (ui::BaseWindow* base = browser->GetWindow()) {
    base->Activate();
  }
}

void LoaferSettingsPageHandler::DismissPendingExtension(const std::string& id) {
  ScopedListPrefUpdate pending(
      Profile::FromBrowserContext(contents_->GetBrowserContext())->GetPrefs(),
      loafer::kPendingExtensionsPref);
  pending->EraseIf([&](const base::Value& v) {
    const std::string* item = v.is_dict() ? v.GetDict().FindString("id") : nullptr;
    return !item || *item == id;
  });
}

void LoaferSettingsPageHandler::SetArchiveHours(int32_t hours) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->SetArchiveHours(hours);
  }
}

void LoaferSettingsPageHandler::SetPageColorScheme(int32_t scheme) {
  // ThemeService's, as Chromium's appearance page sets it: kSystem, kLight
  // or kDark. Loafer's own colours come from spaces either way.
  if (scheme < 0 || scheme > 2) {
    return;
  }
  if (ThemeService* theme = ThemeServiceFactory::GetForProfile(
          Profile::FromBrowserContext(contents_->GetBrowserContext()))) {
    theme->SetBrowserColorScheme(
        static_cast<ThemeService::BrowserColorScheme>(scheme));
  }
}

namespace {

// Loafer's reset (LOAF-269): what goes back to its default, besides what
// ProfileResetter resets. Each is cleared on whichever of Local State and
// the profile has it. Never spaces, pins or tabs (loafer.spaces), the quick
// start's state, a crash's reopen flag, pending extensions, a profile
// transfer, or the toolbar (Alt+T).
constexpr const char* kResetPrefs[] = {
    // Loafer's own: Look and feel, Performance, shortcuts.
    "loafer.shell.sidebar_hidden",
    "loafer.shell.new_tab_opens_command_bar",
    "loafer.shell.keep_window_on_last_tab_close",
    "loafer.shell.link_window",
    "loafer.shell.link_window_size",
    "loafer.shell.top_one_line",
    "loafer.shell.content_margin",
    "loafer.shell.ui_font",
    "loafer.shell.theme",
    "loafer.middle_click_autoscroll",
    "loafer.pip_on_tab_switch",
    "loafer.pip_when_covered",
    "loafer.copy_clean_links",
    "loafer.spaces_archive_hours",
    // The ad and tracker blocker (LOAF-381): on again, and no site allowed.
    "loafer.adblock.enabled",
    "loafer.adblock.sites",
    "loafer.adblock.update_mode",
    // Loafer's own updates (LOAF-498): automatic again.
    "loafer.update.mode",
    "loafer.window_space_look",
    "loafer.shortcuts",
    // Chromium's, on Loafer's page.
    "browser.theme.color_scheme2",
    "generated.https_first_mode_enabled",
    "https_only_mode_enabled",
    "https_first_balanced_mode_enabled",
    "enable_do_not_track",
    "profile.cookie_controls_mode",
    "net.network_prediction_options",
    "performance_tuning.high_efficiency_mode.state",
    "performance_tuning.high_efficiency_mode.aggressiveness",
    "performance_tuning.tab_discarding.exceptions_with_time",
    "hardware_acceleration_mode.enabled",
    "settings.a11y.focus_highlight",
    "settings.a11y.caretbrowsing.enabled",
    "settings.a11y.overscroll_history_navigation",
    "settings.toast.alert_level",
    "download.prompt_for_download",
    "dns_over_https.mode",
    "dns_over_https.templates",
};

void ClearWherever(PrefService* local, PrefService* profile, const char* name) {
  for (PrefService* service : {local, profile}) {
    const PrefService::Preference* pref =
        service ? service->FindPreference(name) : nullptr;
    if (pref && pref->IsUserModifiable()) {
      service->ClearPref(name);
    }
  }
}

}  // namespace

void LoaferSettingsPageHandler::SetBreakoutLook(
    loafer_settings::mojom::LookPtr look) {
  // As the space sheet's Save keeps a breakout window's look
  // (SpacesService::SaveWindowLook): "#rrggbb" colours, a text mode.
  const auto hex = [](const std::string& c) {
    return c.size() == 7 && c[0] == '#' &&
           std::all_of(c.begin() + 1, c.end(),
                       [](char ch) { return base::IsHexDigit(ch); });
  };
  if (!look || !hex(look->color) || (!look->color2.empty() && !hex(look->color2)) ||
      (look->text != "auto" && look->text != "light" && look->text != "dark")) {
    return;
  }
  ScopedDictPrefUpdate update(profile_prefs_.prefs(), kWindowLookPref);
  update->Set("color", look->color);
  update->Set("color2", look->color2);
  update->Set("text", look->text);
}

void LoaferSettingsPageHandler::ResetSettings(ResetSettingsCallback callback) {
  Profile* profile =
      Profile::FromBrowserContext(contents_->GetBrowserContext());
  if (!profile || resetter_) {
    std::move(callback).Run(false);
    return;
  }
  PrefService* local = g_browser_process->local_state();
  PrefService* prefs = profile->GetPrefs();
  for (const char* name : kResetPrefs) {
    ClearWherever(local, prefs, name);
  }
  // SpacesService's own (unload after, load when opened).
  ClearWherever(local, prefs, loafer::SpacesService::kSpaceUnloadMinutesPref);
  ClearWherever(local, prefs, loafer::SpacesService::kLoadTabsWhenOpenedPref);
  // Chromium's reset, minus what Loafer keeps: not cookies and site data
  // (nobody's logged out), not extensions (they'd all be turned off), not
  // pinned tabs (it unpins across tab strips, which SpacesService reads as
  // a space's pins going).
  resetter_ = std::make_unique<ProfileResetter>(profile);
  resetter_->ResetSettings(
      ProfileResetter::DEFAULT_SEARCH_ENGINE | ProfileResetter::HOMEPAGE |
          ProfileResetter::CONTENT_SETTINGS | ProfileResetter::STARTUP_PAGES |
          ProfileResetter::LANGUAGES,
      std::make_unique<BrandcodedDefaultSettings>(),
      base::BindOnce(
          [](base::WeakPtr<LoaferSettingsPageHandler> self, Profile* profile,
             ResetSettingsCallback callback) {
            if (!self) {
              return;
            }
            // The search engine's reset removed every engine the profile
            // added, Loafer's site searches with them: seeded again.
            loafer::ReseedSiteSearches(profile);
            base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(
                FROM_HERE, std::move(self->resetter_));
            std::move(callback).Run(true);
          },
          weak_factory_.GetWeakPtr(), profile, std::move(callback)));
}

void LoaferSettingsPageHandler::SetContentMargin(int32_t margin) {
  loafer::shell::SetContentMargin(margin);
}

void LoaferSettingsPageHandler::SetUiFont(const std::string& id) {
  loafer::shell::SetUiFont(id);
}

void LoaferSettingsPageHandler::SetTheme(const std::string& theme) {
  if (loafer::FindTheme(theme)) {
    loafer::shell::SetTheme(theme);
  }
}

void LoaferSettingsPageHandler::CheckTheme(const std::string& json,
                                           CheckThemeCallback callback) {
  const base::expected<loafer::Theme, std::string> theme =
      loafer::ParseTheme(json);
  if (!theme.has_value()) {
    std::move(callback).Run(theme.error(), std::string());
    return;
  }
  std::move(callback).Run(
      std::string(),
      base::WriteJson(loafer::ThemeToValue(*theme)).value_or(std::string()));
}

void LoaferSettingsPageHandler::SaveTheme(const std::string& id,
                                          const std::string& json,
                                          SaveThemeCallback callback) {
  auto [error, saved] = theme_files_.Save(id, json);
  std::move(callback).Run(error, saved);
}

void LoaferSettingsPageHandler::GetThemeUse(const std::string& id,
                                            GetThemeUseCallback callback) {
  auto [spaces, everywhere] = theme_files_.Use(id);
  std::move(callback).Run(spaces, everywhere);
}

void LoaferSettingsPageHandler::DeleteTheme(const std::string& id) {
  theme_files_.Delete(id);
}

void LoaferSettingsPageHandler::ExportTheme(const std::string& json,
                                            ExportThemeCallback callback) {
  theme_files_.Export(json, std::move(callback));
}

void LoaferSettingsPageHandler::ChooseThemeFile(
    ChooseThemeFileCallback callback) {
  theme_files_.Choose(std::move(callback));
}

void LoaferSettingsPageHandler::AddTheme(const std::string& json,
                                         AddThemeCallback callback) {
  auto [error, id] = theme_files_.Add(json);
  std::move(callback).Run(error, id);
}

void LoaferSettingsPageHandler::SetSpaceUnloadMinutes(int32_t minutes) {
  if (loafer::SpacesService* spaces = spaces_observation_.GetSource()) {
    spaces->SetSpaceUnloadMinutes(minutes);
  }
}

void LoaferSettingsPageHandler::AddKeepLoadedSite(
    const std::string& rule,
    AddKeepLoadedSiteCallback callback) {
  const std::string trimmed(base::TrimWhitespaceASCII(rule, base::TRIM_ALL));
  // Chromium's own check for this list (PerformanceHandler's
  // validateTabDiscardExceptionRule).
  const bool valid =
      !trimmed.empty() &&
      url_matcher::util::FilterToComponents(trimmed).has_value();
  if (valid) {
    loafer::SpacesService::AddKeptLoaded(
        Profile::FromBrowserContext(contents_->GetBrowserContext()), trimmed);
  }
  std::move(callback).Run(valid);
}

void LoaferSettingsPageHandler::RemoveKeepLoadedSite(const std::string& rule) {
  loafer::SpacesService::RemoveKeptLoaded(
      Profile::FromBrowserContext(contents_->GetBrowserContext()), rule);
}

void LoaferSettingsPageHandler::KeepSite(const std::string& host,
                                         KeepSiteCallback callback) {
  std::move(callback).Run(loafer::KeepSite(
      Profile::FromBrowserContext(contents_->GetBrowserContext()), host));
}

void LoaferSettingsPageHandler::GetOpenSites(GetOpenSitesCallback callback) {
  Profile* profile = Profile::FromBrowserContext(contents_->GetBrowserContext());
  std::set<std::string> sites;
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
    if (!model || window->GetProfile() != profile) {
      continue;
    }
    for (int i = 0; i < model->count(); ++i) {
      const std::string rule = loafer::SpacesService::KeepLoadedRule(
          model->GetWebContentsAt(i)->GetLastCommittedURL());
      if (!rule.empty()) {
        sites.insert(rule);
      }
    }
  }
  std::move(callback).Run(std::vector<std::string>(sites.begin(), sites.end()));
}

void LoaferSettingsPageHandler::OnSpacesChanged() {
  PushLook();
  if (page_) {
    page_->OnSpaceProfilesChanged();  // LOAF-301
  }
}

void LoaferSettingsPageHandler::OnFavoritesChanged(int32_t profile_id) {
  if (page_) {
    page_->OnSpaceProfilesChanged();  // the cards' counts (LOAF-380)
  }
}

void LoaferSettingsPageHandler::OnActiveSpaceChanged(int32_t window_id,
                                                     int32_t space_id) {
  PushLook();
}

void LoaferSettingsPageHandler::PushLook() {
  LoaferSettingsWindow* window = WindowOf(contents_);
  BrowserWindowInterface* opener = window ? window->Opener() : nullptr;
  loafer::SpacesService* spaces = spaces_observation_.GetSource();
  if (!opener || !spaces) {
    return;
  }
  const loafer::Space* space =
      spaces->GetSpace(spaces->GetActiveSpace(opener->GetSessionID().id()));
  if (!space) {
    return;
  }
  const loafer::SpaceLook shown = loafer::SpacesService::ShownLook(*space);
  const std::string key =
      base::StrCat({shown.color, "|", shown.color2, "|", shown.text});
  if (key == last_look_) {
    return;
  }
  last_look_ = key;
  auto look = loafer_settings::mojom::Look::New();
  look->color = shown.color;
  look->color2 = shown.color2;
  look->text = shown.text;
  page_->OnLook(std::move(look));
}
