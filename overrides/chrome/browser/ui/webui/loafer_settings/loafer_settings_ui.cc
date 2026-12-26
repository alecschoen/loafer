#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_ui.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/autofill/chrome_autofill_client.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_index.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_page_handler.h"
#include "chrome/browser/ui/webui/settings/downloads_handler.h"
#include "chrome/browser/ui/webui/settings/font_handler.h"
#include "chrome/browser/ui/webui/settings/import_data_handler.h"
#include "chrome/browser/ui/webui/settings/loafer_shortcuts_handler.h"
#include "chrome/browser/ui/webui/settings/loafer_webstore_handler.h"
#include "chrome/browser/ui/webui/settings/loafer_widevine_handler.h"
#include "chrome/browser/ui/webui/settings/protocol_handlers_handler.h"
#include "chrome/browser/ui/webui/settings/safety_hub_handler.h"
#include "chrome/browser/ui/webui/settings/search_engines_handler.h"
#include "chrome/browser/ui/webui/settings/settings_clear_browsing_data_handler.h"
#include "chrome/browser/ui/webui/settings/settings_default_browser_handler.h"
#include "chrome/browser/ui/webui/settings/settings_security_key_handler.h"
#include "chrome/browser/ui/webui/settings/settings_secure_dns_handler.h"
#include "chrome/browser/ui/webui/settings/settings_startup_pages_handler.h"
#include "chrome/browser/ui/webui/settings/site_settings_handler.h"
#include "chrome/browser/ui/webui/settings/system_handler.h"
#include "chrome/grit/loafer_settings_resources.h"
#include "chrome/grit/loafer_settings_resources_map.h"
#include "chrome/grit/loafer_sidebar_resources.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/webui/webui_util.h"

LoaferSettingsUI::LoaferSettingsUI(content::WebUI* web_ui)
    // chrome.send on: Chromium's settings handlers speak it (LOAF-191).
    : TopChromeWebUIController(web_ui, /*enable_chrome_send=*/true) {
  content::WebUIDataSource* source = content::WebUIDataSource::CreateAndAdd(
      Profile::FromWebUI(web_ui), kChromeUILoaferSettingsHost);
  webui::SetupWebUIDataSource(source, kLoaferSettingsResources,
                              IDR_LOAFER_SETTINGS_SETTINGS_HTML);
  // The motion switches, for loafer_motion.js (LOAF-331).
  loafer::motion::AddToSource(source);
  // The themes, for loafer_space_colors.ts (LOAF-594).
  loafer::shell::AddThemesToSource(source);
  // The sidebar's own style sheets, for the preview of a theme being made
  // (LOAF-592).
  source->AddResourcePath("preview/sidebar.css",
                          IDR_LOAFER_SIDEBAR_SIDEBAR_CSS);
  source->AddResourcePath("preview/themes.css",
                          IDR_LOAFER_SIDEBAR_THEMES_CSS);
  // Windows' own buttons are drawn over the page's top right (LOAF-481), as
  // the main window's frame draws them (LOAF-471): the page's dots go.
  source->AddBoolean("loaferFrameButtons",
                     !loafer::shell::HideFrameCaptionButtons());
  // Loafer's own blocks, moved here from Chromium's page (LOAF-191) with
  // the handlers they always had: Shortcuts, the Chrome Web Store's mode
  // (LOAF-91) and Widevine's (LOAF-8).
  Profile* profile = Profile::FromWebUI(web_ui);
  web_ui->AddMessageHandler(
      std::make_unique<settings::LoaferShortcutsHandler>());
  web_ui->AddMessageHandler(
      std::make_unique<settings::LoaferWebstoreHandler>(profile));
  web_ui->AddMessageHandler(
      std::make_unique<settings::LoaferWidevineHandler>(profile));
  // Chromium's settings people change most (LOAF-192), with Chromium's own
  // handlers: the search engine, the download folder, secure DNS. Their
  // prefs go through settingsPrivate, as on Chromium's page.
  web_ui->AddMessageHandler(
      std::make_unique<settings::SearchEnginesHandler>(profile));
  web_ui->AddMessageHandler(
      std::make_unique<settings::DownloadsHandler>(profile));
  web_ui->AddMessageHandler(std::make_unique<settings::SecureDnsHandler>());
  // Clear on quit and the sites kept through it (LOAF-69), and Site
  // settings (LOAF-271): defaults, exceptions, all sites, zoom levels and
  // devices, as Chromium's site settings reach them.
  web_ui->AddMessageHandler(
      std::make_unique<settings::SiteSettingsHandler>(profile));
  // Whether Loafer is the default browser, and "Make default" (LOAF-269).
  web_ui->AddMessageHandler(
      std::make_unique<settings::DefaultBrowserHandler>());
  // The system's fonts, for Look and feel's font pickers (LOAF-270).
  web_ui->AddMessageHandler(std::make_unique<settings::FontHandler>(profile));
  // Clear browsing data, as Loafer's own dialog (LOAF-272).
  web_ui->AddMessageHandler(
      std::make_unique<settings::ClearBrowsingDataHandler>(web_ui, profile));
  // Safety check's local parts, in Site settings (LOAF-290): the
  // permissions taken back from unused sites, and noisy notification sites.
  web_ui->AddMessageHandler(std::make_unique<SafetyHubHandler>(profile));
  // Security keys, in Privacy (LOAF-287): PIN, reset, the sign-in data on
  // the key and its fingerprints.
  web_ui->AddMessageHandler(std::make_unique<settings::SecurityKeysPINHandler>());
  web_ui->AddMessageHandler(std::make_unique<settings::SecurityKeysResetHandler>());
  web_ui->AddMessageHandler(
      std::make_unique<settings::SecurityKeysCredentialHandler>());
  web_ui->AddMessageHandler(
      std::make_unique<settings::SecurityKeysBioEnrollmentHandler>());
  // On startup's list of pages to open (LOAF-273), only on Chromium's page
  // before.
  web_ui->AddMessageHandler(
      std::make_unique<settings::StartupPagesHandler>(web_ui));
  // Import from other browsers, and the desktop's proxy settings
  // (LOAF-272 parts D and E).
  web_ui->AddMessageHandler(std::make_unique<settings::ImportDataHandler>());
  web_ui->AddMessageHandler(std::make_unique<settings::SystemHandler>());
  // The sites that open mailto: and other links, in Site settings
  // (LOAF-271).
  web_ui->AddMessageHandler(
      std::make_unique<settings::ProtocolHandlersHandler>(profile));
  // Autofill's addresses (LOAF-272 part C): chrome.autofillPrivate finds
  // them through the calling page's autofill client, which a tab gets from
  // its TabHelpers and this window doesn't -- without one every call says
  // "address data manager unavailable".
  autofill::ChromeAutofillClient::CreateForWebContents(
      web_ui->GetWebContents());
}

LoaferSettingsUI::~LoaferSettingsUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(LoaferSettingsUI)

void LoaferSettingsUI::BindInterface(
    mojo::PendingReceiver<loafer_settings::mojom::PageHandlerFactory>
        receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void LoaferSettingsUI::CreatePageHandler(
    mojo::PendingRemote<loafer_settings::mojom::Page> page,
    mojo::PendingReceiver<loafer_settings::mojom::PageHandler> receiver) {
  page_handler_ = std::make_unique<LoaferSettingsPageHandler>(
      std::move(receiver), std::move(page), web_ui()->GetWebContents());
  // The page loaded hidden for the command bar's @settings (LOAF-315)
  // answers it from now on.
  LoaferSettingsIndex::OnPageReady(web_ui()->GetWebContents(),
                                   page_handler_->page());
}
