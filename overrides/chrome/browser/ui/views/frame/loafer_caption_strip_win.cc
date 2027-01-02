#include "chrome/browser/ui/views/frame/loafer_caption_strip_win.h"

#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <memory>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/numerics/safe_conversions.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/views/frame/contents_web_view.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/compositor/compositor.h"
#include "ui/compositor/layer.h"
#include "ui/display/screen.h"
#include "ui/events/event.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/views/background.h"
#include "ui/views/view.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/widget/widget.h"
#include "third_party/skia/include/core/SkPathBuilder.h"

// The window's top edge: the pointer entering it brings the strip out. It
// paints nothing and takes no clicks the frame's hit test doesn't give it
// -- a press there is still the window's (HTTOP or HTCAPTION), as Windows
// asks the frame before any view sees it.
class LoaferCaptionStrip::HotZone : public views::View {
  METADATA_HEADER(HotZone, views::View)

 public:
  explicit HotZone(LoaferCaptionStrip* strip) : strip_(strip) {}

  void OnMouseEntered(const ui::MouseEvent& event) override { strip_->Show(); }
  void OnMouseMoved(const ui::MouseEvent& event) override { strip_->Show(); }

 private:
  raw_ptr<LoaferCaptionStrip> strip_;
};

BEGIN_METADATA(LoaferCaptionStrip, HotZone)
END_METADATA

// The strip's background (LOAF-471, 2026-12-01): the window's space
// behind it -- its colour, or the slice of its gradient that lies there,
// laid out over the window as the page's is (linear-gradient(165deg) over
// the window's size, as the sidebar's peek paints it). Anchored to the
// window, not the strip, so sliding in reveals the gradient in place.
//
// Its shape (LOAF-490, 2026-12-02): the band, and under it at each of
// the page card's sides an inward corner -- an r x r square less the
// quarter circle of the card's corner -- so the page under the strip reads
// as a card with rounded top corners, as it does docked. The band runs on
// to the window's right edge, past the card and over the margin, so the
// margin beside the corner is filled in too. One path, one paint: a
// gradient runs on unbroken into the corners, and past their curves the
// layer is clear. In a split each half that reaches the page area's top is a
// card of its own there (LOAF-705): both side by side, the upper one of two
// stacked, the gap between them filled down to the corners' foot. So is the
// page beside docked DevTools, which paints the window's colours itself.
//
// Sliding, the card's top is the page's own until the band's bottom reaches
// it, and the band's bottom from there (LOAF-667): a line of the band's, or
// its corners, coming in above the page's was a second one beside it.
class LoaferCaptionStrip::StripBackground : public views::Background {
 public:
  explicit StripBackground(LoaferCaptionStrip* strip) : strip_(strip) {}

  void Paint(gfx::Canvas* canvas, views::View* view) const override {
    views::Widget* widget = view->GetWidget();
    const std::optional<std::pair<SkColor, std::optional<SkColor>>> colors =
        strip_->SpaceColors();
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    if (!colors || !widget) {
      const ui::ColorProvider* provider = view->GetColorProvider();
      if (!provider) {
        return;
      }
      flags.setColor(provider->GetColor(ui::kColorFrameActive));
      canvas->DrawPath(Shape(view), flags);
      return;
    }
    // The window's corner, in the strip's own coordinates.
    gfx::Point origin;
    views::View::ConvertPointToWidget(view, &origin);
    const auto paint = [&](const cc::PaintFlags& colour) {
      const SkPath shape = Shape(view);
      canvas->DrawPath(shape, colour);
      loafer::shell::PaintPattern(
          strip_->Pattern(), gfx::PointF(-origin.x(), -origin.y()),
          canvas->image_scale(),
          [&](const cc::PaintFlags& over) { canvas->DrawPath(shape, over); });
    };
    if (!colors->second) {
      flags.setColor(colors->first);
      paint(flags);
      PaintLine(canvas, view);
      return;
    }
    const gfx::Size window = widget->GetWindowBoundsInScreen().size();
    constexpr float kRadians = 165.0f * 3.14159265f / 180.0f;
    const float dx = std::sin(kRadians), dy = -std::cos(kRadians);
    const float w = window.width(), h = window.height();
    const float half = (std::abs(w * dx) + std::abs(h * dy)) / 2;
    const SkPoint points[2] = {
        SkPoint::Make(w / 2 - dx * half - origin.x(),
                      h / 2 - dy * half - origin.y()),
        SkPoint::Make(w / 2 + dx * half - origin.x(),
                      h / 2 + dy * half - origin.y())};
    const SkColor4f stops[2] = {SkColor4f::FromColor(colors->first),
                                SkColor4f::FromColor(*colors->second)};
    flags.setShader(cc::PaintShader::MakeLinearGradient(
        points, stops, nullptr, 2, SkTileMode::kClamp));
    paint(flags);
    PaintLine(canvas, view);
  }

