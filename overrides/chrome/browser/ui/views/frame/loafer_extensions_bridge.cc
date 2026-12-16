#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"

#include <algorithm>
#include <map>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/i18n/string_compare.h"
#include "base/no_destructor.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/extensions/extension_action_runner.h"
#include "chrome/browser/extensions/extension_tab_util.h"
#include "chrome/browser/extensions/tab_helper.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/extensions/extensions_container.h"
#include "chrome/browser/ui/loafer/extensions/extension_access_prompt.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/extensions/extension_view_utils.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_system.h"
#include "extensions/browser/management_policy.h"
#include "extensions/browser/permissions/site_permissions_helper.h"
#include "extensions/common/extension.h"
#include "extensions/common/permissions/permissions_data.h"
#include "extensions/common/manifest_handlers/options_page_info.h"
#include "third_party/icu/source/i18n/unicode/coll.h"
#include "ui/base/models/image_model.h"
#include "ui/base/webui/web_ui_util.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/image/image_skia_rep.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/view.h"

namespace {

std::map<BrowserWindowInterface*, LoaferExtensionsBridge*>& Bridges() {
  static base::NoDestructor<
      std::map<BrowserWindowInterface*, LoaferExtensionsBridge*>>
      bridges;
  return *bridges;
}

// How long a Run() owns the anchor's place: its popup opens right after,
// once the hidden toolbar has "popped out" the action (a posted task).
constexpr base::TimeDelta kRunAnchorWindow = base::Seconds(2);

// The icon, badge drawn in, at 2x for the sidebar's screens.
constexpr float kIconScale = 2.0f;

}  // namespace

LoaferExtensionsBridge::LoaferExtensionsBridge(BrowserWindowInterface* browser)
    : browser_(browser),
      model_(ToolbarActionsModel::Get(browser->GetProfile())) {
  Bridges()[browser_] = this;
  if (model_) {
    model_observation_.Observe(model_.get());
  }
  if (TabStripModel* tabs = browser_->GetTabStripModel()) {
    tabs->AddObserver(this);
  }
  if (auto* permissions =
          extensions::PermissionsManager::Get(browser_->GetProfile())) {
    permissions_observation_.Observe(permissions);
  }
}

LoaferExtensionsBridge::~LoaferExtensionsBridge() {
  Bridges().erase(browser_);
  // The anchor goes with the bridge; a popup hanging from it closes.
  if (views::View* anchor = anchor_.view()) {
    if (anchor->parent()) {
      anchor->parent()->RemoveChildViewT(anchor);
    }
  }
}

// static
LoaferExtensionsBridge* LoaferExtensionsBridge::ForBrowser(
    BrowserWindowInterface* browser) {
  auto it = Bridges().find(browser);
  return it == Bridges().end() ? nullptr : it->second;
}

// static
views::View* LoaferExtensionsBridge::AnchorFor(BrowserWindowInterface* browser) {
  if (!loafer::shell::ToolbarHidden()) {
    return nullptr;
  }
  LoaferExtensionsBridge* bridge = ForBrowser(browser);
  return bridge ? bridge->Anchor() : nullptr;
}

// static
std::optional<gfx::Rect> LoaferExtensionsBridge::PromptAnchorFor(
    BrowserWindowInterface* browser) {
  if (!browser) {
    return std::nullopt;
  }
  LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser);
  const bool docked =
      peek ? !peek->Hidden() : !loafer::shell::SidebarHidden();
  LoaferExtensionsBridge* bridge = ForBrowser(browser);
  if (docked && bridge && bridge->sidebar_.get() &&
      !bridge->search_bar_.IsEmpty()) {
    return bridge->SearchBarInScreen();
  }
  // Hidden (or not laid out yet): on the page, not over the margin or the
  // window's edge. Inset as a menu is from the sidebar's edges.
  constexpr int kInset = 12;
  BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser);
  views::View* contents = view ? view->contents_container() : nullptr;
  if (!contents) {
    return std::nullopt;
  }
  gfx::Point corner = contents->GetBoundsInScreen().origin();
  corner.Offset(kInset, kInset);
  return gfx::Rect(corner, gfx::Size());
}

