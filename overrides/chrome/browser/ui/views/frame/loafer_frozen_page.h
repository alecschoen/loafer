// Loafer: the page a window was showing when its tab was taken into another
// window (LOAF-129), left there as Arc leaves it -- a still picture of the
// page, dimmed, where the page was. A click brings the tab back.
//
// A view with a layer of its own, in the page's card above its pages, so a
// peeking sidebar (LOAF-119) slides over it as over a page (LOAF-391). It was
// a child window, for the click: the page is a native window of its own and
// takes the pointer over any view. But a window draws above the window's
// whole view tree, peek included, wherever it's stacked -- the peek came out
// under the picture, only its shadow showing. Now, while it shows, the pages
// under it -- the empty window's, which is all there is to see there -- take
// no pointer, and the click reaches the picture.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_FROZEN_PAGE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_FROZEN_PAGE_H_

#include <memory>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/aura/window_tracker.h"
#include "ui/views/view.h"
#include "ui/views/view_observer.h"

class BrowserView;

class LoaferFrozenPage : public views::ViewObserver {
 public:
  explicit LoaferFrozenPage(BrowserView* browser_view);
  LoaferFrozenPage(const LoaferFrozenPage&) = delete;
  LoaferFrozenPage& operator=(const LoaferFrozenPage&) = delete;
  ~LoaferFrozenPage() override;

  // One picture of the card: the page, or a split's half (LOAF-115), with
  // where it was in the card -- empty for the whole card.
  struct Piece {
    Piece();
    Piece(const Piece&);
    Piece& operator=(const Piece&);
    ~Piece();
    gfx::ImageSkia image;
    gfx::Rect rect;
  };
  // Over the page from now on, |on_click| run by a click: |pieces| drawn as
  // the cards they were, |gap| between a split's two. Their images may still
  // be empty: white until SetImage() brings each.
  void Show(std::vector<Piece> pieces,
            SkColor gap,
            base::RepeatingClosure on_click);
  void SetImage(size_t piece, const gfx::ImageSkia& image);
  void Hide();
  bool IsShowing() const;

  // views::ViewObserver:
  void OnViewBoundsChanged(views::View* observed_view) override;
  void OnViewIsDeleting(views::View* observed_view) override;

 private:
  // The card's whole size; its pages' windows taking no pointer.
  void Follow();
  // The pages' own windows in the card take the pointer again.
  void ReleasePages();

  raw_ptr<BrowserView> browser_view_;
  // Owned by the card (multi_contents_view), as its last child.
  raw_ptr<views::View> view_ = nullptr;
  // The pages' windows made to take no pointer, to give it back.
  aura::WindowTracker pages_;
  base::ScopedObservation<views::View, views::ViewObserver> card_observation_{
      this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_FROZEN_PAGE_H_
