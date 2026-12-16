// Loafer: the site-controls panel WebUI (LOAF-13). Shown in a WebUI bubble
// over the page by LoaferSiteControlsHost, opened from the sliders button in
// the sidebar's search bar; reached as chrome://loafer-sitecontrols.top-chrome.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_UI_H_

#include <memory>
#include <string_view>

#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols.mojom.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_web_ui_controller.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"

inline constexpr char kChromeUILoaferSiteControlsHost[] =
    "loafer-sitecontrols.top-chrome";
inline constexpr char kChromeUILoaferSiteControlsURL[] =
    "chrome://loafer-sitecontrols.top-chrome/";

class LoaferSiteControlsUI;

class LoaferSiteControlsUIConfig
    : public DefaultTopChromeWebUIConfig<LoaferSiteControlsUI> {
 public:
  LoaferSiteControlsUIConfig()
      : DefaultTopChromeWebUIConfig(content::kChromeUIScheme,
                                    kChromeUILoaferSiteControlsHost) {}
  // The popup takes the page's size: 320px wide, as tall as what is in it.
  bool ShouldAutoResizeHost() override { return true; }
};

class LoaferSiteControlsPageHandler;

class LoaferSiteControlsUI
    : public TopChromeWebUIController,
      public loafer_sitecontrols::mojom::PageHandlerFactory {
 public:
  explicit LoaferSiteControlsUI(content::WebUI* web_ui);
  LoaferSiteControlsUI(const LoaferSiteControlsUI&) = delete;
  LoaferSiteControlsUI& operator=(const LoaferSiteControlsUI&) = delete;
  ~LoaferSiteControlsUI() override;

  static constexpr std::string_view GetWebUIName() {
    return "LoaferSiteControls";
  }

  void BindInterface(
      mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandlerFactory>
          receiver);

  LoaferSiteControlsPageHandler* page_handler() { return page_handler_.get(); }

 private:
  // loafer_sitecontrols::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_sitecontrols::mojom::Page> page,
      mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandler> receiver)
      override;

  std::unique_ptr<LoaferSiteControlsPageHandler> page_handler_;
  mojo::Receiver<loafer_sitecontrols::mojom::PageHandlerFactory>
      page_factory_receiver_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_UI_H_
