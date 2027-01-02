#include "chrome/browser/ui/views/frame/loafer_settings_window.h"

#include "build/build_config.h"

#include <map>
#include <utility>
#include <vector>

#include "base/containers/fixed_flat_map.h"
#include "base/containers/map_util.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/strings/escape.h"
#include "base/strings/strcat.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/app/chrome_command_ids.h"
#if BUILDFLAG(IS_LINUX)
#include "chrome/browser/shell_integration_linux.h"
#endif
#if BUILDFLAG(IS_WIN)
#include "chrome/browser/ui/views/frame/loafer_settings_host_win.h"  // nogncheck
#include "chrome/browser/ui/views/frame/loafer_window_buttons_win.h"  // nogncheck
#endif
#include "chrome/browser/ui/singleton_tabs.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_ui.h"
#include "chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.h"
#include "chrome/grit/branded_strings.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "net/base/url_util.h"
#include "third_party/skia/include/core/SkRegion.h"
#include "ui/base/base_window.h"
#include "ui/base/hit_test.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/content_accelerators/accelerator_util.h"
#include "ui/display/display.h"
#include "ui/display/screen.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/controls/webview/web_contents_set_background_color.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/aura/window.h"
#include "ui/aura/window_targeter.h"
#include "ui/aura/window_tree_host_platform.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/platform_window/platform_window.h"
#include "ui/views/widget/widget.h"
#include "ui/views/window/client_view.h"
#include "ui/views/window/frame_view.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace {

// The window's size when it opens, in DIPs, fitted to the screen.
constexpr gfx::Size kDefaultSize(980, 700);
constexpr gfx::Size kMinimumSize(640, 420);
// How long a new window waits, hidden, for its page's colours before it
// shows anyway (LOAF-407): they come in 50-500 ms.
constexpr base::TimeDelta kShowFallback = base::Seconds(1);

std::map<Profile*, std::unique_ptr<LoaferSettingsWindow>>& Windows() {
  static base::NoDestructor<
      std::map<Profile*, std::unique_ptr<LoaferSettingsWindow>>>
      windows;
  return *windows;
}

// Whether the window is see-through round its card, for the shadow and the
// round corners the page draws. Not on Windows (LOAF-669): it is a window of
// Windows' own there, which draws both.
bool SeeThrough() {
#if BUILDFLAG(IS_WIN)
  return false;
#else
  return views::Widget::IsWindowCompositingSupported();
#endif
}

bool IsNormal(BrowserWindowInterface* browser) {
  return browser &&
         browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL;
}

}  // namespace

