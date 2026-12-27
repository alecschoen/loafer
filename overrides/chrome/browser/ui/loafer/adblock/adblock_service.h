// Loafer's ad and tracker blocker (LOAF-381): what a page's requests are
// checked against, the per-site choice, and what was blocked on each page.
//
// Two engines (adblock-rust, adblock.rs): EasyList for ads, EasyPrivacy for
// trackers, from the lists shipped beside the binary (BUILD.gn's "lists").
// They are built on a worker as the browser starts (Prewarm, from
// chrome_browser_main_extra_parts_profiles.cc; about a third of a second);
// a page's request before that is held until they are (adblock_factory.h).
// Each list is the shipped one or a newer update (adblock_lists.h,
// adblock_updater.h); an update rebuilds them and swaps them in whole. The requests themselves are
// caught in adblock_factory.cc, the frames on a page in adblock_frames.cc.

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_SERVICE_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_SERVICE_H_

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/callback_list.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "third_party/rust/cxx/v1/cxx.h"

class GURL;
class PrefRegistrySimple;
class PrefService;

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer::adblock {

struct Engine;  // adblock.rs

// How long a request or a frame waits for the lists as the browser starts
// (LOAF-545): long enough for them on a slow start, short enough that a
// failed load only slows the first page.
inline constexpr base::TimeDelta kHoldLimit = base::Seconds(5);

// On by default (Alec, 2026-10-27): one switch in Settings > Privacy.
inline constexpr char kEnabledPref[] = "loafer.adblock.enabled";
// Per site, keyed by host: a SiteLevel, absent = kBlockBoth.
inline constexpr char kSitesPref[] = "loafer.adblock.sites";
// Sites' own ad boxes (LOAF-396): hidden by default (Alec, 2026-11-02, "make
// hide the default"), or left in place; and per site, keyed by host, a bool
// of its own (true: leave), absent = the setting's.
inline constexpr char kLeaveOwnBoxesPref[] = "loafer.adblock.leave_own_boxes";
inline constexpr char kSiteOwnBoxesPref[] = "loafer.adblock.site_own_boxes";
// Opening a site that's on the lists itself warns first (LOAF-421): on by
// default (the mockup Alec approved, 2026-11-05), only while the blocker is
// on; and the sites opened without a warning since, keyed by host, the time
// each was added (ms since the epoch).
inline constexpr char kWarnTrackersPref[] = "loafer.adblock.warn_trackers";
inline constexpr char kWarnSkipPref[] = "loafer.adblock.warn_skip";

// List updates (LOAF-385), the browser's, in Local State: the mode -- 0 off,
// 1 on request, 2 automatic (the default, Alec, 2026-10-27) -- when they were
// last checked, and per list (adblock_lists.h's id) what its last fetch said:
// {"fetched": ms since the epoch, "expires_hours": n}.
inline constexpr char kUpdateModePref[] = "loafer.adblock.update_mode";
inline constexpr char kLastCheckPref[] = "loafer.adblock.last_check";
inline constexpr char kListsPref[] = "loafer.adblock.lists";
enum UpdateMode { kUpdateOff = 0, kUpdateOnRequest = 1, kUpdateAutomatic = 2 };

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);
void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// The site-controls panel's choice for a site (LOAF-381, option D).
enum class SiteLevel {
  kBlockBoth = 0,
  kAllowAds = 1,  // trackers still blocked
  kAllowBoth = 2,
};

// What a blocked request was, by the list that matched.
enum class Kind { kNone, kAd, kTracker };

// The level for `host`, as the switch and the site's choice say. The
// original profile's, so a private window follows the normal one.
SiteLevel LevelFor(PrefService* prefs, std::string_view host);
// The site's own choice alone, whatever the switch says: what its site
// controls show.
SiteLevel SiteChoice(PrefService* prefs, std::string_view host);
void SetLevel(PrefService* prefs, std::string_view host, SiteLevel level);
// Whether `host` leaves its own ad boxes (LOAF-396): its own choice, else
// the setting's. Hide, the default, hides everything the lists say, as
// LOAF-383 did. Leave is Brave's Standard: a site's own rules still hide,
// but a generic rule's selector is shown again, on the whole page, once an
// element it caught is first-party -- a src on the page's own site, or
// nothing remote at all -- or shows five words or more (chrome/renderer/
// loafer/adblock_cosmetic.cc). Other sites' ads are blocked either way.
bool LeavesOwnBoxes(PrefService* prefs, std::string_view host);
// `host` given its own choice; the setting's value keeps nothing for it, so
// the site follows the setting again.
void SetSiteLeavesOwnBoxes(PrefService* prefs,
                           std::string_view host,
                           bool leave);

