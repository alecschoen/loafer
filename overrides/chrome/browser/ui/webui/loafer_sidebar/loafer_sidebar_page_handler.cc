// The browser's side of the sidebar, one per window. Two directions:
//
//  - to the page: the window's tabs, the spaces with their pins and folders,
//    the favourites, the pinned extensions, the downloads and what is
//    playing, each pushed as a whole whenever something in it changes;
//  - from the page: what the person did there -- a click, a menu's choice, a
//    rename, a drag -- carried out on the tab strip or SpacesService.
//
// Dragging is the largest part: within the sidebar the page does it, but over
// the web page (a split), into another window or out of every window it is
// done here, on the desktop's own drag where the platform has one.
//
// A private window's (|private_|) refuses every call that would save
// something, whatever the page sends (LOAF-140).

#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_page_handler.h"

#include "build/build_config.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>
#endif

#include "chrome/browser/ui/webui/loafer_sidebar/loafer_downloads_bridge.h"
#include "chrome/browser/ui/webui/loafer_history/loafer_history_ui.h"
#include "base/containers/fixed_flat_map.h"
#include "components/zoom/zoom_controller.h"
#include "components/zoom/page_zoom.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_media_bridge.h"

#include <limits>
#include <utility>
#include <vector>

#include "base/strings/string_util.h"
#include "base/strings/escape.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include <algorithm>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/safety_hub/revoked_permissions_result.h"
#include "chrome/browser/ui/safety_hub/revoked_permissions_service.h"
#include "chrome/browser/ui/safety_hub/revoked_permissions_service_factory.h"
#include "chrome/browser/ui/loafer/spaces/space_tab_data.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"

#include "chrome/browser/ui/browser.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model_delegate.h"
#include "chrome/browser/ui/loafer/extensions/malware_notice.h"
#include "chrome/browser/ui/loafer/shell/pip_bring_back.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/whats_new/whats_new.h"
#include "chrome/browser/ui/loafer/update/update_service.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toasts/toast_view.h"
#include "base/command_line.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/loafer_drag_ghost_view.h"
#include "base/task/bind_post_task.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/favicon_status.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_observer.h"
#include "content/public/browser/render_widget_host_view.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "ui/aura/window.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom.h"
#include "base/task/current_thread.h"
#include "base/task/sequenced_task_runner.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/image/image_skia_rep.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view_utils.h"
#include "ui/views/widget/widget.h"
#include "ui/compositor/layer_tree_owner.h"
#include "ui/base/dragdrop/drop_target_event.h"
#include "base/no_destructor.h"
#include "base/pickle.h"
#include "ui/aura/client/drag_drop_client.h"
#include "ui/aura/client/drag_drop_client_observer.h"
#include "ui/base/clipboard/clipboard_format_type.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/base/dragdrop/os_exchange_data_provider.h"
#include "ui/compositor/compositor.h"
#include "ui/display/screen.h"
#if BUILDFLAG(IS_LINUX)
#include "ui/ozone/public/ozone_platform.h"
#endif
#include <set>
#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"
#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_index.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "chrome/browser/ui/views/frame/loafer_sitecontrols_host.h"
#include "chrome/browser/ui/views/frame/multi_contents_drop_target_view.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/views/frame/contents_web_view.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/path_effect.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/geometry/rect_f.h"
#include "base/feature_list.h"
#include "base/i18n/rtl.h"
#include "chrome/browser/ui/tabs/features.h"
#include "chrome/browser/ui/recently_audible_helper.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_muted_utils.h"
#include "chrome/browser/ui/tabs/split_tab_metrics.h"
#include "components/tabs/public/split_tab_data.h"
#include "components/split_tabs/split_tab_visual_data.h"
#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/common/referrer.h"
#include "components/url_formatter/product_scheme.h"
#include "components/url_formatter/url_fixer.h"
#include "chrome/browser/browser_process.h"
#include "components/performance_manager/public/user_tuning/prefs.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "components/security_state/content/content_utils.h"
#include "components/security_state/core/security_state.h"

namespace {

// The Loafer tab drag under way, whichever window it is dropped on (LOAF-125,
// 126): the tab, or a closed pin's page. Kept here rather than in the drag's
// data, which is a private format no page reads.
struct TabDrag {
  base::WeakPtr<content::WebContents> contents;
  int32_t space_id = 0;  // a pin, open or closed: its space, id and page
  int32_t pin_id = 0;
  GURL url;
  bool accepted = false;  // taken by a sidebar
  bool landed = false;    // let go over a window's page: nothing happens
};
std::optional<TabDrag>& CurrentTabDrag() {
  static base::NoDestructor<std::optional<TabDrag>> drag;
  return *drag;
}

// The drag's data: a format of our own. Web pages see nothing to take, and
// other apps nothing they know.
const ui::ClipboardFormatType& LoaferTabFormat() {
  static base::NoDestructor<ui::ClipboardFormatType> format(
      ui::ClipboardFormatType::CustomPlatformType("application/x-loafer-tab"));
  return *format;
}

// Over a window's page while a Loafer tab drag is on (LOAF-126): takes the
// drop, so a tab let go there lands on the window -- and nothing happens --
// rather than falling through to the page, which refuses it, and counting
// as let go outside every window. (Wayland says nothing of where a refused
// drop was: the page's refusal and the desktop's look the same.) Near the
// page's edge it is split view's (LOAF-112): Chromium's drop target shows
// there, and a tab let go on it joins the page as a split.
class PageDropCatcher : public views::View {
 public:
  explicit PageDropCatcher(base::WeakPtr<LoaferSidebarPageHandler> handler)
      : handler_(std::move(handler)) {}
  // The half of a split a drop would replace (LOAF-114), in screen
  // coordinates, or none: drawn as the sidebar's drop slot over it -- the
  // sidebar's text colour at 14% over the space, a dashed outline -- as the
  // drop target at the page's edge is (LOAF-112).
  void SetHighlight(std::optional<gfx::Rect> screen_rect) {
    std::optional<gfx::Rect> local;
    if (screen_rect) {
      gfx::Point origin = screen_rect->origin();
      views::View::ConvertPointFromScreen(this, &origin);
      local = gfx::Rect(origin, screen_rect->size());
    }
    if (local != highlight_) {
      highlight_ = local;
      SchedulePaint();
    }
  }
  void OnPaint(gfx::Canvas* canvas) override {
    const ui::ColorProvider* colors = GetColorProvider();
    if (!highlight_ || !colors) {
      return;
    }
    const SkColor space = colors->GetColor(ui::kColorMenuBackground);
    const SkColor on = colors->GetColor(ui::kColorMenuItemForeground);
    const float radius = loafer::shell::ContentCornerRadius();
    const gfx::RectF bounds(*highlight_);
    cc::PaintFlags fill;
    fill.setAntiAlias(true);
    fill.setColor(SkColorSetA(color_utils::AlphaBlend(on, space, 0.14f), 0xE6));
    canvas->DrawRoundRect(bounds, radius, fill);
    constexpr float kWidth = 1.5f;
    constexpr float kInset = 2.0f;
    const float dash_intervals[] = {3 * kWidth, 3 * kWidth};
    cc::PaintFlags dash;
    dash.setAntiAlias(true);
    dash.setStyle(cc::PaintFlags::kStroke_Style);
    dash.setStrokeWidth(kWidth);
    dash.setColor(on);
    dash.setPathEffect(cc::PathEffect::MakeDash(dash_intervals, 2, 0));
    gfx::RectF line = bounds;
    line.Inset(kInset + kWidth / 2);
    canvas->DrawRoundRect(line, std::max(0.f, radius - kInset), dash);
    canvas->DrawStringRectWithFlags(u"Open here", gfx::FontList(), on,
                                    *highlight_, gfx::Canvas::TEXT_ALIGN_CENTER);
  }
  bool GetDropFormats(int* formats,
                      std::set<ui::ClipboardFormatType>* format_types) override {
    format_types->insert(LoaferTabFormat());
    return true;
  }
  bool CanDrop(const ui::OSExchangeData& data) override {
    return data.HasCustomFormat(LoaferTabFormat());
  }
  int OnDragUpdated(const ui::DropTargetEvent& event) override {
    if (handler_) {
      gfx::Point p = event.location();
      views::View::ConvertPointToScreen(this, &p);
      handler_->UpdateSplitDrop(p);
    }
    return ui::DragDropTypes::DRAG_MOVE;
  }
  void OnDragExited() override {
    if (handler_) {
      handler_->HideSplitDrop();
    }
  }
  DropCallback GetDropCallback(const ui::DropTargetEvent& event) override {
    return base::BindOnce(
        [](base::WeakPtr<LoaferSidebarPageHandler> handler,
           const ui::DropTargetEvent& event,
           ui::mojom::DragOperation& output_drag_op,
           std::unique_ptr<ui::LayerTreeOwner> image) {
          if (CurrentTabDrag()) {
            CurrentTabDrag()->landed = true;
          }
          if (handler) {
            handler->DropSplit();
          }
          output_drag_op = ui::mojom::DragOperation::kMove;
        },
        handler_);
  }

 private:
  // The sidebar of the window this catcher lies over.
  base::WeakPtr<LoaferSidebarPageHandler> handler_;
  // The half a drop would replace, in this view's coordinates.
  std::optional<gfx::Rect> highlight_;
};

// Every sidebar, to tell them a tab drag is on: each is a place to drop it.
std::set<LoaferSidebarPageHandler*>& Sidebars() {
  static base::NoDestructor<std::set<LoaferSidebarPageHandler*>> sidebars;
  return *sidebars;
}

// The desktop's own drag, with its image following the pointer anywhere:
// Wayland and X11 have one; headless doesn't. Windows has one too: OLE's
// DoDragDrop with its drag image, run with Chromium's tasks allowed
// (RunOsDrag, LOAF-508); scripts/verify-win-tab-drag.mjs drives it.
bool HasOsDrag() {
#if BUILDFLAG(IS_LINUX)
  const std::string platform = ui::OzonePlatform::GetPlatformNameForTest();
  return platform == "wayland" || platform == "x11";
#else
  return true;
#endif
}

}  // namespace

// The desktop drag's picture of the row (LOAF-351): it carries on the lift
// of the ghost over the window, should the drag leave the sidebar before
// the lift is done, composed again as it grows and handed to the drag.
// Wayland only: X11's drag can't change its picture
// (X11Window::UpdateDragImage is NOTIMPLEMENTED), so there it keeps the one
// it started with, as far lifted as the ghost was.
class LoaferSidebarPageHandler::OsDragGhost
    : public aura::client::DragDropClientObserver {
 public:
  OsDragGhost(aura::client::DragDropClient* client,
              const LoaferGhostMotion& from,
              gfx::ImageSkia row,
              SkColor card,
              int radius,
              float scale,
              gfx::Vector2d offset)
      : client_(client),
        motion_(base::BindRepeating(&OsDragGhost::Changed,
                                    base::Unretained(this))),
        row_(std::move(row)),
        card_(card),
        radius_(radius),
        scale_(scale),
        offset_(offset) {
    motion_.Start(&from);
    observation_.Observe(client);
  }
  OsDragGhost(const OsDragGhost&) = delete;
  OsDragGhost& operator=(const OsDragGhost&) = delete;
  ~OsDragGhost() override = default;

  static bool Supported() {
#if BUILDFLAG(IS_LINUX)
    return ui::OzonePlatform::GetPlatformNameForTest() == "wayland";
#else
    // Windows sets the drag's image once, as it starts, as X11 does.
    return false;
#endif
  }

  // aura::client::DragDropClientObserver:
  void OnDragCompleted(const ui::DropTargetEvent& event) override {
    motion_.Stop();
  }
  void OnDragCancelled() override { motion_.Stop(); }
  void OnDragDropClientDestroying() override {
    motion_.Stop();
    observation_.Reset();
    client_ = nullptr;
  }

 private:
  void Changed() {
    if (!client_) {
      return;
    }
    const gfx::ImageSkia image = LoaferDragGhostView::Compose(
        row_, card_, radius_, scale_, motion_.lift());
#if BUILDFLAG(IS_LINUX)
    if (!image.isNull()) {
      client_->UpdateDragImage(image, offset_);
    }
#endif
  }

  raw_ptr<aura::client::DragDropClient> client_;
  LoaferGhostMotion motion_;
  const gfx::ImageSkia row_;
  const SkColor card_;
  const int radius_;
  const float scale_;
  const gfx::Vector2d offset_;
  base::ScopedObservation<aura::client::DragDropClient,
                          aura::client::DragDropClientObserver>
      observation_{this};
};

// A touchpad's swipe through the spaces (LOAF-500). After a switch the page
// swallows the sideways wheel events still coming, the momentum, so one
// swipe is one space; the page can't tell those from a new swipe's, as DOM
// wheel events carry no phase, so it waits for them to stop. Windows' glide
// sends one for every pixel it still moves, for a long time, and a second
// swipe made while it ran was swallowed with it. The browser's events say
// which is which, as its own back-and-forward swipe goes by
// (OverscrollController ignores the inertial events after a gesture until
// the next one begins): a gesture beginning after one that moved, or after
// its momentum, is new fingers on the touchpad, and the page is told. It is
// told as the momentum starts, too: the fingers are off, and what comes now
// may finish a swipe but not push one on.
//
// Only after one that moved: DevTools' dispatched wheel events
// (Input.dispatchMouseEvent) each begin a gesture of their own and never
// move in one, and they keep the page's lock as it was.
class LoaferSidebarPageHandler::SwipeFingers
    : public content::RenderWidgetHost::InputEventObserver,
      public content::RenderWidgetHostObserver {
 public:
  SwipeFingers(content::RenderWidgetHost* host,
               base::RepeatingClosure down,
               base::RepeatingClosure up)
      : down_(std::move(down)), up_(std::move(up)) {
    input_observation_.Observe(host);
    host_observation_.Observe(host);
  }
  SwipeFingers(const SwipeFingers&) = delete;
  SwipeFingers& operator=(const SwipeFingers&) = delete;
  ~SwipeFingers() override = default;

  // content::RenderWidgetHost::InputEventObserver:
  void OnInputEvent(const content::RenderWidgetHost& host,
                    const blink::WebInputEvent& event,
                    InputEventSource source) override {
    if (event.GetType() != blink::WebInputEvent::Type::kMouseWheel) {
      return;
    }
    const auto& wheel = static_cast<const blink::WebMouseWheelEvent&>(event);
    if (wheel.phase == blink::WebMouseWheelEvent::kPhaseBegan &&
        wheel.momentum_phase == blink::WebMouseWheelEvent::kPhaseNone) {
      gliding_ = false;
      if (moved_) {
        moved_ = false;
        down_.Run();
      }
      return;
    }
    if (wheel.phase == blink::WebMouseWheelEvent::kPhaseChanged ||
        wheel.momentum_phase != blink::WebMouseWheelEvent::kPhaseNone) {
      moved_ = true;
    }
    if (wheel.momentum_phase != blink::WebMouseWheelEvent::kPhaseNone &&
        !gliding_) {
      gliding_ = true;
      up_.Run();
    }
  }

  // content::RenderWidgetHostObserver:
  void RenderWidgetHostDestroyed(content::RenderWidgetHost* host) override {
    input_observation_.Reset();
    host_observation_.Reset();
  }

 private:
  const base::RepeatingClosure down_;
  const base::RepeatingClosure up_;
  // A gesture has moved, or its momentum has, since the last began.
  bool moved_ = false;
  // Its momentum has started.
  bool gliding_ = false;
  base::ScopedObservation<content::RenderWidgetHost,
                          content::RenderWidgetHost::InputEventObserver>
      input_observation_{this};
  base::ScopedObservation<content::RenderWidgetHost,
                          content::RenderWidgetHostObserver>
      host_observation_{this};
};