 private:
  // The theme's line round the page (LOAF-597), where the page has it itself
  // while the strip is away: along the band's bottom and round the corners.
  void PaintLine(gfx::Canvas* canvas, views::View* view) const {
    const loafer::SpacesService::Edge edge = strip_->Edge();
    if (!edge.line) {
      return;
    }
    const float o = edge.width / 2;
    const Cards cards = FindCards(view);
    const float top = cards.top;
    SkPathBuilder path;
    for (const CardEdges& card : cards.cards) {
      const auto [left, right, r] = card;
      path.moveTo(right + o, top + r)
          .conicTo(right + o, top - o, right - r, top - o, kQuarter)
          .lineTo(left + r, top - o)
          .conicTo(left - o, top - o, left - o, top + r, kQuarter);
    }
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setStyle(cc::PaintFlags::kStroke_Style);
    flags.setStrokeWidth(edge.width);
    flags.setColor(*edge.line);
    canvas->DrawPath(path.detach(), flags);
  }

  // A conic of this weight, sqrt(2)/2, through a square's corner is the
  // quarter circle.
  static constexpr float kQuarter = 0.70710678f;

  struct CardEdges {
    float left, right, radius;
  };
  struct Cards {
    // Where every card's top is.
    float top;
    // Left to right, never none.
    std::vector<CardEdges> cards;
    // The page's own corners at docked DevTools' side, inside a card: where
    // it ends, and whether that is its right side.
    std::vector<std::pair<float, bool>> inner;
  };

  // The band, then down the window's side to the corners' foot and along it
  // to the left: up over each card on the way, round its top right corner,
  // along its top and round its top left one.
  SkPath Shape(views::View* view) const {
    const float w = view->width();
    const Cards cards = FindCards(view);
    const float top = cards.top;
    const float foot = top + loafer::shell::ContentCornerRadius();
    SkPathBuilder path;
    path.moveTo(0, 0).lineTo(w, 0).lineTo(w, foot);
    for (auto card = cards.cards.rbegin(); card != cards.cards.rend(); ++card) {
      const auto [left, right, r] = *card;
      path.lineTo(right, foot)
          .lineTo(right, top + r)
          .conicTo(right, top, right - r, top, kQuarter)
          .lineTo(left + r, top)
          .conicTo(left, top, left, top + r, kQuarter)
          .lineTo(left, foot);
    }
    path.lineTo(0, foot).close();
    // A pixel up into the band, so no seam shows between them.
    const float r = loafer::shell::ContentCornerRadius();
    for (const auto& [x, right_side] : cards.inner) {
      const float in = right_side ? -r : r;
      path.moveTo(x, top - 1)
          .lineTo(x, top + r)
          .conicTo(x, top, x + in, top, kQuarter)
          .lineTo(x + in, top - 1)
          .close();
    }
    return path.detach();
  }

  // The cards the band ends on, in the strip's coordinates. Their sides are
  // the page's own view's where there is one -- a split's halves', those that
  // reach the top -- else a margin in from the window's right edge; their top
  // is the margin from the window's, or the band's bottom once that is lower.
  // An infobar starts at that margin too, over both halves of a split: the
  // card is then the whole page area's width.
  Cards FindCards(views::View* view) const {
    const float w = view->width();
    const float radius = loafer::shell::ContentCornerRadius();
    Cards found{.top = static_cast<float>(loafer::shell::CaptionStripHeight())};
    const auto add = [&](float left, float right) {
      left = std::clamp<float>(left, 0, w);
      right = std::clamp<float>(right, left, w);
      found.cards.push_back(
          {left, right, std::min<float>(radius, (right - left) / 2)});
    };
    BrowserView* browser = strip_->browser_view_.get();
    MultiContentsView* area = browser ? browser->multi_contents_view() : nullptr;
    if (!area) {
      add(0, w - loafer::shell::ContentMargin());
      return found;
    }
    const auto in_strip = [&](views::View* from) {
      return views::View::ConvertRectToTarget(
          from, view, gfx::RectF(from->GetLocalBounds()));
    };
    const float page_top =
        views::View::ConvertRectToTarget(
            browser, view, gfx::RectF(0, 0, w, loafer::shell::ContentMargin()))
            .bottom();
    found.top = std::max(found.top, page_top);
    const auto at_top = [&](const gfx::RectF& r) {
      return !r.IsEmpty() && r.y() < page_top + 0.5f;
    };
    const bool split = area->IsInSplitView();
    for (ContentsContainerView* half : area->contents_container_views()) {
      const gfx::RectF card = in_strip(half);
      if (!half->GetVisible() || !at_top(card)) {
        continue;
      }
      if (split) {
        add(card.x(), card.right());
      }
      const gfx::RectF page = in_strip(half->contents_view());
      if (!half->contents_view()->GetVisible() || !at_top(page)) {
        continue;
      }
      if (page.right() < card.right() - 0.5f) {
        found.inner.emplace_back(page.right(), true);
      }
      if (page.x() > card.x() + 0.5f) {
        found.inner.emplace_back(page.x(), false);
      }
    }
    if (found.cards.empty()) {
      const gfx::RectF whole = in_strip(area);
      add(whole.x(), whole.right());
    }
    std::ranges::sort(found.cards, {}, &CardEdges::left);
    return found;
  }