class Service {
 public:
  static Service& Get();

  Service(const Service&) = delete;
  Service& operator=(const Service&) = delete;

  // Whether a request of `type` for `url`, made by a page at `source`,
  // is blocked at `level`, and as what. Starts loading the lists the
  // first time it's asked.
  Kind Check(const GURL& url,
             const GURL& source,
             std::string_view type,
             SiteLevel level);

  bool ready() const { return ads_.has_value() && trackers_.has_value(); }

  // A page's hiding rules (LOAF-383), from both engines: `css` to hide its
  // site's own selectors, `generic` whether the generic rules apply to it,
  // those of them not keyed by a class or id (LOAF-396: for Leave to check
  // before they stay hidden), the generic rules it excepts, and its
  // scriptlets (LOAF-384). Empty before the lists are loaded.
  struct PageCosmetic {
    std::string css;
    bool generic = false;
    std::vector<std::string> generic_selectors;
    std::vector<std::string> exceptions;
    std::string script;
  };
  PageCosmetic Cosmetic(std::string_view url) const;
  // The generic rules the page's class and id names call for, as
  // selectors (LOAF-396: the renderer hides them, and Leave checks them).
  std::vector<std::string> GenericSelectors(
      const std::vector<std::string>& classes,
      const std::vector<std::string>& ids,
      const std::vector<std::string>& exceptions) const;

  // Each list as the engines now have it: from Loafer, or an update.
  struct ListState {
    std::string id;
    uint64_t version = 0;
    bool downloaded = false;
  };
  const std::vector<ListState>& lists() const { return lists_; }

  // Builds the engines again from the lists as they are on disk, and swaps
  // them in once built; the old ones block meanwhile.
  void Reload();

  // `callback` runs after every load: the lists may have changed.
  base::CallbackListSubscription AddListsChangedCallback(
      base::RepeatingClosure callback);

  // Starts loading the lists, if they aren't yet: as the browser starts,
  // and again (a no-op then) as a page's proxy is made.
  void Prewarm() {
    if (!started_) {
      Start();
    }
  }

 private:
  friend class base::NoDestructor<Service>;
  struct Loaded;

  Service();
  ~Service();

  void Start();
  void Load();
  void OnLoaded(Loaded loaded);

  bool started_ = false;
  std::optional<rust::Box<Engine>> ads_;
  std::optional<rust::Box<Engine>> trackers_;
  std::vector<ListState> lists_;
  base::RepeatingClosureList lists_changed_;
  base::WeakPtrFactory<Service> weak_factory_{this};
};

// What was blocked on the page a tab shows, for the site-controls panel.
// Reset as a new page commits.
class TabData : public content::WebContentsObserver,
                public content::WebContentsUserData<TabData> {
 public:
  struct Host {
    Kind kind = Kind::kNone;
    int count = 0;
  };

  ~TabData() override;

  void Record(Kind kind, std::string_view host);
  // `callback` runs after every change: a request blocked, a new page.
  base::CallbackListSubscription AddChangedCallback(
      base::RepeatingClosure callback);
  int ads() const { return ads_; }
  int trackers() const { return trackers_; }
  const std::map<std::string, Host>& hosts() const { return hosts_; }

 private:
  friend class content::WebContentsUserData<TabData>;
  explicit TabData(content::WebContents* contents);

  // content::WebContentsObserver:
  void PrimaryPageChanged(content::Page& page) override;

  int ads_ = 0;
  int trackers_ = 0;
  std::map<std::string, Host> hosts_;
  base::RepeatingClosureList changed_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_SERVICE_H_
