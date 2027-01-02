#include "chrome/browser/ui/loafer/adblock/adblock_updater.h"

#include <algorithm>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/files/important_file_writer.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/adblock/adblock_lists.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/stand_in.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/common/content_switches.h"
#include "net/base/load_flags.h"
#include "net/http/http_response_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/gurl.h"

namespace loafer::adblock {

namespace {

constexpr char kListsUrlSwitch[] = "loafer-adblock-lists-url";
constexpr char kDelaySwitch[] = "loafer-adblock-update-delay";
// EasyList's own lists are about 2 MB, uBlock Origin's under 1: the most
// DownloadToString takes, 5 MB, is room enough.
constexpr size_t kMaxListBytes =
    network::SimpleURLLoader::kMaxBoundedStringDownloadSize;

constexpr net::NetworkTrafficAnnotationTag kAnnotation =
    net::DefineNetworkTrafficAnnotation("loafer_adblock_lists", R"(
      semantics {
        sender: "Loafer ad and tracker blocker"
        description:
          "Downloads the blocker's filter lists (EasyList, EasyPrivacy, "
          "uBlock Origin's filters and quick fixes) from their own hosts, so "
          "they stay current between Loafer releases."
        trigger:
          "Automatic mode: when a list is due, by its own expiry and at most "
          "once a day. On request: when the user checks in Settings."
        data: "None: a plain GET of a public file, no cookies."
        destination: OTHER
        destination_other: "easylist.to, ublockorigin.github.io"
      }
      policy {
        cookies_allowed: NO
        setting:
          "Settings > Privacy > Ads and trackers: list updates off, on "
          "request, or automatic."
        policy_exception_justification: "Not implemented."
      })");

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

int Mode() {
  PrefService* local = LocalState();
  return local ? local->GetInteger(kUpdateModePref) : kUpdateOff;
}

GURL UrlFor(const ListInfo& list) {
  const std::string stand_in = StandInAddress(kListsUrlSwitch);
  return GURL(stand_in.empty() ? list.url : stand_in + list.file);
}

// Due: never fetched, or its own expiry -- at least a day -- has passed.
bool Due(const ListInfo& list) {
  PrefService* local = LocalState();
  const base::DictValue* entry =
      local ? local->GetDict(kListsPref).FindDict(list.id) : nullptr;
  if (!entry) {
    return true;
  }
  const base::Time fetched = base::Time::FromMillisecondsSinceUnixEpoch(
      entry->FindDouble("fetched").value_or(0));
  const base::TimeDelta every =
      std::max(base::Days(1), base::Hours(entry->FindInt("expires_hours").value_or(24)));
  return base::Time::Now() - fetched >= every;
}

// On a worker: whether `body` replaces the list -- newer than `in_use`, at
// least half the shipped list's rules, text all through (LOAF-684) and not
// dated in the future (LOAF-687) -- written if so; and its expiry.
struct Written {
  bool newer = false;
  int expires_hours = 24;
};
Written CheckAndWrite(const ListInfo* list, uint64_t in_use, std::string body) {
  Written out;
  if (!IsText(body)) {
    LOG(WARNING) << "Loafer ad blocker: " << list->file
                 << " update refused, damaged";
    return out;
  }
  if (std::optional<base::TimeDelta> expires = ListExpires(body)) {
    out.expires_hours = std::max(1, static_cast<int>(expires->InHours()));
  }
  const uint64_t version = ListVersion(body).value_or(0);
  if (version <= in_use) {
    return out;
  }
  if (IsFromTheFuture(version)) {
    LOG(WARNING) << "Loafer ad blocker: " << list->file
                 << " update refused, dated in the future";
    return out;
  }
  std::string shipped;
  ReadShipped(list->file, &shipped);
  if (RuleCount(body) * 2 < RuleCount(shipped)) {
    LOG(WARNING) << "Loafer ad blocker: " << list->file
                 << " update refused, too few rules";
    return out;
  }
  const base::FilePath dir = DownloadedDir();
  if (!base::CreateDirectory(dir) ||
      !base::ImportantFileWriter::WriteFileAtomically(
          dir.AppendASCII(list->file), body)) {
    return out;
  }
  out.newer = true;
  return out;
}

}  // namespace

// static
Updater& Updater::Get() {
  static base::NoDestructor<Updater> updater;
  return *updater;
}

Updater::Updater() = default;
Updater::~Updater() = default;

void Updater::Start() {
  const base::CommandLine& cmd = *base::CommandLine::ForCurrentProcess();
  // The suite's browsers never reach the lists' hosts: only a check that
  // points them at its own server.
  if (cmd.HasSwitch(switches::kTestType) &&
      StandInAddress(kListsUrlSwitch).empty()) {
    return;
  }
  int delay = 5 * 60;
  if (cmd.HasSwitch(kDelaySwitch)) {
    base::StringToInt(cmd.GetSwitchValueASCII(kDelaySwitch), &delay);
  }
  first_.Start(FROM_HERE, base::Seconds(std::max(0, delay)),
               base::BindOnce(&Updater::OnTimer, base::Unretained(this)));
}

void Updater::OnTimer() {
  if (!hourly_.IsRunning()) {
    hourly_.Start(FROM_HERE, base::Hours(1),
                  base::BindRepeating(&Updater::OnTimer, base::Unretained(this)));
  }
  if (Mode() == kUpdateAutomatic) {
    Check(/*all=*/false);
  }
}

void Updater::SetMode(int mode) {
  PrefService* local = LocalState();
  if (!local || mode < kUpdateOff || mode > kUpdateAutomatic) {
    return;
  }
  local->SetInteger(kUpdateModePref, mode);
  if (mode == kUpdateOff) {
    // Only the shipped lists from now on: the updates go.
    local->ClearPref(kListsPref);
    local->ClearPref(kLastCheckPref);
    result_.clear();
    base::ThreadPool::PostTaskAndReply(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
        base::BindOnce(
            [] { base::DeletePathRecursively(DownloadedDir()); }),
        base::BindOnce([] { Service::Get().Reload(); }));
  }
  changed_.Notify();
}

void Updater::CheckNow() {
  if (Mode() != kUpdateOff) {
    Check(/*all=*/true);
  }
}

void Updater::Check(bool all) {
  if (pending_ > 0) {
    return;
  }
  any_updated_ = false;
  any_failed_ = false;
  for (const ListInfo& list : Lists()) {
    if (all || Due(list)) {
      pending_++;
    }
  }
  if (!pending_) {
    return;
  }
  changed_.Notify();
  for (const ListInfo& list : Lists()) {
    if (all || Due(list)) {
      Fetch(list);
    }
  }
}

void Updater::Fetch(const ListInfo& list) {
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = UrlFor(list);
  request->method = "GET";
  // Nothing of the user's: no cookies, nothing cached either way.
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  auto loader = network::SimpleURLLoader::Create(std::move(request), kAnnotation);
  loader->SetTimeoutDuration(base::Minutes(1));
  network::SimpleURLLoader* raw = loader.get();
  raw->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&Updater::OnFetched, weak_factory_.GetWeakPtr(), &list,
                     std::move(loader)),
      kMaxListBytes);
}