  const raw_ptr<LoaferCaptionStrip> strip_;
};

LoaferCaptionStrip::LoaferCaptionStrip(views::View* frame,
                                       views::View* buttons,
                                       BrowserView* browser_view)
    : frame_(frame), buttons_(buttons), browser_view_(browser_view) {
  auto hot_zone = std::make_unique<HotZone>(this);
  hot_zone->SetVisible(false);
  hot_zone_ = frame_->AddChildView(std::move(hot_zone));

  hidden_changed_ = LoaferSidebarPeek::AddHiddenChangedCallback(
      base::BindRepeating(&LoaferCaptionStrip::OnHiddenChanged,
                          base::Unretained(this)));
}

LoaferCaptionStrip::~LoaferCaptionStrip() {
  // The frame outlives this: its views go first, so neither points back.
  frame_->RemoveChildViewT(std::exchange(hot_zone_, nullptr).get());
  if (views::View* view = strip(); view && view->parent()) {
    view->parent()->RemoveChildViewT(view);
  }
}

// The window's space, slid in over the page and under the sidebar, which an
// empty window has out (LOAF-507). The buttons are on it, on a layer of the
// frame's: the frame puts BrowserView, its client view, first in its z-order.
void LoaferCaptionStrip::MakeStrip() {
  LoaferSidebarPeek* peek = Peek();
  if (strip() || !peek) {
    return;
  }
  auto view = std::make_unique<views::View>();
  view->SetProperty(views::kViewIgnoredByLayoutKey, true);
  view->SetCanProcessEventsWithinSubtree(false);
  view->SetBackground(std::make_unique<StripBackground>(this));
  view->SetPaintToLayer();
  // Clear past the corners' curves: the page shows there.
  view->layer()->SetFillsBoundsOpaquely(false);
  view->SetVisible(false);
  views::View* parent = peek->region()->parent();
  const std::optional<size_t> at = parent->GetIndexOf(peek->region());
  strip_.SetView(parent->AddChildViewAt(std::move(view), at.value_or(0)));
  // Its corners are the pages' (LOAF-705): a split's divider dragged, a split
  // made or ended, DevTools docked, while it is out.
  if (MultiContentsView* area = browser_view_->multi_contents_view()) {
    for (ContentsContainerView* half : area->contents_container_views()) {
      for (views::View* page :
           std::initializer_list<views::View*>{half, half->contents_view()}) {
        if (!pages_.IsObservingSource(page)) {
          pages_.AddObservation(page);
        }
      }
    }
  }
}

void LoaferCaptionStrip::OnViewBoundsChanged(views::View* page) {
  if (views::View* view = strip(); view && view->GetVisible()) {
    view->SchedulePaint();
  }
}

void LoaferCaptionStrip::OnViewVisibilityChanged(views::View* page,
                                                 views::View* starting_view,
                                                 bool visible) {
  OnViewBoundsChanged(page);
}

void LoaferCaptionStrip::OnViewIsDeleting(views::View* page) {
  pages_.RemoveObservation(page);
}

bool LoaferCaptionStrip::PeekInTheWay() const {
  LoaferSidebarPeek* peek = Peek();
  return peek && peek->IsPeeking() && !peek->HeldByEmptyWindow();
}

