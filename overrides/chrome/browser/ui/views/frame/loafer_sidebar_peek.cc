#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <map>
#include <memory>
#include <optional>
#include <string_view>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "build/build_config.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/views/frame/contents_web_view.h"
#include "chrome/browser/ui/views/frame/browser_widget.h"
#include "chrome/browser/ui/views/frame/loafer_resize_handle.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"
#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"
#include "components/tabs/public/tab_interface.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_solid_color.h"
#include "ui/compositor/scoped_layer_animation_settings.h"
#include "ui/compositor/layer_animator.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/gfx/geometry/rrect_f.h"
#include "ui/views/background.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/gfx/animation/animation.h"
#include "ui/gfx/animation/tween.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/events/event.h"
#include "ui/views/focus/focus_manager.h"
#include "ui/views/view.h"
#include "ui/views/view_class_properties.h"
#include "ui/aura/env.h"
#include "ui/aura/window.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/widget/widget.h"

namespace {

// See LoaferSidebarPeek::UpdateKeeper(). Paints nothing, takes no clicks;
// it only hears the pointer come and go.
class PeekKeeper : public views::View {
  METADATA_HEADER(PeekKeeper, views::View)

 public:
  explicit PeekKeeper(base::RepeatingCallback<void(bool)> on_hover)
      : on_hover_(std::move(on_hover)) {
    SetProperty(views::kViewIgnoredByLayoutKey, true);
    SetFocusBehavior(views::View::FocusBehavior::NEVER);
  }

  void OnMouseEntered(const ui::MouseEvent& event) override {
    on_hover_.Run(true);
  }
  void OnMouseExited(const ui::MouseEvent& event) override {
    on_hover_.Run(false);
  }

 private:
  base::RepeatingCallback<void(bool)> on_hover_;
};

BEGIN_METADATA(PeekKeeper)
END_METADATA

std::map<BrowserWindowInterface*, LoaferSidebarPeek*>& Peeks() {
  static base::NoDestructor<
      std::map<BrowserWindowInterface*, LoaferSidebarPeek*>>
      peeks;
  return *peeks;
}

}  // namespace

// The peek card's own background, painted natively under the sidebar page
// (LOAF-172). The page paints the card itself (sidebar.css, html.peek), but
// only once it has loaded: a window out from the start -- a private window
// opened with the sidebar hidden -- showed the page's grey through the
// see-through sidebar for half a second. This is there from the first frame,
// in the window's space colour or gradient, laid out as the page's is; the
// page's card then covers it exactly. 1px smaller all round, so it never
// shows along the page's own edge -- while a colour is being edited or
// swiped, the page's card differs from this one.
class LoaferPeekCardBackground : public views::Background {
 public:
  // Weak: the sidebar page's view may outlive the peek.
  explicit LoaferPeekCardBackground(base::WeakPtr<LoaferSidebarPeek> peek)
      : peek_(std::move(peek)) {}

  void Paint(gfx::Canvas* canvas, views::View* view) const override {
    const std::optional<LoaferSidebarPeek::CardLook> look =
        peek_ ? peek_->CardLookNow() : std::nullopt;
    if (!look) {
      return;
    }
    gfx::RectF r(0, 0, std::min(look->width, view->width()), view->height());
    r.Inset(1);
    if (r.IsEmpty()) {
      return;
    }
    const float right = std::max(0, loafer::shell::ContentCornerRadius() - 1);
    // The left corners are rounder than the page's by what the card is
    // larger (HiddenBounds), and square flush with the screen in F11.
    const float left = look->flush ? 0 : right + look->grow;
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    if (look->to) {
      // The page's: linear-gradient(165deg) over the window's size, from the
      // sidebar page's own top left (sidebar.ts, peekBackground()).
      constexpr float kRadians = 165.0f * 3.14159265f / 180.0f;
      const float dx = std::sin(kRadians), dy = -std::cos(kRadians);
      const float w = look->window.width(), h = look->window.height();
      const float half = (std::abs(w * dx) + std::abs(h * dy)) / 2;
      const SkPoint points[2] = {
          SkPoint::Make(w / 2 - dx * half, h / 2 - dy * half),
          SkPoint::Make(w / 2 + dx * half, h / 2 + dy * half)};
      const SkColor4f colors[2] = {SkColor4f::FromColor(look->from),
                                   SkColor4f::FromColor(*look->to)};
      flags.setShader(cc::PaintShader::MakeLinearGradient(
          points, colors, nullptr, 2, SkTileMode::kClamp));
    } else {
      flags.setColor(look->from);
    }
    const SkRRect card(
        gfx::RRectF(r, gfx::RoundedCornersF(left, right, right, left)));
    canvas->sk_canvas()->drawRRect(card, flags);
    // A theme's pattern from the window's top, in one with the window's own
    // beside the card (LOAF-594).
    loafer::shell::PaintPattern(look->pattern, gfx::PointF(0, -look->top),
                                canvas->image_scale(),
                                [&](const cc::PaintFlags& over) {
                                  canvas->sk_canvas()->drawRRect(card, over);
                                });
  }

 private:
  const base::WeakPtr<LoaferSidebarPeek> peek_;
};

std::optional<LoaferSidebarPeek::CardLook> LoaferSidebarPeek::CardLookNow()
    const {
  if (!Hidden() || !IsPeeking() || card_width_ <= 0) {
    return std::nullopt;
  }
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  const auto colors =
      spaces ? spaces->WindowColors(browser_->GetSessionID().id())
             : std::nullopt;
  if (!colors) {
    return std::nullopt;
  }
  views::Widget* widget = sidebar_->GetWidget();
  return CardLook{colors->first, colors->second, card_width_,
                  loafer::shell::InBrowserFullscreen(browser_.get()),
                  widget ? widget->GetWindowBoundsInScreen().size()
                         : gfx::Size(),
                  spaces->WindowPattern(browser_->GetSessionID().id()),
                  CardTop(), Grow()};
}

int LoaferSidebarPeek::Grow() const {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  if (!spaces) {
    return 1;
  }
  const loafer::SpacesService::Edge edge =
      spaces->WindowEdge(browser_->GetSessionID().id());
  return edge.line ? std::max(1, base::ClampCeil(edge.width)) : 1;
}

