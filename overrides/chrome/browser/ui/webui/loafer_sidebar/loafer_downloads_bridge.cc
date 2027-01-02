#include "chrome/browser/ui/webui/loafer_sidebar/loafer_downloads_bridge.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/current_thread.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/download/download_crx_util.h"
#include "chrome/browser/download/download_item_model.h"
#include "chrome/browser/icon_manager.h"
#include "chrome/browser/platform_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "components/download/public/common/download_item.h"
#include "components/download/public/common/download_url_parameters.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "ui/aura/client/drag_drop_client.h"
#include "ui/aura/window.h"
#include "ui/base/clipboard/file_info.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom-shared.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/display/screen.h"
#include "ui/gfx/image/image.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/views/button_drag_utils.h"
#include "url/gurl.h"

namespace {

namespace mojom = loafer_sidebar::mojom;

// How often a running download's progress goes out: the ring and the sheet
// move four times a second, not at every read from the network.
constexpr base::TimeDelta kBatch = base::Milliseconds(250);

// After a drop from the sheet, how long and how often its file is looked
// for (LOAF-314). What the drop reports isn't enough: Chromium offers copy
// and move, never Wayland's "ask", and Dolphin asks after the drop, so a
// move can be reported as a copy or the other way round. A file gone soon
// after was moved by it.
constexpr base::TimeDelta kWatchFor = base::Minutes(1);
constexpr base::TimeDelta kWatchStep = base::Seconds(1);

// |moved|: Loafer's Moved (LOAF-314). |back|: its file found back after
// Chromium marked it removed, which Chromium never takes back in a session
// (LOAF-321): a file again all the same.
mojom::DownloadState StateOf(download::DownloadItem* item,
                             bool moved,
                             bool back) {
  switch (item->GetState()) {
    case download::DownloadItem::IN_PROGRESS:
      if (item->IsDangerous() || item->IsInsecure()) {
        return mojom::DownloadState::kDangerous;
      }
      return item->IsPaused() ? mojom::DownloadState::kPaused
                              : mojom::DownloadState::kInProgress;
    case download::DownloadItem::COMPLETE:
      if (moved) {
        return mojom::DownloadState::kMoved;
      }
      return item->GetFileExternallyRemoved() && !back
                 ? mojom::DownloadState::kFileGone
                 : mojom::DownloadState::kComplete;
    case download::DownloadItem::CANCELLED:
      return mojom::DownloadState::kCancelled;
    case download::DownloadItem::INTERRUPTED:
      return mojom::DownloadState::kInterrupted;
    case download::DownloadItem::MAX_DOWNLOAD_STATE:
      break;
  }
  return mojom::DownloadState::kCancelled;
}

// The site a download that asks is from (LOAF-671): where the file came from,
// or for one a page made itself (blob:, data:), the page.
std::string SiteOf(download::DownloadItem* item) {
  if (item->GetURL().SchemeIsHTTPOrHTTPS()) {
    return item->GetURL().GetHost();
  }
  if (item->GetRequestInitiator() && !item->GetRequestInitiator()->opaque()) {
    return item->GetRequestInitiator()->host();
  }
  return item->GetTabUrl().SchemeIsHTTPOrHTTPS() ? item->GetTabUrl().GetHost()
                                                 : std::string();
}

}  // namespace

LoaferDownloadsBridge::LoaferDownloadsBridge(Profile* profile,
                                             content::WebContents* sidebar,
                                             Changed changed)
    : profile_(profile),
      sidebar_(sidebar->GetWeakPtr()),
      changed_(std::move(changed)),
      notifier_(profile->GetDownloadManager(), this) {}

LoaferDownloadsBridge::~LoaferDownloadsBridge() = default;

bool LoaferDownloadsBridge::Listed(download::DownloadItem* item) const {
  return !item->IsTemporary() && !item->IsTransient() &&
         !item->GetFileNameToReportUser().empty() &&
         !item->GetTargetFilePath().empty() && !item->GetURL().is_empty() &&
         !download_crx_util::IsTrustedExtensionDownload(profile_, *item) &&
         DownloadItemModel(item).ShouldShowInUi();
}

