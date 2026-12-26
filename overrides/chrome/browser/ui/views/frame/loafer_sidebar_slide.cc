#include "chrome/browser/ui/views/frame/loafer_sidebar_slide.h"

#include <algorithm>
#include <cmath>
#include <memory>

#include "base/numerics/safe_conversions.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"
#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"
#include "ui/aura/window.h"
#include "ui/base/class_property.h"
#include "ui/compositor/layer.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/widget/widget.h"

DEFINE_UI_CLASS_PROPERTY_TYPE(LoaferSidebarSlide*)

DEFINE_OWNED_UI_CLASS_PROPERTY_KEY(LoaferSidebarSlide, kLoaferSidebarSlideKey)

LoaferSidebarSlide::LoaferSidebarSlide(VerticalTabStripRegionView* region)
    : region_(region) {}

LoaferSidebarSlide::~LoaferSidebarSlide() = default;

// static
LoaferSidebarSlide* LoaferSidebarSlide::Get(const views::View* region) {
  return region ? region->GetProperty(kLoaferSidebarSlideKey) : nullptr;
}

// static
void LoaferSidebarSlide::Start(VerticalTabStripRegionView* region,
                               bool from_peek) {
  if (!region) {
    return;
  }
  LoaferSidebarSlide* slide = Get(region);
  if (!slide) {
    slide = region->SetProperty(kLoaferSidebarSlideKey,
                                std::make_unique<LoaferSidebarSlide>(region));
  }
  slide->Begin(from_peek);
}

// static
bool LoaferSidebarSlide::Sliding(const views::View* region) {
  const LoaferSidebarSlide* slide = Get(region);
  return slide && slide->sliding();
}

// static
std::optional<int> LoaferSidebarSlide::PageRoom(
    VerticalTabStripRegionView* region,
    int docked_width) {
  const LoaferSidebarSlide* slide = Get(region);
  if (!slide || !slide->sliding()) {
    return std::nullopt;
  }
  const int width = slide->Width(docked_width);
  // Reduced: the page keeps the sidebar's room while it fades out, and has
  // made it already as it fades in.
  if (slide->reduced_) {
    return width;
  }
  return base::ClampRound(slide->value_ * width);
}

// static
int LoaferSidebarSlide::PageMargin(VerticalTabStripRegionView* region,
                                   int docked_width,
                                   int margin) {
  const LoaferSidebarSlide* slide = Get(region);
  if (!slide || !slide->sliding()) {
    return docked_width > 0 ? 0 : margin;
  }
  // Reduced: the sidebar's room is kept, or made already (PageRoom).
  return slide->reduced_
             ? 0
             : base::ClampRound((1.0 - slide->value_) * margin);
}

// static
std::optional<gfx::Rect> LoaferSidebarSlide::RegionBounds(
    VerticalTabStripRegionView* region,
    const gfx::Rect& laid_out,
    int docked_width) {
  const LoaferSidebarSlide* slide = Get(region);
  if (!slide || !slide->sliding() || slide->from_peek_) {
    return std::nullopt;
  }
  if (LoaferSidebarPeek* peek = region->loafer_peek();
      peek && peek->IsPeeking()) {
    return std::nullopt;
  }
  const int width = slide->Width(docked_width);
  // Its right edge where the page's room ends. A column of it stays in the
  // window: a native view with nothing on screen is hidden
  // (NativeViewHost::Layout), and has to draw afresh when it comes back
  // (LOAF-207).
  const int offset =
      slide->reduced_
          ? 0
          : std::min(base::ClampRound((1.0 - slide->value_) * width),
                     width - 1);
  return gfx::Rect(laid_out.x() - offset, laid_out.y(), width,
                   laid_out.height());
}

void LoaferSidebarSlide::Begin(bool from_peek) {
  // This window's own state (LOAF-378), set before the slide starts.
  const LoaferSidebarPeek* peek = region_->loafer_peek();
  const bool hiding = peek ? peek->UserHidden() : loafer::shell::SidebarHidden();
  const base::TimeDelta full =
      loafer::motion::Duration(loafer::motion::kStandard);
  views::Widget* widget = region_->GetWidget();
  // Nothing to see: off, a window not on screen, or fullscreen, where the
  // sidebar is hidden either way.
  if (!full.is_positive() || !widget || !widget->IsVisible() ||
      widget->IsMinimized() || widget->IsFullscreen()) {
    return;
  }
  if (!sliding_) {
    value_ = hiding ? 1.0 : 0.0;
    if (hiding) {
      // Still laid out docked: the setting changed, the layout hasn't run.
      width_ = region_->width();
    }
  }
  from_ = value_;
  to_ = hiding ? 0.0 : 1.0;
  reduced_ = loafer::motion::Reduced();
  // Turned round mid-way, the sidebar is on screen, sliding: it slides.
  from_peek_ = from_peek && !sliding_;
  if (from_ == to_) {
    return;
  }
  // A turn mid-way takes as long as the way back is.
  animation_.SetDuration(full * std::abs(to_ - from_));
  sliding_ = true;
  if (!animation_.is_animating()) {
    animation_.Start();
  }
  ApplyOpacity(from_peek_ ? 1.0f : static_cast<float>(value_));
  Relayout();
}

int LoaferSidebarSlide::Width(int docked_width) const {
  if (docked_width > 0) {
    return docked_width;
  }
  return width_ > 0 ? width_ : region_->loafer_docked_width();
}

void LoaferSidebarSlide::AnimationProgressed(const gfx::Animation* animation) {
  // Ease-out cubic, as loafer_motion.css's --loafer-ease.
  const double t = 1.0 - std::pow(1.0 - animation_.GetCurrentValue(), 3);
  value_ = from_ + (to_ - from_) * t;
  ApplyOpacity(from_peek_ ? 1.0f : static_cast<float>(value_));
  Relayout();
}

void LoaferSidebarSlide::AnimationEnded(const gfx::Animation* animation) {
  value_ = to_;
  sliding_ = false;
  ApplyOpacity(1.0f);
  Relayout();
  // Gone: the region parks the sidebar page now (LOAF-207).
  region_->InvalidateLayout();
}

void LoaferSidebarSlide::ApplyOpacity(float opacity) {
  // Never quite 0: a window shown at 0 opacity is a DCHECK in aura (Window::
  // Show), and NativeViewHost shows the page's window again as it slides
  // back into the window from out of sight.
  constexpr float kLeast = 0.01f;
  opacity = std::max(opacity, kLeast);
  LoaferSidebarWebView* web_view = LoaferSidebarWebView::FindIn(region_);
  aura::Window* window = web_view && web_view->holder()
                             ? web_view->holder()->native_view()
                             : nullptr;
  if (window && window->layer() && window->layer()->opacity() != opacity) {
    window->layer()->SetOpacity(opacity);
  }
}

void LoaferSidebarSlide::Relayout() {
  if (views::View* parent = region_->parent()) {
    parent->InvalidateLayout();
  }
}
