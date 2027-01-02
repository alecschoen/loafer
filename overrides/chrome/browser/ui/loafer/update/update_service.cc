#include "chrome/browser/ui/loafer/update/update_service.h"

#include <algorithm>
#include <array>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/files/file.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/lifetime/application_lifetime.h"
#include "chrome/browser/ui/loafer/loafer_version.h"
#include "chrome/browser/ui/loafer/stand_in.h"
#include "chrome/common/chrome_paths.h"
#include "components/certificate_transparency/ct_known_logs.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "content/public/common/content_switches.h"
#include "crypto/hash.h"
#include "net/base/load_flags.h"
#include "net/http/http_response_headers.h"
#include "net/http/transport_security_state.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_WIN)
#include "base/process/launch.h"
#include "base/process/process.h"
#include "chrome/browser/first_run/upgrade_util.h"
#include "chrome/common/chrome_constants.h"
#endif

namespace loafer::update {

namespace {

constexpr char kUrlSwitch[] = "loafer-update-url";
constexpr char kKeySwitch[] = "loafer-update-key";
constexpr char kDelaySwitch[] = "loafer-update-delay";
constexpr char kListsAgeSwitch[] = "loafer-update-lists-age";
#if !BUILDFLAG(IS_WIN)
constexpr char kMarkerSwitch[] = "loafer-update-marker";
#endif

constexpr char kReleasesUrl[] = "https://github.com/alecschoen/loafer/releases/";

// The release key, and a second slot for its successor: a key can be
// replaced by a release signed with the old one that carries the new one,
// and then the old one dropped a release later. Empty until the first key
// was made (LOAF-497, 2026-12-18: `scripts/sign-update.mjs --make-key`
// prints the line to put here); with no key nothing verifies, so nothing
// installs. The private half is the maintainer's alone, never in a repository.
constexpr const char* kPublicKeys[] = {
    "AaHi87ugY+FP1i6QXiP4e5XNdk/+fih1539UgxZ5Tjk=",
    "",
};

// What the signature covers: this label, a zero byte, then latest.json as
// served, byte for byte. The label keeps a signature made for anything
// else from ever passing as one.
constexpr char kSignatureLabel[] = "loafer-update-v1";

constexpr size_t kMaxManifestBytes = 64 * 1024;
// A Release installer is about 120 MB, a Dev (component) build's about
// 660 MB -- the one the Windows check updates with; a manifest naming one
// past a GiB is wrong.
constexpr int64_t kMaxInstallerBytes = int64_t{1024} * 1024 * 1024;

constexpr base::TimeDelta kEvery = base::Hours(12);

// How long Chromium goes by the certificate logs' list and the keys' after
// they were made (chrome_ct_policy_enforcer.cc, key_pinning_state_chrome.cc),
// and from when an older Loafer says so.
constexpr base::TimeDelta kListsLast = base::Days(70);
constexpr base::TimeDelta kListsOld = base::Days(60);

#if BUILDFLAG(IS_WIN)
constexpr char kPlatform[] = "win-x64";
#else
constexpr char kPlatform[] = "linux-x64";
#endif
// The package a telling Loafer came from.
constexpr char kArchPackage[] = "arch-x64";

constexpr net::NetworkTrafficAnnotationTag kAnnotation =
    net::DefineNetworkTrafficAnnotation("loafer_update", R"(
      semantics {
        sender: "Loafer updates"
        description:
          "Asks Loafer's public repository on GitHub whether a newer release "
          "is out (a small signed file naming it). On Windows it then "
          "downloads its installer, checked against that file before it runs; "
          "on Linux it only says so."
        trigger:
          "Automatic mode, the default: some minutes after launch, then "
          "about twice a day. On request: when the user checks in Settings "
          "or the command bar."
        data: "None: plain GETs of public files, no cookies."
        destination: OTHER
        destination_other: "github.com and the hosts it redirects downloads to"
      }
      policy {
        cookies_allowed: NO
        setting:
          "Settings > About: automatic updates, update when I ask, or off."
        policy_exception_justification: "Not implemented."
      })");

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

const base::CommandLine& Cmd() {
  return *base::CommandLine::ForCurrentProcess();
}

// A check's own server, in use.
bool HasStandIn() {
  return !StandInAddress(kUrlSwitch).empty();
}

std::string Base() {
  const std::string stand_in = StandInAddress(kUrlSwitch);
  return stand_in.empty() ? kReleasesUrl : stand_in;
}

bool VerifyWith(const std::string& key_b64,
                const std::string& sig_b64,
                const std::string& body) {
  std::string key, sig;
  if (key_b64.empty() || !base::Base64Decode(key_b64, &key) ||
      key.size() != 32 ||
      !base::Base64Decode(base::TrimWhitespaceASCII(sig_b64, base::TRIM_ALL),
                          &sig) ||
      sig.size() != 64) {
    return false;
  }
  const std::string message = std::string(kSignatureLabel) + '\0' + body;
  return ED25519_verify(reinterpret_cast<const uint8_t*>(message.data()),
                        message.size(),
                        reinterpret_cast<const uint8_t*>(sig.data()),
                        reinterpret_cast<const uint8_t*>(key.data())) == 1;
}

bool Verify(const std::string& sig_b64, const std::string& body) {
  // A check's own key only with a check's own server: a key on the command
  // line never makes GitHub's files pass.
  if (HasStandIn() && Cmd().HasSwitch(kKeySwitch)) {
    return VerifyWith(Cmd().GetSwitchValueASCII(kKeySwitch), sig_b64, body);
  }
  for (const char* key : kPublicKeys) {
    if (VerifyWith(key, sig_b64, body)) {
      return true;
    }
  }
  return false;
}

base::FilePath DownloadDir() {
  base::FilePath dir;
  base::PathService::Get(chrome::DIR_USER_DATA, &dir);
  return dir.AppendASCII("Loafer Update");
}

// When the older of the two lists was made.
base::Time ListsMade() {
  int days = 0;
  if (HasStandIn() && Cmd().HasSwitch(kListsAgeSwitch) &&
      base::StringToInt(Cmd().GetSwitchValueASCII(kListsAgeSwitch), &days)) {
    return base::Time::Now() - base::Days(days);
  }
  return std::min(certificate_transparency::GetLogListTimestamp(),
                  net::TransportSecurityState::GetBuiltInPinsListTimestamp());
}

// On a worker: the file's size and SHA-256 against the signed manifest's.
bool CheckFile(const base::FilePath& path, int64_t size, std::string sha256) {
  base::File file(path, base::File::FLAG_OPEN | base::File::FLAG_READ);
  if (!file.IsValid() || file.GetLength() != size) {
    return false;
  }
  crypto::hash::Hasher hasher(crypto::hash::kSha256);
  std::vector<uint8_t> buffer(1 << 20);
  while (true) {
    const std::optional<size_t> read = file.ReadAtCurrentPos(buffer);
    if (!read) {
      return false;
    }
    if (*read == 0) {
      break;
    }
    hasher.Update(base::span(buffer).first(*read));
  }
  std::array<uint8_t, crypto::hash::kSha256Size> digest;
  hasher.Finish(digest);
  return base::EqualsCaseInsensitiveASCII(base::HexEncode(digest), sha256);
}

void DeleteDir() {
  base::DeletePathRecursively(DownloadDir());
}

#if !BUILDFLAG(IS_WIN)
// On a worker: whether this Loafer is a GitHub release's package.
bool HasMarker(base::FilePath path) {
  if (path.empty()) {
    if (!base::PathService::Get(base::DIR_EXE, &path)) {
      return false;
    }
    path = path.AppendASCII(kMarkerFile);
  }
  return base::PathExists(path);
}
#endif

#if BUILDFLAG(IS_WIN)
// On a worker: Chromium's setup, hidden, per user, without launching the
// browser; --silent keeps Loafer's installer card away. Its exit code, or
// -1 if it couldn't start or didn't finish in time.
int RunInstaller(base::FilePath path) {
  base::CommandLine cmd(path);
  cmd.AppendSwitch("silent");
  cmd.AppendSwitch("do-not-launch-chrome");
  cmd.AppendSwitch("verbose-logging");
  base::LaunchOptions options;
  options.start_hidden = true;
  base::Process process = base::LaunchProcess(cmd, options);
  int exit_code = -1;
  if (!process.IsValid() ||
      !process.WaitForExitWithTimeout(base::Minutes(10), &exit_code)) {
    exit_code = -1;
  }
  base::DeletePathRecursively(path.DirName());
  return exit_code;
}
#endif

}  // namespace

// static
UpdateService& UpdateService::Get() {
  static base::NoDestructor<UpdateService> service;
  return *service;
}

// static
void UpdateService::RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterIntegerPref(kModePref, kAutomatic);
  registry->RegisterDoublePref(kLastCheckPref, 0);
  registry->RegisterStringPref(kReadyPref, std::string());
  registry->RegisterStringPref(kOutPref, std::string());
  registry->RegisterStringPref(kPutAwayPref, std::string());
}

