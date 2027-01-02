// Loafer: what sync carries besides spaces (LOAF-429, LOAF-430) -- settings,
// site settings' blocks, history, open tabs and extensions -- and how each
// merges into this device. Spaces, pins, folders and favourites are
// SpacesModel's (sync_model.h).
//
//  - Settings: look, shortcuts and search follow whichever device changed
//    them last. The ones that protect (the ad blocker, third-party cookies,
//    secure DNS, clearing on quit, search suggestions) only ever move
//    towards the stronger: a device that weakens one keeps that to itself.
//  - Site settings: a site blocked on one device is blocked on the others.
//    Allowances stay on the device that chose them, and so does removing a
//    block -- that is an allowance too.
//  - History, off to start: the pages visited since the devices last
//    synced, and deletions -- a page, a time range, everything.
//  - Open tabs: each device's, listed in the command bar's @tabs under the
//    device's name; opened here as a copy.
//  - Extensions: suggestions under Settings > Extensions, never installed
//    by themselves; each offered once.
#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_PARTS_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_PARTS_H_

#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/task/cancelable_task_tracker.h"
#include "base/values.h"
#include "components/content_settings/core/browser/content_settings_observer.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/browser/history_service_observer.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/search_engines/template_url_service_observer.h"

class PrefRegistrySimple;
class Profile;
class TemplateURLService;

namespace content {
class WebContents;
}

namespace loafer::sync {

// --- settings -----------------------------------------------------------------------

// A setting that would change, for pairing's preview (LOAF-433): from what
// the device that changes has, to what it gets.
struct SettingChange {
  std::string label;
  std::string from;
  std::string to;
  bool kept = false;   // it would weaken protection: it stays as it is
  bool added = false;  // nothing before: |to| is what's added
};

class SettingsPart : public TemplateURLServiceObserver {
 public:
  explicit SettingsPart(Profile* profile);
  SettingsPart(const SettingsPart&) = delete;
  SettingsPart& operator=(const SettingsPart&) = delete;
  ~SettingsPart() override;

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);

  void Start();
  void Stop();
  void set_on_change(base::RepeatingClosure cb) { on_change_ = std::move(cb); }

  // {"items": {name: {"v", "t"}}, "engines": [...], "themes":
  // BuildOwnThemes()}
  base::DictValue Build();
  // |version| is the peer's Loafer version: shortcuts only from the same
  // x.y, where the command ids mean the same commands. |adopt|: take the
  // peer's whatever the times, and drop own search engines it lacks --
  // pairing's "Use Laptop's" (LOAF-433). Protection only ever gets stronger
  // either way.
  int Apply(const base::DictValue& state,
            const std::string& version,
            bool adopt = false);
  // What adopting would change: |theirs_win| on this device, otherwise on
  // the peer's (this device's values going there).
  std::vector<SettingChange> Diff(const base::DictValue& state,
                                  const std::string& version,
                                  bool theirs_win);

  // TemplateURLServiceObserver: a search engine added, changed or removed
  // (LOAF-693). It's told of far more: the list loaded, a site visited, an
  // icon found. |engines_seen_| tells those apart.
  void OnTemplateURLServiceChanged() override;
  void OnTemplateURLServiceShuttingDown() override;

 private:
  void Refresh();
  void RefreshEngines();
  void OnPrefChanged();

 public:
  // What the last Apply changed here, each "+…", "-…" or "~…".
  const std::vector<std::string>& changes() const { return changes_; }

 private:
  std::vector<std::string> changes_;

  raw_ptr<Profile> profile_;
  bool started_ = false;
  bool applying_ = false;
  base::RepeatingClosure on_change_;
  PrefChangeRegistrar local_;
  PrefChangeRegistrar profile_prefs_;
  // The person's own themes (LOAF-592; own_themes_sync.h).
  base::CallbackListSubscription own_themes_;
  // The person's own search engines as sync sends them, when it last looked;
  // none until they're loaded.
  std::optional<std::set<std::string>> engines_seen_;
  base::ScopedObservation<TemplateURLService, TemplateURLServiceObserver>
      engines_observation_{this};
};

// --- site settings' blocks ------------------------------------------------------------

class SitesPart : public content_settings::Observer {
 public:
  explicit SitesPart(Profile* profile);
  SitesPart(const SitesPart&) = delete;
  SitesPart& operator=(const SitesPart&) = delete;
  ~SitesPart() override;

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);

  void Start();
  void Stop();
  void set_on_change(base::RepeatingClosure cb) { on_change_ = std::move(cb); }

  // [{"k": type␟primary␟secondary, "a": when it was blocked here}]
  base::ListValue Build();
  int Apply(const base::ListValue& blocks);

  // content_settings::Observer:
  void OnContentSettingChanged(const ContentSettingsPattern& primary_pattern,
                               const ContentSettingsPattern& secondary_pattern,
                               ContentSettingsTypeSet content_type_set) override;

 private:
  std::map<std::string, ContentSetting> Collect() const;
  void Refresh();

  raw_ptr<Profile> profile_;
  bool started_ = false;
  bool applying_ = false;
  base::RepeatingClosure on_change_;
  base::ScopedObservation<HostContentSettingsMap, content_settings::Observer>
      observation_{this};
};

