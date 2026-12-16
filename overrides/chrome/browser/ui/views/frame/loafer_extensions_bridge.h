// Extensions without Chromium's toolbar (LOAF-87). Loafer hides the native
// toolbar, and with it the extension buttons and the puzzle menu; the
// sidebar's search bar and the site-controls panel take their place. This is
// what both use: the extensions, their icons (badges drawn in, as Chrome
// draws them) and pins, and running one -- through the hidden toolbar's own
// action models, so popups, commands and pins are Chromium's.
//
// Popups: Chromium anchors an extension's popup to its toolbar button,
// which is not drawn here. ExtensionsToolbarDesktop asks AnchorFor() first
// (a gen-shell.py edit), and gets an unpainted view placed over what was
// clicked -- or over the search bar, for a popup the extension or a
// shortcut opened.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_EXTENSIONS_BRIDGE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_EXTENSIONS_BRIDGE_H_

#include <optional>
#include <string>
#include <vector>

#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "chrome/browser/ui/toolbar/toolbar_action_view_model.h"
#include "chrome/browser/ui/toolbar/toolbar_actions_model.h"
#include "extensions/browser/permissions_manager.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/view_tracker.h"

class BrowserView;
class BrowserWindowInterface;
class ExtensionsContainer;

namespace content {
class WebContents;
}

namespace views {
class View;
}