class LoaferSidebarPageHandler::ConnectionWatcher
    : public content::WebContentsObserver {
 public:
  explicit ConnectionWatcher(base::RepeatingClosure changed)
      : changed_(std::move(changed)) {}

  void Watch(content::WebContents* contents) { Observe(contents); }

  // content::WebContentsObserver:
  void DidChangeVisibleSecurityState() override { changed_.Run(); }

 private:
  base::RepeatingClosure changed_;
};

LoaferSidebarPageHandler::LoaferSidebarPageHandler(
    mojo::PendingReceiver<loafer_sidebar::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_sidebar::mojom::Page> page,
    BrowserWindowInterface* browser,
    content::WebContents* sidebar_contents)
    : receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      browser_(browser),
      private_(browser && browser->GetProfile()->IsOffTheRecord()),
      sidebar_contents_(sidebar_contents),
      extensions_(std::make_unique<LoaferExtensionsBridge>(browser)) {
  tab_strip_model()->AddObserver(this);
  Sidebars().insert(this);
  if (loafer::SpacesService* service = spaces()) {
    spaces_observation_.Observe(service);
  }
  // The tabs' "keep loaded" item follows these (LOAF-248). Not in a
  // private window: nothing of its own is unloaded or listed.
  if (browser_ && !private_) {
    auto push = base::BindRepeating(&LoaferSidebarPageHandler::PushTabs,
                                    base::Unretained(this));
    unloading_prefs_.Init(browser_->GetProfile()->GetPrefs());
    for (const char* name :
         {performance_manager::user_tuning::prefs::
              kTabDiscardingExceptionsWithTime,
          loafer::SpacesService::kSpaceUnloadMinutesPref}) {
      unloading_prefs_.Add(name, push);
    }
    unloading_prefs_.Add(
        loafer::SpacesService::kShowProfilePref,
        base::BindRepeating(&LoaferSidebarPageHandler::PushSpaces,
                            base::Unretained(this)));
    unloading_local_prefs_.Init(g_browser_process->local_state());
    unloading_local_prefs_.Add(
        performance_manager::user_tuning::prefs::kMemorySaverModeState, push);
  }
  // The interface font (LOAF-326), now and on every change.
  ui_font_prefs_.Init(g_browser_process->local_state());
  for (const char* pref :
       {loafer::shell::kUiFontPref, loafer::shell::kThemePref}) {
    ui_font_prefs_.Add(pref, base::BindRepeating(
                                 [](LoaferSidebarPageHandler* self) {
                                   self->page_->OnUiFont(
                                       loafer::shell::ChosenUiFontStack());
                                 },
                                 base::Unretained(this)));
  }
  page_->OnUiFont(loafer::shell::ChosenUiFontStack());
  ui_font_prefs_.Add(
      loafer::shell::kTopOneLinePref,
      base::BindRepeating(
          [](LoaferSidebarPageHandler* self) {
            self->page_->OnTopOneLine(loafer::shell::TopOneLine());
          },
          base::Unretained(this)));
  page_->OnTopOneLine(loafer::shell::TopOneLine());
  // New fingers on the touchpad end the lock after a swipe (LOAF-500).
  if (sidebar_contents_) {
    swipe_fingers_ = std::make_unique<SwipeFingers>(
        sidebar_contents_->GetPrimaryMainFrame()->GetRenderWidgetHost(),
        base::BindRepeating(
            [](LoaferSidebarPageHandler* self) {
              self->page_->OnFingersDown();
            },
            // |swipe_fingers_| is ours and goes with us.
            base::Unretained(this)),
        base::BindRepeating(
            [](LoaferSidebarPageHandler* self) {
              self->page_->OnFingersUp();
            },
            base::Unretained(this)));
  }
  own_themes_ = loafer::shell::PushOwnThemes(base::BindRepeating(
      [](LoaferSidebarPageHandler* self, const std::string& themes) {
        self->page_->OnThemes(themes);
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
  // Initial state travels the same path as every later change.
  PushSpaces();
  PushFavorites();
  PushTabs();
  extensions_changed_ = extensions_->AddChangedCallback(
      base::BindRepeating(&LoaferSidebarPageHandler::PushPinnedExtensions,
                          base::Unretained(this)));
  PushPinnedExtensions();
  reader_changed_ = loafer::reader::OnChanged(base::BindRepeating(
      [](LoaferSidebarPageHandler* self, content::WebContents*) {
        self->PushReader();
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
  PushReader();
  downloads_ = std::make_unique<LoaferDownloadsBridge>(
      browser_->GetProfile(), sidebar_contents_,
      base::BindRepeating(
          [](LoaferSidebarPageHandler* self,
             std::vector<loafer_sidebar::mojom::DownloadPtr> changed,
             std::vector<uint32_t> removed, bool full) {
            self->page_->OnDownloadsChanged(std::move(changed),
                                            std::move(removed), full);
          },
          // |downloads_| is ours and goes with us.
          base::Unretained(this)));
  downloads_->SendAll();
  media_ = std::make_unique<LoaferMediaBridge>(
      browser_->GetProfile(),
      base::BindRepeating(
          [](LoaferSidebarPageHandler* self,
             std::vector<loafer_sidebar::mojom::MediaPlayerPtr> players) {
            base::flat_set<int32_t> out;
            for (const auto& p : players) {
              if (p->in_pip) {
                out.insert(p->tab_id);
              }
            }
            self->UpdatePipBringBack(std::move(out));
            self->page_->OnMediaPlayersChanged(std::move(players));
          },
          // |media_| is ours and goes with us.
          base::Unretained(this)));
  if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser_)) {
    peek->SetPeekCallback(base::BindRepeating(
        [](LoaferSidebarPageHandler* self, bool peeking, bool flush,
           bool parked,
           int top) { self->page_->OnPeek(peeking, flush, parked, top); },
        // Cleared in our destructor; the peek going first just drops it.
        base::Unretained(this)));
  }
  MaybeShowWhatsNew();
  // Loafer's own update (LOAF-498): the card in normal windows, now if it's
  // ready already and whenever that changes.
  if (!browser_->GetProfile()->IsOffTheRecord() &&
      browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {
    const auto push = base::BindRepeating(
        [](LoaferSidebarPageHandler* self) {
          const loafer::update::UpdateService& update =
              loafer::update::UpdateService::Get();
          const base::Time ends = update.OldListsEnd();
          self->page_->OnUpdateReady(
              update.card_shown(), update.version(), update.Tells(),
              ends.is_null() ? 0 : update.ListsAgeInMonths(),
              ends.is_null() ? 0 : ends.InMillisecondsFSinceUnixEpoch());
        },
        base::Unretained(this));
    update_changed_ =
        loafer::update::UpdateService::Get().AddChangedCallback(push);
    if (loafer::update::UpdateService::Get().card_shown()) {
      push.Run();
    }
  }
}

void LoaferSidebarPageHandler::MaybeShowWhatsNew() {
  static bool asked = false;
  Profile* profile = browser_->GetProfile();
  if (asked || profile->IsOffTheRecord() ||
      browser_->GetType() != BrowserWindowInterface::Type::TYPE_NORMAL) {
    return;
  }
  asked = true;
  // A profile still to see the quick start is new: that's its welcome.
  const bool new_profile =
      profile->GetPrefs()->GetInteger(loafer::shell::kQuickStartStatePref) !=
      static_cast<int>(loafer::shell::QuickStartState::kSeen);
  const loafer::whats_new::Update& update =
      loafer::whats_new::TakeUpdate(new_profile);
  if (update.empty()) {
    return;
  }
  // A few minutes (2026-10-16); --loafer-whats-new-seconds for the
  // verifier, which can't wait that long.
  int seconds = 5 * 60;
  const base::CommandLine& cl = *base::CommandLine::ForCurrentProcess();
  if (int n = 0; base::StringToInt(
                     cl.GetSwitchValueASCII("loafer-whats-new-seconds"), &n) &&
                 n > 0) {
    seconds = n;
  }
  // Short enough for the narrowest sidebar's card (the first try cut
  // "Version 0.4.68 · See what's new" off at "See w...").
  // After skipped updates, the version they start from (LOAF-558).
  std::string line = update.chromium_line;
  if (!update.notes.empty()) {
    line = update.SpansReleases() && !update.from.empty()
               ? "New since " + update.from
               : "See what's new in " + update.version;
  }
  page_->ShowWhatsNew("Loafer updated", line, seconds);
}

void LoaferSidebarPageHandler::OpenWhatsNew(bool update) {
  LoaferCommandBarHost::ShowWhatsNew(browser_, update);
}

void LoaferSidebarPageHandler::PrepareWhatsNew() {
  if (!loafer::whats_new::HasSettings()) {
    return;
  }
  if (LoaferSettingsIndex* index =
          LoaferSettingsIndex::Get(browser_->GetProfile())) {
    index->Prepare();
  }
}

void LoaferSidebarPageHandler::RestartToUpdate() {
  loafer::update::UpdateService& update = loafer::update::UpdateService::Get();
  if (!update.Tells()) {
    update.Restart();
    return;
  }
  const GURL page(update.ReleasePage());
  update.CardFollowed();
  if (page.is_valid()) {
    NavigateParams params(browser_, page, ui::PAGE_TRANSITION_AUTO_BOOKMARK);
    params.disposition = WindowOpenDisposition::kNewForegroundTab;
    ::Navigate(&params);
  }
}

void LoaferSidebarPageHandler::DismissUpdate() {
  loafer::update::UpdateService::Get().DismissCard();
}

void LoaferSidebarPageHandler::GetRevokedPermissionSites(
    GetRevokedPermissionSitesCallback callback) {
  Profile* profile = browser_->GetProfile();
  RevokedPermissionsService* service =
      profile->IsOffTheRecord()
          ? nullptr
          : RevokedPermissionsServiceFactory::GetForProfile(profile);
  int count = 0;
  if (service) {
    count = static_cast<int>(
        service->GetRevokedPermissions()->GetRevokedPermissions().size());
  }
  std::move(callback).Run(count);
}

void LoaferSidebarPageHandler::OpenSettings(const std::string& route) {
  LoaferSettingsWindow::Show(browser_, route);
}

LoaferSidebarPageHandler::~LoaferSidebarPageHandler() {
  if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser_)) {
    peek->SetPeekCallback({});
  }
  // The panel's page reads the bridge while it lives: the panel goes first.
  site_controls_.reset();
  LoaferCommandBarHost::SetLookFor(browser_, {});
  toasts::ToastView::SetLoaferColorsFor(browser_, std::nullopt);
  DragGhostEnded();
  Sidebars().erase(this);
  if (drop_catcher_) {
    drop_catcher_->CloseNow();
  }
  extensions_changed_ = {};
  extensions_.reset();
  downloads_.reset();
  if (TabStripModel* model = tab_strip_model()) {
    model->RemoveObserver(this);
  }
}

TabStripModel* LoaferSidebarPageHandler::tab_strip_model() {
  return browser_ ? browser_->GetTabStripModel() : nullptr;
}

loafer::SpacesService* LoaferSidebarPageHandler::spaces() {
  return browser_ ? loafer::SpacesServiceFactory::GetForProfile(
                        browser_->GetProfile())
                  : nullptr;
}

int32_t LoaferSidebarPageHandler::window_id() const {
  return browser_ ? browser_->GetSessionID().id() : 0;
}

int LoaferSidebarPageHandler::IndexOfTabId(int32_t tab_id) {
  TabStripModel* model = tab_strip_model();
  if (!model) {
    return TabStripModel::kNoTab;
  }
  for (int i = 0; i < model->count(); ++i) {
    tabs::TabInterface* tab = model->GetTabAtIndex(i);
    if (tab && tab->GetHandle().raw_value() == tab_id) {
      return i;
    }
  }
  return TabStripModel::kNoTab;
}

content::WebContents* LoaferSidebarPageHandler::FindTab(int32_t tab_id) {
  loafer::SpacesService* service = spaces();
  if (!service || !browser_) {
    return nullptr;
  }
  for (tabs::TabInterface* tab : service->ListedTabs(browser_)) {
    if (tab->GetHandle().raw_value() == tab_id) {
      return tab->GetContents();
    }
  }
  // Just moved to a space on another profile, reopened there: a drop
  // pins, places and shows the tab by the id it was dragged with, and
  // those calls come after the move's (LOAF-515).
  content::WebContents* fresh = service->ReopenedAs(tab_id);
  for (tabs::TabInterface* tab : fresh ? service->ListedTabs(browser_)
                                       : std::vector<tabs::TabInterface*>()) {
    if (tab->GetContents() == fresh) {
      return fresh;
    }
  }
  return nullptr;
}

content::WebContents* LoaferSidebarPageHandler::FindPinTab(int32_t pin_id) {
  loafer::SpacesService* service = spaces();
  if (!service || !browser_ || pin_id <= 0) {
    return nullptr;
  }
  for (tabs::TabInterface* tab : service->ListedTabs(browser_)) {
    if (service->GetTabPin(tab->GetContents()) == pin_id) {
      return tab->GetContents();
    }
  }
  return nullptr;
}

int LoaferSidebarPageHandler::BringHere(content::WebContents* contents) {
  loafer::SpacesService* service = spaces();
  if (!contents || !service || !browser_) {
    return TabStripModel::kNoTab;
  }
  // The window it leaves keeps a picture of it, if it was on screen there.
  return service->PullTab(contents, browser_, /*leave_picture=*/true);
}

void LoaferSidebarPageHandler::ActivateTab(int32_t tab_id) {
  // A tab living in another window moves here, as Arc does it (LOAF-129).
  const int index = BringHere(FindTab(tab_id));
  if (index != TabStripModel::kNoTab) {
    tab_strip_model()->ActivateTabAt(index);
  }
}

void LoaferSidebarPageHandler::MediaAction(int32_t tab_id,
                                           const std::string& action) {
  if (media_) {
    media_->Run(tab_id, action);
  }
}

void LoaferSidebarPageHandler::MediaSeekTo(int32_t tab_id, double seconds) {
  if (media_) {
    media_->SeekTo(tab_id, seconds);
  }
}

void LoaferSidebarPageHandler::ShowMediaTab(int32_t tab_id) {
  content::WebContents* contents = FindTab(tab_id);
  loafer::SpacesService* service = spaces();
  if (!contents || !service || !browser_) {
    return;
  }
  const int32_t space = service->GetTabSpace(contents);
  if (space && space != service->GetActiveSpace(browser_->GetSessionID().id())) {
    service->SetActiveSpace(browser_, space);
  }
  ActivateTab(tab_id);
}

void LoaferSidebarPageHandler::CloseTab(int32_t tab_id) {
  // Whichever window it lives in.
  content::WebContents* contents = FindTab(tab_id);
  BrowserWindowInterface* window = loafer::SpacesService::WindowOf(contents);
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  const int index =
      model ? model->GetIndexOfWebContents(contents) : TabStripModel::kNoTab;
  if (index != TabStripModel::kNoTab) {
    // Recorded as Ctrl+W's close is, so Ctrl+Shift+T brings it back -- a
    // pin's tab to its pin (2026-12-03, LOAF-502). Without the flag
    // the sidebar's ×, a pin's – and a middle-click left no trace.
    model->CloseWebContentsAt(index,
                              TabCloseTypes::CLOSE_USER_GESTURE |
                                  TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
  }
}

void LoaferSidebarPageHandler::SetTabMuted(int32_t tab_id, bool muted) {
  if (content::WebContents* contents = FindTab(tab_id)) {
    SetTabAudioMuted(contents, muted, TabMutedReason::kAudioIndicator,
                     std::string());
  }
}

void LoaferSidebarPageHandler::AnswerClosedTab(int32_t tab_id, bool keep) {
  content::WebContents* contents = FindTab(tab_id);
  if (!contents || private_) {
    return;
  }
  if (loafer::sync::SyncService* sync = loafer::sync::SyncService::Get(
          Profile::FromBrowserContext(contents->GetBrowserContext()))) {
    sync->AnswerClosedTab(contents, keep);
  }
  PushTabs();
}

void LoaferSidebarPageHandler::SetKeepLoaded(int32_t tab_id, bool keep) {
  content::WebContents* contents = FindTab(tab_id);
  if (!contents || private_) {
    return;
  }
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  const std::string rule =
      loafer::SpacesService::KeepLoadedRule(contents->GetLastCommittedURL());
  if (keep) {
    loafer::SpacesService::AddKeptLoaded(profile, rule);
  } else {
    loafer::SpacesService::RemoveKeptLoaded(profile, rule);
  }
}

void LoaferSidebarPageHandler::Unload(loafer_sidebar::mojom::UnloadScope scope,
                                      int32_t tab_id,
                                      int32_t space_id) {
  loafer::SpacesService* service = spaces();
  if (!service || !browser_) {
    return;
  }
  using loafer_sidebar::mojom::UnloadScope;
  content::WebContents* contents = FindTab(tab_id);
  switch (scope) {
    case UnloadScope::kTab:
      if (contents) {
        loafer::SpacesService::UnloadTabs({contents});
      }
      break;
    case UnloadScope::kOtherTabs:
      if (contents) {
        loafer::SpacesService::UnloadTabs(
            service->TabsExcept(browser_, contents));
      }
      break;
    case UnloadScope::kSpace:
      loafer::SpacesService::UnloadTabs(service->SpaceTabs(browser_, space_id));
      break;
  }
}

void LoaferSidebarPageHandler::NewTab() {
  // Same rule as Ctrl+T: offer the command bar and create the tab only once
  // something is chosen, so "+ New tab" cannot stack up blank tabs either.
  BrowserView* view =
      browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
  TabStripModel* model = tab_strip_model();
  if (view && loafer::shell::NewTabOpensCommandBar() && model &&
      !model->empty()) {
    view->ShowLoaferCommandBar(/*for_new_tab=*/true);
    return;
  }
  if (model && model->delegate()) {
    model->delegate()->AddTabAt(GURL(), -1, /*foreground=*/true);
  }
}

void LoaferSidebarPageHandler::SetTabPinned(int32_t tab_id, bool pinned) {
  const int index = IndexOfTabId(tab_id);
  if (index != TabStripModel::kNoTab) {
    tab_strip_model()->SetTabPinned(index, pinned);
  }
}

void LoaferSidebarPageHandler::MoveTab(int32_t tab_id, int32_t to_index) {
  TabStripModel* model = tab_strip_model();
  const int index = IndexOfTabId(tab_id);
  if (!model || index == TabStripModel::kNoTab) {
    return;
  }
  const int clamped =
      std::clamp(to_index, 0, model->count() - 1);
  model->MoveWebContentsAt(index, clamped, /*select_after_move=*/false);
}

void LoaferSidebarPageHandler::DropTab(int32_t tab_id,
                                       bool pinned,
                                       int32_t index_in_section) {
  // Today runs in the shared order of the windows this sidebar lists, the
  // tab staying in whichever window it lives in (LOAF-129).
  if (!pinned) {
    if (loafer::SpacesService* service = spaces()) {
      if (content::WebContents* contents = FindTab(tab_id)) {
        service->MoveInOrder(contents, index_in_section);
      }
    }
    return;
  }
  TabStripModel* model = tab_strip_model();
  int index = IndexOfTabId(tab_id);
  if (!model || index == TabStripModel::kNoTab) {
    return;
  }
  // 1. Section first. SetTabPinned moves the tab to the pinned/unpinned
  //    boundary itself, so look the index up again afterwards.
  if (model->IsTabPinned(index) != pinned) {
    model->SetTabPinned(index, pinned);
    index = IndexOfTabId(tab_id);
    if (index == TabStripModel::kNoTab) {
      return;
    }
  }
  // 2. Position within the section. Pinned tabs are the contiguous block at
  //    the front; IndexOfFirstNonPinnedTab is its size.
  const int pinned_count = model->IndexOfFirstNonPinnedTab();
  const int section_begin = pinned ? 0 : pinned_count;
  const int section_size = pinned ? pinned_count : model->count() - pinned_count;
  const int pos = std::clamp(index_in_section, 0, std::max(section_size - 1, 0));
  const int target = section_begin + pos;
  if (target != index) {
    model->MoveWebContentsAt(index, target, /*select_after_move=*/false);
  }
}

void LoaferSidebarPageHandler::ToggleReader() {
  loafer::reader::Toggle(browser_);
}

void LoaferSidebarPageHandler::PushReader() {
  TabStripModel* model = browser_ ? browser_->GetTabStripModel() : nullptr;
  const loafer::reader::State state =
      model ? loafer::reader::StateOf(model->GetActiveWebContents())
            : loafer::reader::State();
  if (reader_ == state) {
    return;
  }
  reader_ = state;
  page_->OnReader(state.offered, state.shown,
                  base::UTF16ToUTF8(loafer::shortcuts::ShortcutText(
                      IDC_LOAFER_READER_VIEW)));
}

void LoaferSidebarPageHandler::ToggleSiteControls(
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    const base::flat_map<std::string, std::string>& look) {
  BrowserWindowInterface* b = browser_;
  BrowserView* view = b ? BrowserView::GetBrowserViewForBrowser(b) : nullptr;
  if (!view || !sidebar_contents_) {
    return;
  }
  // Any page, or none: the site part only shows for a web page (the panel's
  // handler never builds page info for another), the extensions always
  // (LOAF-87).
  if (!site_controls_) {
    site_controls_ = std::make_unique<LoaferSiteControlsHost>(
        view, base::BindRepeating(
                  [](LoaferSidebarPageHandler* self, bool shown) {
                    self->page_->OnSiteControlsShown(shown);
                  },
                  // The host is ours and goes first in our destructor.
                  base::Unretained(this)));
  }
  // The search bar, from this page's coordinates to the screen's: the sidebar
  // page is drawn at 100%, so a CSS pixel is a DIP.
  const gfx::Rect page = sidebar_contents_->GetContainerBounds();
  site_controls_->Toggle(
      gfx::Rect(page.x() + x, page.y() + y, width, height), look);
}

void LoaferSidebarPageHandler::SetSearchBarBounds(int32_t x,
                                                  int32_t y,
                                                  int32_t width,
                                                  int32_t height) {
  extensions_->SetSearchBar(sidebar_contents_,
                            gfx::Rect(x, y, width, height));
  // The page is up and laid out, and the window's toolbar -- whose action
  // models the bridge reads -- with it: a list sent before might have been
  // empty for want of them.
  PushPinnedExtensions();
}

void LoaferSidebarPageHandler::PushPinnedExtensions() {
  std::vector<loafer_sidebar::mojom::PinnedExtensionPtr> list;
  for (LoaferExtensionsBridge::Action& action : extensions_->PinnedList()) {
    auto out = loafer_sidebar::mojom::PinnedExtension::New();
    out->id = std::move(action.id);
    out->name = std::move(action.name);
    out->icon = std::move(action.icon);
    out->enabled = action.enabled;
    out->has_options = action.has_options;
    list.push_back(std::move(out));
  }
  page_->OnPinnedExtensions(std::move(list), extensions_->wants_access());
}

void LoaferSidebarPageHandler::RunExtension(const std::string& id,
                                            int32_t x,
                                            int32_t y,
                                            int32_t width,
                                            int32_t height) {
  if (!sidebar_contents_) {
    return;
  }
  // From this page's coordinates to the screen's, as for the site controls.
  const gfx::Rect page = sidebar_contents_->GetContainerBounds();
  extensions_->Run(id, gfx::Rect(page.x() + x, page.y() + y, width, height),
                   ToolbarActionViewModel::InvocationSource::kToolbarButton);
}

void LoaferSidebarPageHandler::SetExtensionPinned(const std::string& id,
                                                  bool pinned) {
  extensions_->SetPinned(id, pinned);
}

void LoaferSidebarPageHandler::ManageExtension(const std::string& id) {
  extensions_->Manage(id);
}

void LoaferSidebarPageHandler::OpenExtensionOptions(const std::string& id) {
  extensions_->OpenOptions(id);
}

void LoaferSidebarPageHandler::SetPeekState(bool pointer_inside, bool hold) {
  if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser_)) {
    peek->SetPageState(pointer_inside, hold);
  }
}

void LoaferSidebarPageHandler::PeekOut() {
  // Each window's sidebar has the card: only the one last used comes out. By
  // when they were used, on purpose -- a popup has no sidebar, and the window
  // it came from is the next one.
  BrowserWindowInterface* last = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [this, &last](BrowserWindowInterface* browser) {
        if (browser->GetProfile() == browser_->GetProfile() &&
            browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {
          last = browser;
        }
        return !last;
      });
  if (last != browser_) {
    return;
  }
  if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser_)) {
    peek->PeekOut();
  }
}

