// Loafer: hosts the sidebar WebUI in a views::WebView through
// WebUIContentsWrapper -- the canonical top-chrome hosting path
// (see chrome/browser/ui/webui/top_chrome/README.md). A bare WebView works
// but bypasses show/close signaling, profile shutdown handling and modal
// dialog support; SidePanelWebUIView is the in-tree model this follows.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_WEB_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_WEB_VIEW_H_

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.h"
#include "third_party/skia/include/core/SkRegion.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/controls/webview/webview.h"

class BrowserView;

class LoaferSidebarWebView : public views::WebView,
                             public WebUIContentsWrapper::Host {
  METADATA_HEADER(LoaferSidebarWebView, views::WebView)

 public:
  explicit LoaferSidebarWebView(BrowserView* browser_view);
  LoaferSidebarWebView(const LoaferSidebarWebView&) = delete;
  LoaferSidebarWebView& operator=(const LoaferSidebarWebView&) = delete;
  ~LoaferSidebarWebView() override;

  // WebUIContentsWrapper::Host:
  void ShowUI() override;
  void CloseUI() override;
  // Keys the sidebar page leaves alone go to the browser's accelerators, so
  // Ctrl+W and friends still work after a click in the sidebar (LOAF-63).
  // Same as SidePanelWebUIView, the in-tree model for this hosting.
  bool HandleKeyboardEvent(content::WebContents* source,
                           const input::NativeWebKeyboardEvent& event) override;
  // The page marks its top strip `app-region: drag` (LOAF-61); BrowserView
  // treats those areas as window caption. Same mechanism as
  // WebUIBubbleDialogView.
  void DraggableRegionsChanged(
      const std::vector<blink::mojom::DraggableRegionPtr>& regions,
      content::WebContents* contents) override;

  // Whether |point|, in this view's coordinates, is in the page's drag area.
  bool IsDraggableAt(const gfx::Point& point) const;
  // The sidebar view inside |root| (e.g. the vertical tab strip region), or
  // null. Lets BrowserView find it without the region view keeping a pointer.
  static LoaferSidebarWebView* FindIn(views::View* root);
  // Opens or shuts the page's downloads sheet (LOAF-83): Ctrl+J.
  void ToggleDownloads();
  // Rings the part of the sidebar a quick-start step is about (LOAF-181).
  void Highlight(const std::string& part);

 private:
  std::unique_ptr<WebUIContentsWrapperT<LoaferSidebarUI>> contents_wrapper_;
  views::UnhandledKeyboardEventHandler unhandled_keyboard_event_handler_;
  std::optional<SkRegion> draggable_region_;
  base::WeakPtrFactory<LoaferSidebarWebView> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SIDEBAR_WEB_VIEW_H_