// The page, hosted as the sidebar's is (LoaferSidebarWebView): see-through
// round its rounded corners, and told where its drag strip is.
class LoaferSettingsWebView : public views::WebView,
                              public WebUIContentsWrapper::Host {
  METADATA_HEADER(LoaferSettingsWebView, views::WebView)

 public:
  LoaferSettingsWebView(Profile* profile,
                        LoaferSettingsWindow* window,
                        const std::string& route)
      : window_(window) {
    // The route travels as the page's fragment, which it reads at load.
    wrapper_ = std::make_unique<WebUIContentsWrapperT<LoaferSettingsUI>>(
        GURL(std::string(kChromeUILoaferSettingsURL) +
             (route.empty() ? "" : "#" + route)),
        profile, IDS_PRODUCT_NAME,
        /*esc_closes_ui=*/false,
        /*supports_draggable_regions=*/true);
    wrapper_->SetHost(weak_factory_.GetWeakPtr());
    // See-through, as the sidebar is: the page paints the window, rounded;
    // outside its corners nothing is painted at all.
    views::WebContentsSetBackgroundColor::CreateForWebContentsWithColor(
        wrapper_->web_contents(), SK_ColorTRANSPARENT);
    wrapper_->web_contents()->SetPageBaseBackgroundColor(SK_ColorTRANSPARENT);
    if (content::RenderWidgetHostView* view =
            wrapper_->web_contents()->GetRenderWidgetHostView()) {
      view->SetBackgroundColor(SK_ColorTRANSPARENT);
    }
    SetWebContents(wrapper_->web_contents());
  }
  LoaferSettingsWebView(const LoaferSettingsWebView&) = delete;
  LoaferSettingsWebView& operator=(const LoaferSettingsWebView&) = delete;
  ~LoaferSettingsWebView() override = default;

  // Nothing narrower: the column of groups and a readable page beside it,
  // and the shadow's room round them.
  gfx::Size GetMinimumSize() const override {
    const int margin = window_->ShadowMargin();
    return gfx::Size(kMinimumSize.width() + 2 * margin,
                     kMinimumSize.height() + 2 * margin);
  }

  bool IsDraggableAt(const gfx::Point& point) const {
    return draggable_region_ && GetLocalBounds().Contains(point) &&
           draggable_region_->contains(point.x(), point.y());
  }

  // WebUIContentsWrapper::Host:
  void ShowUI() override {}
  void CloseUI() override { window_->Close(); }
  bool HandleKeyboardEvent(
      content::WebContents* source,
      const input::NativeWebKeyboardEvent& event) override {
    // Settings' own key, as Shortcuts has it now, closes the window it
    // opens (LOAF-408), as Ctrl+J shuts the downloads sheet. The window has
    // no browser shortcuts, so it's answered here: the keys the page leaves
    // alone come back to it. A key being recorded in Shortcuts never does.
    if (event.GetType() == blink::WebInputEvent::Type::kRawKeyDown &&
        loafer::shortcuts::IsKeyFor(
            IDC_OPTIONS, ui::GetAcceleratorFromNativeWebKeyboardEvent(event))) {
      window_->Close();
      return true;
    }
    return unhandled_keyboard_event_handler_.HandleKeyboardEvent(
        event, GetFocusManager());
  }
  void DraggableRegionsChanged(
      const std::vector<blink::mojom::DraggableRegionPtr>& regions,
      content::WebContents* contents) override {
    // As the sidebar's: drag areas add, no-drag areas (the buttons inside
    // them) subtract, in order.
    SkRegion region;
    for (const blink::mojom::DraggableRegionPtr& r : regions) {
      region.op(SkIRect::MakeXYWH(r->bounds.x(), r->bounds.y(),
                                  r->bounds.width(), r->bounds.height()),
                r->draggable ? SkRegion::kUnion_Op : SkRegion::kDifference_Op);
    }
    draggable_region_ = std::move(region);
  }

 private:
  raw_ptr<LoaferSettingsWindow> window_;
  std::unique_ptr<WebUIContentsWrapperT<LoaferSettingsUI>> wrapper_;
  views::UnhandledKeyboardEventHandler unhandled_keyboard_event_handler_;
  std::optional<SkRegion> draggable_region_;
  base::WeakPtrFactory<LoaferSettingsWebView> weak_factory_{this};
};

BEGIN_METADATA(LoaferSettingsWebView)
END_METADATA

// No frame: the page is the whole window. It only says where the window's
// edges and caption are.
class LoaferSettingsFrameView : public views::FrameView {
  METADATA_HEADER(LoaferSettingsFrameView, views::FrameView)

 public:
  explicit LoaferSettingsFrameView(LoaferSettingsWindow* window)
      : window_(window) {}

  gfx::Rect GetBoundsForClientView() const override {
    return GetLocalBounds();
  }
  gfx::Rect GetWindowBoundsForClientBounds(
      const gfx::Rect& client_bounds) const override {
    return client_bounds;
  }
  int NonClientHitTest(const gfx::Point& point) override {
    return window_->HitTest(point);
  }
  // The page's: the window asks its frame, which by default has none.
  gfx::Size GetMinimumSize() const override {
    const views::ClientView* client =
        GetWidget() ? GetWidget()->client_view() : nullptr;
    return client ? client->GetMinimumSize() : gfx::Size();
  }