void LoaferSidebarPageHandler::SetMenuOverhang(int32_t px) {
  views::View* web = SidebarView();
  if (auto* region = web ? views::AsViewClass<VerticalTabStripRegionView>(
                               web->parent())
                         : nullptr) {
    region->LoaferSetMenuOverhang(px);
  }
}

void LoaferSidebarPageHandler::SetScrollbarShown(bool shown) {
  views::View* web = SidebarView();
  if (auto* region = web ? views::AsViewClass<VerticalTabStripRegionView>(
                               web->parent())
                         : nullptr) {
    region->LoaferSetScrollbarShown(shown);
  }
}

void LoaferSidebarPageHandler::SetMenuShapes(const std::vector<int32_t>& rects,
                                             int32_t radius) {
  views::View* web = SidebarView();
  auto* region = web ? views::AsViewClass<VerticalTabStripRegionView>(
                           web->parent())
                     : nullptr;
  if (!region) {
    return;
  }
  std::vector<gfx::Rect> shapes;
  for (size_t i = 0; i + 3 < rects.size(); i += 4) {
    shapes.emplace_back(rects[i], rects[i + 1], std::max(0, rects[i + 2]),
                        std::max(0, rects[i + 3]));
  }
  region->LoaferSetMenuShapes(std::move(shapes), std::max(0, radius));
}

void LoaferSidebarPageHandler::FocusOmnibox() {
  // The URL chip opens the floating command bar, the same path as
  // Ctrl+L, so the two never drift apart.
  if (browser_) {
    chrome::ExecuteCommand(browser_, IDC_LOAFER_COMMAND_BAR);
  }
}

void LoaferSidebarPageHandler::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  // The site-controls panel is about the tab on screen; another tab, and it
  // would be about the wrong page.
  if (selection.active_tab_changed() && site_controls_) {
    site_controls_->Close();
  }
  PushTabs();
  PushReader();
  // A tab opened behind, from a link (LOAF-376): inserted, not the one on
  // screen, and with an opener -- New Tab comes to the front, and session
  // restore or a tab moved from another window has none.
  if (change.type() == TabStripModelChange::kInserted && page_) {
    for (const auto& inserted : change.GetInsert()->contents) {
      if (!inserted.tab || inserted.contents == tab_strip_model->GetActiveWebContents()) {
        continue;
      }
      const int index = tab_strip_model->GetIndexOfWebContents(inserted.contents);
      if (index == TabStripModel::kNoTab || !tab_strip_model->GetOpenerOfTabAt(index)) {
        continue;
      }
      page_->OnTabOpenedBehind(inserted.tab->GetHandle().raw_value());
      if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser_)) {
        peek->NoteTabOpenedBehind();
      }
    }
  }
}

void LoaferSidebarPageHandler::OnTabChangedAt(tabs::TabInterface* tab,
                                              TabChangeType change_type) {
  // Titles and URLs settle through loading; TabChangedAt covers them.
  PushTabs();
}

// --- spaces ----------------------------------------------------------------

void LoaferSidebarPageHandler::PushSpaces() {
  loafer::SpacesService* service = spaces();
  if (!service || !page_) {
    return;
  }
  std::vector<loafer_sidebar::mojom::SpacePtr> out;
  for (const loafer::Space* space : service->SpacesFor(window_id())) {
    const loafer::Space& s = *space;
    auto sp = loafer_sidebar::mojom::Space::New();
    sp->id = s.id;
    sp->name = s.name;
    sp->emoji = s.emoji;
    const loafer::SpaceLook shown = loafer::SpacesService::ShownLook(s);
    sp->color = shown.color;
    sp->color2 = shown.color2;
    sp->text = shown.text;
    sp->own_color = s.color;
    sp->own_color2 = s.color2;
    sp->own_text = s.text;
    sp->theme = s.theme;
    sp->look = s.look;
    sp->profile_id = s.profile_id;
    for (const loafer::SpaceFolder& f : s.folders) {
      auto fp = loafer_sidebar::mojom::Folder::New();
      fp->id = f.id;
      fp->name = f.name;
      fp->parent_id = f.parent_id;
      fp->color = f.color;
      fp->collapsed = f.collapsed;
      fp->position = f.position;
      sp->folders.push_back(std::move(fp));
    }
    for (const loafer::SpacePin& p : s.pins) {
      auto pp = loafer_sidebar::mojom::Pin::New();
      pp->id = p.id;
      pp->url = p.url;
      pp->title = p.title;
      pp->folder_id = p.folder_id;
      pp->position = p.position;
      pp->name = p.name;
      sp->pins.push_back(std::move(pp));
    }
    out.push_back(std::move(sp));
  }
  // The default first, id 0: its name and colour can be changed too.
  std::vector<loafer_sidebar::mojom::SpaceProfilePtr> profiles;
  profiles.push_back(loafer_sidebar::mojom::SpaceProfile::New(
      0, service->default_space_profile().name,
      service->default_space_profile().color));
  for (const loafer::SpaceProfile& p : service->space_profiles()) {
    profiles.push_back(
        loafer_sidebar::mojom::SpaceProfile::New(p.id, p.name, p.color));
  }
  page_->OnSpacesChanged(std::move(out), service->GetActiveSpace(window_id()),
                         service->archive_hours(),
                         service->HasWindowSpace(window_id()), private_,
                         std::move(profiles), loafer::shell::Theme(),
                         browser_->GetProfile()->GetPrefs()->GetBoolean(
                             loafer::SpacesService::kShowProfilePref));
}