BrowserView* LoaferExtensionsBridge::GetBrowserView() {
  return BrowserView::GetBrowserViewForBrowser(browser_);
}

ExtensionsContainer* LoaferExtensionsBridge::Container() {
  // The hidden toolbar's, registered on the window: its action models are
  // what Chrome's own buttons use.
  return ExtensionsContainer::From(*browser_);
}

namespace {

using UserSiteAccess = extensions::PermissionsManager::UserSiteAccess;

constexpr std::pair<UserSiteAccess, const char*> kAccessNames[] = {
    {UserSiteAccess::kOnClick, "on_click"},
    {UserSiteAccess::kOnSite, "on_site"},
    {UserSiteAccess::kOnAllSites, "all_sites"},
};

std::optional<UserSiteAccess> AccessFromName(const std::string& name) {
  for (const auto& [access, n] : kAccessNames) {
    if (name == n) {
      return access;
    }
  }
  return std::nullopt;
}

// Whether the user may change |extension|'s access to |url| at all: Chrome's
// menu's rules (ExtensionsMenuViewModel's CanUserCustomizeExtensionSiteAccess)
// less the "all extensions on this site" setting, which Loafer leaves off.
bool CanCustomize(Profile* profile,
                  const extensions::Extension& extension,
                  const GURL& url) {
  auto* permissions = extensions::PermissionsManager::Get(profile);
  if (!permissions || !permissions->CanAffectExtension(extension) ||
      extension.permissions_data()->IsPolicyBlockedHost(url)) {
    return false;
  }
  extensions::ManagementPolicy* policy =
      extensions::ExtensionSystem::Get(profile)->management_policy();
  return !(policy && policy->HasEnterpriseForcedAccess(extension));
}

}  // namespace

// Site access on the active tab (LOAF-94), as Chrome's extensions menu reads
// it: what it wants here, what it has, and whether it's waiting.
void LoaferExtensionsBridge::DescribeSiteAccess(
    const extensions::Extension* extension,
    content::WebContents* contents,
    Action& out) {
  if (!extension || !contents || !model_) {
    return;
  }
  const GURL url = contents->GetLastCommittedURL();
  if (!url.SchemeIsHTTPOrHTTPS() || model_->IsRestrictedUrl(url)) {
    return;
  }
  Profile* profile = browser_->GetProfile();
  auto* permissions = extensions::PermissionsManager::Get(profile);
  if (!permissions) {
    return;
  }
  const extensions::SitePermissionsHelper::SiteInteraction interaction =
      extensions::SitePermissionsHelper(profile).GetSiteInteraction(*extension,
                                                                   contents);
  const int tab_id = extensions::ExtensionTabUtil::GetTabId(contents);
  out.can_dismiss =
      permissions->HasActiveHostAccessRequest(tab_id, extension->id());
  auto* runner = extensions::ExtensionActionRunner::GetForWebContents(contents);
  const bool held_back = runner && runner->WantsToRun(extension);
  if (interaction == extensions::SitePermissionsHelper::SiteInteraction::kNone) {
    out.access = "none";
    return;
  }
  const UserSiteAccess access = permissions->GetUserSiteAccess(*extension, url);
  for (const auto& [a, name] : kAccessNames) {
    if (a == access) {
      out.access = name;
    }
  }
  // Scripts held back only wait while it's still "Ask on every visit": once
  // allowed they stay blocked until the reload the panel then asks for. On a
  // site it was told Never on, it doesn't wait there at all (LOAF-94).
  out.wants_access = out.can_dismiss ||
                     (held_back && access == UserSiteAccess::kOnClick);
  if (loafer::IsExtensionNeverAsk(
          profile, extension->id(),
          contents->GetPrimaryMainFrame()->GetLastCommittedOrigin())) {
    out.wants_access = false;
    out.can_dismiss = false;
  }
  if (CanCustomize(profile, *extension, url)) {
    for (const auto& [a, name] : kAccessNames) {
      if (permissions->CanUserSelectSiteAccess(*extension, url, a)) {
        out.access_options.push_back(name);
      }
    }
  }
}

