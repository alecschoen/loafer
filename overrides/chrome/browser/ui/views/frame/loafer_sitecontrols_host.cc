#include "chrome/browser/ui/views/frame/loafer_sitecontrols_host.h"

#include "base/strings/string_number_conversions.h"
#include <algorithm>
#include <map>
#include <utility>

#include "base/no_destructor.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/views/bubble/webui_bubble_manager.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_page_handler.h"
#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_ui.h"
#include "chrome/grit/generated_resources.h"
#include "content/public/browser/web_contents.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_animator.h"
#include "ui/gfx/animation/tween.h"
#include "ui/gfx/geometry/transform.h"
#include "ui/views/animation/animation_builder.h"
#include "ui/views/bubble/bubble_border.h"
#include "url/gurl.h"

namespace {

std::map<BrowserWindowInterface*, LoaferSiteControlsHost*>& Hosts() {
  static base::NoDestructor<
      std::map<BrowserWindowInterface*, LoaferSiteControlsHost*>>
      hosts;
  return *hosts;
}

// How long after the panel closes a click on its button counts as the click
// that closed it.
constexpr base::TimeDelta kReopenGuard = base::Milliseconds(300);

// The panel's entrance (LOAF-340): it fades in from 0.94 of its size, about
// its button -- the sliders at the search bar's end, half its 26 px in from
// the bar's right edge. The whole bubble's layer moves, its outline and
// shadow with the page, which the bubble draws itself. The length through
// loafer::motion: none under --loafer-no-animations, slowed by
// --loafer-motion-scale, a plain fade under reduced motion.
constexpr base::TimeDelta kGrowLength = base::Milliseconds(180);
constexpr float kGrowScale = 0.94f;
constexpr int kButtonInset = 13;

}  // namespace

LoaferSiteControlsHost::LoaferSiteControlsHost(BrowserView* browser_view,
                                               ShownCallback on_shown)
    : browser_view_(browser_view), on_shown_(std::move(on_shown)) {
  bubble_manager_ = MakeManager();
  Hosts()[browser_view_->browser()] = this;
}

LoaferSiteControlsHost::~LoaferSiteControlsHost() {
  Hosts().erase(browser_view_->browser());
}

// static
LoaferSiteControlsHost* LoaferSiteControlsHost::ForBrowser(
    BrowserWindowInterface* browser) {
  auto it = Hosts().find(browser);
  return it == Hosts().end() ? nullptr : it->second;
}

// static
bool LoaferSiteControlsHost::CanShowFor(content::WebContents* contents) {
  return contents && !loafer::shell::IsPlaceholderTab(contents) &&
         contents->GetLastCommittedURL().SchemeIsHTTPOrHTTPS();
}

std::unique_ptr<WebUIBubbleManager> LoaferSiteControlsHost::MakeManager() {
  return WebUIBubbleManager::Create<LoaferSiteControlsUI>(
      browser_view_->browser(), GURL(kChromeUILoaferSiteControlsURL),
      // Task-manager row label; a generic existing string until Loafer has
      // its own .grd strings (as for the command bar).
      IDS_ACCNAME_TAB_SEARCH);
}

void LoaferSiteControlsHost::SetPageHandler(
    LoaferSiteControlsPageHandler* handler) {
  page_handler_ = handler;
}

bool LoaferSiteControlsHost::IsShowing() const {
  views::Widget* widget = bubble_manager_->GetBubbleWidget();
  return widget && widget->IsVisible() && !widget->IsClosed();
}

bool LoaferSiteControlsHost::ShowBubbleNow(const gfx::Rect& anchor) {
  // Below the search bar, its left edge on the bar's: over the page, not
  // clipped to the sidebar as the sidebar's own menus are.
  if (!bubble_manager_->ShowBubble(anchor, views::BubbleBorder::TOP_LEFT)) {
    return false;
  }
  widget_observation_.Reset();
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    widget_observation_.Observe(widget);
    if (loafer::motion::On()) {
      // Our entrance replaces any the window system would give a bubble.
      widget->SetVisibilityAnimationTransition(views::Widget::ANIMATE_NONE);
    }
    if (widget->IsVisible()) {
      GrowIn(widget);
      Shown(true);
    }
  }
  return true;
}

