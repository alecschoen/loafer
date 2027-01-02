#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_PAGE_HANDLER_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>

#include "base/callback_list.h"
#include "base/containers/flat_set.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/scoped_observation.h"
#include "build/build_config.h"
#include "chrome/browser/ui/loafer/shell/reader.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar.mojom.h"
#include "components/prefs/pref_change_registrar.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/vector2d.h"
#include "ui/gfx/image/image_skia.h"
#include "url/gurl.h"

class BrowserView;
namespace views {
class View;
class Widget;
}
class BrowserWindowInterface;
#if BUILDFLAG(IS_WIN)
class LoaferDragGhostWindow;
#endif
class LoaferDownloadsBridge;
class LoaferMediaBridge;
class LoaferExtensionsBridge;
class LoaferSiteControlsHost;
class TabStripModel;

namespace content {
class WebContents;
}

// Browser side of the sidebar's Mojo pipe. One per sidebar page (per window).
// Observes the window's TabStripModel and the profile's SpacesService and
// pushes full snapshots; the page never asks.
class LoaferSidebarPageHandler : public loafer_sidebar::mojom::PageHandler,
                                 public TabStripModelObserver,
                                 public loafer::SpacesService::Observer {
 public:
  LoaferSidebarPageHandler(
      mojo::PendingReceiver<loafer_sidebar::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_sidebar::mojom::Page> page,
      BrowserWindowInterface* browser,
      content::WebContents* sidebar_contents);
  LoaferSidebarPageHandler(const LoaferSidebarPageHandler&) = delete;
  LoaferSidebarPageHandler& operator=(const LoaferSidebarPageHandler&) = delete;
  ~LoaferSidebarPageHandler() override;

  // loafer_sidebar::mojom::PageHandler:
  void ActivateTab(int32_t tab_id) override;
  void MediaAction(int32_t tab_id, const std::string& action) override;
  void MediaSeekTo(int32_t tab_id, double seconds) override;
  void ShowMediaTab(int32_t tab_id) override;
  void CloseTab(int32_t tab_id) override;
  void SetTabMuted(int32_t tab_id, bool muted) override;
  void AnswerClosedTab(int32_t tab_id, bool keep) override;
  void SetKeepLoaded(int32_t tab_id, bool keep) override;
  void Unload(loafer_sidebar::mojom::UnloadScope scope,
              int32_t tab_id,
              int32_t space_id) override;
  void NewTab() override;
  void SetTabPinned(int32_t tab_id, bool pinned) override;
  void MoveTab(int32_t tab_id, int32_t to_index) override;
  void DropTab(int32_t tab_id, bool pinned, int32_t index_in_section) override;
  void FocusOmnibox() override;
  void SwitchSpace(int32_t space_id) override;
  void CreateSpace(const std::string& name,
                   const std::string& emoji,
                   const std::string& color,
                   const std::string& color2,
                   const std::string& text,
                   const std::string& theme,
                   const std::string& look) override;
  void RenameSpace(int32_t space_id, const std::string& name) override;
  void SetSpaceEmoji(int32_t space_id, const std::string& emoji) override;
  void SetSpaceColor(int32_t space_id,
                     const std::string& color,
                     const std::string& color2) override;
  void SetSpaceText(int32_t space_id, const std::string& text) override;
  void SetSpaceTheme(int32_t space_id,
                     const std::string& theme,
                     const std::string& look) override;
  void PreviewSpaceColor(const std::string& color,
                         const std::string& color2,
                         const std::string& look,
                         loafer_sidebar::mojom::PatternBlendPtr blend) override;
  void EndSpacePreview() override;
  void DeleteSpace(int32_t space_id) override;
  void ReorderSpace(int32_t space_id, int32_t index) override;
  void MoveTabToSpace(int32_t tab_id,
                      int32_t space_id,
                      bool whole_split) override;
  void MoveTabToSpaceAnyway(int32_t tab_id,
                            int32_t space_id,
                            bool whole_split) override;
  void UndoReopen() override;
  void CreateSpaceProfile(const std::string& name,
                          CreateSpaceProfileCallback callback) override;
  void RenameSpaceProfile(int32_t profile_id, const std::string& name) override;
  void DeleteSpaceProfile(int32_t profile_id) override;
  void SetSpaceProfile(int32_t space_id,
                       int32_t profile_id,
                       bool reopen_now) override;
  void ReverseSplit(int32_t tab_id) override;
  void SetSplitLayout(int32_t tab_id, bool stacked) override;
  void Unsplit(int32_t tab_id) override;
  void CreateFolder(int32_t space_id,
                    const std::string& name,
                    int32_t parent_id,
                    int32_t index) override;
  void MoveFolder(int32_t space_id,
                  int32_t folder_id,
                  int32_t parent_id,
                  int32_t index) override;
  void RenameFolder(int32_t space_id,
                    int32_t folder_id,
                    const std::string& name) override;
  void SetFolderCollapsed(int32_t space_id,
                          int32_t folder_id,
                          bool collapsed) override;
  void SetFolderColor(int32_t space_id,
                      int32_t folder_id,
                      const std::string& color) override;
  void DeleteFolder(int32_t space_id, int32_t folder_id) override;
  void PinTab(int32_t space_id,
              int32_t tab_id,
              int32_t folder_id,
              int32_t position) override;
  void RemovePin(int32_t space_id, int32_t index) override;
  void UnpinToToday(int32_t space_id,
                    int32_t index,
                    int32_t today_index) override;
  void MovePin(int32_t space_id,
               int32_t pin_id,
               int32_t folder_id,
               int32_t index) override;
  void OpenPin(int32_t space_id, int32_t index) override;
  void ResetPin(int32_t space_id, int32_t index) override;
  void SeparatePin(int32_t space_id, int32_t index) override;
  void DuplicateTab(int32_t tab_id) override;
  void DuplicatePin(int32_t space_id, int32_t index) override;
  void UndoRemove(UndoRemoveCallback callback) override;
  void CaptureDragRow(int32_t x,
                      int32_t y,
                      int32_t width,
                      int32_t height,
                      uint32_t card,
                      int32_t radius,
                      CaptureDragRowCallback callback) override;
  void DragGhostMoved(int32_t x, int32_t y, bool visible) override;
  void DragGhostEnded() override;
  void StartTabDrag(int32_t tab_id,
                    int32_t grab_x,
                    int32_t grab_y,
                    StartTabDragCallback callback) override;
  void StartPinDrag(int32_t space_id,
                    int32_t index,
                    int32_t grab_x,
                    int32_t grab_y,
                    StartPinDragCallback callback) override;
  void EndTabDrag() override;
  void DragOverPage(int32_t x,
                    int32_t y,
                    DragOverPageCallback callback) override;
  void DropOnPage() override;
  void TearOutTab(int32_t tab_id) override;
  void TearOutPin(int32_t space_id, int32_t index) override;
  void AcceptDraggedTab(int32_t index,
                        AcceptDraggedTabCallback callback) override;
  void AcceptDraggedTabAsPin(int32_t folder_id,
                             int32_t index,
                             AcceptDraggedTabAsPinCallback callback) override;
  void SetPinUrl(int32_t space_id,
                 int32_t pin_id,
                 const std::string& text,
                 SetPinUrlCallback callback) override;
  void PinCurrentPage(int32_t space_id,
                      int32_t pin_id,
                      PinCurrentPageCallback callback) override;
  void RenamePin(int32_t space_id,
                 int32_t pin_id,
                 const std::string& name) override;
  void RenameTab(int32_t tab_id, const std::string& name) override;
  void SetLook(const base::flat_map<std::string, std::string>& look) override;
  void AddFavorite(const GURL& url, const std::string& title) override;
  void RemoveFavorite(int32_t index) override;
  void MoveFavorite(int32_t from, int32_t to) override;
  void OpenFavorite(int32_t index) override;
  void SetArchiveHours(int32_t hours) override;
  void RunCommand(loafer_sidebar::mojom::FooterCommand command) override;
  void OpenWhatsNew(bool update) override;
  void PrepareWhatsNew() override;
  void RestartToUpdate() override;
  void DismissUpdate() override;
  void GetRevokedPermissionSites(GetRevokedPermissionSitesCallback callback) override;
  void OpenSettings(const std::string& route) override;
  void GoBack() override;
  void GoForward() override;
  void Reload() override;
  void Stop() override;
  void SetMenuOverhang(int32_t px) override;
  void SetScrollbarShown(bool shown) override;
  void SetMenuShapes(const std::vector<int32_t>& rects, int32_t radius) override;
  void MovePinToSpace(int32_t from_space,
                      int32_t pin_id,
                      int32_t to_space,
                      int32_t folder_id,
                      int32_t index,
                      bool to_today) override;
  void DropLink(const GURL& url,
                const std::string& title,
                bool pin,
                int32_t folder_id,
                int32_t index) override;
  void DownloadsShown() override;
  void RunDownloadAction(
      uint32_t id,
      loafer_sidebar::mojom::DownloadAction action) override;
  void ClearDownloads() override;
  void DragDownload(uint32_t id) override;
  void OpenHistoryPage(const std::string& text) override;
  void GetMenuKeys(GetMenuKeysCallback callback) override;
  void Zoom(int32_t step, ZoomCallback callback) override;
  // Ctrl+J (LOAF-83), from the browser.
  void ToggleDownloads();
  // The quick start's ring (LOAF-181), from the browser.
  void Highlight(const std::string& part);
  void ClearSpaceTabs(int32_t space_id) override;
  void ToggleReader() override;
  void ToggleSiteControls(
      int32_t x,
      int32_t y,
      int32_t width,
      int32_t height,
      const base::flat_map<std::string, std::string>& look) override;
  void SetSearchBarBounds(int32_t x,
                          int32_t y,
                          int32_t width,
                          int32_t height) override;
  void RunExtension(const std::string& id,
                    int32_t x,
                    int32_t y,
                    int32_t width,
                    int32_t height) override;
  void SetExtensionPinned(const std::string& id, bool pinned) override;
  void ManageExtension(const std::string& id) override;
  void OpenExtensionOptions(const std::string& id) override;
  void SetPeekState(bool pointer_inside, bool hold) override;
  void PeekOut() override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;
  void OnTabChangedAt(tabs::TabInterface* tab,
                      TabChangeType change_type) override;

  // loafer::SpacesService::Observer:
  void OnSpacesChanged() override;
  void OnActiveSpaceChanged(int32_t window_id, int32_t space_id) override;
  void OnTabSpaceChanged(content::WebContents* contents) override;
  void OnListedTabsChanged() override;
  void OnTabReopened(content::WebContents* fresh, int32_t space_id) override;
  void OnFavoritesChanged(int32_t profile_id) override;

 private:
  // What's new (LOAF-279): the card, once a run, on the first normal
  // window's sidebar, when the run brought something new.
  void MaybeShowWhatsNew();
  TabStripModel* tab_strip_model();
  loafer::SpacesService* spaces();
  int32_t window_id() const;
  int IndexOfTabId(int32_t tab_id);
  // A tab of the windows this sidebar lists (LOAF-129), by its handle, or a
  // pin's tab among them; null if none.
  content::WebContents* FindTab(int32_t tab_id);
  content::WebContents* FindPinTab(int32_t pin_id);
  // Moves |contents| into this window if it lives in another; its index
  // here, or kNoTab.
  int BringHere(content::WebContents* contents);
  void PushTabs();
  void PushSpaces();
  // The search bar's pinned extensions (LOAF-87).
  void PushPinnedExtensions();
  // Its book, for the tab on screen (LOAF-600); only when it changes.
  void PushReader();
  void PushFavorites();
  // The profile whose favourites this window shows: its space's (LOAF-380).
  int32_t FavoritesProfile();
  // ...pushed again when that changes the list, after a space switch or a
  // space given another profile.
  void PushFavoritesIfMoved();
  // The browser view, and a point of this page in its coordinates.
  BrowserView* browser_view();
  std::optional<gfx::Point> ToBrowserView(const gfx::Point& page_point);
  // The view this sidebar's page is drawn in.
  views::View* SidebarView();
  // The drag set up by StartTabDrag / StartPinDrag, as the desktop's drag
  // when the platform has one (LOAF-125); |os_drag| is whether it does.
  bool BeginTabDrag(content::WebContents* contents,
                    int32_t space_id,
                    int32_t pin_index,
                    const gfx::Vector2d& grab);
  void RunOsDrag(const gfx::Vector2d& grab);
  // The drag's end, once a sidebar it was dropped on has had the time to
  // take it (kDropSettle).
  void FinishOsDrag();
  // Over this window's page while a tab drag is on: the catcher that takes a
  // drop there, so it isn't taken for a drop outside every window.
  void ShowDropCatcher(bool show);
  static constexpr base::TimeDelta kDropSettle = base::Milliseconds(400);
  // Tells every sidebar a tab drag is on or over.
  static void BroadcastTabDrag(bool active);
  // A tab (or a closed pin's page) in a new window, from here (LOAF-123).
  void TearOut(content::WebContents* contents, int32_t space_id, int32_t pin_id,
               const GURL& url);
  // A new window for a tab or pin dragged out (LOAF-124): with its own
  // space, and not saved in the session. Not shown yet.
  BrowserWindowInterface* NewBreakoutWindow();
  // The dragged tab, moved into this window if it is in another, or a
  // dragged closed pin's page opened here. Null if there is none.
  content::WebContents* BringDraggedTabHere();
  // Whether the drag going on was dropped on a sidebar already.
  static bool DragTaken();

 public:
  // Split view by dragging (LOAF-112), for the page's drop catcher too. The
  // drag going on, at |screen_point|: shows Chromium's drop target at the
  // edge of this window's page the point is near, if the dragged tab or pin
  // can split with the page on screen, or hides it. Whether it shows.
  bool UpdateSplitDrop(const gfx::Point& screen_point);
  // Let go: with the drop target showing, the dragged tab or pin joins the
  // page on screen as a split, on its side. Whether it did.
  bool DropSplit();
  void HideSplitDrop();

 private:
  // A split on screen: the drop replaces the half under the pointer
  // (LOAF-114), which the page's drop catcher marks.
  bool UpdateReplaceDrop(const gfx::Point& screen_point);
  bool DropReplace();
  // The dragged tab, or a dragged closed pin's page opened here as its tab,
  // to go into a split.
  content::WebContents* DraggedTabHereForSplit();
  base::WeakPtr<content::WebContents> replace_half_;

 public:

 private:
  // Makes |contents| a new pin of |space_id|, at |position| among
  // |folder_id|'s pins and folders, and its tab.
  void PinContents(int32_t space_id,
                   content::WebContents* contents,
                   int32_t folder_id,
                   int32_t position);
  // The row the last press captured, for the drag image (LOAF-122, 125).
  gfx::ImageSkia drag_row_;
  std::unique_ptr<views::Widget> drop_catcher_;
  SkColor drag_card_ = SK_ColorTRANSPARENT;
  int drag_radius_ = 0;
  // While the desktop's drag runs: its picture of the row, lifting on from
  // the ghost over the window (LOAF-351).
  class OsDragGhost;
  std::unique_ptr<OsDragGhost> os_drag_ghost_;
#if BUILDFLAG(IS_WIN)
  // On Windows, in place of a picture: the card in its own window (LOAF-683).
  std::unique_ptr<LoaferDragGhostWindow> drag_window_;
#endif
  // Watches the sidebar page's wheel events for fingers coming down on the
  // touchpad again, which ends the lock after a swipe (LOAF-500).
  class SwipeFingers;
  std::unique_ptr<SwipeFingers> swipe_fingers_;

  mojo::Receiver<loafer_sidebar::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_sidebar::mojom::Page> page_;
  // The person's own themes, for the page (LOAF-592).
  base::CallbackListSubscription own_themes_;
  // The reader view's state in any tab (LOAF-600), and the last one sent.
  base::CallbackListSubscription reader_changed_;
  std::optional<loafer::reader::State> reader_;
  raw_ptr<BrowserWindowInterface> browser_;
  // A private window's sidebar (LOAF-140): every call that would save --
  // pins, folders, favourites, the spaces, their settings -- is refused
  // here, whatever the page sends. Its tabs live and die with the window.
  const bool private_;
  // A private window's bar has opened by itself, once (2026-10-15).
  bool opened_private_bar_ = false;
  // This sidebar's own page, whose position places the site-controls panel.
  raw_ptr<content::WebContents> sidebar_contents_;
  // The site-controls panel (LOAF-13), made on first use.
  std::unique_ptr<LoaferSiteControlsHost> site_controls_;
  // The window's extensions, for the site-controls panel now and the
  // search bar's pinned icons (LOAF-87); one per window, as this is.
  std::unique_ptr<LoaferExtensionsBridge> extensions_;
  base::CallbackListSubscription extensions_changed_;
  // Loafer's own update ready, or its card put away (LOAF-498).
  base::CallbackListSubscription update_changed_;
  // The profile's downloads, for the downloads sheet (LOAF-83).
  std::unique_ptr<LoaferDownloadsBridge> downloads_;
  // What is playing (LOAF-206).
  std::unique_ptr<LoaferMediaBridge> media_;
  // "Bring it back" in the page (LOAF-389): the tabs with their video out
  // in picture-in-picture, from the players, and the colours the page last
  // reported. A tab newly out gets the pill, one back in loses it.
  void UpdatePipBringBack(base::flat_set<int32_t> out);
  void ShowPipBringBackIn(int32_t tab_id);
  base::flat_set<int32_t> pip_tabs_;
  std::optional<std::pair<SkColor, SkColor>> pill_colors_;
  base::ScopedObservation<loafer::SpacesService, loafer::SpacesService::Observer>
      spaces_observation_{this};
  // What the tabs' "keep loaded" menu item depends on (LOAF-248): Memory
  // Saver, idle spaces, and the list itself.
  PrefChangeRegistrar unloading_prefs_;
  // Memory Saver's switch, which is the browser's (Local State).
  PrefChangeRegistrar unloading_local_prefs_;
  // Settings' interface font, Local State (LOAF-326).
  PrefChangeRegistrar ui_font_prefs_;
  // Tells of the page on screen's connection changing after it came, which
  // the tab strip doesn't (LOAF-678).
  class ConnectionWatcher;
  std::unique_ptr<ConnectionWatcher> connection_watcher_;
  // A push of the tabs is already posted (OnListedTabsChanged).
  bool push_tabs_pending_ = false;
  // The favourites list last pushed, by SpacesService::FavoritesKey().
  int32_t favorites_key_ = 0;
  base::WeakPtrFactory<LoaferSidebarPageHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_PAGE_HANDLER_H_