void LoaferSidebarPageHandler::OnSpacesChanged() {
  PushSpaces();
  PushFavoritesIfMoved();
}

void LoaferSidebarPageHandler::OnActiveSpaceChanged(int32_t changed_window,
                                                    int32_t space_id) {
  if (changed_window == window_id()) {
    if (site_controls_) {
      site_controls_->Close();
    }
    PushSpaces();
    PushFavoritesIfMoved();
  }
}

void LoaferSidebarPageHandler::OnTabSpaceChanged(content::WebContents*) {
  PushTabs();
}

void LoaferSidebarPageHandler::OnListedTabsChanged() {
  // Any window's tabs, this one's included (its own changes also push at
  // once, from OnTabStripModelChanged). Once per run of changes: a page
  // loading sends many.
  if (push_tabs_pending_) {
    return;
  }
  push_tabs_pending_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferSidebarPageHandler::PushTabs,
                                weak_factory_.GetWeakPtr()));
}

void LoaferSidebarPageHandler::SwitchSpace(int32_t space_id) {
  if (loafer::SpacesService* service = spaces()) {
    service->SetActiveSpace(browser_, space_id);
  }
}

void LoaferSidebarPageHandler::CreateSpace(const std::string& name,
                                           const std::string& emoji,
                                           const std::string& color,
                                           const std::string& color2,
                                           const std::string& text,
                                           const std::string& theme,
                                           const std::string& look) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    const int32_t id = service->CreateSpace(name, emoji, color, color2, text);
    service->SetSpaceTheme(id, theme, look);
    service->SetActiveSpace(browser_, id);
  }
}

void LoaferSidebarPageHandler::RenameSpace(int32_t space_id,
                                           const std::string& name) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->RenameSpace(space_id, name);
  }
}

void LoaferSidebarPageHandler::SetSpaceEmoji(int32_t space_id,
                                             const std::string& emoji) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetSpaceEmoji(space_id, emoji);
  }
}

void LoaferSidebarPageHandler::SetSpaceColor(int32_t space_id,
                                             const std::string& color,
                                             const std::string& color2) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetSpaceColor(space_id, color, color2);
  }
}

void LoaferSidebarPageHandler::SetSpaceText(int32_t space_id,
                                            const std::string& text) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetSpaceText(space_id, text);
  }
}

void LoaferSidebarPageHandler::SetSpaceTheme(int32_t space_id,
                                             const std::string& theme,
                                             const std::string& look) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetSpaceTheme(space_id, theme, look);
  }
}

void LoaferSidebarPageHandler::PreviewSpaceColor(const std::string& color,
                                                 const std::string& color2,
                                                 const std::string& look,
                                                 loafer_sidebar::mojom::PatternBlendPtr
                                                     blend) {
  if (loafer::SpacesService* service = spaces()) {
    std::optional<loafer::SpacesService::PatternBlend> patterns;
    if (blend) {
      patterns = {blend->from, blend->to, blend->at};
    }
    service->PreviewWindowColor(window_id(), color, color2, look, patterns);
  }
}

void LoaferSidebarPageHandler::EndSpacePreview() {
  if (loafer::SpacesService* service = spaces()) {
    service->PreviewWindowColor(window_id(), std::string(), std::string(),
                                std::string(), std::nullopt);
  }
}

void LoaferSidebarPageHandler::DeleteSpace(int32_t space_id) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->DeleteSpace(space_id);
    PushTabs();  // tabs of the deleted space now report the default space
  }
}

void LoaferSidebarPageHandler::ReorderSpace(int32_t space_id, int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->ReorderSpace(space_id, index);
  }
}

void LoaferSidebarPageHandler::MoveTabToSpace(int32_t tab_id,
                                              int32_t space_id,
                                              bool whole_split) {
  loafer::SpacesService* service = spaces();
  content::WebContents* contents = FindTab(tab_id);
  if (!service || !contents) {
    return;
  }
  // Reopening it would lose something (LOAF-301): the page asks first.
  const loafer::SpacesService::MoveLoss loss =
      service->WhatMoveLoses(contents, space_id, whole_split);
  if (loss != loafer::SpacesService::MoveLoss::kNothing && page_) {
    page_->OnMoveAsks(tab_id, space_id, whole_split,
                      loss == loafer::SpacesService::MoveLoss::kLive);
    return;
  }
  service->MoveTabToSpace(contents, space_id, whole_split);
}

void LoaferSidebarPageHandler::MoveTabToSpaceAnyway(int32_t tab_id,
                                                    int32_t space_id,
                                                    bool whole_split) {
  loafer::SpacesService* service = spaces();
  if (content::WebContents* contents = FindTab(tab_id); service && contents) {
    service->MoveTabToSpace(contents, space_id, whole_split);
  }
}

void LoaferSidebarPageHandler::UndoReopen() {
  if (loafer::SpacesService* service = spaces()) {
    service->UndoReopen();
  }
}

void LoaferSidebarPageHandler::OnTabReopened(content::WebContents* fresh,
                                             int32_t space_id) {
  // The window the move was made in tells: its sidebar shows the undo bar.
  tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(fresh);
  if (page_ && tab && tab->GetBrowserWindowInterface() == browser_) {
    page_->OnTabReopened(tab->GetHandle().raw_value(), space_id);
  }
}

void LoaferSidebarPageHandler::CreateSpaceProfile(
    const std::string& name,
    CreateSpaceProfileCallback callback) {
  loafer::SpacesService* service = private_ ? nullptr : spaces();
  std::move(callback).Run(service ? service->CreateSpaceProfile(name) : 0);
}

void LoaferSidebarPageHandler::RenameSpaceProfile(int32_t profile_id,
                                                  const std::string& name) {
  if (loafer::SpacesService* service = private_ ? nullptr : spaces()) {
    service->RenameSpaceProfile(profile_id, name);
  }
}

void LoaferSidebarPageHandler::DeleteSpaceProfile(int32_t profile_id) {
  if (loafer::SpacesService* service = private_ ? nullptr : spaces()) {
    service->DeleteSpaceProfile(profile_id);
  }
}

void LoaferSidebarPageHandler::SetSpaceProfile(int32_t space_id,
                                               int32_t profile_id,
                                               bool reopen_now) {
  loafer::SpacesService* service = private_ ? nullptr : spaces();
  if (!service || !service->SetSpaceProfile(space_id, profile_id)) {
    return;
  }
  // Its tabs dim as unloaded ones do until each reopens (PushTabs asks
  // InOtherStorage); now, or as each is next shown.
  if (reopen_now) {
    for (tabs::TabInterface* tab : service->ListedTabs(browser_)) {
      content::WebContents* contents = tab->GetContents();
      if (service->GetTabSpace(contents) == space_id) {
        service->ReopenInItsStorage(contents);
      }
    }
  }
  PushTabs();
}

namespace {
// The split |contents| is half of, with its window's strip, or nothing.
struct SplitOf {
  raw_ptr<TabStripModel> model = nullptr;
  split_tabs::SplitTabId id;
};
std::optional<SplitOf> FindSplit(content::WebContents* contents) {
  tabs::TabInterface* tab =
      contents ? tabs::TabInterface::MaybeGetFromContents(contents) : nullptr;
  BrowserWindowInterface* window = tab ? tab->GetBrowserWindowInterface() : nullptr;
  if (!tab || !window || !tab->GetSplit()) {
    return std::nullopt;
  }
  return SplitOf{window->GetTabStripModel(), *tab->GetSplit()};
}
}  // namespace

void LoaferSidebarPageHandler::ReverseSplit(int32_t tab_id) {
  if (std::optional<SplitOf> split = FindSplit(FindTab(tab_id))) {
    split->model->ReverseTabsInSplit(split->id);
  }
}

void LoaferSidebarPageHandler::SetSplitLayout(int32_t tab_id, bool stacked) {
  std::optional<SplitOf> split = FindSplit(FindTab(tab_id));
  if (!split) {
    return;
  }
  // As Chromium's own menu does it: the new layout, halves even again.
  split->model->UpdateSplitLayout(split->id,
                                  stacked ? split_tabs::SplitTabLayout::kStacked
                                          : split_tabs::SplitTabLayout::kSideBySide);
  split->model->UpdateSplitRatio(split->id, 0.5);
}

void LoaferSidebarPageHandler::Unsplit(int32_t tab_id) {
  if (std::optional<SplitOf> split = FindSplit(FindTab(tab_id))) {
    split->model->RemoveSplit(split->id);
  }
}

void LoaferSidebarPageHandler::CreateFolder(int32_t space_id,
                                            const std::string& name,
                                            int32_t parent_id,
                                            int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->CreateFolder(space_id, name, parent_id, index);
  }
}

void LoaferSidebarPageHandler::MoveFolder(int32_t space_id,
                                          int32_t folder_id,
                                          int32_t parent_id,
                                          int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->MoveFolder(space_id, folder_id, parent_id, index);
  }
}

void LoaferSidebarPageHandler::RenameFolder(int32_t space_id,
                                            int32_t folder_id,
                                            const std::string& name) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->RenameFolder(space_id, folder_id, name);
  }
}

void LoaferSidebarPageHandler::SetFolderCollapsed(int32_t space_id,
                                                  int32_t folder_id,
                                                  bool collapsed) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetFolderCollapsed(space_id, folder_id, collapsed);
  }
}

void LoaferSidebarPageHandler::SetFolderColor(int32_t space_id,
                                              int32_t folder_id,
                                              const std::string& color) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetFolderColor(space_id, folder_id, color);
  }
}

void LoaferSidebarPageHandler::DeleteFolder(int32_t space_id,
                                            int32_t folder_id) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->DeleteFolder(space_id, folder_id);
    PushTabs();
  }
}

void LoaferSidebarPageHandler::PinTab(int32_t space_id,
                                      int32_t tab_id,
                                      int32_t folder_id,
                                      int32_t position) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (content::WebContents* contents = FindTab(tab_id)) {
    PinContents(space_id, contents, folder_id, position);
  }
}

void LoaferSidebarPageHandler::PinContents(int32_t space_id,
                                           content::WebContents* contents,
                                           int32_t folder_id,
                                           int32_t position) {
  // SpacesService's, shared with Ctrl+D (LOAF-186).
  if (loafer::SpacesService* service = spaces()) {
    service->PinTab(space_id, contents, folder_id, position);
  }
}

void LoaferSidebarPageHandler::RemovePin(int32_t space_id, int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->RemovePin(space_id, index);
  }
}

void LoaferSidebarPageHandler::UnpinToToday(int32_t space_id,
                                            int32_t index,
                                            int32_t today_index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!browser_ || !space || index < 0 ||
      index >= static_cast<int>(space->pins.size())) {
    return;
  }
  const loafer::SpacePin& pin = space->pins[index];
  content::WebContents* tab = FindPinTab(pin.id);
  if (!tab) {
    // Opened as the pin's own tab, so that once the pin goes this is just
    // what an open pin dragged out leaves -- and Undo gives the pin back
    // with this tab (the tab keeps the pin's id). In the background: the
    // page on screen stays.
    const GURL url = pin.url;  // |pin| may not outlive the insert below.
    const int32_t pin_id = pin.id;
    const std::string name = pin.name;
    if (content::WebContents* opened = chrome::AddAndReturnTabAt(
            browser_, url, -1, /*foreground=*/false)) {
      service->BindTabToPin(opened, pin_id);
      if (!name.empty()) {
        service->SetTabName(opened, name);  // the pin's name goes with it
      }
      tab = opened;
    }
  }
  service->RemovePin(space_id, index);
  // Let go over Today: where its drop slot showed (LOAF-352), as a tab
  // dragged there lands.
  if (tab && today_index >= 0) {
    service->MoveInOrder(tab, today_index);
  }
}

void LoaferSidebarPageHandler::MovePin(int32_t space_id,
                                       int32_t pin_id,
                                       int32_t folder_id,
                                       int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->MovePin(space_id, pin_id, folder_id, index);
  }
}

void LoaferSidebarPageHandler::MovePinToSpace(int32_t from_space,
                                              int32_t pin_id,
                                              int32_t to_space,
                                              int32_t folder_id,
                                              int32_t index,
                                              bool to_today) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  if (!service ||
      !service->MovePinToSpace(from_space, pin_id, to_space, folder_id,
                               index)) {
    return;
  }
  if (!to_today) {
    return;
  }
  const loafer::Space* space = service->GetSpace(to_space);
  for (size_t i = 0; space && i < space->pins.size(); ++i) {
    if (space->pins[i].id == pin_id) {
      UnpinToToday(to_space, static_cast<int32_t>(i), /*today_index=*/-1);
      return;
    }
  }
}

void LoaferSidebarPageHandler::DownloadsShown() {
  downloads_->Shown();
}

void LoaferSidebarPageHandler::RunDownloadAction(
    uint32_t id,
    loafer_sidebar::mojom::DownloadAction action) {
  downloads_->Run(id, action);
}

void LoaferSidebarPageHandler::ClearDownloads() {
  downloads_->Clear();
}

void LoaferSidebarPageHandler::DragDownload(uint32_t id) {
  downloads_->Drag(id);
}

void LoaferSidebarPageHandler::ToggleDownloads() {
  page_->ToggleDownloads();
}

void LoaferSidebarPageHandler::GetMenuKeys(GetMenuKeysCallback callback) {
  static constexpr auto kCommands =
      base::MakeFixedFlatMap<std::string_view, int>({
          {"address", IDC_LOAFER_COMMAND_BAR},
          {"newWindow", IDC_NEW_WINDOW},
          {"private", IDC_NEW_INCOGNITO_WINDOW},
          {"find", IDC_FIND},
          {"print", IDC_PRINT},
          {"savePage", IDC_SAVE_PAGE},
          {"copyLink", IDC_COPY_URL},
          {"history", IDC_SHOW_HISTORY},
          {"bookmarks", IDC_SHOW_BOOKMARK_MANAGER},
          {"clearData", IDC_CLEAR_BROWSING_DATA},
          {"taskManager", IDC_TASK_MANAGER_MAIN_MENU},
          {"devTools", IDC_DEV_TOOLS},
          {"fullscreen", IDC_FULLSCREEN},
          {"settings", IDC_OPTIONS},
          {"quit", IDC_EXIT},
      });
  base::flat_map<std::string, std::string> keys;
  for (const auto& [name, command] : kCommands) {
    keys[std::string(name)] =
        base::UTF16ToUTF8(loafer::shortcuts::ShortcutText(command));
  }
  std::move(callback).Run(keys);
}

void LoaferSidebarPageHandler::Zoom(int32_t step, ZoomCallback callback) {
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = model ? model->GetActiveWebContents() : nullptr;
  zoom::ZoomController* zoom =
      contents && !loafer::shell::IsPlaceholderTab(contents)
          ? zoom::ZoomController::FromWebContents(contents)
          : nullptr;
  if (!zoom) {
    std::move(callback).Run(0);
    return;
  }
  if (step) {
    zoom::PageZoom::Zoom(contents, step > 0 ? content::PAGE_ZOOM_IN
                                            : content::PAGE_ZOOM_OUT);
  }
  std::move(callback).Run(zoom->GetZoomPercent());
}