mojom::DownloadPtr LoaferDownloadsBridge::ToMojo(
    download::DownloadItem* item) const {
  auto d = mojom::Download::New();
  d->id = item->GetId();
  d->name = item->GetFileNameToReportUser().AsUTF8Unsafe();
  d->path = item->GetTargetFilePath().AsUTF8Unsafe();
  d->url = item->GetURL();
  d->state = StateOf(item, Moved(item), back_.contains(item->GetId()));
  d->received = item->GetReceivedBytes();
  d->total = item->GetTotalBytes() > 0 ? item->GetTotalBytes() : -1;
  d->speed = item->GetState() == download::DownloadItem::IN_PROGRESS &&
                     !item->IsPaused()
                 ? item->CurrentSpeed()
                 : 0;
  base::TimeDelta left;
  d->time_left = d->speed > 0 && item->TimeRemaining(&left)
                     ? left.InMillisecondsF()
                     : -1;
  if (d->state == mojom::DownloadState::kInterrupted) {
    d->failure = base::UTF16ToUTF8(DownloadItemModel(item).GetInterruptDescription());
  }
  d->resumable = item->CanResume();
  d->start_time = item->GetStartTime().InMillisecondsFSinceUnixEpoch();
  if (d->state == mojom::DownloadState::kDangerous) {
    d->program = item->IsDangerous();
    d->insecure = item->IsInsecure();
    d->site = SiteOf(item);
  }
  return d;
}

void LoaferDownloadsBridge::SendAll() {
  dirty_.clear();
  removed_.clear();
  sent_.clear();
  std::vector<mojom::DownloadPtr> all;
  content::DownloadManager* manager = notifier_.GetManager();
  if (manager) {
    download::SimpleDownloadManager::DownloadVector items;
    manager->GetAllDownloads(&items);
    for (download::DownloadItem* item : items) {
      if (Listed(item)) {
        sent_.insert(item->GetId());
        all.push_back(ToMojo(item));
      }
    }
  }
  std::sort(all.begin(), all.end(), [](const auto& a, const auto& b) {
    return a->start_time > b->start_time;
  });
  changed_.Run(std::move(all), {}, true);
}

void LoaferDownloadsBridge::Mark(uint32_t id) {
  dirty_.insert(id);
  Schedule();
}

void LoaferDownloadsBridge::Schedule() {
  if (flush_pending_) {
    return;
  }
  flush_pending_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&LoaferDownloadsBridge::Flush, weak_factory_.GetWeakPtr()),
      kBatch);
}

void LoaferDownloadsBridge::Flush() {
  flush_pending_ = false;
  std::vector<mojom::DownloadPtr> changed;
  std::vector<uint32_t> removed(removed_.begin(), removed_.end());
  for (uint32_t id : removed_) {
    sent_.erase(id);
  }
  removed_.clear();
  content::DownloadManager* manager = notifier_.GetManager();
  for (uint32_t id : dirty_) {
    download::DownloadItem* item = manager ? manager->GetDownload(id) : nullptr;
    if (item && Listed(item)) {
      sent_.insert(id);
      changed.push_back(ToMojo(item));
    } else if (sent_.erase(id)) {
      // No longer listed: hidden, made temporary, or gone.
      removed.push_back(id);
    }
  }
  dirty_.clear();
  if (changed.empty() && removed.empty()) {
    return;
  }
  changed_.Run(std::move(changed), std::move(removed), false);
}

void LoaferDownloadsBridge::OnManagerInitialized(
    content::DownloadManager* manager) {
  // The history has loaded: the older downloads are there now.
  SendAll();
}

void LoaferDownloadsBridge::OnDownloadCreated(content::DownloadManager* manager,
                                              download::DownloadItem* item) {
  removed_.erase(item->GetId());
  Mark(item->GetId());
}

void LoaferDownloadsBridge::OnDownloadUpdated(content::DownloadManager* manager,
                                              download::DownloadItem* item) {
  Mark(item->GetId());
}

void LoaferDownloadsBridge::OnDownloadRemoved(content::DownloadManager* manager,
                                              download::DownloadItem* item) {
  SetMoved(item, false);
  back_.erase(item->GetId());
  dirty_.erase(item->GetId());
  if (sent_.count(item->GetId())) {
    removed_.insert(item->GetId());
    Schedule();
  }
}

void LoaferDownloadsBridge::Shown() {
  content::DownloadManager* manager = notifier_.GetManager();
  if (!manager) {
    return;
  }
  // Marks the downloads whose file was deleted; each one updates.
  manager->CheckForHistoryFilesRemoval();
  // A moved file put back where it was is there again (LOAF-314).
  download::SimpleDownloadManager::DownloadVector items;
  manager->GetAllDownloads(&items);
  for (download::DownloadItem* item : items) {
    if (Moved(item) || back_.contains(item->GetId())) {
      WatchFile(item->GetId(), item->GetTargetFilePath(), base::TimeTicks());
    }
  }
}

