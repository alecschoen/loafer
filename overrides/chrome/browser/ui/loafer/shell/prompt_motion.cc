#include "chrome/browser/ui/loafer/shell/prompt_motion.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/callback_helpers.h"
#include "base/location.h"
#include "base/scoped_observation.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "ui/aura/client/aura_constants.h"
#include "ui/aura/window.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_animator.h"
#include "ui/compositor/layer_tree_owner.h"
#include "ui/gfx/animation/tween.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/transform.h"
#include "ui/views/animation/animation_builder.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_delegate.h"
#include "ui/views/widget/widget_observer.h"
#include "ui/wm/core/coordinate_conversion.h"
#include "ui/wm/core/window_util.h"

namespace loafer::motion {

namespace {

// The mockup's (LOAF-176, #prompt): from 0.92, 6 px short of its place.
constexpr float kFromScale = 0.92f;
constexpr int kDrop = 6;
// Where it grows from: this far into its anchor from the anchor's left, on
// the anchor's edge -- the corner of the prompt that meets the search bar.
constexpr int kPivotInset = 16;
// The fade out, at every motion setting but off.
constexpr base::TimeDelta kOut = base::Milliseconds(120);
// The picture is dropped this long after its fade's end, in a task of its
// own: never from inside its own animation's callbacks, and on time even if
// its window stopped drawing.
constexpr base::TimeDelta kOutSlack = base::Milliseconds(50);

// Watches one prompt's widget until it's gone; owns itself.
class PromptMotion : public views::WidgetObserver {
 public:
  explicit PromptMotion(views::Widget* widget) {
    observation_.Observe(widget);
  }
  PromptMotion(const PromptMotion&) = delete;
  PromptMotion& operator=(const PromptMotion&) = delete;
  ~PromptMotion() override = default;

  // views::WidgetObserver:
  void OnWidgetVisibilityChanged(views::Widget* widget, bool visible) override {
    // Once, as it first shows: not again when its window is restored.
    if (visible && !shown_) {
      shown_ = true;
      Grow(widget);
    }
  }
  void OnWidgetClosing(views::Widget* widget) override { FadeOut(widget); }
  void OnWidgetDestroying(views::Widget* widget) override {
    observation_.Reset();
    delete this;
  }

 private:
  static void Grow(views::Widget* widget);
  static void FadeOut(views::Widget* widget);

  bool shown_ = false;
  base::ScopedObservation<views::Widget, views::WidgetObserver> observation_{
      this};
};

void PromptMotion::Grow(views::Widget* widget) {
  aura::Window* window = widget->GetNativeView();
  if (!window || !window->layer()) {
    return;
  }
  ui::Layer* layer = window->layer();
  gfx::Transform from;
  if (!Reduced()) {
    // The point it grows from, in its own window: on the anchor's edge
    // nearest the prompt -- its bottom, or its top for a prompt that opened
    // above it -- kept inside the prompt's window.
    const gfx::Rect bounds = widget->GetWindowBoundsInScreen();
    views::WidgetDelegate* delegate = widget->widget_delegate();
    views::BubbleDialogDelegate* bubble =
        delegate ? delegate->AsBubbleDialogDelegate() : nullptr;
    const gfx::Rect anchor = bubble ? bubble->GetAnchorRect() : bounds;
    const bool above = anchor.CenterPoint().y() > bounds.CenterPoint().y();
    const float x =
        std::clamp(anchor.x() + kPivotInset, bounds.x(), bounds.right()) -
        bounds.x();
    const float y = std::clamp(above ? anchor.y() : anchor.bottom(),
                               bounds.y(), bounds.bottom()) -
                    bounds.y();
    from.Translate(x, y + (above ? kDrop : -kDrop));
    from.Scale(kFromScale, kFromScale);
    from.Translate(-x, -y);
  }
  layer->SetOpacity(0.f);
  layer->SetTransform(from);
  views::AnimationBuilder()
      .SetPreemptionStrategy(ui::LayerAnimator::IMMEDIATELY_SET_NEW_TARGET)
      .Once()
      .SetDuration(Duration(kStandard))
      .SetOpacity(layer, 1.f, gfx::Tween::EASE_OUT)
      .SetTransform(layer, gfx::Transform(), gfx::Tween::EASE_OUT);
}

void PromptMotion::FadeOut(views::Widget* widget) {
  aura::Window* window = widget->GetNativeView();
  if (!window || !window->layer() || !window->IsVisible()) {
    return;
  }
  // A child window of the browser's (X11, headless) leaves its picture where
  // it is, in the browser window's layers. A window of its own (Wayland) is
  // about to go, its layers with it: the picture moves to the browser window,
  // at the same place on screen.
  views::Widget* owner = widget->parent();
  aura::Window* owner_window = owner ? owner->GetNativeView() : nullptr;
  const bool own_window =
      !owner_window || window->GetRootWindow() != owner_window->GetRootWindow();
  if (own_window && (!owner_window || !owner_window->layer() ||
                     !owner_window->IsVisible())) {
    return;
  }
  gfx::Rect bounds = window->GetBoundsInScreen();
  std::unique_ptr<ui::LayerTreeOwner> picture = wm::RecreateLayers(window);
  if (!picture || !picture->root()) {
    return;
  }
  ui::Layer* root = picture->root();
  if (own_window) {
    wm::ConvertRectFromScreen(owner_window, &bounds);
    owner_window->layer()->Add(root);
    root->SetBounds(bounds);
  }
  // From wherever its grow had got to.
  const base::TimeDelta length = Duration(kOut);
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET)
      .Once()
      .SetDuration(length)
      .SetOpacity(root, 0.f, gfx::Tween::EASE_OUT);
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::DoNothingWithBoundArgs(std::move(picture)),
      length + kOutSlack);
}

}  // namespace

void AnimatePrompt(views::Widget* bubble) {
  aura::Window* window = bubble ? bubble->GetNativeView() : nullptr;
  if (!window) {
    return;
  }
  // Chromium's drop: replaced by this, or, with animations off, by nothing.
  window->SetProperty(aura::client::kAnimationsDisabledKey, true);
  if (On()) {
    new PromptMotion(bubble);
  }
}

}  // namespace loafer::motion
