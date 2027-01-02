#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"

#include <algorithm>

#include "base/command_line.h"
#include "base/containers/flat_map.h"
#include "base/containers/flat_set.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/prefs/pref_service.h"
#include "chrome/browser/ui/views/bubble/webui_bubble_dialog_view.h"
#include "chrome/browser/ui/views/bubble/webui_bubble_manager.h"
#include "chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_controller.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar_ui.h"
#include "chrome/grit/generated_resources.h"
#include "ui/compositor/layer.h"
#include "ui/compositor/layer_animator.h"
#include "ui/gfx/animation/tween.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/transform.h"
#include "ui/views/animation/animation_builder.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/widget/widget_delegate.h"
#include "ui/views/view.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

namespace {
// Each window's host, for what reaches it by window (LOAF-181).
base::flat_map<BrowserWindowInterface*, LoaferCommandBarHost*>& Hosts() {
  static base::NoDestructor<
      base::flat_map<BrowserWindowInterface*, LoaferCommandBarHost*>>
      hosts;
  return *hosts;
}
bool IsQuickStartPending(BrowserWindowInterface* browser);

// The popup's entrance and exit (LOAF-339): it fades in from 0.97 of its
// size, about its middle, and fades out on Escape. The whole bubble's layer
// moves -- its outline and shadow with the page -- which a fade inside the
// page can't do: the bubble draws those itself. Lengths through
// loafer::motion, so --loafer-no-animations, --loafer-motion-scale and
// reduced motion (a fade, no scale) apply.
constexpr base::TimeDelta kFadeInLength = base::Milliseconds(180);
constexpr base::TimeDelta kFadeOutLength = base::Milliseconds(120);
constexpr float kFadeInScale = 0.97f;
}  // namespace

LoaferCommandBarHost::LoaferCommandBarHost(BrowserView* browser_view)
    : browser_view_(browser_view), bubble_manager_(nullptr) {
  bubble_manager_ = MakeManager();
  Hosts()[browser_view_->browser()] = this;
  if (views::Widget* window = browser_view_->GetWidget()) {
    window_observation_.Observe(window);
  }
}

void LoaferCommandBarHost::OnWidgetBoundsChanged(views::Widget* widget,
                                                 const gfx::Rect& new_bounds) {
  Reposition();
}

void LoaferCommandBarHost::Reposition() {
  views::Widget* bubble = bubble_manager_->GetBubbleWidget();
  if (!bubble || bubble->IsClosed() || !bubble->IsVisible()) {
    return;
  }
  auto* view = views::AsViewClass<WebUIBubbleDialogView>(
      bubble->widget_delegate() ? bubble->widget_delegate()->GetContentsView()
                                : nullptr);
  if (!view) {
    return;
  }
  const gfx::Rect anchor = BarAnchor(
      browser_view_,
      std::max(kMaxHeight, bubble->GetWindowBoundsInScreen().height()));
  if (anchor == last_anchor_) {
    return;
  }
  last_anchor_ = anchor;
  view->SetBubbleAnchorRect(anchor);
}

void LoaferCommandBarHost::OnWidgetDestroying(views::Widget* widget) {
  if (bubble_observation_.IsObservingSource(widget)) {
    bubble_observation_.Reset();
    closing_ = false;
  } else {
    window_observation_.Reset();
  }
}

void LoaferCommandBarHost::OnWidgetVisibilityChanged(views::Widget* widget,
                                                     bool visible) {
  if (!bubble_observation_.IsObservingSource(widget)) {
    return;
  }
  if (visible) {
    FadeIn(widget);
  } else {
    closing_ = false;
  }
}