UpdateService::UpdateService() = default;
UpdateService::~UpdateService() = default;

bool UpdateService::Available() const {
#if BUILDFLAG(IS_WIN)
  return true;
#else
  return tells_ || (HasStandIn() && !Cmd().HasSwitch(kMarkerSwitch));
#endif
}

int UpdateService::mode() const {
  PrefService* local = LocalState();
  return local ? local->GetInteger(kModePref) : kOff;
}

base::Time UpdateService::last_check() const {
  PrefService* local = LocalState();
  const double ms = local ? local->GetDouble(kLastCheckPref) : 0;
  return ms > 0 ? base::Time::FromMillisecondsSinceUnixEpoch(ms) : base::Time();
}

void UpdateService::Start() {
#if BUILDFLAG(IS_WIN)
  StartKnown(false);
#else
  // A check's own file only with a check's own server.
  const base::FilePath marker =
      HasStandIn() ? Cmd().GetSwitchValuePath(kMarkerSwitch) : base::FilePath();
  if (HasStandIn() && marker.empty()) {
    StartKnown(false);
    return;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce(&HasMarker, marker),
      base::BindOnce(&UpdateService::StartKnown, base::Unretained(this)));
#endif
}

void UpdateService::StartKnown(bool marked) {
  tells_ = marked;
  if (!Available()) {
    return;
  }
  PrefService* local = LocalState();
#if BUILDFLAG(IS_WIN)
  // An update installed in an earlier run that is still waiting beside this
  // one (new_chrome.exe): ready, as it was.
  if (local && upgrade_util::IsUpdatePendingRestart()) {
    version_ = local->GetString(kReadyPref);
    state_ = State::kReady;
  } else if (local) {
    local->ClearPref(kReadyPref);
  }
#else
  if (local) {
    local->ClearPref(kReadyPref);
  }
  if (local && tells_) {
    // Found in an earlier run, and still newer than this one.
    const std::string out = local->GetString(kOutPref);
    if (mode() != kOff && CompareVersions(out, RunningVersion()) > 0) {
      version_ = out;
      state_ = State::kOut;
    } else {
      local->ClearPref(kOutPref);
    }
    changed_.Notify();
  }
#endif
  // The suite's browsers never reach GitHub: only a check that points them
  // at its own server.
  if (Cmd().HasSwitch(switches::kTestType) && !HasStandIn()) {
    return;
  }
  // A few minutes after launch, spread a little so many Loafers started at
  // the same moment don't ask at once.
  int delay = 5 * 60 + base::RandIntInclusive(0, 5 * 60);
  if (Cmd().HasSwitch(kDelaySwitch)) {
    base::StringToInt(Cmd().GetSwitchValueASCII(kDelaySwitch), &delay);
  }
  first_.Start(FROM_HERE, base::Seconds(std::max(0, delay)),
               base::BindOnce(&UpdateService::OnTimer, base::Unretained(this)));
}

