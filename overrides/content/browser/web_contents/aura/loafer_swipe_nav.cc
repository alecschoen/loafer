#include "content/browser/web_contents/aura/loafer_swipe_nav.h"

#include <stdint.h>

#include <algorithm>
#include <cmath>
#include <list>
#include <string>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/i18n/rtl.h"
#include "base/no_destructor.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_number_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/bind_post_task.h"
#include "cc/paint/paint_flags.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/browser/renderer_host/frame_navigation_entry.h"
#include "content/browser/renderer_host/navigation_controller_impl.h"
#include "content/browser/renderer_host/navigation_entry_impl.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "content/public/browser/favicon_status.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/overscroll_configuration.h"
#include "content/public/browser/preloading.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents_delegate.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/window_open_disposition.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_delegate.h"
#include "ui/compositor/layer_not_drawn.h"
#include "ui/compositor/layer_textured.h"
#include "ui/compositor/paint_recorder.h"
#include "ui/events/base_event_utils.h"
#include "ui/gfx/animation/animation.h"
#include "ui/gfx/animation/linear_animation.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/geometry/transform.h"
#include "ui/gfx/image/image.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/skia_paint_util.h"

namespace content {

namespace {

// Loafer's motion (LOAF-331), as chrome/browser/ui/loafer/shell/motion.h
// has it: content can't depend on chrome/, so the same switches are read
// here. Keep the two in step.
namespace motion {

constexpr base::TimeDelta kFast = base::Milliseconds(150);
constexpr base::TimeDelta kStandard = base::Milliseconds(200);
constexpr base::TimeDelta kReduced = base::Milliseconds(120);

// 0 under --loafer-no-animations; --loafer-motion-scale's otherwise.
double Scale() {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (command_line.HasSwitch("loafer-no-animations")) {
    return 0;
  }
  double scale = 1;
  if (base::StringToDouble(
          command_line.GetSwitchValueASCII("loafer-motion-scale"), &scale) &&
      scale >= 0) {
    return scale;
  }
  return 1;
}

bool On() {
  return Scale() > 0;
}

// The desktop's animations off; --force-prefers-reduced-motion in tests.
bool Reduced() {
  return gfx::Animation::PrefersReducedMotion();
}

base::TimeDelta Duration(base::TimeDelta full) {
  const base::TimeDelta length = Reduced() ? std::min(full, kReduced) : full;
  return length * Scale();
}

}  // namespace motion

// Let go past this share of the page's width, it completes (Chromium's own
// rule: 30% of the display's, whatever the window).
constexpr float kCompleteFraction = 0.4f;
// Or flicked: the fingers going at least this fast as they lift, in dips/s
// (Chromium's own fling threshold for overscroll), over the last 80 ms; the
// page moved at least a little.
constexpr float kFlickSpeed = 1100.f;
constexpr float kFlickMinTravel = 16.f;
constexpr base::TimeDelta kFlickWindow = base::Milliseconds(80);
// The picture underneath trails the page by this share of what's left.
constexpr float kParallax = 0.3f;
// The page's edge over the picture: 20 dips of 18% black, as the mockup's
// box-shadow (-8px 0 20px rgba(0,0,0,.18)).
constexpr int kShadowWidth = 20;
constexpr SkColor kShadowColor = SkColorSetA(SK_ColorBLACK, 0x2E);
// The picture stays over the new page at most this long.
constexpr base::TimeDelta kHoldTimeout = base::Seconds(1);
// From the new page's first paint (or a commit that needs none) to the
// fade: the frame reaching the screen.
constexpr base::TimeDelta kPaintSettle = base::Milliseconds(32);

// The pictures: half the page's pixels, at most 800 wide, in memory only.
// Eight a tab, 64 MB in all, the oldest dropped first; a tab's go when it
// is discarded or has been hidden for 7 minutes (Android's back/forward
// transitions keep theirs as long).
constexpr int kPictureMaxWidth = 800;
constexpr size_t kPicturesPerTab = 8;
constexpr size_t kPicturesBudget = 64u * 1024 * 1024;
constexpr base::TimeDelta kHiddenDrop = base::Minutes(7);
constexpr base::TimeDelta kCaptureTimeout = base::Seconds(2);
// A page read back this recently (the swipe's own start) isn't again as
// its navigation starts.
constexpr base::TimeDelta kRecapture = base::Seconds(2);

const char kPictureKey[] = "LoaferSwipePicture";

// A page's picture, on its NavigationEntry. Entries' user data is never
// saved with the session and isn't copied when an entry is cloned, so a
// picture lives in memory only, private windows' too. Every picture is
// listed, oldest first, for the caps; a dropped one stays on its entry,
// empty, keeping the page's background colour for the card.
class Picture : public base::SupportsUserData::Data {
 public:
  static Picture* Get(NavigationEntry* entry) {
    return entry ? static_cast<Picture*>(entry->GetUserData(kPictureKey))
                 : nullptr;
  }

