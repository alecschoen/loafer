// Loafer: the sidebar WebUI, one page per window. The browser's side of what
// it shows and does is in loafer_sidebar_page_handler.h. Pattern mirrored
// from shopping_insights_side_panel_ui / tab_search.

#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_UI_H_

#include <string>
#include <string_view>

#include "base/feature_list.h"
#include <memory>

#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar.mojom.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_web_ui_controller.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_webui_config.h"
#include "content/public/common/url_constants.h"

// Reached as loafer://sidebar via the product-scheme rewrite; registered
// under chrome:// like every WebUI. The .top-chrome suffix is the convention
// for surfaces embedded in browser chrome rather than shown in a tab.
// The Loafer shell: hosts the sidebar WebUI in the vertical-tab-strip region
// in place of the native tab strip. On by default; --disable-features=LoaferShell
// shows stock vertical tabs, to compare with.
BASE_DECLARE_FEATURE(kLoaferShell);

inline constexpr char kChromeUILoaferSidebarHost[] = "loafer-sidebar.top-chrome";

class LoaferSidebarUI;

class LoaferSidebarUIConfig
    : public DefaultTopChromeWebUIConfig<LoaferSidebarUI> {
 public:
  LoaferSidebarUIConfig()
      : DefaultTopChromeWebUIConfig(content::kChromeUIScheme,
                                    kChromeUILoaferSidebarHost) {}
};

class LoaferSidebarPageHandler;

class LoaferSidebarUI
    : public TopChromeWebUIController,
      public loafer_sidebar::mojom::PageHandlerFactory {
 public:
  explicit LoaferSidebarUI(content::WebUI* web_ui);
  LoaferSidebarUI(const LoaferSidebarUI&) = delete;
  LoaferSidebarUI& operator=(const LoaferSidebarUI&) = delete;
  ~LoaferSidebarUI() override;

  // Required by DefaultTopChromeWebUIConfig.
  static constexpr std::string_view GetWebUIName() { return "LoaferSidebar"; }

  void BindInterface(
      mojo::PendingReceiver<loafer_sidebar::mojom::PageHandlerFactory>
          receiver);

  // Opens or shuts the downloads sheet (LOAF-83); nothing before the page
  // has connected.
  void ToggleDownloads();
  // Rings a part of the sidebar for the quick start (LOAF-181); "" none.
  void Highlight(const std::string& part);

 private:
  // loafer_sidebar::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_sidebar::mojom::Page> page,
      mojo::PendingReceiver<loafer_sidebar::mojom::PageHandler> receiver)
      override;

  std::unique_ptr<LoaferSidebarPageHandler> page_handler_;
  mojo::Receiver<loafer_sidebar::mojom::PageHandlerFactory>
      page_factory_receiver_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_SIDEBAR_UI_H_