bool LoaferSidebarPeek::HasHardShadow() const {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  return spaces && spaces->WindowEdge(browser_->GetSessionID().id()).drop > 0;
}

void LoaferSidebarPeek::LookChanged() {
  if (!Hidden() || !IsPeeking()) {
    return;  // looked up when it next comes out
  }
  Relayout();
  UpdateHardShadow();
  if (notified_ && CardTop() != notified_top_) {
    Notify(true);
  }
}

void LoaferSidebarPeek::UpdateHardShadow() {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  const loafer::SpacesService::Edge edge =
      spaces && Hidden() && IsPeeking()
          ? spaces->WindowEdge(browser_->GetSessionID().id())
          : loafer::SpacesService::Edge();
  if (edge.drop <= 0 || card_width_ <= 0 || !region_->layer()) {
    if (hard_shadow_) {
      region_->RemoveLayerFromRegions(hard_shadow_.get());
      hard_shadow_.reset();
    }
    return;
  }
  if (!hard_shadow_) {
    hard_shadow_ = ui::Layer::Create(ui::LAYER_SOLID_COLOR);
    hard_shadow_->SetName("LoaferPeekHardShadow");
    region_->AddLayerToRegion(hard_shadow_.get(), views::LayerRegion::kBelow);
  }
  hard_shadow_->AsSolidColor()->SetColor(SkColor4f::FromColor(edge.shadow));
  hard_shadow_->SetOpacity(region_->layer()->opacity());
  gfx::Rect card = region_->layer()->bounds();
  // A menu reaching over the page widens the region, not the card.
  card.set_width(std::min(card.width(), card_width_));
  card.Offset(edge.drop, edge.drop);
  hard_shadow_->SetBounds(card);
  const float right = loafer::shell::ContentCornerRadius();
  const float left =
      loafer::shell::InBrowserFullscreen(browser_.get()) ? 0 : right + Grow();
  hard_shadow_->SetRoundedCornerRadius(
      gfx::RoundedCornersF(left, right, right, left));
  // Clipped where the card is, at the window's edge.
  gfx::Rect clip = region_->layer()->clip_rect();
  if (!clip.IsEmpty()) {
    clip.Offset(-edge.drop, -edge.drop);
  }
  hard_shadow_->SetClipRect(clip);
}

int LoaferSidebarPeek::CardTop() const {
  const int margin = loafer::shell::InBrowserFullscreen(browser_.get())
                         ? 0
                         : loafer::shell::ContentMargin();
  return margin > 0 ? std::max(0, margin - Grow()) : 0;
}

// The window's own leave, on its root window: the platform's exit, aimed at
// the root, not one of the synthesized exits aura sends between the
// window's own windows as the pointer moves over them.
class LoaferSidebarPeek::WindowLeaveWatcher : public ui::EventHandler,
                                              public aura::WindowObserver {
 public:
  WindowLeaveWatcher(LoaferSidebarPeek* peek, aura::Window* root)
      : peek_(peek), root_(root) {
    root_->AddPreTargetHandler(this);
    root_->AddObserver(this);
  }
  ~WindowLeaveWatcher() override { Stop(); }

  aura::Window* root() const { return root_; }

  // ui::EventHandler:
  void OnMouseEvent(ui::MouseEvent* event) override {
    switch (event->type()) {
      case ui::EventType::kMouseMoved:
      case ui::EventType::kMouseDragged:
        // The last step the pointer took, in the screen: the way it was
        // going when it left.
        if (!(event->flags() & ui::EF_IS_SYNTHESIZED)) {
          peek_->SetPointerOutside(false);
          peek_->NoteRealMove(static_cast<aura::Window*>(event->target()));
          const gfx::Point at = aura::Env::GetInstance()->last_mouse_location();
          step_ = at - last_.value_or(at);
          last_ = at;
        }
        break;
      case ui::EventType::kMouseEntered:
      case ui::EventType::kMousePressed:
        // Back in the window: seen here before anything inside it hears.
        if (!(event->flags() & ui::EF_IS_SYNTHESIZED)) {
          peek_->SetPointerOutside(false);
        }
        break;
      case ui::EventType::kMouseExited:
        // The platform's leave: aura's own exits between its windows are
        // synthesized. Aimed at whichever window the targeter finds at the
        // last position -- the page's or the sidebar's, seldom the root.
        if (!(event->flags() & ui::EF_IS_SYNTHESIZED)) {
          // Where it was last seen inside, not where the leave says it
          // went: that's outside (LOAF-477, Windows).
          peek_->SetPointerOutside(true, last_);
          peek_->OnWindowLeft(step_);
          peek_->PointerLeftWindow();
        }
        break;
      default:
        break;
    }
  }
  // aura::WindowObserver:
  void OnWindowDestroying(aura::Window* window) override { Stop(); }

 private:
  void Stop() {
    if (root_) {
      root_->RemovePreTargetHandler(this);
      root_->RemoveObserver(this);
      root_ = nullptr;
    }
  }

  raw_ptr<LoaferSidebarPeek> peek_;
  raw_ptr<aura::Window> root_;
  std::optional<gfx::Point> last_;
  gfx::Vector2d step_;
};

LoaferSidebarPeek::LoaferSidebarPeek(BrowserWindowInterface* browser,
                                     views::View* region,
                                     views::View* sidebar)
    : browser_(browser),
      region_(region),
      sidebar_(sidebar),
      user_hidden_(loafer::shell::SidebarHidden()) {
  Peeks()[browser_] = this;
  // --loafer-peek-slide-ms=N sets the slide's length: to tune it by feel,
  // and for verify-peek.mjs, which slows it down to see every frame of it.
  int ms = 0;
  if (base::StringToInt(base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
                            "loafer-peek-slide-ms"),
                        &ms) &&
      ms >= 0) {
    slide_override_ = base::Milliseconds(ms);
  }
  SetSlideLength();
  slide_.SetTweenType(gfx::Tween::EASE_OUT);
  // Under the sidebar page, while it peeks (LOAF-172).
  sidebar_->SetBackground(
      std::make_unique<LoaferPeekCardBackground>(weak_factory_.GetWeakPtr()));
  region_observation_.Observe(region_);
  ObserveWidget();
  if (TabStripModel* model = browser_->GetTabStripModel()) {
    model->AddObserver(this);
  }
  // A window that opens empty has its peek out from the start.
  ScheduleEmptyCheck();
}