  static void Store(NavigationEntry* entry,
                    uintptr_t tab,
                    const SkBitmap& bitmap,
                    const gfx::Size& dip_size,
                    SkColor background) {
    auto picture = std::make_unique<Picture>();
    picture->tab_ = tab;
    picture->bytes_ = bitmap.computeByteSize();
    picture->image_ = gfx::ImageSkia::CreateFromBitmap(
        bitmap, static_cast<float>(bitmap.width()) / dip_size.width());
    picture->dip_size_ = dip_size;
    picture->background_ = background;
    if (picture->image_.isNull()) {
      return;
    }
    Picture* stored = picture.get();
    entry->SetUserData(kPictureKey, std::move(picture));
    All().push_back(stored);
    Bytes() += stored->bytes_;
    stored->listed_ = true;

    // The tab's oldest past its count, then anyone's past the budget.
    std::vector<Picture*> drop;
    size_t mine = 0;
    for (auto it = All().rbegin(); it != All().rend(); ++it) {
      if ((*it)->tab_ == tab && ++mine > kPicturesPerTab) {
        drop.push_back(*it);
      }
    }
    for (Picture* old : drop) {
      old->Drop();
    }
    while (Bytes() > kPicturesBudget && !All().empty()) {
      All().front()->Drop();
    }
  }

  Picture() = default;
  ~Picture() override { Drop(); }

  void Drop() {
    if (!listed_) {
      return;
    }
    std::erase(All(), this);
    Bytes() -= bytes_;
    bytes_ = 0;
    image_ = gfx::ImageSkia();
    listed_ = false;
  }

  bool empty() const { return image_.isNull(); }
  const gfx::ImageSkia& image() const { return image_; }
  const gfx::Size& dip_size() const { return dip_size_; }
  SkColor background() const { return background_; }

 private:
  static std::list<Picture*>& All() {
    static base::NoDestructor<std::list<Picture*>> all;
    return *all;
  }
  static size_t& Bytes() {
    static size_t bytes = 0;
    return bytes;
  }
  // Whose it is, for the per-tab count: an address, never followed.
  uintptr_t tab_ = 0;
  bool listed_ = false;
  size_t bytes_ = 0;
  gfx::ImageSkia image_;
  gfx::Size dip_size_;
  SkColor background_ = SK_ColorWHITE;
};

// The size a picture is read back at, in pixels.
gfx::Size PictureSize(const gfx::Size& dip_size, float scale) {
  if (dip_size.IsEmpty()) {
    return gfx::Size();
  }
  const gfx::Size pixels = gfx::ScaleToCeiledSize(dip_size, scale);
  const int width = std::clamp(pixels.width() / 2, 1, kPictureMaxWidth);
  const int height = std::max(
      1, base::ClampRound(static_cast<float>(pixels.height()) * width /
                          pixels.width()));
  return gfx::Size(width, height);
}

// The page's own background colour, as its renderer reports it; white when
// it reports none or a see-through one.
SkColor PageBackground(WebContents* contents) {
  RenderWidgetHostView* view =
      contents ? contents->GetRenderWidgetHostView() : nullptr;
  const std::optional<SkColor> colour =
      view ? view->GetBackgroundColor() : std::nullopt;
  return colour && SkColorGetA(*colour) == SK_AlphaOPAQUE ? *colour
                                                          : SK_ColorWHITE;
}

// Two entries of one document (pushState, a fragment).
bool SameDocument(NavigationEntryImpl* a, NavigationEntryImpl* b) {
  return a && b && a->root_node() && b->root_node() &&
         a->root_node()->frame_entry->document_sequence_number() ==
             b->root_node()->frame_entry->document_sequence_number();
}

gfx::ImageSkia Favicon(NavigationEntry* entry) {
  if (!entry || !entry->GetFavicon().valid ||
      entry->GetFavicon().image.IsEmpty()) {
    return gfx::ImageSkia();
  }
  return *entry->GetFavicon().image.ToImageSkia();
}

}  // namespace

// What lies under the page: its picture, or the card standing in for one.
class LoaferSwipeNav::Underneath : public ui::LayerDelegate {
 public:
  Underneath() : layer_(std::make_unique<ui::LayerTextured>()) {
    layer_->SetName("LoaferSwipeUnderneath");
    layer_->SetFillsBoundsOpaquely(true);
    layer_->set_delegate(this);
  }
  Underneath(const Underneath&) = delete;
  Underneath& operator=(const Underneath&) = delete;
  ~Underneath() override { layer_.reset(); }