void UpdateService::OnTimer() {
  if (!every_.IsRunning()) {
    // About every twelve hours, up to an hour either way.
    every_.Start(FROM_HERE, kEvery + base::Minutes(base::RandIntInclusive(-60, 60)),
                 base::BindRepeating(&UpdateService::OnTimer,
                                     base::Unretained(this)));
  }
  if (card_shown()) {
    // Its words change as the lists get old, in a run of many days.
    changed_.Notify();
  }
  if (mode() != kAutomatic || state_ == State::kReady) {
    return;
  }
  // Not again within the twelve hours, however often Loafer is started --
  // with the delay switch too, so a check can see it hold.
  const base::Time last = last_check();
  if (!last.is_null() && base::Time::Now() - last < kEvery - base::Hours(1)) {
    return;
  }
  Check();
}

void UpdateService::SetMode(int mode) {
  PrefService* local = LocalState();
  if (!local || mode < kOff || mode > kAutomatic) {
    return;
  }
  local->SetInteger(kModePref, mode);
  if (mode == kOff && state_ != State::kReady) {
    // Anything under way stops, and a half download goes.
    loader_.reset();
    weak_factory_.InvalidateWeakPtrs();
    base::ThreadPool::PostTask(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
        base::BindOnce(&DeleteDir));
    version_.clear();
    reason_.clear();
    state_ = State::kIdle;
    local->ClearPref(kOutPref);
  }
  changed_.Notify();
}

