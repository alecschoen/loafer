#include "chrome/browser/ui/loafer/certs/cancelled_certs.h"

#include <algorithm>
#include <set>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_enumerator.h"
#include "base/files/file_util.h"
#include "base/files/important_file_writer.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/stand_in.h"
#include "chrome/common/chrome_paths.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/network_service_instance.h"
#include "content/public/common/content_switches.h"
#include "crypto/hash.h"
#include "net/base/load_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/cert_verifier/public/mojom/cert_verifier_service_factory.mojom.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "url/gurl.h"

namespace loafer::certs {

namespace {

constexpr char kUrlSwitch[] = "loafer-certs-url";
constexpr char kRootSwitch[] = "loafer-certs-root";
constexpr char kDelaySwitch[] = "loafer-certs-update-delay";

// One release, "list", its files replaced as Mozilla's change.
constexpr char kListUrl[] =
    "https://github.com/alecschoen/loafer-cancelled-certificates/releases/"
    "download/list/";
// Mozilla's "root-ca-production-amo", the root of its content signatures.
// The certificates below it change every few months; this one doesn't.
constexpr char kMozillaRoot[] =
    "c8a80e9afaef4e219b6fb5d7a71d0f101223bac5001ac28f9b0d43dc59a106db";

// Local State: when the list in use was fetched, and when GitHub last
// answered with an index that was all right. Ms since the epoch.
constexpr char kUpdatedPref[] = "loafer.certs.updated";
constexpr char kLastLookPref[] = "loafer.certs.last_look";

constexpr char kIndexFile[] = "list.json";
constexpr char kOneCrlFile[] = "onecrl.json";
constexpr char kFilterSuffix[] = ".filter";
constexpr char kComingSuffix[] = ".part";

// The index is about 80 kB, the chains with it 15; OneCRL 400 kB in all.
constexpr size_t kMaxIndexBytes = 2 * 1024 * 1024;
constexpr base::TimeDelta kEvery = base::Hours(12);

constexpr net::NetworkTrafficAnnotationTag kAnnotation =
    net::DefineNetworkTrafficAnnotation("loafer_cancelled_certs", R"(
      semantics {
        sender: "Loafer's check for cancelled certificates"
        description:
          "Downloads Mozilla's lists of cancelled certificates from Loafer's "
          "public copy of them on GitHub, so that a site whose certificate was "
          "cancelled isn't opened. The check itself is made on this "
          "computer."
        trigger:
          "Some minutes after launch and then about twice a day, while the "
          "switch is on, the default."
        data: "None: plain GETs of public files, no cookies."
        destination: OTHER
        destination_other: "github.com and the hosts it redirects downloads to"
      }
      policy {
        cookies_allowed: NO
        setting: "Settings > Privacy > Cancelled certificates."
        policy_exception_justification: "Not implemented."
      })");

const base::CommandLine& Cmd() {
  return *base::CommandLine::ForCurrentProcess();
}

std::string BaseUrl() {
  const std::string stand_in = StandInAddress(kUrlSwitch);
  return stand_in.empty() ? kListUrl : stand_in;
}

// Another root only with another server: a switch never makes a list from
// GitHub pass that Mozilla didn't sign.
std::string Root() {
  return !StandInAddress(kUrlSwitch).empty() && Cmd().HasSwitch(kRootSwitch)
             ? Cmd().GetSwitchValueASCII(kRootSwitch)
             : kMozillaRoot;
}

base::FilePath PathOf(const base::FilePath& dir,
                      const ListFile& file,
                      const char* suffix = kFilterSuffix) {
  return dir.AppendASCII(file.sha256 + suffix);
}

bool IsWhole(const base::FilePath& path, const ListFile& file) {
  if (base::GetFileSize(path) != file.size) {
    return false;
  }
  const std::optional<std::vector<uint8_t>> bytes = base::ReadFileToBytes(path);
  return bytes && base::ToLowerASCII(base::HexEncode(
                      crypto::hash::Sha256(*bytes))) == file.sha256;
}

scoped_refptr<crlite::List> ReadFiles(const base::FilePath& dir,
                                      const SignedList& index,
                                      std::string* error) {
  std::vector<base::FilePath> paths;
  for (const ListFile& file : index.files) {
    paths.push_back(PathOf(dir, file));
  }
  return crlite::List::Read(paths, error);
}

// Whatever isn't part of `index` goes.
void Tidy(const base::FilePath& dir, const SignedList& index) {
  std::set<base::FilePath> wanted = {dir.AppendASCII(kIndexFile),
                                     dir.AppendASCII(kOneCrlFile)};
  for (const ListFile& file : index.files) {
    wanted.insert(PathOf(dir, file));
  }
  base::FileEnumerator files(dir, /*recursive=*/false,
                             base::FileEnumerator::FILES);
  for (base::FilePath path = files.Next(); !path.empty(); path = files.Next()) {
    if (!wanted.contains(path)) {
      base::DeleteFile(path);
    }
  }
}

std::unique_ptr<network::SimpleURLLoader> LoaderFor(const std::string& name) {
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(BaseUrl() + name);
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  // At the lowest, the default, a file is written by a best-effort task, which
  // waits for as long as pages keep loading after a launch.
  request->priority = net::LOW;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  return network::SimpleURLLoader::Create(std::move(request), kAnnotation);
}

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

}  // namespace

CancelledCerts::LoadedOneCrl::LoadedOneCrl() = default;
CancelledCerts::LoadedOneCrl::LoadedOneCrl(LoadedOneCrl&&) = default;
CancelledCerts::LoadedOneCrl& CancelledCerts::LoadedOneCrl::operator=(
    LoadedOneCrl&&) = default;
CancelledCerts::LoadedOneCrl::~LoadedOneCrl() = default;

CancelledCerts::Loaded::Loaded() = default;
CancelledCerts::Loaded::Loaded(Loaded&&) = default;
CancelledCerts::Loaded& CancelledCerts::Loaded::operator=(Loaded&&) = default;
CancelledCerts::Loaded::~Loaded() = default;

// static
CancelledCerts& CancelledCerts::Get() {
  static base::NoDestructor<CancelledCerts> certs;
  return *certs;
}

// static
void CancelledCerts::RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kBlockCancelledPref, true);
  registry->RegisterDoublePref(kUpdatedPref, 0);
  registry->RegisterDoublePref(kLastLookPref, 0);
}

