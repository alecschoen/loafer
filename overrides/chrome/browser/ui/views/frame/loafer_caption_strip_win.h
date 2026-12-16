// Loafer (LOAF-471, Alec's option B, 2026-11-30): Windows' own caption
// buttons, in a strip along the top of the window.
//
// With the sidebar docked the buttons sit in a 32px strip above the page
// column, on the space's colour, and the page starts lower to make room
// (shell::CaptionStripExtra()). With the sidebar hidden the page has the
// window as on Linux and the strip is gone: the window's top edge slides it
// out over the page, at once, and it goes shortly after the pointer leaves
// it. The left edge is the sidebar's peek; never both, and in the top left
// corner the sidebar wins -- the strip and its hot zone start right of the
// sidebar's.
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
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/animation/animation_delegate.h"
#include "ui/gfx/animation/slide_animation.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"

class BrowserView;
class BrowserWindowInterface;
class LoaferSidebarPeek;

namespace views {
class View;
}

class LoaferCaptionStrip : public gfx::AnimationDelegate {
 public:
  // The window's top edge that brings the strip out.
  static constexpr int kHotZone = 6;
  // After the pointer leaves the strip, before it goes.
  static constexpr base::TimeDelta kHideGrace = base::Milliseconds(300);
  static constexpr base::TimeDelta kSlide = base::Milliseconds(180);

  // |frame| is the frame view the strip and its hot zone are children of,
  // |buttons| the caption button container, already its child.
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

 private:
  class HotZone;
  class StripBackground;

  // The window's space colour, and its gradient's other end if it has one.
  std::optional<std::pair<SkColor, std::optional<SkColor>>> SpaceColors()
      const;

  LoaferSidebarPeek* Peek() const;
  bool Docked() const;
  bool Fullscreen() const;
  void Show();
  void Hide(bool at_once);
  // While out: away when the sidebar's peek comes out, the sidebar docks,
  // or the pointer has been off the strip and its buttons for the grace.
  void Check();
  void Relayout();
  // The band the buttons sit on, in the frame's coordinates: the strip's
  // view less the corners under it (LOAF-490).
  gfx::Rect Band() const;
  // The pointer is over the band.
  bool OverBand() const;
  void OnHiddenChanged(BrowserWindowInterface* browser);

  raw_ptr<views::View> frame_;
  raw_ptr<views::View> buttons_;
  raw_ptr<BrowserView> browser_view_;
  raw_ptr<views::View> strip_ = nullptr;
  raw_ptr<HotZone> hot_zone_ = nullptr;
  bool shown_ = false;
  gfx::SlideAnimation slide_{this};
  base::RepeatingTimer watch_;
  base::OneShotTimer grace_;
  base::CallbackListSubscription hidden_changed_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_CAPTION_STRIP_WIN_H_
