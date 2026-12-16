#include "chrome/browser/ui/webui/loafer_sync/loafer_sync_ui.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/loafer_sync/loafer_sync_page_handler.h"
#include "chrome/grit/loafer_sync_resources.h"
#include "chrome/grit/loafer_sync_resources_map.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "services/network/public/mojom/content_security_policy.mojom.h"
#include "ui/webui/webui_util.h"

LoaferSyncUI::LoaferSyncUI(content::WebUI* web_ui)
    : ui::MojoWebUIController(web_ui) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), kChromeUILoaferSyncHost);
  webui::SetupWebUIDataSource(source, kLoaferSyncResources,
                              IDR_LOAFER_SYNC_SYNC_HTML);
  // The meeting point's WebSocket: wss, or ws on this computer for the
  // checks' local server (SyncService refuses any other ws:// address).
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ConnectSrc,
      "connect-src chrome://resources wss: ws://127.0.0.1:* ws://localhost:*;");
}

LoaferSyncUI::~LoaferSyncUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(LoaferSyncUI)

void LoaferSyncUI::BindInterface(
    mojo::PendingReceiver<loafer_sync::mojom::PageHandlerFactory> receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void LoaferSyncUI::CreatePageHandler(
    mojo::PendingRemote<loafer_sync::mojom::Page> page,
    mojo::PendingReceiver<loafer_sync::mojom::PageHandler> receiver) {
  page_handler_ = std::make_unique<LoaferSyncPageHandler>(
      std::move(receiver), std::move(page), web_ui()->GetWebContents());
}