  ui::Layer* layer() { return layer_.get(); }

  void SetPicture(const gfx::ImageSkia& image,
                  const gfx::Size& dip_size,
                  SkColor background) {
    image_ = image;
    dip_size_ = dip_size;
    background_ = background;
    layer_->SchedulePaint(gfx::Rect(layer_->size()));
  }

  void SetCard(SkColor background,
               const std::u16string& title,
               const gfx::ImageSkia& favicon) {
    image_ = gfx::ImageSkia();
    background_ = background;
    title_ = title;
    favicon_ = favicon;
    layer_->SchedulePaint(gfx::Rect(layer_->size()));
  }

  // ui::LayerDelegate:
  void OnPaintLayer(const ui::PaintContext& context) override {
    const gfx::Size size = layer_->size();
    ui::PaintRecorder recorder(context, size);
    gfx::Canvas* canvas = recorder.canvas();
    canvas->DrawColor(background_);
    if (!image_.isNull() && dip_size_.width() > 0) {
      // As wide as the page, from its top: the window may have been resized
      // since the picture was taken.
      const int height = base::ClampRound(
          static_cast<float>(dip_size_.height()) * size.width() /
          dip_size_.width());
      canvas->DrawImageInt(image_, 0, 0, dip_size_.width(), dip_size_.height(),
                           0, 0, size.width(), height, /*filter=*/true);
      return;
    }
    // The card: the favicon and the title, in the middle, in the page's
    // background colour.
    constexpr int kIcon = 32;
    const gfx::Point centre = gfx::Rect(size).CenterPoint();
    if (!favicon_.isNull()) {
      canvas->DrawImageInt(favicon_, 0, 0, favicon_.width(), favicon_.height(),
                           centre.x() - kIcon / 2, centre.y() - kIcon - 8,
                           kIcon, kIcon, /*filter=*/true);
    }
    const SkColor text =
        SkColorSetA(color_utils::GetColorWithMaxContrast(background_), 0xCC);
    canvas->DrawStringRectWithFlags(
        title_, gfx::FontList().DeriveWithSizeDelta(3), text,
        gfx::Rect(32, centre.y() + 4, std::max(0, size.width() - 64), 28),
        gfx::Canvas::TEXT_ALIGN_CENTER);
  }
  void OnDeviceScaleFactorChanged(float old_device_scale_factor,
                                  float new_device_scale_factor) override {}

 private:
  std::unique_ptr<ui::Layer> layer_;
  gfx::ImageSkia image_;
  gfx::Size dip_size_;
  SkColor background_ = SK_ColorWHITE;
  std::u16string title_;
  gfx::ImageSkia favicon_;
};

// The page's edge over the picture: a soft shadow off it.
class LoaferSwipeNav::Shadow : public ui::LayerDelegate {
 public:
  // |page_right|: the page lies to the shadow's right (it moves right).
  explicit Shadow(bool page_right)
      : layer_(std::make_unique<ui::LayerTextured>()),
        page_right_(page_right) {
    layer_->SetName("LoaferSwipeShadow");
    layer_->SetFillsBoundsOpaquely(false);
    layer_->set_delegate(this);
  }
  Shadow(const Shadow&) = delete;
  Shadow& operator=(const Shadow&) = delete;
  ~Shadow() override { layer_.reset(); }

  ui::Layer* layer() { return layer_.get(); }

  // ui::LayerDelegate:
  void OnPaintLayer(const ui::PaintContext& context) override {
    const gfx::Size size = layer_->size();
    ui::PaintRecorder recorder(context, size);
    cc::PaintFlags flags;
    flags.setShader(gfx::CreateGradientShader(
        gfx::Point(), gfx::Point(size.width(), 0),
        page_right_ ? SK_ColorTRANSPARENT : kShadowColor,
        page_right_ ? kShadowColor : SK_ColorTRANSPARENT));
    recorder.canvas()->DrawRect(gfx::Rect(size), flags);
  }
  void OnDeviceScaleFactorChanged(float old_device_scale_factor,
                                  float new_device_scale_factor) override {}