 private:
  raw_ptr<LoaferSettingsWindow> window_;
};

BEGIN_METADATA(LoaferSettingsFrameView)
END_METADATA

// The window's widget. It tells the platform where the window really ends
// (LOAF-204): the card, not its shadow -- on Wayland, the surface's window
// geometry, so placing, snapping and tiling go by the card, as menus'
// shadows are kept out (MenuHost).
class LoaferSettingsWidget : public views::Widget {
 public:
  LoaferSettingsWidget() = default;

  gfx::Insets GetCustomInsetsInDIP() const override {
    // Asked with the state the platform is heading for: maximised, the
    // Linux host asks nothing of this.
    return SeeThrough() ? gfx::Insets(LoaferSettingsWindow::kShadow)
                        : gfx::Insets();
  }
};

// Where the window takes clicks (LOAF-204): the card and a resize band just
// outside it, as the state is now -- all of it maximised.
class LoaferSettingsTargeter : public aura::WindowTargeter {
 public:
  explicit LoaferSettingsTargeter(LoaferSettingsWindow* window)
      : window_(window) {}

  bool GetHitTestRects(aura::Window* target,
                       gfx::Rect* hit_test_rect_mouse,
                       gfx::Rect* hit_test_rect_touch) const override {
    *hit_test_rect_mouse = *hit_test_rect_touch = target->bounds();
    if (const int margin = window_->ShadowMargin()) {
      const gfx::Insets inside(margin - LoaferSettingsWindow::kResizeEdge);
      hit_test_rect_mouse->Inset(inside);
      hit_test_rect_touch->Inset(inside);
    }
    return true;
  }

 private:
  raw_ptr<LoaferSettingsWindow> window_;
};

#if BUILDFLAG(IS_WIN)
// On Windows (LOAF-481): the page, and over the card's top right Windows'
// own buttons, which the page doesn't draw there -- 46 by 32, as the main
// window's, with Snap Layouts on maximise. They paint to a layer of their
// own, which goes over the page's web contents.
class LoaferSettingsRoot : public views::View {
  METADATA_HEADER(LoaferSettingsRoot, views::View)

 public:
  explicit LoaferSettingsRoot(LoaferSettingsWindow* window) : window_(window) {}

  gfx::Size GetMinimumSize() const override {
    return window_->web_view_ ? window_->web_view_->GetMinimumSize()
                              : gfx::Size();
  }

  void Layout(PassKey) override {
    if (window_->web_view_) {
      window_->web_view_->SetBoundsRect(GetLocalBounds());
    }
    if (window_->buttons_) {
      const gfx::Rect card = window_->CardBounds();
      const gfx::Size size = window_->buttons_->GetPreferredSize();
      window_->buttons_->SetBounds(card.right() - size.width(), card.y(),
                                   size.width(), size.height());
    }
  }

 private:
  raw_ptr<LoaferSettingsWindow> window_;
};

BEGIN_METADATA(LoaferSettingsRoot)
END_METADATA
#endif  // BUILDFLAG(IS_WIN)

// static
void LoaferSettingsWindow::Show(BrowserWindowInterface* from,
                                const std::string& route) {
  if (!from || !from->GetProfile()) {
    return;
  }
  Profile* profile = from->GetProfile()->GetOriginalProfile();
  auto& windows = Windows();
  auto it = windows.find(profile);
  if (it != windows.end() &&
      (!it->second->widget_ || it->second->widget_->IsClosed())) {
    windows.erase(it);  // shut, and not yet cleared away
    it = windows.end();
  }
  if (it != windows.end()) {
    it->second->SetOpener(from);
    if (!route.empty() && it->second->route_changed_) {
      it->second->route_changed_.Run(route);
    }
    if (!it->second->shown_) {
      return;  // still waiting for its page: it comes up once that's drawn
    }
    it->second->widget_->Show();
    it->second->widget_->Activate();
    it->second->FocusPage();
    return;
  }
  auto window =
      base::WrapUnique(new LoaferSettingsWindow(profile, from, route));
  LoaferSettingsWindow* raw = window.get();
  windows[profile] = std::move(window);
  // Not shown yet (LOAF-407): the page paints before its space's colours
  // reach it, in its defaults -- a dark blue card for a moment, the window
  // mapped and see-through before that. It shows once the page has them,
  // as Chromium's WebUI bubbles wait for their page's ShowUI.
  raw->show_fallback_.Start(FROM_HERE, kShowFallback,
                            base::BindOnce(&LoaferSettingsWindow::ShowNow,
                                           base::Unretained(raw)));
}