CancelledCerts::CancelledCerts() = default;
CancelledCerts::~CancelledCerts() = default;

base::Time CancelledCerts::updated() const {
  PrefService* local = LocalState();
  const double ms = local ? local->GetDouble(kUpdatedPref) : 0;
  return ms > 0 ? base::Time::FromMillisecondsSinceUnixEpoch(ms) : base::Time();
}

base::CallbackListSubscription CancelledCerts::AddChangedCallback(
    base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}

void CancelledCerts::Start() {
  PrefService* local = LocalState();
  if (!local || files_ ||
      !base::PathService::Get(chrome::DIR_USER_DATA, &dir_)) {
    return;
  }
  dir_ = dir_.AppendASCII("Loafer Certificates");
  files_ = base::ThreadPool::CreateSequencedTaskRunner(
      {base::MayBlock(), base::TaskPriority::USER_VISIBLE,
       base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN});
  may_look_ = !Cmd().HasSwitch(switches::kTestType) ||
              !StandInAddress(kUrlSwitch).empty();
  prefs_.Init(local);
  prefs_.Add(kBlockCancelledPref,
             base::BindRepeating(&CancelledCerts::OnSwitched,
                                 base::Unretained(this)));
  if (local->GetBoolean(kBlockCancelledPref)) {
    TurnOn();
  }
}

void CancelledCerts::OnSwitched() {
  const bool on = LocalState()->GetBoolean(kBlockCancelledPref);
  if (on == on_) {
    return;
  }
  if (on) {
    TurnOn();
  } else {
    TurnOff();
  }
  changed_.Notify();
}

