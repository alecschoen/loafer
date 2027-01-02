#include "chrome/browser/ui/views/frame/loafer_drag_ghost_view.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <vector>

#include "cc/paint/paint_flags.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "third_party/skia/include/core/SkPath.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/compositor/layer.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/skia_conversions.h"
#include "ui/gfx/scoped_canvas.h"
#include "ui/gfx/shadow_value.h"
#include "ui/gfx/skia_paint_util.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/view_utils.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include "components/viz/common/frame_timing_details.h"
#include "ui/compositor/compositor.h"
#include "ui/display/screen.h"
#include "ui/views/widget/widget.h"
#include "ui/views/win/hwnd_util.h"
#endif

namespace {
// The sidebar's .drag-ghost: box-shadow 0 8px 24px rgba(0, 0, 0, .45),
// opacity .95. Lifted, the shadow deepens to 0 10px 28px at .5.
constexpr float kOpacity = 0.95f;
// Lifted, the card is this much larger (sidebar.ts liftGhost).
constexpr float kLiftScale = 0.04f;

constexpr base::TimeDelta kFrame = base::Milliseconds(16);

// The card with the row on it, its top left at kShadowRoom, grown by |lift|
// about its middle.
void PaintCard(gfx::Canvas* canvas,
               const gfx::ImageSkia& row,
               SkColor card,
               int radius,
               float lift) {
  const int room = LoaferDragGhostView::kShadowRoom;
  const gfx::RectF rect(room, room, row.width(), row.height());
  gfx::ScopedCanvas scoped(canvas);
  if (lift > 0) {
    const gfx::PointF mid = rect.CenterPoint();
    const float grow = 1 + kLiftScale * lift;
    canvas->sk_canvas()->translate(mid.x(), mid.y());
    canvas->sk_canvas()->scale(grow, grow);
    canvas->sk_canvas()->translate(-mid.x(), -mid.y());
  }
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setColor(card);
  const int drop = static_cast<int>(std::round(8 + 2 * lift));
  const auto alpha =
      static_cast<SkAlpha>(std::round(0x73 + (0x80 - 0x73) * lift));
  flags.setLooper(gfx::CreateShadowDrawLooper({gfx::ShadowValue(
      gfx::Vector2d(0, drop), 24 + 4 * lift,
      SkColorSetA(SK_ColorBLACK, alpha))}));
  canvas->DrawRoundRect(rect, radius, flags);
  // The row's picture is a rectangle of the sidebar page, and the page may
  // paint behind the row -- peeking, the card in the space's colour
  // (LOAF-511): clipped to the card, those corners stay round.
  canvas->ClipPath(SkPath::RRect(gfx::RectFToSkRect(rect), radius, radius),
                   /*do_anti_alias=*/true);
  cc::PaintFlags image;
  image.setFilterQuality(cc::PaintFlags::FilterQuality::kLow);
  canvas->DrawImageInt(row, room, room, image);
}
}  // namespace

LoaferGhostMotion::LoaferGhostMotion(base::RepeatingClosure changed)
    : changed_(std::move(changed)) {}

LoaferGhostMotion::~LoaferGhostMotion() = default;

void LoaferGhostMotion::Start(const LoaferGhostMotion* from) {
  Stop();
  // Reduced motion keeps the ghost as it is: no lift.
  if (!loafer::motion::On() || loafer::motion::Reduced()) {
    return;
  }
  running_ = true;
  start_ = base::TimeTicks::Now();
  if (from && from->running_) {
    start_ = from->start_;
    lift_ = from->lift_;
  }
  timer_.Start(FROM_HERE, kFrame,
               base::BindRepeating(&LoaferGhostMotion::Tick,
                                   base::Unretained(this)));
}

void LoaferGhostMotion::Stop() {
  running_ = false;
  timer_.Stop();
  lift_ = 0;
}

