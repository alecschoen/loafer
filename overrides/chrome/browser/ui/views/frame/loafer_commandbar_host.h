// Loafer: shows the command bar WebUI in a floating bubble over the window
// (phase D). Owned by BrowserView; opened by IDC_LOAFER_COMMAND_BAR (Ctrl+L)
// and by the sidebar's URL chip.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_COMMANDBAR_HOST_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_COMMANDBAR_HOST_H_

#include <memory>
#include <optional>
#include <string>

#include "base/containers/flat_map.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_observer.h"

class BrowserView;
class BrowserWindowInterface;
class WebUIBubbleManager;

class LoaferCommandBarHost : public views::WidgetObserver {
 public:
  explicit LoaferCommandBarHost(BrowserView* browser_view);
  LoaferCommandBarHost(const LoaferCommandBarHost&) = delete;
  LoaferCommandBarHost& operator=(const LoaferCommandBarHost&) = delete;
  ~LoaferCommandBarHost() override;

  // Toggles: a second call while open closes it as Escape does, fading out
  // (Alec, 2026-10-20).
  void Show();
  void Close();
  // Escape (LOAF-339): the bar fades out, then closes -- at once under
  // --loafer-no-animations. A bar fading out is no longer showing.
  void FadeOut();
  bool IsShowing() const;
  // The same for |browser|'s bar, from its page; false if it has none.
  static bool FadeOutFor(BrowserWindowInterface* browser);
  // |browser|'s bar closed at once, no fade: a page chosen in it takes the
  // focus now. False if it has none.
  static bool CloseFor(BrowserWindowInterface* browser);

  // The sidebar's resolved colours for |browser|'s window (LOAF-88), kept
  // here, ahead of any opening: Ctrl+L and Ctrl+T open the bar without the
  // sidebar. The sidebar reports them whenever they change; an empty |look|
  // forgets the window.
  using Look = base::flat_map<std::string, std::string>;
  static void SetLookFor(BrowserWindowInterface* browser, Look look);
  static Look LookFor(BrowserWindowInterface* browser);
  // Where the bar hangs, in screen coordinates: a zero-height line across
  // the page, at the bar's top (LOAF-117). Its place in the window goes to
  // the page with the look, for a gradient's slice (LOAF-216). |height| is
  // what must fit below it: the bar's full list, or a taller popup's own
  // height -- the quick start's search step is taller than that (LOAF-181).
  static gfx::Rect BarAnchor(BrowserView* browser_view,
                             int height = kMaxHeight);

  // The quick start (LOAF-181): the bar's page opens as the guide's card in
  // |browser|'s window, closing the bar first if it's open. ⋯ > Quick start.
  static void ShowQuickStart(BrowserWindowInterface* browser);
  // The same, once, for a new profile's first normal window, when it has
  // its colours (the sidebar's first look): the profile is still to see it,
  // and DevTools isn't driving the browser -- the verifiers start fresh
  // profiles by the dozen -- unless --loafer-quick-start asks for it.
  static void MaybeShowFirstQuickStart(BrowserWindowInterface* browser);
  // Whether this opening of |browser|'s bar is the guide, taken once by the
  // page's Opening().
  static bool ConsumeQuickStart(BrowserWindowInterface* browser);
  // What's new (LOAF-279): the bar's page opens as its pages in |browser|'s
  // window, as the quick start does -- this run's update (|update|, from
  // the sidebar's card) or this minor version's notes (⋯ > What's new,
  // Settings > About).
  static void ShowWhatsNew(BrowserWindowInterface* browser, bool update);
  // Whether this opening is What's new, and which, taken once by Opening().
  static std::optional<bool> ConsumeWhatsNew(BrowserWindowInterface* browser);
  // Ctrl+H (LOAF-312): the bar opens searching history -- the newest pages
  // first -- or, on screen already, closes, as Ctrl+H shut the history sheet
  // this replaced.
  static void ToggleHistory(BrowserWindowInterface* browser);
  // Whether this opening is Ctrl+H's, taken once by Opening().
  static bool ConsumeHistory(BrowserWindowInterface* browser);
  // Whether |browser|'s bar closes when the focus leaves it: the quick start
  // stays (LOAF-181), the bar closes. Set on the bubble the host showed.
  static void SetCloseOnDeactivate(BrowserWindowInterface* browser, bool close);
  // A new private window opens with the bar (Alec, 2026-10-15), a moment
  // after it has its colours; never one that already shows a page, and
  // never closing a bar that's open.
  static void OpenForNewPrivateWindow(BrowserWindowInterface* browser);