// static
std::string LoaferSettingsWindow::RouteForChromiumSubPage(
    std::string_view sub_page) {
  // Chromium's page names a place as a path, a query (a site) and a fragment
  // (a content type, from ShowContentSettings); read as a URL.
  const GURL url = GURL("chrome://settings/").Resolve(sub_page);
  if (!url.is_valid()) {
    return "";
  }
  std::string_view path = url.path();
  if (!path.empty() && path.front() == '/') {
    path.remove_prefix(1);
  }
  // Chromium's names for its groups' pages, and the window's groups.
  static constexpr auto kGroups =
      base::MakeFixedFlatMap<std::string_view, std::string_view>({
          {"", ""},
          {"appearance", "look"},
          {"fonts", "look"},
          {"search", "search"},
          {"searchEngines", "search"},
          {"languages", "languages"},
          {"editDictionary", "languages"},
          {"privacy", "privacy"},
          {"clearBrowserData", "privacy/clear"},
          {"cookies", "site-settings/cookies"},
          {"handlers", "site-settings/handlers"},
          {"autofill", "autofill"},
          {"addresses", "autofill"},
          {"contactInfo", "autofill"},
          {"performance", "performance"},
          {"system", "performance"},
          {"downloads", "downloads"},
          {"onStartup", "startup"},
          {"defaultBrowser", "startup"},
          {"importData", "data/import"},
          {"reset", "data"},
          {"resetProfileSettings", "data"},
          {"help", "about"},
      });
  if (const std::string_view* route = base::FindOrNull(kGroups, path)) {
    return std::string(*route);
  }
  if (path == "content/siteDetails") {
    std::string site;
    if (!net::GetValueForKeyInQuery(url, "site", &site) || site.empty()) {
      return "site-settings/all";
    }
    // The window's site pages are by origin, as site controls opens them.
    const GURL origin = url::Origin::Create(GURL(site)).GetURL();
    return origin.is_valid()
               ? base::StrCat({"site-settings/site/",
                               base::EscapeAllExceptUnreserved(origin.spec())})
               : "site-settings/all";
  }
  // Site settings' categories: Chromium's page names some by a path of its
  // own (camera), the rest by site_settings' group name (popups), which is
  // what the window calls them all. A fragment is ShowContentSettings'
  // group name.
  if (path == "content" || path.starts_with("content/")) {
    std::string_view name = path == "content" ? url.ref()
                                              : path.substr(sizeof("content/") - 1);
    static constexpr auto kPaths =
        base::MakeFixedFlatMap<std::string_view, std::string_view>({
            {"all", "all"},
            {"siteData", "all"},
            {"zoomLevels", "zoom"},
            {"automaticDownloads", "multiple-automatic-downloads"},
            {"autoPictureInPicture", "auto-picture-in-picture"},
            {"backgroundSync", "background-sync"},
            {"camera", "media-stream-camera"},
            {"capturedSurfaceControl", "captured-surface-control"},
            {"filesystem", "file-system-write"},
            {"hidDevices", "hid-devices"},
            {"idleDetection", "idle-detection"},
            {"insecureContent", "mixed-script"},
            {"localFonts", "local-fonts"},
            {"localNetwork", "local-network"},
            {"loopbackNetwork", "loopback-network"},
            {"microphone", "media-stream-mic"},
            {"midiDevices", "midi-sysex"},
            {"serialPorts", "serial-ports"},
            {"storageAccess", "storage-access"},
            {"usbDevices", "usb-devices"},
            {"v8", "javascript-optimizer"},
            {"windowManagement", "window-management"},
        });
    if (const std::string_view* type = base::FindOrNull(kPaths, name)) {
      name = *type;
    }
    // A category the window doesn't list opens Site settings' index.
    return name.empty() ? std::string("site-settings")
                        : base::StrCat({"site-settings/", name});
  }
  return "";
}

