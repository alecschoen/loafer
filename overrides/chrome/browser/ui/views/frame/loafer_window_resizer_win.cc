#include "chrome/browser/ui/views/frame/loafer_window_resizer_win.h"

#include <windows.h>

#include <windowsx.h>

#include <algorithm>
#include <utility>

#include "ui/aura/window.h"
#include "ui/display/win/screen_win.h"
#include "ui/events/event.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/widget/widget.h"
#include "ui/views/win/hwnd_util.h"

namespace {

bool HoldsLeft(int edge) {
  return edge == HTLEFT || edge == HTTOPLEFT || edge == HTBOTTOMLEFT;
}
bool HoldsRight(int edge) {
  return edge == HTRIGHT || edge == HTTOPRIGHT || edge == HTBOTTOMRIGHT;
}
bool HoldsTop(int edge) {
  return edge == HTTOP || edge == HTTOPLEFT || edge == HTTOPRIGHT;
}
bool HoldsBottom(int edge) {
  return edge == HTBOTTOM || edge == HTBOTTOMLEFT || edge == HTBOTTOMRIGHT;
}

// Where the pointer was for the message being handled: a press's and a
// release's own place, whatever it has done since.
gfx::Point MessagePointer() {
  const DWORD at = ::GetMessagePos();
  return gfx::Point(GET_X_LPARAM(at), GET_Y_LPARAM(at));
}

gfx::Rect WindowRect(HWND hwnd) {
  RECT rect = {};
  ::GetWindowRect(hwnd, &rect);
  return gfx::Rect(rect);
}

}  // namespace

LoaferWindowResizer::LoaferWindowResizer(views::Widget* widget,
                                         HitTest hit_test)
    : widget_(widget),
      window_(widget->GetNativeWindow()),
      hit_test_(std::move(hit_test)) {
  window_->AddPreTargetHandler(this);
}

LoaferWindowResizer::~LoaferWindowResizer() {
  window_->RemovePreTargetHandler(this);
}

void LoaferWindowResizer::OnMouseEvent(ui::MouseEvent* event) {
  if (edge_ == HTNOWHERE) {
    if (event->type() != ui::EventType::kMousePressed ||
        !event->IsOnlyLeftMouseButton()) {
      return;
    }
    gfx::Point point = event->location();
    aura::Window::ConvertPointToTarget(
        static_cast<aura::Window*>(event->target()), window_, &point);
    const int edge = hit_test_.Run(point);
    if (HoldsLeft(edge) || HoldsRight(edge) || HoldsTop(edge) ||
        HoldsBottom(edge)) {
      Begin(edge);
      event->SetHandled();
    }
    return;
  }

  switch (event->type()) {
    case ui::EventType::kMouseDragged: {
      // Where it is now, not where it was for this move: they can queue up
      // behind the page's drawing.
      POINT at;
      if (::GetCursorPos(&at)) {
        MoveTo(gfx::Point(at));
      }
      event->SetHandled();
      break;
    }
    case ui::EventType::kMouseReleased:
      if (event->changed_button_flags() & ui::EF_LEFT_MOUSE_BUTTON) {
        MoveTo(MessagePointer());
        End();
      }
      event->SetHandled();
      break;
    case ui::EventType::kMousePressed:
      event->SetHandled();  // another button, meanwhile
      break;
    case ui::EventType::kMouseMoved:
    case ui::EventType::kMouseCaptureChanged:
      // Let go where nobody told us, or taken by something else.
      End();
      break;
    default:
      break;
  }
}

void LoaferWindowResizer::Begin(int edge) {
  edge_ = edge;
  pressed_at_ = MessagePointer();
  start_ = WindowRect(views::HWNDForWidget(widget_));
  window_->SetCapture();
}

void LoaferWindowResizer::MoveTo(const gfx::Point& pointer) {
  const HWND hwnd = views::HWNDForWidget(widget_);
  // No smaller than its smallest, or than it was on a screen with no room.
  gfx::Size smallest = display::win::GetScreenWin()->DIPToScreenSize(
      hwnd, widget_->GetMinimumSize());
  smallest.SetToMin(start_.size());

  const gfx::Vector2d by = pointer - pressed_at_;
  int left = start_.x(), top = start_.y();
  int right = start_.right(), bottom = start_.bottom();
  if (HoldsLeft(edge_)) {
    left = std::min(left + by.x(), right - smallest.width());
  } else if (HoldsRight(edge_)) {
    right = std::max(right + by.x(), left + smallest.width());
  }
  if (HoldsTop(edge_)) {
    top = std::min(top + by.y(), bottom - smallest.height());
  } else if (HoldsBottom(edge_)) {
    bottom = std::max(bottom + by.y(), top + smallest.height());
  }
  const gfx::Rect to(left, top, right - left, bottom - top);
  if (to == WindowRect(hwnd)) {
    return;
  }
  ::SetWindowPos(hwnd, nullptr, to.x(), to.y(), to.width(), to.height(),
                 SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE);
}

void LoaferWindowResizer::End() {
  edge_ = HTNOWHERE;
  if (window_->HasCapture()) {
    window_->ReleaseCapture();
  }
}