bool LoaferCaptionStrip::UnderPeek(const gfx::Point& point) const {
  LoaferSidebarPeek* peek = Peek();
  if (!peek || !peek->IsPeeking() || !frame_->GetWidget() ||
      peek->region()->GetWidget() != frame_->GetWidget()) {
    return false;
  }
  return views::View::ConvertRectToTarget(
             peek->region(), frame_, gfx::RectF(peek->region()->GetLocalBounds()))
      .Contains(gfx::PointF(point));
}

loafer::SpacesService::Edge LoaferCaptionStrip::Edge() const {
  if (!browser_view_) {
    return {};
  }
  BrowserWindowInterface* browser = browser_view_->browser();
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  return spaces ? spaces->WindowEdge(browser->GetSessionID().id())
                : loafer::SpacesService::Edge();
}

LoaferSidebarPeek* LoaferCaptionStrip::Peek() const {
  return browser_view_ ? LoaferSidebarPeek::ForBrowser(browser_view_->browser())
                       : nullptr;
}

std::optional<std::pair<SkColor, std::optional<SkColor>>>
LoaferCaptionStrip::SpaceColors() const {
  if (!browser_view_) {
    return std::nullopt;
  }
  BrowserWindowInterface* browser = browser_view_->browser();
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  return spaces ? spaces->WindowColors(browser->GetSessionID().id())
                : std::nullopt;
}

loafer::shell::SpacePattern LoaferCaptionStrip::Pattern() const {
  if (!browser_view_) {
    return {};
  }
  BrowserWindowInterface* browser = browser_view_->browser();
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  return spaces ? spaces->WindowPattern(browser->GetSessionID().id())
                : loafer::shell::SpacePattern();
}

bool LoaferCaptionStrip::Applies() const {
  return Peek() != nullptr;
}

bool LoaferCaptionStrip::Docked() const {
  LoaferSidebarPeek* peek = Peek();
  return peek && !peek->Hidden();
}

bool LoaferCaptionStrip::Fullscreen() const {
  views::Widget* widget = frame_->GetWidget();
  return widget && widget->IsFullscreen();
}

bool LoaferCaptionStrip::ButtonsShown() const {
  if (Fullscreen()) {
    return false;
  }
  return Docked() || slide_.GetCurrentValue() > 0.0;
}

int LoaferCaptionStrip::Offset() const {
  if (Docked() || loafer::motion::Reduced()) {
    return 0;  // reduced motion fades it in place
  }
  const double v = slide_.GetCurrentValue();
  // The corners under the band go out of sight with it.
  return -static_cast<int>(std::lround(
      (1.0 - v) * (loafer::shell::CaptionStripHeight() +
                   loafer::shell::ContentCornerRadius())));
}

void LoaferCaptionStrip::Layout(int left) {
  const bool hidden_sidebar = Applies() && !Docked() && !Fullscreen();
  const int width = std::max(0, frame_->width() - left);

  hot_zone_->SetVisible(hidden_sidebar && !shown_);
  hot_zone_->SetBounds(left, 0, width, kHotZone);

  const bool strip_visible = hidden_sidebar && slide_.GetCurrentValue() > 0.0;
  // It starts that much further left than the pointer brings it out, which
  // stays right of the sidebar's (LOAF-650).
  line_room_ = LineRoom(left);
  strip_bounds_ = gfx::Rect(left - line_room_, Offset(), width + line_room_,
                            loafer::shell::CaptionStripHeight() +
                                loafer::shell::ContentCornerRadius());
  // Reduced motion: a fade in place, the buttons with it.
  const float opacity =
      strip_visible && loafer::motion::Reduced()
          ? static_cast<float>(slide_.GetCurrentValue())
          : 1.0f;
  if (views::View* view = strip(); view && view->GetWidget()) {
    view->SetVisible(strip_visible);
    view->SetBoundsRect(gfx::ToRoundedRect(views::View::ConvertRectToTarget(
        frame_, view->parent(), gfx::RectF(strip_bounds_))));
    view->layer()->SetOpacity(opacity);
  }
  if (buttons_->layer()) {
    buttons_->layer()->SetOpacity(Docked() ? 1.0f : opacity);
  }
}

gfx::Rect LoaferCaptionStrip::Band() const {
  gfx::Rect band = strip_bounds_;
  band.set_height(loafer::shell::CaptionStripHeight());
  band.Inset(gfx::Insets::TLBR(0, line_room_, 0, 0));
  return band;
}

