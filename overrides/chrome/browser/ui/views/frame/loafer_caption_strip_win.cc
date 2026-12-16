#include "chrome/browser/ui/views/frame/loafer_caption_strip_win.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/compositor/layer.h"
#include "ui/display/screen.h"
#include "ui/events/event.h"
#include "ui/gfx/canvas.h"
#include "ui/views/background.h"
#include "ui/views/view.h"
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

// The strip's background (LOAF-471, Alec 2026-12-01): the window's space
// behind it -- its colour, or the slice of its gradient that lies there,
// laid out over the window as the page's is (linear-gradient(165deg) over
// the window's size, as the sidebar's peek paints it). Anchored to the
// window, not the strip, so sliding in reveals the gradient in place.
//
// Its shape (LOAF-490, Alec 2026-12-02): the band, and under it at each of
// the page card's sides an inward corner -- an r x r square less the
// quarter circle of the card's corner -- so the page under the strip reads
// as a card with rounded top corners, as it does docked. The band runs on
// to the window's right edge, past the card and over the margin, so the
// margin beside the corner is filled in too. One path, one paint: a
// gradient runs on unbroken into the corners, and past their curves the
// layer is clear.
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
    if (!colors->second) {
      flags.setColor(colors->first);
      canvas->DrawPath(Shape(view), flags);
      return;
    }
    // The window's corner, in the strip's own coordinates.
    gfx::Point origin;
    views::View::ConvertPointToWidget(view, &origin);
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
    canvas->DrawPath(Shape(view), flags);
  }

 private:
  // The band, then down the window's side to the corners' foot, in to the
  // card's right side, round its top right corner, along its top, round its
  // top left corner and out to the strip's left end. A conic of weight
  // sqrt(2)/2 through the square's corner is the quarter circle.
  SkPath Shape(views::View* view) const {
    const float w = view->width();
    const float band = loafer::shell::CaptionStripHeight();
    // The card's sides, in the strip's coordinates: the page's own view
    // where there is one, else a margin in from the window's right edge.
    float left = 0, right = w - loafer::shell::ContentMargin();
    if (BrowserView* browser = strip_->browser_view_.get();
        browser && browser->multi_contents_view()) {
      const gfx::RectF page = views::View::ConvertRectToTarget(
          browser->multi_contents_view(), view,
          gfx::RectF(browser->multi_contents_view()->GetLocalBounds()));
      left = page.x();
      right = page.right();
    }
    left = std::clamp<float>(left, 0, w);
    right = std::clamp<float>(right, left, w);
    const float r = std::min<float>(loafer::shell::ContentCornerRadius(),
                                    (right - left) / 2);
    constexpr float kQuarter = 0.70710678f;
    SkPathBuilder path;
    path.moveTo(0, 0)
        .lineTo(w, 0)
        .lineTo(w, band + r)
        .lineTo(right, band + r)
        .conicTo(right, band, right - r, band, kQuarter)
        .lineTo(left + r, band)
        .conicTo(left, band, left, band + r, kQuarter)
        .lineTo(0, band + r)
        .close();
    return path.detach();
  }

  const raw_ptr<LoaferCaptionStrip> strip_;
};

LoaferCaptionStrip::LoaferCaptionStrip(views::View* frame,
                                       views::View* buttons,
                                       BrowserView* browser_view)
    : frame_(frame), buttons_(buttons), browser_view_(browser_view) {
  // The strip: the window's space, slid in over the page. Below the
  // buttons, both on layers above BrowserView's (which paints to one; the
  // frame puts its client view first in its z-order).
  auto strip = std::make_unique<views::View>();
  strip->SetBackground(std::make_unique<StripBackground>(this));
  strip->SetPaintToLayer();
  // Clear past the corners' curves: the page shows there.
  strip->layer()->SetFillsBoundsOpaquely(false);
  strip->SetVisible(false);
  strip_ = frame_->AddChildView(std::move(strip));
  if (const std::optional<size_t> index = frame_->GetIndexOf(buttons_)) {
    frame_->ReorderChildView(strip_, *index);
  }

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
  frame_->RemoveChildViewT(std::exchange(strip_, nullptr).get());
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
  strip_->SetVisible(strip_visible);
  strip_->SetBounds(left, Offset(), width,
                    loafer::shell::CaptionStripHeight() +
                        loafer::shell::ContentCornerRadius());
  // Reduced motion: a fade in place, the buttons with it.
  const float opacity =
      strip_visible && loafer::motion::Reduced()
          ? static_cast<float>(slide_.GetCurrentValue())
          : 1.0f;
  strip_->layer()->SetOpacity(opacity);
  if (buttons_->layer()) {
    buttons_->layer()->SetOpacity(Docked() ? 1.0f : opacity);
  }
}

gfx::Rect LoaferCaptionStrip::Band() const {
  gfx::Rect band = strip_->bounds();
  band.set_height(loafer::shell::CaptionStripHeight());
  return band;
}

bool LoaferCaptionStrip::IsOnStrip(const gfx::Point& point) const {
  // The band alone: the corners under it are the page's, a press there
  // the page's (LOAF-490).
  return strip_->GetVisible() && shown_ && Band().Contains(point);
}

void LoaferCaptionStrip::Show() {
  if (shown_ || !Applies() || Docked() || Fullscreen()) {
    return;
  }
  // One or the other: the sidebar's peek, out, keeps the strip away.
  if (LoaferSidebarPeek* peek = Peek(); peek && peek->IsPeeking()) {
    return;
  }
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
  if (LoaferSidebarPeek* peek = Peek(); peek && peek->IsPeeking()) {
    Hide(/*at_once=*/false);
    return;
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
  if (!strip_->GetVisible() || !widget) {
    return false;
  }
  gfx::Point point = display::Screen::Get()->GetCursorScreenPoint();
  views::View::ConvertPointFromScreen(frame_, &point);
  return Band().Contains(point);
}

void LoaferCaptionStrip::Relayout() {
  frame_->InvalidateLayout();
  frame_->SchedulePaint();
  // Its own layer: the gradient's slice moves as it slides.
  strip_->SchedulePaint();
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
