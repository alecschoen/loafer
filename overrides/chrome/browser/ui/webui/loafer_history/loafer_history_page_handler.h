#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_PAGE_HANDLER_H_

#include <memory>
#include <string>
#include <vector>

#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/webui/loafer_history/loafer_history.mojom.h"
#include "components/prefs/pref_change_registrar.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"

namespace content {
class WebContents;
}

namespace loafer {
class LoaferHistoryBridge;
}

// Loafer's history page (LOAF-283): the profile's history through
// LoaferHistoryBridge, and the colours of the space its tab is in.
class LoaferHistoryPageHandler : public loafer_history::mojom::PageHandler,
                                 public loafer::SpacesService::Observer {
 public:
  LoaferHistoryPageHandler(
      mojo::PendingReceiver<loafer_history::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_history::mojom::Page> page,
      content::WebContents* contents);
  LoaferHistoryPageHandler(const LoaferHistoryPageHandler&) = delete;
  LoaferHistoryPageHandler& operator=(const LoaferHistoryPageHandler&) =
      delete;
  ~LoaferHistoryPageHandler() override;

  // loafer_history::mojom::PageHandler:
  void Query(const std::string& text,
             double begin,
             double end,
             uint32_t max,
             QueryCallback callback) override;
  void Remove(std::vector<loafer_history::mojom::EntryPtr> entries) override;
  void RemoveSite(const std::string& host, double begin, double end) override;
  void OpenInNewTab(const GURL& url) override;
  void ClearBrowsingData() override;

  // loafer::SpacesService::Observer:
  void OnSpacesChanged() override;
  void OnActiveSpaceChanged(int32_t window_id, int32_t space_id) override;
  void OnTabSpaceChanged(content::WebContents* contents) override;

 private:
  void PushLook();

  mojo::Receiver<loafer_history::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_history::mojom::Page> page_;
  // The person's own themes, for the page (LOAF-592).
  base::CallbackListSubscription own_themes_;
  raw_ptr<content::WebContents> contents_;
  std::unique_ptr<loafer::LoaferHistoryBridge> history_;
  std::string last_look_;
  // Settings' interface font (LOAF-326), in Local State.
  PrefChangeRegistrar local_prefs_;
  base::ScopedObservation<loafer::SpacesService,
                          loafer::SpacesService::Observer>
      spaces_observation_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_PAGE_HANDLER_H_