void LoaferCommandBarHost::FadeIn(views::Widget* bubble) {
  ui::Layer* layer = bubble->GetLayer();
  const base::TimeDelta length = loafer::motion::Duration(kFadeInLength);
  if (!layer || !length.is_positive()) {
    return;
  }
  layer->SetOpacity(0.0f);
  if (!loafer::motion::Reduced()) {
    const gfx::Size size = layer->bounds().size();
    gfx::Transform from;
    from.Translate(size.width() / 2.0f, size.height() / 2.0f);
    from.Scale(kFadeInScale, kFadeInScale);
    from.Translate(-size.width() / 2.0f, -size.height() / 2.0f);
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

std::unique_ptr<WebUIBubbleManager> LoaferCommandBarHost::MakeManager() {
  return WebUIBubbleManager::Create<LoaferCommandBarUI>(
      browser_view_->browser(), GURL(kChromeUILoaferCommandBarURL),
      // Task-manager row label; a generic existing string until Loafer has
      // its own .grd strings.
      IDS_ACCNAME_TAB_SEARCH);
}

LoaferCommandBarHost::~LoaferCommandBarHost() {
  Hosts().erase(browser_view_->browser());
}

bool LoaferCommandBarHost::IsShowing() const {
  views::Widget* widget = bubble_manager_->GetBubbleWidget();
  return widget && widget->IsVisible() && !closing_;
}

// static
gfx::Rect LoaferCommandBarHost::BarAnchor(BrowserView* browser_view,
                                          int height) {
  views::View* contents = browser_view->contents_container();
  gfx::Rect area = contents ? contents->GetBoundsInScreen()
                            : browser_view->GetBoundsInScreen();
  int top = area.y() + area.height() * kBarPosition / 100 - kBarHeight / 2;
  top = std::min(top, area.bottom() - kEdgeMargin - height);
  top = std::max(top, area.y() + kEdgeMargin);
  return gfx::Rect(area.x(), top, area.width(), 0);
}

bool LoaferCommandBarHost::ShowBubbleNow() {
  // Over the page (LOAF-117): centred across it, and the bar itself 30% of
  // the way down -- where Spotlight and Raycast sit (the maintainer chose it
  // over the middle once the field no longer climbed). The bubble hangs below
  // that line -- not FLOAT, which centres the whole bubble on its anchor, so
  // the field climbed as results came in. Hanging, the results grow downward
  // and the field stays put. A window too short for a full list lifts it only
  // as far as it has to.
  last_anchor_ = BarAnchor(browser_view_);
  if (!bubble_manager_->ShowBubble(last_anchor_,
                                  views::BubbleBorder::TOP_CENTER)) {
    return false;
  }
  // Esc goes to the page (LOAF-347): it takes a site search's pill off or
  // steps out of @tabs first, and closes the bar itself when there's
  // nothing to step back from -- the bubble closed it before the page saw
  // the key. A hung page still closes on Esc. On every show: a reopen may
  // make a new wrapper.
  if (WebUIContentsWrapper* wrapper = bubble_manager_->GetContentsWrapper()) {
    wrapper->set_esc_closes_ui(false);
  }
  // Its height changes with what it shows; a tall one is lifted to fit.
  bubble_observation_.Reset();
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    bubble_observation_.Observe(widget);
    Reposition();
    if (loafer::motion::On()) {
      // Our entrance (LOAF-339) replaces any the window system would give a
      // bubble showing.
      widget->SetVisibilityAnimationTransition(views::Widget::ANIMATE_NONE);
      // And Escape's close comes here first, to fade out.
      widget->MakeCloseSynchronous(
          base::BindOnce(&LoaferCommandBarHost::OnBubbleCloseRequested,
                         close_weak_factory_.GetWeakPtr(),
                         widget->GetWeakPtr()));
    }
    // Shown already (a page that was ready): its entrance now.
    if (widget->IsVisible()) {
      FadeIn(widget);
    }
  }
  // The quick start stays open when the focus leaves it (LOAF-181); set on
  // the bubble itself, as soon as it exists -- the page's own lookup found
  // no widget yet on a real window, and a click outside closed the guide.
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    if (views::BubbleDialogDelegate* bubble =
            widget->widget_delegate()
                ? widget->widget_delegate()->AsBubbleDialogDelegate()
                : nullptr) {
      bubble->set_close_on_deactivate(
          !IsQuickStartPending(browser_view_->browser()));
    }
  }
  return true;
}

