// The person's own themes from device to device (LOAF-592), part of what
// SettingsPart sends: each with when it last changed, and those deleted with
// when, the later of the two winning. What a peer sends is a file from a
// stranger like any other: it goes through ParseTheme(), and it can never be
// one of Loafer's own.
#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_OWN_THEMES_SYNC_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_OWN_THEMES_SYNC_H_

#include <string>
#include <vector>

#include "base/values.h"

class PrefRegistrySimple;
class PrefService;

namespace loafer::sync {

void RegisterOwnThemesSyncPrefs(PrefRegistrySimple* registry);

// Notes what changed here since the last look.
void RefreshOwnThemes(PrefService* prefs);
// {"list": [{"v": the theme, "t"}], "tombs": {id: when}}
base::DictValue BuildOwnThemes(PrefService* prefs);
// Merges a peer's; returns how many changed here, each named in |changes|.
// |adopt|: the peer's as they are, and none it doesn't have.
int ApplyOwnThemes(PrefService* prefs,
                   const base::DictValue& state,
                   bool adopt,
                   std::vector<std::string>* changes);
// The names of a peer's that aren't here.
std::vector<std::string> OwnThemesMissingHere(const base::DictValue& state);

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_OWN_THEMES_SYNC_H_