// static
bool LoaferSettingsWindow::ShowForChromiumSubPage(
    BrowserWindowInterface* from,
    std::string_view sub_page) {
  BrowserView* view = from ? BrowserView::GetBrowserViewForBrowser(from)
                           : nullptr;
  if (!view || !view->HasLoaferSidebar()) {
    return false;
  }
  // The certificates stay Chromium's certificate manager, a page of its
  // own, as Privacy's row opens it.
  if (sub_page == "certificates") {
    ShowSingletonTab(from, GURL("chrome://certificate-manager/"));
    return true;
  }
  const std::string route = RouteForChromiumSubPage(sub_page);
  if (route.empty() && !sub_page.empty()) {
    return false;  // only on Chromium's page, for now
  }
  Show(from, route);
  return true;
}

// static
LoaferSettingsWindow* LoaferSettingsWindow::ForContents(
    content::WebContents* contents) {
  for (auto& [profile, window] : Windows()) {
    if (window->web_view_ && window->web_view_->web_contents() == contents) {
      return window.get();
    }
  }
  return nullptr;
}

// static
LoaferSettingsWindow* LoaferSettingsWindow::ForProfile(Profile* profile) {
  auto it = Windows().find(profile);
  return it == Windows().end() ? nullptr : it->second.get();
}

LoaferSettingsWindow::LoaferSettingsWindow(Profile* profile,
                                           BrowserWindowInterface* opener,
                                           const std::string& route)
    : profile_(profile), opener_(opener) {
  SetCanResize(true);
  SetCanMaximize(true);
  SetCanMinimize(true);
  SetTitle(u"Loafer settings");
  SetFrameViewFactory(base::BindRepeating(
      [](LoaferSettingsWindow* window,
         views::Widget*) -> std::unique_ptr<views::FrameView> {
        return std::make_unique<LoaferSettingsFrameView>(window);
      },
      base::Unretained(this)));
  auto web_view = std::make_unique<LoaferSettingsWebView>(profile, this, route);
  web_view_ = web_view.get();
#if BUILDFLAG(IS_WIN)
  auto root = std::make_unique<LoaferSettingsRoot>(this);
  root->AddChildView(std::move(web_view));
  buttons_ = root->AddChildView(std::make_unique<LoaferWindowButtons>(
      base::BindRepeating(&LoaferSettingsWindow::Minimize,
                          base::Unretained(this)),
      base::BindRepeating(&LoaferSettingsWindow::ToggleMaximize,
                          base::Unretained(this)),
      base::BindRepeating(&LoaferSettingsWindow::Close,
                          base::Unretained(this))));
  buttons_->SetResizeEdge(kResizeEdge);
  SetContentsView(std::move(root));
#else
  SetContentsView(std::move(web_view));
#endif
  // The page takes the keys from the start (LOAF-408): with nothing focused
  // in the window, KWin gave it the keyboard and they reached nothing --
  // Settings' key, Ctrl+W and Ctrl+F all needed a click in the page first.
  SetInitiallyFocusedView(web_view_);

  views::Widget::InitParams params(
      views::Widget::InitParams::CLIENT_OWNS_WIDGET,
      views::Widget::InitParams::TYPE_WINDOW);
  params.delegate = this;
  params.name = "LoaferSettingsWindow";
  params.remove_standard_frame = true;
#if BUILDFLAG(IS_LINUX)
  // The desktop groups it with the browser's own windows, under its icon.
  params.wm_class_name = shell_integration_linux::GetProgramClassName();
  params.wm_class_class = shell_integration_linux::GetProgramClassClass();
  params.wayland_app_id = params.wm_class_class;
#endif
  // Centred on the opener's screen, the shadow's room round it.
  display::Display display =
      display::Screen::Get()->GetDisplayNearestWindow(
          opener && opener->GetWindow()
              ? opener->GetWindow()->GetNativeWindow()
              : gfx::NativeWindow());
  gfx::Rect area = display.work_area();
  gfx::Size size(std::min(kDefaultSize.width(), area.width()),
                 std::min(kDefaultSize.height(), area.height()));
  params.bounds = gfx::Rect(
      area.x() + (area.width() - size.width()) / 2,
      area.y() + (area.height() - size.height()) / 2, size.width(),
      size.height());
  if (SeeThrough()) {
    params.bounds.Outset(kShadow);
  }
  widget_ = std::make_unique<LoaferSettingsWidget>();
#if BUILDFLAG(IS_WIN)
  UseWindowsBorder(widget_.get(), &params);
#else
  params.opacity = views::Widget::InitParams::WindowOpacity::kTranslucent;
#endif
  widget_->Init(std::move(params));
  widget_observation_.Observe(widget_.get());
  // Clicks go to the card and its outer resize band, and through the shadow
  // to whatever is behind: the Linux host takes the window's input region
  // from this targeter at every change of bounds.
  widget_->GetNativeWindow()->SetEventTargeter(
      std::make_unique<LoaferSettingsTargeter>(this));
  browsers_observation_.Observe(GlobalBrowserCollection::GetInstance());
}