void LoaferCommandBarHost::Show() {
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    if (widget->IsVisible() && !widget->IsClosed() && !closing_) {
      // The key that opened it, pressed again on a bar really on screen,
      // closes it as Escape does: fading out (2026-10-20).
      FadeOut();
      return;
    }
    // One fading out (LOAF-339) is on its way out too: its fade's end must
    // not close the new one.
    closing_ = false;
    weak_factory_.InvalidateWeakPtrs();
    // Anything else is a bubble on its way out. Widgets close asynchronously,
    // and WebUIBubbleManager::ShowBubble() refuses outright while the old
    // view is alive -- so this key press used to be swallowed, and on Wayland
    // the teardown is slow enough that every later one was too: the bar
    // opened once and never came back. So it's destroyed -- but a task
    // later, never here: Show() can run inside the bubble's own key handling
    // (a key its page didn't take, sent on to the window's shortcuts, as
    // Ctrl+T pressed twice), and views uses the bubble's widget again once
    // the shortcut returns (FocusManager::RedirectAcceleratorToParentWidget).
    // Destroyed here, that crashed the browser (2026-10-20).
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&LoaferCommandBarHost::ShowAfterTeardown,
                                  weak_factory_.GetWeakPtr()));
    return;
  }
  ShowFresh();
}

void LoaferCommandBarHost::ShowAfterTeardown() {
  if (views::Widget* widget = bubble_manager_->GetBubbleWidget()) {
    widget->CloseNow();
  }
  ShowFresh();
}

void LoaferCommandBarHost::ShowFresh() {
  if (ShowBubbleNow()) {
    return;
  }
  // The manager still refuses: it is wedged holding a view we cannot reach.
  // Throw it away rather than leave the command bar permanently dead -- this
  // costs the cached WebContents (one slower open), nothing more.
  bubble_manager_ = MakeManager();
  ShowBubbleNow();
}

void LoaferCommandBarHost::Close() {
  closing_ = false;
  weak_factory_.InvalidateWeakPtrs();
  bubble_manager_->CloseBubble();
}

void LoaferCommandBarHost::FadeOut() {
  if (!StartFadeOut()) {
    Close();
  }
}

bool LoaferCommandBarHost::StartFadeOut() {
  views::Widget* widget = bubble_manager_->GetBubbleWidget();
  ui::Layer* layer = widget && widget->IsVisible() && !widget->IsClosed()
                         ? widget->GetLayer()
                         : nullptr;
  const base::TimeDelta length = loafer::motion::Duration(kFadeOutLength);
  // Nothing on screen to fade, or animations off: the caller closes it now,
  // as before.
  if (!layer || !length.is_positive()) {
    return false;
  }
  if (closing_) {
    return true;
  }
  closing_ = true;
  // Ended, it closes the bubble -- a task later, outside the animator's
  // step. Aborted, the bubble went another way (closed with its window, or
  // by losing the focus) and there is nothing left to close.
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET)
      .OnEnded(base::BindOnce(
          [](base::WeakPtr<LoaferCommandBarHost> host) {
            base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
                FROM_HERE,
                base::BindOnce(&LoaferCommandBarHost::FadedOut, host));
          },
          weak_factory_.GetWeakPtr()))
      .Once()
      .SetDuration(length)
      .SetOpacity(layer, 0.0f, gfx::Tween::EASE_OUT);
  return true;
}

// static
void LoaferCommandBarHost::OnBubbleCloseRequested(
    base::WeakPtr<LoaferCommandBarHost> host,
    base::WeakPtr<views::Widget> bubble,
    views::Widget::ClosedReason reason) {
  if (!bubble) {
    return;
  }
  // Escape: the page closes the bar itself (PageHandler::Dismiss, its own
  // fade). One it doesn't take -- the focus off the field -- reaches the
  // dialog's own Esc (kEscKeyPressed, or cancel), and a hung page's the
  // contents' (WebUIContentsWrapper, as its close button). Those fade out
  // first too; any other close -- the focus lost, a page opened (Close(),
  // kUnspecified) -- goes at once. The fade's end closes it again, and
  // this, run once, is out of the way by then.
  const bool esc = reason == views::Widget::ClosedReason::kCloseButtonClicked ||
                   reason == views::Widget::ClosedReason::kEscKeyPressed ||
                   reason == views::Widget::ClosedReason::kCancelButtonClicked;
  if (host && esc &&
      !bubble->IsClosed() &&
      host->bubble_manager_->GetBubbleWidget() == bubble.get() &&
      host->StartFadeOut()) {
    return;
  }
  // Already fading out -- the key that opened it pressed again, which views
  // follows by closing the bubble as having lost the focus: the fade goes
  // on, and its end closes it.
  if (host && host->closing_ && !bubble->IsClosed() &&
      host->bubble_manager_->GetBubbleWidget() == bubble.get()) {
    return;
  }
  bubble->CloseWithReason(reason);
}

