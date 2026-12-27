// Loafer (LOAF-662): resizes a see-through window on Windows by its edges.
// Windows starts a resize only for a window with its own sizing border
// (WS_THICKFRAME), and Chromium takes that from every translucent one, as the
// two can't go together: the Settings window, which draws its own shadow and
// round corners, answered HTLEFT and the rest, the pointer turned into the
// arrows, and nothing came of the press.
//
// So the press is taken here, before the window's views, and the window
// follows the pointer until it is let go. In screen pixels throughout: the
// sides not held stay where they are at any scale.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_RESIZER_WIN_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_RESIZER_WIN_H_

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "ui/base/hit_test.h"
#include "ui/events/event_handler.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"

namespace aura {
class Window;
}

namespace views {
class Widget;
}

class LoaferWindowResizer : public ui::EventHandler {
 public:
  // |hit_test| answers as a non-client hit test does for a point of the
  // widget; the eight resize codes are what this acts on.
  using HitTest = base::RepeatingCallback<int(const gfx::Point&)>;

  // |widget| is shown whole and outlives this.
  LoaferWindowResizer(views::Widget* widget, HitTest hit_test);
  LoaferWindowResizer(const LoaferWindowResizer&) = delete;
  LoaferWindowResizer& operator=(const LoaferWindowResizer&) = delete;
  ~LoaferWindowResizer() override;

  // ui::EventHandler:
  void OnMouseEvent(ui::MouseEvent* event) override;

 private:
  void Begin(int edge);
  // The window's held sides to where the pointer, at |pointer| on the
  // screen, has taken them.
  void MoveTo(const gfx::Point& pointer);
  void End();

  const raw_ptr<views::Widget> widget_;
  const raw_ptr<aura::Window> window_;
  const HitTest hit_test_;

  // The edge held, HTNOWHERE when none is.
  int edge_ = HTNOWHERE;
  // Where the pointer took it, and the window then: screen pixels.
  gfx::Point pressed_at_;
  gfx::Rect start_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_WINDOW_RESIZER_WIN_H_
