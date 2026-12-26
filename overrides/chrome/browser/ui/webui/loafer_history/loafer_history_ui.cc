#include "chrome/browser/ui/webui/loafer_history/loafer_history_ui.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/webui/favicon_source.h"
#include "chrome/browser/ui/webui/loafer_history/loafer_history_page_handler.h"
#include "chrome/grit/loafer_history_resources.h"
#include "chrome/grit/loafer_history_resources_map.h"
#include "components/favicon_base/favicon_url_parser.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/webui/webui_util.h"

LoaferHistoryUI::LoaferHistoryUI(content::WebUI* web_ui)
    : ui::MojoWebUIController(web_ui) {
  Profile* profile = Profile::FromWebUI(web_ui);
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      profile, kChromeUILoaferHistoryHost);
  webui::SetupWebUIDataSource(source, kLoaferHistoryResources,
                              IDR_LOAFER_HISTORY_HISTORY_HTML);
  // The themes, for loafer_space_colors.ts (LOAF-594).
  loafer::shell::AddThemesToSource(source);
  // Each page's icon, as the sidebar's rows have theirs.
  content::URLDataSource::Add(
      profile, std::make_unique<FaviconSource>(
                   profile, chrome::FaviconUrlFormat::kFavicon2));
}

LoaferHistoryUI::~LoaferHistoryUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(LoaferHistoryUI)

void LoaferHistoryUI::BindInterface(
    mojo::PendingReceiver<loafer_history::mojom::PageHandlerFactory>
        receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void LoaferHistoryUI::CreatePageHandler(
    mojo::PendingRemote<loafer_history::mojom::Page> page,
    mojo::PendingReceiver<loafer_history::mojom::PageHandler> receiver) {
  page_handler_ = std::make_unique<LoaferHistoryPageHandler>(
      std::move(receiver), std::move(page), web_ui()->GetWebContents());
}