void LoaferSidebarPageHandler::OpenHistoryPage(const std::string& text) {
  GURL url(kLoaferHistoryURL);
  if (!text.empty()) {
    GURL::Replacements query;
    const std::string q =
        "q=" + base::EscapeQueryParamValue(text, /*use_plus=*/false);
    query.SetQueryStr(q);
    url = url.ReplaceComponents(query);
  }
  // The tab that already has it, searching |text| now, or a new one.
  NavigateParams params(browser_, url, ui::PAGE_TRANSITION_AUTO_BOOKMARK);
  params.disposition = WindowOpenDisposition::kSingletonTab;
  params.path_behavior = NavigateParams::IGNORE_AND_NAVIGATE;
  Navigate(&params);
}

void LoaferSidebarPageHandler::Highlight(const std::string& part) {
  page_->Highlight(part);
}

void LoaferSidebarPageHandler::DropLink(const GURL& url,
                                        const std::string& title,
                                        bool pin,
                                        int32_t folder_id,
                                        int32_t index) {
  if (private_ && pin) {
    return;  // a private window pins nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  // From a page, so anything: only what a link to a web page is.
  if (!service || !browser_ || !url.SchemeIsHTTPOrHTTPS()) {
    return;
  }
  const int32_t space =
      service->GetActiveSpace(browser_->GetSessionID().id());
  if (pin) {
    service->AddPin(space, url, title, folder_id, index);
    return;
  }
  // In the background, as a link opened in a new tab: the page it came
  // from stays on screen. It takes the window's space as it opens.
  if (content::WebContents* opened = chrome::AddAndReturnTabAt(
          browser_, url, -1, /*foreground=*/false)) {
    service->MoveInOrder(opened, index);
  }
}

void LoaferSidebarPageHandler::OpenPin(int32_t space_id, int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!space || !model || index < 0 ||
      index >= static_cast<int>(space->pins.size())) {
    return;
  }
  const loafer::SpacePin& pin = space->pins[index];
  // Arc semantics: the pin's tab is the one bound to it, wherever it has
  // navigated since, and switching to it keeps your place -- going back to
  // the pinned page is ResetPin. Not matched by URL: a tab opened on the
  // same site separately is not the pin's tab (LOAF-60).
  // Open in another window, it moves here (LOAF-129): a pin has one tab.
  const int bound = BringHere(FindPinTab(pin.id));
  if (bound != TabStripModel::kNoTab) {
    model->ActivateTabAt(bound);
    return;
  }
  if (model->delegate()) {
    service->SetActiveSpace(browser_, space_id);
    const GURL url = pin.url;  // |pin| may not outlive the insert below.
    const int32_t pin_id = pin.id;
    model->delegate()->AddTabAt(url, -1, /*foreground=*/true);
    if (content::WebContents* opened = model->GetActiveWebContents()) {
      service->BindTabToPin(opened, pin_id);
    }
  }
}

void LoaferSidebarPageHandler::DuplicateTab(int32_t tab_id) {
  loafer::SpacesService* service = spaces();
  // Copied in the window the tab lives in, next to it; the copy then comes
  // here, where it was asked for (LOAF-129).
  content::WebContents* source = FindTab(tab_id);
  BrowserWindowInterface* window = loafer::SpacesService::WindowOf(source);
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  const int index =
      model ? model->GetIndexOfWebContents(source) : TabStripModel::kNoTab;
  if (!browser_ || !model || index == TabStripModel::kNoTab ||
      !chrome::CanDuplicateTabAt(window, index)) {
    return;
  }
  content::WebContents* original = model->GetWebContentsAt(index);
  const bool pins_tab = service && service->GetTabPin(original) != 0;
  const std::string name = service ? service->GetTabName(original) : "";
  // Right after the original and active, with its history. Our tab data
  // isn't cloned: the copy is tagged with the window's space as it goes in,
  // bound to no pin -- an ordinary tab.
  content::WebContents* copy = chrome::DuplicateTabAt(window, index);
  if (!copy || !service) {
    return;
  }
  if (!name.empty()) {
    service->SetTabName(copy, name);
  }
  // A pin's tab's copy isn't a pin: to the end, where a new tab goes, rather
  // than wherever the pin's tab sits among the Today tabs in the strip.
  if (pins_tab) {
    service->MoveInOrder(copy, std::numeric_limits<int>::max());
  }
  if (window != browser_) {
    const int here = BringHere(copy);
    if (here != TabStripModel::kNoTab) {
      tab_strip_model()->ActivateTabAt(here);
    }
  }
}

void LoaferSidebarPageHandler::DuplicatePin(int32_t space_id, int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!browser_ || !space || !model || index < 0 ||
      index >= static_cast<int>(space->pins.size())) {
    return;
  }
  if (content::WebContents* bound = FindPinTab(space->pins[index].id)) {
    if (tabs::TabInterface* tab =
            tabs::TabInterface::MaybeGetFromContents(bound)) {
      DuplicateTab(tab->GetHandle().raw_value());
    }
    return;
  }
  // No tab: the pinned page, in a tab of its own that isn't the pin's.
  service->SetActiveSpace(browser_, space_id);
  const GURL url = space->pins[index].url;
  chrome::AddAndReturnTabAt(browser_, url, -1, /*foreground=*/true);
}

void LoaferSidebarPageHandler::UndoRemove(UndoRemoveCallback callback) {
  if (private_) {
    std::move(callback).Run(false);  // saves nothing (LOAF-140)
    return;
  }
  loafer::SpacesService* service = spaces();
  const bool ok = service && service->RestoreRemoved();
  if (ok) {
    PushTabs();  // tabs of restored pins are theirs again
  }
  std::move(callback).Run(ok);
}

BrowserView* LoaferSidebarPageHandler::browser_view() {
  return browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
}

views::View* LoaferSidebarPageHandler::SidebarView() {
  // The web view in the browser view that shows this page.
  std::vector<views::View*> todo;
  if (BrowserView* view = browser_view()) {
    todo.push_back(view);
  }
  while (!todo.empty()) {
    views::View* v = todo.back();
    todo.pop_back();
    if (auto* web = views::AsViewClass<views::WebView>(v);
        web && web->web_contents() == sidebar_contents_) {
      return web;
    }
    for (views::View* child : v->children()) {
      todo.push_back(child);
    }
  }
  return nullptr;
}

std::optional<gfx::Point> LoaferSidebarPageHandler::ToBrowserView(
    const gfx::Point& page_point) {
  // Through the views: the page's native window isn't in the browser
  // window's tree of windows, and converting through it moved nothing -- the
  // page's origin came out at the window's.
  BrowserView* view = browser_view();
  views::View* page = SidebarView();
  if (!view || !page) {
    return std::nullopt;
  }
  gfx::Point p = page_point;
  views::View::ConvertPointToTarget(page, view, &p);
  return p;
}

void LoaferSidebarPageHandler::CaptureDragRow(int32_t x,
                                              int32_t y,
                                              int32_t width,
                                              int32_t height,
                                              uint32_t card,
                                              int32_t radius,
                                              CaptureDragRowCallback callback) {
  content::RenderWidgetHostView* page =
      sidebar_contents_ ? sidebar_contents_->GetRenderWidgetHostView()
                        : nullptr;
  BrowserView* view = browser_view();
  const std::optional<gfx::Point> origin = ToBrowserView({0, 0});
  if (!page || !view || !origin || width <= 0 || height <= 0) {
    std::move(callback).Run(false, 0, 0, 0, 0);
    return;
  }
  // The window -- the browser view -- in this page's coordinates.
  const gfx::Rect window(-origin->x(), -origin->y(), view->width(),
                         view->height());
  // Taken on the press, before a drag hides the row: favicon and title as
  // drawn, over whatever the page paints behind the row -- nothing docked,
  // the peek's card in the space's colour while peeking. The ghost lays it
  // on its own card and clips it to the card's corners (LOAF-511).
  page->CopyFromSurface(
      gfx::Rect(x, y, width, height), gfx::Size(), base::Seconds(1),
      base::BindPostTaskToCurrentDefault(base::BindOnce(
          [](base::WeakPtr<LoaferSidebarPageHandler> self, int width,
             SkColor card, int radius, gfx::Rect window,
             CaptureDragRowCallback callback,
             const content::CopyFromSurfaceResult& result) {
            BrowserView* view = self ? self->browser_view() : nullptr;
            if (!view || !result.has_value() ||
                result->bitmap.drawsNothing()) {
              std::move(callback).Run(false, 0, 0, 0, 0);
              return;
            }
            const float scale =
                static_cast<float>(result->bitmap.width()) / width;
            const gfx::ImageSkia row =
                gfx::ImageSkia::CreateFromBitmap(result->bitmap, scale);
            LoaferDragGhostView::For(view)->SetContent(row, card, radius);
            // Kept for the drag image, should the drag leave the window.
            self->drag_row_ = row;
            self->drag_card_ = card;
            self->drag_radius_ = radius;
            std::move(callback).Run(true, window.x(), window.y(),
                                    window.width(), window.height());
          },
          weak_factory_.GetWeakPtr(), width, static_cast<SkColor>(card),
          radius, window, std::move(callback))));
}

void LoaferSidebarPageHandler::DragGhostMoved(int32_t x,
                                              int32_t y,
                                              bool visible) {
  const std::optional<gfx::Point> p = ToBrowserView({x, y});
  if (p) {
    LoaferDragGhostView::For(browser_view())->Place(*p, visible);
  }
}

void LoaferSidebarPageHandler::DragGhostEnded() {
#if BUILDFLAG(IS_WIN)
  if (drag_window_) {
    return;  // it lets go of the ghost here once it's on the screen itself
  }
#endif
  if (BrowserView* view = browser_view()) {
    for (views::View* child : view->children()) {
      if (views::IsViewClass<LoaferDragGhostView>(child)) {
        static_cast<LoaferDragGhostView*>(child)->Clear();
      }
    }
  }
}


void LoaferSidebarPageHandler::BroadcastTabDrag(bool active) {
  for (LoaferSidebarPageHandler* sidebar : Sidebars()) {
    sidebar->page_->OnTabDragChanged(active);
    sidebar->ShowDropCatcher(active);
  }
}

bool LoaferSidebarPageHandler::BeginTabDrag(content::WebContents* contents,
                                            int32_t space_id,
                                            int32_t pin_index,
                                            const gfx::Vector2d& grab) {
  TabDrag drag;
  if (contents) {
    drag.contents = contents->GetWeakPtr();
  }
  if (pin_index >= 0) {
    loafer::SpacesService* service = spaces();
    const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
    if (!space || pin_index >= static_cast<int>(space->pins.size())) {
      return false;
    }
    drag.space_id = space_id;
    drag.pin_id = space->pins[pin_index].id;
    drag.url = space->pins[pin_index].url;
  }
  CurrentTabDrag() = std::move(drag);
  BroadcastTabDrag(true);
  if (!HasOsDrag()) {
    return false;  // the page's own drag goes on; EndTabDrag() ends it
  }
  // Started once this call has answered: the drag runs a nested loop until
  // the drop, and the page is waiting to hand its drag over.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&LoaferSidebarPageHandler::RunOsDrag,
                                weak_factory_.GetWeakPtr(), grab));
  return true;
}

void LoaferSidebarPageHandler::RunOsDrag(const gfx::Vector2d& grab) {
  BrowserView* view = browser_view();
  aura::Window* native = view && view->GetWidget()
                             ? view->GetWidget()->GetNativeWindow()
                             : nullptr;
  aura::Window* root = native ? native->GetRootWindow() : nullptr;
  aura::client::DragDropClient* client =
      root ? aura::client::GetDragDropClient(root) : nullptr;
  if (!client) {
    EndTabDrag();
    return;
  }
  // The row as it was grabbed, on its card: what follows the pointer, held
  // where it was taken. The data is only a marker, in a format of our own:
  // web pages see nothing to take, and other apps nothing they know.
  auto data = std::make_unique<ui::OSExchangeData>();
  data->SetPickledData(LoaferTabFormat(), base::Pickle());
  // As far lifted as the ghost over the window is now (LOAF-351), and
  // lifting on where the picture can change (Wayland).
  const LoaferGhostMotion& motion = LoaferDragGhostView::For(view)->motion();
#if BUILDFLAG(IS_WIN)
  // Windows' drag gets no picture: Loafer shows its own card (LOAF-683).
  if (!drag_row_.isNull()) {
    drag_window_ = std::make_unique<LoaferDragGhostWindow>(
        view, drag_row_, drag_card_, drag_radius_, motion, grab);
  }
#else
  const float scale = view->GetWidget()->GetCompositor()
                          ? view->GetWidget()->GetCompositor()->device_scale_factor()
                          : 1.0f;
  const gfx::Vector2d offset =
      grab + gfx::Vector2d(LoaferDragGhostView::kShadowRoom,
                           LoaferDragGhostView::kShadowRoom);
  const gfx::ImageSkia image = LoaferDragGhostView::Compose(
      drag_row_, drag_card_, drag_radius_, scale, motion.lift());
  if (!image.isNull()) {
    data->provider().SetDragImage(image, offset);
    if (motion.lift() < 1 && OsDragGhost::Supported()) {
      os_drag_ghost_ = std::make_unique<OsDragGhost>(
          client, motion, drag_row_, drag_card_, drag_radius_, scale, offset);
    }
  }
  DragGhostEnded();
#endif
  auto alive = weak_factory_.GetWeakPtr();
  const gfx::Point at = display::Screen::Get()->GetCursorScreenPoint();
  {
    // Chromium's tasks keep running inside the drag's loop, as they do in
    // every drag of Chromium's own (Widget::RunDragDropLoop, a page's drag,
    // a bookmark's). On Windows that loop is OLE's DoDragDrop, a native one
    // that otherwise runs none (LOAF-508): nothing repainted while a tab was
    // dragged -- the row stuck at the sidebar's edge, no split target -- and
    // the sidebar's own drop answer only came after the drop, which Windows
    // had then ended on nothing, so a tab brought back to the sidebar tore
    // out into a new window. Wayland's and X11's loops are Chromium's own
    // RunLoops, which never needed it.
    base::CurrentThread::ScopedAllowApplicationTasksInNativeNestedLoop allow;
    client->StartDragAndDrop(std::move(data), root, native, at,
                             ui::DragDropTypes::DRAG_MOVE,
                             ui::mojom::DragEventSource::kMouse);
  }
  if (!alive) {
    return;
  }
#if BUILDFLAG(IS_WIN)
  drag_window_.reset();
  // Ended with the button still down: Esc. The tab stays where it was; let go
  // outside every window reads the same to Chromium, and tears out.
  if (::GetAsyncKeyState(::GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON
                                                           : VK_LBUTTON) &
          0x8000 &&
      CurrentTabDrag()) {
    CurrentTabDrag()->landed = true;
  }
#endif
  os_drag_ghost_.reset();
  // Not settled yet: the drag here ends as soon as the drop is done at the
  // window level, before the sidebar it fell on has had its drop event --
  // which then found the drag gone and did nothing (seen in a test: the slot
  // showed, the tab never landed). So the drag stays on a moment longer for
  // that sidebar to take it, and only then is it a drop onto nothing.
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&LoaferSidebarPageHandler::FinishOsDrag,
                     weak_factory_.GetWeakPtr()),
      kDropSettle);
}

