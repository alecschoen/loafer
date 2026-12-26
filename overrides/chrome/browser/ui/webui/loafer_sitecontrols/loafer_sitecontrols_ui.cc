#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_ui.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/webui/favicon_source.h"
#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_page_handler.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/grit/loafer_sitecontrols_resources.h"
#include "chrome/grit/loafer_sitecontrols_resources_map.h"
#include "components/favicon_base/favicon_url_parser.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/webui/webui_util.h"

LoaferSiteControlsUI::LoaferSiteControlsUI(content::WebUI* web_ui)
    : TopChromeWebUIController(web_ui) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), kChromeUILoaferSiteControlsHost);
  webui::SetupWebUIDataSource(source, kLoaferSitecontrolsResources,
                              IDR_LOAFER_SITECONTROLS_SITECONTROLS_HTML);
  // The motion switches, for loafer_motion.js (LOAF-331).
  loafer::motion::AddToSource(source);
  // The themes, for loafer_space_colors.ts (LOAF-594).
  loafer::shell::AddThemesToSource(source);
  // The site's favicon at the top of the panel.
  content::URLDataSource::Add(
      Profile::FromWebUI(web_ui),
      std::make_unique<FaviconSource>(Profile::FromWebUI(web_ui),
                                      chrome::FaviconUrlFormat::kFavicon2));
}

LoaferSiteControlsUI::~LoaferSiteControlsUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(LoaferSiteControlsUI)

void LoaferSiteControlsUI::BindInterface(
    mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandlerFactory>
        receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void LoaferSiteControlsUI::CreatePageHandler(
    mojo::PendingRemote<loafer_sitecontrols::mojom::Page> page,
    mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandler> receiver) {
  BrowserWindowInterface* browser =
      webui::GetBrowserWindowInterface(web_ui()->GetWebContents());
  if (!browser) {
    return;
  }
  page_handler_ = std::make_unique<LoaferSiteControlsPageHandler>(
      std::move(receiver), std::move(page), browser, this);
}