void CancelledCerts::TurnOn() {
  on_ = true;
  files_->PostTaskAndReplyWithResult(
      FROM_HERE, base::BindOnce(&CancelledCerts::LoadKept, dir_, Root()),
      base::BindOnce(&CancelledCerts::OnKeptLoaded,
                     weak_factory_.GetWeakPtr()));
}

void CancelledCerts::TurnOff() {
  on_ = checking_ = failed_ = false;
  weak_factory_.InvalidateWeakPtrs();
  first_.Stop();
  hourly_.Stop();
  loader_.reset();
  coming_.reset();
  in_use_.reset();
  one_crl_loader_.reset();
  one_crl_time_ = 0;
  crlite::UseOneCrl(nullptr);
  Use(nullptr);
  LocalState()->ClearPref(kUpdatedPref);
  LocalState()->ClearPref(kLastLookPref);
  files_->PostTask(FROM_HERE,
                   base::BindOnce(
                       [](const base::FilePath& dir) {
                         base::DeletePathRecursively(dir);
                       },
                       dir_));
}

// static
CancelledCerts::Loaded CancelledCerts::LoadKept(const base::FilePath& dir,
                                                const std::string& root) {
  Loaded out;
  std::string json;
  if (base::ReadFileToString(dir.AppendASCII(kOneCrlFile), &json)) {
    out.one_crl.list =
        ReadSignedOneCrl(json, root, std::nullopt, &out.one_crl.error);
  }
  if (!base::ReadFileToString(dir.AppendASCII(kIndexFile), &json)) {
    return out;
  }
  out.index = ReadSignedList(json, root, std::nullopt, &out.error);
  if (out.index &&
      !std::ranges::all_of(out.index->files, [&dir](const ListFile& file) {
        return IsWhole(PathOf(dir, file), file);
      })) {
    out.error = "a file is missing or damaged";
    out.index.reset();
  }
  if (out.index) {
    out.list = ReadFiles(dir, *out.index, &out.error);
  }
  return out;
}

void CancelledCerts::OnKeptLoaded(Loaded loaded) {
  if (!loaded.one_crl.error.empty()) {
    // Another one at the first look, not half a day after the last.
    LocalState()->ClearPref(kLastLookPref);
  }
  OnOneCrlRead(std::move(loaded.one_crl));
  if (loaded.list) {
    in_use_ = std::move(loaded.index);
    Use(std::move(loaded.list));
  } else if (!loaded.error.empty()) {
    LOG(WARNING) << "Loafer's cancelled certificates: the kept list isn't "
                    "used, "
                 << loaded.error;
  }
  if (!in_use_) {
    LocalState()->ClearPref(kUpdatedPref);
  }
  changed_.Notify();
  if (!may_look_) {
    return;
  }
  // Without a list, soon: until then nothing is checked. But not while the
  // browser is still busy starting.
  int delay = in_use_ ? 5 * 60 : 20;
  if (Cmd().HasSwitch(kDelaySwitch)) {
    base::StringToInt(Cmd().GetSwitchValueASCII(kDelaySwitch), &delay);
  }
  first_.Start(FROM_HERE, base::Seconds(std::max(0, delay)),
               base::BindOnce(&CancelledCerts::OnTimer,
                              base::Unretained(this)));
}

void CancelledCerts::OnTimer() {
  if (!hourly_.IsRunning()) {
    hourly_.Start(FROM_HERE, base::Hours(1),
                  base::BindRepeating(&CancelledCerts::OnTimer,
                                      base::Unretained(this)));
  }
  const double since = NowMs() - LocalState()->GetDouble(kLastLookPref);
  // A last look in the future: the clock was wrong then or is now.
  if (!in_use_ || since < 0 || since >= kEvery.InMillisecondsF()) {
    Look();
  }
}