void UpdateService::CheckNow() {
  if (!Available() || mode() == kOff) {
    return;
  }
  Check();
}

void UpdateService::Restart() {
  if (state_ == State::kReady) {
    chrome::AttemptRestart();
  }
}

std::string UpdateService::ReleasePage() const {
  return tells_ && !version_.empty() ? Base() + "tag/v" + version_
                                     : std::string();
}

bool UpdateService::card_shown() const {
  if (dismissed_) {
    return false;
  }
  if (!tells_) {
    return state_ == State::kReady;
  }
  PrefService* local = LocalState();
  return !version_.empty() && local &&
         (local->GetString(kPutAwayPref) != version_ ||
          !OldListsEnd().is_null());
}

base::Time UpdateService::OldListsEnd() const {
  if (version_.empty() || (!tells_ && state_ != State::kReady)) {
    return base::Time();
  }
  const base::Time made = ListsMade();
  return base::Time::Now() - made >= kListsOld ? made + kListsLast
                                               : base::Time();
}

int UpdateService::ListsAgeInMonths() const {
  return (base::Time::Now() - ListsMade()).InDays() / 30;
}

void UpdateService::DismissCard() {
  dismissed_ = true;
  if (PrefService* local = LocalState(); local && tells_) {
    local->SetString(kPutAwayPref, version_);
  }
  changed_.Notify();
}

void UpdateService::CardFollowed() {
  dismissed_ = true;
  changed_.Notify();
}

void UpdateService::Check() {
  if (state_ == State::kChecking || state_ == State::kDownloading ||
      state_ == State::kInstalling || state_ == State::kReady) {
    return;
  }
  reason_.clear();
  SetState(State::kChecking);
  Fetch(Base() + "latest/download/latest.json", kMaxManifestBytes,
        base::BindOnce(&UpdateService::OnManifest,
                       weak_factory_.GetWeakPtr()));
}

void UpdateService::Fetch(
    const std::string& url,
    size_t max_bytes,
    base::OnceCallback<void(std::optional<std::string>)> done) {
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(url);
  request->method = "GET";
  // Nothing of the user's: no cookies, nothing cached either way.
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  loader_ = network::SimpleURLLoader::Create(std::move(request), kAnnotation);
  loader_->SetTimeoutDuration(base::Minutes(1));
  loader_->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(
          [](base::WeakPtr<UpdateService> self,
             base::OnceCallback<void(std::optional<std::string>)> done,
             std::optional<std::string> body) {
            if (!self) {
              return;
            }
            const network::mojom::URLResponseHead* head =
                self->loader_ ? self->loader_->ResponseInfo() : nullptr;
            if (!head || !head->headers ||
                head->headers->response_code() != 200 ||
                !MayUseAnswer(kUrlSwitch, self->loader_.get())) {
              body.reset();
            }
            std::move(done).Run(std::move(body));
          },
          weak_factory_.GetWeakPtr(), std::move(done)),
      max_bytes);
}

void UpdateService::OnManifest(std::optional<std::string> body) {
  if (!body) {
    Fail(State::kUnreachable, "GitHub couldn't be reached.");
    return;
  }
  Fetch(Base() + "latest/download/latest.json.sig", 1024,
        base::BindOnce(&UpdateService::OnSignature, weak_factory_.GetWeakPtr(),
                       std::move(*body)));
}