LoaferSettingsWindow::~LoaferSettingsWindow() {
  widget_observation_.Reset();
  browsers_observation_.Reset();
  web_view_ = nullptr;
#if BUILDFLAG(IS_WIN)
  buttons_ = nullptr;
#endif
  widget_.reset();
}

BrowserWindowInterface* LoaferSettingsWindow::Opener() const {
  if (opener_) {
    return opener_;
  }
  BrowserWindowInterface* found = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* browser) {
        if (IsNormal(browser) && browser->GetProfile() == profile_) {
          found = browser;
          return false;
        }
        return true;
      });
  return found;
}

void LoaferSettingsWindow::SetOpener(BrowserWindowInterface* opener) {
  if (opener == opener_) {
    return;
  }
  opener_ = opener;
  if (opener_changed_) {
    opener_changed_.Run();
  }
}

void LoaferSettingsWindow::SetOpenerChangedCallback(
    base::RepeatingClosure callback) {
  opener_changed_ = std::move(callback);
}

void LoaferSettingsWindow::SetRouteCallback(
    base::RepeatingCallback<void(const std::string&)> callback) {
  route_changed_ = std::move(callback);
}

void LoaferSettingsWindow::SetMaximizedCallback(
    base::RepeatingCallback<void(bool)> callback) {
  maximized_changed_ = std::move(callback);
}

bool LoaferSettingsWindow::IsMaximized() const {
  return widget_ && (widget_->IsMaximized() || widget_->IsFullscreen());
}

int LoaferSettingsWindow::ShadowMargin() const {
  return IsMaximized() || !SeeThrough() ? 0 : kShadow;
}

gfx::Rect LoaferSettingsWindow::CardBounds() const {
  // Its client area: on Windows the border round it isn't the page's.
  gfx::Rect card(widget_ ? widget_->GetClientAreaBoundsInScreen().size()
                         : gfx::Size());
  card.Inset(ShadowMargin());
  return card;
}

void LoaferSettingsWindow::PageReady() {
  if (!shown_) {
    ShowNow();
  }
}

void LoaferSettingsWindow::ShowNow() {
  show_fallback_.Stop();
  if (shown_ || !widget_ || widget_->IsClosed()) {
    return;
  }
  shown_ = true;
  widget_->Show();
  widget_->Activate();
  FocusPage();
}

