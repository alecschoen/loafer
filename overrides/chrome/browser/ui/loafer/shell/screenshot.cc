#include "chrome/browser/ui/loafer/shell/screenshot.h"

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "base/values.h"
#include "chrome/browser/download/download_prefs.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_features.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toasts/api/toast_id.h"
#include "chrome/browser/ui/toasts/toast_controller.h"
#include "chrome/browser/ui/toasts/toast_service.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "components/download/public/common/download_item.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/devtools_agent_host_client.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/clipboard/clipboard_buffer.h"
#include "ui/base/clipboard/scoped_clipboard_writer.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"

namespace loafer {

namespace {

// What a capture comes to: the picture for the clipboard and its PNG for
// the file. Empty when it failed.
struct Shot {
  SkBitmap bitmap;
  std::vector<uint8_t> png;
};

// Off the UI thread, both of them from whichever the capture gave.
Shot FromBitmap(SkBitmap bitmap) {
  Shot shot;
  shot.png = gfx::PNGCodec::EncodeBGRASkBitmap(bitmap, /*discard_transparency=*/true)
                 .value_or(std::vector<uint8_t>());
  shot.bitmap = std::move(bitmap);
  return shot;
}
Shot FromPng(std::vector<uint8_t> png) {
  Shot shot;
  shot.bitmap = gfx::PNGCodec::Decode(png);
  shot.png = std::move(png);
  return shot;
}

// "Screenshot example.com 2026-10-28 00.58.png" in |dir|, numbered if
// that's taken. Empty when it couldn't be written.
base::FilePath Write(base::FilePath dir,
                     std::string name,
                     std::vector<uint8_t> png) {
  if (!base::CreateDirectory(dir)) {
    return base::FilePath();
  }
  const base::FilePath path = base::GetUniquePath(dir.AppendASCII(name));
  if (path.empty() || !base::WriteFile(path, png)) {
    return base::FilePath();
  }
  return path;
}

std::string FileName(const GURL& url, bool full_page) {
  base::Time::Exploded t;
  base::Time::Now().LocalExplode(&t);
  std::string host(url.host());
  if (host.empty()) {
    host = url.SchemeIsFile() ? "file" : "page";
  }
  // A name for a file: nothing a path would read as a separator.
  for (char& c : host) {
    if (c == '/' || c == '\\' || c == ':') {
      c = '_';
    }
  }
  return base::StringPrintf("%s %s %04d-%02d-%02d %02d.%02d.png",
                            full_page ? "Full page screenshot" : "Screenshot",
                            host.c_str(), t.year, t.month, t.day_of_month,
                            t.hour, t.minute);
}

BrowserWindowInterface* WindowById(int32_t id) {
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (window->GetSessionID().id() == id) {
      return window;
    }
  }
  return nullptr;
}

void Toast(int32_t window_id, bool saved, std::u16string text) {
  BrowserWindowInterface* window = WindowById(window_id);
  ToastService* service = window ? ToastService::From(window) : nullptr;
  ToastController* toasts = service ? service->toast_controller() : nullptr;
  if (!toasts) {
    return;
  }
  ToastParams params(saved ? ToastId::kLoaferScreenshotSaved
                           : ToastId::kLoaferScreenshotCopied);
  params.body_string_override = std::move(text);
  toasts->MaybeShowToast(std::move(params));
}

// Listed in the downloads sheet as any finished download: the file is
// written already, so the item is made complete, as history loads one.
void List(base::WeakPtr<content::WebContents> contents,
          base::FilePath path,
          GURL page,
          int64_t size,
          uint32_t id) {
  if (!contents) {
    return;
  }
  content::BrowserContext* context = contents->GetBrowserContext();
  content::DownloadManager* manager = context->GetDownloadManager();
  if (!manager) {
    return;
  }
  const base::Time now = base::Time::Now();
  manager->CreateDownloadItem(
      base::Uuid::GenerateRandomV4().AsLowercaseString(), id, path, path,
      {page}, GURL(), content::StoragePartitionConfig::CreateDefault(context),
      page, GURL(), std::nullopt, "image/png", "image/png", now, now,
      std::string(), std::string(), size, size, std::string(),
      download::DownloadItem::COMPLETE,
      download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS,
      download::DOWNLOAD_INTERRUPT_REASON_NONE, /*opened=*/false, now,
      /*transient=*/false, {}, /*display_name=*/base::FilePath());
}

// A capture is in: copied, saved but in a private window, said.
void Done(base::WeakPtr<content::WebContents> contents,
          int32_t window_id,
          bool full_page,
          Shot shot) {
  const std::u16string what =
      full_page ? u"Full page screenshot" : u"Screenshot";
  if (!contents || shot.bitmap.drawsNothing() || shot.png.empty()) {
    Toast(window_id, false, u"Couldn't take the screenshot");
    return;
  }
  {
    ui::ScopedClipboardWriter writer(ui::ClipboardBuffer::kCopyPaste);
    writer.WriteImage(shot.bitmap);
  }
  Profile* profile =
      Profile::FromBrowserContext(contents->GetBrowserContext());
  if (profile->IsOffTheRecord()) {
    // Nothing of a private window outlives it.
    Toast(window_id, false, what + u" copied");
    return;
  }
  const GURL page = contents->GetLastCommittedURL();
  const int64_t size = static_cast<int64_t>(shot.png.size());
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&Write,
                     DownloadPrefs::FromBrowserContext(profile)->DownloadPath(),
                     FileName(page, full_page), std::move(shot.png)),
      base::BindOnce(
          [](base::WeakPtr<content::WebContents> contents, int32_t window_id,
             std::u16string what, GURL page, int64_t size,
             base::FilePath path) {
            if (path.empty()) {
              Toast(window_id, false, what + u" copied, but couldn't be saved");
              return;
            }
            if (contents) {
              if (content::DownloadManager* manager =
                      contents->GetBrowserContext()->GetDownloadManager()) {
                manager->GetNextId(
                    base::BindOnce(&List, contents, path, page, size));
              }
            }
            Toast(window_id, true, what + u" saved and copied");
          },
          contents, window_id, what, page, size));
}