 private:
  // The bar's height, the bubble's tallest (the bar and eight results) and
  // the room it keeps from the page's edges, in DIPs: commandbar.css's
  // numbers, for placing it (LOAF-117).
  static constexpr int kBarHeight = 48;
  static constexpr int kMaxHeight = 400;
  static constexpr int kEdgeMargin = 16;
  // Where the bar's centre sits, in percent of the page area's height.
  static constexpr int kBarPosition = 30;

  // views::WidgetObserver, on the window: an open bar or quick start goes
  // back to its place over the page when the window is resized, maximised or
  // moved (LOAF-258). It has no anchor view to follow by itself. And on the
  // popup: one that grows taller than the bar's full list is lifted so it
  // still fits over the page (LOAF-181's search step ran off the window).
  void OnWidgetBoundsChanged(views::Widget* widget,
                             const gfx::Rect& new_bounds) override;
  void OnWidgetDestroying(views::Widget* widget) override;
  // And the popup appearing: it fades in from a hair smaller (LOAF-339), on
  // every show -- the page is kept, but each show is a new bubble.
  void OnWidgetVisibilityChanged(views::Widget* widget, bool visible) override;

  // The entrance, and the end of the fade-out: the bubble closes.
  void FadeIn(views::Widget* bubble);
  void FadedOut();
  // Starts the fade-out; false when there's nothing to fade (animations
  // off, nothing on screen) and the caller should close at once.
  bool StartFadeOut();
  // Every close of the bubble, first (Widget::MakeCloseSynchronous): one
  // from Escape fades out instead, the rest close at once. |host| may be
  // gone, the window closing.
  static void OnBubbleCloseRequested(base::WeakPtr<LoaferCommandBarHost> host,
                                     base::WeakPtr<views::Widget> bubble,
                                     views::Widget::ClosedReason reason);

  // One place that knows how to build the manager, so a wedged one can be
  // thrown away and rebuilt.
  std::unique_ptr<WebUIBubbleManager> MakeManager();
  // Returns false if the manager refused to show (it does that while a
  // previous bubble view is still alive).
  bool ShowBubbleNow();
  // ShowBubbleNow(), and a new manager if the old one refuses.
  void ShowFresh();
  // A task after Show() found a bubble on its way out: destroys it, then
  // shows a new one.
  void ShowAfterTeardown();

  raw_ptr<BrowserView> browser_view_;
  std::unique_ptr<WebUIBubbleManager> bubble_manager_;
  // Places the open popup for its current height, if that moves it.
  void Reposition();

  base::ScopedObservation<views::Widget, views::WidgetObserver>
      window_observation_{this};
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      bubble_observation_{this};
  // The anchor last given to the popup: setting it again re-sizes the
  // bubble, which would come back here.
  gfx::Rect last_anchor_;
  // Fading out (LOAF-339): the bubble is still on screen, but on its way.
  bool closing_ = false;
  // For the close override, which must outlive Close()'s reset of the
  // fade's own weak pointers.
  base::WeakPtrFactory<LoaferCommandBarHost> close_weak_factory_{this};
  base::WeakPtrFactory<LoaferCommandBarHost> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_COMMANDBAR_HOST_H_
