#include "chrome/browser/ui/webui/loafer_history/loafer_history_page_handler.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/webui/loafer_history/loafer_history_bridge.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"

namespace {

base::Time FromJs(double ms) {
  return ms > 0 ? base::Time::FromMillisecondsSinceUnixEpoch(ms) : base::Time();
}

}  // namespace

LoaferHistoryPageHandler::LoaferHistoryPageHandler(
    mojo::PendingReceiver<loafer_history::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_history::mojom::Page> page,
    content::WebContents* contents)
    : receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      contents_(contents) {
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  if (loafer::SpacesService* spaces =
          loafer::SpacesServiceFactory::GetForProfile(profile)) {
    spaces_observation_.Observe(spaces);
  }
  own_themes_ = loafer::shell::PushOwnThemes(base::BindRepeating(
      [](LoaferHistoryPageHandler* self, const std::string& themes) {
        self->page_->OnThemes(themes);
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
  if (profile->IsOffTheRecord()) {
    page_->OnPrivate();
  }
  history_ = std::make_unique<loafer::LoaferHistoryBridge>(
      profile,
      base::BindRepeating(
          [](LoaferHistoryPageHandler* self) {
            self->page_->OnHistoryChanged();
          },
          // |history_| is ours and goes with us.
          base::Unretained(this)));
  if (PrefService* local_state = g_browser_process->local_state()) {
    local_prefs_.Init(local_state);
    for (const char* pref :
         {loafer::shell::kUiFontPref, loafer::shell::kThemePref}) {
      local_prefs_.Add(pref,
                       base::BindRepeating(&LoaferHistoryPageHandler::PushLook,
                                           base::Unretained(this)));
    }
  }
  PushLook();
}

LoaferHistoryPageHandler::~LoaferHistoryPageHandler() = default;

void LoaferHistoryPageHandler::Query(const std::string& text,
                                     double begin,
                                     double end,
                                     uint32_t max,
                                     QueryCallback callback) {
  history_->Query(
      base::UTF8ToUTF16(text), FromJs(begin), FromJs(end),
      static_cast<int>(max),
      base::BindOnce(
          [](QueryCallback callback, std::vector<loafer::HistoryEntry> entries,
             bool reached_beginning) {
            std::vector<loafer_history::mojom::EntryPtr> out;
            out.reserve(entries.size());
            for (const loafer::HistoryEntry& e : entries) {
              auto entry = loafer_history::mojom::Entry::New();
              entry->url = e.url;
              entry->title = base::UTF16ToUTF8(e.title);
              entry->time = e.time.InMillisecondsFSinceUnixEpoch();
              out.push_back(std::move(entry));
            }
            std::move(callback).Run(std::move(out), reached_beginning);
          },
          std::move(callback)));
}

void LoaferHistoryPageHandler::Remove(
    std::vector<loafer_history::mojom::EntryPtr> entries) {
  std::vector<loafer::HistoryEntry> remove;
  for (const auto& e : entries) {
    if (e && e->url.is_valid()) {
      remove.push_back({e->url, std::u16string(), FromJs(e->time)});
    }
  }
  history_->Remove(remove);
}

void LoaferHistoryPageHandler::RemoveSite(const std::string& host,
                                          double begin,
                                          double end) {
  history_->RemoveSite(host, FromJs(begin), FromJs(end));
}

void LoaferHistoryPageHandler::OpenInNewTab(const GURL& url) {
  BrowserWindowInterface* window = loafer::SpacesService::WindowOf(contents_);
  if (!window || !url.SchemeIsHTTPOrHTTPS()) {
    return;
  }
  NavigateParams params(window, url, ui::PAGE_TRANSITION_AUTO_BOOKMARK);
  params.disposition = WindowOpenDisposition::kNewForegroundTab;
  Navigate(&params);
}

void LoaferHistoryPageHandler::ClearBrowsingData() {
  // The command, so it goes wherever Loafer keeps Clear browsing data.
  if (BrowserWindowInterface* window =
          loafer::SpacesService::WindowOf(contents_)) {
    chrome::ExecuteCommand(window, IDC_CLEAR_BROWSING_DATA);
  }
}

void LoaferHistoryPageHandler::OnSpacesChanged() {
  PushLook();
}

void LoaferHistoryPageHandler::OnActiveSpaceChanged(int32_t window_id,
                                                    int32_t space_id) {
  PushLook();
}

void LoaferHistoryPageHandler::OnTabSpaceChanged(
    content::WebContents* contents) {
  if (contents == contents_) {
    PushLook();
  }
}

void LoaferHistoryPageHandler::PushLook() {
  loafer::SpacesService* spaces = spaces_observation_.GetSource();
  if (!spaces) {
    return;
  }
  const loafer::Space* space = spaces->GetSpace(spaces->GetTabSpace(contents_));
  if (!space) {
    // Not in a space yet (the tab is still being added): the window's.
    if (BrowserWindowInterface* window =
            loafer::SpacesService::WindowOf(contents_)) {
      space = spaces->GetSpace(
          spaces->GetActiveSpace(window->GetSessionID().id()));
    }
  }
  if (!space) {
    return;
  }
  const std::string font = loafer::shell::ChosenUiFontStack();
  const loafer::SpaceLook shown = loafer::SpacesService::ShownLook(*space);
  const std::string key = base::StrCat(
      {shown.color, "|", shown.color2, "|", shown.text, "|", font});
  if (key == last_look_) {
    return;
  }
  last_look_ = key;
  auto look = loafer_history::mojom::Look::New();
  look->color = shown.color;
  look->color2 = shown.color2;
  look->text = shown.text;
  look->font = font;
  page_->OnLook(std::move(look));
}