std::vector<LoaferExtensionsBridge::Action> LoaferExtensionsBridge::Describe(
    const std::vector<std::string>& ids) {
  std::vector<Action> list;
  ExtensionsContainer* container = Container();
  BrowserView* view = GetBrowserView();
  if (!model_ || !container || !view) {
    return list;
  }
  TabStripModel* tabs = browser_->GetTabStripModel();
  content::WebContents* contents = tabs ? tabs->GetActiveWebContents() : nullptr;
  const ui::ColorProvider* colors = view->GetColorProvider();
  for (const std::string& id : ids) {
    ToolbarActionViewModel* action = container->GetActionForId(id);
    if (!action) {
      continue;
    }
    Action out;
    out.id = id;
    out.name = base::UTF16ToUTF8(action->GetActionName());
    out.pinned = model_->IsActionPinned(id);
    out.enabled = contents && action->IsEnabled(contents);
    // HasOptionsPage() reads the extension without a null check.
    const extensions::Extension* extension =
        extensions::ExtensionRegistry::Get(browser_->GetProfile())
            ->enabled_extensions()
            .GetByID(id);
    out.has_options =
        extension && extensions::OptionsPageInfo::HasOptionsPage(extension);
    DescribeSiteAccess(extension, contents, out);
    const ui::ImageModel image = GetIcon(action, contents);
    if (!image.IsEmpty() && colors) {
      const gfx::ImageSkia skia = image.Rasterize(colors);
      if (!skia.isNull()) {
        out.icon = webui::GetBitmapDataUrl(
            skia.GetRepresentation(kIconScale).GetBitmap());
      }
    }
    list.push_back(std::move(out));
  }
  return list;
}

std::vector<LoaferExtensionsBridge::Action> LoaferExtensionsBridge::List() {
  if (!model_) {
    return {};
  }
  std::vector<Action> list = Describe(std::vector<std::string>(
      model_->action_ids().begin(), model_->action_ids().end()));
  // By name, as Chrome's extensions menu lists them.
  UErrorCode error = U_ZERO_ERROR;
  std::unique_ptr<icu::Collator> collator(icu::Collator::createInstance(error));
  std::ranges::sort(list, [&](const Action& a, const Action& b) {
    if (!collator || U_FAILURE(error)) {
      return a.name < b.name;
    }
    return base::i18n::CompareString16WithCollator(
               *collator, base::UTF8ToUTF16(a.name),
               base::UTF8ToUTF16(b.name)) == UCOL_LESS;
  });
  return list;
}

std::vector<LoaferExtensionsBridge::Action>
LoaferExtensionsBridge::PinnedList() {
  return model_ ? Describe(model_->pinned_action_ids())
                : std::vector<Action>();
}

void LoaferExtensionsBridge::Run(
    const std::string& id,
    const gfx::Rect& anchor_in_screen,
    ToolbarActionViewModel::InvocationSource source) {
  ExtensionsContainer* container = Container();
  ToolbarActionViewModel* action =
      container ? container->GetActionForId(id) : nullptr;
  TabStripModel* tabs = browser_->GetTabStripModel();
  content::WebContents* contents = tabs ? tabs->GetActiveWebContents() : nullptr;
  // One that can't run here would fall back to its context menu, which
  // hangs from its hidden toolbar button.
  if (!action || !contents || !action->IsEnabled(contents)) {
    return;
  }
  PlaceAnchor(anchor_in_screen.IsEmpty() ? SearchBarInScreen()
                                         : anchor_in_screen);
  placed_for_run_ = base::TimeTicks::Now();
  action->ExecuteUserAction(source);
}