void LoaferSettingsWindow::FocusPage() {
  if (web_view_ && widget_ && !widget_->IsClosed()) {
    web_view_->RequestFocus();
  }
}

void LoaferSettingsWindow::Close() {
  if (widget_ && !widget_->IsClosed()) {
    widget_->Close();
  }
}

void LoaferSettingsWindow::Minimize() {
  if (widget_) {
    widget_->Minimize();
  }
}

void LoaferSettingsWindow::ToggleMaximize() {
  if (!widget_) {
    return;
  }
  if (widget_->IsMaximized()) {
    widget_->Restore();
  } else {
    widget_->Maximize();
  }
}

int LoaferSettingsWindow::HitTest(const gfx::Point& point) {
  if (!widget_) {
    return HTNOWHERE;
  }
  const gfx::Rect card = CardBounds();
  // Windows' buttons (LOAF-481), all but the top resize edge over them, as
  // a native window's: the outer band in the shadow still resizes.
  if (const int button = ButtonAt(point);
      button != HTNOWHERE &&
      (IsMaximized() || point.y() >= card.y() + kResizeEdge)) {
    return button;
  }
  if (!IsMaximized()) {
    // The shadow, beyond the resize band, is nothing of the window's: the
    // input region already lets clicks there through. On Windows its border
    // is there instead, and Windows says which edge it is.
    gfx::Rect band = card;
    band.Outset(ShadowMargin() ? kResizeEdge : 0);
    if (!band.Contains(point)) {
      return HTNOWHERE;
    }
    // The card's edges -- inside it and as far again out -- and, a little
    // larger, its corners resize.
    const int e = kResizeEdge, c = kResizeEdge * 3;
    const bool left = point.x() < card.x() + e;
    const bool right = point.x() >= card.right() - e;
    const bool top = point.y() < card.y() + e;
    const bool bottom = point.y() >= card.bottom() - e;
    const bool near_left = point.x() < card.x() + c;
    const bool near_right = point.x() >= card.right() - c;
    const bool near_top = point.y() < card.y() + c;
    const bool near_bottom = point.y() >= card.bottom() - c;
    if ((top && near_left) || (left && near_top)) {
      return HTTOPLEFT;
    }
    if ((top && near_right) || (right && near_top)) {
      return HTTOPRIGHT;
    }
    if ((bottom && near_left) || (left && near_bottom)) {
      return HTBOTTOMLEFT;
    }
    if ((bottom && near_right) || (right && near_bottom)) {
      return HTBOTTOMRIGHT;
    }
    if (top) {
      return HTTOP;
    }
    if (bottom) {
      return HTBOTTOM;
    }
    if (left) {
      return HTLEFT;
    }
    if (right) {
      return HTRIGHT;
    }
  }
  if (web_view_) {
    gfx::Point in_page(point);
    views::View::ConvertPointToTarget(widget_->GetRootView(), web_view_,
                                      &in_page);
    if (web_view_->IsDraggableAt(in_page)) {
      return HTCAPTION;
    }
  }
  return HTCLIENT;
}

bool LoaferSettingsWindow::ShouldDescendIntoChildForEventHandling(
    gfx::NativeView child,
    const gfx::Point& location) {
  // The drag strip and the resize edges are the window's, not the page's,
  // and so are Windows' buttons over it (LOAF-481).
  return HitTest(location) == HTCLIENT && ButtonAt(location) == HTNOWHERE;
}

int LoaferSettingsWindow::ButtonAt(const gfx::Point& point) const {
#if BUILDFLAG(IS_WIN)
  if (buttons_ && widget_) {
    gfx::Point in_buttons(point);
    views::View::ConvertPointToTarget(widget_->GetRootView(), buttons_.get(),
                                      &in_buttons);
    return buttons_->HitTestButtons(in_buttons);
  }
#endif
  return HTNOWHERE;
}

