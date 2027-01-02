#include "chrome/browser/ui/loafer/shell/shell_prefs.h"

#include <algorithm>
#include <optional>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/strings/strcat.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/component_updater/widevine_cdm_component_installer.h"
#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/data/loafer_profile_transfer.h"
#include "chrome/browser/ui/loafer/extensions/extension_access_prompt.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/shell/copy_link.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/whats_new/whats_new.h"
#include "chrome/browser/ui/loafer/certs/cancelled_certs.h"
#include "chrome/browser/ui/loafer/shell/reader.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "chrome/browser/ui/loafer/update/update_service.h"
#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"
#include "chrome/browser/ui/browser_window/public/browser_window_features.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/exclusive_access/exclusive_access_manager.h"
#include "chrome/browser/ui/exclusive_access/fullscreen_controller.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/base/webui/web_ui_util.h"

namespace loafer::shell {

const char kToolbarHiddenPref[] = "loafer.shell.toolbar_hidden";
const char kSidebarHiddenPref[] = "loafer.shell.sidebar_hidden";
const char kNewTabOpensCommandBarPref[] =
    "loafer.shell.new_tab_opens_command_bar";
const char kKeepWindowOnLastTabClosePref[] =
    "loafer.shell.keep_window_on_last_tab_close";
const char kContentMarginPref[] = "loafer.shell.content_margin";
const char kLinkWindowPref[] = "loafer.shell.link_window";
const char kTopOneLinePref[] = "loafer.shell.top_one_line";
const char kLinkWindowSizePref[] = "loafer.shell.link_window_size";
const char kUiFontPref[] = "loafer.shell.ui_font";
const char kThemePref[] = "loafer.shell.theme";
const char kCrashReopenPendingPref[] = "loafer.shell.crash_reopen_pending";
const char kMiddleClickAutoscrollPref[] = "loafer.middle_click_autoscroll";
const char kPipOnTabSwitchPref[] = "loafer.pip_on_tab_switch";
const char kPipWhenCoveredPref[] = "loafer.pip_when_covered";
const char kQuickStartStatePref[] = "loafer.quick_start.state";
const char kMovedDownloadsPref[] = "loafer.downloads.moved";

namespace {
PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}
}  // namespace

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kToolbarHiddenPref, true);
  registry->RegisterBooleanPref(kSidebarHiddenPref, false);
  registry->RegisterBooleanPref(kNewTabOpensCommandBarPref, true);
  registry->RegisterBooleanPref(kKeepWindowOnLastTabClosePref, true);
  registry->RegisterBooleanPref(kLinkWindowPref, true);
  registry->RegisterBooleanPref(kTopOneLinePref, false);
  registry->RegisterDictionaryPref(kLinkWindowSizePref);
  registry->RegisterBooleanPref(kCrashReopenPendingPref, false);
  registry->RegisterIntegerPref(kContentMarginPref, kDefaultContentMargin);
  registry->RegisterStringPref(kUiFontPref, kDefaultUiFont);
  registry->RegisterStringPref(kThemePref, kThemeLoafer);
  // Chromium's own WebUI asks ui/base for its font family, which can't read
  // prefs: it asks this instead, once Local State is loaded (LOAF-326).
  webui::SetLoaferUiFontStackGetter(&UiFontStack);
  // Widevine behind a choice (LOAF-8): its mode and last check.
  component_updater::RegisterLoaferWidevinePrefs(registry);
  // What's new (LOAF-279): the Loafer and Chromium versions last run.
  loafer::whats_new::RegisterLocalStatePrefs(registry);
  RegisterOwnThemesPref(registry);
  // The ad and tracker blocker's list updates (LOAF-385).
  loafer::adblock::RegisterLocalStatePrefs(registry);
  // Loafer's own updates (LOAF-498): their mode, last check, and an update
  // waiting for a restart.
  loafer::update::UpdateService::RegisterLocalStatePrefs(registry);
  // The reader view's "Aa" (LOAF-600).
  loafer::reader::RegisterLocalStatePrefs(registry);
  // Cancelled certificates (LOAF-614): the switch, and the kept list's times.
  loafer::certs::CancelledCerts::RegisterLocalStatePrefs(registry);
}

