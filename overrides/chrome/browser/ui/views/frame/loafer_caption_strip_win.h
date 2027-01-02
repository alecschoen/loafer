// Loafer (LOAF-471, the maintainer's option B, 2026-11-30): Windows' own caption
// buttons, in a strip along the top of the window.
//
// With the sidebar docked the buttons sit in a 32px strip above the page
// column, on the space's colour, and the page starts lower to make room
// (shell::CaptionStripExtra()). With the sidebar hidden the page has the
// window as on Linux and the strip is gone: the window's top edge slides it
// out over the page, at once, and it goes shortly after the pointer leaves
// it. The left edge is the sidebar's peek; in the top left corner the sidebar
// wins -- the strip and its hot zone start right of the sidebar's. Never both,
// but in an empty window, which holds the peek out (LOAF-119): there the strip
// slides out under the sidebar, which stays (LOAF-507).
//
// Owned by BrowserFrameViewWin, which lays the buttons out where this says
// and asks it first in its hit test: BrowserView covers the frame and
// answers HTCAPTION over its margin, so the buttons -- and Snap Layouts on
// the maximise button -- would otherwise never be reached.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_CAPTION_STRIP_WIN_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_CAPTION_STRIP_WIN_H_

#include <optional>
#include <utility>

#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/scoped_multi_source_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/ui/loafer/shell/space_pattern.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/animation/animation_delegate.h"
#include "ui/gfx/animation/slide_animation.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/view_observer.h"
#include "ui/views/view_tracker.h"

class BrowserView;
class BrowserWindowInterface;
class LoaferSidebarPeek;

namespace views {
class View;
}

class LoaferCaptionStrip : public gfx::AnimationDelegate,
                           public views::ViewObserver {
 public:
  // The window's top edge that brings the strip out.
  static constexpr int kHotZone = 6;
  // After the pointer leaves the strip, before it goes.
  static constexpr base::TimeDelta kHideGrace = base::Milliseconds(300);
  static constexpr base::TimeDelta kSlide = base::Milliseconds(180);

  // |frame| is the frame view its hot zone is a child of, |buttons| the
  // caption button container, already its child.
  LoaferCaptionStrip(views::View* frame,
                     views::View* buttons,
                     BrowserView* browser_view);
  LoaferCaptionStrip(const LoaferCaptionStrip&) = delete;
  LoaferCaptionStrip& operator=(const LoaferCaptionStrip&) = delete;
  ~LoaferCaptionStrip() override;

  // A normal window with Loafer's sidebar: the strip is how its buttons
  // show. A popup keeps Windows' own title bar.
  bool Applies() const;
  // The buttons show: above the page with the sidebar docked, or on the
  // strip while it is out. Never in fullscreen.
  bool ButtonsShown() const;
  // How far above its place the strip is, sliding in: 0 out or docked, down
  // to -(CaptionStripHeight() + ContentCornerRadius()), the band and the
  // corners under it out of sight.
  int Offset() const;
  // From the frame's layout: the strip's and the hot zone's bounds.
  void Layout(int left);
  // |point|, in the frame's coordinates, is on the strip while it is out.
  bool IsOnStrip(const gfx::Point& point) const;

  // gfx::AnimationDelegate:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;

  // views::ViewObserver, of the pages: the strip curves round each.
  void OnViewBoundsChanged(views::View* page) override;
  void OnViewVisibilityChanged(views::View* page,
                               views::View* starting_view,
                               bool visible) override;
  void OnViewIsDeleting(views::View* page) override;

 private:
  class HotZone;
  class StripBackground;

  // The window's space colour, and its gradient's other end if it has one.
  std::optional<std::pair<SkColor, std::optional<SkColor>>> SpaceColors()
      const;
  // The pattern over them (LOAF-594).
  loafer::shell::SpacePattern Pattern() const;
  // What the theme draws round the page (LOAF-597): the strip's edge too.
  loafer::SpacesService::Edge Edge() const;

  LoaferSidebarPeek* Peek() const;
  bool Docked() const;
  bool Fullscreen() const;
  // The sidebar's peek, out, keeps the strip away -- but not one an empty
  // window holds out.
  bool PeekInTheWay() const;
  // The sidebar's card lies over |point| of the frame's.
  bool UnderPeek(const gfx::Point& point) const;
  // The strip's view: BrowserView's child just behind the sidebar's region,
  // which lies over it. Made when it first comes out; null before, or once
  // BrowserView is gone.
  views::View* strip() const {
    return const_cast<views::ViewTracker&>(strip_).view();
  }
  void MakeStrip();
  void Show();
  void Hide(bool at_once);
  // While out: away when the sidebar's peek comes out, the sidebar docks,
  // or the pointer has been off the strip and its buttons for the grace.
  void Check();
  void Relayout();
  // How far left of |left| the strip starts, to lie over the page's own line
  // there (LOAF-650): the theme's line, up to where the screen's pixels start
  // one. 0 without a line.
  int LineRoom(int left) const;
  // The band the buttons sit on, in the frame's coordinates: the strip's
  // view less the corners under it (LOAF-490) and the line's room.
  gfx::Rect Band() const;
  // The pointer is over the band.
  bool OverBand() const;
  void OnHiddenChanged(BrowserWindowInterface* browser);

  raw_ptr<views::View> frame_;
  raw_ptr<views::View> buttons_;
  raw_ptr<BrowserView> browser_view_;
  views::ViewTracker strip_;
  // Where it is, in the frame's coordinates, and how much of its left is the
  // line's room.
  gfx::Rect strip_bounds_;
  int line_room_ = 0;
  // What it was last painted in, to paint it again when that changes.
  std::optional<std::pair<SkColor, std::optional<SkColor>>> painted_colors_;
  loafer::SpacesService::Edge painted_edge_;
  // The pages it ends on, once it has been out.
  base::ScopedMultiSourceObservation<views::View, views::ViewObserver> pages_{
      this};
  raw_ptr<HotZone> hot_zone_ = nullptr;
  bool shown_ = false;
  gfx::SlideAnimation slide_{this};
  base::RepeatingTimer watch_;
  base::OneShotTimer grace_;
  base::CallbackListSubscription hidden_changed_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_CAPTION_STRIP_WIN_H_
