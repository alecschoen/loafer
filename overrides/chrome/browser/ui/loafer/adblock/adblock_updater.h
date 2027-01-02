// The blocker's list updates between Loafer releases (LOAF-385). Three modes,
// as the Web Store's and Widevine's (Settings > Privacy, under the blocker's
// switch): off, only the shipped lists and nothing downloaded; on request,
// a check when asked; automatic, the default (2026-10-27), each list
// checked once it's due -- its own "! Expires:", never more often than once
// a day -- the first look five minutes after launch, then hourly.
//
// What goes out: a plain GET of each list from its own host (adblock_lists.cc:
// easylist.to, and ublockorigin.github.io for uBO's), no cookies, nothing
// about the user, Loafer's ordinary user agent. What comes back replaces a list only if it's newer than the one in
// use and has at least half the shipped list's rules; it's written beside
// the profiles, never over the shipped file, and the engines are rebuilt
// from it. Lists are rules, never code.
//
// Tests: --loafer-adblock-lists-url=<base> fetches <base><file> instead, from
// this computer only (stand_in.h), and
// --loafer-adblock-update-delay=<seconds> shortens the first look. A launch
// with --test-type checks automatically only with the first: the suite's
// browsers never reach the lists' hosts.

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_UPDATER_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_UPDATER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/callback_list.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/timer/timer.h"

namespace network {
class SimpleURLLoader;
}

namespace loafer::adblock {

struct ListInfo;

class Updater {
 public:
  static Updater& Get();

  Updater(const Updater&) = delete;
  Updater& operator=(const Updater&) = delete;

  // From Service::Start: the automatic checks' timer.
  void Start();

  // Settings' mode. Off deletes the downloaded lists and goes back to the
  // shipped ones.
  void SetMode(int mode);

  // Every list now, whether due or not (Settings' "Check for updates").
  void CheckNow();

  bool checking() const { return pending_ > 0; }
  // The last check's outcome, for Settings: "updated", "current" or
  // "unreachable"; empty before one.
  const std::string& result() const { return result_; }

  // `callback` runs when a check starts or ends, or the mode changes.
  base::CallbackListSubscription AddChangedCallback(
      base::RepeatingClosure callback);

 private:
  friend class base::NoDestructor<Updater>;
  Updater();
  ~Updater();

  // The lists due (or all), unless a check is running.
  void Check(bool all);
  void Fetch(const ListInfo& list);
  void OnFetched(const ListInfo* list,
                 std::unique_ptr<network::SimpleURLLoader> loader,
                 std::optional<std::string> body);
  void OnWritten(const ListInfo* list, bool newer, int expires_hours);
  void Done();
  void OnTimer();

  base::OneShotTimer first_;
  base::RepeatingTimer hourly_;
  int pending_ = 0;
  bool any_updated_ = false;
  bool any_failed_ = false;
  std::string result_;
  base::RepeatingClosureList changed_;
  base::WeakPtrFactory<Updater> weak_factory_{this};
};

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_UPDATER_H_
