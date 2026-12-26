#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/grit/branded_strings.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "ui/aura/client/aura_constants.h"
#include "ui/aura/window.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/ui_base_types.h"
#include "ui/views/controls/webview/web_contents_set_background_color.h"
#include "url/gurl.h"

void LoaferSidebarWebView::ToggleDownloads() {
  if (LoaferSidebarUI* ui = contents_wrapper_->GetWebUIController()) {
    ui->ToggleDownloads();
  }
}

void LoaferSidebarWebView::Highlight(const std::string& part) {
  if (LoaferSidebarUI* ui = contents_wrapper_->GetWebUIController()) {
    ui->Highlight(part);
  }
}

LoaferSidebarWebView::LoaferSidebarWebView(BrowserView* browser_view) {
  contents_wrapper_ = std::make_unique<WebUIContentsWrapperT<LoaferSidebarUI>>(
      GURL("chrome://loafer-sidebar.top-chrome"), browser_view->GetProfile(),
      IDS_PRODUCT_NAME,
      /*esc_closes_ui=*/false,
      /*supports_draggable_regions=*/true);
  contents_wrapper_->SetHost(weak_factory_.GetWeakPtr());
  // See-through, as Chromium's own top-chrome WebUI is: the window's
  // background -- a gradient space's gradient (LOAF-73) -- is painted once,
  // behind the sidebar and around the page, so the two meet without a seam.
  // The page leaves its body unpainted to match. Four layers have to agree:
  // - The clipping window WebView puts around the page. SetWebContents()
  //   colours it from this helper, so the helper has to exist first; attached
  //   after, the window stayed opaque in the frame colour.
  // - The page's widget. The helper sets it only when a frame is created,
  //   and the wrapper has created this one already, so it is set here too;
  //   the helper covers later frames (a renderer coming back after a crash).
  // - The page's base background, the renderer's own colour under a
  //   document that paints none. It is separate from the widget's (see
  //   WebContents::SetPageBaseBackgroundColor) and was the frame colour.
  // - The page itself: its CSS leaves html and body transparent.
  views::WebContentsSetBackgroundColor::CreateForWebContentsWithColor(
      contents_wrapper_->web_contents(), SK_ColorTRANSPARENT);
  contents_wrapper_->web_contents()->SetPageBaseBackgroundColor(
      SK_ColorTRANSPARENT);
  if (content::RenderWidgetHostView* view =
          contents_wrapper_->web_contents()->GetRenderWidgetHostView()) {
    view->SetBackgroundColor(SK_ColorTRANSPARENT);
  }
  // Its input window above the pages' on Windows, where the touchpad goes to
  // the one on top: hidden, the sidebar is a card over the page, and a swipe
  // on it went to the page underneath (LOAF-500, win/gen-touchpad.py). Before
  // it is in the window, so it is placed right from the start.
  contents_wrapper_->web_contents()->GetNativeView()->SetProperty(
      aura::client::kZOrderingKey, ui::ZOrderLevel::kFloatingWindow);
  SetWebContents(contents_wrapper_->web_contents());

  // The page handler (phase B) finds the browser -- and through it the
  // TabStripModel -- via this context. Without it the WebUI is blind.
  webui::SetBrowserWindowInterface(contents_wrapper_->web_contents(),
                                   browser_view->browser());

  // Not preloaded; the sidebar is a permanent fixture, show immediately.
  SetVisible(true);
}

LoaferSidebarWebView::~LoaferSidebarWebView() = default;

void LoaferSidebarWebView::ShowUI() {
  SetVisible(true);
}

void LoaferSidebarWebView::CloseUI() {
  // The sidebar has no transient close; a page-initiated close is ignored.
}

void LoaferSidebarWebView::DraggableRegionsChanged(
    const std::vector<blink::mojom::DraggableRegionPtr>& regions,
    content::WebContents* contents) {
  // As WebUIBubbleDialogView's file-local ComputeDraggableRegion: drag areas
  // add, no-drag areas (the buttons inside them) subtract, in order.
  SkRegion region;
  for (const blink::mojom::DraggableRegionPtr& r : regions) {
    region.op(SkIRect::MakeXYWH(r->bounds.x(), r->bounds.y(), r->bounds.width(),
                                r->bounds.height()),
              r->draggable ? SkRegion::kUnion_Op : SkRegion::kDifference_Op);
  }
  draggable_region_ = std::move(region);
}

bool LoaferSidebarWebView::IsDraggableAt(const gfx::Point& point) const {
  return draggable_region_ && GetLocalBounds().Contains(point) &&
         draggable_region_->contains(point.x(), point.y());
}

// static
LoaferSidebarWebView* LoaferSidebarWebView::FindIn(views::View* root) {
  if (!root) {
    return nullptr;
  }
  if (auto* self = views::AsViewClass<LoaferSidebarWebView>(root)) {
    return self;
  }
  for (views::View* child : root->children()) {
    if (LoaferSidebarWebView* found = FindIn(child)) {
      return found;
    }
  }
  return nullptr;
}

bool LoaferSidebarWebView::HandleKeyboardEvent(
    content::WebContents* source,
    const input::NativeWebKeyboardEvent& event) {
  return unhandled_keyboard_event_handler_.HandleKeyboardEvent(
      event, GetFocusManager());
}

BEGIN_METADATA(LoaferSidebarWebView)
END_METADATA