void LoaferGhostMotion::Tick() {
  const float lift = lift_;
  // The page's 150 ms, eased out (its cubic-bezier(.33, 1, .68, 1) is
  // exactly a cubic ease-out).
  const base::TimeDelta length = loafer::motion::Duration(loafer::motion::kFast);
  const double p =
      length.is_positive()
          ? std::clamp((base::TimeTicks::Now() - start_) / length, 0.0, 1.0)
          : 1.0;
  lift_ = static_cast<float>(1 - std::pow(1 - p, 3));
  if (lift_ != lift) {
    changed_.Run();
  }
  if (lift_ == 1) {
    timer_.Stop();  // lifted: nothing more to do
  }
}

LoaferDragGhostView::LoaferDragGhostView()
    : motion_(base::BindRepeating(&LoaferDragGhostView::SchedulePaint,
                                  base::Unretained(this))) {
  SetProperty(views::kViewIgnoredByLayoutKey, true);
  // Never in the way of what is under it: the drop is the sidebar's.
  SetCanProcessEventsWithinSubtree(false);
  SetFocusBehavior(views::View::FocusBehavior::NEVER);
  SetPaintToLayer();
  layer()->SetFillsBoundsOpaquely(false);
  layer()->SetOpacity(kOpacity);
  SetVisible(false);
}

LoaferDragGhostView::~LoaferDragGhostView() = default;

// static
LoaferDragGhostView* LoaferDragGhostView::For(views::View* host) {
  if (!host) {
    return nullptr;
  }
  for (views::View* child : host->children()) {
    if (views::IsViewClass<LoaferDragGhostView>(child)) {
      return static_cast<LoaferDragGhostView*>(child);
    }
  }
  return host->AddChildView(std::make_unique<LoaferDragGhostView>());
}

// static
gfx::ImageSkia LoaferDragGhostView::Compose(const gfx::ImageSkia& row,
                                            SkColor card,
                                            int radius,
                                            float scale,
                                            float lift) {
  if (row.isNull()) {
    return gfx::ImageSkia();
  }
  gfx::Canvas canvas(gfx::Size(row.width() + 2 * kShadowRoom,
                               row.height() + 2 * kShadowRoom),
                     scale, /*is_opaque=*/false);
  canvas.SaveLayerAlpha(static_cast<uint8_t>(kOpacity * 255));
  PaintCard(&canvas, row, card, radius, lift);
  canvas.Restore();
  return gfx::ImageSkia::CreateFromBitmap(canvas.GetBitmap(), scale);
}

void LoaferDragGhostView::SetContent(const gfx::ImageSkia& row,
                                     SkColor card,
                                     int radius,
                                     const LoaferGhostMotion* from) {
  row_ = row;
  card_ = card;
  radius_ = radius;
  SetVisible(false);
  // Whatever was added to the host since, this goes over it.
  if (views::View* host = parent()) {
    host->ReorderChildView(this, host->children().size());
  }
  motion_.Start(from);
  SchedulePaint();
}

void LoaferDragGhostView::Place(const gfx::Point& origin, bool visible) {
  if (row_.isNull()) {
    return;
  }
  SetBounds(origin.x() - kShadowRoom, origin.y() - kShadowRoom,
            row_.width() + 2 * kShadowRoom, row_.height() + 2 * kShadowRoom);
  SetVisible(visible);
}

void LoaferDragGhostView::Clear() {
  row_ = gfx::ImageSkia();
  motion_.Stop();
  SetVisible(false);
}

void LoaferDragGhostView::OnPaint(gfx::Canvas* canvas) {
  if (row_.isNull()) {
    return;
  }
  PaintCard(canvas, row_, card_, radius_, motion_.lift());
}

