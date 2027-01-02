// Loafer (LOAF-481): Windows' minimise, maximise and close for a window
// Loafer draws whole -- the Settings window -- where no BrowserFrameViewWin
// owns Chromium's own (WindowsCaptionButton needs one). Drawn as those are:
// 46 wide, Windows' glyphs from the same painter, and hovered as Loafer's
// main window hovers them, close included -- the glyph's colour at 10%,
// 20% pressed, never Windows' red (2026-12-01).
//
// The owner places it, gives it the glyphs' colour, and asks HitTestButtons
// in its non-client hit test: maximise answers HTMAXBUTTON on Windows 11,
// which brings Snap Layouts, the others HTCLIENT, as the main window's do
// (LOAF-476). Paints to a layer, so it draws over the page's web contents.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_BUTTONS_WIN_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_BUTTONS_WIN_H_

#include "base/functional/callback_forward.h"
#include "base/memory/raw_ptr.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/view.h"
#include "ui/views/view_targeter_delegate.h"

namespace gfx {
class Point;
class Rect;
}

class LoaferWindowButtons : public views::View,
                            public views::ViewTargeterDelegate {
  METADATA_HEADER(LoaferWindowButtons, views::View)

 public:
  static constexpr int kButtonWidth = 46;
  static constexpr int kHeight = 32;

  LoaferWindowButtons(base::RepeatingClosure minimise,
                      base::RepeatingClosure toggle_maximise,
                      base::RepeatingClosure close);
  LoaferWindowButtons(const LoaferWindowButtons&) = delete;
  LoaferWindowButtons& operator=(const LoaferWindowButtons&) = delete;
  ~LoaferWindowButtons() override;

  // The glyphs' colour: the page's text colour on its space.
  void SetColor(SkColor color);
  SkColor color() const { return color_; }
  // Maximise shows restore's glyph while maximised.
  void SetMaximized(bool maximized);
  bool maximized() const { return maximized_; }

  // The window's top edge over the buttons, |height| tall: it resizes unless
  // the window is maximised. A press there is offered to the view under it
  // before Windows gets it, so the buttons aren't there for it (LOAF-669).
  void SetResizeEdge(int height) { resize_edge_ = height; }

  // What the window is at |point|, in this view's coordinates: HTMAXBUTTON
  // over maximise on Windows 11, HTCLIENT over a button, else HTNOWHERE.
  int HitTestButtons(const gfx::Point& point) const;

  // views::View:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override;
  void Layout(PassKey) override;

  // views::ViewTargeterDelegate:
  bool DoesIntersectRect(const views::View* target,
                         const gfx::Rect& rect) const override;

 private:
  class Button;

  SkColor color_ = SK_ColorWHITE;
  bool maximized_ = false;
  int resize_edge_ = 0;
  raw_ptr<Button> minimise_ = nullptr;
  raw_ptr<Button> maximise_ = nullptr;
  raw_ptr<Button> close_ = nullptr;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_BUTTONS_WIN_H_
