// Loafer updates itself (LOAF-498, the fourth phase of LOAF-494), on Windows.
// Three modes, as the blocker's lists and the Web Store's (Settings > About):
// off, nothing fetched; on request, a check when asked; automatic, the
// default -- a first look some minutes after launch, then about every twelve
// hours.
//
// A check is a plain GET of latest.json and its signature from the public
// repository's latest release (no cookies, nothing about the user). The
// manifest must carry a valid Ed25519 signature by one of the two keys built
// in, name a version newer than the running one, and list this platform's
// installer. The installer is then downloaded beside the profiles, its size
// and SHA-256 checked against the signed manifest, and run hidden, per user,
// without launching the browser: Chromium's setup puts the new version beside
// the running one (new_chrome.exe), and the swap happens when the browser
// next exits -- the sidebar's "Update ready" card restarts it with the
// windows and tabs kept. Anything that fails a check is deleted unrun.
//
// Linux installs nothing by itself. The Arch package on a GitHub release
// carries a marker file beside the browser (kMarkerFile,
// scripts/package-arch.sh --release), and only a Loafer with it checks at all
// (LOAF-602): it tells its user that a newer package is out -- the sidebar's
// card, Settings > About -- and downloads nothing. A build of one's own, or
// one a package manager updates, has no marker and never asks. For the checks,
// with --loafer-update-url and no marker named, Linux checks, verifies and
// downloads as Windows does, and stops before installing.
//
// Two of Loafer's own lists, of certificate logs and of Google's keys, stop
// counting 70 days after they were made, and come with each Release. While a
// newer Loafer is out and these are 60 days old, the card says that instead,
// and is back at every start (LOAF-672).
//
// Tests: --loafer-update-url=<base> fetches <base>latest/download/latest.json
// and <base>download/<tag>/<file> instead of GitHub, on this computer only
// (stand_in.h: any other is as if not given); --loafer-update-key=
// <base64 public key> verifies with a key made for the run (only with
// --loafer-update-url); --loafer-update-delay=<seconds> shortens the first
// look; --loafer-update-marker=<file> stands in for the package's marker (only
// with --loafer-update-url, Linux); --loafer-update-lists-age=<days> stands in
// for the lists' own age (only with --loafer-update-url). With --test-type the service never checks without the first: the
// suite's browsers never reach GitHub.

#ifndef CHROME_BROWSER_UI_LOAFER_UPDATE_UPDATE_SERVICE_H_
#define CHROME_BROWSER_UI_LOAFER_UPDATE_UPDATE_SERVICE_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>

#include "base/callback_list.h"
#include "base/files/file_path.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"

class PrefRegistrySimple;

namespace network {
class SimpleURLLoader;
}

namespace loafer::update {

// Local State.
inline constexpr char kModePref[] = "loafer.update.mode";
inline constexpr char kLastCheckPref[] = "loafer.update.last_check";
// The version an installed update brings, kept across a restart that didn't
// swap (a crash, a quit with another Loafer still running).
inline constexpr char kReadyPref[] = "loafer.update.ready";
// Where Loafer only tells (LOAF-602): the version last found, so a start
// before the next check still says so, and the one whose card was put away.
inline constexpr char kOutPref[] = "loafer.update.out";
inline constexpr char kPutAwayPref[] = "loafer.update.put_away";

// Beside the browser in a package from a GitHub release.
inline constexpr char kMarkerFile[] = "loafer_from_github";

enum Mode : int { kOff = 0, kOnRequest = 1, kAutomatic = 2 };

// What Settings' status row and the sidebar's card show.
enum class State {
  kIdle,         // Nothing known yet this run, or up to date.
  kChecking,
  kDownloading,
  kInstalling,
  kReady,        // Installed beside the running copy: restart to finish.
  kUnreachable,  // GitHub (or the stand-in) couldn't be reached.
  kRefused,      // A signature, hash, size or version check failed.
  kFailed,       // The installer ran and failed.
  kOut,          // Linux: a newer package is out, to be fetched by hand.
};

class UpdateService {
 public:
  static UpdateService& Get();

