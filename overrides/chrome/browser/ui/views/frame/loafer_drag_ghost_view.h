// Loafer: the sidebar row being dragged, drawn over the whole window
// (LOAF-122). The sidebar is a page in its own view: whatever it draws stops
// at its edge, so its own ghost vanished behind the page's margin and the
// page. This view sits on top of everything in the browser view, takes no
// events, and draws the row as the sidebar captured it on the ghost's card.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_DRAG_GHOST_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_DRAG_GHOST_VIEW_H_

#include "base/functional/callback.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/views/view.h"

// How the ghost moves (LOAF-351), as the sidebar's own ghost does
// (sidebar.ts liftGhost, LOAF-337): lifted as it's picked up, growing to
// 1.04 over its deeper shadow. Through loafer::motion: nothing moves under
// --loafer-no-animations or reduced motion -- the ghost is then the flat card
// it always was -- and --loafer-motion-scale stretches it. Shared by the
// ghost over the window and the desktop drag's picture. (A tilt by sideways
// speed went in with the lift and came out again: "a bit tacky", Alec,
// 2026-10-20.)
class LoaferGhostMotion {
 public:
  // |changed| runs, at most once a frame, whenever lift() moved.
  explicit LoaferGhostMotion(base::RepeatingClosure changed);
  LoaferGhostMotion(const LoaferGhostMotion&) = delete;
  LoaferGhostMotion& operator=(const LoaferGhostMotion&) = delete;
  ~LoaferGhostMotion();

  // Picked up: the lift starts. |from|, if given, is carried on instead --
  // the same ghost, handed to the desktop's drag.
  void Start(const LoaferGhostMotion* from = nullptr);
  void Stop();

  // 0 on the ground, 1 lifted, eased.
  float lift() const { return lift_; }

 private:
  void Tick();

  base::RepeatingClosure changed_;
  bool running_ = false;
  base::TimeTicks start_;
  float lift_ = 0;
  base::RepeatingTimer timer_;
};

class LoaferDragGhostView : public views::View {
  METADATA_HEADER(LoaferDragGhostView, views::View)

 public:
  LoaferDragGhostView();
  LoaferDragGhostView(const LoaferDragGhostView&) = delete;
  LoaferDragGhostView& operator=(const LoaferDragGhostView&) = delete;
  ~LoaferDragGhostView() override;

  // |host|'s, added on top of everything in it if it has none.
  static LoaferDragGhostView* For(views::View* host);

  // The same card, as one image at |scale|: the drag image once the drag
  // leaves the window (LOAF-125), at |lift| (LoaferGhostMotion). kShadowRoom
  // is how far it reaches past the card on each side: the lifted shadow, and
  // the card grown.
  static gfx::ImageSkia Compose(const gfx::ImageSkia& row,
                                SkColor card,
                                int radius,
                                float scale,
                                float lift = 0);
  static constexpr int kShadowRoom = 40;

  // What to draw: the row as the sidebar drew it, on a card of |card| with
  // corners of |radius| -- the sidebar's .drag-ghost. Hidden until placed;
  // the lift starts.
  void SetContent(const gfx::ImageSkia& row, SkColor card, int radius);
  // The card's top left, in the host's coordinates; |visible| false hides it
  // (the pointer has left the window).
  void Place(const gfx::Point& origin, bool visible);
  // The drag is over.
  void Clear();

  const LoaferGhostMotion& motion() const { return motion_; }
  // For UI DevTools (verify-sidebar-motion.mjs).
  float GetLift() const { return motion_.lift(); }

  // views::View:
  void OnPaint(gfx::Canvas* canvas) override;

 private:
  gfx::ImageSkia row_;
  SkColor card_ = SK_ColorTRANSPARENT;
  int radius_ = 0;
  LoaferGhostMotion motion_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_DRAG_GHOST_VIEW_H_
