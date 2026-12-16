#include "chrome/browser/ui/views/frame/loafer_tab_fade.h"

#include <optional>
#include <utility>

#include "base/functional/bind.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "content/public/browser/web_contents.h"
#include "ui/aura/window.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_animator.h"
#include "ui/compositor/layer_solid_color.h"
#include "ui/compositor/layer_tree_owner.h"
#include "ui/gfx/animation/tween.h"
#include "ui/gfx/geometry/point_conversions.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/views/animation/animation_builder.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/widget/widget.h"
#include "ui/wm/core/window_util.h"

namespace {

// The pages on the card, as drawn now: the page, a split's two halves, and
// DevTools docked beside one -- each a web view showing its page's native
// window in this window.
void CollectPages(views::View* view,
                  views::Widget* widget,
                  std::vector<views::WebView*>& pages) {
  if (!view->GetVisible()) {
    return;
  }
  if (auto* web_view = views::AsViewClass<views::WebView>(view)) {
    aura::Window* window = web_view->holder()->native_view();
    if (web_view->web_contents() && window && window->IsVisible() &&
        views::Widget::GetTopLevelWidgetForNativeView(window) == widget) {
      pages.push_back(web_view);
    }
    return;
  }
  for (views::View* child : view->children()) {
    CollectPages(child, widget, pages);
  }
}

}  // namespace

// static
bool LoaferTabFade::WantsFade(BrowserWindowInterface* browser) {
  return browser &&
         browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&
         loafer::motion::On();
}

// static
LoaferTabFade* LoaferTabFade::FindIn(BrowserView* browser_view) {
  if (!browser_view) {
    return nullptr;
  }
  for (views::View* child : browser_view->children()) {
    if (auto* fade = views::AsViewClass<LoaferTabFade>(child)) {
      return fade;
    }
  }
  return nullptr;
}

// static
void LoaferTabFade::SetHeld(BrowserView* browser_view, bool held) {
  if (LoaferTabFade* fade = FindIn(browser_view)) {
    fade->Hold(held);
  }
}

LoaferTabFade::LoaferTabFade(BrowserView* browser_view)
    : browser_view_(browser_view) {
  SetProperty(views::kViewIgnoredByLayoutKey, true);
  SetCanProcessEventsWithinSubtree(false);
  SetPaintToLayer(ui::LAYER_NOT_DRAWN);
  layer()->SetName("LoaferTabFade");
  SetVisible(false);
}

LoaferTabFade::~LoaferTabFade() {
  Drop();
}