void LoaferCommandBarHost::FadedOut() {
  if (closing_) {
    Close();
  }
}

// static
bool LoaferCommandBarHost::FadeOutFor(BrowserWindowInterface* browser) {
  auto it = Hosts().find(browser);
  if (it == Hosts().end()) {
    return false;
  }
  it->second->FadeOut();
  return true;
}

// static
bool LoaferCommandBarHost::CloseFor(BrowserWindowInterface* browser) {
  auto it = Hosts().find(browser);
  if (it == Hosts().end()) {
    return false;
  }
  it->second->Close();
  return true;
}

namespace {
base::flat_map<BrowserWindowInterface*, LoaferCommandBarHost::Look>& Looks() {
  static base::NoDestructor<
      base::flat_map<BrowserWindowInterface*, LoaferCommandBarHost::Look>>
      looks;
  return *looks;
}
}  // namespace

// static
void LoaferCommandBarHost::SetLookFor(BrowserWindowInterface* browser,
                                      Look look) {
  if (!browser) {
    return;
  }
  if (look.empty()) {
    Looks().erase(browser);
  } else {
    Looks()[browser] = std::move(look);
  }
  // The window's colours changed: the bubble's frame -- the outline around
  // the bar or the quick start -- is drawn again in them. It has no anchor
  // view, so no anchor widget tells it (a colour picked in the guide).
  auto it = Hosts().find(browser);
  views::Widget* bubble =
      it == Hosts().end() ? nullptr : it->second->bubble_manager_->GetBubbleWidget();
  if (bubble && !bubble->IsClosed()) {
    bubble->ThemeChanged();
    // And the page itself, if it's open: a bar opened before the window had
    // its colours -- a private window's sidebar reloads as it starts, and
    // drops them meanwhile -- takes them now, as does the guide on a colour
    // picked in its first step.
    WebUIContentsWrapper* wrapper = it->second->bubble_manager_->GetContentsWrapper();
    content::WebUI* web_ui =
        wrapper && wrapper->web_contents() ? wrapper->web_contents()->GetWebUI()
                                           : nullptr;
    if (LoaferCommandBarUI* ui =
            web_ui && web_ui->GetController()
                ? web_ui->GetController()->GetAs<LoaferCommandBarUI>()
                : nullptr;
        ui && !Looks()[browser].empty()) {
      ui->LookChanged();
    }
  }
}

// static
LoaferCommandBarHost::Look LoaferCommandBarHost::LookFor(
    BrowserWindowInterface* browser) {
  auto it = Looks().find(browser);
  return it == Looks().end() ? Look() : it->second;
}

namespace {
// Windows whose next opening is the quick start (LOAF-181).
base::flat_set<BrowserWindowInterface*>& QuickStarts() {
  static base::NoDestructor<base::flat_set<BrowserWindowInterface*>> windows;
  return *windows;
}
// And What's new (LOAF-279): true for this run's update, false for this
// minor version's notes.
base::flat_map<BrowserWindowInterface*, bool>& WhatsNews() {
  static base::NoDestructor<base::flat_map<BrowserWindowInterface*, bool>>
      windows;
  return *windows;
}
}  // namespace

namespace {
// Windows whose next opening is Ctrl+H's (LOAF-312).
base::flat_set<BrowserWindowInterface*>& Histories() {
  static base::NoDestructor<base::flat_set<BrowserWindowInterface*>> windows;
  return *windows;
}
}  // namespace

// static
void LoaferCommandBarHost::ToggleHistory(BrowserWindowInterface* browser) {
  BrowserView* view =
      browser ? BrowserView::GetBrowserViewForBrowser(browser) : nullptr;
  if (!view) {
    return;
  }
  auto it = Hosts().find(browser);
  if (it != Hosts().end() && it->second->IsShowing()) {
    Histories().erase(browser);
    view->CloseLoaferCommandBar();
    return;
  }
  Histories().insert(browser);
  view->ShowLoaferCommandBar(/*for_new_tab=*/false, /*for_split=*/false);
}

// static
bool LoaferCommandBarHost::ConsumeHistory(BrowserWindowInterface* browser) {
  return Histories().erase(browser) > 0;
}

