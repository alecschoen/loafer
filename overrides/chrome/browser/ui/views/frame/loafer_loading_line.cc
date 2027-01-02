#include "chrome/browser/ui/views/frame/loafer_loading_line.h"

#include <algorithm>
#include <cmath>

#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_provider.h"
#include "ui/compositor/compositor.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_animator.h"
#include "ui/compositor/layer_solid_color.h"
#include "ui/compositor/scoped_layer_animation_settings.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/gfx/geometry/transform.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/widget/widget.h"

namespace {

// A load that ends sooner never shows the line.
constexpr base::TimeDelta kShowDelay = base::Milliseconds(150);
// It pops in, growing out from the middle to its whole width, and when the
// page is done shrinks back into the middle as it fades.
constexpr base::TimeDelta kPopIn = base::Milliseconds(320);
constexpr base::TimeDelta kPopOut = base::Milliseconds(260);
constexpr base::TimeDelta kFadeIn = base::Milliseconds(120);
// One pass of the glint along the line.
constexpr base::TimeDelta kSweep = base::Milliseconds(1100);
// The glint: this share of the line, the line's colour this far to white.
constexpr float kGlintShare = 0.22f;
constexpr float kGlintLighten = 0.5f;
// A load that stops and starts again within this carries on: a redirect.
constexpr base::TimeDelta kStopGrace = base::Milliseconds(250);

// Fast out, settling gently: the pop.
double EaseOutCubic(double t) {
  const double u = 1.0 - t;
  return 1.0 - u * u * u;
}

}  // namespace

// static
bool LoaferLoadingLine::WantsLine(BrowserWindowInterface* browser) {
  return browser &&
         browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&
         loafer::shell::AlwaysCustomFrame();
}

LoaferLoadingLine::LoaferLoadingLine(BrowserView* browser_view)
    : browser_view_(browser_view) {
  // A page can take minutes to load; that's no runaway animation.
  set_check_active_duration(false);
  SetProperty(views::kViewIgnoredByLayoutKey, true);
  SetCanProcessEventsWithinSubtree(false);
  SetPaintToLayer(ui::LAYER_NOT_DRAWN);
  layer()->SetOpacity(0.0f);

  fill_ = std::make_unique<ui::LayerSolidColor>();
  fill_->SetName("LoaferLoadingLineFill");
  fill_->SetMasksToBounds(true);
  glint_ = std::make_unique<ui::LayerSolidColor>();
  glint_->SetName("LoaferLoadingLineGlint");
  fill_->Add(glint_.get());
  layer()->Add(fill_.get());
  SetVisible(false);

  if (MultiContentsView* card = browser_view_->multi_contents_view()) {
    card_observation_.Observe(card);
  }
  TabStripModel* model = browser_view_->browser()->GetTabStripModel();
  model->AddObserver(this);
  Watch(model->GetActiveWebContents());
}

LoaferLoadingLine::~LoaferLoadingLine() {
  SetAnimating(false);
}

void LoaferLoadingLine::OnThemeChanged() {
  views::View::OnThemeChanged();
  UpdateColors();
}

void LoaferLoadingLine::OnViewBoundsChanged(views::View* observed_view) {
  if (shown_) {
    Place();
  }
}

void LoaferLoadingLine::OnViewIsDeleting(views::View* observed_view) {
  card_observation_.Reset();
}

void LoaferLoadingLine::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (selection.active_tab_changed()) {
    Watch(selection.new_contents);
  }
}

void LoaferLoadingLine::DidStartLoading() {
  Update();
}

void LoaferLoadingLine::DidStopLoading() {
  Update();
}

void LoaferLoadingLine::DidToggleFullscreenModeForTab(bool entered_fullscreen,
                                                      bool will_cause_resize) {
  // A page's own fullscreen (a video) shows nothing over it.
  if (shown_) {
    Place();
  }
}

void LoaferLoadingLine::WebContentsDestroyed() {
  Watch(nullptr);
}