void LoaferTabFade::Capture(content::WebContents* old_contents,
                            content::WebContents* new_contents) {
  // Whatever was fading goes now: a switch mid-fade starts again from what
  // is on screen, and never holds two pictures.
  Cancel();
  MultiContentsView* card = browser_view_->multi_contents_view();
  views::Widget* widget = GetWidget();
  if (held_ || !card || !widget || !widget->IsVisible() || !old_contents ||
      !new_contents || !card->IsDrawn() || card->bounds().IsEmpty() ||
      !loafer::motion::On()) {
    return;
  }
  // The old tab left the window -- closed, or taken into another one: the
  // window doesn't switch from it.
  TabStripModel* model = browser_view_->browser()->GetTabStripModel();
  if (model->GetIndexOfWebContents(old_contents) == TabStripModel::kNoTab) {
    return;
  }
  // A page's own fullscreen ends with the switch, and the card moves.
  if (old_contents->IsFullscreen()) {
    return;
  }
  // A new tab's first paint: nothing of it drawn yet to fade onto. The empty
  // window is its tint from the start (its background, drawn or not).
  if (!new_contents->CompletedFirstVisuallyNonEmptyPaint() &&
      !loafer::shell::IsPlaceholderTab(new_contents)) {
    return;
  }
  std::vector<views::WebView*> pages;
  CollectPages(card, widget, pages);
  for (views::WebView* page : pages) {
    if (page->web_contents() == new_contents) {
      return;  // a split's other half: both stay on screen
    }
  }
  if (pages.empty()) {
    return;
  }
  const base::TimeDelta length = loafer::motion::Duration(kFade);
  if (!length.is_positive()) {
    return;
  }

  SetBoundsRect(views::View::ConvertRectToTarget(card->parent(), parent(),
                                                 card->bounds()));
  SetVisible(true);
  picture_ = ui::Layer::Create(ui::LAYER_NOT_DRAWN);
  picture_->SetName("LoaferTabFadePicture");
  picture_->SetBounds(GetLocalBounds());
  layer()->Add(picture_.get());

  // A split goes as one card would: the window's colour between the halves
  // (and round their inner corners) fades with them, rather than a strip of
  // the next page showing through the middle at once. A gradient space's
  // midpoint, as the frozen page's gap.
  if (card->IsInSplitView()) {
    loafer::SpacesService* spaces = loafer::SpacesServiceFactory::GetForProfile(
        browser_view_->browser()->GetProfile());
    const std::optional<SkColor> colour =
        spaces ? spaces->WindowColor(
                     browser_view_->browser()->GetSessionID().id())
               : std::nullopt;
    if (colour) {
      auto gap = std::make_unique<ui::LayerSolidColor>();
      gap->SetName("LoaferTabFadeGap");
      gap->SetColor(SkColor4f::FromColor(*colour));
      gap->SetBounds(GetLocalBounds());
      gap->SetRoundedCornerRadius(card->GetBackgroundRadii());
      gap->SetIsFastRoundedCorner(true);
      picture_->Add(gap.get());
      gap_ = std::move(gap);
    }
  }

  for (views::WebView* page : pages) {
    // The page's card: where it is on the window's card, with its corners
    // (LOAF-56), which clip the page as the view's own layer does.
    auto frame = ui::Layer::Create(ui::LAYER_NOT_DRAWN);
    frame->SetName("LoaferTabFadePage");
    frame->SetBounds(views::View::ConvertRectToTarget(
        page, this, page->GetLocalBounds()));
    if (page->layer()) {
      frame->SetRoundedCornerRadius(page->layer()->rounded_corner_radii());
      frame->SetIsFastRoundedCorner(true);
    }
    frame->SetMasksToBounds(true);
    picture_->Add(frame.get());
    // The page's native window takes new layers; its old ones, still
    // showing its last frame, are ours. Placed before they move, while both
    // are in the window's tree.
    std::unique_ptr<ui::LayerTreeOwner> tree =
        wm::RecreateLayers(page->holder()->native_view());
    if (tree && tree->root()) {
      gfx::PointF origin;
      ui::Layer::ConvertPointToLayer(tree->root(), frame.get(),
                                     /*use_target_transform=*/true, &origin);
      tree->root()->SetBounds(gfx::Rect(gfx::ToFlooredPoint(origin),
                                        tree->root()->bounds().size()));
      frame->Add(tree->root());
      pages_.push_back(std::move(tree));
    }
    cards_.push_back(std::move(frame));
  }
  if (pages_.empty()) {
    Cancel();
    return;
  }

  // The card moving or resizing -- the sidebar shown or hidden, F11, a
  // window resize, an infobar -- ends it: the picture would no longer line
  // up with the page.
  card_observation_.Observe(card);
  // On the compositor's own frames; reduced motion keeps a plain fade.
  const int fade = ++fade_;
  picture_->SetOpacity(1.0f);
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::PreemptionStrategy::IMMEDIATELY_SET_NEW_TARGET)
      .OnEnded(base::BindPostTaskToCurrentDefault(base::BindOnce(
          &LoaferTabFade::Finished, weak_factory_.GetWeakPtr(), fade)))
      .Once()
      .SetDuration(length)
      .SetOpacity(picture_.get(), 0.0f,
                  loafer::motion::Reduced() ? gfx::Tween::LINEAR
                                            : gfx::Tween::EASE_OUT);
}

void LoaferTabFade::Cancel() {
  Drop();
  if (GetVisible()) {
    SetVisible(false);
  }
}

void LoaferTabFade::Drop() {
  card_observation_.Reset();
  // The picture first, which stops its animation; then the old layers, and
  // with them the surfaces they held.
  picture_.reset();
  gap_.reset();
  cards_.clear();
  pages_.clear();
}

void LoaferTabFade::OnViewBoundsChanged(views::View* observed_view) {
  Cancel();
}

void LoaferTabFade::OnViewIsDeleting(views::View* observed_view) {
  Drop();  // the window is going: no visibility to change
}

void LoaferTabFade::Hold(bool held) {
  ++hold_;
  if (held) {
    held_ = true;
    Cancel();
    return;
  }
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferTabFade::Release,
                                weak_factory_.GetWeakPtr(), hold_));
}

void LoaferTabFade::Release(int hold) {
  if (hold == hold_) {
    held_ = false;
  }
}

void LoaferTabFade::Finished(int fade) {
  if (fade == fade_) {
    Cancel();
  }
}

BEGIN_METADATA(LoaferTabFade)
END_METADATA
