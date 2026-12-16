// Loafer's own Settings page (LOAF-92, LOAF-190), shown in the Settings
// window (LoaferSettingsWindow); reached as
// chrome://loafer-settings.top-chrome. Its groups talk to the browser as
// Chromium's settings page does -- settingsPrivate and Chromium's own
// settings handlers -- so a group can move over from Chromium's page as it is
// (LOAF-92: a step towards Loafer's page replacing Chromium's).
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_UI_H_

#include <memory>
#include <string_view>

#include "chrome/browser/ui/webui/loafer_settings/loafer_settings.mojom.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_web_ui_controller.h"
#include "chrome/browser/ui/webui/top_chrome/top_chrome_webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"

inline constexpr char kChromeUILoaferSettingsHost[] =
    "loafer-settings.top-chrome";
inline constexpr char kChromeUILoaferSettingsURL[] =
    "chrome://loafer-settings.top-chrome/";

class LoaferSettingsUI;

class LoaferSettingsUIConfig
    : public DefaultTopChromeWebUIConfig<LoaferSettingsUI> {
 public:
  LoaferSettingsUIConfig()
      : DefaultTopChromeWebUIConfig(content::kChromeUIScheme,
                                    kChromeUILoaferSettingsHost) {}
};

class LoaferSettingsPageHandler;

class LoaferSettingsUI : public TopChromeWebUIController,
                         public loafer_settings::mojom::PageHandlerFactory {
 public:
  explicit LoaferSettingsUI(content::WebUI* web_ui);
  LoaferSettingsUI(const LoaferSettingsUI&) = delete;
  LoaferSettingsUI& operator=(const LoaferSettingsUI&) = delete;
  ~LoaferSettingsUI() override;

  static constexpr std::string_view GetWebUIName() { return "LoaferSettings"; }

  void BindInterface(
      mojo::PendingReceiver<loafer_settings::mojom::PageHandlerFactory>
          receiver);

 private:
  // loafer_settings::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_settings::mojom::Page> page,
      mojo::PendingReceiver<loafer_settings::mojom::PageHandler> receiver)
      override;

  std::unique_ptr<LoaferSettingsPageHandler> page_handler_;
  mojo::Receiver<loafer_settings::mojom::PageHandlerFactory>
      page_factory_receiver_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_UI_H_