int LoaferCaptionStrip::LineRoom(int left) const {
  const loafer::SpacesService::Edge edge = Edge();
  if (!edge.line || left <= 0) {
    return 0;
  }
  const int line = std::max(1, base::ClampCeil(edge.width));
  const ui::Compositor* compositor =
      frame_->GetWidget() ? frame_->GetWidget()->GetCompositor() : nullptr;
  const float scale = compositor ? compositor->device_scale_factor() : 1.0f;
  // On a whole pixel: between two, its layer and the line would blur. What it
  // covers beyond the line is the window's own paint, which it has too.
  for (int room = line; room <= left; ++room) {
    const float x = (left - room) * scale;
    if (std::abs(x - std::round(x)) < 0.01f) {
      return room;
    }
  }
  return std::min(line, left);
}

bool LoaferCaptionStrip::IsOnStrip(const gfx::Point& point) const {
  // The band alone: the corners under it are the page's, a press there
  // the page's (LOAF-490).
  return strip() && strip()->GetVisible() && shown_ &&
         Band().Contains(point) && !UnderPeek(point);
}

void LoaferCaptionStrip::Show() {
  if (shown_ || !Applies() || Docked() || Fullscreen()) {
    return;
  }
  if (PeekInTheWay()) {
    return;
  }
  MakeStrip();
  shown_ = true;
  grace_.Stop();
  slide_.SetSlideDuration(loafer::motion::Duration(kSlide));
  slide_.Show();
  watch_.Start(FROM_HERE, base::Milliseconds(50),
               base::BindRepeating(&LoaferCaptionStrip::Check,
                                   base::Unretained(this)));
  Relayout();
}

void LoaferCaptionStrip::Hide(bool at_once) {
  watch_.Stop();
  grace_.Stop();
  if (!shown_ && !slide_.is_animating()) {
    return;
  }
  shown_ = false;
  if (at_once) {
    slide_.Reset(0.0);
  } else {
    slide_.SetSlideDuration(loafer::motion::Duration(kSlide));
    slide_.Hide();
  }
  Relayout();
}

void LoaferCaptionStrip::Check() {
  if (!shown_) {
    watch_.Stop();
    return;
  }
  if (Docked() || Fullscreen() || !Applies()) {
    Hide(/*at_once=*/true);
    return;
  }
  // The sidebar's peek came out -- the top left corner, or the left edge
  // reached from the strip: it wins.
  if (PeekInTheWay()) {
    Hide(/*at_once=*/false);
    return;
  }
  // Another space, or its colours edited, while it's out.
  if (strip() &&
      (painted_colors_ != SpaceColors() || painted_edge_ != Edge())) {
    painted_colors_ = SpaceColors();
    painted_edge_ = Edge();
    Relayout();  // the line's room with it
  }
  // Polled rather than told: the pointer over the strip is in Windows'
  // non-client area (HTCAPTION, HTTOP, the buttons), whose moves and leaves
  // reach views less reliably than the client area's.
  const bool hovered = OverBand() ||
                       (buttons_->GetVisible() && buttons_->IsMouseHovered());
  if (hovered) {
    grace_.Stop();
  } else if (!grace_.IsRunning()) {
    grace_.Start(FROM_HERE, kHideGrace,
                 base::BindOnce(&LoaferCaptionStrip::Hide,
                                base::Unretained(this), /*at_once=*/false));
  }
}

bool LoaferCaptionStrip::OverBand() const {
  views::Widget* widget = frame_->GetWidget();
  if (!strip() || !strip()->GetVisible() || !widget) {
    return false;
  }
  gfx::Point point = display::Screen::Get()->GetCursorScreenPoint();
  views::View::ConvertPointFromScreen(frame_, &point);
  return Band().Contains(point) && !UnderPeek(point);
}

void LoaferCaptionStrip::Relayout() {
  frame_->InvalidateLayout();
  frame_->SchedulePaint();
  // Its own layer: the gradient's slice moves as it slides.
  if (strip()) {
    strip()->SchedulePaint();
  }
}

void LoaferCaptionStrip::OnHiddenChanged(BrowserWindowInterface* browser) {
  if (!browser_view_ || browser != browser_view_->browser()) {
    return;
  }
  // Docked or hidden, the strip starts again from nothing, and the buttons
  // move between above the page and the strip.
  Hide(/*at_once=*/true);
  Relayout();
}

void LoaferCaptionStrip::AnimationProgressed(const gfx::Animation* animation) {
  Relayout();
}

void LoaferCaptionStrip::AnimationEnded(const gfx::Animation* animation) {
  Relayout();
}