void LoaferSidebarPageHandler::FinishOsDrag() {
  std::optional<TabDrag> drag = std::move(CurrentTabDrag());
  CurrentTabDrag().reset();
  BroadcastTabDrag(false);
  // Taken by a sidebar, or let go over a window's page (the catcher): done.
  // Nothing took it, so it was let go outside every Loafer window: it tears
  // out. (Asking the platform where the pointer was doesn't work: for this
  // kind of drag Wayland's "window under the pointer" stays the one the drag
  // began in.)
  if (!drag || drag->accepted || drag->landed) {
    return;
  }
  TearOut(drag->contents.get(), drag->contents ? 0 : drag->space_id,
          drag->contents ? 0 : drag->pin_id, drag->url);
}

void LoaferSidebarPageHandler::ShowDropCatcher(bool show) {
  if (!show) {
    if (drop_catcher_) {
      drop_catcher_->Hide();
    }
    HideSplitDrop();
    return;
  }
  BrowserView* view = browser_view();
  if (!view || !view->GetWidget()) {
    return;
  }
  if (!drop_catcher_) {
    drop_catcher_ = std::make_unique<views::Widget>();
    views::Widget::InitParams params(
        views::Widget::InitParams::CLIENT_OWNS_WIDGET,
        views::Widget::InitParams::TYPE_CONTROL);
    params.parent = view->GetWidget()->GetNativeView();
    params.opacity = views::Widget::InitParams::WindowOpacity::kTranslucent;
    params.activatable = views::Widget::InitParams::Activatable::kNo;
    params.name = "LoaferPageDropCatcher";
    drop_catcher_->Init(std::move(params));
    drop_catcher_->SetContentsView(
        std::make_unique<PageDropCatcher>(weak_factory_.GetWeakPtr()));
  }
  // Everything right of the sidebar: the page and its margins. The sidebar
  // itself is left to its page, which takes drops of its own.
  gfx::Rect bounds = view->GetLocalBounds();
  if (views::View* sidebar = SidebarView(); sidebar && sidebar->GetVisible()) {
    gfx::Rect r = sidebar->GetLocalBounds();
    r = views::View::ConvertRectToTarget(sidebar, view, r);
    bounds.Inset(gfx::Insets::TLBR(0, std::max(0, r.right()), 0, 0));
  }
  bounds = view->ConvertRectToWidget(bounds);
  drop_catcher_->SetBounds(bounds);
  drop_catcher_->ShowInactive();
  drop_catcher_->StackAtTop();
}

void LoaferSidebarPageHandler::StartTabDrag(int32_t tab_id,
                                            int32_t grab_x,
                                            int32_t grab_y,
                                            StartTabDragCallback callback) {
  content::WebContents* contents = FindTab(tab_id);
  if (!contents) {
    std::move(callback).Run(false);
    return;
  }
  std::move(callback).Run(BeginTabDrag(contents, 0, -1, {grab_x, grab_y}));
}

void LoaferSidebarPageHandler::StartPinDrag(int32_t space_id,
                                            int32_t index,
                                            int32_t grab_x,
                                            int32_t grab_y,
                                            StartPinDragCallback callback) {
  loafer::SpacesService* service = spaces();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!space || index < 0 || index >= static_cast<int>(space->pins.size())) {
    std::move(callback).Run(false);
    return;
  }
  // An open pin's tab is dragged as that tab; a closed pin as its page.
  content::WebContents* contents = FindPinTab(space->pins[index].id);
  std::move(callback).Run(
      BeginTabDrag(contents, space_id, index, {grab_x, grab_y}));
}

void LoaferSidebarPageHandler::EndTabDrag() {
  if (CurrentTabDrag()) {
    CurrentTabDrag().reset();
    BroadcastTabDrag(false);
  }
}

void LoaferSidebarPageHandler::DragOverPage(int32_t x,
                                            int32_t y,
                                            DragOverPageCallback callback) {
  std::optional<gfx::Point> p = ToBrowserView({x, y});
  if (p && browser_view()) {
    views::View::ConvertPointToScreen(browser_view(), &*p);
  }
  std::move(callback).Run(p && UpdateSplitDrop(*p));
}

void LoaferSidebarPageHandler::DropOnPage() {
  DropSplit();
}

namespace {
using DropSide = MultiContentsDropTargetView::DropSide;

// The edge of |mcv| a drag at |p| (its coordinates) is near, as Chromium's
// controller finds it for a tab dragged from the strip -- the same entry
// widths, the bottom for a stacked split -- without its show delay: the
// sidebar's drag is a deliberate one. None away from the edges.
std::optional<DropSide> SplitDropSideAt(MultiContentsView* mcv,
                                        const gfx::Point& p) {
  if (!mcv->GetLocalBounds().Contains(p)) {
    return std::nullopt;
  }
  using State = MultiContentsDropTargetView::DropTargetState;
  using Type = MultiContentsDropTargetView::DragType;
  const int entry_width = MultiContentsDropTargetView::GetMaxSize(
      mcv->width(), State::kFull, Type::kTab);
  const int entry_height = MultiContentsDropTargetView::GetMaxSize(
      mcv->height(), State::kFull, Type::kTab);
  MultiContentsDropTargetView* target = mcv->loafer_drop_target_view();
  // M159 launched horizontal splits: the bottom is always a drop side.
  const bool bottom_zone = p.y() >= mcv->height() - entry_height;
  // Showing at the bottom already: the corners stay the bottom's.
  if (bottom_zone && target->IsVisibleAndNotClosing() &&
      target->side() == DropSide::BOTTOM) {
    return DropSide::BOTTOM;
  }
  const bool rtl = base::i18n::IsRTL();
  if (p.x() <= entry_width) {
    return rtl ? DropSide::END : DropSide::START;
  }
  if (p.x() >= mcv->width() - entry_width) {
    return rtl ? DropSide::START : DropSide::END;
  }
  if (bottom_zone) {
    return DropSide::BOTTOM;
  }
  return std::nullopt;
}
}  // namespace

bool LoaferSidebarPageHandler::UpdateSplitDrop(const gfx::Point& screen_point) {
  BrowserView* view = browser_view();
  MultiContentsView* mcv = view ? view->multi_contents_view() : nullptr;
  loafer::SpacesService* service = spaces();
  const std::optional<TabDrag>& drag = CurrentTabDrag();
  if (!mcv || !service || !drag || !mcv->IsDragAndDropEnabled()) {
    HideSplitDrop();
    return false;
  }
  if (mcv->IsInSplitView()) {
    return UpdateReplaceDrop(screen_point);
  }
  // What joins the page on screen: the dragged tab, or a closed pin's page,
  // opened as its tab on the drop -- only in the space on screen, as a pin's
  // tab lives in its pin's.
  TabStripModel* model = tab_strip_model();
  content::WebContents* active = model ? model->GetActiveWebContents() : nullptr;
  bool can = false;
  if (drag->contents) {
    can = service->CanSplitWith(browser_, drag->contents.get());
  } else if (drag->pin_id && active &&
             !loafer::shell::IsPlaceholderTab(active)) {
    tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(active);
    can = tab && !tab->IsSplit() &&
          service->GetTabSpace(active) == drag->space_id;
  }
  gfx::Point p = screen_point;
  views::View::ConvertPointFromScreen(mcv, &p);
  const std::optional<DropSide> side =
      can ? SplitDropSideAt(mcv, p) : std::nullopt;
  MultiContentsDropTargetView* target = mcv->loafer_drop_target_view();
  if (!side) {
    HideSplitDrop();
    return false;
  }
  if (!target->IsVisibleAndNotClosing() || target->side() != side) {
    target->Show(*side, MultiContentsDropTargetView::DropTargetState::kFull,
                 MultiContentsDropTargetView::DragType::kTab);
  }
  return true;
}

bool LoaferSidebarPageHandler::UpdateReplaceDrop(const gfx::Point& screen_point) {
  // A split on screen: a tab dropped on one half takes its place (LOAF-114).
  // The half under the pointer, and whether the dragged tab or closed pin
  // may go there: not a half of this split or of any other, not the empty
  // window's, a pin's only in its own space.
  BrowserView* view = browser_view();
  MultiContentsView* mcv = view->multi_contents_view();
  loafer::SpacesService* service = spaces();
  const std::optional<TabDrag>& drag = CurrentTabDrag();
  TabStripModel* model = tab_strip_model();
  content::WebContents* active = model ? model->GetActiveWebContents() : nullptr;
  bool can = false;
  if (drag->contents && active) {
    content::WebContents* join = drag->contents.get();
    tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(join);
    BrowserWindowInterface* from = loafer::SpacesService::WindowOf(join);
    can = tab && !tab->IsSplit() && !loafer::shell::IsPlaceholderTab(join) &&
          from && from->GetProfile() == browser_->GetProfile() &&
          (from == browser_ || service->IsSharedWindow(browser_)) &&
          (!service->GetTabPin(join) ||
           service->GetTabSpace(join) == service->GetTabSpace(active));
  } else if (drag->pin_id && active) {
    can = service->GetTabSpace(active) == drag->space_id;
  }
  content::WebContents* half = nullptr;
  gfx::Rect half_bounds;
  if (can) {
    for (ContentsContainerView* container : mcv->contents_container_views()) {
      if (!container->GetVisible()) {
        continue;
      }
      gfx::Point p = screen_point;
      views::View::ConvertPointFromScreen(container, &p);
      if (container->GetLocalBounds().Contains(p)) {
        half = container->contents_view()->web_contents();
        half_bounds = container->GetBoundsInScreen();
        break;
      }
    }
  }
  auto* catcher = drop_catcher_ ? static_cast<PageDropCatcher*>(
                                      drop_catcher_->GetContentsView())
                                : nullptr;
  if (!half || !catcher) {
    HideSplitDrop();
    return false;
  }
  replace_half_ = half->GetWeakPtr();
  catcher->SetHighlight(half_bounds);
  return true;
}

void LoaferSidebarPageHandler::HideSplitDrop() {
  BrowserView* view = browser_view();
  MultiContentsView* mcv = view ? view->multi_contents_view() : nullptr;
  if (mcv && mcv->loafer_drop_target_view()->IsVisibleAndNotClosing()) {
    mcv->loafer_drop_target_view()->Hide();
  }
  replace_half_.reset();
  if (drop_catcher_) {
    static_cast<PageDropCatcher*>(drop_catcher_->GetContentsView())
        ->SetHighlight(std::nullopt);
  }
}

content::WebContents* LoaferSidebarPageHandler::DraggedTabHereForSplit() {
  std::optional<TabDrag>& drag = CurrentTabDrag();
  TabStripModel* model = tab_strip_model();
  loafer::SpacesService* service = spaces();
  if (!drag || !model || !service) {
    return nullptr;
  }
  content::WebContents* join = drag->contents.get();
  if (!join && drag->pin_id && model->delegate()) {
    // A closed pin: its page opens here as its tab, to go into the split.
    const int before = model->count();
    model->delegate()->AddTabAt(drag->url, -1, /*foreground=*/false);
    if (model->count() > before) {
      join = model->GetWebContentsAt(model->count() - 1);
      service->BindTabToPin(join, drag->pin_id);
    }
  }
  return join;
}

bool LoaferSidebarPageHandler::DropReplace() {
  // The half it replaces goes back to a plain tab, beside the split; the
  // dropped tab takes its side, and the split keeps its layout and ratio.
  content::WebContents* replaced = replace_half_.get();
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  std::optional<TabDrag>& drag = CurrentTabDrag();
  HideSplitDrop();
  tabs::TabInterface* tab =
      replaced ? tabs::TabInterface::MaybeGetFromContents(replaced) : nullptr;
  if (!tab || !tab->IsSplit() || !service || !model || !drag ||
      tab->GetBrowserWindowInterface() != browser_) {
    return false;
  }
  const split_tabs::SplitTabId split = *tab->GetSplit();
  const split_tabs::SplitTabData* data = model->GetSplitData(split);
  if (!data) {
    return false;
  }
  const std::vector<tabs::TabInterface*> halves = data->ListTabs();
  const bool replaced_first = halves.front() == tab;
  tabs::TabInterface* other = replaced_first ? halves.back() : halves.front();
  const split_tabs::SplitTabLayout layout = data->visual_data()->split_layout();
  const double ratio = data->visual_data()->split_ratio();
  content::WebContents* join = DraggedTabHereForSplit();
  if (!join || join == replaced || join == other->GetContents()) {
    return false;
  }
  model->RemoveSplit(split);
  model->ActivateTabAt(model->GetIndexOfTab(other));
  if (!service->SplitTabs(browser_, other->GetContents(), join, replaced_first,
                          layout,
                          split_tabs::SplitTabCreatedSource::kDragAndDropTab,
                          ratio)) {
    return false;
  }
  drag->accepted = true;
  return true;
}

bool LoaferSidebarPageHandler::DropSplit() {
  BrowserView* view = browser_view();
  MultiContentsView* mcv = view ? view->multi_contents_view() : nullptr;
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  std::optional<TabDrag>& drag = CurrentTabDrag();
  if (replace_half_) {
    return DropReplace();
  }
  if (!mcv || !service || !model || !drag ||
      !mcv->loafer_drop_target_view()->IsVisibleAndNotClosing()) {
    return false;
  }
  const std::optional<DropSide> side = mcv->loafer_drop_target_view()->side();
  mcv->loafer_drop_target_view()->Hide(/*suppress_animation=*/true);
  content::WebContents* stay = model->GetActiveWebContents();
  if (!side || !stay) {
    return false;
  }
  content::WebContents* join = DraggedTabHereForSplit();
  if (!join) {
    return false;
  }
  const bool stacked = *side == DropSide::BOTTOM;
  const bool join_first = *side == DropSide::START;
  if (!service->SplitTabs(browser_, stay, join, join_first,
                          stacked ? split_tabs::SplitTabLayout::kStacked
                                  : split_tabs::SplitTabLayout::kSideBySide,
                          split_tabs::SplitTabCreatedSource::kDragAndDropTab)) {
    return false;
  }
  // Taken: not also a drop onto a sidebar, or outside every window.
  drag->accepted = true;
  return true;
}

void LoaferSidebarPageHandler::TearOutTab(int32_t tab_id) {
  if (DragTaken()) {
    return;
  }
  if (content::WebContents* contents = FindTab(tab_id)) {
    TearOut(contents, 0, 0, GURL());
  }
}

void LoaferSidebarPageHandler::TearOutPin(int32_t space_id, int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (DragTaken()) {
    return;
  }
  loafer::SpacesService* service = spaces();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!space || index < 0 || index >= static_cast<int>(space->pins.size())) {
    return;
  }
  TearOut(FindPinTab(space->pins[index].id), space_id, space->pins[index].id,
          space->pins[index].url);
}

