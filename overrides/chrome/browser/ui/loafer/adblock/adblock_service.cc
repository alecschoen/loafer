#include "chrome/browser/ui/loafer/adblock/adblock_service.h"

#include <utility>

#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/ui/loafer/adblock/adblock.rs.h"
#include "chrome/browser/ui/loafer/adblock/adblock_lists.h"
#include "chrome/browser/ui/loafer/adblock/adblock_updater.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/browser_thread.h"
#include "url/gurl.h"

namespace loafer::adblock {

struct Service::Loaded {
  std::optional<rust::Box<Engine>> ads;
  std::optional<rust::Box<Engine>> trackers;
  std::vector<ListState> lists;
};

namespace {

// A list's text as the engines get it: the update if there's one newer than
// the shipped list and with at least half its rules (one cut short is
// ignored, and so is a damaged one, LOAF-684), else the shipped one.
std::string ListText(const ListInfo& list, Service::ListState* state) {
  std::string shipped;
  if (!ReadShipped(list.file, &shipped)) {
    LOG(WARNING) << "Loafer ad blocker: no shipped " << list.file;
  }
  if (!IsText(shipped)) {
    LOG(WARNING) << "Loafer ad blocker: the shipped " << list.file
                 << " is damaged";
    shipped.clear();
  }
  state->id = list.id;
  state->version = ListVersion(shipped).value_or(0);
  std::string update;
  if (base::ReadFileToString(DownloadedDir().AppendASCII(list.file), &update)) {
    const uint64_t version = ListVersion(update).value_or(0);
    if (!IsText(update)) {
      LOG(WARNING) << "Loafer ad blocker: the update of " << list.file
                   << " is damaged, not used";
    } else if (IsFromTheFuture(version)) {
      LOG(WARNING) << "Loafer ad blocker: the update of " << list.file
                   << " is dated in the future, not used";
    } else if (version > state->version &&
               RuleCount(update) * 2 >= RuleCount(shipped)) {
      state->version = version;
      state->downloaded = true;
      return update;
    }
  }
  return shipped;
}

// The selectors as one stylesheet, a rule each: a selector Blink can't parse
// drops only its own rule. One with a brace is skipped, so a list can't
// slip other CSS in.
bool UsableSelector(const std::string& selector) {
  return !selector.empty() &&
         selector.find_first_of("{}") == std::string::npos;
}

void AppendHideRules(const rust::Vec<rust::String>& selectors, std::string* css) {
  for (const rust::String& s : selectors) {
    const std::string selector(s);
    if (!UsableSelector(selector)) {
      continue;
    }
    *css += selector;
    *css += "{display:none!important}\n";
  }
}

// The same selectors kept apart, for the renderer to make rules of (LOAF-396).
void AppendSelectors(const rust::Vec<rust::String>& selectors,
                     std::vector<std::string>* out) {
  for (const rust::String& s : selectors) {
    std::string selector(s);
    if (UsableSelector(selector)) {
      out->push_back(std::move(selector));
    }
  }
}

// A name that isn't text is left out: no rule can name it (LOAF-684).
rust::Vec<rust::String> ToRust(const std::vector<std::string>& in) {
  rust::Vec<rust::String> out;
  out.reserve(in.size());
  for (const std::string& s : in) {
    if (IsText(s)) {
      out.push_back(rust::String(s));
    }
  }
  return out;
}

}  // namespace

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(kEnabledPref, true);
  registry->RegisterDictionaryPref(kSitesPref);
  registry->RegisterBooleanPref(kLeaveOwnBoxesPref, false);
  registry->RegisterDictionaryPref(kSiteOwnBoxesPref);
  registry->RegisterBooleanPref(kWarnTrackersPref, true);
  registry->RegisterDictionaryPref(kWarnSkipPref);
}

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterIntegerPref(kUpdateModePref, kUpdateAutomatic);
  registry->RegisterDoublePref(kLastCheckPref, 0);
  registry->RegisterDictionaryPref(kListsPref);
}

SiteLevel LevelFor(PrefService* prefs, std::string_view host) {
  if (!prefs || !prefs->GetBoolean(kEnabledPref)) {
    return SiteLevel::kAllowBoth;
  }
  return SiteChoice(prefs, host);
}

SiteLevel SiteChoice(PrefService* prefs, std::string_view host) {
  if (!prefs) {
    return SiteLevel::kBlockBoth;
  }
  const std::optional<int> level = prefs->GetDict(kSitesPref).FindInt(host);
  if (!level || *level < static_cast<int>(SiteLevel::kBlockBoth) ||
      *level > static_cast<int>(SiteLevel::kAllowBoth)) {
    return SiteLevel::kBlockBoth;
  }
  return static_cast<SiteLevel>(*level);
}

void SetLevel(PrefService* prefs, std::string_view host, SiteLevel level) {
  ScopedDictPrefUpdate update(prefs, kSitesPref);
  if (level == SiteLevel::kBlockBoth) {
    update->Remove(host);  // the default: nothing kept
  } else {
    update->Set(host, static_cast<int>(level));
  }
}

bool LeavesOwnBoxes(PrefService* prefs, std::string_view host) {
  if (!prefs) {
    return false;
  }
  const std::optional<bool> own =
      prefs->GetDict(kSiteOwnBoxesPref).FindBool(host);
  return own.value_or(prefs->GetBoolean(kLeaveOwnBoxesPref));
}