#if BUILDFLAG(IS_WIN)
LoaferDragGhostWindow::LoaferDragGhostWindow(views::View* host,
                                             const gfx::ImageSkia& row,
                                             SkColor card,
                                             int radius,
                                             const LoaferGhostMotion& from,
                                             const gfx::Vector2d& grab)
    : host_(host),
      grab_(grab),
      size_(row.width() + 2 * LoaferDragGhostView::kShadowRoom,
            row.height() + 2 * LoaferDragGhostView::kShadowRoom) {
  at_ = display::Screen::Get()->GetCursorScreenPoint() - grab_ -
        gfx::Vector2d(LoaferDragGhostView::kShadowRoom,
                      LoaferDragGhostView::kShadowRoom);
  widget_ = std::make_unique<views::Widget>();
  views::Widget::InitParams params(
      views::Widget::InitParams::CLIENT_OWNS_WIDGET,
      views::Widget::InitParams::TYPE_DRAG);
  params.name = "LoaferDragGhost";
  params.opacity = views::Widget::InitParams::WindowOpacity::kTranslucent;
  params.shadow_type = views::Widget::InitParams::ShadowType::kNone;
  params.activatable = views::Widget::InitParams::Activatable::kNo;
  params.accept_events = false;
  params.z_order = ui::ZOrderLevel::kSecuritySurface;
  params.dont_show_in_taskbar = true;
  params.bounds = gfx::Rect(at_, size_);
  widget_->Init(std::move(params));
  // Click-through for other apps' windows too takes both styles; Chromium
  // sets only WS_EX_TRANSPARENT.
  const HWND hwnd = views::HWNDForWidget(widget_.get());
  ::SetWindowLong(hwnd, GWL_EXSTYLE,
                  ::GetWindowLong(hwnd, GWL_EXSTYLE) | WS_EX_LAYERED |
                      WS_EX_TRANSPARENT);
  auto* ghost =
      widget_->SetContentsView(std::make_unique<views::View>())
          ->AddChildView(std::make_unique<LoaferDragGhostView>());
  ghost->SetContent(row, card, radius, &from);
  ghost->Place({LoaferDragGhostView::kShadowRoom,
                LoaferDragGhostView::kShadowRoom},
               /*visible=*/true);
  widget_->ShowInactive();
  widget_->GetCompositor()->RequestSuccessfulPresentationTimeForNextFrame(
      base::BindOnce(
          [](base::WeakPtr<LoaferDragGhostWindow> self,
             const viz::FrameTimingDetails&) {
            if (self) {
              self->Shown();
            }
          },
          weak_factory_.GetWeakPtr()));
  // Windows' drag loop tells nobody where the pointer is, away from Loafer's
  // own windows: asked for, twice a frame.
  timer_.Start(FROM_HERE, base::Milliseconds(8),
               base::BindRepeating(&LoaferDragGhostWindow::Follow,
                                   base::Unretained(this)));
}

LoaferDragGhostWindow::~LoaferDragGhostWindow() {
  Shown();
}

void LoaferDragGhostWindow::Follow() {
  const gfx::Point corner =
      display::Screen::Get()->GetCursorScreenPoint() - grab_;
  const gfx::Point at = corner - gfx::Vector2d(LoaferDragGhostView::kShadowRoom,
                                               LoaferDragGhostView::kShadowRoom);
  if (at == at_) {
    return;
  }
  at_ = at;
  widget_->SetBounds(gfx::Rect(at_, size_));
  if (views::View* host = host_.view()) {
    gfx::Point in_host = corner;
    views::View::ConvertPointFromScreen(host, &in_host);
    LoaferDragGhostView::For(host)->Place(in_host, /*visible=*/true);
  }
}

// This one is on the screen, or the drag is over: the other one goes.
void LoaferDragGhostWindow::Shown() {
  if (views::View* host = host_.view()) {
    LoaferDragGhostView::For(host)->Clear();
    host_.SetView(nullptr);
  }
}
#endif  // BUILDFLAG(IS_WIN)

BEGIN_METADATA(LoaferDragGhostView)
ADD_READONLY_PROPERTY_METADATA(float, Lift)
END_METADATA