void LoaferSidebarPageHandler::TearOut(content::WebContents* contents,
                                       int32_t space_id,
                                       int32_t pin_id,
                                       const GURL& url) {
  loafer::SpacesService* service = spaces();
  if (!browser_ || !service) {
    return;
  }
  if (contents) {
    tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
    BrowserWindowInterface* from = tab ? tab->GetBrowserWindowInterface() : nullptr;
    const int at = from ? from->GetTabStripModel()->GetIndexOfWebContents(contents)
                        : TabStripModel::kNoTab;
    // Not chrome::CanMoveTabsToNewWindow's rule, which keeps a window's last
    // tab: here the window stays anyway, on the empty window (LOAF-43). The
    // tab keeps its page, its history, its name and its pin, and joins the
    // new window's own space.
    if (at == TabStripModel::kNoTab) {
      return;
    }
    if (BrowserWindowInterface* window = NewBreakoutWindow()) {
      chrome::MoveTabsToExistingWindow(from, window, {at});
    }
    return;
  }
  if (!pin_id || !url.is_valid()) {
    return;
  }
  // A closed pin: its page in the new window. The pin stays here, in its
  // space; there the page is an ordinary tab.
  BrowserWindowInterface* window = NewBreakoutWindow();
  if (!window) {
    return;
  }
  chrome::AddAndReturnTabAt(window, url, -1, /*foreground=*/true);
  window->GetWindow()->Show();
}

BrowserWindowInterface* LoaferSidebarPageHandler::NewBreakoutWindow() {
  loafer::SpacesService* service = spaces();
  if (!browser_ || !service) {
    return nullptr;
  }
  // A bare window with one space of its own, "New window" (LOAF-124), left
  // out of the session: a restart brings back only the windows with the
  // saved spaces. Nor does opening it restore a session, as a first window
  // may.
  BrowserWindowCreateParams params(browser_->GetProfile(),
                                   /*from_user_gesture=*/true);
  params.omit_from_session_restore = true;
  params.should_trigger_session_restore = false;
  BrowserWindowInterface* window = CreateBrowserWindow(std::move(params));
  if (window) {
    service->CreateWindowSpace(window);
  }
  return window;
}

void LoaferSidebarPageHandler::AcceptDraggedTab(
    int32_t index,
    AcceptDraggedTabCallback callback) {
  std::optional<TabDrag>& drag = CurrentTabDrag();
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  if (!drag || !service || !model || !browser_) {
    std::move(callback).Run(false);
    return;
  }
  const int32_t space = service->GetActiveSpace(window_id());
  content::WebContents* contents = BringDraggedTabHere();
  // A pin dropped among this space's own tabs is unpinned there, as a pin
  // dragged into Today in its own sidebar is (LOAF-121): its tab stays, now a
  // Today tab. Into another space it goes as an ordinary tab anyway -- a
  // pin's tab counts only in its pin's space.
  if (drag->pin_id && drag->space_id == space && contents) {
    if (const loafer::Space* s = service->GetSpace(space)) {
      for (size_t i = 0; i < s->pins.size(); ++i) {
        if (s->pins[i].id == drag->pin_id) {
          service->BindTabToPin(contents, drag->pin_id);  // Undo re-binds it
          service->RemovePin(space, static_cast<int>(i));
          break;
        }
      }
    }
  }
  const int now = contents ? model->GetIndexOfWebContents(contents)
                           : TabStripModel::kNoTab;
  if (now == TabStripModel::kNoTab) {
    std::move(callback).Run(false);
    return;
  }
  drag->accepted = true;
  // Into the space on screen here. From a space on another profile the tab
  // reopens, the original out of the window for Undo: the fresh one is
  // placed and shown (LOAF-515), where the original's missing index
  // crashed the browser.
  if (service->GetTabSpace(contents) != space) {
    contents = service->MoveTabToSpace(contents, space);
    if (!contents ||
        model->GetIndexOfWebContents(contents) == TabStripModel::kNoTab) {
      std::move(callback).Run(true);
      return;
    }
  }
  // |index| among this space's Today tabs as this sidebar lists them.
  service->MoveInOrder(contents, index < 0 ? std::numeric_limits<int>::max()
                                           : index);
  model->ActivateTabAt(model->GetIndexOfWebContents(contents));
  std::move(callback).Run(true);
}

bool LoaferSidebarPageHandler::DragTaken() {
  // Let go outside the window with no desktop drag (headless), after another
  // window's sidebar took the drop: that was the drop, not a tear-out. A
  // closed pin was opened in a second window as well.
  const std::optional<TabDrag>& drag = CurrentTabDrag();
  return drag && drag->accepted;
}

content::WebContents* LoaferSidebarPageHandler::BringDraggedTabHere() {
  std::optional<TabDrag>& drag = CurrentTabDrag();
  if (!drag || !browser_) {
    return nullptr;
  }
  content::WebContents* contents = drag->contents.get();
  // A tab moves only between windows of one profile (LOAF-140): a private
  // window's tab never enters a normal window, nor a normal one a private
  // window -- a tab can't change profile, and its data would go with it.
  if (contents && contents->GetBrowserContext() != browser_->GetProfile()) {
    return nullptr;
  }
  if (contents) {
    // Dragged away on purpose: the window it leaves goes on to its next tab,
    // with no picture of it left behind.
    if (loafer::SpacesService* service = spaces()) {
      service->PullTab(contents, browser_, /*leave_picture=*/false);
    }
  } else if (drag->pin_id && drag->url.is_valid()) {
    // A closed pin: its page, here.
    contents = chrome::AddAndReturnTabAt(browser_, drag->url, -1, true);
  }
  return contents;
}

void LoaferSidebarPageHandler::AcceptDraggedTabAsPin(
    int32_t folder_id,
    int32_t index,
    AcceptDraggedTabAsPinCallback callback) {
  if (private_) {
    std::move(callback).Run(false);  // saves nothing (LOAF-140)
    return;
  }
  std::optional<TabDrag>& drag = CurrentTabDrag();
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  if (!drag || !service || !model || !browser_) {
    std::move(callback).Run(false);
    return;
  }
  const int32_t space = service->GetActiveSpace(window_id());
  // The drag's own pin, back in its own space -- dragged out of its window
  // and back, or into another window showing the space: it moves there, as
  // a pin dragged inside the window does. Its open tab comes along.
  if (const loafer::SpacePin* pin =
          drag->pin_id && drag->space_id == space
              ? service->FindPin(space, drag->pin_id)
              : nullptr) {
    // The sidebar counts the pin where it stands; the service without it.
    int at = index;
    if (at >= 0 && pin->folder_id == folder_id && at > pin->position) {
      at--;
    }
    const int32_t pin_id = drag->pin_id;
    // Only an open pin's tab: a closed pin stays closed, as it does when
    // moved inside the window.
    content::WebContents* contents =
        drag->contents ? BringDraggedTabHere() : nullptr;
    drag->accepted = true;
    service->MovePin(space, pin_id, folder_id, at);
    const int now = contents ? model->GetIndexOfWebContents(contents)
                             : TabStripModel::kNoTab;
    if (now != TabStripModel::kNoTab && drag->contents) {
      model->ActivateTabAt(now);
    }
    std::move(callback).Run(true);
    return;
  }
  content::WebContents* contents = BringDraggedTabHere();
  const int now = contents ? model->GetIndexOfWebContents(contents)
                           : TabStripModel::kNoTab;
  if (now == TabStripModel::kNoTab) {
    std::move(callback).Run(false);
    return;
  }
  drag->accepted = true;
  // From a space on another profile it reopens: the fresh tab is the one
  // pinned and shown (LOAF-515).
  if (service->GetTabSpace(contents) != space) {
    contents = service->MoveTabToSpace(contents, space);
    if (!contents ||
        model->GetIndexOfWebContents(contents) == TabStripModel::kNoTab) {
      std::move(callback).Run(true);
      return;
    }
  }
  // A pin from another space: its original stays where it was, and this is
  // a new one -- with the name the user gave it, if any.
  std::string pin_name;
  if (const loafer::SpacePin* from =
          drag->pin_id ? service->FindPin(drag->space_id, drag->pin_id)
                       : nullptr) {
    pin_name = from->name;
  }
  PinContents(space, contents, folder_id, index);
  if (const int32_t pinned = service->GetTabPin(contents);
      pinned && !pin_name.empty()) {
    const loafer::SpacePin* pin = service->FindPin(space, pinned);
    if (pin && pin->name.empty()) {
      service->RenamePin(space, pinned, pin_name);
    }
  }
  model->ActivateTabAt(model->GetIndexOfWebContents(contents));
  std::move(callback).Run(true);
}

void LoaferSidebarPageHandler::ResetPin(int32_t space_id, int32_t index) {
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!space || !model || index < 0 ||
      index >= static_cast<int>(space->pins.size())) {
    return;
  }
  const int bound = BringHere(FindPinTab(space->pins[index].id));
  if (bound == TabStripModel::kNoTab) {
    OpenPin(space_id, index);
    return;
  }
  model->GetWebContentsAt(bound)->GetController().LoadURL(
      space->pins[index].url, content::Referrer(),
      ui::PAGE_TRANSITION_AUTO_BOOKMARK, std::string());
  model->ActivateTabAt(bound);
}

void LoaferSidebarPageHandler::SeparatePin(int32_t space_id, int32_t index) {
  loafer::SpacesService* service = spaces();
  const loafer::Space* space = service ? service->GetSpace(space_id) : nullptr;
  if (!browser_ || !space || index < 0 ||
      index >= static_cast<int>(space->pins.size())) {
    return;
  }
  // Read before the copy goes in: that can change the space's pins' storage.
  const GURL url = space->pins[index].url;
  content::WebContents* bound = FindPinTab(space->pins[index].id);
  tabs::TabInterface* tab =
      bound ? tabs::TabInterface::MaybeGetFromContents(bound) : nullptr;
  if (!tab) {
    return;
  }
  // The copy as Duplicate makes it: its history, active, at the end. Only
  // once it's there does the pin's tab leave the page: never lose it.
  const size_t before = service->ListedTabs(browser_).size();
  DuplicateTab(tab->GetHandle().raw_value());
  if (service->ListedTabs(browser_).size() <= before) {
    return;
  }
  bound->GetController().LoadURL(url, content::Referrer(),
                                 ui::PAGE_TRANSITION_AUTO_BOOKMARK,
                                 std::string());
}

void LoaferSidebarPageHandler::SetPinUrl(int32_t space_id,
                                         int32_t pin_id,
                                         const std::string& text,
                                         SetPinUrlCallback callback) {
  if (private_) {
    std::move(callback).Run(false);
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  const loafer::SpacePin* pin =
      service ? service->FindPin(space_id, pin_id) : nullptr;
  if (!pin || !model) {
    std::move(callback).Run(false);
    return;
  }
  // As the address bar takes it: "example.com" is https://example.com/, and
  // the product scheme the user sees is the chrome:// that loads.
  std::string typed(base::TrimWhitespaceASCII(text, base::TRIM_ALL));
  const std::string product =
      std::string(url_formatter::kProductInternalScheme) + "://";
  if (typed.starts_with(product)) {
    typed = std::string(url_formatter::kChromeInternalScheme) + "://" +
            typed.substr(product.size());
  }
  const GURL url = url_formatter::FixupURL(typed);
  if (typed.empty() || !url.is_valid() || url.SchemeIs("javascript") ||
      url.SchemeIs("data")) {
    std::move(callback).Run(false);
    return;
  }
  const GURL old_url = pin->url;
  if (!service->SetPinUrl(space_id, pin_id, url)) {
    std::move(callback).Run(false);
    return;
  }
  // The pin's tab follows if it was still on the old pinned page; browsed
  // elsewhere, it stays, and "Back to the pinned page" now goes to |url|.
  if (content::WebContents* contents = FindPinTab(pin_id)) {
    if (loafer::SpacesService::SamePage(contents->GetLastCommittedURL(),
                                        old_url) &&
        !loafer::SpacesService::SamePage(old_url, url)) {
      contents->GetController().LoadURL(url, content::Referrer(),
                                        ui::PAGE_TRANSITION_AUTO_BOOKMARK,
                                        std::string());
    }
  }
  std::move(callback).Run(true);
}

void LoaferSidebarPageHandler::PinCurrentPage(
    int32_t space_id,
    int32_t pin_id,
    PinCurrentPageCallback callback) {
  if (private_) {
    std::move(callback).Run(false);
    return;  // a private window saves nothing (LOAF-140)
  }
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = FindPinTab(pin_id);
  if (!service || !model || !contents) {
    std::move(callback).Run(false);
    return;
  }
  if (!service->SetPinUrl(space_id, pin_id, contents->GetLastCommittedURL())) {
    std::move(callback).Run(false);
    return;
  }
  service->SetPinTitle(space_id, pin_id,
                       base::UTF16ToUTF8(contents->GetTitle()));
  std::move(callback).Run(true);
}

void LoaferSidebarPageHandler::RenamePin(int32_t space_id,
                                         int32_t pin_id,
                                         const std::string& name) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->RenamePin(
        space_id, pin_id,
        std::string(base::TrimWhitespaceASCII(name, base::TRIM_ALL)));
  }
}

void LoaferSidebarPageHandler::RenameTab(int32_t tab_id,
                                         const std::string& name) {
  loafer::SpacesService* service = spaces();
  content::WebContents* contents = FindTab(tab_id);
  if (!service || !contents) {
    return;
  }
  service->SetTabName(
      contents, std::string(base::TrimWhitespaceASCII(name, base::TRIM_ALL)));
}