bool LoaferDownloadsBridge::Moved(download::DownloadItem* item) const {
  const base::ListValue& moved =
      profile_->GetPrefs()->GetList(loafer::shell::kMovedDownloadsPref);
  return item->GetState() == download::DownloadItem::COMPLETE &&
         std::ranges::contains(moved, base::Value(item->GetGuid()));
}

void LoaferDownloadsBridge::SetMoved(download::DownloadItem* item, bool moved) {
  if (Moved(item) == moved ||
      (moved && item->GetState() != download::DownloadItem::COMPLETE)) {
    return;
  }
  ScopedListPrefUpdate update(profile_->GetPrefs(),
                              loafer::shell::kMovedDownloadsPref);
  if (moved) {
    back_.erase(item->GetId());
    update->Append(item->GetGuid());
  } else {
    update->EraseValue(base::Value(item->GetGuid()));
  }
  Mark(item->GetId());
}

void LoaferDownloadsBridge::Drag(uint32_t id) {
  content::DownloadManager* manager = notifier_.GetManager();
  download::DownloadItem* item = manager ? manager->GetDownload(id) : nullptr;
  if (!item || !Listed(item) || !sidebar_ ||
      item->GetState() != download::DownloadItem::COMPLETE || Moved(item) ||
      (item->GetFileExternallyRemoved() && !back_.contains(id))) {
    return;
  }
  gfx::NativeView view = sidebar_->GetNativeView();
  aura::Window* root = view ? view->GetRootWindow() : nullptr;
  aura::client::DragDropClient* client =
      root ? aura::client::GetDragDropClient(root) : nullptr;
  if (!client) {
    return;
  }
  // As chrome://downloads' DragDownloadItem() (drag_download_item_aura.cc):
  // the file, its icon and name for the image. Move allowed too: the file
  // manager does the moving, the browser only hands it the path.
  const base::FilePath path = item->GetTargetFilePath();
  gfx::Image* icon = g_browser_process->icon_manager()->LookupIconFromFilepath(
      path, IconLoader::NORMAL,
      display::Screen::Get()->GetPreferredScaleFactorForView(view).value_or(
          1.0f));
  auto data = std::make_unique<ui::OSExchangeData>();
  button_drag_utils::SetDragImage(
      GURL(), item->GetFileNameToReportUser().BaseName().LossyDisplayName(),
      icon ? icon->AsImageSkia() : gfx::ImageSkia(), nullptr, data.get());
  data->SetFilenames({ui::FileInfo(path, item->GetFileNameToReportUser())});
  base::WeakPtr<LoaferDownloadsBridge> self = weak_factory_.GetWeakPtr();
  {
    // Blocks in a nested loop until the drop, which must run tasks: a drop
    // on one of Loafer's own pages is handled meanwhile.
    base::CurrentThread::ScopedAllowApplicationTasksInNativeNestedLoop allow;
    client->StartDragAndDrop(
        std::move(data), root, view,
        display::Screen::Get()->GetCursorScreenPoint(),
        ui::DragDropTypes::DRAG_COPY | ui::DragDropTypes::DRAG_MOVE |
            ui::DragDropTypes::DRAG_LINK,
        ui::mojom::DragEventSource::kMouse);
  }
  // The sidebar, and this with it, may have gone during the drag.
  if (!self) {
    return;
  }
  // Watched whatever the drop reported (LOAF-477): Explorer can report
  // nothing for a move it made itself on the same drive, or for a drop it
  // finishes later. A drag let go of nowhere costs a minute of looks.
  WatchFile(id, path, base::TimeTicks::Now() + kWatchFor);
}

void LoaferDownloadsBridge::WatchFile(uint32_t id,
                                      base::FilePath path,
                                      base::TimeTicks until) {
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&base::PathExists, path),
      base::BindOnce(&LoaferDownloadsBridge::OnFileChecked,
                     weak_factory_.GetWeakPtr(), id, path, until));
}

