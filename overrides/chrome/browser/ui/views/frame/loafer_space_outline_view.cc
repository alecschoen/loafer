#include "chrome/browser/ui/views/frame/loafer_space_outline_view.h"

#include <memory>

#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/compositor/layer.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/view_utils.h"

namespace {
// One device pixel reads as a frame; two reads as a box.
constexpr float kThickness = 1.0f;
}  // namespace

LoaferSpaceOutlineView::LoaferSpaceOutlineView(views::View* host) {
  SetProperty(views::kViewIgnoredByLayoutKey, true);
  // Purely decorative: never take a click or a focus stop from the page.
  SetCanProcessEventsWithinSubtree(false);
  SetFocusBehavior(views::View::FocusBehavior::NEVER);
  SetPaintToLayer();
  layer()->SetFillsBoundsOpaquely(false);
  if (host) {
    host_observation_.Observe(host);
    SetBoundsRect(host->GetLocalBounds());
  }
}

LoaferSpaceOutlineView::~LoaferSpaceOutlineView() = default;

// static
void LoaferSpaceOutlineView::SetFor(views::View* host,
                                    std::optional<SkColor> color) {
  if (!host) {
    return;
  }
  for (views::View* child : host->children()) {
    if (views::IsViewClass<LoaferSpaceOutlineView>(child)) {
      static_cast<LoaferSpaceOutlineView*>(child)->SetOutlineColor(color);
      return;
    }
  }
  if (!color) {
    return;  // nothing to remove
  }
  auto* view =
      host->AddChildView(std::make_unique<LoaferSpaceOutlineView>(host));
  view->SetOutlineColor(color);
}

void LoaferSpaceOutlineView::SetOutlineColor(std::optional<SkColor> color) {
  if (color_ == color) {
    return;
  }
  color_ = color;
  SetVisible(color_.has_value());
  SchedulePaint();
}

void LoaferSpaceOutlineView::OnPaint(gfx::Canvas* canvas) {
  if (!color_) {
    return;
  }
  cc::PaintFlags flags;
  flags.setStyle(cc::PaintFlags::kStroke_Style);
  flags.setStrokeWidth(kThickness);
  flags.setColor(*color_);
  flags.setAntiAlias(true);
  // Inset by half the stroke so the line lands inside the window rather than
  // straddling its edge and losing half of itself.
  gfx::RectF r(GetLocalBounds());
  r.Inset(kThickness / 2.0f);
  canvas->DrawRect(r, flags);
}

void LoaferSpaceOutlineView::OnViewBoundsChanged(views::View* observed) {
  SetBoundsRect(observed->GetLocalBounds());
}

void LoaferSpaceOutlineView::OnViewIsDeleting(views::View* observed) {
  host_observation_.Reset();
}

BEGIN_METADATA(LoaferSpaceOutlineView)
END_METADATA