void UpdateService::OnSignature(std::string manifest,
                                std::optional<std::string> sig) {
  if (!sig) {
    Fail(State::kUnreachable, "GitHub couldn't be reached.");
    return;
  }
  if (PrefService* local = LocalState()) {
    local->SetDouble(kLastCheckPref,
                     base::Time::Now().InMillisecondsFSinceUnixEpoch());
  }
  if (!Verify(*sig, manifest)) {
    LOG(WARNING) << "Loafer update: latest.json's signature doesn't verify";
    Fail(State::kRefused, "signature");
    return;
  }
  std::optional<base::Value> parsed = base::JSONReader::Read(manifest, base::JSON_PARSE_RFC);
  const base::DictValue* dict = parsed ? parsed->GetIfDict() : nullptr;
  const std::string* version = dict ? dict->FindString("version") : nullptr;
  const std::string* full = dict ? dict->FindString("windows_version") : nullptr;
  const std::string* tag = dict ? dict->FindString("tag") : nullptr;
  const base::DictValue* file =
      dict ? dict->FindDictByDottedPath(std::string("files.") +
                                        (tells_ ? kArchPackage : kPlatform))
           : nullptr;
  if (tells_ && version && !file) {
    // A release without a package for this Loafer: nothing to tell.
    version_.clear();
    SetState(State::kIdle);
    return;
  }
  const std::string* name = file ? file->FindString("name") : nullptr;
  const std::string* sha256 = file ? file->FindString("sha256") : nullptr;
  const std::optional<double> size = file ? file->FindDouble("size")
                                          : std::nullopt;
  if (!version || !full || !tag || !name || !sha256 || !size ||
      *size <= 0 || *size > kMaxInstallerBytes || sha256->size() != 64 ||
      name->find_first_of("/\\") != std::string::npos ||
      tag->find_first_of("/\\") != std::string::npos) {
    LOG(WARNING) << "Loafer update: latest.json refused (a field missing, "
                    "or the installer's size, hash, name or tag out of line)";
    Fail(State::kRefused, "manifest");
    return;
  }
  // "windows_version" is Windows' four numbers; the package goes by Loafer's.
  if (CompareVersions(tells_ ? *version : *full, RunningVersion()) <= 0) {
    version_.clear();
    SetState(State::kIdle);
    return;
  }
  if (tells_) {
    if (version_ != *version) {
      // Newer than the one a card was put away or followed for.
      dismissed_ = false;
    }
    version_ = *version;
    if (PrefService* local = LocalState()) {
      local->SetString(kOutPref, version_);
    }
    SetState(State::kOut);
    return;
  }
  version_ = *version;
  tag_ = *tag;
  file_ = *name;
  sha256_ = *sha256;
  total_ = static_cast<int64_t>(*size);
  Download();
}

void UpdateService::Download() {
  received_ = 0;
  SetState(State::kDownloading);
  const base::FilePath path = DownloadDir().AppendASCII(file_);
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(Base() + "download/" + tag_ + "/" + file_);
  request->method = "GET";
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  loader_ = network::SimpleURLLoader::Create(std::move(request), kAnnotation);
  loader_->SetTimeoutDuration(base::Minutes(30));
  loader_->SetOnDownloadProgressCallback(base::BindRepeating(
      &UpdateService::OnDownloadProgress, weak_factory_.GetWeakPtr()));
  // A fresh folder each time: nothing left from an earlier try is ever run.
  base::ThreadPool::PostTaskAndReply(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce([] {
        DeleteDir();
        base::CreateDirectory(DownloadDir());
      }),
      base::BindOnce(
          [](base::WeakPtr<UpdateService> self, base::FilePath path,
             int64_t total) {
            if (!self || !self->loader_) {
              return;
            }
            self->loader_->DownloadToFile(
                g_browser_process->shared_url_loader_factory().get(),
                base::BindOnce(&UpdateService::OnDownloaded, self), path,
                total + 1);
          },
          weak_factory_.GetWeakPtr(), path, total_));
}

void UpdateService::OnDownloadProgress(uint64_t current) {
  // Settings' bar moves in steps of a megabyte or so, not every packet.
  if (static_cast<int64_t>(current) - received_ < (1 << 20) &&
      static_cast<int64_t>(current) != total_) {
    return;
  }
  received_ = static_cast<int64_t>(current);
  changed_.Notify();
}

