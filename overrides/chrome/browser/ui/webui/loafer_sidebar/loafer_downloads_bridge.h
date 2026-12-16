#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_DOWNLOADS_BRIDGE_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_DOWNLOADS_BRIDGE_H_

#include <cstdint>
#include <set>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar.mojom.h"
#include "components/download/content/public/all_download_item_notifier.h"

class Profile;

namespace content {
class WebContents;
}

// The downloads sheet's side in the browser (LOAF-83): watches the profile's
// downloads -- a private window's profile has its own -- and hands the
// sidebar the list, then what changed. Its actions are the downloads page's.
class LoaferDownloadsBridge
    : public download::AllDownloadItemNotifier::Observer {
 public:
  // |changed| is called with a batch to send: see Page.OnDownloadsChanged.
  using Changed =
      base::RepeatingCallback<void(std::vector<loafer_sidebar::mojom::DownloadPtr>,
                                   std::vector<uint32_t>,
                                   bool)>;
  // |sidebar| is the sidebar's page, which a retried download starts from,
  // as the downloads page's does.
  LoaferDownloadsBridge(Profile* profile,
                        content::WebContents* sidebar,
                        Changed changed);
  LoaferDownloadsBridge(const LoaferDownloadsBridge&) = delete;
  LoaferDownloadsBridge& operator=(const LoaferDownloadsBridge&) = delete;
  ~LoaferDownloadsBridge() override;

  // Sends the whole list.
  void SendAll();
  void Shown();
  void Run(uint32_t id, loafer_sidebar::mojom::DownloadAction action);
  void Clear();
  // A finished download's file, dragged out of the sheet (LOAF-314): a
  // native drag from the sidebar's page, to copy or to move. Returns when
  // the drag ends. Its file is then watched a while: gone, it was moved.
  void Drag(uint32_t id);

 private:
  // download::AllDownloadItemNotifier::Observer:
  void OnManagerInitialized(content::DownloadManager* manager) override;
  void OnDownloadCreated(content::DownloadManager* manager,
                         download::DownloadItem* item) override;
  void OnDownloadUpdated(content::DownloadManager* manager,
                         download::DownloadItem* item) override;
  void OnDownloadRemoved(content::DownloadManager* manager,
                         download::DownloadItem* item) override;

  // Whether |item| is listed: what the downloads page lists.
  bool Listed(download::DownloadItem* item) const;
  loafer_sidebar::mojom::DownloadPtr ToMojo(download::DownloadItem* item) const;
  // Moved (LOAF-314): its file went after a drop from the sheet. Saved by
  // GUID in the profile, kMovedDownloadsPref.
  bool Moved(download::DownloadItem* item) const;
  void SetMoved(download::DownloadItem* item, bool moved);
  // After a drop: whether the file of download |id| is still at |path|,
  // looked at again every kWatchStep until kWatchFor has passed.
  void WatchFile(uint32_t id, base::FilePath path, base::TimeTicks until);
  void OnFileChecked(uint32_t id,
                     base::FilePath path,
                     base::TimeTicks until,
                     bool exists);
  // |id| to go out in the next batch, sent at most every kBatch.
  void Mark(uint32_t id);
  void Schedule();
  void Flush();

  raw_ptr<Profile> profile_;
  base::WeakPtr<content::WebContents> sidebar_;
  Changed changed_;
  // Changed since the last batch; each looked up again when it goes out.
  std::set<uint32_t> dirty_;
  // Removed since the last batch.
  std::set<uint32_t> removed_;
  // The ids the sidebar has, so one no longer listed is sent as removed.
  std::set<uint32_t> sent_;
  // Moved downloads whose file was found back after Chromium had marked
  // them removed (LOAF-321): files again for the sheet, opened and shown by
  // path, as Chromium's flag holds until a restart.
  std::set<uint32_t> back_;
  bool flush_pending_ = false;
  // Last but the weak pointers: made, it may call OnManagerInitialized at
  // once, which needs everything above.
  download::AllDownloadItemNotifier notifier_;
  base::WeakPtrFactory<LoaferDownloadsBridge> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_DOWNLOADS_BRIDGE_H_
