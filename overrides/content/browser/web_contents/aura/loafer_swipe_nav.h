// Loafer (LOAF-345): a two-finger touchpad swipe back or forward slides the
// page with the fingers, a picture of the page it goes to underneath, as
// Safari and Arc do. Chromium 155 only draws GestureNavSimple's arrow bubble
// on desktop (the old parallax slide was removed upstream, and back/forward
// transitions are Android's), so with Loafer's shell on this replaces it as
// the page's OverscrollControllerDelegate (web_contents_view_aura.cc, through
// gen-swipe-nav.py). --disable-features=LoaferShell keeps GestureNavSimple.
//
// The slide, over the page's card and clipped to its rounded corners:
//   - the page moves with the fingers. What moves is a mirror of the page's
//     layer (wm-style, ui::Layer::Mirror), live, in a layer of ours laid over
//     the page's native view; the page itself stays where it is, so input,
//     occlusion and the window's own layers are untouched.
//   - underneath, at a parallax (30% of the travel), the picture of the
//     history entry it goes to: taken just before a navigation leaves a
//     page, one per NavigationEntry, in memory only. With none -- a pushState
//     entry, a restored session, one dropped for memory -- a card in the
//     page's background colour with its favicon and title.
//   - let go past 40% of the page's width, or flicked (the fingers going
//     1100 dips/s as they lift), it completes: the page slides out, the
//     navigation runs and the picture stays over the new page until its
//     first visually non-empty paint (a bfcache restore, a same-document
//     one: as it commits), at most a second, then fades. Otherwise it
//     springs back. The decision is the controller's call into
//     LoaferShouldComplete(), which judges by the page's width rather than
//     the display's.
//   - back on a tab's first page that came from a link (LOAF-184) closes it
//     to its opener: the opener's current frame underneath, the tab closed
//     once the page has slid out.
//
// Motion as Loafer's motion.h has it, read here as content can't use
// chrome/: under reduced motion nothing moves -- the picture cross-fades over
// the page as the fingers go, and completes or cancels the same way; under
// --loafer-no-animations nothing is drawn and a completed swipe just
// navigates; --loafer-motion-scale slows the settling, for checks.
//
// Which way is back goes by the fingers, not the scroll: with natural
// scrolling off the scroll runs against them, which Wayland's
// axis_relative_direction says (ui::LoaferHorizontalScrollInverted()).
#ifndef CONTENT_BROWSER_WEB_CONTENTS_AURA_LOAFER_SWIPE_NAV_H_
#define CONTENT_BROWSER_WEB_CONTENTS_AURA_LOAFER_SWIPE_NAV_H_

#include <deque>
#include <memory>
#include <optional>
#include <utility>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "content/browser/renderer_host/overscroll_controller_delegate.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/aura/window.h"
#include "ui/aura/window_observer.h"
#include "ui/gfx/animation/animation_delegate.h"

namespace gfx {
class LinearAnimation;
}

namespace ui {
class Layer;
}