void LoaferExtensionsBridge::SetPinned(const std::string& id, bool pinned) {
  if (model_ && model_->HasAction(id) && !model_->IsActionForcePinned(id)) {
    model_->SetActionVisibility(id, pinned);
  }
}

content::WebContents* LoaferExtensionsBridge::ActiveContents() {
  TabStripModel* tabs = browser_->GetTabStripModel();
  return tabs ? tabs->GetActiveWebContents() : nullptr;
}

const extensions::Extension* LoaferExtensionsBridge::EnabledExtension(
    const std::string& id) {
  return extensions::ExtensionRegistry::Get(browser_->GetProfile())
      ->enabled_extensions()
      .GetByID(id);
}

bool LoaferExtensionsBridge::ReloadRequired(content::WebContents* contents) {
  auto* helper =
      contents ? extensions::TabHelper::FromWebContents(contents) : nullptr;
  return helper && helper->IsReloadRequired();
}

bool LoaferExtensionsBridge::SetSiteAccess(const std::string& id,
                                           const std::string& name) {
  content::WebContents* contents = ActiveContents();
  const extensions::Extension* extension = EnabledExtension(id);
  const std::optional<UserSiteAccess> access = AccessFromName(name);
  if (!contents || !extension || !access || !model_) {
    return false;
  }
  const GURL url = contents->GetLastCommittedURL();
  Profile* profile = browser_->GetProfile();
  auto* permissions = extensions::PermissionsManager::Get(profile);
  // UpdateSiteAccess() CHECKs these; a stale panel mustn't take the browser
  // down.
  if (!url.SchemeIsHTTPOrHTTPS() || model_->IsRestrictedUrl(url) ||
      !permissions || !CanCustomize(profile, *extension, url) ||
      !permissions->CanUserSelectSiteAccess(*extension, url, *access)) {
    return false;
  }
  extensions::SitePermissionsHelper(profile).UpdateSiteAccess(
      *extension, contents, *access,
      contents->GetPrimaryMainFrame()->GetLastCommittedOrigin());
  Changed();
  return ReloadRequired(contents);
}

bool LoaferExtensionsBridge::AllowAccess(const std::string& id) {
  content::WebContents* contents = ActiveContents();
  const extensions::Extension* extension = EnabledExtension(id);
  if (!contents || !extension || !model_) {
    return false;
  }
  const GURL url = contents->GetLastCommittedURL();
  Profile* profile = browser_->GetProfile();
  auto* permissions = extensions::PermissionsManager::Get(profile);
  if (!url.SchemeIsHTTPOrHTTPS() || model_->IsRestrictedUrl(url) ||
      !permissions) {
    return false;
  }
  // As the menu's Allow (ExtensionsMenuViewModel::GrantSiteAccess): the site
  // for good where that can be chosen, else this once, on this tab.
  if (CanCustomize(profile, *extension, url) &&
      permissions->CanUserSelectSiteAccess(*extension, url,
                                           UserSiteAccess::kOnSite)) {
    return SetSiteAccess(id, "on_site");
  }
  if (auto* runner =
          extensions::ExtensionActionRunner::GetForWebContents(contents)) {
    runner->GrantTabPermissions({extension}, base::DoNothing());
  }
  Changed();
  return ReloadRequired(contents);
}

void LoaferExtensionsBridge::DismissRequest(const std::string& id) {
  content::WebContents* contents = ActiveContents();
  auto* permissions =
      extensions::PermissionsManager::Get(browser_->GetProfile());
  if (!contents || !permissions) {
    return;
  }
  const int tab_id = extensions::ExtensionTabUtil::GetTabId(contents);
  if (permissions->HasActiveHostAccessRequest(tab_id, id)) {
    permissions->UserDismissedHostAccessRequest(contents, tab_id, id);
  }
  Changed();
}