LoaferSidebarPeek::~LoaferSidebarPeek() {
  Peeks().erase(browser_);
  if (page_window_) {
    page_window_->RemovePreTargetHandler(this);
    page_window_->RemoveObserver(this);
  }
}

// static
LoaferSidebarPeek* LoaferSidebarPeek::ForBrowser(
    BrowserWindowInterface* browser) {
  auto it = Peeks().find(browser);
  return it == Peeks().end() ? nullptr : it->second;
}

gfx::Rect LoaferSidebarPeek::HiddenBounds(const gfx::Rect& docked,
                                          int margin) const {
  {
    // The card's size out, for the parked page (LOAF-207): as below.
    const int g = margin > 0 ? std::min(margin, Grow()) : 0;
    card_size_ = gfx::Size(docked.width(),
                           std::max(0, docked.height() - 2 * (margin - g)));
    card_top_ = margin - g;
  }
  if (!IsPeeking()) {
    // The hot zone: the bare margin left of where the page starts, or a few
    // pixels over the page where there is none (fullscreen).
    return gfx::Rect(docked.x(), docked.y(), std::max(margin, kMinHotZone),
                     docked.height());
  }
  // A card floating beside the page, as the page floats in the window
  // (LOAF-118): the docked sidebar's size, inset by the margin at the top,
  // bottom and left, so its rounded corners show against the page. Run
  // through the margin at full height, it was a slab of the margin's own
  // colour meeting the page square. No margin (fullscreen), no inset.
  //
  // Out, it lies right on the page: same left edge, top and bottom, and the
  // same corner curve on the left -- and two shapes sharing an anti-aliased
  // curve each let part of what is beneath through it, so the page showed
  // along the card's left corners as a faint arch. So the card reaches 1px
  // past the page there, its left corners 1px rounder (sidebar.css): grown
  // by 1 with its radius grown by 1, it encloses the page's corner whole, and
  // its own soft edge falls on the margin instead. By a theme's whole line
  // round the page (LOAF-597), so the card's own lies on that, not beside it.
  const int grow = margin > 0 ? std::min(margin, Grow()) : 0;
  // The card's own width, for its native background: the sidebar page may be
  // wider, reaching over the page for a menu (LOAF-142).
  card_width_ = docked.width();
  gfx::Rect r = docked;
  r.Inset(gfx::Insets::TLBR(margin - grow, 0, margin - grow, 0));
  r.Offset(margin - grow, 0);
  // Slid in from the left. By position, not width: the sidebar page isn't
  // resized on every frame.
  // Under reduced motion it fades where it rests instead (ApplyFade).
  if (!reduced_) {
    r.Offset(-base::ClampRound((1.0 - slide_.GetCurrentValue()) * r.right()),
             0);
  }
  return r;
}

gfx::Rect LoaferSidebarPeek::ParkedBounds() const {
  if (!Parked() || card_size_.IsEmpty()) {
    return gfx::Rect();
  }
  return gfx::Rect(gfx::Point(1 - card_size_.width(), card_top_), card_size_);
}

bool LoaferSidebarPeek::IsPeeking() const {
  return shown_ || slide_.is_animating();
}

bool LoaferSidebarPeek::Hidden() const {
  return user_hidden_ || loafer::shell::InBrowserFullscreen(browser_.get());
}

namespace {
base::RepeatingCallbackList<void(BrowserWindowInterface*)>& HiddenChangedCallbacks() {
  static base::NoDestructor<
      base::RepeatingCallbackList<void(BrowserWindowInterface*)>>
      callbacks;
  return *callbacks;
}
}  // namespace

void LoaferSidebarPeek::SetUserHidden(bool hidden) {
  if (hidden == user_hidden_) {
    return;
  }
  user_hidden_ = hidden;
  // The next window's start; never a private window's (LOAF-378).
  if (Profile* profile = browser_->GetProfile();
      profile && !profile->IsOffTheRecord()) {
    loafer::shell::SetSidebarHidden(hidden);
  }
  // This window slides its sidebar away or back; no other moves.
  if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_)) {
    view->LoaferSidebarHiddenChanged();
  }
  HiddenChangedCallbacks().Notify(browser_.get());
}

// static
void LoaferSidebarPeek::Toggle(BrowserWindowInterface* browser) {
  if (LoaferSidebarPeek* peek = ForBrowser(browser)) {
    peek->SetUserHidden(!peek->UserHidden());
  } else {
    loafer::shell::ToggleSidebar();
  }
}

// static
base::CallbackListSubscription LoaferSidebarPeek::AddHiddenChangedCallback(
    base::RepeatingCallback<void(BrowserWindowInterface*)> callback) {
  return HiddenChangedCallbacks().Add(std::move(callback));
}

void LoaferSidebarPeek::Sync() {
  if (Hidden() != last_hidden_) {
    SidebarHiddenChanged();
  }
}

void LoaferSidebarPeek::ObserveWidget() {
  if (!widget_observation_.IsObserving() && region_->GetWidget()) {
    widget_observation_.Observe(region_->GetWidget());
  }
  // From the start, not only once the hot zone is entered: a quick move
  // may skip it altogether (LOAF-404).
  WatchWindowLeave();
}

void LoaferSidebarPeek::OnMouseEntered() {
  ObserveWidget();
  // A synthesized move after the pointer left the window (LOAF-422).
  if (pointer_outside_) {
    return;
  }
  region_hovered_ = true;
  NoteEntered();
  hide_timer_.Stop();
  if (shown_ || show_timer_.IsRunning()) {
    return;
  }
  // In a window at once (LOAF-404): a quick move left, with the window on
  // the right of the screen, crosses the hot zone without resting in it.
  if (!loafer::shell::InBrowserFullscreen(browser_.get())) {
    Show(false);
    return;
  }
  show_timer_.Start(FROM_HERE, kFullscreenShowDelay,
                    base::BindOnce(&LoaferSidebarPeek::Show,
                                   base::Unretained(this), false));
}