void LoaferSettingsWindow::SetButtonsColor(SkColor color) {
#if BUILDFLAG(IS_WIN)
  if (buttons_) {
    buttons_->SetColor(color);
  }
#endif
}

void LoaferSettingsWindow::OnWidgetBoundsChanged(views::Widget* widget,
                                                 const gfx::Rect& new_bounds) {
  NoteMaximized();
}

void LoaferSettingsWindow::OnWidgetShowStateChanged(views::Widget* widget) {
  NoteMaximized();
#if BUILDFLAG(IS_LINUX)
  // The Linux host takes the input region from LoaferSettingsTargeter when
  // the bounds change, which can come before the state does: maximised
  // then, the shadow's room would stay unclickable at the screen's edges.
  // Set it again for the state as it now is.
  auto* host = static_cast<aura::WindowTreeHostPlatform*>(
      widget_ && widget_->GetNativeWindow()
          ? widget_->GetNativeWindow()->GetHost()
          : nullptr);
  if (!host || !host->platform_window()) {
    return;
  }
  const int margin = ShadowMargin();
  if (!margin) {
    host->platform_window()->SetInputRegion(std::nullopt);
    return;
  }
  gfx::Rect region(widget_->GetWindowBoundsInScreen().size());
  region.Inset(margin - kResizeEdge);
  host->platform_window()->SetInputRegion(std::vector<gfx::Rect>(
      {gfx::ScaleToEnclosingRect(region, host->device_scale_factor())}));
#endif
}

void LoaferSettingsWindow::OnWidgetActivationChanged(views::Widget* widget,
                                                     bool active) {
#if BUILDFLAG(IS_WIN)
  // Windows dims an inactive window's buttons.
  if (buttons_) {
    buttons_->SchedulePaint();
  }
#endif
  // Back to the window by alt-tab, or a press on its drag strip, which
  // focuses nothing of its own: the page takes the keys again.
  if (active && widget_ && !widget_->GetFocusManager()->GetFocusedView()) {
    FocusPage();
  }
}

void LoaferSettingsWindow::NoteMaximized() {
  const bool maximized = IsMaximized();
#if BUILDFLAG(IS_WIN)
  // Restore's glyph. Windows rounds the window's corners, close's hover too.
  if (buttons_ && maximized != buttons_->maximized()) {
    buttons_->SetMaximized(maximized);
  }
#endif
  if (maximized != maximized_) {
    maximized_ = maximized;
    if (maximized_changed_) {
      maximized_changed_.Run(maximized_);
    }
  }
}

void LoaferSettingsWindow::OnWidgetDestroying(views::Widget* widget) {
  // Its page and views go with the widget's native window; this goes after.
  web_view_ = nullptr;
#if BUILDFLAG(IS_WIN)
  buttons_ = nullptr;
#endif
  widget_observation_.Reset();
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](Profile* profile) {
                       auto& windows = Windows();
                       auto it = windows.find(profile);
                       if (it != windows.end() && !it->second->web_view_) {
                         windows.erase(it);
                       }
                     },
                     profile_.get()));
}

void LoaferSettingsWindow::OnBrowserClosed(BrowserWindowInterface* browser) {
  if (browser == opener_) {
    opener_ = nullptr;
    if (opener_changed_) {
      opener_changed_.Run();
    }
  }
  // The profile's last window closed: Settings goes with it, at once --
  // the browser may be quitting, and nothing posted runs then.
  bool others = false;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* other) {
        if (other != browser &&
            other->GetProfile()->GetOriginalProfile() == profile_) {
          others = true;
          return false;
        }
        return true;
      });
  if (others) {
    return;
  }
  if (widget_) {
    widget_observation_.Reset();
    web_view_ = nullptr;
#if BUILDFLAG(IS_WIN)
    buttons_ = nullptr;
#endif
    widget_->CloseNow();
  }
  Windows().erase(profile_);  // deletes this
}