void LoaferExtensionsBridge::OnUserPermissionsSettingsChanged(
    const extensions::PermissionsManager::UserPermissionsSettings& settings) {
  Changed();
}
void LoaferExtensionsBridge::OnHostAccessRequestAdded(
    const extensions::ExtensionId& extension_id,
    int tab_id) {
  Changed();
}
void LoaferExtensionsBridge::OnHostAccessRequestUpdated(
    const extensions::ExtensionId& extension_id,
    int tab_id) {
  Changed();
}
void LoaferExtensionsBridge::OnHostAccessRequestRemoved(
    const extensions::ExtensionId& extension_id,
    int tab_id) {
  Changed();
}
void LoaferExtensionsBridge::OnHostAccessRequestsCleared(int tab_id) {
  Changed();
}
void LoaferExtensionsBridge::OnHostAccessRequestDismissedByUser(
    const extensions::ExtensionId& extension_id,
    const url::Origin& origin) {
  Changed();
}
void LoaferExtensionsBridge::OnPermissionsManagerShutdown() {
  permissions_observation_.Reset();
}

void LoaferExtensionsBridge::Manage(const std::string& id) {
  // Loafer's own Extensions page, in the Settings window (LOAF-193), on the
  // extension's details if there is one.
  LoaferSettingsWindow::Show(browser_,
                             id.empty() ? "extensions" : "extensions/" + id);
}

void LoaferExtensionsBridge::OpenOptions(const std::string& id) {
  const extensions::Extension* extension =
      extensions::ExtensionRegistry::Get(browser_->GetProfile())
          ->enabled_extensions()
          .GetByID(id);
  if (extension && extensions::OptionsPageInfo::HasOptionsPage(extension)) {
    extensions::ExtensionTabUtil::OpenOptionsPage(extension, browser_);
  }
}

void LoaferExtensionsBridge::SetSearchBar(content::WebContents* sidebar,
                                          const gfx::Rect& in_page) {
  sidebar_ = sidebar ? sidebar->GetWeakPtr() : nullptr;
  search_bar_ = in_page;
}

gfx::Rect LoaferExtensionsBridge::SearchBarInScreen() {
  BrowserView* view = GetBrowserView();
  if (content::WebContents* sidebar = sidebar_.get();
      sidebar && !search_bar_.IsEmpty()) {
    // The sidebar page is drawn at 100%: a CSS pixel is a DIP.
    gfx::Rect r = search_bar_;
    r.Offset(sidebar->GetContainerBounds().OffsetFromOrigin());
    // Only where the search bar is on screen: docked, or in the peek's card
    // once it's out. Hidden, the page is parked left of the window (LOAF-207)
    // with its search bar, and a popup hung from there opened off the
    // window -- off the screen with the window at its left edge (LOAF-414).
    if (!view || view->GetBoundsInScreen().Contains(r)) {
      return r;
    }
    // Then on the page, as a permission prompt is with the sidebar hidden
    // (PromptAnchorFor): its top-left corner, inset as a menu is.
    if (views::View* contents = view->contents_container()) {
      constexpr int kInset = 12;
      gfx::Point corner = contents->GetBoundsInScreen().origin();
      corner.Offset(kInset, kInset);
      return gfx::Rect(corner, gfx::Size(1, 1));
    }
  }
  // No search bar known: the page area's top-left corner.
  views::View* contents = view ? view->contents_container() : nullptr;
  if (contents) {
    return gfx::Rect(contents->GetBoundsInScreen().origin(), gfx::Size(1, 1));
  }
  return gfx::Rect();
}

views::View* LoaferExtensionsBridge::EnsureAnchor() {
  BrowserView* view = GetBrowserView();
  if (!view) {
    return nullptr;
  }
  if (!anchor_.view()) {
    // Never painted, never focused or hit, not read out: only a place.
    auto anchor = std::make_unique<views::View>();
    anchor->SetCanProcessEventsWithinSubtree(false);
    anchor->SetFocusBehavior(views::View::FocusBehavior::NEVER);
    anchor->GetViewAccessibility().SetIsIgnored(true);
    anchor_.SetView(view->AddChildView(std::move(anchor)));
  }
  return anchor_.view();
}

