#include "chrome/browser/ui/views/frame/loafer_resize_handle.h"

#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/tabs/vertical_tab_strip_state.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/cursor/cursor.h"
#include "ui/base/cursor/mojom/cursor_type.mojom-shared.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/compositor/layer.h"
#include "ui/events/event.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/view_utils.h"

namespace {

constexpr base::TimeDelta kShowDelay = base::Milliseconds(200);
// Two presses this close are a double-click, whether or not the platform
// marked the second one so (UI DevTools' synthetic events don't).
constexpr base::TimeDelta kDoubleClick = base::Milliseconds(500);

// Where the pointer is on the screen: the handle moves with the width it
// sets, so its own coordinates don't hold still through a drag.
int ScreenX(const views::View* view, const ui::MouseEvent& event) {
  gfx::Point p = event.location();
  views::View::ConvertPointToScreen(view, &p);
  return p.x();
}

}  // namespace

LoaferResizeHandle::LoaferResizeHandle(BrowserView* browser_view,
                                       VerticalTabStripRegionView* region)
    : browser_view_(browser_view), region_(region) {
  GetViewAccessibility().SetRole(ax::mojom::Role::kSplitter);
  GetViewAccessibility().SetName(u"Sidebar width");
  // Over the sidebar page, a native view with a layer of its own.
  SetPaintToLayer();
  layer()->SetFillsBoundsOpaquely(false);
}

LoaferResizeHandle::~LoaferResizeHandle() = default;

// static
bool LoaferResizeHandle::IsAt(const views::View* browser_view,
                              const gfx::Point& point) {
  for (const views::View* child : browser_view->children()) {
    if (views::IsViewClass<LoaferResizeHandle>(child)) {
      return child->GetVisible() && child->bounds().Contains(point);
    }
  }
  return false;
}

VerticalTabStripRegionView* LoaferResizeHandle::region() {
  return views::AsViewClass<VerticalTabStripRegionView>(region_.view());
}

ui::Cursor LoaferResizeHandle::GetCursor(const ui::MouseEvent& event) {
  return ui::mojom::CursorType::kColumnResize;
}

bool LoaferResizeHandle::OnMousePressed(const ui::MouseEvent& event) {
  if (!event.IsOnlyLeftMouseButton()) {
    return false;
  }
  const base::TimeTicks now = base::TimeTicks::Now();
  const bool double_click = (event.flags() & ui::EF_IS_DOUBLE_CLICK) ||
                            now - last_press_ < kDoubleClick;
  last_press_ = now;
  if (double_click) {
    last_press_ = base::TimeTicks();
    start_x_.reset();
    if (VerticalTabStripRegionView* r = region()) {
      r->LoaferSetWidth(tabs::kVerticalTabStripDefaultUncollapsedWidth,
                        /*done=*/true);
    }
    return true;
  }
  VerticalTabStripRegionView* r = region();
  if (!r) {
    return false;
  }
  start_x_ = ScreenX(this, event);
  start_width_ = width_ = r->uncollapsed_width();
  SetLineShown(true);
  SchedulePaint();  // pressed: its colour
  return true;
}

bool LoaferResizeHandle::OnMouseDragged(const ui::MouseEvent& event) {
  if (!start_x_) {
    return false;
  }
  width_ = start_width_ + ScreenX(this, event) - *start_x_;
  // A drag, not a click: it doesn't make half of a double-click.
  if (width_ != start_width_) {
    last_press_ = base::TimeTicks();
  }
  if (VerticalTabStripRegionView* r = region()) {
    r->LoaferSetWidth(width_, /*done=*/false);
  }
  return true;
}

void LoaferResizeHandle::OnMouseReleased(const ui::MouseEvent& event) {
  OnMouseCaptureLost();
  if (!IsMouseHovered()) {
    SetLineShown(false);
  }
}

void LoaferResizeHandle::OnMouseCaptureLost() {
  if (start_x_) {
    start_x_.reset();
    SchedulePaint();
    if (VerticalTabStripRegionView* r = region()) {
      r->LoaferSetWidth(width_, /*done=*/true);
    }
  }
}

void LoaferResizeHandle::OnMouseEntered(const ui::MouseEvent& event) {
  show_timer_.Start(FROM_HERE, kShowDelay,
                    base::BindOnce(&LoaferResizeHandle::SetLineShown,
                                   base::Unretained(this), true));
}

void LoaferResizeHandle::OnMouseExited(const ui::MouseEvent& event) {
  show_timer_.Stop();
  if (!start_x_) {
    SetLineShown(false);
  }
}

void LoaferResizeHandle::SetLineShown(bool shown) {
  if (line_shown_ != shown) {
    line_shown_ = shown;
    SchedulePaint();
  }
}

SkColor LoaferResizeHandle::LineColor() const {
  // A selected row's colour, as a split's grip is (LOAF-175): the empty
  // window's shade it had was all but invisible on a light space
  // (2026-09-28). The window's menu colours are the space's (Loafer's
  // colour mixer); a window not coloured by its space gets Chromium's.
  if (const ui::ColorProvider* colors = GetColorProvider()) {
    return colors->GetColor(ui::kColorMenuItemBackgroundSelected);
  }
  return SkColorSetA(SK_ColorWHITE, 0x99);
}

void LoaferResizeHandle::OnPaint(gfx::Canvas* canvas) {
  if (!line_shown_) {
    return;
  }
  // The split's grip (LOAF-175, the maintainer's pick): a short pill in the
  // handle's middle. It was a line the height of the page's edge.
  const gfx::RectF line((width() - kLineWidth) / 2.0f,
                        (height() - kLineHeight) / 2.0f, kLineWidth,
                        kLineHeight);
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setColor(LineColor());
  canvas->DrawRoundRect(line, kLineWidth / 2.0f, flags);
}

BEGIN_METADATA(LoaferResizeHandle)
END_METADATA