bool InBrowserFullscreen(BrowserWindowInterface* browser) {
  if (!browser) {
    return false;
  }
  ExclusiveAccessManager* access = ExclusiveAccessManager::From(browser);
  FullscreenController* fullscreen =
      access ? access->fullscreen_controller() : nullptr;
  return fullscreen && fullscreen->IsFullscreenForBrowser() &&
         !fullscreen->IsTabFullscreen();
}

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(kMiddleClickAutoscrollPref, true);
  // Picture-in-picture (LOAF-116): on a switch, yes; when covered, asked for.
  registry->RegisterBooleanPref(kPipOnTabSwitchPref, true);
  registry->RegisterBooleanPref(kPipWhenCoveredPref, false);
  // Copied links without tracking (LOAF-601).
  RegisterCopyLinkPrefs(registry);
  registry->RegisterIntegerPref(kQuickStartStatePref,
                                static_cast<int>(QuickStartState::kUnknown));
  registry->RegisterListPref(kMovedDownloadsPref);
  // Widevine's prompts (LOAF-8): the sites that chose "Never".
  loafer::RegisterWidevinePromptPrefs(registry);
  // The ready-made site searches given so far (LOAF-16).
  loafer::RegisterSiteSearchPrefs(registry);
  loafer::RegisterExtensionAccessPrefs(registry);
  loafer::RegisterProfileTransferPrefs(registry);
  // The ad and tracker blocker: its switch and the sites' choices (LOAF-381).
  loafer::adblock::RegisterProfilePrefs(registry);
  // Harder to recognise (LOAF-629).
  loafer::recognise::RegisterProfilePrefs(registry);
}

namespace {

// How long an automatic reopen is watched for a crash.
constexpr base::TimeDelta kCrashReopenWatch = base::Minutes(1);

// Written through at once: the flag is about a crash, which leaves no time
// for Local State's lazy write.
void SetCrashReopenPending(bool pending) {
  if (PrefService* ls = LocalState()) {
    ls->SetBoolean(kCrashReopenPendingPref, pending);
    ls->CommitPendingWrite();
  }
}

}  // namespace

bool ReopenAfterCrash() {
  static std::optional<bool> decided;
  if (decided) {
    return *decided;
  }
  PrefService* ls = LocalState();
  if (!ls) {
    return false;
  }
  // Set: the last automatic reopen crashed within its minute. Chrome's way,
  // then, and the flag goes -- the crash after that may reopen again.
  decided = !ls->GetBoolean(kCrashReopenPendingPref);
  SetCrashReopenPending(*decided);
  if (*decided) {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&SetCrashReopenPending, false),
        kCrashReopenWatch);
  }
  return *decided;
}

void ClearCrashReopen() {
  PrefService* ls = LocalState();
  if (ls && ls->GetBoolean(kCrashReopenPendingPref)) {
    SetCrashReopenPending(false);
  }
}

bool ToolbarHidden() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kToolbarHiddenPref);
}

void SetToolbarHidden(bool hidden) {
  if (PrefService* ls = LocalState()) {
    ls->SetBoolean(kToolbarHiddenPref, hidden);
  }
}

void ToggleToolbar() {
  SetToolbarHidden(!ToolbarHidden());
}

bool SidebarHidden() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kSidebarHiddenPref);
}

void SetSidebarHidden(bool hidden) {
  if (PrefService* ls = LocalState()) {
    ls->SetBoolean(kSidebarHiddenPref, hidden);
  }
}

void ToggleSidebar() {
  SetSidebarHidden(!SidebarHidden());
}

bool LinkWindowEnabled() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kLinkWindowPref);
}

bool TopOneLine() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kTopOneLinePref);
}

bool NewTabOpensCommandBar() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kNewTabOpensCommandBarPref);
}

bool KeepWindowOnLastTabClose() {
  PrefService* ls = LocalState();
  return ls && ls->GetBoolean(kKeepWindowOnLastTabClosePref);
}

int ContentMargin() {
  PrefService* ls = LocalState();
  return ls ? std::clamp(ls->GetInteger(kContentMarginPref), kMinContentMargin,
                         kMaxContentMargin)
            : kDefaultContentMargin;
}

void SetContentMargin(int margin) {
  if (PrefService* ls = LocalState()) {
    ls->SetInteger(kContentMarginPref,
                   std::clamp(margin, kMinContentMargin, kMaxContentMargin));
  }
}

std::string UiFont() {
  PrefService* ls = LocalState();
  const std::string id = ls ? ls->GetString(kUiFontPref) : kDefaultUiFont;
  for (const UiFontChoice& font : kUiFonts) {
    if (id == font.id) {
      return id;
    }
  }
  return kDefaultUiFont;
}

