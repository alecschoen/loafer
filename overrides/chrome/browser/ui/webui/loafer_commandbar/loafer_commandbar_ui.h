// Loafer: the floating command bar WebUI (phase D). Shown in a WebUI bubble
// by LoaferCommandBarHost; reached as chrome://loafer-commandbar.top-chrome.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_UI_H_

#include <memory>
#include <string_view>

#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar.mojom.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_web_ui_controller.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"

inline constexpr char kChromeUILoaferCommandBarHost[] =
    "loafer-commandbar.top-chrome";
inline constexpr char kChromeUILoaferCommandBarURL[] =
    "chrome://loafer-commandbar.top-chrome/";

class LoaferCommandBarUI;

class LoaferCommandBarUIConfig
    : public DefaultTopChromeWebUIConfig<LoaferCommandBarUI> {
 public:
  LoaferCommandBarUIConfig()
      : DefaultTopChromeWebUIConfig(content::kChromeUIScheme,
                                    kChromeUILoaferCommandBarHost) {}
  // The bubble takes the page's size (640 x content). Without this the
  // default is false and the bubble sits at its 25 px minimum: a circle.
  bool ShouldAutoResizeHost() override { return true; }
};

class LoaferCommandBarPageHandler;

class LoaferCommandBarUI
    : public TopChromeWebUIController,
      public loafer_commandbar::mojom::PageHandlerFactory {
 public:
  explicit LoaferCommandBarUI(content::WebUI* web_ui);
  LoaferCommandBarUI(const LoaferCommandBarUI&) = delete;
  LoaferCommandBarUI& operator=(const LoaferCommandBarUI&) = delete;
  ~LoaferCommandBarUI() override;

  static constexpr std::string_view GetWebUIName() { return "LoaferCommandBar"; }

  void BindInterface(
      mojo::PendingReceiver<loafer_commandbar::mojom::PageHandlerFactory>
          receiver);

  // The window's colours changed: the open page takes them (LOAF-181).
  void LookChanged();

 private:
  // loafer_commandbar::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_commandbar::mojom::Page> page,
      mojo::PendingReceiver<loafer_commandbar::mojom::PageHandler> receiver)
      override;

  std::unique_ptr<LoaferCommandBarPageHandler> page_handler_;
  mojo::Receiver<loafer_commandbar::mojom::PageHandlerFactory>
      page_factory_receiver_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_UI_H_
