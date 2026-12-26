// The docked sidebar sliding away and back (LOAF-342). Ctrl+S or ▯ used to
// re-lay the window at once; now the sidebar slides out to the left, fading,
// while the page's card grows into its room, and back the same way -- the
// margin the page has without a sidebar opening between them on the way out.
// motion::kStandard, eased out; under --loafer-no-animations, nothing, the
// window laid out at once as before.
//
// Under reduced motion it keeps a fade (motion::kReduced) and nothing moves
// while it runs: hiding, the sidebar fades where it is and then the page
// takes its room; showing, the page makes room at once and the sidebar fades
// in there. Never one over the other: the sidebar page is see-through, and
// its rows fading over the page read as a smear.
//
// Laid out by position, as the peek's slide is: the sidebar page keeps its
// size, so it isn't laid out again each frame; the card is, as for a window
// resize. Its fade is on the sidebar page's own window -- a native view, which
// the region view's layer doesn't carry.
//
// Only the docked toggle: the peek (LOAF-78) keeps its own slide, and docking
// it from the peek moves only the page, the sidebar already on screen. Not in
// fullscreen, where the sidebar is hidden either way.
//
// One per sidebar region, made at the first toggle and owned by the region
// view (a class property), so it goes with the window.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_SLIDE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_SLIDE_H_

#include <optional>

#include "base/memory/raw_ptr.h"
#include "ui/gfx/animation/animation_delegate.h"
#include "ui/gfx/animation/linear_animation.h"
#include "ui/gfx/geometry/rect.h"

class VerticalTabStripRegionView;

namespace views {
class View;
}

class LoaferSidebarSlide : public gfx::AnimationDelegate {
 public:
  explicit LoaferSidebarSlide(VerticalTabStripRegionView* region);
  LoaferSidebarSlide(const LoaferSidebarSlide&) = delete;
  LoaferSidebarSlide& operator=(const LoaferSidebarSlide&) = delete;
  ~LoaferSidebarSlide() override;

  // From BrowserView as the hidden setting changes, before the peek hears of
  // it: slides |region|'s sidebar away, or back, by the setting as it now is.
  // |from_peek|: the peek was out, the sidebar already on screen. Pressed
  // again mid-way, it turns round from where it is.
  static void Start(VerticalTabStripRegionView* region, bool from_peek);
  // Sliding now: the region keeps the sidebar page where it is, not parked
  // (LOAF-207) until it's gone.
  static bool Sliding(const views::View* region);
  // For the tabbed layout: the room the page leaves the sidebar now, out of
  // |docked_width| -- the sidebar's laid-out width, or 0 while it's hidden,
  // for the width it had. None when not sliding.
  static std::optional<int> PageRoom(VerticalTabStripRegionView* region,
                                     int docked_width);
  // The margin between the sidebar and the page: none beside a docked one,
  // whose own room it is (LOAF-597), |margin| with it hidden, and in between
  // as it slides.
  static int PageMargin(VerticalTabStripRegionView* region,
                        int docked_width,
                        int margin);
  // ...and where the region goes: |laid_out| (docked, or the hidden
  // sidebar's hot zone) as the docked sidebar, moved left as far as it has
  // slid. None when not sliding, or while the peek is out, which places it.
  static std::optional<gfx::Rect> RegionBounds(
      VerticalTabStripRegionView* region,
      const gfx::Rect& laid_out,
      int docked_width);

  // gfx::AnimationDelegate:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;

 private:
  static LoaferSidebarSlide* Get(const views::View* region);
  void Begin(bool from_peek);
  bool sliding() const { return sliding_; }
  // The docked width this slide is out of.
  int Width(int docked_width) const;
  // The sidebar page's opacity, on its native window.
  void ApplyOpacity(float opacity);
  void Relayout();

  const raw_ptr<VerticalTabStripRegionView> region_;
  gfx::LinearAnimation animation_{this};
  bool sliding_ = false;
  bool reduced_ = false;
  bool from_peek_ = false;
  // 1 docked, 0 hidden; eased. From |from_| towards |to_| as the animation
  // runs.
  double value_ = 1.0;
  double from_ = 1.0;
  double to_ = 1.0;
  // The sidebar's width as it started hiding.
  int width_ = 0;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_SLIDE_H_