void UpdateService::OnDownloaded(base::FilePath path) {
  const network::mojom::URLResponseHead* head =
      loader_ ? loader_->ResponseInfo() : nullptr;
  if (path.empty() || !head || !head->headers ||
      head->headers->response_code() != 200 ||
      !MayUseAnswer(kUrlSwitch, loader_.get())) {
    base::ThreadPool::PostTask(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
        base::BindOnce(&DeleteDir));
    Fail(State::kUnreachable, "The download didn't finish.");
    return;
  }
  received_ = total_;
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&CheckFile, path, total_, sha256_),
      base::BindOnce(&UpdateService::OnVerified, weak_factory_.GetWeakPtr(),
                     path));
}

void UpdateService::OnVerified(base::FilePath path, bool ok) {
  if (!ok) {
    LOG(WARNING) << "Loafer update: " << file_
                 << " doesn't match the signed manifest; deleted";
    base::ThreadPool::PostTask(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
        base::BindOnce(&DeleteDir));
    Fail(State::kRefused, "download");
    return;
  }
  SetState(State::kInstalling);
#if BUILDFLAG(IS_WIN)
  // Waiting on setup is a //base sync primitive: without its trait a Dev
  // build's DCHECK aborted the browser as the update installed (found by
  // verify-win-update.mjs, 2026-12-14).
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE,
      {base::MayBlock(), base::WithBaseSyncPrimitives(),
       base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&RunInstaller, path),
      base::BindOnce(&UpdateService::OnInstalled, weak_factory_.GetWeakPtr()));
#else
  // Linux installs through its package: a check's stand-in server stops
  // here, the verified file kept for it to look at.
  OnInstalled(0);
#endif
}

void UpdateService::OnInstalled(int exit_code) {
  // Chromium's setup: 0 a first install, 2 a newer version installed, 30
  // installed beside the running one (installer::InstallStatus).
  if (exit_code != 0 && exit_code != 2 && exit_code != 30) {
    LOG(WARNING) << "Loafer update: the installer exited with " << exit_code;
    Fail(State::kFailed, base::NumberToString(exit_code));
    return;
  }
  if (PrefService* local = LocalState()) {
    local->SetString(kReadyPref, version_);
  }
  dismissed_ = false;
  SetState(State::kReady);
}

void UpdateService::Fail(State state, std::string reason) {
  loader_.reset();
  reason_ = std::move(reason);
  SetState(state);
}

void UpdateService::SetState(State state) {
  state_ = state;
  changed_.Notify();
}

// static
std::string UpdateService::RunningVersion() {
#if BUILDFLAG(IS_WIN)
  // What setup compares against: the installed build's own four numbers.
  return chrome::kChromeVersion;
#else
  // "1.0.0+47 (abc1234)" is 1.0.0.47; "1.0.1 (abc1234)" 1.0.1.0; and before
  // LOAF-418's versions, "0.8.92 (abc1234)" 0.8.92.0.
  const std::string text = base::UTF16ToUTF8(kLoaferVersion);
  const std::string head = text.substr(0, text.find(' '));
  const size_t plus = head.find('+');
  return head.substr(0, plus) + "." +
         (plus == std::string::npos ? "0" : head.substr(plus + 1));
#endif
}

// static
int UpdateService::CompareVersions(const std::string& a, const std::string& b) {
  const auto parse = [](const std::string& s) -> std::optional<std::vector<int>> {
    std::vector<int> parts;
    for (const std::string& part : base::SplitString(
             s, ".", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL)) {
      int n;
      if (!base::StringToInt(part, &n) || n < 0) {
        return std::nullopt;
      }
      parts.push_back(n);
    }
    if (parts.empty() || parts.size() > 4) {
      return std::nullopt;
    }
    parts.resize(4, 0);
    return parts;
  };
  const std::optional<std::vector<int>> x = parse(a), y = parse(b);
  if (!x || !y) {
    return x ? 1 : y ? -1 : 0;
  }
  return *x < *y ? -1 : *x > *y ? 1 : 0;
}

base::CallbackListSubscription UpdateService::AddChangedCallback(
    base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}

}  // namespace loafer::update
