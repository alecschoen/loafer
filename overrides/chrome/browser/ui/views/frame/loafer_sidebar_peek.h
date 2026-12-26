// The hidden sidebar's peek (LOAF-78). With the sidebar hidden (Ctrl+B, ▯),
// resting the pointer on the window's left edge slides it out over the page
// -- the page doesn't move -- and it slides away again shortly after the
// pointer leaves, unless something of it is in use.
//
// The sidebar's region (VerticalTabStripRegionView, which hosts the sidebar
// page) owns one of these and forwards its mouse enter and exit; the window
// layout asks it where the region goes while the sidebar is hidden: the hot
// zone at the left edge, or the sidebar over the page, slid in by the
// animation. Chromium's own expand-on-hover floats that region over the page
// the same way; this is its approach without its collapsed-mode state.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_PEEK_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_PEEK_H_

#include <optional>

#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/timer/timer.h"
#include "ui/aura/window_observer.h"
#include "ui/events/event_handler.h"
#include "chrome/browser/ui/loafer/shell/space_pattern.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "ui/gfx/animation/animation_delegate.h"
#include "ui/gfx/animation/slide_animation.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/widget/widget.h"
#include "ui/views/view_observer.h"
#include "ui/views/view_tracker.h"
#include "ui/views/widget/widget_observer.h"

class BrowserWindowInterface;
namespace aura {
class Window;
}

namespace views {
class View;
}