class LoaferExtensionsBridge : public ToolbarActionsModel::Observer,
                               public TabStripModelObserver,
                               public extensions::PermissionsManager::Observer {
 public:
  struct Action {
    std::string id;
    std::string name;
    // The icon, badge included, as a PNG data URL at 2x.
    std::string icon;
    bool pinned = false;
    // Whether it can run on the active tab; one that can't is shown dimmed
    // and not run (Chrome would fall back to its menu, on a hidden button).
    bool enabled = false;
    // It declares an options page (options_page or options_ui), as Chrome's
    // own extension menu asks before offering Options (LOAF-96).
    bool has_options = false;
    // Its access to the active tab's site (LOAF-94), as Chrome's extensions
    // menu shows it: "none" (it wants nothing here), "on_click", "on_site"
    // or "all_sites"; empty where nothing is shown -- no web page, or one
    // no extension may touch (chrome://).
    std::string access;
    // What the user may choose here, of on_click, on_site and all_sites, as
    // Chrome allows; none when it can't be changed (policy, enterprise).
    std::vector<std::string> access_options;
    // It asked for this site (a host access request) or its scripts were
    // held back: Allow grants it. A request can also be dismissed.
    bool wants_access = false;
    bool can_dismiss = false;
  };

  explicit LoaferExtensionsBridge(BrowserWindowInterface* browser);
  LoaferExtensionsBridge(const LoaferExtensionsBridge&) = delete;
  LoaferExtensionsBridge& operator=(const LoaferExtensionsBridge&) = delete;
  ~LoaferExtensionsBridge() override;

  static LoaferExtensionsBridge* ForBrowser(BrowserWindowInterface* browser);
  // Where an extension popup hangs while the native toolbar is hidden; null
  // when it is shown (Chromium's own buttons are there) or there is no
  // bridge.
  static views::View* AnchorFor(BrowserWindowInterface* browser);
  // Where a site's prompts open while the native toolbar is hidden
  // (LOAF-131): permission prompts and the other bubbles Chromium hangs off
  // the padlock. The search bar, which holds the site's controls, with the
  // sidebar docked; with it hidden, a point just inside the page's top-left
  // corner, on the page's card. Nullopt when neither is known.
  static std::optional<gfx::Rect> PromptAnchorFor(
      BrowserWindowInterface* browser);

  // Every extension with an action, by name, as Chrome's extensions menu
  // lists them.
  std::vector<Action> List();
  // The pinned ones, in Chromium's pinned order (the search bar's).
  std::vector<Action> PinnedList();
  // As a click on its toolbar button, or on its extensions-menu entry: its
  // popup, or its click. |anchor_in_screen| is what was clicked; empty for
  // the search bar.
  void Run(const std::string& id,
           const gfx::Rect& anchor_in_screen,
           ToolbarActionViewModel::InvocationSource source);
  // Chromium's own pinned list: it lasts, and loafer://extensions shows it.
  void SetPinned(const std::string& id, bool pinned);
  // loafer://extensions, at |id| if given.
  void Manage(const std::string& id);
  // Its access to the active tab's site (LOAF-94): "on_click", "on_site" or
  // "all_sites". Checked as Chrome's menu checks it first -- Chromium's own
  // call CHECKs -- and ignored when not allowed. Returns whether the page
  // now needs a reload for it to take effect.
  bool SetSiteAccess(const std::string& id, const std::string& access);
  // Grants what it asked for or was held back from on this site, as the
  // menu's "Allow"; returns whether the page needs a reload.
  bool AllowAccess(const std::string& id);
  // Dismisses its request for this site.
  void DismissRequest(const std::string& id);
  // Some extension wants the page on screen and isn't told Never there: the
  // dot on the site-controls button (LOAF-94). As of the last change.
  bool wants_access() const { return wants_access_; }
  // Its options page, opened as Chrome opens it: in a tab, or embedded in
  // loafer://extensions for an options_ui that isn't open_in_tab.
  void OpenOptions(const std::string& id);
  // The sidebar's search bar, in its page's coordinates; the default anchor.
  void SetSearchBar(content::WebContents* sidebar, const gfx::Rect& in_page);

  // Runs when anything listed changed: extensions, pins, icons and badges,
  // or the tab they are for. Coalesced.
  base::CallbackListSubscription AddChangedCallback(
      base::RepeatingClosure callback);

  // ToolbarActionsModel::Observer:
  void OnToolbarActionAdded(const ToolbarActionsModel::ActionId& id) override;
  void OnToolbarActionRemoved(const ToolbarActionsModel::ActionId& id) override;
  void OnToolbarActionUpdated(const ToolbarActionsModel::ActionId& id) override;
  void OnToolbarModelInitialized() override;
  void OnToolbarPinnedActionsChanged() override;
  void OnToolbarActionsModelShutdown() override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;
  void OnTabChangedAt(tabs::TabInterface* tab,
                      TabChangeType change_type) override;

  // extensions::PermissionsManager::Observer: access and requests changed.
  void OnUserPermissionsSettingsChanged(
      const extensions::PermissionsManager::UserPermissionsSettings& settings)
      override;
  void OnHostAccessRequestAdded(const extensions::ExtensionId& extension_id,
                                int tab_id) override;
  void OnHostAccessRequestUpdated(const extensions::ExtensionId& extension_id,
                                  int tab_id) override;
  void OnHostAccessRequestRemoved(const extensions::ExtensionId& extension_id,
                                  int tab_id) override;
  void OnHostAccessRequestsCleared(int tab_id) override;
  void OnHostAccessRequestDismissedByUser(
      const extensions::ExtensionId& extension_id,
      const url::Origin& origin) override;
  void OnPermissionsManagerShutdown() override;

 private:
  // The active tab, and the enabled extension |id|, for site access.
  content::WebContents* ActiveContents();
  const extensions::Extension* EnabledExtension(const std::string& id);
  bool ReloadRequired(content::WebContents* contents);
  BrowserView* GetBrowserView();
  // |ids|' actions, in that order; those without a model yet left out.
  std::vector<Action> Describe(const std::vector<std::string>& ids);
  void DescribeSiteAccess(const extensions::Extension* extension,
                          content::WebContents* contents,
                          Action& out);
  ExtensionsContainer* Container();
  views::View* EnsureAnchor();
  views::View* Anchor();
  void PlaceAnchor(const gfx::Rect& in_screen);
  gfx::Rect SearchBarInScreen();
  void Changed();
  void NotifyChanged();
  // Icons load and change on their own; one subscription per action.
  void WatchIcons();

  raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<ToolbarActionsModel> model_;
  base::ScopedObservation<ToolbarActionsModel, ToolbarActionsModel::Observer>
      model_observation_{this};
  base::ScopedObservation<extensions::PermissionsManager,
                          extensions::PermissionsManager::Observer>
      permissions_observation_{this};
  // The anchor view, owned by the BrowserView once made.
  views::ViewTracker anchor_;
  // A Run() placed the anchor over what was clicked: the popup that follows
  // uses it. Past this, a popup opened otherwise hangs at the search bar.
  base::TimeTicks placed_for_run_;
  base::WeakPtr<content::WebContents> sidebar_;
  gfx::Rect search_bar_;
  base::RepeatingClosureList changed_;
  std::vector<base::CallbackListSubscription> icon_subscriptions_;
  bool change_posted_ = false;
  bool wants_access_ = false;
  base::WeakPtrFactory<LoaferExtensionsBridge> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_EXTENSIONS_BRIDGE_H_