void LoaferSidebarPageHandler::SetLook(
    const base::flat_map<std::string, std::string>& look) {
  LoaferCommandBarHost::SetLookFor(browser_, look);
  // A new profile's first normal window: the quick start, now that the
  // window has its colours (LOAF-181). Never a private or breakout window.
  // Not on an empty look: the sidebar reports one before it has colours,
  // and a bar opened then is the default navy.
  if (loafer::SpacesService* service = spaces();
      service && !look.empty() && !private_ &&
      !service->HasWindowSpace(window_id())) {
    LoaferCommandBarHost::MaybeShowFirstQuickStart(browser_);
  }
  // A new private window opens with the command bar, once
  // (2026-10-15): there's nothing in it yet but somewhere to go.
  if (private_ && !look.empty() && !opened_private_bar_) {
    opened_private_bar_ = true;
    LoaferCommandBarHost::OpenForNewPrivateWindow(browser_);
  }
  // Toasts too (LOAF-108): the space's colour and its text colour, which
  // setAccent() always writes as #rrggbb.
  auto color = [&look](const char* name) -> std::optional<SkColor> {
    auto it = look.find(name);
    int rgb = 0;
    if (it == look.end() || it->second.size() != 7 || it->second[0] != '#' ||
        !base::HexStringToInt(it->second.substr(1), &rgb)) {
      return std::nullopt;
    }
    return SkColorSetRGB((rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);
  };
  const std::optional<SkColor> background = color("--navy");
  const std::optional<SkColor> text = color("--text");
  toasts::ToastView::SetLoaferColorsFor(
      browser_, background && text ? std::optional<toasts::ToastView::LoaferColors>(
                                         {*background, *text})
                                   : std::nullopt);
  // The window is up: an extension switched off while there was none (LOAF-675).
  if (background && text) {
    loafer::SayMalwareSwitchedOffIn(browser_);
  }
  // "Bring it back" in the same colours (LOAF-389).
  if (background && text &&
      pill_colors_ != std::make_pair(*background, *text)) {
    pill_colors_ = std::make_pair(*background, *text);
    for (int32_t tab_id : pip_tabs_) {
      ShowPipBringBackIn(tab_id);
    }
  }
}

void LoaferSidebarPageHandler::UpdatePipBringBack(
    base::flat_set<int32_t> out) {
  for (int32_t tab_id : out) {
    if (!pip_tabs_.contains(tab_id)) {
      ShowPipBringBackIn(tab_id);
    }
  }
  for (int32_t tab_id : pip_tabs_) {
    if (!out.contains(tab_id)) {
      if (tabs::TabInterface* tab = tabs::TabHandle(tab_id).Get()) {
        loafer::HidePipBringBack(tab->GetContents());
      }
    }
  }
  pip_tabs_ = std::move(out);
}

void LoaferSidebarPageHandler::ShowPipBringBackIn(int32_t tab_id) {
  // Every window hears of every tab's player: the pill is put up by the
  // window the tab is in, in its space's colours.
  tabs::TabInterface* tab = tabs::TabHandle(tab_id).Get();
  if (!tab || !browser_ || tab->GetBrowserWindowInterface() != browser_) {
    return;
  }
  const auto [background, text] =
      pill_colors_.value_or(std::make_pair(SkColorSetRGB(0x1e, 0x2b, 0x4a),
                                           SK_ColorWHITE));
  loafer::ShowPipBringBack(tab->GetContents(), background, text);
}

int32_t LoaferSidebarPageHandler::FavoritesProfile() {
  loafer::SpacesService* service = spaces();
  return service ? service->ProfileForSpace(service->GetActiveSpace(window_id()))
                 : 0;
}

void LoaferSidebarPageHandler::PushFavorites() {
  loafer::SpacesService* service = spaces();
  if (!service || !page_) {
    return;
  }
  const int32_t profile_id = FavoritesProfile();
  favorites_key_ = service->FavoritesKey(profile_id);
  std::vector<loafer_sidebar::mojom::FavoritePtr> out;
  for (const loafer::Favorite& f : service->favorites(profile_id)) {
    auto fp = loafer_sidebar::mojom::Favorite::New();
    fp->url = f.url;
    fp->title = f.title;
    out.push_back(std::move(fp));
  }
  page_->OnFavoritesChanged(std::move(out));
}

void LoaferSidebarPageHandler::PushFavoritesIfMoved() {
  loafer::SpacesService* service = spaces();
  if (service && service->FavoritesKey(FavoritesProfile()) != favorites_key_) {
    PushFavorites();
    PushTabs();  // rows under a favorite are rendered differently
  }
}

void LoaferSidebarPageHandler::OnFavoritesChanged(int32_t profile_id) {
  // Only this window's list: with separate favourites another profile's
  // changing leaves it as it is (LOAF-380).
  if (profile_id != loafer::SpacesService::kAllFavorites &&
      profile_id != favorites_key_) {
    return;
  }
  PushFavorites();
  PushTabs();  // rows under a favorite are rendered differently
}

void LoaferSidebarPageHandler::AddFavorite(const GURL& url,
                                           const std::string& title) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->AddFavorite(FavoritesProfile(), url, title);
  }
}

void LoaferSidebarPageHandler::RemoveFavorite(int32_t index) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->RemoveFavorite(FavoritesProfile(), index);
  }
}

void LoaferSidebarPageHandler::MoveFavorite(int32_t from, int32_t to) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->MoveFavorite(FavoritesProfile(), from, to);
  }
}

void LoaferSidebarPageHandler::OpenFavorite(int32_t index) {
  loafer::SpacesService* service = spaces();
  TabStripModel* model = tab_strip_model();
  if (!service || !model || index < 0) {
    return;
  }
  const std::vector<loafer::Favorite>& list =
      service->favorites(FavoritesProfile());
  if (index >= static_cast<int>(list.size())) {
    return;
  }
  const GURL url = list[index].url;
  for (int i = 0; i < model->count(); ++i) {
    content::WebContents* contents = model->GetWebContentsAt(i);
    if (!contents) {
      continue;
    }
    const GURL& current = contents->GetLastCommittedURL();
    if (current.GetWithEmptyPath() == url.GetWithEmptyPath() &&
        current.GetPath() == url.GetPath()) {
      model->ActivateTabAt(i);
      return;
    }
  }
  if (model->delegate()) {
    model->delegate()->AddTabAt(url, -1, /*foreground=*/true);
  }
}

void LoaferSidebarPageHandler::SetArchiveHours(int32_t hours) {
  if (private_) {
    return;  // a private window saves nothing (LOAF-140)
  }
  if (loafer::SpacesService* service = spaces()) {
    service->SetArchiveHours(hours);
  }
}

void LoaferSidebarPageHandler::RunCommand(
    loafer_sidebar::mojom::FooterCommand command) {
  using loafer_sidebar::mojom::FooterCommand;
  int id = 0;
  switch (command) {
    case FooterCommand::kSettings:        id = IDC_OPTIONS; break;
    case FooterCommand::kNewWindow:       id = IDC_NEW_WINDOW; break;
    case FooterCommand::kFind:            id = IDC_FIND; break;
    case FooterCommand::kPrint:           id = IDC_PRINT; break;
    case FooterCommand::kSavePage:        id = IDC_SAVE_PAGE; break;
    case FooterCommand::kCopyLink:        id = IDC_COPY_URL; break;
    case FooterCommand::kPasswords:       id = IDC_SHOW_PASSWORD_MANAGER; break;
    case FooterCommand::kClearBrowsingData: id = IDC_CLEAR_BROWSING_DATA; break;
    case FooterCommand::kTaskManager:     id = IDC_TASK_MANAGER_MAIN_MENU; break;
    case FooterCommand::kDevTools:        id = IDC_DEV_TOOLS; break;
    case FooterCommand::kFullscreen:      id = IDC_FULLSCREEN; break;
    case FooterCommand::kQuit:            id = IDC_EXIT; break;
    case FooterCommand::kAppMenu:         id = IDC_SHOW_APP_MENU; break;
    case FooterCommand::kProfileMenu:     id = IDC_SHOW_AVATAR_MENU; break;
    case FooterCommand::kHistory:         id = IDC_SHOW_HISTORY; break;
    case FooterCommand::kDownloads:       id = IDC_SHOW_DOWNLOADS; break;
    case FooterCommand::kBookmarks:       id = IDC_SHOW_BOOKMARK_MANAGER; break;
    case FooterCommand::kExtensions:      id = IDC_MANAGE_EXTENSIONS; break;
    case FooterCommand::kIncognitoWindow: id = IDC_NEW_INCOGNITO_WINDOW; break;
    case FooterCommand::kMinimizeWindow:  id = IDC_MINIMIZE_WINDOW; break;
    case FooterCommand::kCloseWindow:     id = IDC_CLOSE_WINDOW; break;
    case FooterCommand::kQuickStart:
      LoaferCommandBarHost::ShowQuickStart(browser_);
      return;
    case FooterCommand::kToggleSidebar:
      // This window's own, as Ctrl+S (LOAF-378).
      LoaferSidebarPeek::Toggle(browser_);
      return;
    case FooterCommand::kToggleMaximizeWindow: {
      BrowserView* view =
          browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
      id = (view && view->IsMaximized()) ? IDC_RESTORE_WINDOW
                                         : IDC_MAXIMIZE_WINDOW;
      break;
    }
  }
  if (id && browser_) {
    chrome::ExecuteCommand(browser_, id);
  }
}

void LoaferSidebarPageHandler::GoBack() {
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = model ? model->GetActiveWebContents() : nullptr;
  // Chromium's Back: an earlier page, or else -- a tab opened from a link
  // in another tab -- closing it for that tab (LOAF-184).
  if (contents && chrome::CanGoBack(contents)) {
    chrome::GoBack(contents);
  }
}

void LoaferSidebarPageHandler::GoForward() {
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = model ? model->GetActiveWebContents() : nullptr;
  if (contents && contents->GetController().CanGoForward()) {
    contents->GetController().GoForward();
  }
}

void LoaferSidebarPageHandler::Reload() {
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = model ? model->GetActiveWebContents() : nullptr;
  if (contents) {
    contents->GetController().Reload(content::ReloadType::NORMAL, true);
  }
}

void LoaferSidebarPageHandler::Stop() {
  TabStripModel* model = tab_strip_model();
  content::WebContents* contents = model ? model->GetActiveWebContents() : nullptr;
  if (contents) {
    contents->Stop();
  }
}

void LoaferSidebarPageHandler::ClearSpaceTabs(int32_t space_id) {
  // Every window this sidebar lists (LOAF-129); never a tab on screen in any
  // of them or a model-pinned one. SpacesService's, shared with Ctrl+Shift+K
  // (LOAF-186).
  if (loafer::SpacesService* service = spaces(); service && browser_) {
    service->ClearSpaceTabs(browser_, space_id);
  }
}

namespace {

// Of the page that came, not of one on its way: the address beside the
// padlock is the same page's (LOAF-678).
loafer_sidebar::mojom::Connection ConnectionOf(content::WebContents* contents) {
  using loafer_sidebar::mojom::Connection;
  switch (security_state::GetSecurityLevel(
      *security_state::GetCommittedSecurityState(contents))) {
    case security_state::SECURE:
      return Connection::kSecure;
    case security_state::WARNING:
    case security_state::DANGEROUS:
      return Connection::kNotSecure;
    default:
      return Connection::kNone;
  }
}

}  // namespace

void LoaferSidebarPageHandler::PushTabs() {
  push_tabs_pending_ = false;
  TabStripModel* model = tab_strip_model();
  loafer::SpacesService* service = spaces();
  if (!model || !page_ || !service) {
    return;
  }
  // Every tab of the windows this sidebar lists -- all normal windows, which
  // share one list (LOAF-129) -- in the shared order. The blank tab a window
  // falls back to when its last real tab closes is not something the user
  // opened, so it gets no row (ListedTabs leaves it out): the window reads
  // as empty, which is the point of keeping it open.
  content::WebContents* on_screen = model->GetActiveWebContents();
  if (!connection_watcher_) {
    connection_watcher_ =
        std::make_unique<ConnectionWatcher>(base::BindRepeating(
            &LoaferSidebarPageHandler::OnListedTabsChanged,
            base::Unretained(this)));  // owned by this
  }
  connection_watcher_->Watch(on_screen);
  Profile* profile = browser_ ? browser_->GetProfile() : nullptr;
  const bool unloading =
      !private_ && loafer::SpacesService::UnloadingOn(profile);
  std::vector<loafer_sidebar::mojom::TabPtr> tabs;
  for (tabs::TabInterface* tab : service->ListedTabs(browser_)) {
    content::WebContents* contents = tab->GetContents();
    BrowserWindowInterface* window = tab->GetBrowserWindowInterface();
    if (!contents || !window) {
      continue;
    }
    const int i = window->GetTabStripModel()->GetIndexOfWebContents(contents);
    auto entry = loafer_sidebar::mojom::Tab::New();
    entry->id = tab->GetHandle().raw_value();
    entry->title = base::UTF16ToUTF8(contents->GetTitle());
    // Internal pages load as chrome:// but are shown under the product scheme
    // everywhere the user can see a URL; the sidebar chip is one such place.
    entry->url =
        url_formatter::BrandInternalUrl(contents->GetLastCommittedURL());
    entry->active = contents == on_screen;
    entry->pinned = window->GetTabStripModel()->IsTabPinned(i);
    // Living in another window: listed here as any other tab, and moved
    // here when used (LOAF-129).
    entry->elsewhere = window != browser_;
    entry->space_id = service->GetTabSpace(contents);
    entry->pin_id = service->GetTabPin(contents);
    entry->name = service->GetTabName(contents);
    if (std::optional<split_tabs::SplitTabId> split = tab->GetSplit()) {
      entry->split_id = split->ToString();
      const split_tabs::SplitTabData* data =
          window->GetTabStripModel()->GetSplitData(*split);
      entry->split_stacked =
          data && data->visual_data()->split_layout() ==
                      split_tabs::SplitTabLayout::kStacked;
    }
    // The arrows (LOAF-185), back counting the return to the tab this one
    // was opened from (LOAF-184). An opener change repaints the tab
    // (BackToOpenerController::NotifyUIStateChanged), which lands in
    // OnTabChangedAt and pushes again.
    entry->can_go_back = chrome::CanGoBack(contents);
    entry->can_go_forward = contents->GetController().CanGoForward();
    entry->back_to =
        base::UTF16ToUTF8(loafer::SpacesService::BackToOpenerTitle(contents));
    // ↻ or Stop (LOAF-225), as Chromium's own button: loading starting and
    // stopping repaints the tab (Browser::LoadingStateChanged, a
    // kLoadingOnly change), which lands in OnTabChangedAt.
    entry->loading = contents->IsLoading();
    // Sound (LOAF-212). Both changes repaint the tab (INVALIDATE_TYPE_AUDIO,
    // the helper's 2 s timer included), which lands in OnTabChangedAt.
    RecentlyAudibleHelper* audible =
        RecentlyAudibleHelper::FromWebContents(contents);
    entry->audible = audible ? audible->WasRecentlyAudible()
                             : contents->IsCurrentlyAudible();
    entry->muted = contents->IsAudioMuted();
    // Unloaded (LOAF-233): no live page, and not on its way to one. A
    // discard swaps in a fresh WebContents (a tab strip change), and loading
    // starting repaints the tab (OnTabChangedAt): both push again. A crashed
    // page shows its own sad tab, not this.
    entry->unloaded = !contents->IsLoading() && !contents->IsCrashed() &&
                      !contents->GetPrimaryMainFrame()->IsRenderFrameLive();
    // A tab its space's new profile will reopen as it's next shown
    // (LOAF-301, "As I open them") dims as an unloaded one does.
    entry->unloaded = entry->unloaded || (service && service->InOtherStorage(contents));
    // Its menu's "keep loaded" item (LOAF-248), only while something
    // unloads tabs. The list changing pushes again (unloading_prefs_).
    if (unloading) {
      const std::string rule = loafer::SpacesService::KeepLoadedRule(
          contents->GetLastCommittedURL());
      entry->keep_loaded =
          rule.empty() ? ""
          : loafer::SpacesService::IsKeptLoaded(profile, rule) ? "listed"
                                                                : "add";
    }
    // Its "Unload" items (LOAF-401). What changes it -- the tab shown, sound
    // starting and stopping, a load -- pushes again; typed input is typed
    // while the tab shows, so leaving it pushes.
    entry->unloadable = loafer::SpacesService::CanUnload(contents);
    // The page's icon (LOAF-491). Its arrival repaints the tab
    // (ContentFaviconDriver, INVALIDATE_TYPE_TAB), which lands in
    // OnTabChangedAt; the favicon database was asked to save it first, on
    // the history sequence chrome://favicon2's lookup queues behind.
    if (content::NavigationEntry* nav =
            contents->GetController().GetLastCommittedEntry()) {
      const content::FaviconStatus& favicon = nav->GetFavicon();
      if (favicon.valid && !favicon.url.is_empty()) {
        entry->favicon_key = favicon.url.spec();
      }
    }
    entry->connection = ConnectionOf(contents);
    // The same tabs everywhere (LOAF-437). Both change through the sync's
    // MirrorPart, which pushes (SpacesService::NotifyTabStateChanged).
    if (const loafer::SpaceTabData* data =
            loafer::SpaceTabData::FromWebContents(contents)) {
      entry->mirrored_from = entry->unloaded ? data->mirrored_from() : "";
      entry->closed_on = data->closed_on();
    }
    tabs.push_back(std::move(entry));
  }
  page_->OnTabsChanged(std::move(tabs));
}