  static void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

  UpdateService(const UpdateService&) = delete;
  UpdateService& operator=(const UpdateService&) = delete;

  // From browser start: the automatic checks' timers, and whether an update
  // installed in an earlier run is still waiting for a restart.
  void Start();

  // Whether this build looks for updates at all: Windows, a package from a
  // GitHub release, or a check's stand-in server. Settings shows the Updates
  // block only then.
  bool Available() const;
  // Whether it only tells about a newer version, and downloads nothing.
  bool Tells() const { return tells_; }

  int mode() const;
  void SetMode(int mode);

  // Settings' and the command bar's "Check for updates", in any mode but Off.
  void CheckNow();

  // The sidebar's card and Settings' Restart: relaunch with the session kept.
  void Restart();

  State state() const { return state_; }
  // Telling: the page of the release found, for a tab.
  std::string ReleasePage() const;

  // The version found, downloading or ready ("1.0.2"); empty when none.
  const std::string& version() const { return version_; }
  // Downloading: bytes so far and in all.
  int64_t received() const { return received_; }
  int64_t total() const { return total_; }
  // The last check's time; null before one.
  base::Time last_check() const;
  // Why the last check failed, in a few plain words, for Settings.
  const std::string& reason() const { return reason_; }

  // Whether the sidebar card should show: ready, or telling with a newer
  // version found -- a check under way or one that failed doesn't take it
  // away -- and not dismissed.
  bool card_shown() const;
  // Its x: gone this run, and telling, until a version newer still -- but
  // for a Loafer whose lists are old.
  void DismissCard();
  // Telling: the card's click, which opened the page. Gone this run.
  void CardFollowed();

  // A newer Loafer is known and this one's lists are old (above): when the
  // first stops, or stopped, counting. Null otherwise.
  base::Time OldListsEnd() const;
  // How old the older of the two is, in whole months.
  int ListsAgeInMonths() const;

  // The running build's version as four numbers, as Windows' installer
  // compares them (1.0.0+47 is 1.0.0.47, 1.0.1 is 1.0.1.0).
  static std::string RunningVersion();
  // -1, 0 or 1 as a is older than, the same as or newer than b ("1.0.1.0").
  // Anything unreadable is older than everything.
  static int CompareVersions(const std::string& a, const std::string& b);

  // `callback` runs whenever anything above changes.
  base::CallbackListSubscription AddChangedCallback(
      base::RepeatingClosure callback);

 private:
  friend class base::NoDestructor<UpdateService>;
  UpdateService();
  ~UpdateService();

  // With what the marker says known.
  void StartKnown(bool marked);
  void OnTimer();
  void Check();
  void Fetch(const std::string& url,
             size_t max_bytes,
             base::OnceCallback<void(std::optional<std::string>)> done);
  void OnManifest(std::optional<std::string> body);
  void OnSignature(std::string manifest, std::optional<std::string> sig);
  void Download();
  void OnDownloadProgress(uint64_t current);
  void OnDownloaded(base::FilePath path);
  void OnVerified(base::FilePath path, bool ok);
  void OnInstalled(int exit_code);
  void Fail(State state, std::string reason);
  void SetState(State state);

  base::OneShotTimer first_;
  base::RepeatingTimer every_;
  State state_ = State::kIdle;
  std::string version_;
  std::string reason_;
  int64_t received_ = 0;
  int64_t total_ = 0;
  bool dismissed_ = false;
  bool tells_ = false;
  // The verified manifest's installer for this platform.
  std::string tag_;
  std::string file_;
  std::string sha256_;
  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::RepeatingClosureList changed_;
  base::WeakPtrFactory<UpdateService> weak_factory_{this};
};

}  // namespace loafer::update

#endif  // CHROME_BROWSER_UI_LOAFER_UPDATE_UPDATE_SERVICE_H_