void SetUiFont(const std::string& id) {
  PrefService* ls = LocalState();
  if (!ls) {
    return;
  }
  for (const UiFontChoice& font : kUiFonts) {
    if (id == font.id) {
      ls->SetString(kUiFontPref, id);
      return;
    }
  }
}

namespace {
std::string ChosenUiFontFamily() {
  const std::string id = UiFont();
  for (const UiFontChoice& font : kUiFonts) {
    if (id == font.id) {
      return font.family;
    }
  }
  return std::string();
}

// The font of the theme for everywhere, or null: the chosen one.
const ThemeFont* ThemesOwnFont() {
  const loafer::Theme* theme = FindTheme(Theme());
  return theme ? FindThemeFont(theme->font) : nullptr;
}

}  // namespace

std::string UiFontFamily() {
  const ThemeFont* font = ThemesOwnFont();
  return font ? std::string(font->family) : ChosenUiFontFamily();
}

std::string ChosenUiFontStack() {
  const std::string family = ChosenUiFontFamily();
  return family.empty() ? "system-ui, sans-serif"
                        : family + ", system-ui, sans-serif";
}

std::string UiFontStack() {
  const ThemeFont* font = ThemesOwnFont();
  return font ? base::StrCat({font->family, ", ", font->fallbacks})
              : ChosenUiFontStack();
}

std::string Theme() {
  const std::string theme = SavedTheme();
  return FindTheme(theme) ? theme : kThemeLoafer;
}

std::string SavedTheme() {
  PrefService* ls = LocalState();
  const std::string theme = ls ? ls->GetString(kThemePref) : kThemeLoafer;
  return IsThemeId(theme) ? theme : kThemeLoafer;
}

void SetTheme(const std::string& theme) {
  if (PrefService* ls = LocalState(); ls && IsThemeId(theme)) {
    ls->SetString(kThemePref, theme);
  }
}

void AddThemesToSource(content::WebUIDataSource* source) {
  base::ListValue themes;
  base::ListValue own;
  for (const loafer::Theme* theme : Themes()) {
    (IsBuiltInTheme(theme->id) ? themes : own).Append(ThemeToValue(*theme));
  }
  source->AddLocalizedStrings(
      base::DictValue()
          .Set("loaferThemes", std::move(themes))
          .Set("loaferOwnThemes", std::move(own))
          .Set("loaferThemeFonts", ThemeFontsToValue()));
}

int ContentCornerRadius() {
  return 10;
}

int WindowCornerRadius() {
#if BUILDFLAG(IS_WIN)
  // Windows 11 rounds a restored window at 8 itself (DWM), Windows 10 not at
  // all: the peek's clip only needs to stay inside the curve (LOAF-471).
  return 8;
#else
  return ContentCornerRadius() + ContentMargin();
#endif
}

float EmptyPageLighten() {
  // Kept with the colour mixer, which paints it too (LOAF-211).
  return kLoaferEmptyPageLighten;
}

// The frame draws no window buttons: the sidebar draws its own at the top
// left, over its own colour. Moving the frame's buttons to the leading edge
// was tried on 2026-09-22 and rejected -- it reserves a leading exclusion,
// and upstream's vertical-tabstrip width logic (written for a window that
// still has a toolbar) then clamped the sidebar from 240px to 126.
bool HideFrameCaptionButtons() {
#if BUILDFLAG(IS_WIN)
  // Windows' own buttons, in a strip above the page (LOAF-471, the maintainer's
  // option B): Snap Layouts lives on the maximise button.
  return false;
#else
  return true;
#endif
}

// The strip along the top of the window that the frame's caption buttons are
// drawn into. The page and the sidebar both start below it, so the buttons
// are never over web content -- which is what made them unclickable.
int ContentTopMargin() {
  // Same as the sides: the window buttons no longer live up there.
  return ContentMargin();
}

int CaptionStripHeight() {
#if BUILDFLAG(IS_WIN)
  return 32;
#else
  return 0;
#endif
}

int CaptionStripExtra() {
#if BUILDFLAG(IS_WIN)
  // The page's top right at the strip's bottom, with no margin between them
  // whatever the margin is (2026-12-01: the margin on top of the strip
  // made the bar too thick). The card keeps its rounded corners.
  return std::max(0, CaptionStripHeight() - ContentTopMargin());
#else
  return 0;
#endif
}

bool AlwaysCustomFrame() {
  // Tied to the shell itself: with the sidebar as the browser's chrome there
  // is no sensible window that also has a system title bar.
  return true;
}

}  // namespace loafer::shell