// The whole page, through a DevTools session of the browser's own on it:
// Page.captureScreenshot beyond the viewport, which sizes the shot to the
// page as DevTools' full-size capture does. Owns itself until it answers.
class FullPageCapture : public content::DevToolsAgentHostClient {
 public:
  static void Start(content::WebContents* contents,
                    base::OnceCallback<void(std::vector<uint8_t>)> done) {
    auto* self = new FullPageCapture(std::move(done));
    self->host_ = content::DevToolsAgentHost::GetOrCreateFor(contents);
    if (!self->host_ || !self->host_->AttachClient(self)) {
      self->Finish({});
      return;
    }
    static constexpr char kCapture[] =
        R"({"id":1,"method":"Page.captureScreenshot",)"
        R"("params":{"format":"png","captureBeyondViewport":true}})";
    self->host_->DispatchProtocolMessage(
        self, base::as_byte_span(std::string_view(kCapture)));
  }

  // content::DevToolsAgentHostClient:
  void DispatchProtocolMessage(content::DevToolsAgentHost* host,
                               base::span<const uint8_t> message) override {
    std::optional<base::DictValue> reply = base::JSONReader::ReadDict(
        std::string_view(reinterpret_cast<const char*>(message.data()),
                         message.size()),
        base::JSON_PARSE_RFC);
    if (!reply || reply->FindInt("id") != 1) {
      return;  // an event, or not our answer
    }
    std::vector<uint8_t> png;
    if (const std::string* data = reply->FindStringByDottedPath("result.data")) {
      if (std::optional<std::vector<uint8_t>> bytes = base::Base64Decode(*data)) {
        png = std::move(*bytes);
      }
    }
    host_->DetachClient(this);
    Finish(std::move(png));
  }
  void AgentHostClosed(content::DevToolsAgentHost* host) override {
    Finish({});
  }

 private:
  explicit FullPageCapture(base::OnceCallback<void(std::vector<uint8_t>)> done)
      : done_(std::move(done)) {}
  ~FullPageCapture() override = default;

  void Finish(std::vector<uint8_t> png) {
    if (done_) {
      std::move(done_).Run(std::move(png));
    }
    delete this;
  }

  scoped_refptr<content::DevToolsAgentHost> host_;
  base::OnceCallback<void(std::vector<uint8_t>)> done_;
};

}  // namespace

bool CanScreenshot(content::WebContents* contents) {
  if (!contents || shell::IsPlaceholderTab(contents)) {
    return false;
  }
  const GURL& url = contents->GetLastCommittedURL();
  return url.SchemeIsHTTPOrHTTPS() || url.SchemeIsFile();
}

void TakeScreenshot(BrowserWindowInterface* window, bool full_page) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  tabs::TabInterface* tab = model ? model->GetActiveTab() : nullptr;
  content::WebContents* contents = tab ? tab->GetContents() : nullptr;
  if (!CanScreenshot(contents)) {
    return;
  }
  const int32_t window_id = window->GetSessionID().id();
  base::WeakPtr<content::WebContents> weak = contents->GetWeakPtr();
  if (full_page) {
    FullPageCapture::Start(
        contents,
        base::BindOnce(
            [](base::WeakPtr<content::WebContents> contents, int32_t window_id,
               std::vector<uint8_t> png) {
              base::ThreadPool::PostTaskAndReplyWithResult(
                  FROM_HERE, {base::TaskPriority::USER_VISIBLE},
                  base::BindOnce(&FromPng, std::move(png)),
                  base::BindOnce(&Done, contents, window_id, true));
            },
            weak, window_id));
    return;
  }
  content::RenderWidgetHostView* view = contents->GetRenderWidgetHostView();
  if (!view) {
    Toast(window_id, false, u"Couldn't take the screenshot");
    return;
  }
  view->CopyFromSurface(
      gfx::Rect(), gfx::Size(), base::Seconds(5),
      base::BindOnce(
          [](base::WeakPtr<content::WebContents> contents, int32_t window_id,
             const content::CopyFromSurfaceResult& result) {
            SkBitmap bitmap;
            if (result.has_value()) {
              bitmap = result->bitmap;
            }
            base::ThreadPool::PostTaskAndReplyWithResult(
                FROM_HERE, {base::TaskPriority::USER_VISIBLE},
                base::BindOnce(&FromBitmap, std::move(bitmap)),
                base::BindOnce(&Done, contents, window_id, false));
          },
          weak, window_id));
}

void ShowScreenshotDownloads(BrowserWindowInterface* window) {
  BrowserView* view =
      window ? BrowserView::GetBrowserViewForBrowser(window) : nullptr;
  if (view) {
    view->ToggleLoaferDownloads();
  }
}

}  // namespace loafer