class LoaferSidebarPeek : public gfx::AnimationDelegate,
                          public ui::EventHandler,
                          public aura::WindowObserver,
                          public views::WidgetObserver,
                          public views::ViewObserver,
                          public TabStripModelObserver {
 public:
  // The timings (Alec to tune by feel).
  // In a window, none: the hot zone shows it at once (LOAF-404, Alec: "the
  // delay just makes it difficult and annoying"; Zen has none either).
  // In F11 a delay: the pointer passing the screen's edge while watching
  // something shouldn't bring it out (LOAF-98).
  static constexpr base::TimeDelta kFullscreenShowDelay =
      base::Milliseconds(300);
  // After the pointer leaves, before it slides away.
  static constexpr base::TimeDelta kHideGrace = base::Milliseconds(300);
  // How long the edge hold (NoteLeft) lasts with the pointer away, before
  // the grace (LOAF-346): long enough to overshoot the screen's edge and
  // come back.
  static constexpr base::TimeDelta kEdgeHold = base::Milliseconds(700);
  static constexpr base::TimeDelta kSlide = base::Milliseconds(180);
  // The hot zone's width where there is no margin to use (fullscreen).
  static constexpr int kMinHotZone = 3;

  // |region| is the sidebar's region view, |sidebar| the sidebar page's view
  // inside it (shown only while peeking).
  LoaferSidebarPeek(BrowserWindowInterface* browser,
                    views::View* region,
                    views::View* sidebar);
  LoaferSidebarPeek(const LoaferSidebarPeek&) = delete;
  // The resize handle, once added; the browser view's layout places it.
  views::View* resize_handle() { return handle_.view(); }
  LoaferSidebarPeek& operator=(const LoaferSidebarPeek&) = delete;
  ~LoaferSidebarPeek() override;

  static LoaferSidebarPeek* ForBrowser(BrowserWindowInterface* browser);

  // Where the region goes while the sidebar is hidden. |docked| is where the
  // docked sidebar would be; the peek is that inset by |margin| at the top,
  // bottom and left -- a card beside the page -- slid in from the left.
  // |margin| is the bare window left of the page, which the hot zone covers
  // (none in fullscreen: then a few pixels over the page).
  gfx::Rect HiddenBounds(const gfx::Rect& docked, int margin) const;
  // Out, or on its way in or out.
  bool IsPeeking() const;
  // Hidden and not peeking: the sidebar page parked out of sight (LOAF-207).
  // By the slide's value: still "animating" in its own AnimationEnded.
  bool Parked() const {
    return Hidden() && !shown_ && slide_.GetCurrentValue() == 0.0;
  }
  // Where the parked page goes, in the region's coordinates: the card's size,
  // to the left of the hot zone with only its last column inside it -- a
  // view with nothing on screen is hidden (NativeViewHost::Layout), and a
  // hidden page has to draw afresh at the next peek, which a busy GPU (a
  // music site playing) held up for seconds. Empty when not parked, or
  // before the card's size is known.
  gfx::Rect ParkedBounds() const;
  // Whether the sidebar is out of the layout and reached by the peek: hidden
  // with Ctrl+S or ▯, or the window in F11 (LOAF-98), which leaves the
  // window's own state as it was.
  bool Hidden() const;
  // Shown or hidden is each window's own (LOAF-378): Ctrl+S, ▯, the command
  // bar and Settings change only theirs. A window starts as the sidebar was
  // last left, the saved setting (shell::SidebarHidden()), which each change
  // in a normal window updates -- a private window's leave it alone.
  bool UserHidden() const { return user_hidden_; }
  void SetUserHidden(bool hidden);
  // |browser|'s sidebar the other way; the saved setting, for a window
  // without one.
  static void Toggle(BrowserWindowInterface* browser);
  // |browser| started or stopped showing a borrowed tab's picture over its
  // empty window (LOAF-391): whether that holds the peek out, again.
  static void NotePictureChanged(BrowserWindowInterface* browser);
  // Told of any window's change, for Settings to show its window's.
  static base::CallbackListSubscription AddHiddenChangedCallback(
      base::RepeatingCallback<void(BrowserWindowInterface*)> callback);
  // From the region's layout: picks up F11 coming and going, which nothing
  // else reports here, as a change in Hidden().
  void Sync();

  // From the region: the pointer on it (the hot zone, or the region's own
  // few pixels around the sidebar page).
  void OnMouseEntered();
  void OnMouseExited();
  // The sidebar was hidden or docked: no peek either way.
  void SidebarHiddenChanged();
  // Out now, if the sidebar is hidden: Ctrl+J's downloads sheet (LOAF-83),
  // which the page then holds it out for.
  void PeekOut();

  // From the sidebar page, which has a native window of its own that the
  // region's enter and exit don't see into: whether the pointer is over it,
  // and whether it has something open -- a menu, the space sheet, a name
  // being typed, a drag -- that the peek stays out for.
  void SetPageState(bool pointer_inside, bool hold);
  // A tab opened behind (LOAF-376): with the sidebar hidden and resting at
  // its hot zone, a short bar in the middle of the edge for a moment.
  void NoteTabOpenedBehind();
  // Told whether the sidebar is peeking, for its own background, and whether
  // it is flush with the screen's edge (F11: no margin), where its left
  // corners stay square and its window buttons go.
  // |parked|: hidden and slid away, the page kept drawn out of sight, which
  // pauses its animations meanwhile (LOAF-207). |top|: how far below the
  // window's top the card is, for a theme's pattern (LOAF-594).
  void SetPeekCallback(
      base::RepeatingCallback<
          void(bool peeking, bool flush, bool parked, int top)> callback);

  // What the card's native background paints (LOAF-172), or none while it
  // isn't peeking: the window's space colour or gradient, the card's width,
  // whether it's flush with the screen (F11), and the window's size, which a
  // gradient is laid out over, and a theme's pattern (LOAF-594).
  struct CardLook {
    SkColor from;
    std::optional<SkColor> to;
    int width;
    bool flush;
    gfx::Size window;
    loafer::shell::SpacePattern pattern;
    int top;
    int grow;
  };
  std::optional<CardLook> CardLookNow() const;
  // How far below the window's top the card floats, out.
  int CardTop() const;

  // The window's colours or its theme changed (LOAF-597): out, the card's
  // edge is the theme's -- the line it has round the page, and its hard
  // shadow where it has those.
  void LookChanged();
  // The card stands on a theme's hard shadow, not in the soft one.
  bool HasHardShadow() const;
  // Out for as long as the window is empty (LOAF-119), wherever the pointer
  // is: Windows' strip of buttons comes out beside it (LOAF-507).
  bool HeldByEmptyWindow() const { return shown_ && empty_hold_; }
  // The region's view, the card while it's out.
  views::View* region() const { return region_; }

  // gfx::AnimationDelegate:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;

  // views::WidgetObserver:
  void OnWidgetActivationChanged(views::Widget* widget, bool active) override;
  // The window shown: an empty window's hold, still posted, is taken now,
  // inside Show() and so before its first frame is drawn (LOAF-211).
  void OnWidgetVisibilityChanged(views::Widget* widget, bool visible) override;
  // ui::EventHandler, on the sidebar page's native view (LOAF-207): the
  // pointer over the card, seen here rather than reported by the page, which
  // a busy renderer reported late -- the peek slid away under the pointer.
  void OnMouseEvent(ui::MouseEvent* event) override;
  // aura::WindowObserver: that native view going.
  void OnWindowDestroying(aura::Window* window) override;

  // views::ViewObserver: the region moved (the slide) or resized.
  void OnViewBoundsChanged(views::View* observed_view) override;
  // Its layer placed: the hard shadow's goes along.
  void OnViewLayerBoundsSet(views::View* observed_view) override;
  // The region in its window: watch the window from here on.
  void OnViewAddedToWidget(views::View* observed_view) override;

  // TabStripModelObserver: the active tab changed, or changed in place -- the
  // command bar fills the empty window's placeholder without a new tab.
  void OnTabStripModelChanged(TabStripModel* tab_strip_model,
                              const TabStripModelChange& change,
                              const TabStripSelectionChange& selection) override;
  void OnTabChangedAt(tabs::TabInterface* tab,
                      TabChangeType change_type) override;

 private:
  // |at_once|: already out, no slide -- a window not on screen yet.
  void Show(bool at_once = false);
  // Hides unless something holds it; then looks again shortly.
  void MaybeHide();
  void Hide();
  // A bubble of this window is open -- the site-controls panel, the command
  // bar, an extension popup, a menu -- which the peek stays out for.
  bool BrowserHolds() const;
  bool Hovered() const {
    return region_hovered_ || page_hovered_ || keeper_hovered_ ||
           card_hovered_ || edge_hold_;
  }
  // The pointer left the card or the strip beside it through the left --
  // the window's edge, where a floating window has its shadow room, outside
  // the window for the pointer: pushed against the screen's edge, it slid
  // away (LOAF-207). Leaving that way holds the peek for kEdgeHold, or until
  // the pointer is back in the window. Only a floating window: maximized,
  // tiled or in F11 there is no shadow room, and past the left edge is
  // another app or screen -- held until the pointer came back, the peek
  // stayed out over the app beside it, as moving over an app activates
  // nothing (LOAF-346). Where a floating window sits isn't known on
  // Wayland, so the hold there is bounded instead.
  void NoteLeft();
  // The pointer left the window altogether: out through its left edge, the
  // peek comes out (LOAF-404).
  class WindowLeaveWatcher;
  void WatchWindowLeave();
  void OnWindowLeft(const gfx::Vector2d& step);
  // Out of the window, from the platform's own leave until its next real
  // event there (LOAF-422). Nothing counts as hovered meanwhile: aura
  // synthesizes a move after a layout under the pointer's last place --
  // on Wayland, with no window holding the pointer, a point inside ours --
  // and the hot zone, entered by it after the pointer had gone, held the
  // peek out with nothing left to clear it.
  //
  // |left_at| is where the pointer was last really seen in the window,
  // read by NoteLeft and OnWindowLeft from the leave until it's back
  // (LOAF-477): Windows' leave carries the position it went to, outside
  // the window, and aura has stored that as the pointer's before anything
  // hears the leave. Wayland's carries none, so there it is the same point.
  void SetPointerOutside(bool outside,
                         std::optional<gfx::Point> left_at = std::nullopt) {
    pointer_outside_ = outside;
    left_at_ = outside ? left_at : std::nullopt;
  }
  // Where the pointer was last seen in the window: |left_at_| once it has
  // left, aura's last position before.
  gfx::Point PointerLastSeen() const;
  // Hover as the pointer really is, not as exits said (LOAF-422). On
  // Wayland a window's exit is lost when something moves under a still
  // pointer: the card sliding in under it at the screen's edge was entered
  // and never left, on Alec's two screens. Out of the window, nothing in it
  // is hovered; on each real move, only what lies under the pointer is.
  void PointerLeftWindow();
  void NoteRealMove(aura::Window* target);
  void NoteEntered();
  void EdgeHoldEnded();
  // Maximized, fullscreen (F11 or not) or tiled: no shadow room round it.
  bool WindowHasShadowRoom() const;
  // The region's own enter and exit come from views, which don't see the
  // pointer once it is over a page's native window: a layout under a still
  // pointer -- the tab on screen closed from the card -- had the region told
  // the pointer entered it, and no exit ever followed; the peek stayed out
  // until the sidebar was hidden and shown again (LOAF-298). Checked as the
  // pointer leaves the card, a real event with a real position: the region's
  // hover stands only if the pointer is in fact still over it.
  void RecheckRegionHover();
  // Watches the sidebar page's native view for the pointer, once it exists.
  void WatchPagePointer();
  // Parked or not: the page takes no input or focus while parked, and is
  // told, to pause its animations (LOAF-207).
  void UpdateParked();
  // Out, the card is inset from the window's edge (LOAF-118), and the strip
  // beside it and the margins above and below it belonged to nothing: a
  // pointer resting there, where the hot zone was, let the peek slide away
  // and then opened it again -- a flicker (LOAF-138). A see-through view
  // behind the card covers the whole column from the window's left edge to
  // the card's right edge while it's out, and counts as hovering it.
  void UpdateKeeper();
  void ApplyKeeper();
  void OnKeeperHover(bool hovered);
  // The empty window (LOAF-119): hidden, with nothing showing but the
  // placeholder, there is nothing on screen to click; the peek stays out
  // until a tab shows. Looked at once the change that prompted it is done,
  // which may be what marks the placeholder.
  bool WindowEmpty() const;
  void ScheduleEmptyCheck();
  // Watches the region's window once it has one.
  void ObserveWidget();
  // |opening|: the window is being shown, the card goes out at once.
  void CheckEmpty(bool opening = false);
  // The pointer left, or a hold ended: slide away after the grace.
  void ScheduleHide();
  void Relayout();
  void Notify(bool peeking);
  // Out or sliding, the region is clipped at the window's edge: the card
  // slides in from it across the margin, its shadow with it (LOAF-214), and
  // never past it, where the window's rounded corners don't clip it and its
  // own corners showed outside them (LOAF-118). Cleared otherwise.
  void UpdateClip();
  // The sidebar is about to be hidden: if the focus is in it, it goes to
  // the page first, as a click there takes it (LOAF-174). Left to the
  // views, it would move on by keyboard traversal, and the page would take
  // it as a Tab pressed into it -- its "Skip to content" link focused and
  // shown, after Ctrl+B or the peek sliding away.
  void HandFocusToPage();
  // The slide's length for the next show or hide (LOAF-328): Loafer's
  // timing, or --loafer-peek-slide-ms's; and whether it's the reduced fade.
  void SetSlideLength();
  // Under reduced motion, the card fades in place: the region (its shadow
  // and native card) and the sidebar page's own window.
  void ApplyFade(float opacity);

  raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<views::View> region_;
  raw_ptr<views::View> sidebar_;
  bool shown_ = false;  // out, or sliding out
  bool region_hovered_ = false;
  bool page_hovered_ = false;
  bool page_hold_ = false;
  bool keeper_hovered_ = false;
  // The pointer over the card, from its native view's own events (LOAF-207).
  bool card_hovered_ = false;
  // Left through the window's edge: held (NoteLeft).
  bool edge_hold_ = false;
  bool pointer_outside_ = false;
  std::optional<gfx::Point> left_at_;
  raw_ptr<aura::Window> page_window_ = nullptr;
  // Parked when last applied, and the page's own focus behaviour.
  bool parked_applied_ = false;
  bool keeper_update_pending_ = false;
  // Tracked, not owned: a child of the region's parent, which may go first.
  views::ViewTracker keeper_;
  // The sidebar's resize handle in the gap beside it (LOAF-86): added with
  // the keeper, after the browser view's layout, for the same reason; the
  // layout places it.
  views::ViewTracker handle_;
  bool empty_hold_ = false;
  bool empty_check_pending_ = false;
  bool notified_ = false;
  base::OneShotTimer show_timer_;
  base::OneShotTimer hide_timer_;
  base::OneShotTimer edge_hold_timer_;
  std::unique_ptr<WindowLeaveWatcher> leave_watcher_;
  gfx::SlideAnimation slide_{this};
  // --loafer-peek-slide-ms, if given: the slide's length, whatever else.
  std::optional<base::TimeDelta> slide_override_;
  // The system asks for less motion: a fade in place, not a slide.
  bool reduced_ = false;
  // The mark for a tab opened behind (LOAF-376), on the region's layer, and
  // when it fades out.
  std::unique_ptr<ui::Layer> behind_mark_;
  base::OneShotTimer behind_timer_;
  void HideBehindMark(bool at_once);
  // How much larger than the page the card is at the left, top and bottom: a
  // pixel, or the whole of a theme's line round the page, whose place the
  // card's own line takes.
  int Grow() const;
  // The card again as a theme's hard shadow, under the region's layer; none
  // while the sidebar isn't out or the theme has soft ones.
  void UpdateHardShadow();
  std::unique_ptr<ui::Layer> hard_shadow_;
  base::RepeatingCallback<void(bool, bool, bool, int)> on_peek_;
  int notified_top_ = 0;
  bool notified_parked_ = false;
  bool notified_flush_ = false;
  // Hidden() when last seen, to notice F11 coming and going.
  bool last_hidden_ = false;
  bool user_hidden_ = false;
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      widget_observation_{this};
  base::ScopedObservation<views::View, views::ViewObserver> region_observation_{
      this};
  // The docked sidebar's width, as the last HiddenBounds() was given it.
  mutable int card_width_ = 0;
  // The card's size out, as the last HiddenBounds() worked it out: the
  // parked page's (LOAF-207).
  mutable gfx::Size card_size_;
  mutable int card_top_ = 0;
  base::WeakPtrFactory<LoaferSidebarPeek> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_PEEK_H_