void LoaferDownloadsBridge::OnFileChecked(uint32_t id,
                                          base::FilePath path,
                                          base::TimeTicks until,
                                          bool exists) {
  content::DownloadManager* manager = notifier_.GetManager();
  download::DownloadItem* item = manager ? manager->GetDownload(id) : nullptr;
  if (!item || item->GetTargetFilePath() != path) {
    return;
  }
  if (Moved(item)) {
    // Looked at as the sheet opened: back, or still gone. Back after
    // Chromium marked it removed, it's a file for Loafer alone (LOAF-321).
    if (exists) {
      if (item->GetFileExternallyRemoved()) {
        back_.insert(id);
      }
      SetMoved(item, false);
    }
    return;
  }
  if (back_.contains(id)) {
    // Found back once; gone again since, it's Chromium's "Moved or deleted".
    if (!exists) {
      back_.erase(id);
      Mark(id);
    }
    return;
  }
  if (!exists) {
    SetMoved(item, true);
    return;
  }
  if (base::TimeTicks::Now() < until) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&LoaferDownloadsBridge::WatchFile,
                       weak_factory_.GetWeakPtr(), id, path, until),
        kWatchStep);
  }
}

void LoaferDownloadsBridge::Run(uint32_t id, mojom::DownloadAction action) {
  content::DownloadManager* manager = notifier_.GetManager();
  download::DownloadItem* item = manager ? manager->GetDownload(id) : nullptr;
  if (!item || !Listed(item)) {
    return;
  }
  switch (action) {
    case mojom::DownloadAction::kPause:
      item->Pause();
      break;
    case mojom::DownloadAction::kResume:
      item->Resume(/*user_resume=*/true);
      break;
    case mojom::DownloadAction::kCancel:
      item->Cancel(/*user_cancel=*/true);
      break;
    case mojom::DownloadAction::kOpen:
      if (back_.contains(id)) {
        // Chromium refuses a download it marked removed (LOAF-321): the
        // file itself, opened as the download would be.
        platform_util::OpenItem(profile_, item->GetTargetFilePath(),
                                platform_util::OPEN_FILE, base::DoNothing());
        break;
      }
      // Not finished yet: opens when it is.
      item->OpenDownload();
      break;
    case mojom::DownloadAction::kShowInFolder:
      if (back_.contains(id)) {
        platform_util::ShowItemInFolder(profile_, item->GetTargetFilePath());
        break;
      }
      item->ShowDownloadInShell();
      break;
    case mojom::DownloadAction::kRemove:
      // A running one is cancelled first, as its × says; a dangerous one
      // not kept is discarded, its file deleted. Otherwise only the entry
      // goes.
      item->Remove();
      break;
    case mojom::DownloadAction::kKeep:
      // One answer for both reasons to ask.
      if (item->IsInsecure()) {
        item->ValidateInsecureDownload();
      }
      if (item->IsDangerous()) {
        item->ValidateDangerousDownload();
      }
      break;
    case mojom::DownloadAction::kRetry: {
      if (!sidebar_) {
        return;
      }
      net::NetworkTrafficAnnotationTag traffic_annotation =
          net::DefineNetworkTrafficAnnotation("loafer_downloads_sheet", R"(
            semantics {
              sender: "The sidebar's downloads sheet."
              description: "Retrying a download."
              trigger:
                "The user selects Retry on a cancelled or failed download in "
                "the sidebar's downloads sheet."
              data: "None."
              destination: WEBSITE
            }
            policy {
              cookies_allowed: YES
              cookies_store: "user"
              setting:
                "This feature cannot be disabled by settings, but it's only "
                "triggered by user request."
              policy_exception_justification: "Not implemented."
            })");
      // As the downloads page's Retry: the first request's initiator, so
      // it isn't taken for one made by the sidebar.
      auto params = sidebar_->GetPrimaryMainFrame()->CreateDownloadUrlParameters(
          item->GetURL(), traffic_annotation);
      params->set_content_initiated(true);
      params->set_initiator(item->GetRequestInitiator());
      params->set_download_source(download::DownloadSource::RETRY);
      // In the storage it was first asked for in, its space's, not the
      // sidebar's (LOAF-681): signed in as there, or not at all.
      params->set_loafer_embedder_download_data(
          item->GetSerializedEmbedderDownloadData());
      params->set_has_user_gesture(true);
      manager->DownloadUrl(std::move(params));
      break;
    }
  }
}

void LoaferDownloadsBridge::Clear() {
  content::DownloadManager* manager = notifier_.GetManager();
  if (!manager) {
    return;
  }
  download::SimpleDownloadManager::DownloadVector items;
  manager->GetAllDownloads(&items);
  std::vector<uint32_t> ids;
  for (download::DownloadItem* item : items) {
    if (Listed(item) &&
        item->GetState() != download::DownloadItem::IN_PROGRESS) {
      ids.push_back(item->GetId());
    }
  }
  // Looked up again: a removal can take others with it.
  for (uint32_t id : ids) {
    if (download::DownloadItem* item = manager->GetDownload(id)) {
      item->Remove();
    }
  }
}
