#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/webui/favicon_source.h"
#include "chrome/browser/ui/webui/fileicon_source.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_page_handler.h"
#include "components/favicon_base/favicon_url_parser.h"
#include "content/public/browser/url_data_source.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/grit/loafer_sidebar_resources.h"
#include "chrome/grit/loafer_sidebar_resources_map.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/webui/webui_util.h"

// On by default since phase B: the shell IS the product. Turn off with
// --disable-features=LoaferShell to compare with stock vertical tabs.
BASE_FEATURE(kLoaferShell, base::FEATURE_ENABLED_BY_DEFAULT);

LoaferSidebarUI::LoaferSidebarUI(content::WebUI* web_ui)
    : TopChromeWebUIController(web_ui) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), kChromeUILoaferSidebarHost);
  webui::SetupWebUIDataSource(source, kLoaferSidebarResources,
                              IDR_LOAFER_SIDEBAR_SIDEBAR_HTML);
  // The motion switches, for loafer_motion.js (LOAF-331).
  loafer::motion::AddToSource(source);
  // The themes, for loafer_space_colors.ts (LOAF-594).
  loafer::shell::AddThemesToSource(source);
  // The frame draws the window's buttons itself -- Windows' own, in a strip
  // above the page (LOAF-471) -- so the sidebar's dots go.
  source->AddBoolean("loaferFrameButtons",
                     !loafer::shell::HideFrameCaptionButtons());
  // The menu row beside those buttons, or under them (LOAF-597): here from the
  // first paint, then OnTopOneLine().
  source->AddBoolean("loaferTopOneLine", loafer::shell::TopOneLine());
  // chrome://favicon2/ for tab, pin and favorite icons (phase F).
  content::URLDataSource::Add(
      Profile::FromWebUI(web_ui),
      std::make_unique<FaviconSource>(Profile::FromWebUI(web_ui),
                                      chrome::FaviconUrlFormat::kFavicon2));
  // chrome://fileicon/ for the downloads sheet's file icons (LOAF-83).
  content::URLDataSource::Add(Profile::FromWebUI(web_ui),
                              std::make_unique<FileIconSource>());
}

LoaferSidebarUI::~LoaferSidebarUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(LoaferSidebarUI)

void LoaferSidebarUI::BindInterface(
    mojo::PendingReceiver<loafer_sidebar::mojom::PageHandlerFactory>
        receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void LoaferSidebarUI::ToggleDownloads() {
  if (page_handler_) {
    page_handler_->ToggleDownloads();
  }
}

void LoaferSidebarUI::Highlight(const std::string& part) {
  if (page_handler_) {
    page_handler_->Highlight(part);
  }
}

void LoaferSidebarUI::CreatePageHandler(
    mojo::PendingRemote<loafer_sidebar::mojom::Page> page,
    mojo::PendingReceiver<loafer_sidebar::mojom::PageHandler> receiver) {
  // Set by LoaferSidebarWebView at hosting time; null if the WebUI is opened
  // outside the shell (e.g. by URL in a tab), in which case there is no tab
  // strip to bind and the sidebar stays on mock data.
  BrowserWindowInterface* browser =
      webui::GetBrowserWindowInterface(web_ui()->GetWebContents());
  if (!browser) {
    return;
  }
  page_handler_ = std::make_unique<LoaferSidebarPageHandler>(
      std::move(receiver), std::move(page), browser,
      web_ui()->GetWebContents());
}