void CancelledCerts::Look() {
  if (checking_ || !on_) {
    return;
  }
  checking_ = true;
  changed_.Notify();
  LookForOneCrl();
  loader_ = LoaderFor(kIndexFile);
  loader_->SetTimeoutDuration(base::Minutes(1));
  loader_->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&CancelledCerts::OnIndex, weak_factory_.GetWeakPtr()),
      kMaxIndexBytes);
}

void CancelledCerts::OnIndex(std::optional<std::string> body) {
  const bool usable = body && MayUseAnswer(kUrlSwitch, loader_.get());
  loader_.reset();
  if (!usable) {
    Done("GitHub couldn't be reached");
    return;
  }
  struct Read {
    std::string json;
    std::optional<SignedList> index;
    std::string error;
  };
  files_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(
          [](std::string json, const std::string& root) {
            Read read;
            read.index =
                ReadSignedList(json, root, base::Time::Now(), &read.error);
            read.json = std::move(json);
            return read;
          },
          std::move(*body), Root()),
      base::BindOnce(
          [](base::WeakPtr<CancelledCerts> self, Read read) {
            if (self) {
              self->OnIndexRead(std::move(read.json), std::move(read.index),
                                std::move(read.error));
            }
          },
          weak_factory_.GetWeakPtr()));
}

void CancelledCerts::OnIndexRead(std::string json,
                                 std::optional<SignedList> index,
                                 std::string error) {
  if (!index) {
    Done(error);
    return;
  }
  if (in_use_ && index->timestamp < in_use_->timestamp) {
    // Signed by Mozilla, but replayed: it would forget what was cancelled
    // since.
    Done("an older list than the one in use");
    return;
  }
  if (in_use_ && index->timestamp == in_use_->timestamp) {
    Done("");
    return;
  }
  json_ = std::move(json);
  coming_ = std::move(index);
  files_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&CancelledCerts::Missing, dir_, coming_->files),
      base::BindOnce(&CancelledCerts::OnMissing, weak_factory_.GetWeakPtr()));
}

// static
std::vector<ListFile> CancelledCerts::Missing(const base::FilePath& dir,
                                              std::vector<ListFile> files) {
  base::CreateDirectory(dir);
  std::erase_if(files, [&dir](const ListFile& file) {
    return IsWhole(PathOf(dir, file), file);
  });
  return files;
}

void CancelledCerts::OnMissing(std::vector<ListFile> missing) {
  missing_ = std::move(missing);
  FetchNext();
}

void CancelledCerts::FetchNext() {
  if (missing_.empty()) {
    files_->PostTaskAndReplyWithResult(
        FROM_HERE,
        base::BindOnce(&CancelledCerts::Install, dir_, json_, *coming_),
        base::BindOnce(&CancelledCerts::OnInstalled,
                       weak_factory_.GetWeakPtr()));
    return;
  }
  const ListFile& file = missing_.back();
  loader_ = LoaderFor(file.sha256 + kFilterSuffix);
  loader_->SetTimeoutDuration(base::Minutes(5));
  loader_->DownloadToFile(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&CancelledCerts::OnFile, weak_factory_.GetWeakPtr()),
      PathOf(dir_, file, kComingSuffix), file.size);
}

void CancelledCerts::OnFile(base::FilePath path) {
  const bool usable =
      !path.empty() && MayUseAnswer(kUrlSwitch, loader_.get());
  loader_.reset();
  if (!usable) {
    Done("a file of the list couldn't be downloaded");
    return;
  }
  files_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&CancelledCerts::KeepFile, dir_, missing_.back()),
      base::BindOnce(&CancelledCerts::OnFileKept, weak_factory_.GetWeakPtr()));
}

// static
bool CancelledCerts::KeepFile(const base::FilePath& dir, const ListFile& file) {
  const base::FilePath coming = PathOf(dir, file, kComingSuffix);
  if (IsWhole(coming, file) &&
      base::ReplaceFile(coming, PathOf(dir, file), nullptr)) {
    return true;
  }
  base::DeleteFile(coming);
  return false;
}