// static
void LoaferCommandBarHost::ShowWhatsNew(BrowserWindowInterface* browser,
                                        bool update) {
  BrowserView* view =
      browser ? BrowserView::GetBrowserViewForBrowser(browser) : nullptr;
  if (!view) {
    return;
  }
  QuickStarts().erase(browser);
  WhatsNews()[browser] = update;
  // As the quick start: the bar on screen closes, and the page reopens as
  // What's new's pages.
  view->CloseLoaferCommandBar();
  view->ShowLoaferCommandBar(/*for_new_tab=*/false, /*for_split=*/false);
}

// static
std::optional<bool> LoaferCommandBarHost::ConsumeWhatsNew(
    BrowserWindowInterface* browser) {
  auto it = WhatsNews().find(browser);
  if (it == WhatsNews().end()) {
    return std::nullopt;
  }
  const bool update = it->second;
  WhatsNews().erase(it);
  return update;
}

// static
void LoaferCommandBarHost::ShowQuickStart(BrowserWindowInterface* browser) {
  BrowserView* view =
      browser ? BrowserView::GetBrowserViewForBrowser(browser) : nullptr;
  if (!view) {
    return;
  }
  QuickStarts().insert(browser);
  // ShowLoaferCommandBar() toggles: a bar on screen would close instead.
  // Closed first, it reopens at once as the guide.
  view->CloseLoaferCommandBar();
  view->ShowLoaferCommandBar(/*for_new_tab=*/false, /*for_split=*/false);
}

// static
void LoaferCommandBarHost::MaybeShowFirstQuickStart(
    BrowserWindowInterface* browser) {
  static bool shown_this_session = false;
  if (shown_this_session || !browser) {
    return;
  }
  Profile* profile = browser->GetProfile();
  if (!profile || profile->IsOffTheRecord() ||
      profile->GetPrefs()->GetInteger(loafer::shell::kQuickStartStatePref) !=
          static_cast<int>(loafer::shell::QuickStartState::kShow)) {
    return;
  }
  const base::CommandLine& cl = *base::CommandLine::ForCurrentProcess();
  if (cl.HasSwitch("remote-debugging-port") && !cl.HasSwitch("loafer-quick-start")) {
    return;
  }
  shown_this_session = true;
  // A moment for the window to settle on screen first.
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(
          [](base::WeakPtr<BrowserWindowInterface> window) {
            if (window) {
              ShowQuickStart(window.get());
            }
          },
          browser->GetWeakPtr()),
      base::Milliseconds(400));
}

// static
bool LoaferCommandBarHost::ConsumeQuickStart(BrowserWindowInterface* browser) {
  return QuickStarts().erase(browser) > 0;
}

namespace {
bool IsQuickStartPending(BrowserWindowInterface* browser) {
  // What's new's pages stay too, as the quick start's (LOAF-279).
  return QuickStarts().contains(browser) || WhatsNews().contains(browser);
}
}  // namespace

// static
void LoaferCommandBarHost::SetCloseOnDeactivate(BrowserWindowInterface* browser,
                                                bool close) {
  auto it = Hosts().find(browser);
  views::Widget* widget =
      it == Hosts().end() ? nullptr : it->second->bubble_manager_->GetBubbleWidget();
  if (views::BubbleDialogDelegate* bubble =
          widget && widget->widget_delegate()
              ? widget->widget_delegate()->AsBubbleDialogDelegate()
              : nullptr) {
    bubble->set_close_on_deactivate(close);
  }
}

// static
void LoaferCommandBarHost::OpenForNewPrivateWindow(
    BrowserWindowInterface* browser) {
  if (!browser) {
    return;
  }
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(
          [](base::WeakPtr<BrowserWindowInterface> window) {
            BrowserView* view =
                window ? BrowserView::GetBrowserViewForBrowser(window.get())
                       : nullptr;
            if (!view) {
              return;
            }
            TabStripModel* model = window->GetTabStripModel();
            content::WebContents* active =
                model ? model->GetActiveWebContents() : nullptr;
            if (active && !loafer::shell::IsPlaceholderTab(active)) {
              return;  // opened with a page: "Open link in private window"
            }
            auto it = Hosts().find(window.get());
            if (it != Hosts().end() && it->second->IsShowing()) {
              return;
            }
            view->ShowLoaferCommandBar(/*for_new_tab=*/false, /*for_split=*/false);
          },
          browser->GetWeakPtr()),
      base::Milliseconds(300));
}