 private:
  std::unique_ptr<ui::Layer> layer_;
  const bool page_right_;
};

// static
bool LoaferSwipeNav::Wanted() {
  const base::FeatureList* features = base::FeatureList::GetInstance();
  return features && !features->IsFeatureOverriddenFromCommandLine(
                         "LoaferShell",
                         base::FeatureList::OVERRIDE_DISABLE_FEATURE);
}

LoaferSwipeNav::LoaferSwipeNav(WebContentsImpl* web_contents)
    : WebContentsObserver(web_contents), web_contents_(web_contents) {}

LoaferSwipeNav::~LoaferSwipeNav() {
  Finish();
  // Overscroll switched off (Settings): the pictures have no use. While the
  // tab itself goes, its entries take them.
  if (web_contents()) {
    DropPictures();
  }
}

gfx::Size LoaferSwipeNav::GetDisplaySize() const {
  // Only asked whether it's empty: LoaferShouldComplete() decides.
  aura::Window* window = web_contents_->GetNativeView();
  return window ? window->bounds().size() : gfx::Size();
}

bool LoaferSwipeNav::OnOverscrollUpdate(float delta_x) {
  if (mode_ == OVERSCROLL_NONE) {
    return false;
  }
  travel_ =
      std::clamp(mode_ == OVERSCROLL_EAST ? delta_x : -delta_x, 0.f, width_);
  const base::TimeTicks now = base::TimeTicks::Now();
  samples_.emplace_back(now, travel_);
  while (samples_.size() > 2 && now - samples_[1].first > kFlickWindow) {
    samples_.pop_front();
  }
  if (phase_ == Phase::kDragging) {
    offset_ = travel_;
    Layout();
  }
  return true;
}

void LoaferSwipeNav::OnOverscrollComplete(OverscrollMode overscroll_mode) {
  if (mode_ == OVERSCROLL_NONE) {
    return;  // a swipe this ignored, or one already let go
  }
  mode_ = OVERSCROLL_NONE;
  if (phase_ == Phase::kDragging) {
    Complete();
    return;
  }
  // Nothing drawn (--loafer-no-animations): it just goes.
  if (to_opener_) {
    if (WebContentsDelegate* delegate = web_contents_->GetDelegate()) {
      delegate->GoBackToOpener(web_contents_);
    }
    return;
  }
  Navigate();
}

void LoaferSwipeNav::OnOverscrollModeChange(OverscrollMode old_mode,
                                            OverscrollMode new_mode,
                                            OverscrollSource source,
                                            cc::OverscrollBehavior behavior) {
  if (new_mode == OVERSCROLL_NONE) {
    if (mode_ == OVERSCROLL_NONE) {
      return;
    }
    // Let go short of it (a fling the wrong way, back under the start
    // threshold, a turn to vertical, a key): it springs back.
    mode_ = OVERSCROLL_NONE;
    if (phase_ == Phase::kDragging) {
      SpringBack();
    }
    return;
  }
  // A new swipe: the controller passes through NONE between two. Vertical
  // ones (pull-to-refresh, off on desktop) and pages whose
  // overscroll-behavior-x keeps the swipe aren't this one's.
  mode_ = OVERSCROLL_NONE;
  if ((new_mode != OVERSCROLL_EAST && new_mode != OVERSCROLL_WEST) ||
      !behavior.PropagatesXScroll()) {
    return;
  }
  Start(new_mode, source);
}

std::optional<float> LoaferSwipeNav::GetMaxOverscrollDelta() const {
  if (mode_ == OVERSCROLL_NONE) {
    return std::nullopt;
  }
  return width_;
}

std::optional<bool> LoaferSwipeNav::LoaferShouldComplete(float distance,
                                                         float speed) const {
  if (mode_ == OVERSCROLL_NONE) {
    return false;
  }
  const float start = source_ == OverscrollSource::TOUCHPAD
                          ? OverscrollConfig::kStartTouchpadThresholdDips
                          : OverscrollConfig::kStartTouchscreenThresholdDips;
  const float travel = std::max(0.f, distance - start);
  return travel >= kCompleteFraction * width_ ||
         (std::max(speed, FingerSpeed()) >= kFlickSpeed &&
          travel >= kFlickMinTravel);
}

float LoaferSwipeNav::FingerSpeed() const {
  if (samples_.empty()) {
    return 0.f;
  }
  // From the newest sample at least the window old (or the oldest kept) to
  // now: fingers that stopped before lifting count their pause.
  const base::TimeTicks now = base::TimeTicks::Now();
  auto from = samples_.begin();
  for (auto it = samples_.begin(); it != samples_.end(); ++it) {
    if (now - it->first >= kFlickWindow) {
      from = it;
    }
  }
  const float seconds = (now - from->first).InSecondsF();
  if (seconds <= 0.f) {
    return 0.f;
  }
  return std::max(0.f, (samples_.back().second - from->second) / seconds);
}

void LoaferSwipeNav::Start(OverscrollMode mode, OverscrollSource source) {
  // Which way the fingers went: the scroll's way (EAST is content moving
  // right), unless Wayland says the scroll runs against them -- natural
  // scrolling off, where fingers to the right scroll content left.
  int fingers = mode == OVERSCROLL_EAST ? 1 : -1;
  if (source == OverscrollSource::TOUCHPAD &&
      ui::LoaferHorizontalScrollInverted() == false) {
    fingers = -fingers;
  }
  // Fingers towards the page's start go back: right, or left in RTL.
  const bool back = (fingers > 0) != base::i18n::IsRTL();
  NavigationControllerImpl& controller = web_contents_->GetController();
  WebContentsDelegate* delegate = web_contents_->GetDelegate();
  const bool to_opener = back && !controller.CanGoBack() && delegate &&
                         delegate->CanGoBackToOpener(web_contents_);
  if (back ? !controller.CanGoBack() && !to_opener
           : !controller.CanGoForward()) {
    return;
  }

  Finish();  // whatever the last swipe left up
  mode_ = mode;
  source_ = source;
  back_ = back;
  to_opener_ = to_opener;
  direction_ = fingers;
  reduced_ = motion::Reduced();
  offset_ = 0.f;
  travel_ = 0.f;
  samples_.clear();
  ++swipe_;
  aura::Window* window = web_contents_->GetNativeView();
  width_ = window ? window->bounds().width() : 0.f;
  if (back_) {
    web_contents_->BackNavigationLikely(
        preloading_predictor::kBackGestureNavigation,
        WindowOpenDisposition::kCurrentTab);
  }
  // The page on screen, for the way back to it.
  CapturePage();
  if (!motion::On() || !window || width_ <= 0.f || !window->layer() ||
      !window->layer()->parent()) {
    return;  // nothing drawn: the swipe just navigates when it completes
  }
  BuildLayers();
  phase_ = Phase::kDragging;
  Layout();
}

void LoaferSwipeNav::BuildLayers() {
  window_ = web_contents_->GetNativeView();
  window_observation_.Observe(window_.get());

  // Over the page's native view, as its sibling, with its bounds and its
  // card's clip: the card's rounded corners are on that view's layer
  // (NativeViewHost), so the page moving inside them stays inside the card,
  // never over the window's margin.
  ui::Layer* card = window_->layer();
  root_ = std::make_unique<ui::LayerNotDrawn>();
  root_->SetName("LoaferSwipeNav");
  root_->SetBounds(card->bounds());
  root_->SetMasksToBounds(true);
  if (!card->clip_rect().IsEmpty()) {
    root_->SetClipRect(card->clip_rect());
  }
  root_->SetRoundedCornerRadius(card->rounded_corner_radii());
  root_->SetIsFastRoundedCorner(true);
  card->parent()->Add(root_.get());
  card->parent()->StackAbove(root_.get(), card);
  const gfx::Rect bounds(card->bounds().size());

  underneath_ = std::make_unique<Underneath>();
  underneath_->layer()->SetBounds(bounds);
  root_->Add(underneath_->layer());
  NavigationControllerImpl& controller = web_contents_->GetController();
  if (to_opener_) {
    // The opener tab as it is now: its card at once, its picture a frame
    // or so later.
    WebContentsDelegate* delegate = web_contents_->GetDelegate();
    WebContents* opener =
        delegate ? delegate->GetBackToOpenerContents(web_contents_) : nullptr;
    NavigationEntry* entry =
        opener ? opener->GetController().GetLastCommittedEntry() : nullptr;
    underneath_->SetCard(PageBackground(opener),
                         entry ? entry->GetTitleForDisplay() : u"",
                         Favicon(entry));
    RenderWidgetHostView* view =
        opener ? opener->GetRenderWidgetHostView() : nullptr;
    if (view && view->IsSurfaceAvailableForCopy()) {
      const gfx::Size dip_size = view->GetViewBounds().size();
      const gfx::Size size =
          PictureSize(dip_size, view->GetDeviceScaleFactor());
      if (!size.IsEmpty()) {
        view->CopyFromSurface(
            gfx::Rect(), size, kCaptureTimeout,
            base::BindPostTaskToCurrentDefault(base::BindOnce(
                &LoaferSwipeNav::OnOpenerPicture,
                swipe_weak_factory_.GetWeakPtr(), swipe_, dip_size)));
      }
    }
  } else {
    NavigationEntryImpl* target = controller.GetEntryAtOffset(back_ ? -1 : 1);
    Picture* picture = Picture::Get(target);
    if (picture && !picture->empty()) {
      underneath_->SetPicture(picture->image(), picture->dip_size(),
                              picture->background());
    } else {
      // No picture: a pushState entry (the page's own document, so its
      // colour), a restored one, one dropped for memory.
      const SkColor background =
          picture ? picture->background()
          : SameDocument(target, controller.GetLastCommittedEntry())
              ? PageBackground(web_contents_)
              : SK_ColorWHITE;
      underneath_->SetCard(background,
                           target ? target->GetTitleForDisplay() : u"",
                           Favicon(target));
    }
  }

  // Under reduced motion only the picture, fading in over the page.
  if (reduced_) {
    underneath_->layer()->SetOpacity(0.f);
    return;
  }
  shadow_ = std::make_unique<Shadow>(direction_ > 0);
  shadow_->layer()->SetBounds(gfx::Rect(kShadowWidth, bounds.height()));
  root_->Add(shadow_->layer());
  // The page: a mirror of its layer, which shows what the page shows as it
  // goes, while the page itself stays put under this.
  RenderWidgetHostView* view = web_contents_->GetRenderWidgetHostView();
  aura::Window* page = view ? view->GetNativeView() : nullptr;
  if (page && page->layer()) {
    gfx::Rect at(page->bounds().size());
    aura::Window::ConvertRectToTarget(page, window_.get(), &at);
    page_ = page->layer()->Mirror();
    page_->SetName("LoaferSwipePage");
    page_->SetBounds(at);
    page_->SetTransform(gfx::Transform());
    root_->Add(page_.get());
  }
}

void LoaferSwipeNav::Layout() {
  if (!root_) {
    return;
  }
  const float travel = std::clamp(offset_, 0.f, width_);
  if (reduced_) {
    underneath_->layer()->SetOpacity(
        std::min(1.f, travel / (kCompleteFraction * width_)));
    return;
  }
  gfx::Transform page;
  page.Translate(direction_ * travel, 0);
  if (page_) {
    page_->SetTransform(page);
  }
  // The picture trails the page, catching up as it goes.
  gfx::Transform under;
  under.Translate(-direction_ * (width_ - travel) * kParallax, 0);
  underneath_->layer()->SetTransform(under);
  if (shadow_) {
    // Off the page's edge that leads into the picture.
    gfx::Transform edge;
    edge.Translate(direction_ > 0 ? travel - kShadowWidth : width_ - travel,
                   0);
    shadow_->layer()->SetTransform(edge);
  }
}

void LoaferSwipeNav::SpringBack() {
  from_ = offset_;
  to_ = 0.f;
  Animate(Phase::kSettling, motion::Duration(motion::kStandard));
}

void LoaferSwipeNav::Complete() {
  // The page as it was when let go: the navigation may soon show the next
  // one in the same view, which the mirror would follow.
  if (page_) {
    std::unique_ptr<ui::Layer> frozen = page_->Clone();
    frozen->SetName("LoaferSwipePage");
    root_->Add(frozen.get());
    root_->StackAbove(frozen.get(), page_.get());
    page_ = std::move(frozen);
  }
  from_ = offset_;
  // Out of the card; under reduced motion, the picture in full.
  to_ = reduced_ ? kCompleteFraction * width_ : width_;
  released_ = false;
  Animate(Phase::kCompleting, motion::Duration(motion::kStandard));
  if (!to_opener_) {
    // The navigation at once, under the slide; the picture comes off once
    // the new page paints, or after a second whatever happens.
    timeout_timer_.Start(FROM_HERE, kHoldTimeout,
                         base::BindOnce(&LoaferSwipeNav::Release,
                                        base::Unretained(this),
                                        base::TimeDelta()));
    Navigate();
  }
}

void LoaferSwipeNav::OnSlidOut() {
  page_.reset();
  shadow_.reset();
  phase_ = Phase::kHolding;
  if (to_opener_) {
    // Closes this tab, posted (the delegate's), and this with it; the
    // opener shows what its picture showed. Should nothing close it -- the
    // opener went meanwhile -- the picture comes off after the hold.
    timeout_timer_.Start(FROM_HERE, kHoldTimeout,
                         base::BindOnce(&LoaferSwipeNav::StartFade,
                                        base::Unretained(this)));
    if (WebContentsDelegate* delegate = web_contents_->GetDelegate()) {
      delegate->GoBackToOpener(web_contents_);
    }
    return;
  }
  if (released_) {
    Release(release_delay_);
  }
}

void LoaferSwipeNav::Navigate() {
  NavigationControllerImpl& controller = web_contents_->GetController();
  if (back_ && controller.CanGoBack()) {
    controller.GoBack();
  } else if (!back_ && controller.CanGoForward()) {
    controller.GoForward();
  }
}

void LoaferSwipeNav::Release(base::TimeDelta delay) {
  if (phase_ == Phase::kCompleting) {
    released_ = true;
    release_delay_ = delay;
    return;
  }
  if (phase_ != Phase::kHolding || to_opener_) {
    return;
  }
  timeout_timer_.Stop();
  release_timer_.Start(
      FROM_HERE, delay,
      base::BindOnce(&LoaferSwipeNav::StartFade, base::Unretained(this)));
}

void LoaferSwipeNav::StartFade() {
  if (phase_ != Phase::kHolding) {
    return;
  }
  from_ = 1.f;
  to_ = 0.f;
  Animate(Phase::kFading, motion::Duration(motion::kFast));
}

void LoaferSwipeNav::Animate(Phase phase, base::TimeDelta duration) {
  phase_ = phase;
  // Never ended synchronously: the callers carry on after this.
  animation_ = std::make_unique<gfx::LinearAnimation>(
      std::max(duration, base::Milliseconds(1)),
      gfx::LinearAnimation::kDefaultFrameRate, this);
  animation_->Start();
}

void LoaferSwipeNav::Finish() {
  phase_ = Phase::kIdle;
  animation_.reset();
  release_timer_.Stop();
  timeout_timer_.Stop();
  released_ = false;
  page_.reset();
  shadow_.reset();
  underneath_.reset();
  root_.reset();
  window_observation_.Reset();
  window_ = nullptr;
}

void LoaferSwipeNav::Abort() {
  mode_ = OVERSCROLL_NONE;
  Finish();
}

void LoaferSwipeNav::AnimationProgressed(const gfx::Animation* animation) {
  if (animation != animation_.get()) {
    return;
  }
  // Ease-out cubic, as the rest of Loafer's motion.
  const double t = animation->GetCurrentValue();
  const float eased = static_cast<float>(1.0 - std::pow(1.0 - t, 3));
  const float value = from_ + (to_ - from_) * eased;
  if (phase_ == Phase::kFading) {
    if (root_) {
      root_->SetOpacity(value);
    }
    return;
  }
  offset_ = value;
  Layout();
}

void LoaferSwipeNav::AnimationEnded(const gfx::Animation* animation) {
  // Ending, the animation may be replaced or let go here: Animation::Stop()
  // calls this last.
  if (animation != animation_.get()) {
    return;
  }
  switch (phase_) {
    case Phase::kSettling:
    case Phase::kFading:
      Finish();
      break;
    case Phase::kCompleting:
      OnSlidOut();
      break;
    case Phase::kIdle:
    case Phase::kDragging:
    case Phase::kHolding:
      break;
  }
}

void LoaferSwipeNav::AnimationCanceled(const gfx::Animation* animation) {}

void LoaferSwipeNav::DidStartNavigation(NavigationHandle* navigation_handle) {
  // The page about to be left, while it's still on screen: its picture is
  // for coming back to it. Not for a reload (the same entry again) or a
  // same-document navigation (pushState: those entries get the card).
  if (navigation_handle->IsInPrimaryMainFrame() &&
      !navigation_handle->IsSameDocument() &&
      navigation_handle->GetReloadType() == ReloadType::NONE) {
    CapturePage();
  }
}

void LoaferSwipeNav::DidFinishNavigation(NavigationHandle* navigation_handle) {
  if (!navigation_handle->IsInPrimaryMainFrame() ||
      (phase_ != Phase::kCompleting && phase_ != Phase::kHolding)) {
    return;
  }
  // Nothing more will paint, or what shows is already painted: a failed or
  // cancelled navigation, a same-document one, a page back from the
  // back/forward cache or a prerender. A new document waits for its paint.
  if (!navigation_handle->HasCommitted() ||
      navigation_handle->IsSameDocument() ||
      navigation_handle->IsServedFromBackForwardCache() ||
      navigation_handle->IsPrerenderedPageActivation()) {
    Release(kPaintSettle);
  }
}

void LoaferSwipeNav::DidFirstVisuallyNonEmptyPaint() {
  Release(kPaintSettle);
}

void LoaferSwipeNav::OnVisibilityChanged(Visibility visibility) {
  // Occluded (the window covered) keeps it all: the page is still the
  // tab's on screen.
  if (visibility != Visibility::HIDDEN) {
    hidden_timer_.Stop();
    return;
  }
  Abort();
  hidden_timer_.Start(FROM_HERE, kHiddenDrop,
                      base::BindOnce(&LoaferSwipeNav::DropPictures,
                                     base::Unretained(this)));
}

void LoaferSwipeNav::AboutToBeDiscarded(WebContents* new_contents) {
  DropPictures();
}

void LoaferSwipeNav::WasDiscarded() {
  DropPictures();
}

void LoaferSwipeNav::OnWindowBoundsChanged(aura::Window* window,
                                           const gfx::Rect& old_bounds,
                                           const gfx::Rect& new_bounds,
                                           ui::PropertyChangeReason reason) {
  Abort();  // the card resized or moved under the slide
}

void LoaferSwipeNav::OnWindowParentChanged(aura::Window* window,
                                           aura::Window* parent) {
  Abort();
}

void LoaferSwipeNav::OnWindowRemovingFromRootWindow(aura::Window* window,
                                                    aura::Window* new_root) {
  Abort();
}

void LoaferSwipeNav::OnWindowDestroying(aura::Window* window) {
  Abort();
}

void LoaferSwipeNav::CapturePage() {
  // Nothing is drawn without motion, so no pictures either; and only a page
  // that is the window's has a current frame.
  if (!motion::On() || web_contents_->GetVisibility() == Visibility::HIDDEN) {
    return;
  }
  NavigationEntryImpl* entry =
      web_contents_->GetController().GetLastCommittedEntry();
  RenderWidgetHostView* view = web_contents_->GetRenderWidgetHostView();
  if (!entry || entry->IsInitialEntry() || !view ||
      !view->IsSurfaceAvailableForCopy()) {
    return;
  }
  const base::TimeTicks now = base::TimeTicks::Now();
  if (entry->GetUniqueID() == last_capture_entry_ &&
      now - last_capture_time_ < kRecapture) {
    return;
  }
  const gfx::Size dip_size = view->GetViewBounds().size();
  const gfx::Size size = PictureSize(dip_size, view->GetDeviceScaleFactor());
  if (size.IsEmpty()) {
    return;
  }
  last_capture_entry_ = entry->GetUniqueID();
  last_capture_time_ = now;
  view->CopyFromSurface(
      gfx::Rect(), size, kCaptureTimeout,
      base::BindPostTaskToCurrentDefault(base::BindOnce(
          &LoaferSwipeNav::OnPagePicture, swipe_weak_factory_.GetWeakPtr(),
          entry->GetUniqueID(), dip_size, PageBackground(web_contents_))));
}

void LoaferSwipeNav::OnPagePicture(int entry_id,
                                   gfx::Size dip_size,
                                   SkColor background,
                                   const CopyFromSurfaceResult& result) {
  if (!result.has_value() || result->bitmap.drawsNothing() ||
      dip_size.IsEmpty()) {
    return;
  }
  // The entry may have gone meanwhile (pruned, the session replaced).
  NavigationEntryImpl* entry =
      web_contents_->GetController().GetEntryWithUniqueID(entry_id);
  if (entry) {
    Picture::Store(entry, reinterpret_cast<uintptr_t>(this), result->bitmap,
                   dip_size, background);
  }
}

void LoaferSwipeNav::OnOpenerPicture(int swipe,
                                     gfx::Size dip_size,
                                     const CopyFromSurfaceResult& result) {
  if (swipe != swipe_ || !underneath_ || !result.has_value() ||
      result->bitmap.drawsNothing() || dip_size.IsEmpty()) {
    return;
  }
  underneath_->SetPicture(
      gfx::ImageSkia::CreateFromBitmap(
          result->bitmap,
          static_cast<float>(result->bitmap.width()) / dip_size.width()),
      dip_size, SK_ColorWHITE);
}

void LoaferSwipeNav::DropPictures() {
  NavigationControllerImpl& controller = web_contents_->GetController();
  for (int i = 0; i < controller.GetEntryCount(); ++i) {
    if (Picture* picture = Picture::Get(controller.GetEntryAtIndex(i))) {
      picture->Drop();
    }
  }
}

}  // namespace content