void LoaferSidebarPeek::OnMouseExited() {
  NoteLeft();
  region_hovered_ = false;
  if (!Hovered()) {
    // A pass along the edge: never shown.
    show_timer_.Stop();
    ScheduleHide();
  }
}

void LoaferSidebarPeek::SetPageState(bool pointer_inside, bool hold) {
  // The page heard a synthesized move too, after the pointer had gone.
  page_hovered_ = pointer_inside && !pointer_outside_;
  page_hold_ = hold;
  if (Hovered()) {
    hide_timer_.Stop();
  } else {
    ScheduleHide();
  }
}

void LoaferSidebarPeek::SidebarHiddenChanged() {
  show_timer_.Stop();
  hide_timer_.Stop();
  shown_ = false;
  region_hovered_ = page_hovered_ = page_hold_ = false;
  empty_hold_ = false;
  slide_.Reset(0.0);
  last_hidden_ = Hidden();
  Notify(false);
  // Docked, the sidebar page shows; hidden, it waits for a peek, parked and
  // still drawn (LOAF-207).
  if (last_hidden_) {
    HandFocusToPage();
  }
  card_hovered_ = false;
  edge_hold_ = false;
  edge_hold_timer_.Stop();
  sidebar_->SetVisible(true);
  UpdateParked();
  UpdateClip();
  UpdateKeeper();
  // Hidden in an empty window, or F11 entered there: out again at once. Not
  // from here: this runs in the region's layout.
  ScheduleEmptyCheck();
}

void LoaferSidebarPeek::SetPeekCallback(
    base::RepeatingCallback<void(bool, bool, bool, int)> callback) {
  on_peek_ = std::move(callback);
  // A page connecting mid-peek is told at once: Notify() only speaks on a
  // change, and a new window held out from the start -- a private window
  // opened with the sidebar hidden -- peeked before its page was there. Its
  // card was never painted, the page's grey behind it (LOAF-172).
  if (on_peek_ && (notified_ || notified_parked_)) {
    on_peek_.Run(notified_, notified_flush_, notified_parked_, notified_top_);
  }
}

void LoaferSidebarPeek::PeekOut() {
  if (Hidden()) {
    Show();
  }
}

void LoaferSidebarPeek::Show(bool at_once) {
  if (shown_) {
    return;
  }
  show_timer_.Stop();
  shown_ = true;
  sidebar_->SetVisible(true);
  UpdateParked();
  Notify(true);
  // Out: the rows themselves show what opened behind (LOAF-376).
  HideBehindMark(true);
  SetSlideLength();
  if (at_once) {
    slide_.Reset(1.0);
  } else {
    slide_.Show();
  }
  if (reduced_) {
    // Where it rests from the first frame, faded to where the fade is.
    ApplyFade(static_cast<float>(slide_.GetCurrentValue()));
  }
  Relayout();
  UpdateClip();
  UpdateKeeper();
}

void LoaferSidebarPeek::ScheduleHide() {
  if (!shown_) {
    return;
  }
  hide_timer_.Start(FROM_HERE, kHideGrace,
                    base::BindOnce(&LoaferSidebarPeek::MaybeHide,
                                   base::Unretained(this)));
}

void LoaferSidebarPeek::MaybeHide() {
  if (Hovered()) {
    return;
  }
  if (empty_hold_) {
    // Held until a tab shows; CheckEmpty() lets go.
    return;
  }
  if (page_hold_ || BrowserHolds()) {
    // Held: look again once the grace has passed once more. A hold the page
    // lets go of calls in itself (SetPageState); a bubble closing doesn't.
    ScheduleHide();
    return;
  }
  Hide();
}

void LoaferSidebarPeek::Hide() {
  if (!shown_) {
    return;
  }
  shown_ = false;
  edge_hold_ = false;
  edge_hold_timer_.Stop();
  SetSlideLength();
  slide_.Hide();
  Relayout();
  UpdateKeeper();
}

bool LoaferSidebarPeek::WindowEmpty() const {
  const TabStripModel* model = browser_->GetTabStripModel();
  if (!model) {
    return false;
  }
  // An empty strip isn't: a window opening to restore a session has none
  // yet, and would flash the peek out. Mid-close (LOAF-57), the moment
  // before the placeholder arrives, the hold lets go only into the grace,
  // and the placeholder takes it again before that runs out.
  if (!loafer::shell::IsPlaceholderTab(model->GetActiveWebContents())) {
    return false;
  }
  // Nor one showing a borrowed tab's picture over its empty window (LOAF-391):
  // a page to look at, peeked over as one is. Held out, the peek sat over --
  // under, before -- the picture's left side for as long as it showed.
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  return !spaces || !spaces->ShowsPicture(browser_->GetSessionID().id());
}

// static
void LoaferSidebarPeek::NotePictureChanged(BrowserWindowInterface* browser) {
  if (LoaferSidebarPeek* peek = ForBrowser(browser)) {
    peek->ScheduleEmptyCheck();
  }
}

void LoaferSidebarPeek::ScheduleEmptyCheck() {
  if (empty_check_pending_) {
    return;
  }
  empty_check_pending_ = true;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferSidebarPeek::CheckEmpty,
                                weak_factory_.GetWeakPtr(), /*opening=*/false));
}

void LoaferSidebarPeek::CheckEmpty(bool opening) {
  empty_check_pending_ = false;
  const bool hold = Hidden() && WindowEmpty();
  if (hold == empty_hold_) {
    return;
  }
  empty_hold_ = hold;
  if (hold) {
    // Nothing triggered it by accident: no show delay. A window not on
    // screen yet (launch) shows it already out rather than sliding in.
    views::Widget* widget = region_->GetWidget();
    Show(/*at_once=*/opening || !widget || !widget->IsVisible());
  } else {
    // A tab shows: from here a normal peek, away after the grace unless the
    // pointer is on it.
    ScheduleHide();
  }
}

void LoaferSidebarPeek::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (selection.active_tab_changed()) {
    ScheduleEmptyCheck();
  }
}

