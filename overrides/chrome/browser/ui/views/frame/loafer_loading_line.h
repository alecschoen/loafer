// Loafer (LOAF-278): the page's loading line -- a short pill in the middle
// of the margin above the page, in the empty window's shade of the space,
// that pops in from its middle to one width and loops a lighter glint along
// it while the page loads, then shrinks back into its middle as it fades.
// In F11, where there is no margin, just inside the page's top edge.
//
// It no longer follows the load's progress: growing in steps with it read as
// jerky (Alec, 2026-10-16), and a smooth pop and a steady loop say "loading"
// as well.
//
// A native view on BrowserView beside the page's card, placing itself from
// the card's bounds; it takes no events and the layout leaves it alone. Two
// solid-colour layers draw it, the glint inside the fill, which clips: no
// painting. They move on the compositor's own frames (a
// CompositorAnimationObserver), by time and to the sub-pixel, and nothing
// runs while no page is loading.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_LOADING_LINE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_LOADING_LINE_H_

#include <memory>

#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/compositor/compositor_animation_observer.h"
#include "ui/views/view.h"
#include "ui/views/view_observer.h"

class BrowserView;
class BrowserWindowInterface;

namespace ui {
class LayerSolidColor;
}

class LoaferLoadingLine : public views::View,
                          public views::ViewObserver,
                          public TabStripModelObserver,
                          public content::WebContentsObserver,
                          public ui::CompositorAnimationObserver {
  METADATA_HEADER(LoaferLoadingLine, views::View)

 public:
  // The line's thickness, a share of the top margin's (Alec, 2026-10-16:
  // proportionate to it, 80% to start, then 60%, then 40%), never thinner than
  // kMinHeight; in F11, over the page, kFullscreenHeight.
  static constexpr float kMarginShare = 0.4f;
  static constexpr int kMinHeight = 2;
  static constexpr int kFullscreenHeight = 3;
  // And this share of the card's width.
  static constexpr float kTrackShare = 0.15f;

  // Normal windows only: a popup's page has its own bar (LOAF-268).
  static bool WantsLine(BrowserWindowInterface* browser);

  explicit LoaferLoadingLine(BrowserView* browser_view);
  LoaferLoadingLine(const LoaferLoadingLine&) = delete;
  LoaferLoadingLine& operator=(const LoaferLoadingLine&) = delete;
  ~LoaferLoadingLine() override;

  // views::View:
  void OnThemeChanged() override;

  // views::ViewObserver, on the page's card:
  void OnViewBoundsChanged(views::View* observed_view) override;
  void OnViewIsDeleting(views::View* observed_view) override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;

  // content::WebContentsObserver, on the tab on screen:
  void DidStartLoading() override;
  void DidStopLoading() override;
  void DidToggleFullscreenModeForTab(bool entered_fullscreen,
                                     bool will_cause_resize) override;
  void WebContentsDestroyed() override;

  // ui::CompositorAnimationObserver, a frame of the line's motion:
  void OnAnimationStep(base::TimeTicks timestamp) override;
  void OnCompositingShuttingDown(ui::Compositor* compositor) override;

 private:
  // The tab on screen changed: follow |contents| (none: the empty window).
  void Watch(content::WebContents* contents);
  // Whether the tab on screen is loading, as Chromium's spinner asks it.
  void Update();
  void Begin();
  void Finish();
  void FadeOut();
  void HideNow();
  // On the window's compositor's frames while the line shows, or not.
  void SetAnimating(bool animating);
  // Pop towards |size|: 1 the whole line, 0 nothing, from where it is now.
  void SizeTo(double size);
  // The load stopped and didn't start again within the grace.
  void Stopped();
  void Place();
  void Draw();
  void UpdateColors();
  // The thickness now: the margin's share, or F11's.
  int Thickness() const;

  const raw_ptr<BrowserView> browser_view_;
  base::ScopedObservation<views::View, views::ViewObserver> card_observation_{
      this};
  std::unique_ptr<ui::LayerSolidColor> fill_;
  std::unique_ptr<ui::LayerSolidColor> glint_;
  // The compositor stepping the line, while it shows.
  raw_ptr<ui::Compositor> compositor_ = nullptr;
  // When the glint started its passes.
  base::TimeTicks sweep_start_;
  // Shown a moment after a load starts, so a quick one never flashes it.
  base::OneShotTimer delay_;
  // A load that stops and starts again at once -- a redirect -- carries on
  // rather than filling, fading and coming back.
  base::OneShotTimer stop_grace_;
  // Done: the line shrinks and fades, then goes.
  base::OneShotTimer gone_;
  bool loading_ = false;
  bool shown_ = false;
  // Still (LOAF-328): under reduced motion. No pop and no glint: the whole
  // line, fading in and out briefly.
  bool still_ = false;
  // How far the line is popped out, 0 to 1, and the pop under way: from,
  // to, and its start (null until the next frame stamps it).
  double size_ = 0;
  double size_from_ = 0;
  double size_to_ = 0;
  base::TimeTicks size_change_;
  // Where the glint is along its pass, 0 to 1.
  double phase_ = 0;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_LOADING_LINE_H_