// --- history ------------------------------------------------------------------------

class HistoryPart : public history::HistoryServiceObserver {
 public:
  explicit HistoryPart(Profile* profile);
  HistoryPart(const HistoryPart&) = delete;
  HistoryPart& operator=(const HistoryPart&) = delete;
  ~HistoryPart() override;

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);

  // Deletions are recorded only while started.
  void Start();
  void Stop();

  // The pages visited here since |since| (JavaScript time) and the
  // deletions made since then: {"pages": [...], "deleted": [...]}.
  void Build(double since, base::OnceCallback<void(base::DictValue)> done);
  void Apply(const base::DictValue& state);

  // history::HistoryServiceObserver:
  void OnHistoryDeletions(history::HistoryService* service,
                          const history::DeletionInfo& info) override;
  void HistoryServiceBeingDeleted(history::HistoryService* service) override;

 private:
  void ApplyPages(base::ListValue pages, history::QueryResults here);
  history::HistoryService* service() const;

  raw_ptr<Profile> profile_;
  bool started_ = false;
  // Deletions this part made itself, from a peer's: not recorded again.
  int applying_ = 0;
  base::CancelableTaskTracker tracker_;
  base::ScopedObservation<history::HistoryService,
                          history::HistoryServiceObserver>
      observation_{this};
  base::WeakPtrFactory<HistoryPart> weak_factory_{this};
};

// --- the same open tabs on every device (LOAF-437) -----------------------------------------

// A ledger of the tabs open in each space, by space name and address:
// when each was last opened and last closed on any device. Merged as the
// pins' are, the later of the two wins; a tab whose opening is the later is
// open everywhere, asleep until it's clicked. The tab on screen never
// closes under the person: it closes once they leave it, or they keep it.
class MirrorPart {
 public:
  explicit MirrorPart(Profile* profile);
  MirrorPart(const MirrorPart&) = delete;
  MirrorPart& operator=(const MirrorPart&) = delete;
  ~MirrorPart();

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);

  // Brings the ledger up to this device's tabs. Returns whether anything
  // a peer needs to know changed.
  bool Refresh();
  // {id: {"u", "s", "n", "a", "c"}}
  base::DictValue Build();
  // Merges a peer's ledger, then opens and closes tabs here to match.
  // |device| is the peer's name, for the tabs' tags. Returns whether this
  // device's own changes were noted first -- a tab closed here since the
  // last look -- which the peers then need.
  bool Apply(const base::DictValue& ledger, const std::string& device);
  // Turned off: the ledger goes, turning it on again starts afresh.
  void Forget();

  // The tab on screen closed on another device: kept open (and opened again
  // there), or closed now.
  void KeepOpen(content::WebContents* contents);
  void CloseNow(content::WebContents* contents);

 private:
  std::map<std::string, std::vector<content::WebContents*>> Collect() const;
  std::string IdOf(content::WebContents* contents) const;

  raw_ptr<Profile> profile_;
  // Until the first Refresh, tabs missing since the last run -- not
  // restored -- aren't closes.
  bool refreshed_ = false;
};

// --- open tabs and extensions ------------------------------------------------------------

// This device's open tabs in normal windows, at most 500:
// [{"title", "url", "space"}].
base::ListValue CollectTabs(Profile* profile);

// The sites this profile keeps from "Clear on quit" (LOAF-434): patterns.
base::ListValue CollectKept(Profile* profile);
// A peer's, as suggestions in Settings › Privacy › Sites you keep: each
// offered once, never kept without a yes. Returns how many were added.
int SuggestKept(Profile* profile,
                const base::ListValue& kept,
                const std::string& device);
// The suggestions waiting: (pattern, the device it came from).
std::vector<std::pair<std::string, std::string>> KeptSuggestions(
    Profile* profile);
// Keep it, or turn it down for good.
void AnswerKept(Profile* profile, const std::string& pattern, bool keep);

// This profile's Web Store extensions: [{"id", "name"}].
base::ListValue CollectExtensions(Profile* profile);
// A peer's, as suggestions: those not installed here and never offered
// before are added to Settings > Extensions' "From your other device".
// Returns how many were added.
int SuggestExtensions(Profile* profile, const base::ListValue& list);
void RegisterExtensionPrefs(PrefRegistrySimple* registry);

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_PARTS_H_