void LoaferLoadingLine::OnAnimationStep(base::TimeTicks timestamp) {
  // By the frame's time, not by frames: a dropped or late frame doesn't
  // slow the line or make it jump back.
  if (sweep_start_.is_null()) {
    sweep_start_ = timestamp;
  }
  phase_ = std::fmod((timestamp - sweep_start_) / kSweep, 1.0);
  // The pop in or out: from where it was to where it's going, from the
  // first frame after the change.
  if (size_change_.is_null()) {
    size_change_ = timestamp;
  }
  const base::TimeDelta length = size_to_ > size_from_ ? kPopIn : kPopOut;
  const double t =
      std::clamp((timestamp - size_change_) / length, 0.0, 1.0);
  size_ = size_from_ + (size_to_ - size_from_) * EaseOutCubic(t);
  Draw();
}

void LoaferLoadingLine::OnCompositingShuttingDown(ui::Compositor* compositor) {
  if (compositor == compositor_) {
    compositor_->RemoveAnimationObserver(this);
    compositor_ = nullptr;
  }
}

void LoaferLoadingLine::SetAnimating(bool animating) {
  if (!animating) {
    if (compositor_) {
      compositor_->RemoveAnimationObserver(this);
      compositor_ = nullptr;
    }
    return;
  }
  if (compositor_) {
    return;
  }
  views::Widget* widget = GetWidget();
  if (!widget || !widget->GetCompositor()) {
    return;
  }
  compositor_ = widget->GetCompositor();
  sweep_start_ = base::TimeTicks();
  compositor_->AddAnimationObserver(this);
}

void LoaferLoadingLine::SizeTo(double size) {
  size_from_ = size_;
  size_to_ = size;
  size_change_ = base::TimeTicks();  // the next frame's time
}

void LoaferLoadingLine::Watch(content::WebContents* contents) {
  if (contents == web_contents()) {
    return;
  }
  Observe(contents);
  // Another tab, or none: whatever the last one was doing is no longer on
  // screen.
  loading_ = false;
  delay_.Stop();
  stop_grace_.Stop();
  if (shown_) {
    HideNow();
  }
  Update();
}

void LoaferLoadingLine::Update() {
  content::WebContents* contents = web_contents();
  if (contents && contents->ShouldShowLoadingUI()) {
    stop_grace_.Stop();
    if (loading_) {
      return;  // started again within the grace: carries on as it was
    }
    loading_ = true;
    if (shown_) {
      Begin();  // loading again while it shrank and faded: back
    } else {
      delay_.Start(FROM_HERE, kShowDelay, this, &LoaferLoadingLine::Begin);
    }
    return;
  }
  if (!loading_) {
    return;
  }
  if (shown_) {
    if (!stop_grace_.IsRunning()) {
      stop_grace_.Start(FROM_HERE, kStopGrace, this,
                        &LoaferLoadingLine::Stopped);
    }
    return;
  }
  loading_ = false;
  delay_.Stop();
}

void LoaferLoadingLine::Stopped() {
  loading_ = false;
  if (shown_) {
    Finish();
  }
}

void LoaferLoadingLine::Begin() {
  if (!loading_) {
    return;
  }
  gone_.Stop();
  if (!shown_) {
    shown_ = true;
    size_ = 0;
    // Reduced motion (LOAF-328): decided as it shows. Not for
    // --loafer-no-animations: the line is information, and its own check
    // reads the pop and the glint under that switch.
    still_ = loafer::motion::Reduced();
    UpdateColors();
    SetVisible(true);
  }
  if (still_) {
    // The whole line at once, no glint: nothing moves but a brief fade.
    size_ = size_from_ = size_to_ = 1.0;
    glint_->SetVisible(false);
  } else {
    glint_->SetVisible(true);
    SizeTo(1.0);
  }
  Place();
  ui::ScopedLayerAnimationSettings settings(layer()->GetAnimator());
  settings.SetTransitionDuration(still_ ? loafer::motion::Duration(kFadeIn)
                                        : kFadeIn);
  settings.SetPreemptionStrategy(
      ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET);
  layer()->SetOpacity(1.0f);
  SetAnimating(!still_);
}

void LoaferLoadingLine::Finish() {
  // Still, it fades where it is, briefly or at once; otherwise it shrinks
  // into the middle as it fades.
  const base::TimeDelta out =
      still_ ? loafer::motion::Duration(kPopOut) : kPopOut;
  if (!still_) {
    SizeTo(0.0);
  }
  {
    ui::ScopedLayerAnimationSettings settings(layer()->GetAnimator());
    settings.SetTransitionDuration(out);
    settings.SetPreemptionStrategy(
        ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET);
    layer()->SetOpacity(0.0f);
  }
  gone_.Start(FROM_HERE, out, this, &LoaferLoadingLine::HideNow);
}