void CancelledCerts::OnFileKept(bool kept) {
  if (!kept) {
    Done("a file isn't the one Mozilla signed");
    return;
  }
  missing_.pop_back();
  FetchNext();
}

// static
CancelledCerts::Loaded CancelledCerts::Install(const base::FilePath& dir,
                                               const std::string& json,
                                               SignedList index) {
  Loaded out;
  out.list = ReadFiles(dir, index, &out.error);
  if (!out.list) {
    return out;
  }
  // The index last: it names only files that are all there.
  if (!base::ImportantFileWriter::WriteFileAtomically(
          dir.AppendASCII(kIndexFile), json)) {
    out.error = "the list couldn't be saved";
    out.list = nullptr;
    return out;
  }
  Tidy(dir, index);
  out.index = std::move(index);
  return out;
}

void CancelledCerts::OnInstalled(Loaded loaded) {
  if (!loaded.list) {
    Done(loaded.error);
    return;
  }
  in_use_ = std::move(loaded.index);
  Use(std::move(loaded.list));
  LocalState()->SetDouble(kUpdatedPref, NowMs());
  Done("");
}

void CancelledCerts::Done(const std::string& error) {
  checking_ = false;
  failed_ = !error.empty();
  coming_.reset();
  json_.clear();
  missing_.clear();
  if (failed_) {
    LOG(WARNING) << "Loafer's cancelled certificates: no new list, " << error;
  } else {
    LocalState()->SetDouble(kLastLookPref, NowMs());
  }
  changed_.Notify();
}

void CancelledCerts::Use(scoped_refptr<crlite::List> list) {
  crlite::Use(std::move(list));
  content::GetCertVerifierServiceFactory()->LoaferListChanged();
}

void CancelledCerts::LookForOneCrl() {
  one_crl_loader_ = LoaderFor(kOneCrlFile);
  one_crl_loader_->SetTimeoutDuration(base::Minutes(1));
  one_crl_loader_->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&CancelledCerts::OnOneCrl, weak_factory_.GetWeakPtr()),
      kMaxIndexBytes);
}

void CancelledCerts::OnOneCrl(std::optional<std::string> body) {
  const bool usable = body && MayUseAnswer(kUrlSwitch, one_crl_loader_.get());
  one_crl_loader_.reset();
  if (!usable) {
    // Not there, or no connection, which the first list tells about.
    return;
  }
  files_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&CancelledCerts::InstallOneCrl, dir_, std::move(*body),
                     Root(), one_crl_time_),
      base::BindOnce(&CancelledCerts::OnOneCrlRead,
                     weak_factory_.GetWeakPtr()));
}

// static
CancelledCerts::LoadedOneCrl CancelledCerts::InstallOneCrl(
    const base::FilePath& dir,
    const std::string& json,
    const std::string& root,
    int64_t in_use) {
  LoadedOneCrl out;
  out.list = ReadSignedOneCrl(json, root, base::Time::Now(), &out.error);
  if (!out.list) {
    return out;
  }
  if (out.list->timestamp < in_use) {
    out.error = "an older list than the one in use";
  } else if (out.list->timestamp > in_use &&
             (!base::CreateDirectory(dir) ||
              !base::ImportantFileWriter::WriteFileAtomically(
                  dir.AppendASCII(kOneCrlFile), json))) {
    out.error = "the list couldn't be saved";
  }
  if (!out.error.empty() || out.list->timestamp == in_use) {
    out.list.reset();
  }
  return out;
}

void CancelledCerts::OnOneCrlRead(LoadedOneCrl loaded) {
  if (loaded.list) {
    one_crl_time_ = loaded.list->timestamp;
    crlite::UseOneCrl(std::move(loaded.list->list));
    content::GetCertVerifierServiceFactory()->LoaferListChanged();
  } else if (!loaded.error.empty()) {
    LOG(WARNING) << "Loafer's cancelled certificates: OneCRL isn't used, "
                 << loaded.error;
  }
}

}  // namespace loafer::certs
