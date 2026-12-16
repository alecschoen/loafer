// Loafer (LOAF-344): switching tabs cross-fades the page. Each tab is a page
// of its own, so the one going away is kept as it was last drawn and laid
// over the next, fading out over 160 ms -- 120 at most under reduced motion,
// which keeps the fade (LOAF-176: reduced, not off).
//
// The picture is the old page's own layers, not a copy of its pixels: its
// native window's layer tree is recreated (wm::RecreateLayers, as Chromium's
// WebContentsCloseHandler keeps a closing tab on screen), the window carrying
// on with the new layers while the old ones -- still showing the page's last
// surface -- move here. Nothing is read back or drawn again, and the surface
// held is the one the hidden tab keeps for a while anyway; it is let go the
// moment the fade ends, is cancelled, or the card moves. A copy request, as
// the frozen page (LOAF-129) makes, lands a frame or more after the switch:
// too late for a picture that has to be there in the switch's first frame.
//
// A native view on BrowserView just above the page's card -- below the
// loading line and the sidebar, so a peek still slides over it -- placed on
// the card at each switch; it takes no events and the layout leaves it alone.
//
// Not on a new tab's first paint (nothing of it drawn yet to fade onto), not
// between a split's halves (both stay on screen), not when the old tab left
// the window or while a frozen picture is up, and not at all under
// --loafer-no-animations, where the view isn't even made. A split fades as
// one: both halves and the gap between them in one layer.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_TAB_FADE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_TAB_FADE_H_

#include <memory>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/view.h"
#include "ui/views/view_observer.h"

class BrowserView;
class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace ui {
class Layer;
class LayerTreeOwner;
}

class LoaferTabFade : public views::View, public views::ViewObserver {
  METADATA_HEADER(LoaferTabFade, views::View)

 public:
  // The fade's full length, before loafer::motion::Duration() scales it.
  static constexpr base::TimeDelta kFade = base::Milliseconds(160);

  // Normal windows, with motion on.
  static bool WantsFade(BrowserWindowInterface* browser);
  static LoaferTabFade* FindIn(BrowserView* browser_view);
  // While a frozen picture (LOAF-129) is up in the window: no fade starts,
  // and one under way ends. Let go a task later, so the switch that takes
  // the picture down doesn't fade either, whichever of the tab strip's
  // observers hears of it first.
  static void SetHeld(BrowserView* browser_view, bool held);

  explicit LoaferTabFade(BrowserView* browser_view);
  LoaferTabFade(const LoaferTabFade&) = delete;
  LoaferTabFade& operator=(const LoaferTabFade&) = delete;
  ~LoaferTabFade() override;

  // From BrowserView::OnActiveTabChanged, before the card lets go of the
  // pages on screen: keeps them, to fade out over |new_contents|.
  void Capture(content::WebContents* old_contents,
               content::WebContents* new_contents);
  // Ends the fade at once, letting go of the picture.
  void Cancel();

  // views::ViewObserver, on the page's card:
  void OnViewBoundsChanged(views::View* observed_view) override;
  void OnViewIsDeleting(views::View* observed_view) override;

 private:
  // Lets go of the picture and stops watching the card.
  void Drop();
  void Hold(bool held);
  void Release(int hold);
  // The fade |fade| ran its course (posted: never inside the animator's own
  // notification).
  void Finished(int fade);

  const raw_ptr<BrowserView> browser_view_;
  base::ScopedObservation<views::View, views::ViewObserver> card_observation_{
      this};
  // The picture while it fades, faded as a whole: a split's gap at the
  // bottom, then each page's card, clipped to its corners, holding that
  // page's old layer tree.
  std::unique_ptr<ui::Layer> picture_;
  std::unique_ptr<ui::Layer> gap_;
  std::vector<std::unique_ptr<ui::Layer>> cards_;
  std::vector<std::unique_ptr<ui::LayerTreeOwner>> pages_;
  // Counts fades, so a late "finished" never ends a newer one.
  int fade_ = 0;
  bool held_ = false;
  // Counts holds, so a release posted for an older one doesn't end a newer.
  int hold_ = 0;
  base::WeakPtrFactory<LoaferTabFade> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_TAB_FADE_H_
