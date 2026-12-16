// Loafer (LOAF-268): the bar of a popup window -- the small windows sites
// open with window.open (sign-ins, payments, players). One row in the
// window's colours, above the page's card:
//
//   ● ● ●  ( [favicon] example.com/rest/of/the/address )  (⚙) (⧉)
//
// - The window's dots, as the main window's sidebar draws them: close,
//   minimise, maximise; the frame itself draws no buttons. On Windows no
//   dots: Windows' own buttons, the frame's, at the bar's right end, the
//   bar's full height (LOAF-481).
// - The address, read-only, as Chromium's popup location bar showed it: the
//   host bold and never cut off before the rest, which is dimmed. On an
//   insecure or broken connection the security mark (the omnibox's own icon)
//   takes the favicon's place.
// - Site controls and "Open as a tab".
//
// A link window (LOAF-504: a link from another app, Settings > Look and
// feel's switch) has more, mockup A of 2026-12-03:
//
//   ● ● ●  (←) (→)  ( [favicon] example.com/… )  (⚙)  ( ■ Open in Home ⌄ )
//
// - Back and forward, dimmed when there's nowhere to go.
// - "Open in <space>" in place of "Open as a tab": the page goes into the
//   space the window wears, in the main window, at once; its arrow opens a
//   menu of the spaces to send it to another.
//
// The rest of the bar drags the window (BrowserView::NonClientHitTest asks
// IsButtonAt). Colours come from the window's colour provider -- the space
// mixer's bubble colours once the popup carries its space's key.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_POPUP_BAR_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_POPUP_BAR_H_

#include <memory>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "components/favicon/core/favicon_driver.h"
#include "components/favicon/core/favicon_driver_observer.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/menus/simple_menu_model.h"
#include "chrome/browser/ui/views/frame/loafer_sitecontrols_host.h"
#include "ui/views/view.h"
#include "ui/views/widget/widget_observer.h"

class BrowserView;
class BrowserWindowInterface;

namespace views {
class Button;
class ImageButton;
class ImageView;
class Label;
class MenuRunner;
}  // namespace views

class LoaferPopupBar : public views::View,
                       public content::WebContentsObserver,
                       public favicon::FaviconDriverObserver,
                       public loafer::SpacesService::Observer,
                       public views::WidgetObserver,
                       public ui::SimpleMenuModel::Delegate {
  METADATA_HEADER(LoaferPopupBar, views::View)

 public:
  // The address pill's height; the round buttons are a little smaller.
  static constexpr int kPillHeight = 28;
  static constexpr int kButtonSize = 26;
  // The margin round the page's card: 85% of Settings' "Space around the
  // page", never under 4 px -- in proportion to the main window's, a little
  // slimmer for a small window (Alec, 2026-10-16: the main window's own made
  // the frame thick, a fixed 8 px too thin and deaf to the slider).
  static int Margin();
  // The room above and below the pill: three quarters of that, at least 6.
  static int BarPadding();

  // Whether |browser| gets this bar: a website's popup in Loafer's frame.
  // Not app popups, DevTools or picture-in-picture.
  static bool WantsBar(const BrowserWindowInterface* browser);
  // The bar among |browser_view|'s children, if it has one.
  static LoaferPopupBar* FindIn(views::View* browser_view);

  explicit LoaferPopupBar(BrowserView* browser_view);
  LoaferPopupBar(const LoaferPopupBar&) = delete;
  LoaferPopupBar& operator=(const LoaferPopupBar&) = delete;
  ~LoaferPopupBar() override;

  // The bar's height: the pill with its padding.
  int GetBarHeight() const;
  // Whether the popup shows the bar and its page as a card in the margin;
  // not in fullscreen, where the page has the whole window.
  bool ShowsCard() const;
  // Whether |point| (in the bar's coordinates) is on something clickable,
  // which BrowserView then leaves to the bar instead of dragging the window.
  bool IsButtonAt(const gfx::Point& point) const;
  // The address, the security mark and the favicon, again: BrowserView calls
  // it where it updates Chromium's (now hidden) location bar.
  void Update();

  // views::View:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override;
  void Layout(PassKey) override;
  void OnThemeChanged() override;
  void AddedToWidget() override;

  // content::WebContentsObserver:
  void WebContentsDestroyed() override;
  void NavigationEntryCommitted(
      const content::LoadCommittedDetails& load_details) override;
  void NavigationEntriesDeleted() override;
  void NavigationListPruned(
      const content::PrunedDetails& pruned_details) override;

  // loafer::SpacesService::Observer:
  void OnSpacesChanged() override;

  // views::WidgetObserver:
  void OnWidgetDestroying(views::Widget* widget) override;

  // ui::SimpleMenuModel::Delegate, the space chip's menu:
  void ExecuteCommand(int command_id, int event_flags) override;

  // favicon::FaviconDriverObserver:
  void OnFaviconUpdated(favicon::FaviconDriver* favicon_driver,
                        NotificationIconType notification_icon_type,
                        const GURL& icon_url,
                        bool icon_url_changed,
                        const gfx::Image& image) override;

 private:
  class Dots;
  class Pill;
  class SpaceChip;
  class SpaceMenuModel;

  void UpdateIcon();
  void UpdateColors();
  // The buttons: the site-controls panel below the pill, in the popup's
  // colours, as the sidebar opens it below its search bar; and the page
  // moved into the main window (SpacesService::OpenPopupAsTab).
  void ToggleSiteControls();
  void OpenAsTab();
  // A link window's parts (LOAF-504), made the first time the window is
  // known to be one: SpacesService::NoteLinkWindow comes after the window,
  // and this bar, are made.
  bool IsLinkWindow() const;
  void MaybeMakeLinkParts();
  // Back's and forward's state, from the page's history.
  void UpdateHistoryButtons();
  // The chip's space: its name and colour.
  void UpdateChip();
  // The chip pressed: on its arrow, the menu; anywhere else, the page into
  // the window's space.
  void SendToSpace(int32_t space);
  void ShowSpaceMenu();
  LoaferSiteControlsHost::Look SiteControlsLook() const;

  const raw_ptr<BrowserView> browser_view_;
  raw_ptr<Dots> dots_ = nullptr;
  raw_ptr<Pill> pill_ = nullptr;
  raw_ptr<views::ImageButton> site_controls_ = nullptr;
  raw_ptr<views::ImageButton> open_as_tab_ = nullptr;
  // A link window's (LOAF-504).
  raw_ptr<views::ImageButton> back_ = nullptr;
  raw_ptr<views::ImageButton> forward_ = nullptr;
  raw_ptr<SpaceChip> chip_ = nullptr;
  std::unique_ptr<SpaceMenuModel> space_menu_;
  std::unique_ptr<views::MenuRunner> space_menu_runner_;

  // Whether the pill shows the security mark instead of the favicon.
  bool show_security_mark_ = false;

  std::unique_ptr<LoaferSiteControlsHost> site_controls_host_;

  base::ScopedObservation<favicon::FaviconDriver,
                          favicon::FaviconDriverObserver>
      favicon_observation_{this};
  base::ScopedObservation<loafer::SpacesService,
                          loafer::SpacesService::Observer>
      spaces_observation_{this};
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      widget_observation_{this};

  base::WeakPtrFactory<LoaferPopupBar> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_POPUP_BAR_H_
