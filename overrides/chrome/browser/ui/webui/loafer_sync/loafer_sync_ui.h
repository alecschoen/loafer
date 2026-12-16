// Loafer's sync page (LOAF-428): chrome://loafer-sync, the network side of
// sync, loaded hidden by loafer::sync::SyncService. Opened anywhere else --
// typed into a tab -- it does nothing: its handler answers only the page
// the service hosts.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_UI_H_

#include <memory>

#include "chrome/browser/ui/webui/loafer_sync/loafer_sync.mojom.h"
#include "content/public/browser/webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "ui/webui/mojo_web_ui_controller.h"

inline constexpr char kChromeUILoaferSyncHost[] = "loafer-sync";

class LoaferSyncUI;

class LoaferSyncUIConfig : public content::DefaultWebUIConfig<LoaferSyncUI> {
 public:
  LoaferSyncUIConfig()
      : DefaultWebUIConfig(content::kChromeUIScheme, kChromeUILoaferSyncHost) {}
};

class LoaferSyncPageHandler;

class LoaferSyncUI : public ui::MojoWebUIController,
                     public loafer_sync::mojom::PageHandlerFactory {
 public:
  explicit LoaferSyncUI(content::WebUI* web_ui);
  LoaferSyncUI(const LoaferSyncUI&) = delete;
  LoaferSyncUI& operator=(const LoaferSyncUI&) = delete;
  ~LoaferSyncUI() override;

  void BindInterface(
      mojo::PendingReceiver<loafer_sync::mojom::PageHandlerFactory> receiver);

 private:
  // loafer_sync::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_sync::mojom::Page> page,
      mojo::PendingReceiver<loafer_sync::mojom::PageHandler> receiver) override;

  std::unique_ptr<LoaferSyncPageHandler> page_handler_;
  mojo::Receiver<loafer_sync::mojom::PageHandlerFactory> page_factory_receiver_{
      this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_UI_H_