void SetSiteLeavesOwnBoxes(PrefService* prefs,
                           std::string_view host,
                           bool leave) {
  ScopedDictPrefUpdate update(prefs, kSiteOwnBoxesPref);
  if (leave == prefs->GetBoolean(kLeaveOwnBoxesPref)) {
    update->Remove(host);
  } else {
    update->Set(host, leave);
  }
}

// static
Service& Service::Get() {
  static base::NoDestructor<Service> service;
  return *service;
}

Service::Service() = default;
Service::~Service() = default;

Kind Service::Check(const GURL& url,
                    const GURL& source,
                    std::string_view type,
                    SiteLevel level) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (!started_) {
    Start();
  }
  if (level == SiteLevel::kAllowBoth || !ready() || !url.SchemeIsHTTPOrHTTPS()) {
    return Kind::kNone;
  }
  const std::string& spec = url.spec();
  const std::string& source_spec = source.spec();
  if (!IsText(spec) || !IsText(source_spec) || !IsText(type)) {
    return Kind::kNone;
  }
  const rust::Str u(spec.data(), spec.size());
  const rust::Str s(source_spec.data(), source_spec.size());
  const rust::Str t(type.data(), type.size());
  if ((*trackers_)->should_block(u, s, t)) {
    return Kind::kTracker;
  }
  if (level == SiteLevel::kBlockBoth && (*ads_)->should_block(u, s, t)) {
    return Kind::kAd;
  }
  return Kind::kNone;
}

Service::PageCosmetic Service::Cosmetic(std::string_view url) const {
  PageCosmetic out;
  if (!ready() || !IsText(url)) {
    return out;
  }
  const rust::Str u(url.data(), url.size());
  out.generic = true;
  for (const auto* engine : {&ads_, &trackers_}) {
    const ::loafer::adblock::Cosmetic c = (**engine)->url_cosmetic(u);
    AppendHideRules(c.hide_selectors, &out.css);
    AppendSelectors(c.generic_selectors, &out.generic_selectors);
    for (const rust::String& e : c.exceptions) {
      out.exceptions.emplace_back(e);
    }
    out.generic = out.generic && !c.generichide;
    out.script += std::string(c.injected_script);
  }
  if (!out.generic) {
    out.generic_selectors.clear();  // either list's $generichide
  }
  return out;
}

std::vector<std::string> Service::GenericSelectors(
    const std::vector<std::string>& classes,
    const std::vector<std::string>& ids,
    const std::vector<std::string>& exceptions) const {
  std::vector<std::string> out;
  if (!ready()) {
    return out;
  }
  const rust::Vec<rust::String> c = ToRust(classes), i = ToRust(ids),
                                e = ToRust(exceptions);
  for (const auto* engine : {&ads_, &trackers_}) {
    AppendSelectors((**engine)->hidden_selectors(c, i, e), &out);
  }
  return out;
}

void Service::Start() {
  started_ = true;
  Load();
  Updater::Get().Start();
}

void Service::Reload() {
  if (started_) {
    Load();
  }
}

void Service::Load() {
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce([] {
        const base::TimeTicks start = base::TimeTicks::Now();
        // One engine per kind, from every list of that kind, uBO's own
        // trusted with its scriptlets (LOAF-384).
        std::string ads, ads_trusted, trackers, trackers_trusted;
        Loaded loaded;
        for (const ListInfo& list : Lists()) {
          ListState state;
          std::string& into =
              list.kind == Kind::kAd
                  ? (list.trusted ? ads_trusted : ads)
                  : (list.trusted ? trackers_trusted : trackers);
          into += ListText(list, &state);
          into += "\n";
          loaded.lists.push_back(std::move(state));
        }
        // The scriptlets and redirect resources: the shipped file only.
        std::string resources;
        ReadShipped(kResourcesFile, &resources);
        if (!IsText(resources)) {
          LOG(WARNING) << "Loafer ad blocker: the shipped " << kResourcesFile
                       << " is damaged";
          resources.clear();
        }
        const auto str = [](const std::string& s) {
          return rust::Str(s.data(), s.size());
        };
        loaded.ads = new_engine(str(ads), str(ads_trusted), str(resources));
        loaded.trackers =
            new_engine(str(trackers), str(trackers_trusted), str(resources));
        VLOG(1) << "Loafer ad blocker: lists loaded in "
                << (base::TimeTicks::Now() - start).InMilliseconds() << " ms";
        return loaded;
      }),
      base::BindOnce(&Service::OnLoaded, weak_factory_.GetWeakPtr()));
}

void Service::OnLoaded(Loaded loaded) {
  ads_ = std::move(loaded.ads);
  trackers_ = std::move(loaded.trackers);
  lists_ = std::move(loaded.lists);
  lists_changed_.Notify();
}

base::CallbackListSubscription Service::AddListsChangedCallback(
    base::RepeatingClosure callback) {
  return lists_changed_.Add(std::move(callback));
}

TabData::TabData(content::WebContents* contents)
    : content::WebContentsObserver(contents),
      content::WebContentsUserData<TabData>(*contents) {}

TabData::~TabData() = default;

void TabData::Record(Kind kind, std::string_view host) {
  (kind == Kind::kAd ? ads_ : trackers_)++;
  Host& entry = hosts_[std::string(host)];
  entry.kind = kind;
  entry.count++;
  changed_.Notify();
}

base::CallbackListSubscription TabData::AddChangedCallback(
    base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}

void TabData::PrimaryPageChanged(content::Page& page) {
  ads_ = 0;
  trackers_ = 0;
  hosts_.clear();
  changed_.Notify();
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(TabData);

}  // namespace loafer::adblock
