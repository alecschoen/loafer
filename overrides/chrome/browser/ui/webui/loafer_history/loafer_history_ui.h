// Loafer's own history page (LOAF-283), in a tab: chrome://loafer-history,
// reached as loafer://history (the product scheme's rewrite maps the host).
// Chromium's own page stays at chrome://history.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_UI_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_UI_H_

#include <memory>

#include "chrome/browser/ui/webui/loafer_history/loafer_history.mojom.h"
#include "content/public/browser/webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "ui/webui/mojo_web_ui_controller.h"

inline constexpr char kChromeUILoaferHistoryHost[] = "loafer-history";
// What Loafer opens and shows: the product scheme's own name for it.
inline constexpr char kLoaferHistoryURL[] = "loafer://history/";

class LoaferHistoryUI;

class LoaferHistoryUIConfig
    : public content::DefaultWebUIConfig<LoaferHistoryUI> {
 public:
  LoaferHistoryUIConfig()
      : DefaultWebUIConfig(content::kChromeUIScheme,
                           kChromeUILoaferHistoryHost) {}
};

class LoaferHistoryPageHandler;

class LoaferHistoryUI : public ui::MojoWebUIController,
                        public loafer_history::mojom::PageHandlerFactory {
 public:
  explicit LoaferHistoryUI(content::WebUI* web_ui);
  LoaferHistoryUI(const LoaferHistoryUI&) = delete;
  LoaferHistoryUI& operator=(const LoaferHistoryUI&) = delete;
  ~LoaferHistoryUI() override;

  void BindInterface(
      mojo::PendingReceiver<loafer_history::mojom::PageHandlerFactory>
          receiver);

 private:
  // loafer_history::mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<loafer_history::mojom::Page> page,
      mojo::PendingReceiver<loafer_history::mojom::PageHandler> receiver)
      override;

  std::unique_ptr<LoaferHistoryPageHandler> page_handler_;
  mojo::Receiver<loafer_history::mojom::PageHandlerFactory>
      page_factory_receiver_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_UI_H_