void LoaferSidebarPeek::OnTabChangedAt(tabs::TabInterface* tab,
                                       TabChangeType change_type) {
  const TabStripModel* model = browser_->GetTabStripModel();
  if (model && tab && tab->GetContents() == model->GetActiveWebContents()) {
    ScheduleEmptyCheck();
  }
}

bool LoaferSidebarPeek::BrowserHolds() const {
  views::Widget* widget = region_->GetWidget();
  if (!widget) {
    return false;
  }
  views::Widget::Widgets owned =
      views::Widget::GetAllOwnedWidgets(widget->GetNativeView());
  for (views::Widget* w : owned) {
    // Only what takes input is something opened from the sidebar: a menu,
    // the site-controls panel, the command bar, a popup. A window made to
    // take none is a notice -- the status bubble with the address of the
    // link under the pointer, held the peek out for as long as the pointer
    // rested on a link (LOAF-298); a tooltip; F11's "press Esc to exit full
    // screen" (LOAF-98), known before by its view alone.
    aura::Window* native = w->GetNativeWindow();
    if (!native ||
        native->event_targeting_policy() == aura::EventTargetingPolicy::kNone) {
      continue;
    }
    // The status bubble by its name too: from 157 it's a desktop widget,
    // whose "no input" is its platform window's, so its aura window says it
    // takes input -- and it held the peek out after the pointer left a row
    // for the page, the address of the row's page still showing (LOAF-432).
    if (w->GetName() == "StatusBubble") {
      continue;
    }
    // Nor F11's own notices: the exit button that drops in from the
    // screen's top, and "Press Esc to exit full screen". The browser's, not
    // opened from the sidebar, and on 157 each held the peek out there for as
    // long as it showed (LOAF-432).
    if (views::View* contents = w->GetContentsView();
        contents &&
        (std::string_view(contents->GetClassName()) == "FullscreenControlView" ||
         std::string_view(contents->GetClassName()) == "SubtleNotificationView")) {
      continue;
    }
    if (w->IsVisible() && !w->IsClosed()) {
      return true;
    }
  }
  return false;
}

void LoaferSidebarPeek::Relayout() {
  if (views::View* parent = region_->parent()) {
    parent->InvalidateLayout();
  }
}

void LoaferSidebarPeek::Notify(bool peeking) {
  const bool flush = loafer::shell::InBrowserFullscreen(browser_.get());
  const bool parked = !peeking && Parked();
  const int top = CardTop();
  if (peeking == notified_ && flush == notified_flush_ &&
      parked == notified_parked_ && top == notified_top_) {
    return;
  }
  notified_ = peeking;
  notified_flush_ = flush;
  notified_parked_ = parked;
  notified_top_ = top;
  sidebar_->SchedulePaint();  // its native card (LOAF-172)
  if (on_peek_) {
    on_peek_.Run(peeking, flush, parked, top);
  }
}

void LoaferSidebarPeek::AnimationProgressed(const gfx::Animation* animation) {
  if (reduced_) {
    ApplyFade(static_cast<float>(slide_.GetCurrentValue()));
  }
  Relayout();
}

void LoaferSidebarPeek::NoteTabOpenedBehind() {
  ui::Layer* layer = region_->layer();
  if (!Hidden() || IsPeeking() || !layer) {
    return;  // the sidebar shows the row itself
  }
  if (!behind_mark_) {
    behind_mark_ = ui::Layer::Create(ui::LAYER_SOLID_COLOR);
    behind_mark_->SetName("LoaferBehindMark");
    behind_mark_->SetOpacity(0.0f);
  }
  if (behind_mark_->parent() != layer) {
    layer->Add(behind_mark_.get());
  }
  layer->StackAtTop(behind_mark_.get());
  // The sidebar's pill shade for the space: white, strong on a light space
  // and faint on a dark one, as accentVars makes --pill.
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser_->GetProfile());
  const bool dark_text =
      spaces && spaces->WindowDarkText(browser_->GetSessionID().id());
  SkColor mark = SkColorSetA(SK_ColorWHITE, dark_text ? 184 : 41);
  if (const loafer::ThemeLook* look =
          spaces ? spaces->WindowThemeLook(browser_->GetSessionID().id())
                 : nullptr) {
    // A theme's chosen row (LOAF-589), in what marks it there.
    const loafer::ThemeLook now = loafer::LookOn(
        *look, spaces->WindowColor(browser_->GetSessionID().id()).value_or(mark),
        std::nullopt, dark_text);
    const loafer::Theme* theme = loafer::ThemeOfLook(look);
    const std::string_view chosen = theme ? theme->Part("chosen") : "";
    mark = chosen == "accent" || chosen == "bar" ? now.accent : now.on;
  }
  behind_mark_->AsSolidColor()->SetColor(SkColor4f::FromColor(mark));
  // In the middle of the hot zone: the margin, or the 3 px edge in F11.
  const gfx::Rect zone = region_->GetLocalBounds();
  const int width = std::min(4, zone.width());
  const int height = std::min(64, zone.height() / 3);
  behind_mark_->SetBounds(gfx::Rect((zone.width() - width) / 2,
                                    (zone.height() - height) / 2, width, height));
  behind_mark_->SetRoundedCornerRadius(gfx::RoundedCornersF(width / 2.0f));
  {
    ui::ScopedLayerAnimationSettings settings(behind_mark_->GetAnimator());
    settings.SetTransitionDuration(loafer::motion::Duration(loafer::motion::kFast));
    settings.SetPreemptionStrategy(
        ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET);
    behind_mark_->SetOpacity(1.0f);
  }
  // There a moment, then gone; another tab behind starts it again.
  behind_timer_.Start(FROM_HERE, base::Milliseconds(1200),
                      base::BindOnce(&LoaferSidebarPeek::HideBehindMark,
                                     base::Unretained(this), false));
}

void LoaferSidebarPeek::HideBehindMark(bool at_once) {
  behind_timer_.Stop();
  if (!behind_mark_) {
    return;
  }
  ui::ScopedLayerAnimationSettings settings(behind_mark_->GetAnimator());
  settings.SetTransitionDuration(
      at_once ? base::TimeDelta()
              : loafer::motion::Duration(loafer::motion::kStandard));
  settings.SetPreemptionStrategy(
      ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET);
  behind_mark_->SetOpacity(0.0f);
}