namespace content {

class WebContentsImpl;

class LoaferSwipeNav : public OverscrollControllerDelegate,
                       public WebContentsObserver,
                       public aura::WindowObserver,
                       public gfx::AnimationDelegate {
 public:
  // Loafer's shell is on: not switched off with
  // --disable-features=LoaferShell (kLoaferShell lives in chrome/, so it is
  // asked for by name).
  static bool Wanted();

  explicit LoaferSwipeNav(WebContentsImpl* web_contents);
  LoaferSwipeNav(const LoaferSwipeNav&) = delete;
  LoaferSwipeNav& operator=(const LoaferSwipeNav&) = delete;
  ~LoaferSwipeNav() override;

  // OverscrollControllerDelegate:
  gfx::Size GetDisplaySize() const override;
  bool OnOverscrollUpdate(float delta_x) override;
  void OnOverscrollComplete(OverscrollMode overscroll_mode) override;
  void OnOverscrollModeChange(OverscrollMode old_mode,
                              OverscrollMode new_mode,
                              OverscrollSource source,
                              cc::OverscrollBehavior behavior) override;
  std::optional<float> GetMaxOverscrollDelta() const override;
  std::optional<bool> LoaferShouldComplete(float distance,
                                           float speed) const override;

  // WebContentsObserver:
  void DidStartNavigation(NavigationHandle* navigation_handle) override;
  void DidFinishNavigation(NavigationHandle* navigation_handle) override;
  void DidFirstVisuallyNonEmptyPaint() override;
  void OnVisibilityChanged(Visibility visibility) override;
  void AboutToBeDiscarded(WebContents* new_contents) override;
  void WasDiscarded() override;

  // aura::WindowObserver, on the page's native view while the slide is up:
  void OnWindowBoundsChanged(aura::Window* window,
                             const gfx::Rect& old_bounds,
                             const gfx::Rect& new_bounds,
                             ui::PropertyChangeReason reason) override;
  void OnWindowParentChanged(aura::Window* window,
                             aura::Window* parent) override;
  void OnWindowRemovingFromRootWindow(aura::Window* window,
                                      aura::Window* new_root) override;
  void OnWindowDestroying(aura::Window* window) override;

  // gfx::AnimationDelegate:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;
  void AnimationCanceled(const gfx::Animation* animation) override;

 private:
  class Underneath;
  class Shadow;

  enum class Phase {
    kIdle,
    kDragging,    // following the fingers
    kSettling,    // springing back
    kCompleting,  // sliding out (or, reduced, fading the picture in)
    kHolding,     // the picture over the new page, until it paints
    kFading,      // the picture fading off it
  };

  // The swipe's start: what it goes to, and the layers.
  void Start(OverscrollMode mode, OverscrollSource source);
  void BuildLayers();
  // Places the layers for the page moved |offset_| dips.
  void Layout();
  void SpringBack();
  void Complete();
  // The page is off the card: hold the picture until the new page paints,
  // or close the tab for its opener.
  void OnSlidOut();
  // Runs the navigation (not the close to the opener: that waits for the
  // slide to end).
  void Navigate();
  // The new page is ready (or the hold timed out): the picture fades, after
  // |delay|.
  void Release(base::TimeDelta delay);
  void StartFade();
  void Animate(Phase phase, base::TimeDelta duration);
  // Takes everything down at once.
  void Finish();
  // And ignores the rest of the swipe: the tab was hidden, the card moved.
  void Abort();

  // How fast the fingers were going as the gesture ended, in dips/s along
  // the swipe: over its last 80 ms, 0 if they had stopped.
  float FingerSpeed() const;

  // A picture of the page on screen, for its history entry.
  void CapturePage();
  void OnPagePicture(int entry_id,
                     gfx::Size dip_size,
                     SkColor background,
                     const CopyFromSurfaceResult& result);
  void OnOpenerPicture(int swipe,
                       gfx::Size dip_size,
                       const CopyFromSurfaceResult& result);
  // Lets go of this tab's pictures (discarded, hidden a while).
  void DropPictures();

  raw_ptr<WebContentsImpl> web_contents_;

  Phase phase_ = Phase::kIdle;
  // The controller's mode while a swipe this delegate took is on; NONE when
  // it ignored one (overscroll-behavior, nowhere to go).
  OverscrollMode mode_ = OVERSCROLL_NONE;
  OverscrollSource source_ = OverscrollSource::NONE;
  bool back_ = false;
  bool to_opener_ = false;
  bool reduced_ = false;
  // Which way the page moves on screen: +1 right, -1 left.
  int direction_ = 1;
  // The page's width, how far the fingers have taken it and how far it has
  // moved on screen, in dips.
  float width_ = 0.f;
  float travel_ = 0.f;
  float offset_ = 0.f;
  // The fingers' recent travel, for their speed as they lift: a touchpad's
  // fling start never reaches the overscroll controller (the browser's fling
  // controller takes it and sends momentum scrolls), so its velocity can't
  // say what a flick is.
  std::deque<std::pair<base::TimeTicks, float>> samples_;
  // An animation's start and end, in offset (or opacity under reduced
  // motion).
  float from_ = 0.f;
  float to_ = 0.f;
  // Counts swipes, so a late opener picture lands only on its own.
  int swipe_ = 0;
  // The navigation ran and its page is ready (or failed): fade once the
  // slide-out ends.
  bool released_ = false;
  base::TimeDelta release_delay_;

  // The page's native view, which the layers sit over.
  raw_ptr<aura::Window> window_ = nullptr;
  std::unique_ptr<ui::Layer> root_;
  std::unique_ptr<Underneath> underneath_;
  std::unique_ptr<Shadow> shadow_;
  std::unique_ptr<ui::Layer> page_;
  std::unique_ptr<gfx::LinearAnimation> animation_;
  base::OneShotTimer release_timer_;
  base::OneShotTimer timeout_timer_;
  base::OneShotTimer hidden_timer_;
  base::ScopedObservation<aura::Window, aura::WindowObserver>
      window_observation_{this};

  // The last picture asked for, so a swipe's own and its navigation's don't
  // both read the page back.
  int last_capture_entry_ = 0;
  base::TimeTicks last_capture_time_;

  base::WeakPtrFactory<LoaferSwipeNav> swipe_weak_factory_{this};
};

}  // namespace content

#endif  // CONTENT_BROWSER_WEB_CONTENTS_AURA_LOAFER_SWIPE_NAV_H_