views::View* LoaferExtensionsBridge::Anchor() {
  // A popup not from a Run() here -- the extension's own openPopup(), or
  // its keyboard shortcut -- hangs at the search bar.
  if (base::TimeTicks::Now() - placed_for_run_ > kRunAnchorWindow) {
    PlaceAnchor(SearchBarInScreen());
  }
  return EnsureAnchor();
}

void LoaferExtensionsBridge::PlaceAnchor(const gfx::Rect& in_screen) {
  views::View* anchor = EnsureAnchor();
  if (!anchor) {
    return;
  }
  gfx::Point origin = in_screen.origin();
  views::View::ConvertPointFromScreen(anchor->parent(), &origin);
  anchor->SetBoundsRect(gfx::Rect(origin, in_screen.size()));
}

base::CallbackListSubscription LoaferExtensionsBridge::AddChangedCallback(
    base::RepeatingClosure callback) {
  WatchIcons();
  return changed_.Add(std::move(callback));
}

void LoaferExtensionsBridge::WatchIcons() {
  icon_subscriptions_.clear();
  ExtensionsContainer* container = Container();
  if (!model_ || !container) {
    return;
  }
  for (const ToolbarActionsModel::ActionId& id : model_->action_ids()) {
    if (ToolbarActionViewModel* action = container->GetActionForId(id)) {
      icon_subscriptions_.push_back(action->RegisterIconUpdateObserver(
          base::BindRepeating(&LoaferExtensionsBridge::Changed,
                              weak_factory_.GetWeakPtr())));
    }
  }
}

void LoaferExtensionsBridge::Changed() {
  if (change_posted_) {
    return;
  }
  change_posted_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferExtensionsBridge::NotifyChanged,
                                weak_factory_.GetWeakPtr()));
}

void LoaferExtensionsBridge::NotifyChanged() {
  change_posted_ = false;
  // An extension held back from the page on screen, or asking for it: the
  // prompt under the search bar, once per page (LOAF-94).
  wants_access_ = false;
  if (content::WebContents* contents = ActiveContents()) {
    for (const Action& action : List()) {
      if (!action.wants_access) {
        continue;
      }
      wants_access_ = true;
      if (const extensions::Extension* extension = EnabledExtension(action.id)) {
        loafer::MaybeAskExtensionAccess(contents, *extension);
      }
    }
  }
  changed_.Notify();
}

void LoaferExtensionsBridge::OnToolbarActionAdded(
    const ToolbarActionsModel::ActionId& id) {
  // The toolbar makes its model for the new action as this runs; watch its
  // icon once it has.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferExtensionsBridge::WatchIcons,
                                weak_factory_.GetWeakPtr()));
  Changed();
}

void LoaferExtensionsBridge::OnToolbarActionRemoved(
    const ToolbarActionsModel::ActionId& id) {
  WatchIcons();
  Changed();
}

void LoaferExtensionsBridge::OnToolbarActionUpdated(
    const ToolbarActionsModel::ActionId& id) {
  Changed();
}

void LoaferExtensionsBridge::OnToolbarModelInitialized() {
  WatchIcons();
  Changed();
}

void LoaferExtensionsBridge::OnToolbarPinnedActionsChanged() {
  Changed();
}

void LoaferExtensionsBridge::OnToolbarActionsModelShutdown() {
  model_observation_.Reset();
  model_ = nullptr;
  icon_subscriptions_.clear();
}

void LoaferExtensionsBridge::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  // Icons, badges and whether each can run are per tab.
  if (selection.active_tab_changed()) {
    Changed();
  }
}

void LoaferExtensionsBridge::OnTabChangedAt(tabs::TabInterface* tab,
                                            TabChangeType change_type) {
  // A navigation: whether each can run may have changed.
  if (tab && tab->IsActivated()) {
    Changed();
  }
}
