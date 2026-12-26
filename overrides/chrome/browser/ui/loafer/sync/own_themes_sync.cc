#include "chrome/browser/ui/loafer/sync/own_themes_sync.h"

#include <algorithm>
#include <map>
#include <optional>
#include <set>
#include <utility>

#include "base/hash/hash.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"

namespace loafer::sync {

namespace {

// {id: {"t": when it last changed, "h": what it was then}}, and the deleted.
constexpr char kLedgerPref[] = "loafer.sync.own_themes";
constexpr char kTombsPref[] = "loafer.sync.own_theme_tombs";
constexpr base::TimeDelta kTombLife = base::Days(180);

double Now() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

std::string Hash(const Theme& theme) {
  return base::NumberToString(
      base::PersistentHash(base::WriteJson(ThemeToValue(theme)).value_or("")));
}

base::DictValue Entry(double t, const Theme& theme) {
  return base::DictValue().Set("t", t).Set("h", Hash(theme));
}

double TimeOf(const base::DictValue& ledger, const std::string& id) {
  const base::DictValue* entry = ledger.FindDict(id);
  return entry ? entry->FindDouble("t").value_or(0) : 0;
}

const Theme* Here(const std::string& id) {
  return IsBuiltInTheme(id) ? nullptr : FindTheme(id);
}

struct Theirs {
  Theme theme;
  double t = 0;
};

// The themes of a peer's that can be kept, by id.
std::map<std::string, Theirs> Read(const base::DictValue& state) {
  std::map<std::string, Theirs> out;
  const base::ListValue* list = state.FindList("list");
  if (!list) {
    return out;
  }
  for (const base::Value& value : *list) {
    const base::DictValue* item = value.GetIfDict();
    const base::DictValue* v = item ? item->FindDict("v") : nullptr;
    if (!v || out.size() == shell::kMostOwnThemes) {
      continue;
    }
    base::expected<Theme, std::string> theme =
        ParseTheme(base::WriteJson(*v).value_or(""));
    if (!theme.has_value() || !shell::IsOwnThemeId(theme->id)) {
      continue;
    }
    const std::string id = theme->id;
    out.try_emplace(id, Theirs{*std::move(theme),
                               item->FindDouble("t").value_or(0)});
  }
  return out;
}

}  // namespace

void RegisterOwnThemesSyncPrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kLedgerPref);
  registry->RegisterDictionaryPref(kTombsPref);
}

void RefreshOwnThemes(PrefService* prefs) {
  ScopedDictPrefUpdate ledger(prefs, kLedgerPref);
  ScopedDictPrefUpdate tombs(prefs, kTombsPref);
  const double now = Now();
  for (const Theme* theme : OwnThemes()) {
    const base::DictValue* entry = ledger->FindDict(theme->id);
    const std::string* h = entry ? entry->FindString("h") : nullptr;
    if (!h || *h != Hash(*theme)) {
      ledger->Set(theme->id, Entry(now, *theme));
      tombs->Remove(theme->id);
    }
  }
  // One this Loafer can't read is still there, and wasn't deleted.
  const base::DictValue& kept =
      g_browser_process->local_state()->GetDict(shell::kOwnThemesPref);
  std::vector<std::string> gone;
  for (const auto [id, entry] : *ledger) {
    if (!kept.contains(id)) {
      gone.push_back(id);
    }
  }
  for (const std::string& id : gone) {
    ledger->Remove(id);
    tombs->Set(id, now);
  }
  std::vector<std::string> old;
  for (const auto [id, when] : *tombs) {
    if (when.GetIfDouble().value_or(0) <
        now - kTombLife.InMillisecondsF()) {
      old.push_back(id);
    }
  }
  for (const std::string& id : old) {
    tombs->Remove(id);
  }
}

base::DictValue BuildOwnThemes(PrefService* prefs) {
  RefreshOwnThemes(prefs);
  const base::DictValue& ledger = prefs->GetDict(kLedgerPref);
  base::ListValue list;
  for (const Theme* theme : OwnThemes()) {
    list.Append(base::DictValue()
                    .Set("v", ThemeToValue(*theme))
                    .Set("t", TimeOf(ledger, theme->id)));
  }
  return base::DictValue()
      .Set("list", std::move(list))
      .Set("tombs", prefs->GetDict(kTombsPref).Clone());
}

int ApplyOwnThemes(PrefService* prefs,
                   const base::DictValue& state,
                   bool adopt,
                   std::vector<std::string>* changes) {
  RefreshOwnThemes(prefs);
  std::map<std::string, Theirs> theirs = Read(state);
  std::vector<Theme> saved;
  std::vector<std::string> removed;
  std::map<std::string, double> times;
  std::map<std::string, std::string> said;
  {
    const base::DictValue& ledger = prefs->GetDict(kLedgerPref);
    const base::DictValue& tombs = prefs->GetDict(kTombsPref);
    for (auto& [id, their] : theirs) {
      const Theme* ours = Here(id);
      if (ours && Hash(*ours) == Hash(their.theme)) {
        continue;
      }
      // The later change, or a deletion here that came after theirs.
      const double last = std::max(TimeOf(ledger, id),
                                   tombs.FindDouble(id).value_or(0));
      if (!adopt && their.t <= last) {
        continue;
      }
      times[id] = adopt ? Now() : their.t;
      said[id] = base::StrCat({ours ? "~" : "+", "Theme ", their.theme.name});
      saved.push_back(std::move(their.theme));
    }
    const base::DictValue* their_tombs = state.FindDict("tombs");
    for (const Theme* ours : OwnThemes()) {
      const double gone =
          their_tombs ? their_tombs->FindDouble(ours->id).value_or(0) : 0;
      if (!theirs.contains(ours->id) &&
          (adopt || gone > TimeOf(ledger, ours->id))) {
        times[ours->id] = adopt ? Now() : gone;
        said[ours->id] = base::StrCat({"-Theme ", ours->name});
        removed.push_back(ours->id);
      }
    }
  }
  if (saved.empty() && removed.empty()) {
    return 0;
  }
  const std::vector<Theme> asked = saved;
  shell::ChangeOwnThemes(std::move(saved), removed);
  // Noted with the peer's time, so it isn't this device's own change. One
  // there was no room for isn't noted: it was never here to be deleted.
  int changed = 0;
  ScopedDictPrefUpdate ledger(prefs, kLedgerPref);
  ScopedDictPrefUpdate tombs(prefs, kTombsPref);
  for (const Theme& theme : asked) {
    if (const Theme* now = Here(theme.id); now && Hash(*now) == Hash(theme)) {
      ledger->Set(theme.id, Entry(times[theme.id], theme));
      tombs->Remove(theme.id);
      changes->push_back(said[theme.id]);
      ++changed;
    }
  }
  for (const std::string& id : removed) {
    ledger->Remove(id);
    tombs->Set(id, times[id]);
    changes->push_back(said[id]);
    ++changed;
  }
  return changed;
}

std::vector<std::string> OwnThemesMissingHere(const base::DictValue& state) {
  std::vector<std::string> out;
  for (const auto& [id, their] : Read(state)) {
    if (!Here(id)) {
      out.push_back(their.theme.name);
    }
  }
  return out;
}

}  // namespace loafer::sync