void Updater::OnFetched(const ListInfo* list,
                        std::unique_ptr<network::SimpleURLLoader> loader,
                        std::optional<std::string> body) {
  const network::mojom::URLResponseHead* head = loader->ResponseInfo();
  if (!body || !head || !head->headers ||
      head->headers->response_code() != 200 ||
      !MayUseAnswer(kListsUrlSwitch, loader.get())) {
    any_failed_ = true;
    Done();
    return;
  }
  uint64_t in_use = 0;
  for (const Service::ListState& state : Service::Get().lists()) {
    if (state.id == list->id) {
      in_use = state.version;
    }
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce(&CheckAndWrite, list, in_use, std::move(*body)),
      base::BindOnce(
          [](base::WeakPtr<Updater> self, const ListInfo* list, Written w) {
            if (self) {
              self->OnWritten(list, w.newer, w.expires_hours);
            }
          },
          weak_factory_.GetWeakPtr(), list));
}

void Updater::OnWritten(const ListInfo* list, bool newer, int expires_hours) {
  if (PrefService* local = LocalState()) {
    ScopedDictPrefUpdate update(local, kListsPref);
    base::DictValue entry;
    entry.Set("fetched", base::Time::Now().InMillisecondsFSinceUnixEpoch());
    entry.Set("expires_hours", expires_hours);
    update->Set(list->id, std::move(entry));
  }
  any_updated_ = any_updated_ || newer;
  Done();
}

void Updater::Done() {
  if (--pending_ > 0) {
    return;
  }
  if (PrefService* local = LocalState()) {
    local->SetDouble(kLastCheckPref,
                     base::Time::Now().InMillisecondsFSinceUnixEpoch());
  }
  result_ = any_updated_ ? "updated" : any_failed_ ? "unreachable" : "current";
  if (any_updated_) {
    // Settings hears again once the engines have the new lists.
    Service::Get().Reload();
  }
  changed_.Notify();
}

base::CallbackListSubscription Updater::AddChangedCallback(
    base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}

}  // namespace loafer::adblock
