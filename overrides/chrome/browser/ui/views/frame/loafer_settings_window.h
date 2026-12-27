// Loafer: the Settings window (LOAF-92, LOAF-190). Loafer's own Settings
// page in a window of its own, as Arc's is (Alec, 2026-09-29): no sidebar,
// no tabs, no frame -- the page draws the window, in the colours of the
// space it was opened from, its buttons and its drag strip included, as the
// sidebar draws its own. One per profile. On Windows its buttons are
// Windows' own, drawn natively over the card's top right (LOAF-481).
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_WINDOW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_WINDOW_H_

#include <memory>
#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/timer/timer.h"
#include "build/build_config.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/widget/widget_delegate.h"
#include "ui/views/widget/widget_observer.h"

class BrowserWindowInterface;
class GlobalBrowserCollection;
class Profile;

namespace content {
class WebContents;
}

namespace views {
class Widget;
}

class LoaferSettingsWebView;
#if BUILDFLAG(IS_WIN)
class LoaferWindowButtons;
class LoaferWindowResizer;
#endif

class LoaferSettingsWindow : public views::WidgetDelegate,
                             public views::WidgetObserver,
                             public BrowserCollectionObserver {
 public:
  // Opens the window for |from|'s profile -- the normal profile's, from a
  // private window -- or brings the open one forward. Either way it takes
  // the colours of the space on screen in |from| from then on.
  // |route| picks what it shows: a group ("extensions"), or a place in one
  // ("extensions/<id>", that extension's details); empty, where it was.
  static void Show(BrowserWindowInterface* from, const std::string& route = "");
  // Chromium asked for its settings page at |sub_page| ("clearBrowserData",
  // "content/siteDetails?site=https%3A%2F%2Fa.test") from |from| (LOAF-273):
  // where Loafer has that place and |from| has the sidebar, the window
  // opens there and this returns true; otherwise false, and Chromium's page
  // opens as it always did.
  static bool ShowForChromiumSubPage(BrowserWindowInterface* from,
                                     std::string_view sub_page);
  // The window's route for Chromium's |sub_page|, or "" where it has none.
  static std::string RouteForChromiumSubPage(std::string_view sub_page);
  // The window showing |contents| (its page), or null.
  static LoaferSettingsWindow* ForContents(content::WebContents* contents);
  // The window open for |profile|, or null. For tests and the verifiers.
  static LoaferSettingsWindow* ForProfile(Profile* profile);

  LoaferSettingsWindow(const LoaferSettingsWindow&) = delete;
  LoaferSettingsWindow& operator=(const LoaferSettingsWindow&) = delete;
  ~LoaferSettingsWindow() override;

  Profile* profile() const { return profile_; }
  // The window whose space it wears: the one it was last opened from while
  // that is open, else the profile's most recently used normal window.
  BrowserWindowInterface* Opener() const;
  // The opener changed, or was closed: the page's look follows.
  void SetOpenerChangedCallback(base::RepeatingClosure callback);
  // Show() asked the open window for |route|.
  void SetRouteCallback(base::RepeatingCallback<void(const std::string&)> callback);
  // Maximised or restored: square corners or round, a shadow or none.
  void SetMaximizedCallback(base::RepeatingCallback<void(bool)> callback);
  bool IsMaximized() const;
  // The see-through margin round the page's card, where it draws its shadow
  // (LOAF-204), in DIPs: 0 maximised, or where windows can't be see-through.
  int ShadowMargin() const;

  // The page has its space's colours (LOAF-407): a window opening shows now.
  void PageReady();

  void Close();
  void Minimize();
  void ToggleMaximize();
  // The colour of the window buttons Windows gets (LOAF-481): the page's
  // text on its space, as it draws its own. Elsewhere the page draws them.
  void SetButtonsColor(SkColor color);

  views::Widget* widget() { return widget_.get(); }

  // views::WidgetDelegate:
  bool ShouldDescendIntoChildForEventHandling(
      gfx::NativeView child,
      const gfx::Point& location) override;

  // views::WidgetObserver:
  void OnWidgetBoundsChanged(views::Widget* widget,
                             const gfx::Rect& new_bounds) override;
  void OnWidgetShowStateChanged(views::Widget* widget) override;
  void OnWidgetActivationChanged(views::Widget* widget, bool active) override;
  void OnWidgetDestroying(views::Widget* widget) override;

  // BrowserCollectionObserver:
  void OnBrowserClosed(BrowserWindowInterface* browser) override;

  // The width of the resize edge round the window, in DIPs: inside the
  // card, and as far again out into its shadow.
  static constexpr int kResizeEdge = 6;
  static constexpr int kCornerRadius = 12;
  // The shadow's room round the card (LOAF-204), in DIPs. The page's
  // box-shadow reaches no further: settings.css keeps inside it.
  static constexpr int kShadow = 36;

 private:
  LoaferSettingsWindow(Profile* profile,
                       BrowserWindowInterface* opener,
                       const std::string& route);
  void SetOpener(BrowserWindowInterface* opener);
  // Where a point of the window is: a resize edge, the page's drag strip
  // (window caption), or the page.
  int HitTest(const gfx::Point& point_in_widget);
  // The page's card within the widget: all of it, less the shadow's margin.
  gfx::Rect CardBounds() const;
  // Maximised or restored since last asked: the page is told.
  void NoteMaximized();
  // Shows and activates the window, the first time from PageReady() or the
  // fallback; later Show()s bring it forward themselves.
  void ShowNow();
  // The keys go to the page (LOAF-408): the window active, its page focused.
  void FocusPage();

  friend class LoaferSettingsFrameView;
  friend class LoaferSettingsRoot;

  // Windows' minimise, maximise or close at |point|, in the widget, as
  // LoaferWindowButtons::HitTestButtons answers; HTNOWHERE elsewhere, and
  // always where the page draws its own.
  int ButtonAt(const gfx::Point& point) const;

  raw_ptr<Profile> profile_;
  raw_ptr<BrowserWindowInterface> opener_ = nullptr;
  std::unique_ptr<views::Widget> widget_;
  raw_ptr<LoaferSettingsWebView> web_view_ = nullptr;
#if BUILDFLAG(IS_WIN)
  // Over the card's top right, above the page (LOAF-481).
  raw_ptr<views::View> root_ = nullptr;
  raw_ptr<LoaferWindowButtons> buttons_ = nullptr;
  // Pulls the window by its edges, which Windows won't (LOAF-662). Goes
  // before the widget does.
  std::unique_ptr<LoaferWindowResizer> resizer_;
#endif
  base::RepeatingClosure opener_changed_;
  base::RepeatingCallback<void(const std::string&)> route_changed_;
  base::RepeatingCallback<void(bool)> maximized_changed_;
  bool maximized_ = false;
  // Shown yet: a new window waits, hidden, for its page's colours.
  bool shown_ = false;
  // Shows it anyway when the page never says it's ready.
  base::OneShotTimer show_fallback_;
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      widget_observation_{this};
  base::ScopedObservation<GlobalBrowserCollection, BrowserCollectionObserver>
      browsers_observation_{this};
  base::WeakPtrFactory<LoaferSettingsWindow> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_WINDOW_H_