void LoaferSidebarPeek::SetSlideLength() {
  if (slide_.is_animating()) {
    return;  // turned round mid-way: as it was going
  }
  // Loafer's timing (LOAF-328): scaled by --loafer-motion-scale, none under
  // --loafer-no-animations, and under reduced motion the reduced fade's
  // length. It was the desktop's "animations" switch alone, unscaled.
  reduced_ = !slide_override_ && loafer::motion::Reduced();
  slide_.SetSlideDuration(slide_override_.value_or(
      loafer::motion::Duration(kSlide)));
}

void LoaferSidebarPeek::ApplyFade(float opacity) {
  // Never quite 0, as the sidebar slide keeps it: a window shown at 0
  // opacity is a DCHECK in aura.
  opacity = std::max(opacity, 0.01f);
  if (ui::Layer* layer = region_->layer()) {
    layer->SetOpacity(opacity);
  }
  LoaferSidebarWebView* web_view = LoaferSidebarWebView::FindIn(region_);
  aura::Window* window = web_view && web_view->holder()
                             ? web_view->holder()->native_view()
                             : nullptr;
  if (window && window->layer()) {
    window->layer()->SetOpacity(opacity);
  }
  if (hard_shadow_) {
    hard_shadow_->SetOpacity(opacity);
  }
}

void LoaferSidebarPeek::OnViewLayerBoundsSet(views::View* observed_view) {
  UpdateHardShadow();
}

void LoaferSidebarPeek::OnViewBoundsChanged(views::View* observed_view) {
  UpdateClip();
  UpdateKeeper();
  // The margin changed in Settings while the card is out (LOAF-594).
  if (notified_ && CardTop() != notified_top_) {
    Notify(true);
  }
}

void LoaferSidebarPeek::OnViewAddedToWidget(views::View* observed_view) {
  ObserveWidget();
}

void LoaferSidebarPeek::OnWidgetVisibilityChanged(views::Widget* widget,
                                                  bool visible) {
  // The check is posted so a tab strip mid-change settles first (LOAF-57),
  // but a window opening empty is settled by the time it shows. Left to the
  // task, a Release build drew the new window's first frame without its
  // card: a flash of the page's shade (LOAF-211).
  if (visible && empty_check_pending_) {
    CheckEmpty(/*opening=*/true);
  }
}

void LoaferSidebarPeek::UpdateKeeper() {
  // Not from here: this is called in the middle of the browser view's layout
  // (the region's bounds changing), and adding or moving one of its
  // children then leaves that layout unfinished -- a NOTREACHED. Once the
  // layout is done, as the empty-window check waits (ScheduleEmptyCheck).
  if (keeper_update_pending_) {
    return;
  }
  keeper_update_pending_ = true;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferSidebarPeek::ApplyKeeper,
                                weak_factory_.GetWeakPtr()));
}

void LoaferSidebarPeek::ApplyKeeper() {
  keeper_update_pending_ = false;
  views::View* parent = region_->parent();
  if (!parent) {
    return;
  }
  if (!keeper_.view()) {
    // Just behind the region: over the card, the card (and the sidebar page
    // in it) takes the pointer; beside it, this does.
    const std::optional<size_t> at = parent->GetIndexOf(region_);
    keeper_.SetView(parent->AddChildViewAt(
        std::make_unique<PeekKeeper>(base::BindRepeating(
            &LoaferSidebarPeek::OnKeeperHover, weak_factory_.GetWeakPtr())),
        at.value_or(0)));
  }
  views::View* keeper = keeper_.view();
  // Out, and not sliding away: the column from the window's left edge to the
  // card's right edge, at the window's full height.
  const bool out = Hidden() && shown_;
  keeper->SetVisible(out);
  if (out) {
    keeper->SetBoundsRect(
        gfx::Rect(0, 0, region_->bounds().right(), parent->height()));
  } else {
    keeper_hovered_ = false;
  }

  // The resize handle, over the docked sidebar's end by the page: laid out, and
  // shown or not, by the browser view's layout (the tabbed layout's "peek
  // bounds"), with the region.
  auto* region = views::AsViewClass<VerticalTabStripRegionView>(region_);
  auto* browser_view = views::AsViewClass<BrowserView>(parent);
  if (region && browser_view && !handle_.view()) {
    const std::optional<size_t> at = parent->GetIndexOf(region_);
    handle_.SetView(parent->AddChildViewAt(
        std::make_unique<LoaferResizeHandle>(browser_view, region),
        at ? *at + 1 : 0));
  }
}

void LoaferSidebarPeek::OnKeeperHover(bool hovered) {
  if (hovered && pointer_outside_) {
    return;
  }
  if (hovered) {
    NoteEntered();
  } else {
    NoteLeft();
  }
  keeper_hovered_ = hovered;
  if (Hovered()) {
    hide_timer_.Stop();
  } else {
    // Onto the page, or out of the window: away after the grace, as from
    // the card.
    ScheduleHide();
  }
}