void LoaferLoadingLine::HideNow() {
  gone_.Stop();
  stop_grace_.Stop();
  shown_ = false;
  SetAnimating(false);
  layer()->GetAnimator()->StopAnimating();
  layer()->SetOpacity(0.0f);
  size_ = size_from_ = size_to_ = 0;
  SetVisible(false);
}

void LoaferLoadingLine::Place() {
  MultiContentsView* card = browser_view_->multi_contents_view();
  content::WebContents* contents = web_contents();
  if (!card || card->bounds().IsEmpty() ||
      (contents && contents->IsFullscreen())) {
    SetBoundsRect(gfx::Rect());
    return;
  }
  const gfx::Rect c = card->bounds();
  const int height = Thickness();
  const int width = std::max(
      height * 4, static_cast<int>(std::lround(c.width() * kTrackShare)));
  int y;
  if (browser_view_->IsFullscreen()) {
    // F11: no margin, so just inside the page's top edge.
    y = c.y() + height;
  } else {
    // Centred in the top margin, which ends at the card's top.
    const int margin = loafer::shell::ContentTopMargin();
    y = c.y() - margin + (margin - height) / 2;
  }
  SetBoundsRect(gfx::Rect(c.x() + (c.width() - width) / 2, y, width, height));
  // A pill, and its glint a pill inside it (2026-10-16: the ends of
  // both rounded), at whatever thickness the margin gives.
  fill_->SetRoundedCornerRadius(gfx::RoundedCornersF(height / 2.0f));
  glint_->SetRoundedCornerRadius(gfx::RoundedCornersF(height / 2.0f));
  Draw();
}

void LoaferLoadingLine::Draw() {
  const int track = width();
  const int height = this->height();
  if (!track || !height) {
    return;
  }
  // The line out from the middle as far as the pop has got, a pixel each
  // side at once: its width keeps the track's parity, so it stays exactly
  // centred and neither edge wobbles by half a pixel. Below its own
  // thickness it would no longer be a pill: not drawn at all.
  int fill = static_cast<int>(std::lround(track * std::clamp(size_, 0.0, 1.0)));
  if ((track - fill) % 2) {
    fill += fill < track ? 1 : -1;
  }
  fill_->SetVisible(fill >= height);
  const int fill_x = (track - fill) / 2;
  const gfx::Rect fill_bounds(fill_x, 0, fill, height);
  if (fill_->bounds() != fill_bounds) {
    fill_->SetBounds(fill_bounds);
  }
  // The glint crosses the whole line each pass, in the line's own
  // coordinates, so it doesn't jump as the line pops; the fill clips it.
  // Moved by a transform, to the sub-pixel, so it glides.
  const int glint =
      std::max(height * 3, static_cast<int>(std::lround(track * kGlintShare)));
  const gfx::Rect glint_bounds(0, 0, glint, height);
  if (glint_->bounds() != glint_bounds) {
    glint_->SetBounds(glint_bounds);
  }
  const float glint_x =
      static_cast<float>(-glint + phase_ * (track + glint) - fill_x);
  glint_->SetTransform(gfx::Transform::MakeTranslation(glint_x, 0.0f));
}

int LoaferLoadingLine::Thickness() const {
  if (browser_view_->IsFullscreen()) {
    return kFullscreenHeight;
  }
  return std::max(kMinHeight,
                  static_cast<int>(std::lround(
                      loafer::shell::ContentTopMargin() * kMarginShare)));
}

void LoaferLoadingLine::UpdateColors() {
  const ui::ColorProvider* colors = GetColorProvider();
  if (!colors) {
    return;
  }
  // The empty window's shade of the space (Loafer's mixer), as the maintainer chose
  // it (2026-10-16): the line matches the window it opens into.
  const SkColor empty = colors->GetColor(kColorWebContentsBackground);
  fill_->SetColor(SkColor4f::FromColor(empty));
  glint_->SetColor(SkColor4f::FromColor(
      color_utils::AlphaBlend(SK_ColorWHITE, empty, kGlintLighten)));
}

BEGIN_METADATA(LoaferLoadingLine)
END_METADATA