void LoaferSiteControlsHost::GrowIn(views::Widget* bubble) {
  ui::Layer* layer = bubble->GetLayer();
  const base::TimeDelta length = loafer::motion::Duration(kGrowLength);
  if (!layer || !length.is_positive()) {
    return;
  }
  layer->SetOpacity(0.0f);
  if (!loafer::motion::Reduced()) {
    // The button, in the layer's own coordinates, kept inside it.
    const gfx::Rect bounds = bubble->GetWindowBoundsInScreen();
    const gfx::Size size = layer->bounds().size();
    const float x = static_cast<float>(std::clamp(
        anchor_.right() - kButtonInset - bounds.x(), 0, size.width()));
    const float y = static_cast<float>(
        std::clamp(anchor_.bottom() - bounds.y(), 0, size.height()));
    gfx::Transform from;
    from.Translate(x, y);
    from.Scale(kGrowScale, kGrowScale);
    from.Translate(-x, -y);
    layer->SetTransform(from);
  }
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET)
      .Once()
      .SetDuration(length)
      .SetOpacity(layer, 1.0f, gfx::Tween::EASE_OUT)
      .SetTransform(layer, gfx::Transform(), gfx::Tween::EASE_OUT);
}

void LoaferSiteControlsHost::Toggle(const gfx::Rect& anchor, Look look) {
  if (IsShowing()) {
    Close();
    return;
  }
  if (base::TimeTicks::Now() - last_closed_ < kReopenGuard) {
    return;
  }
  look_ = std::move(look);
  anchor_ = anchor;
  // Where the panel hangs in the window -- below the search bar, from its
  // left -- and the window's size: the page paints the slice of a gradient
  // space's gradient behind it (LOAF-216).
  if (views::Widget* window = browser_view_->GetWidget()) {
    const gfx::Rect bounds = window->GetWindowBoundsInScreen();
    look_["--win-w"] = base::NumberToString(bounds.width());
    look_["--win-h"] = base::NumberToString(bounds.height());
    look_["--pop-x"] = base::NumberToString(anchor.x() - bounds.x());
    look_["--pop-y"] = base::NumberToString(anchor.bottom() - bounds.y());
  }
  // A page kept from last time shows what it showed then: bring it up to
  // date first. A new one reads the look and the tab when it connects.
  if (page_handler_) {
    page_handler_->Open(look_);
  }
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    // A panel on its way out: widgets close asynchronously, and the manager
    // refuses to show while the old one is alive (as for the command bar).
    widget->CloseNow();
  }
  if (!ShowBubbleNow(anchor)) {
    // Wedged holding a view we cannot reach: start over rather than leave the
    // button dead. It costs the cached page, one slower open.
    bubble_manager_ = MakeManager();
    ShowBubbleNow(anchor);
  }
}

void LoaferSiteControlsHost::Close() {
  bubble_manager_->CloseBubble();
}

void LoaferSiteControlsHost::Shown(bool shown) {
  if (shown == shown_) {
    return;
  }
  shown_ = shown;
  if (!shown) {
    last_closed_ = base::TimeTicks::Now();
  }
  on_shown_.Run(shown);
}

void LoaferSiteControlsHost::OnWidgetVisibilityChanged(views::Widget* widget,
                                                       bool visible) {
  if (visible && !shown_) {
    GrowIn(widget);
  }
  Shown(visible);
}

void LoaferSiteControlsHost::OnWidgetDestroying(views::Widget* widget) {
  widget_observation_.Reset();
  Shown(false);
}