void LoaferSidebarPeek::UpdateClip() {
  ui::Layer* layer = region_->layer();
  if (!layer) {
    return;
  }
  if (!Hidden() || !IsPeeking()) {
    layer->SetClipRect(gfx::Rect());  // empty: no clip
    UpdateHardShadow();
    return;
  }
  // In the region's own coordinates. Room around the rest for its shadow:
  // elevation 16, whose blur reaches 32 beside the card (LOAF-205).
  constexpr int kShadowRoom = 40;
  const gfx::Rect bounds = region_->bounds();
  // Clipped at the window's edge -- the browser view's, where the window's
  // own corners and shadow room begin -- never past it, where the card's
  // corners showed outside the window's (LOAF-118). Sliding, the card comes
  // in from that edge across the margin, its shadow with it (LOAF-214): it
  // used to come out of the margin line, its shadow cut there in a hard
  // line. Out, the shadow has the margin to fade in (LOAF-205), up to
  // kShadowRoom.
  int left = std::max(-kShadowRoom, -bounds.x());
  // A restored window's corners are rounded (the page's radius plus the
  // margin, 23) and the card starts 12 below its top: cut straight at the
  // edge, its corners poked past the window's curve while it slid, and its
  // shadow past the window's bottom (Alec's screenshot). So the clip's left
  // edge stays where the curve is at the card's top and bottom -- about 3px
  // in -- and its top and bottom at the window's. Square when maximized or
  // fullscreen.
  views::View* parent = region_->parent();
  const int top = parent ? std::max(-kShadowRoom, -bounds.y()) : -kShadowRoom;
  const int bottom = parent ? std::min(bounds.height() + kShadowRoom,
                                       parent->height() - bounds.y())
                            : bounds.height() + kShadowRoom;
  views::Widget* widget = region_->GetWidget();
  const int radius = loafer::shell::WindowCornerRadius();
  const int inset = bounds.y();  // the card's top below the window's
  if (widget && !widget->IsMaximized() && !widget->IsFullscreen() &&
      inset >= 0 && inset < radius) {
    const double dy = radius - inset;
    const int curve = base::ClampCeil(
        radius - std::sqrt(static_cast<double>(radius) * radius - dy * dy));
    left = std::max(left, curve - bounds.x());
  }
  // From a clip at or right of the card's edge to one left of it, the
  // compositor's quick update of the clip left the shadow cut as before
  // (seen in the dump, LOAF-205); cleared first, the clip is rebuilt and
  // takes. Once, as the card's edge passes the window's.
  if (left < 0 && layer->clip_rect().x() >= 0) {
    layer->SetClipRect(gfx::Rect());
  }
  layer->SetClipRect(gfx::Rect(left, top,
                               bounds.width() + kShadowRoom - left,
                               bottom - top));
  UpdateHardShadow();
}

void LoaferSidebarPeek::HandFocusToPage() {
  views::FocusManager* focus = sidebar_->GetFocusManager();
  views::View* focused = focus ? focus->GetFocusedView() : nullptr;
  if (!focused || !sidebar_->Contains(focused)) {
    return;
  }
  BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);
  // A plain focus request, not traversal: the page gets the focus itself,
  // nothing in it. The active half in a split.
  ContentsContainerView* container =
      view ? view->GetActiveContentsContainerView() : nullptr;
  if (views::View* page = container ? container->contents_view() : nullptr;
      page && page->IsFocusable()) {
    page->RequestFocus();
  }
}

void LoaferSidebarPeek::AnimationEnded(const gfx::Animation* animation) {
  if (reduced_) {
    ApplyFade(1.0f);
  }
  if (!shown_) {
    // Slid away: back to the hot zone, the sidebar page parked out of sight,
    // still drawn (LOAF-207).
    HandFocusToPage();
    card_hovered_ = false;
    page_hovered_ = false;
    UpdateParked();
    Notify(false);
  }
  Relayout();
  UpdateClip();
}

void LoaferSidebarPeek::WatchPagePointer() {
  if (page_window_) {
    return;
  }
  auto* web_view = views::AsViewClass<views::WebView>(sidebar_);
  aura::Window* window =
      web_view && web_view->holder() ? web_view->holder()->native_view()
                                     : nullptr;
  if (!window) {
    return;
  }
  page_window_ = window;
  page_window_->AddPreTargetHandler(this);
  page_window_->AddObserver(this);
}

void LoaferSidebarPeek::OnWindowDestroying(aura::Window* window) {
  if (window == page_window_) {
    page_window_->RemovePreTargetHandler(this);
    page_window_->RemoveObserver(this);
    page_window_ = nullptr;
    card_hovered_ = false;
  }
}

void LoaferSidebarPeek::OnMouseEvent(ui::MouseEvent* event) {
  if (!shown_) {
    return;
  }
  switch (event->type()) {
    case ui::EventType::kMouseEntered:
    case ui::EventType::kMouseMoved:
    case ui::EventType::kMouseDragged:
    case ui::EventType::kMousePressed:
      if (!card_hovered_ && !pointer_outside_) {
        card_hovered_ = true;
        NoteEntered();
        hide_timer_.Stop();
      }
      break;
    case ui::EventType::kMouseExited:
      NoteLeft();
      card_hovered_ = false;
      RecheckRegionHover();
      if (!Hovered()) {
        ScheduleHide();
      }
      break;
    default:
      break;
  }
}

void LoaferSidebarPeek::NoteLeft() {
  // In F11 the card is flush with the screen's edge, and maximized or tiled
  // the window's: past it is another screen or app (LOAF-346).
  if (!shown_ || !Hidden() || !WindowHasShadowRoom()) {
    return;
  }
  // Where the pointer was last seen in the window: within the card's left
  // edge, or the strip left of it, it went out through the window's edge.
  // (Wayland's leave carries no position: the last move is what there is;
  // Windows' carries the outside one, set aside, LOAF-477.)
  // Only a position seen inside the window counts: one from before, or
  // none at all (synthetic events), says nothing about where it went.
  const gfx::Point at = PointerLastSeen();
  const gfx::Rect card = region_->GetBoundsInScreen();
  constexpr int kEdgeBand = 24;
  views::Widget* widget = region_->GetWidget();
  if (widget && widget->GetWindowBoundsInScreen().Contains(at) &&
      at.x() < card.x() + kEdgeBand && at.y() >= card.y() - kEdgeBand &&
      at.y() < card.bottom() + kEdgeBand) {
    edge_hold_ = true;
    hide_timer_.Stop();
    edge_hold_timer_.Start(FROM_HERE, kEdgeHold,
                           base::BindOnce(&LoaferSidebarPeek::EdgeHoldEnded,
                                          base::Unretained(this)));
  }
}

gfx::Point LoaferSidebarPeek::PointerLastSeen() const {
  return left_at_.value_or(aura::Env::GetInstance()->last_mouse_location());
}

void LoaferSidebarPeek::WatchWindowLeave() {
  views::Widget* widget = region_->GetWidget();
  aura::Window* root =
      widget && widget->GetNativeWindow()
          ? widget->GetNativeWindow()->GetRootWindow()
          : nullptr;
  if (!root || (leave_watcher_ && leave_watcher_->root() == root)) {
    return;
  }
  leave_watcher_ = std::make_unique<WindowLeaveWatcher>(this, root);
}

