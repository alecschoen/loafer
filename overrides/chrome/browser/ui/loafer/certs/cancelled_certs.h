// Sites whose certificate was cancelled don't open (LOAF-614): Mozilla's list
// of them, CRLite, kept on this computer and asked for every connection
// (net/cert/loafer_crlite.h). One switch, Settings > Privacy, on from the
// start; it is the browser's, as the certificate check is.
//
// Where it comes from: a public repository of Loafer's on GitHub, whose job
// copies Mozilla's files there, unchanged, twice a day. Nothing is asked of
// Mozilla, nor of Google. What goes out is a plain GET of a small index, about
// twice a day, and of the files that are new since: no cookies, nothing about
// the user or the sites they visit.
//
// Mozilla's other list, OneCRL (LOAF-676), of cancelled authorities in between,
// comes from the same place, in one file, at the same looks. It changes every
// month or two. It goes its own way beside the first: neither waits for the
// other, and what Settings says is about the first. One that isn't there or is
// refused leaves the one in use, until the next look.
//
// What comes back replaces the list only when all of it holds: the index
// signed by Mozilla (signed_list.h) and no older than the one in use, every
// file the size and SHA-256 the index says, and every one of them read by
// Mozilla's own reader. Otherwise the last good list stays, and without one
// sites open as they would without the check; it is tried again an hour later.
//
// Tests: --loafer-certs-url=<base> asks <base>list.json, <base>onecrl.json and
// <base><sha256>.filter instead of GitHub, on this computer only (stand_in.h);
// only with one it takes, --loafer-certs-root=
// <sha256> names another root than Mozilla's. --loafer-certs-update-delay=
// <seconds> shortens the first look. A launch with --test-type looks only
// with the first: the suite's browsers never reach GitHub.

#ifndef CHROME_BROWSER_UI_LOAFER_CERTS_CANCELLED_CERTS_H_
#define CHROME_BROWSER_UI_LOAFER_CERTS_CANCELLED_CERTS_H_

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/callback_list.h"
#include "base/files/file_path.h"
#include "base/functional/callback_forward.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/ui/loafer/certs/signed_list.h"
#include "components/prefs/pref_change_registrar.h"
#include "net/cert/loafer_crlite.h"

class PrefRegistrySimple;

namespace network {
class SimpleURLLoader;
}

namespace loafer::certs {

// Local State. The switch.
inline constexpr char kBlockCancelledPref[] = "loafer.certs.block_cancelled";

class CancelledCerts {
 public:
  static CancelledCerts& Get();
  static void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

  CancelledCerts(const CancelledCerts&) = delete;
  CancelledCerts& operator=(const CancelledCerts&) = delete;

  // Once, as the browser starts: the kept list, then the looks for a newer.
  void Start();

  // For Settings: whether there is a list, when it was fetched, whether one
  // is on its way, and whether the last look failed.
  bool has_list() const { return !!in_use_; }
  base::Time updated() const;
  bool checking() const { return checking_; }
  bool failed() const { return failed_; }

  // `callback` runs when any of those changes.
  base::CallbackListSubscription AddChangedCallback(
      base::RepeatingClosure callback);

 private:
  friend class base::NoDestructor<CancelledCerts>;
  // OneCRL read, or why not. Neither: there is none, or none newer.
  struct LoadedOneCrl {
    LoadedOneCrl();
    LoadedOneCrl(LoadedOneCrl&&);
    LoadedOneCrl& operator=(LoadedOneCrl&&);
    ~LoadedOneCrl();
    std::optional<SignedOneCrl> list;
    std::string error;
  };
  // A list read from the disk, or why not.
  struct Loaded {
    Loaded();
    Loaded(Loaded&&);
    Loaded& operator=(Loaded&&);
    ~Loaded();
    std::optional<SignedList> index;
    scoped_refptr<crlite::List> list;
    std::string error;
    LoadedOneCrl one_crl;  // Only what was kept.
  };

  CancelledCerts();
  ~CancelledCerts();

  static Loaded LoadKept(const base::FilePath& dir, const std::string& root);
  static Loaded Install(const base::FilePath& dir,
                        const std::string& json,
                        SignedList index);
  static std::vector<ListFile> Missing(const base::FilePath& dir,
                                       std::vector<ListFile> files);
  static bool KeepFile(const base::FilePath& dir, const ListFile& file);
  // Null, without an error, for the one in use, of `in_use`.
  static LoadedOneCrl InstallOneCrl(const base::FilePath& dir,
                                    const std::string& json,
                                    const std::string& root,
                                    int64_t in_use);

  void OnSwitched();
  void TurnOn();
  void TurnOff();
  void OnKeptLoaded(Loaded loaded);
  void OnTimer();
  void Look();
  void OnIndex(std::optional<std::string> body);
  void OnIndexRead(std::string json,
                   std::optional<SignedList> index,
                   std::string error);
  void OnMissing(std::vector<ListFile> missing);
  void FetchNext();
  void OnFile(base::FilePath path);
  void OnFileKept(bool kept);
  void OnInstalled(Loaded loaded);
  // The look is over; `error` empty when the list is the newest there is.
  void Done(const std::string& error);
  void Use(scoped_refptr<crlite::List> list);

  void LookForOneCrl();
  void OnOneCrl(std::optional<std::string> body);
  void OnOneCrlRead(LoadedOneCrl loaded);

  base::FilePath dir_;
  // Every read, write and deletion of the kept list, one after another.
  scoped_refptr<base::SequencedTaskRunner> files_;
  PrefChangeRegistrar prefs_;
  base::OneShotTimer first_;
  base::RepeatingTimer hourly_;

  std::optional<SignedList> in_use_;
  bool on_ = false;
  bool may_look_ = false;
  bool checking_ = false;
  bool failed_ = false;

  // The look under way.
  std::unique_ptr<network::SimpleURLLoader> loader_;
  std::string json_;
  std::optional<SignedList> coming_;
  std::vector<ListFile> missing_;

  // OneCRL: the look under way, and the time of the one in use, 0 for none.
  std::unique_ptr<network::SimpleURLLoader> one_crl_loader_;
  int64_t one_crl_time_ = 0;

  base::RepeatingClosureList changed_;
  // Dropped when the switch goes off, so nothing under way comes back.
  base::WeakPtrFactory<CancelledCerts> weak_factory_{this};
};

}  // namespace loafer::certs

#endif  // CHROME_BROWSER_UI_LOAFER_CERTS_CANCELLED_CERTS_H_