void LoaferSidebarPeek::OnWindowLeft(const gfx::Vector2d& step) {
  // Out through the window's left edge with the sidebar hidden: the peek
  // comes out, as Zen's does (LOAF-404). With the window on the right of
  // the screen a quick move left crosses the hot zone -- or skips it,
  // between two pointer events -- and carries on into the app beside it.
  // The edge hold keeps it out a moment for the pointer to come back onto;
  // nothing follows the pointer outside the window on Wayland, as Zen's 1 s
  // on Linux. Not in F11, where the screen's edge is the hot zone's own.
  if (!Hidden() || loafer::shell::InBrowserFullscreen(browser_.get())) {
    return;
  }
  views::Widget* widget = region_->GetWidget();
  if (!widget) {
    return;
  }
  // Where the pointer was last seen in the window, as NoteLeft reads it:
  // Wayland's leave carries no position, and Windows' the outside one
  // (LOAF-477). Going left, mostly, and close
  // enough to the edge that its next step took it out -- a quick move
  // reports one every few to 24 px -- between the card's top and bottom:
  // not out through the top or bottom near the corner.
  const gfx::Point at = PointerLastSeen();
  const gfx::Rect card = region_->GetBoundsInScreen();
  constexpr int kEdgeBand = 24;
  // A flick off to the next screen from the page's middle isn't for the
  // sidebar.
  constexpr int kFarBand = 160;
  const bool leftward = step.x() < 0 && -step.x() >= std::abs(step.y());
  // A last position in the frame's resize border, just outside, counts.
  gfx::Rect window = widget->GetWindowBoundsInScreen();
  window.Inset(gfx::Insets::TLBR(0, -kEdgeBand, 0, 0));
  if (!leftward || !window.Contains(at) ||
      at.x() >= card.x() + std::clamp(-2 * step.x(), kEdgeBand, kFarBand) ||
      at.y() < card.y() || at.y() >= card.bottom()) {
    return;
  }
  if (!shown_) {
    Show(false);
  }
  edge_hold_ = true;
  hide_timer_.Stop();
  edge_hold_timer_.Start(FROM_HERE, kEdgeHold,
                         base::BindOnce(&LoaferSidebarPeek::EdgeHoldEnded,
                                        base::Unretained(this)));
}

void LoaferSidebarPeek::PointerLeftWindow() {
  // After OnWindowLeft(), which may have set the edge hold: that, and the
  // holds that aren't the pointer's, are all that keep it out now.
  region_hovered_ = keeper_hovered_ = card_hovered_ = page_hovered_ = false;
  if (!Hovered()) {
    ScheduleHide();
  }
}

void LoaferSidebarPeek::NoteRealMove(aura::Window* target) {
  if (!shown_ || !target) {
    return;
  }
  bool let_go = false;
  // Not over the card's own window: not over the card.
  if (card_hovered_ && (!page_window_ || !page_window_->Contains(target))) {
    card_hovered_ = false;
    let_go = true;
  }
  // The hot zone and the strip beside the card are views, in the widget's
  // own window: over another one, the pointer is on neither.
  views::Widget* widget = region_->GetWidget();
  aura::Window* own = widget ? widget->GetNativeWindow() : nullptr;
  if ((region_hovered_ || keeper_hovered_) && own && target != own) {
    region_hovered_ = keeper_hovered_ = false;
    let_go = true;
  }
  if (let_go && !Hovered()) {
    ScheduleHide();
  }
}

void LoaferSidebarPeek::NoteEntered() {
  edge_hold_ = false;
  edge_hold_timer_.Stop();
}

void LoaferSidebarPeek::EdgeHoldEnded() {
  edge_hold_ = false;
  if (!Hovered()) {
    ScheduleHide();
  }
}

bool LoaferSidebarPeek::WindowHasShadowRoom() const {
  if (loafer::shell::InBrowserFullscreen(browser_.get())) {
    return false;
  }
  views::Widget* widget = region_->GetWidget();
  if (!widget || widget->IsMaximized() || widget->IsFullscreen()) {
    return false;
  }
#if BUILDFLAG(IS_LINUX)
  // Tiled, the frame draws no shadow and keeps no room for one
  // (BrowserFrameViewLinux).
  BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);
  if (view && view->browser_widget() && view->browser_widget()->tiled()) {
    return false;
  }
#endif
  return true;
}

void LoaferSidebarPeek::RecheckRegionHover() {
  if (region_hovered_ && !region_->GetBoundsInScreen().Contains(
                             aura::Env::GetInstance()->last_mouse_location())) {
    region_hovered_ = false;
  }
}

void LoaferSidebarPeek::UpdateParked() {
  const bool parked = Parked();
  WatchPagePointer();
  // Parked, its one column in the window takes no pointer -- that column is
  // the hot zone -- and the page no focus: Tab doesn't wander into it.
  if (page_window_) {
    const auto policy = parked ? aura::EventTargetingPolicy::kNone
                               : aura::EventTargetingPolicy::kTargetAndDescendants;
    page_window_->SetEventTargetingPolicy(policy);
    // The clipping window NativeViewHost puts around it, too.
    if (aura::Window* clip = page_window_->parent();
        clip && clip != sidebar_->GetWidget()->GetNativeView()) {
      clip->SetEventTargetingPolicy(policy);
    }
  }
  auto* web_view = views::AsViewClass<views::WebView>(sidebar_);
  sidebar_->SetFocusBehavior(
      parked || !web_view || !web_view->web_contents()
          ? views::View::FocusBehavior::NEVER
          : views::View::FocusBehavior::ALWAYS);
  if (parked != parked_applied_) {
    parked_applied_ = parked;
    // The region lays the page out where it now goes.
    sidebar_->InvalidateLayout();
    if (views::View* parent = region_->parent()) {
      parent->InvalidateLayout();
    }
    region_->InvalidateLayout();
  }
}

void LoaferSidebarPeek::OnWidgetActivationChanged(views::Widget* widget,
                                                  bool active) {
  // Another app: the edge hold lets go -- the pointer went there.
  if (!active) {
    edge_hold_ = false;
    edge_hold_timer_.Stop();
  }
  // Another window or app: away, unless something holds it -- a bubble of
  // this window takes the activation too, so this looks after the grace.
  if (!active && !Hovered()) {
    ScheduleHide();
  }
}
