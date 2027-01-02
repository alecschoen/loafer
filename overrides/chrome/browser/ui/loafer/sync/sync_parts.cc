#include "chrome/browser/ui/loafer/sync/sync_parts.h"

#include <algorithm>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/hash/hash.h"
#include "base/no_destructor.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/adblock/adblock_updater.h"
#include "chrome/browser/ui/loafer/data/kept_sites.h"
#include "chrome/browser/ui/loafer/data/loafer_profile_transfer.h"
#include "chrome/browser/ui/loafer/loafer_version.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/shell/copy_link.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/space_tab_data.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/loafer/sync/own_themes_sync.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/pref_names.h"
#include "components/content_settings/core/browser/content_settings_info.h"
#include "components/content_settings/core/browser/content_settings_registry.h"
#include "components/content_settings/core/browser/website_settings_info.h"
#include "components/content_settings/core/browser/website_settings_registry.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_pattern.h"
#include "components/history/core/browser/history_types.h"
#include "components/keyed_service/core/service_access_type.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_data.h"
#include "components/search_engines/template_url_service.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest.h"
#include "extensions/common/manifest_handlers/manifest_url_handlers.h"
#include "url/gurl.h"

namespace loafer::sync {

namespace {

// When each synced setting last changed here, and its value's hash then.
constexpr char kSettingsPref[] = "loafer.sync.settings";
// Your own search engines, by keyword: {"a": when it arrived here, "t": when
// its name or address last changed on any device, 0 as it came with Loafer,
// "h": what they were then}; before LOAF-701 only the first, as a number. And
// those removed.
constexpr char kEnginesPref[] = "loafer.sync.engines";
constexpr char kEngineTombsPref[] = "loafer.sync.engine_tombs";
// When each block arrived here, and the blocks removed here, with when.
constexpr char kSitesPref[] = "loafer.sync.sites";
constexpr char kSiteTombsPref[] = "loafer.sync.site_tombs";
// Sites another device keeps from clearing on quit, offered here to keep
// too: {pattern: device}; and those turned down, so they're offered once.
constexpr char kKeptSuggestedPref[] = "loafer.sync.kept_suggested";
constexpr char kKeptDismissedPref[] = "loafer.sync.kept_dismissed";
// History deleted here: [{"u": url} | {"v": url, "f", "g"} | {"b", "e"} |
// {"all": true}, "t"]; "v" is one page's visits from "f" to "g", with others
// left. An older Loafer passes over "v" (LOAF-703).
constexpr char kHistoryTombsPref[] = "loafer.sync.history_tombs";
// The same, taken over from the other devices: a third one may still send
// what they removed. Never sent on: each device tells its own.
constexpr char kHistoryTakenPref[] = "loafer.sync.history_taken";
// The extensions a peer has suggested, by id: offered once.
constexpr char kExtensionsSeenPref[] = "loafer.sync.extensions_seen";

constexpr char kSep = '\x1f';
constexpr base::TimeDelta kTombLife = base::Days(180);
constexpr size_t kMaxHistoryTombs = 5000;
constexpr size_t kMaxPages = 5000;
constexpr size_t kMaxTabs = 500;
// The same tabs everywhere (LOAF-437): {id: {"u", "s", "n", "a", "c"}}
// plus "h", local only: open here at the last look.
constexpr char kMirrorPref[] = "loafer.sync.mirror";
constexpr size_t kMaxMirror = 1000;
constexpr int kMaxMirrorOpens = 60;
constexpr base::TimeDelta kMirrorTombLife = base::Days(30);
// A first sync's history goes this far back.
constexpr base::TimeDelta kFirstHistory = base::Days(90);

constexpr char kDohModePref[] = "dns_over_https.mode";
constexpr char kDohTemplatesPref[] = "dns_over_https.templates";
constexpr char kCookieControlsModePref[] = "profile.cookie_controls_mode";
constexpr char kSuggestPref[] = "search.suggest_enabled";
constexpr char kShortcutsPref[] = "loafer.shortcuts";
constexpr char kWindowLookPref[] = "loafer.window_space_look";
constexpr char kArchiveHoursPref[] = "loafer.spaces_archive_hours";
constexpr char kAskBeforeMovingLivePref[] = "loafer.spaces.ask_before_moving_live";
constexpr char kShowProfilePref[] = "loafer.spaces.show_profile";
constexpr char kDoNotTrackPref[] = "enable_do_not_track";
constexpr char kHttpsOnlyPref[] = "https_only_mode_enabled";
constexpr char kHttpsBalancedPref[] = "https_first_balanced_mode_enabled";

double Now() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

std::string Hash(const base::Value& v) {
  std::string json;
  base::JSONWriter::Write(v, &json);
  return base::NumberToString(base::PersistentHash(json));
}

std::string Major(const std::string& version) {
  const size_t first = version.find('.');
  if (first == std::string::npos) {
    return version;
  }
  const size_t second = version.find('.', first + 1);
  return second == std::string::npos ? version : version.substr(0, second);
}

PrefService* Local() {
  return g_browser_process->local_state();
}

// --- the settings, one by one ---------------------------------------------------------

// Strengths, for the settings that protect: higher is stronger.
int TrueStrong(const base::Value& v) {
  return v.is_bool() && v.GetBool() ? 1 : 0;
}
int FalseStrong(const base::Value& v) {
  return v.is_bool() && !v.GetBool() ? 1 : 0;
}
int CookieStrength(const base::Value& v) {
  // 0 allow all, 1 block third-party, 2 block them in private windows only.
  const int mode = v.is_int() ? v.GetInt() : 0;
  return mode == 1 ? 2 : mode == 2 ? 1 : 0;
}
// Secure connections: 2 every site warns, 1 public sites warn, 0 off.
int HttpsStrength(const base::Value& v) {
  const base::DictValue* d = v.GetIfDict();
  if (!d) {
    return 0;
  }
  return d->FindBool("only").value_or(false)       ? 2
         : d->FindBool("balanced").value_or(false) ? 1
                                                   : 0;
}
int DohStrength(const base::Value& v) {
  const std::string* mode = v.is_dict() ? v.GetDict().FindString("mode") : nullptr;
  return !mode ? 0 : *mode == "secure" ? 2 : *mode == "automatic" ? 1 : 0;
}

struct Setting {
  const char* name;
  bool local;        // Local State, or the profile's
  const char* pref;  // watched; at its default, the setting never changed
  const char* pref2;
  int (*strength)(const base::Value&);  // null: the newer change wins
  base::Value (*get)(Profile*);
  bool (*set)(Profile*, const base::Value&);
};

PrefService* Store(Profile* profile, const Setting& s) {
  return s.local ? Local() : profile->GetPrefs();
}

base::Value GetBool(PrefService* prefs, const char* pref) {
  return base::Value(prefs->GetBoolean(pref));
}

bool SetBool(PrefService* prefs, const char* pref, const base::Value& v) {
  if (!v.is_bool()) {
    return false;
  }
  prefs->SetBoolean(pref, v.GetBool());
  return true;
}

#define LOCAL_BOOL(NAME, PREF)                                                 \
  Setting {                                                                    \
    NAME, true, PREF, nullptr, nullptr,                                        \
        [](Profile*) { return GetBool(Local(), PREF); },                       \
        [](Profile*, const base::Value& v) { return SetBool(Local(), PREF, v); } \
  }
#define PROFILE_BOOL(NAME, PREF, STRENGTH)                                     \
  Setting {                                                                    \
    NAME, false, PREF, nullptr, STRENGTH,                                      \
        [](Profile* p) { return GetBool(p->GetPrefs(), PREF); },               \
        [](Profile* p, const base::Value& v) {                                 \
          return SetBool(p->GetPrefs(), PREF, v);                              \
        }                                                                      \
  }

const Setting kSettings[] = {
    // Look and feel.
    LOCAL_BOOL("new_tab_opens_command_bar", shell::kNewTabOpensCommandBarPref),
    LOCAL_BOOL("keep_window_on_last_tab_close",
               shell::kKeepWindowOnLastTabClosePref),
    LOCAL_BOOL("link_window", shell::kLinkWindowPref),
    LOCAL_BOOL("top_one_line", shell::kTopOneLinePref),
    {"ui_font", true, shell::kUiFontPref, nullptr, nullptr,
     [](Profile*) { return base::Value(shell::UiFont()); },
     [](Profile*, const base::Value& v) {
       if (!v.is_string()) {
         return false;
       }
       shell::SetUiFont(v.GetString());
       return true;
     }},
    {"theme", true, shell::kThemePref, nullptr, nullptr,
     [](Profile*) { return base::Value(shell::SavedTheme()); },
     [](Profile*, const base::Value& v) {
       if (!v.is_string() || !IsThemeId(v.GetString())) {
         return false;
       }
       shell::SetTheme(v.GetString());
       return true;
     }},
    PROFILE_BOOL("middle_click_autoscroll", shell::kMiddleClickAutoscrollPref,
                 nullptr),
    PROFILE_BOOL("pip_on_tab_switch", shell::kPipOnTabSwitchPref, nullptr),
    PROFILE_BOOL("pip_when_covered", shell::kPipWhenCoveredPref, nullptr),
    {"window_look", false, kWindowLookPref, nullptr, nullptr,
     [](Profile* p) {
       return base::Value(p->GetPrefs()->GetDict(kWindowLookPref).Clone());
     },
     [](Profile* p, const base::Value& v) {
       if (!v.is_dict()) {
         return false;
       }
       p->GetPrefs()->SetDict(kWindowLookPref, v.GetDict().Clone());
       return true;
     }},
    {"archive_hours", false, kArchiveHoursPref, nullptr, nullptr,
     [](Profile* p) {
       return base::Value(p->GetPrefs()->GetInteger(kArchiveHoursPref));
     },
     [](Profile* p, const base::Value& v) {
       SpacesService* spaces = SpacesServiceFactory::GetForProfile(p);
       if (!v.is_int() || !spaces) {
         return false;
       }
       spaces->SetArchiveHours(v.GetInt());
       return true;
     }},
    // Shortcuts: only between the same Loafer x.y (SettingsPart::Apply).
    {"shortcuts", true, kShortcutsPref, nullptr, nullptr,
     [](Profile*) { return base::Value(Local()->GetDict(kShortcutsPref).Clone()); },
     [](Profile*, const base::Value& v) {
       if (!v.is_dict()) {
         return false;
       }
       Local()->SetDict(kShortcutsPref, v.GetDict().Clone());
       return true;
     }},
    {"adblock_update_mode", true, adblock::kUpdateModePref, nullptr, nullptr,
     [](Profile*) { return base::Value(Local()->GetInteger(adblock::kUpdateModePref)); },
     [](Profile*, const base::Value& v) {
       if (!v.is_int() || v.GetInt() < 0 || v.GetInt() > 2) {
         return false;
       }
       adblock::Updater::Get().SetMode(v.GetInt());
       return true;
     }},
    PROFILE_BOOL("ask_before_moving_live", kAskBeforeMovingLivePref, nullptr),
    PROFILE_BOOL("show_space_profile", kShowProfilePref, nullptr),
    // What protects: only ever towards the stronger.
    PROFILE_BOOL("do_not_track", kDoNotTrackPref, TrueStrong),
    PROFILE_BOOL("copy_clean_links", shell::kCopyCleanLinksPref, TrueStrong),
    {"https", false, kHttpsOnlyPref, kHttpsBalancedPref, HttpsStrength,
     [](Profile* p) {
       base::DictValue d;
       d.Set("only", p->GetPrefs()->GetBoolean(kHttpsOnlyPref));
       d.Set("balanced", p->GetPrefs()->GetBoolean(kHttpsBalancedPref));
       return base::Value(std::move(d));
     },
     [](Profile* p, const base::Value& v) {
       const base::DictValue* d = v.GetIfDict();
       if (!d) {
         return false;
       }
       p->GetPrefs()->SetBoolean(kHttpsOnlyPref,
                                 d->FindBool("only").value_or(false));
       p->GetPrefs()->SetBoolean(kHttpsBalancedPref,
                                 d->FindBool("balanced").value_or(false));
       return true;
     }},
    PROFILE_BOOL("adblock_enabled", adblock::kEnabledPref, TrueStrong),
    PROFILE_BOOL("adblock_leave_own_boxes", adblock::kLeaveOwnBoxesPref,
                 FalseStrong),
    PROFILE_BOOL("harder_to_recognise", recognise::kEnabledPref, TrueStrong),
    PROFILE_BOOL("suggest", kSuggestPref, FalseStrong),
    {"cookie_controls_mode", false, kCookieControlsModePref, nullptr,
     CookieStrength,
     [](Profile* p) {
       return base::Value(p->GetPrefs()->GetInteger(kCookieControlsModePref));
     },
     [](Profile* p, const base::Value& v) {
       if (!v.is_int() || v.GetInt() < 0 || v.GetInt() > 2) {
         return false;
       }
       p->GetPrefs()->SetInteger(kCookieControlsModePref, v.GetInt());
       return true;
     }},
    {"doh", true, kDohModePref, kDohTemplatesPref, DohStrength,
     [](Profile*) {
       base::DictValue d;
       d.Set("mode", Local()->GetString(kDohModePref));
       d.Set("templates", Local()->GetString(kDohTemplatesPref));
       return base::Value(std::move(d));
     },
     [](Profile*, const base::Value& v) {
       const std::string* mode = v.is_dict() ? v.GetDict().FindString("mode") : nullptr;
       const std::string* templates =
           v.is_dict() ? v.GetDict().FindString("templates") : nullptr;
       if (!mode || !templates ||
           (*mode != "off" && *mode != "automatic" && *mode != "secure") ||
           templates->size() > 4096) {
         return false;
       }
       Local()->SetString(kDohTemplatesPref, *templates);
       Local()->SetString(kDohModePref, *mode);
       return true;
     }},
    {"clear_on_quit", false, nullptr, nullptr, TrueStrong,
     [](Profile* p) {
       return base::Value(
           HostContentSettingsMapFactory::GetForProfile(p)->GetDefaultContentSetting(
               ContentSettingsType::COOKIES) == CONTENT_SETTING_SESSION_ONLY);
     },
     [](Profile* p, const base::Value& v) {
       if (!v.is_bool()) {
         return false;
       }
       HostContentSettingsMapFactory::GetForProfile(p)->SetDefaultContentSetting(
           ContentSettingsType::COOKIES,
           v.GetBool() ? CONTENT_SETTING_SESSION_ONLY : CONTENT_SETTING_ALLOW);
       return true;
     }},
    // The default search engine, by keyword: after the engines are merged.
    {"search_default", false, nullptr, nullptr, nullptr,
     [](Profile* p) {
       // Not loaded yet: no value, rather than one that seems to change.
       TemplateURLService* s = TemplateURLServiceFactory::GetForProfile(p);
       if (!s || !s->loaded()) {
         return base::Value();
       }
       const TemplateURL* chosen = s->GetDefaultSearchProvider();
       return base::Value(chosen ? base::UTF16ToUTF8(chosen->keyword())
                                 : std::string());
     },
     [](Profile* p, const base::Value& v) {
       TemplateURLService* s = TemplateURLServiceFactory::GetForProfile(p);
       if (!v.is_string() || v.GetString().empty() || !s || !s->loaded()) {
         return false;
       }
       TemplateURL* chosen =
           s->GetTemplateURLForKeyword(base::UTF8ToUTF16(v.GetString()));
       if (!chosen || !s->CanMakeDefault(chosen)) {
         return false;
       }
       if (chosen != s->GetDefaultSearchProvider()) {
         s->SetUserSelectedDefaultSearchProvider(chosen);
       }
       return true;
     }},
};

#undef LOCAL_BOOL
#undef PROFILE_BOOL

bool AtDefault(Profile* profile, const Setting& s, const base::Value& value) {
  if (!s.pref) {
    // No pref to ask: false and "" are where they start.
    return (value.is_bool() && !value.GetBool()) ||
           (value.is_string() && value.GetString().empty());
  }
  const PrefService::Preference* pref =
      Store(profile, s)->FindPreference(s.pref);
  return !pref || pref->IsDefaultValue();
}

// As Settings names them, for pairing's preview (LOAF-433).
std::string LabelOf(std::string_view name) {
  static constexpr std::pair<std::string_view, std::string_view> kLabels[] = {
      {"new_tab_opens_command_bar", "New tab opens the command bar"},
      {"keep_window_on_last_tab_close", "Keep the window when the last tab closes"},
      {"link_window", "Links from other apps in a small window"},
      {"top_one_line", "Top buttons on one line"},
      {"ui_font", "Interface font"},
      {"theme", "Theme"},
      {"middle_click_autoscroll", "Middle-click autoscroll"},
      {"pip_on_tab_switch", "Picture-in-picture on switching tabs"},
      {"pip_when_covered", "Picture-in-picture when covered"},
      {"window_look", "Colour of a new window"},
      {"archive_hours", "Archive tabs after"},
      {"shortcuts", "Keyboard shortcuts"},
      {"adblock_update_mode", "Ad blocker list updates"},
      {"ask_before_moving_live", "Ask before moving a playing tab"},
      {"show_space_profile", "The profile beside a space's name"},
      {"do_not_track", "Ask sites not to track you"},
      {"copy_clean_links", "Copy links without tracking"},
      {"https", "Secure connections"},
      {"adblock_enabled", "Ad and tracker blocker"},
      {"adblock_leave_own_boxes", "Sites' own ad boxes"},
      {"harder_to_recognise", "Harder to recognise"},
      {"suggest", "Search suggestions"},
      {"cookie_controls_mode", "Third-party cookies"},
      {"doh", "Secure DNS"},
      {"clear_on_quit", "Clear cookies when Loafer quits"},
      {"search_default", "Search engine"},
  };
  for (const auto& [k, v] : kLabels) {
    if (k == name) {
      return std::string(v);
    }
  }
  return std::string(name);
}

// A value in words.
std::string Describe(Profile* profile,
                     std::string_view name,
                     const base::Value& v) {
  if (name == "theme" && v.is_string()) {
    const Theme* theme = FindTheme(v.GetString());
    return theme ? theme->name
           : shell::IsOwnThemeId(v.GetString()) ? "one of your own"
                                                : v.GetString();
  }
  if (name == "ui_font" && v.is_string()) {
    for (const shell::UiFontChoice& f : shell::kUiFonts) {
      if (v.GetString() == f.id) {
        return f.name;
      }
    }
  }
  if (name == "archive_hours" && v.is_int()) {
    return v.GetInt() <= 0 ? "never"
                           : base::NumberToString(v.GetInt()) + " hours";
  }
  if (name == "cookie_controls_mode" && v.is_int()) {
    return v.GetInt() == 1 ? "blocked"
           : v.GetInt() == 2 ? "blocked in private windows"
                             : "allowed";
  }
  if (name == "adblock_update_mode" && v.is_int()) {
    return v.GetInt() == 2 ? "automatic" : v.GetInt() == 1 ? "when asked" : "off";
  }
  if (name == "adblock_leave_own_boxes" && v.is_bool()) {
    return v.GetBool() ? "left" : "hidden";
  }
  if (name == "https") {
    const int n = HttpsStrength(v);
    return n == 2 ? "warn before every insecure site"
           : n == 1 ? "warn before insecure public sites"
                    : "open sites as they are";
  }
  if (name == "doh" && v.is_dict()) {
    const std::string* mode = v.GetDict().FindString("mode");
    return !mode || *mode == "off" ? "off"
           : *mode == "secure"     ? "always"
                                   : "when your network has it";
  }
  if (name == "search_default" && v.is_string()) {
    TemplateURLService* s = TemplateURLServiceFactory::GetForProfile(profile);
    const TemplateURL* t =
        s && s->loaded()
            ? s->GetTemplateURLForKeyword(base::UTF8ToUTF16(v.GetString()))
            : nullptr;
    return t ? base::UTF16ToUTF8(t->short_name()) : v.GetString();
  }
  if (v.is_bool()) {
    return v.GetBool() ? "on" : "off";
  }
  if (v.is_string()) {
    return v.GetString();
  }
  if (v.is_int()) {
    return base::NumberToString(v.GetInt());
  }
  return "changed";
}

// What a change of a search engine is told by: all of it but the keyword.
std::string ContentOf(const TemplateURLData& data) {
  return base::JoinString({base::UTF16ToUTF8(data.short_name()), data.url(),
                           data.suggestions_url},
                          "\x1f");
}

base::DictValue EngineEntry(double a, double t, const TemplateURLData& data) {
  return base::DictValue().Set("a", a).Set("t", t).Set(
      "h", Hash(base::Value(ContentOf(data))));
}

// When the engine |keyword| last changed; 0 while that isn't known.
double EngineChanged(const base::DictValue& ledger, const std::string& keyword) {
  const base::DictValue* entry = ledger.FindDict(keyword);
  return entry ? entry->FindDouble("t").value_or(0) : 0;
}

// The later of that and when it arrived: only a removal after it counts.
double EngineSince(const base::DictValue& ledger, const std::string& keyword) {
  const base::DictValue* entry = ledger.FindDict(keyword);
  return entry ? std::max(entry->FindDouble("a").value_or(0),
                          entry->FindDouble("t").value_or(0))
               : ledger.FindDouble(keyword).value_or(0);
}

// The profile's own engines by keyword, the one in use where two share one.
std::map<std::string, const TemplateURL*> CustomEngines(
    TemplateURLService* service) {
  std::map<std::string, const TemplateURL*> out;
  for (const TemplateURL* url : service->GetTemplateURLs()) {
    if (IsCustomEngine(url)) {
      const TemplateURL*& best = out[base::UTF16ToUTF8(url->keyword())];
      if (!best || url->IsBetterThanConflictingEngine(best)) {
        best = url;
      }
    }
  }
  return out;
}

// A peer's engine, new here or changed: nothing if it can't be used.
std::optional<TemplateURLData> ReadEngine(const base::Value& value) {
  const base::DictValue* e = value.GetIfDict();
  const std::string* name = e ? e->FindString("name") : nullptr;
  const std::string* keyword = e ? e->FindString("keyword") : nullptr;
  const std::string* url = e ? e->FindString("url") : nullptr;
  if (!name || !keyword || !url || !IsUsableKeyword(*keyword) ||
      url->empty() || keyword->size() > 200 || url->size() > 4096) {
    return std::nullopt;
  }
  TemplateURLData data;
  data.SetShortName(base::UTF8ToUTF16(*name));
  data.SetKeyword(base::UTF8ToUTF16(*keyword));
  data.SetURL(*url);
  if (const std::string* suggest = e->FindString("suggest")) {
    data.suggestions_url = *suggest;
  }
  data.safe_for_autoreplace = false;
  data.is_active = TemplateURLData::ActiveStatus::kTrue;
  return data;
}

// What another device gets of the engines the person has (SettingsPart::
// Build), one line each; none while they aren't loaded.
std::optional<std::set<std::string>> EnginesSent(TemplateURLService* service) {
  if (!service->loaded()) {
    return std::nullopt;
  }
  std::set<std::string> out;
  for (const TemplateURL* url : service->GetTemplateURLs()) {
    if (IsChosenEngine(*service, url)) {
      out.insert(base::JoinString({base::UTF16ToUTF8(url->keyword()),
                                   ContentOf(url->data())},
                                  "\x1f"));
    }
  }
  return out;
}

}  // namespace

// --- SettingsPart --------------------------------------------------------------------------

SettingsPart::SettingsPart(Profile* profile) : profile_(profile) {}
SettingsPart::~SettingsPart() = default;

// static
void SettingsPart::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kSettingsPref);
  registry->RegisterDictionaryPref(kEnginesPref);
  registry->RegisterDictionaryPref(kEngineTombsPref);
  RegisterOwnThemesSyncPrefs(registry);
}

void SettingsPart::Start() {
  if (started_) {
    return;
  }
  started_ = true;
  // The search engines load on first use: from now, so their default is
  // known by the first exchange.
  if (TemplateURLService* search =
          TemplateURLServiceFactory::GetForProfile(profile_)) {
    engines_seen_ = EnginesSent(search);
    engines_observation_.Observe(search);
    search->Load();
  }
  Refresh();
  local_.Init(Local());
  profile_prefs_.Init(profile_->GetPrefs());
  const auto cb = base::BindRepeating(&SettingsPart::OnPrefChanged,
                                      base::Unretained(this));
  for (const Setting& s : kSettings) {
    PrefChangeRegistrar& r = s.local ? local_ : profile_prefs_;
    for (const char* pref : {s.pref, s.pref2}) {
      if (pref && !r.IsObserved(pref)) {
        r.Add(pref, cb);
      }
    }
  }
  RefreshOwnThemes(profile_->GetPrefs());
  own_themes_ = shell::OnOwnThemes(
      base::BindRepeating([](const base::RepeatingClosure& changed,
                             bool) { changed.Run(); },
                          cb));
}

void SettingsPart::Stop() {
  started_ = false;
  local_.RemoveAll();
  profile_prefs_.RemoveAll();
  own_themes_ = {};
  engines_observation_.Reset();
  engines_seen_.reset();
}

void SettingsPart::OnTemplateURLServiceChanged() {
  if (applying_) {
    return;  // Apply() looks again as it ends
  }
  std::optional<std::set<std::string>> now =
      EnginesSent(engines_observation_.GetSource());
  if (now == engines_seen_) {
    return;
  }
  const bool loading = !engines_seen_;
  engines_seen_ = std::move(now);
  if (loading) {
    return;
  }
  RefreshEngines();  // when it was, also with no device connected
  if (on_change_) {
    on_change_.Run();
  }
}

void SettingsPart::OnTemplateURLServiceShuttingDown() {
  engines_observation_.Reset();
}

void SettingsPart::OnPrefChanged() {
  if (applying_) {
    return;
  }
  Refresh();
  RefreshOwnThemes(profile_->GetPrefs());
  if (on_change_) {
    on_change_.Run();
  }
}

void SettingsPart::Refresh() {
  ScopedDictPrefUpdate ledger(profile_->GetPrefs(), kSettingsPref);
  for (const Setting& s : kSettings) {
    const base::Value value = s.get(profile_);
    if (value.is_none()) {
      continue;  // not known yet
    }
    const std::string hash = Hash(value);
    base::DictValue* entry = ledger->FindDict(s.name);
    if (!entry) {
      // First seen: a value left at its default never changed; one set
      // before sync existed changed at some time, before anything since.
      base::DictValue e;
      e.Set("t", AtDefault(profile_, s, value) ? 0.0 : 1.0);
      e.Set("h", hash);
      ledger->Set(s.name, std::move(e));
    } else if (const std::string* h = entry->FindString("h"); !h || *h != hash) {
      entry->Set("t", Now());
      entry->Set("h", hash);
    }
  }
}

void SettingsPart::RefreshEngines() {
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile_);
  if (!service || !service->loaded()) {
    return;
  }
  const std::map<std::string, const TemplateURL*> engines =
      CustomEngines(service);
  ScopedDictPrefUpdate ledger(profile_->GetPrefs(), kEnginesPref);
  ScopedDictPrefUpdate tombs(profile_->GetPrefs(), kEngineTombsPref);
  const bool first_look = ledger->empty() && tombs->empty();
  const double now = Now();
  for (const auto& [k, url] : engines) {
    // One picked up stays out of it. One sent before -- by an older Loafer, or
    // while it was the default -- keeps what is noted of it.
    if (!IsChosenEngine(*service, url)) {
      continue;
    }
    const base::Value* noted = ledger->Find(k);
    const base::DictValue* entry = noted ? noted->GetIfDict() : nullptr;
    double a = now, t = now;
    if (entry) {
      const std::string* h = entry->FindString("h");
      if (h && *h == Hash(base::Value(ContentOf(url->data())))) {
        tombs->Remove(k);
        continue;
      }
      a = entry->FindDouble("a").value_or(0);
      // Later than the change it is made over, though that came from a device
      // whose clock is ahead.
      t = std::max(now, EngineChanged(*ledger, k) + 1);
    } else {
      if (noted) {
        a = noted->GetIfDouble().value_or(0);
      }
      if (noted || first_look) {
        // Changed before anyone looked: when, Chromium knows.
        t = std::clamp(url->last_modified().InMillisecondsFSinceUnixEpoch(),
                       1.0, now);
      }
      // As it came with Loafer, it's no change: a new device's don't undo
      // those made on another.
      if (IsReadyMadeEngine(url->data()) && !tombs->Find(k)) {
        t = 0;
      }
    }
    ledger->Set(k, EngineEntry(a, t, url->data()));
    tombs->Remove(k);
  }
  std::vector<std::string> gone;
  for (const auto [k, v] : *ledger) {
    if (!engines.contains(k)) {
      gone.push_back(k);
    }
  }
  for (const std::string& k : gone) {
    tombs->Set(k, std::max(now, EngineSince(*ledger, k) + 1));
    ledger->Remove(k);
  }
}

base::DictValue SettingsPart::Build() {
  Refresh();
  RefreshEngines();
  PrefService* prefs = profile_->GetPrefs();
  const base::DictValue& ledger = prefs->GetDict(kSettingsPref);
  base::DictValue items;
  for (const Setting& s : kSettings) {
    const base::DictValue* entry = ledger.FindDict(s.name);
    base::Value value = s.get(profile_);
    if (value.is_none() || !entry) {
      continue;
    }
    base::DictValue item;
    item.Set("v", std::move(value));
    item.Set("t", entry->FindDouble("t").value_or(0));
    items.Set(s.name, std::move(item));
  }
  base::ListValue engines;
  const base::DictValue& noted = prefs->GetDict(kEnginesPref);
  if (TemplateURLService* service =
          TemplateURLServiceFactory::GetForProfile(profile_);
      service && service->loaded()) {
    for (const auto& [keyword, url] : CustomEngines(service)) {
      if (!IsChosenEngine(*service, url)) {
        continue;
      }
      base::DictValue engine;
      engine.Set("name", url->short_name());
      engine.Set("keyword", keyword);
      engine.Set("url", url->url());
      engine.Set("suggest", url->suggestions_url());
      engine.Set("a", EngineSince(noted, keyword));
      engine.Set("t", EngineChanged(noted, keyword));
      engines.Append(std::move(engine));
    }
  }
  base::DictValue out;
  out.Set("items", std::move(items));
  out.Set("engines", std::move(engines));
  out.Set("engine_tombs", prefs->GetDict(kEngineTombsPref).Clone());
  out.Set("themes", BuildOwnThemes(prefs));
  return out;
}

int SettingsPart::Apply(const base::DictValue& state,
                        const std::string& version,
                        bool adopt) {
  Refresh();
  RefreshEngines();
  applying_ = true;
  int changed = 0;
  changes_.clear();
  PrefService* prefs = profile_->GetPrefs();
  // The engines first, so a default among them can be chosen. Adopting,
  // this device's own that the other lacks go too.
  TemplateURLService* service = TemplateURLServiceFactory::GetForProfile(profile_);
  if (service && service->loaded()) {
    std::set<std::string> theirs;
    ScopedDictPrefUpdate ledger(prefs, kEnginesPref);
    const base::DictValue& my_tombs = prefs->GetDict(kEngineTombsPref);
    static const base::NoDestructor<base::ListValue> kNone;
    const base::ListValue* list = state.FindList("engines");
    for (const base::Value& value : list ? *list : *kNone) {
      const std::optional<TemplateURLData> data = ReadEngine(value);
      if (!data) {
        continue;
      }
      const base::DictValue& e = value.GetDict();
      const std::string keyword = base::UTF16ToUTF8(data->keyword());
      theirs.insert(keyword);
      // Removed here after it was added or changed there: this device's choice.
      if (!adopt && my_tombs.FindDouble(keyword).value_or(0) >
                        e.FindDouble("a").value_or(0)) {
        continue;
      }
      // When it last changed there. An older Loafer doesn't say: it only adds
      // what is missing, and never changes one that is here.
      const std::optional<double> changed_there = e.FindDouble("t");
      double arrived = e.FindDouble("a").value_or(Now());
      TemplateURL* here = service->GetTemplateURLForKeyword(data->keyword());
      if (here) {
        if (!IsCustomEngine(here)) {
          continue;  // built in, or a policy's or an extension's
        }
        const std::string ours = ContentOf(here->data());
        const std::string offered = ContentOf(*data);
        // One not noted was only picked up here: theirs, chosen there, wins,
        // and works by its keyword from now on.
        const bool noted = ledger->contains(keyword);
        if (offered == ours && (noted || !changed_there)) {
          continue;
        }
        if (!adopt && !changed_there) {
          continue;
        }
        if (!adopt && noted) {
          // The newest change wins; of two at the same moment the same one on
          // both devices. Two as they came with Loafer stay.
          const double changed_here = EngineChanged(*ledger, keyword);
          if (*changed_there < changed_here ||
              (*changed_there == changed_here &&
               (changed_here == 0 || offered < ours))) {
            continue;
          }
        }
        if (const base::DictValue* entry = ledger->FindDict(keyword)) {
          arrived = entry->FindDouble("a").value_or(0);
        }
        const bool off =
            here->is_active() == TemplateURLData::ActiveStatus::kFalse;
        service->ResetTemplateURL(here, data->short_name(), data->keyword(),
                                  data->url(), data->suggestions_url);
        if (off) {
          service->SetIsActiveTemplateURL(here, false);
        }
        changes_.push_back("~Site search " + keyword);
      } else {
        here = service->Add(std::make_unique<TemplateURL>(*data));
        if (!here) {
          continue;
        }
        changes_.push_back("+Site search " + keyword);
      }
      ++changed;
      // Noted with their times, so it isn't this device's own change. Adopted,
      // it counts as changed now, as the settings below do.
      ledger->Set(keyword, adopt ? EngineEntry(Now(), Now(), here->data())
                                 : EngineEntry(arrived,
                                               changed_there.value_or(0),
                                               here->data()));
    }
    // Removals: one removed there after it arrived or changed here goes here
    // too; or, adopting, every one of this device's the other doesn't have.
    // Not one that was only picked up here.
    const base::DictValue* their_tombs = state.FindDict("engine_tombs");
    std::vector<const TemplateURL*> remove;
    std::map<std::string, double> removed;
    for (const TemplateURL* url : service->GetTemplateURLs()) {
      const std::string keyword = base::UTF16ToUTF8(url->keyword());
      if (!IsCustomEngine(url) || url == service->GetDefaultSearchProvider() ||
          theirs.contains(keyword) || !ledger->contains(keyword)) {
        continue;
      }
      const double when =
          their_tombs ? their_tombs->FindDouble(keyword).value_or(0) : 0;
      if (adopt || when > EngineSince(*ledger, keyword)) {
        remove.push_back(url);
        removed[keyword] = adopt ? Now() : when;
      }
    }
    for (const TemplateURL* url : remove) {
      changes_.push_back("-Site search " + base::UTF16ToUTF8(url->keyword()));
      service->Remove(url);
      ++changed;
    }
    ScopedDictPrefUpdate tombs(prefs, kEngineTombsPref);
    for (const auto& [keyword, when] : removed) {
      ledger->Remove(keyword);
      tombs->Set(keyword, when);
    }
  }
  // Before the theme for everywhere, which can be one of them. An older Loafer
  // sends none, and has none to take away.
  if (const base::DictValue* themes = state.FindDict("themes")) {
    changed += ApplyOwnThemes(prefs, *themes, adopt, &changes_);
  }
  const base::DictValue* items = state.FindDict("items");
  for (const Setting& s : kSettings) {
    const base::DictValue* item = items ? items->FindDict(s.name) : nullptr;
    const base::Value* v = item ? item->Find("v") : nullptr;
    if (!v) {
      continue;
    }
    // Shortcuts are keyed by the build's command ids.
    if (std::string_view(s.name) == "shortcuts" &&
        Major(version) != Major(base::UTF16ToUTF8(kLoaferVersion))) {
      continue;
    }
    const double their_t = item->FindDouble("t").value_or(0);
    ScopedDictPrefUpdate ledger(prefs, kSettingsPref);
    base::DictValue* entry = ledger->FindDict(s.name);
    const double our_t = entry ? entry->FindDouble("t").value_or(0) : 0;
    const base::Value ours = s.get(profile_);
    if (ours.is_none() || v->is_none()) {
      continue;
    }
    if (Hash(*v) == Hash(ours)) {
      continue;
    }
    // Adopting, theirs is taken whatever its time; protection still only
    // ever gets stronger.
    bool take = adopt || their_t > our_t;
    if (s.strength) {
      const int theirs = s.strength(*v), mine = s.strength(ours);
      take = theirs > mine || (theirs == mine && (adopt || their_t > our_t));
    }
    if (!take || !s.set(profile_, *v)) {
      continue;
    }
    // Recorded as it is now: a setter may clamp what it was given. Adopted,
    // it counts as changed now, so it wins the next exchange too.
    base::DictValue e;
    e.Set("t", adopt ? Now() : std::max(their_t, our_t));
    const base::Value now_value = s.get(profile_);
    changes_.push_back("~" + LabelOf(s.name) + ": " +
                       Describe(profile_, s.name, now_value));
    e.Set("h", Hash(now_value));
    ledger->Set(s.name, std::move(e));
    ++changed;
  }
  applying_ = false;
  RefreshEngines();
  if (engines_observation_.IsObserving()) {
    engines_seen_ = EnginesSent(engines_observation_.GetSource());
  }
  return changed;
}

std::vector<SettingChange> SettingsPart::Diff(const base::DictValue& state,
                                              const std::string& version,
                                              bool theirs_win) {
  std::vector<SettingChange> out;
  const base::DictValue* items = state.FindDict("items");
  for (const Setting& s : kSettings) {
    const base::DictValue* item = items ? items->FindDict(s.name) : nullptr;
    const base::Value* v = item ? item->Find("v") : nullptr;
    const base::Value ours = s.get(profile_);
    if (!v || v->is_none() || ours.is_none() || Hash(*v) == Hash(ours)) {
      continue;
    }
    if (std::string_view(s.name) == "shortcuts" &&
        Major(version) != Major(base::UTF16ToUTF8(kLoaferVersion))) {
      continue;
    }
    // |from| is what the device that changes has now, |to| what it gets.
    const base::Value& from = theirs_win ? ours : *v;
    const base::Value& to = theirs_win ? *v : ours;
    SettingChange c;
    c.label = LabelOf(s.name);
    c.from = Describe(profile_, s.name, from);
    c.to = Describe(profile_, s.name, to);
    c.kept = s.strength && s.strength(to) < s.strength(from);
    out.push_back(std::move(c));
  }
  // Search engines of the device that gives, which the other lacks.
  TemplateURLService* service = TemplateURLServiceFactory::GetForProfile(profile_);
  if (theirs_win && service && service->loaded()) {
    std::vector<std::string> added;
    static const base::NoDestructor<base::ListValue> kNone;
    const base::ListValue* list = state.FindList("engines");
    for (const base::Value& value : list ? *list : *kNone) {
      const std::string* keyword =
          value.is_dict() ? value.GetDict().FindString("keyword") : nullptr;
      if (keyword && IsUsableKeyword(*keyword) &&
          !service->GetTemplateURLForKeyword(base::UTF8ToUTF16(*keyword))) {
        added.push_back(*keyword);
      }
    }
    if (!added.empty()) {
      SettingChange c;
      c.label = added.size() == 1 ? "Site search" : "Site searches";
      c.to = base::JoinString(added, ", ");
      c.added = true;
      out.push_back(std::move(c));
    }
  }
  const base::DictValue* themes = theirs_win ? state.FindDict("themes") : nullptr;
  if (const std::vector<std::string> added =
          themes ? OwnThemesMissingHere(*themes) : std::vector<std::string>();
      !added.empty()) {
    SettingChange c;
    c.label = added.size() == 1 ? "Your theme" : "Your themes";
    c.to = base::JoinString(added, ", ");
    c.added = true;
    out.push_back(std::move(c));
  }
  return out;
}

// --- SitesPart --------------------------------------------------------------------------------

SitesPart::SitesPart(Profile* profile) : profile_(profile) {}
SitesPart::~SitesPart() = default;

// static
void SitesPart::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kSitesPref);
  registry->RegisterDictionaryPref(kSiteTombsPref);
  registry->RegisterDictionaryPref(kKeptSuggestedPref);
  registry->RegisterListPref(kKeptDismissedPref);
}

void SitesPart::Start() {
  if (started_) {
    return;
  }
  started_ = true;
  Refresh();
  observation_.Observe(HostContentSettingsMapFactory::GetForProfile(profile_));
}

void SitesPart::Stop() {
  started_ = false;
  observation_.Reset();
}

std::map<std::string, ContentSetting> SitesPart::Collect() const {
  std::map<std::string, ContentSetting> out;
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile_);
  for (const content_settings::ContentSettingsInfo* info :
       *content_settings::ContentSettingsRegistry::GetInstance()) {
    const ContentSettingsType type = info->website_settings_info()->type();
    if (!info->IsSettingValid(CONTENT_SETTING_BLOCK)) {
      continue;
    }
    for (const ContentSettingPatternSource& rule :
         map->GetSettingsForOneType(type)) {
      if (rule.source != content_settings::ProviderType::kPrefProvider ||
          rule.incognito || rule.IsExpired() ||
          (rule.primary_pattern == ContentSettingsPattern::Wildcard() &&
           rule.secondary_pattern == ContentSettingsPattern::Wildcard())) {
        continue;
      }
      std::string key = std::string(info->website_settings_info()->name()) +
                        kSep + rule.primary_pattern.ToString() + kSep +
                        rule.secondary_pattern.ToString();
      out[std::move(key)] = rule.GetContentSetting();
    }
  }
  return out;
}

void SitesPart::Refresh() {
  const std::map<std::string, ContentSetting> now = Collect();
  PrefService* prefs = profile_->GetPrefs();
  ScopedDictPrefUpdate ledger(prefs, kSitesPref);
  ScopedDictPrefUpdate tombs(prefs, kSiteTombsPref);
  const double t = Now();
  for (const auto& [key, setting] : now) {
    if (setting == CONTENT_SETTING_BLOCK && !ledger->Find(key)) {
      ledger->Set(key, t);
      tombs->Remove(key);
    }
  }
  std::vector<std::string> gone;
  for (const auto [key, a] : *ledger) {
    auto it = now.find(key);
    if (it == now.end() || it->second != CONTENT_SETTING_BLOCK) {
      gone.push_back(key);
    }
  }
  for (const std::string& key : gone) {
    ledger->Remove(key);
    tombs->Set(key, t);
  }
  const double old = (base::Time::Now() - kTombLife).InMillisecondsFSinceUnixEpoch();
  std::vector<std::string> expired;
  for (const auto [key, when] : *tombs) {
    if (when.GetIfDouble().value_or(0) < old) {
      expired.push_back(key);
    }
  }
  for (const std::string& key : expired) {
    tombs->Remove(key);
  }
}

void SitesPart::OnContentSettingChanged(
    const ContentSettingsPattern& primary_pattern,
    const ContentSettingsPattern& secondary_pattern,
    ContentSettingsTypeSet content_type_set) {
  if (applying_ || !started_) {
    return;
  }
  const size_t before = profile_->GetPrefs()->GetDict(kSitesPref).size();
  Refresh();
  // Only a new block is news for the other devices: allowances and a
  // block removed stay here.
  if (profile_->GetPrefs()->GetDict(kSitesPref).size() > before && on_change_) {
    on_change_.Run();
  }
}

base::ListValue SitesPart::Build() {
  Refresh();
  base::ListValue out;
  for (const auto [key, a] : profile_->GetPrefs()->GetDict(kSitesPref)) {
    base::DictValue item;
    item.Set("k", key);
    item.Set("a", a.GetIfDouble().value_or(0));
    out.Append(std::move(item));
  }
  return out;
}

int SitesPart::Apply(const base::ListValue& blocks) {
  Refresh();
  const std::map<std::string, ContentSetting> here = Collect();
  const base::DictValue& tombs = profile_->GetPrefs()->GetDict(kSiteTombsPref);
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile_);
  auto* website_registry = content_settings::WebsiteSettingsRegistry::GetInstance();
  auto* content_registry = content_settings::ContentSettingsRegistry::GetInstance();
  applying_ = true;
  int changed = 0;
  for (const base::Value& value : blocks) {
    const base::DictValue* b = value.GetIfDict();
    const std::string* key = b ? b->FindString("k") : nullptr;
    if (!key || key->size() > 2048 || here.contains(*key)) {
      // Blocked here already, or this device chose otherwise for the site.
      continue;
    }
    // Unblocked here after it was blocked there: this device's choice.
    if (tombs.FindDouble(*key).value_or(0) > b->FindDouble("a").value_or(0)) {
      continue;
    }
    const std::vector<std::string> parts =
        base::SplitString(*key, std::string(1, kSep), base::KEEP_WHITESPACE,
                          base::SPLIT_WANT_ALL);
    if (parts.size() != 3) {
      continue;
    }
    const content_settings::WebsiteSettingsInfo* website =
        website_registry->GetByName(parts[0]);
    const content_settings::ContentSettingsInfo* info =
        website ? content_registry->Get(website->type()) : nullptr;
    const ContentSettingsPattern p = ContentSettingsPattern::FromString(parts[1]);
    const ContentSettingsPattern s = ContentSettingsPattern::FromString(parts[2]);
    if (!info || !info->IsSettingValid(CONTENT_SETTING_BLOCK) || !p.IsValid() ||
        !s.IsValid() ||
        (p == ContentSettingsPattern::Wildcard() &&
         s == ContentSettingsPattern::Wildcard())) {
      continue;
    }
    // A second site, for a permission that has none: storing it would end the
    // browser, again after each start (LOAF-692).
    if (s != ContentSettingsPattern::Wildcard() &&
        !website->SupportsSecondaryPattern()) {
      continue;
    }
    map->SetContentSettingCustomScope(p, s, website->type(),
                                      CONTENT_SETTING_BLOCK);
    ++changed;
  }
  applying_ = false;
  Refresh();
  return changed;
}

// --- the sites kept from clearing on quit -----------------------------------------------

namespace {

// This profile's own kept sites: cookies allowed by an exception of the
// user's, which "Clear on quit" leaves alone.
std::set<std::string> KeptHere(Profile* profile) {
  std::set<std::string> out;
  for (const ContentSettingPatternSource& rule :
       HostContentSettingsMapFactory::GetForProfile(profile)
           ->GetSettingsForOneType(ContentSettingsType::COOKIES)) {
    if (rule.source == content_settings::ProviderType::kPrefProvider &&
        !rule.incognito && rule.GetContentSetting() == CONTENT_SETTING_ALLOW &&
        rule.secondary_pattern == ContentSettingsPattern::Wildcard() &&
        rule.primary_pattern != ContentSettingsPattern::Wildcard()) {
      out.insert(rule.primary_pattern.ToString());
    }
  }
  return out;
}

}  // namespace

base::ListValue CollectKept(Profile* profile) {
  base::ListValue out;
  for (const std::string& p : KeptHere(profile)) {
    out.Append(p);
  }
  return out;
}

int SuggestKept(Profile* profile,
                const base::ListValue& kept,
                const std::string& device) {
  const std::set<std::string> here = KeptHere(profile);
  PrefService* prefs = profile->GetPrefs();
  std::set<std::string> dismissed;
  for (const base::Value& v : prefs->GetList(kKeptDismissedPref)) {
    if (v.is_string()) {
      dismissed.insert(v.GetString());
    }
  }
  ScopedDictPrefUpdate suggested(prefs, kKeptSuggestedPref);
  int added = 0;
  for (const base::Value& v : kept) {
    if (!v.is_string() || v.GetString().size() > 300) {
      continue;
    }
    const ContentSettingsPattern p = ContentSettingsPattern::FromString(v.GetString());
    const std::string key = p.ToString();
    if (!p.IsValid() || IsForEverySite(p) ||
        here.contains(key) || dismissed.contains(key) || suggested->Find(key)) {
      continue;
    }
    suggested->Set(key, device.substr(0, 64));
    ++added;
  }
  // Kept here since, by other means: no longer a suggestion.
  std::vector<std::string> done;
  for (const auto [key, from] : *suggested) {
    if (here.contains(key)) {
      done.push_back(key);
    }
  }
  for (const std::string& key : done) {
    suggested->Remove(key);
  }
  return added;
}

std::vector<std::pair<std::string, std::string>> KeptSuggestions(
    Profile* profile) {
  std::vector<std::pair<std::string, std::string>> out;
  for (const auto [key, from] : profile->GetPrefs()->GetDict(kKeptSuggestedPref)) {
    out.emplace_back(key, from.is_string() ? from.GetString() : std::string());
  }
  return out;
}

void AnswerKept(Profile* profile, const std::string& pattern, bool keep) {
  PrefService* prefs = profile->GetPrefs();
  if (!prefs->GetDict(kKeptSuggestedPref).Find(pattern)) {
    return;  // only what was offered
  }
  ScopedDictPrefUpdate(prefs, kKeptSuggestedPref)->Remove(pattern);
  if (!keep) {
    ScopedListPrefUpdate(prefs, kKeptDismissedPref)->Append(pattern);
    return;
  }
  const ContentSettingsPattern p = ContentSettingsPattern::FromString(pattern);
  if (p.IsValid() && p != ContentSettingsPattern::Wildcard()) {
    HostContentSettingsMapFactory::GetForProfile(profile)
        ->SetContentSettingCustomScope(p, ContentSettingsPattern::Wildcard(),
                                       ContentSettingsType::COOKIES,
                                       CONTENT_SETTING_ALLOW);
  }
}

// --- HistoryPart ----------------------------------------------------------------------------

namespace {

// The oldest go first, past the cap or half a year.
void TrimTombs(base::ListValue& tombs) {
  const double old = (base::Time::Now() - kTombLife).InMillisecondsFSinceUnixEpoch();
  tombs.EraseIf([old](const base::Value& v) {
    return !v.is_dict() || v.GetDict().FindDouble("t").value_or(0) < old;
  });
  if (tombs.size() > kMaxHistoryTombs) {
    tombs.erase(tombs.begin(),
                tombs.begin() + (tombs.size() - kMaxHistoryTombs));
  }
}

// What was removed from the history, here or on another device: a page that
// comes in with a last visit from before its removal stays out (LOAF-703).
// The sender hadn't heard of the removal yet.
class Removals {
 public:
  void Add(const base::ListValue& tombs) {
    for (const base::Value& v : tombs) {
      const base::DictValue* d = v.GetIfDict();
      const double t = d ? d->FindDouble("t").value_or(0) : 0;
      if (t <= 0) {
        continue;
      }
      if (d->FindBool("all").value_or(false)) {
        all_ = std::max(all_, t);
      } else if (const std::string* u = d->FindString("u")) {
        double& at = pages_[*u];
        at = std::max(at, t);
      } else if (const std::string* one = d->FindString("v")) {
        page_ranges_[*one].emplace_back(d->FindDouble("f").value_or(0),
                                        std::min(d->FindDouble("g").value_or(t), t));
      } else if (std::optional<double> b = d->FindDouble("b")) {
        ranges_.emplace_back(*b, std::min(d->FindDouble("e").value_or(t), t));
      }
    }
  }

  bool Covers(const std::string& url, double when) const {
    if (when <= all_ || Within(ranges_, when)) {
      return true;
    }
    if (auto it = pages_.find(url); it != pages_.end() && when <= it->second) {
      return true;
    }
    auto it = page_ranges_.find(url);
    return it != page_ranges_.end() && Within(it->second, when);
  }

 private:
  using Ranges = std::vector<std::pair<double, double>>;
  static bool Within(const Ranges& ranges, double when) {
    return std::ranges::any_of(ranges, [when](const auto& r) {
      return when >= r.first && when <= r.second;
    });
  }

  double all_ = 0;
  Ranges ranges_;
  std::map<std::string, double> pages_;
  std::map<std::string, Ranges> page_ranges_;
};

}  // namespace

HistoryPart::HistoryPart(Profile* profile) : profile_(profile) {}
HistoryPart::~HistoryPart() = default;

// static
void HistoryPart::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterListPref(kHistoryTombsPref);
  registry->RegisterListPref(kHistoryTakenPref);
}

history::HistoryService* HistoryPart::service() const {
  return HistoryServiceFactory::GetForProfile(profile_,
                                              ServiceAccessType::EXPLICIT_ACCESS);
}

void HistoryPart::Start() {
  if (started_) {
    return;
  }
  started_ = true;
  if (history::HistoryService* s = service()) {
    observation_.Observe(s);
  }
}

void HistoryPart::Stop() {
  started_ = false;
  observation_.Reset();
}

void HistoryPart::HistoryServiceBeingDeleted(history::HistoryService* service) {
  observation_.Reset();
}

void HistoryPart::OnHistoryDeletions(history::HistoryService* service,
                                     const history::DeletionInfo& info) {
  // Expiry is each device's own; and what a peer's deletion removed here is
  // that deletion, already recorded where it was made.
  if (!started_ || info.is_from_expiration() || applying_ > 0) {
    return;
  }
  const double t = Now();
  ScopedListPrefUpdate tombs(profile_->GetPrefs(), kHistoryTombsPref);
  if (info.IsAllHistory()) {
    // Everything before now: older records say nothing more.
    tombs->clear();
    base::DictValue d;
    d.Set("all", true);
    d.Set("t", t);
    tombs->Append(std::move(d));
    return;
  }
  if (info.time_range().IsValid() &&
      (!info.restrict_urls() || info.restrict_urls()->empty())) {
    base::DictValue d;
    d.Set("b", info.time_range().begin().InMillisecondsFSinceUnixEpoch());
    d.Set("e", info.time_range().end().is_null()
                   ? t
                   : info.time_range().end().InMillisecondsFSinceUnixEpoch());
    d.Set("t", t);
    tombs->Append(std::move(d));
  } else {
    std::set<GURL> gone;
    for (const history::URLRow& row : info.deleted_rows()) {
      if (!row.url().SchemeIsHTTPOrHTTPS()) {
        continue;
      }
      base::DictValue d;
      d.Set("u", row.url().spec());
      d.Set("t", t);
      tombs->Append(std::move(d));
      gone.insert(row.url());
    }
    // One day's visits, as the History page removes them, of a page with
    // others left: not among the deleted rows.
    if (info.time_range().IsValid() && info.restrict_urls()) {
      const base::Time end = info.time_range().end();
      for (const GURL& url : *info.restrict_urls()) {
        if (!url.SchemeIsHTTPOrHTTPS() || gone.contains(url)) {
          continue;
        }
        base::DictValue d;
        d.Set("v", url.spec());
        d.Set("f", info.time_range().begin().InMillisecondsFSinceUnixEpoch());
        d.Set("g", end.is_null()
                       ? t
                       : std::min(t, end.InMillisecondsFSinceUnixEpoch()));
        d.Set("t", t);
        tombs->Append(std::move(d));
      }
    }
  }
  TrimTombs(tombs.Get());
}

void HistoryPart::Build(double since,
                        base::OnceCallback<void(base::DictValue)> done) {
  history::HistoryService* s = service();
  base::DictValue out;
  base::ListValue deleted;
  for (const base::Value& v : profile_->GetPrefs()->GetList(kHistoryTombsPref)) {
    if (v.is_dict() && v.GetDict().FindDouble("t").value_or(0) >= since) {
      deleted.Append(v.Clone());
    }
  }
  out.Set("deleted", std::move(deleted));
  if (!s) {
    out.Set("pages", base::ListValue());
    std::move(done).Run(std::move(out));
    return;
  }
  history::QueryOptions options;
  const base::Time first = base::Time::Now() - kFirstHistory;
  const base::Time from = base::Time::FromMillisecondsSinceUnixEpoch(since);
  options.begin_time = since > 0 ? std::max(from, first) : first;
  options.max_count = kMaxPages;
  options.duplicate_policy = history::QueryOptions::REMOVE_ALL_DUPLICATES;
  s->QueryHistory(
      std::u16string(), options,
      base::BindOnce(
          [](base::DictValue out,
             base::OnceCallback<void(base::DictValue)> done,
             history::QueryResults results) {
            base::ListValue pages;
            for (const history::URLResult& r : results) {
              if (!r.url().SchemeIsHTTPOrHTTPS()) {
                continue;
              }
              base::DictValue page;
              page.Set("url", r.url().spec());
              page.Set("title", r.title());
              page.Set("last", r.visit_time().InMillisecondsFSinceUnixEpoch());
              pages.Append(std::move(page));
            }
            out.Set("pages", std::move(pages));
            std::move(done).Run(std::move(out));
          },
          std::move(out), std::move(done)),
      &tracker_);
}

void HistoryPart::Apply(const base::DictValue& state) {
  history::HistoryService* s = service();
  if (!s) {
    return;
  }
  // Deletions first: what was deleted there goes here, as far as it was
  // visited before the deletion.
  if (const base::ListValue* deleted = state.FindList("deleted");
      deleted && !deleted->empty()) {
    // Each deletion's notification comes back from the history thread
    // before its reply: let it pass unrecorded.
    auto expire = [&](std::set<GURL> urls, base::Time begin, base::Time end) {
      ++applying_;
      s->ExpireHistoryBetween(
          urls, /*restrict_app_id=*/std::nullopt, begin, end,
          /*user_initiated=*/true,
          base::BindOnce(
              [](base::WeakPtr<HistoryPart> self) {
                if (self) {
                  --self->applying_;
                }
              },
              weak_factory_.GetWeakPtr()),
          &tracker_);
    };
    // Kept, each once: the same ones come again for a while.
    ScopedListPrefUpdate taken(profile_->GetPrefs(), kHistoryTakenPref);
    std::set<std::string> known;
    auto key = [](const base::DictValue& d) {
      return base::WriteJson(d).value_or(std::string());
    };
    for (const base::Value& v : *taken) {
      if (v.is_dict()) {
        known.insert(key(v.GetDict()));
      }
    }
    for (const base::Value& v : *deleted) {
      const base::DictValue* d = v.GetIfDict();
      const double t = d ? d->FindDouble("t").value_or(0) : 0;
      if (!d || t <= 0 || t > Now() + 60000) {
        continue;
      }
      if (known.insert(key(*d)).second) {
        taken->Append(d->Clone());
      }
      const base::Time when = base::Time::FromMillisecondsSinceUnixEpoch(t);
      if (d->FindBool("all").value_or(false)) {
        expire({}, base::Time(), when);
      } else if (const std::string* u = d->FindString("u")) {
        const GURL url(*u);
        if (url.is_valid() && url.SchemeIsHTTPOrHTTPS()) {
          expire({url}, base::Time(), when);
        }
      } else if (const std::string* one = d->FindString("v")) {
        const GURL url(*one);
        const double f = d->FindDouble("f").value_or(0);
        const double g = std::min(d->FindDouble("g").value_or(t), t);
        if (url.is_valid() && url.SchemeIsHTTPOrHTTPS() && f > 0 && g >= f) {
          expire({url}, base::Time::FromMillisecondsSinceUnixEpoch(f),
                 base::Time::FromMillisecondsSinceUnixEpoch(g));
        }
      } else if (std::optional<double> b = d->FindDouble("b")) {
        const double e = d->FindDouble("e").value_or(t);
        if (*b > 0 && e >= *b) {
          expire({}, base::Time::FromMillisecondsSinceUnixEpoch(*b),
                 base::Time::FromMillisecondsSinceUnixEpoch(e));
        }
      }
    }
    TrimTombs(taken.Get());
  }
  const base::ListValue* pages = state.FindList("pages");
  if (!pages || pages->empty()) {
    return;
  }
  // The pages: only where theirs is newer than this device's own last
  // visit -- so a page synced here isn't sent back as new.
  double oldest = Now();
  for (const base::Value& v : *pages) {
    if (const base::DictValue* p = v.GetIfDict()) {
      oldest = std::min(oldest, p->FindDouble("last").value_or(oldest));
    }
  }
  history::QueryOptions options;
  options.begin_time = base::Time::FromMillisecondsSinceUnixEpoch(oldest);
  options.max_count = 0;
  options.duplicate_policy = history::QueryOptions::REMOVE_ALL_DUPLICATES;
  s->QueryHistory(std::u16string(), options,
                  base::BindOnce(&HistoryPart::ApplyPages,
                                 weak_factory_.GetWeakPtr(), pages->Clone()),
                  &tracker_);
}

void HistoryPart::ApplyPages(base::ListValue pages, history::QueryResults here) {
  history::HistoryService* s = service();
  if (!s) {
    return;
  }
  std::map<std::string, double> last;
  std::set<std::string> untitled;
  for (const history::URLResult& r : here) {
    last[r.url().spec()] = r.visit_time().InMillisecondsFSinceUnixEpoch();
    if (r.title().empty()) {
      untitled.insert(r.url().spec());
    }
  }
  Removals removed;
  removed.Add(profile_->GetPrefs()->GetList(kHistoryTombsPref));
  removed.Add(profile_->GetPrefs()->GetList(kHistoryTakenPref));
  const double now = Now();
  size_t added = 0;
  for (const base::Value& v : pages) {
    const base::DictValue* p = v.GetIfDict();
    const std::string* spec = p ? p->FindString("url") : nullptr;
    const double when = p ? p->FindDouble("last").value_or(0) : 0;
    const GURL url(spec ? *spec : "");
    if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || when <= 0 ||
        when > now + 60000 || added >= kMaxPages) {
      continue;
    }
    auto it = last.find(url.spec());
    const bool known = it != last.end() && it->second + 1000 >= when;
    // One sent before its title was known gets it now (LOAF-704); a title
    // that is here stays.
    if (known && !untitled.contains(url.spec())) {
      continue;
    }
    if (removed.Covers(url.spec(), when)) {
      continue;
    }
    const std::string* title = p->FindString("title");
    const bool titled = title && !title->empty();
    if (known && !titled) {
      continue;
    }
    if (!known) {
      s->AddPage(url, base::Time::FromMillisecondsSinceUnixEpoch(when),
                 history::SOURCE_SYNCED);
    }
    if (titled) {
      s->SetPageTitle(url, base::UTF8ToUTF16(title->substr(0, 1024)));
    }
    ++added;
  }
}

// --- tabs and extensions -------------------------------------------------------------------

base::ListValue CollectTabs(Profile* profile) {
  base::ListValue out;
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile);
  std::set<std::string> seen;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* window) {
        if (window->GetProfile() != profile ||
            window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
          return true;
        }
        TabStripModel* model = window->GetTabStripModel();
        for (int i = 0; model && i < model->count() && out.size() < kMaxTabs;
             ++i) {
          content::WebContents* contents = model->GetWebContentsAt(i);
          if (!contents || shell::IsPlaceholderTab(contents)) {
            continue;
          }
          const GURL& url = contents->GetLastCommittedURL();
          if (!url.SchemeIsHTTPOrHTTPS() || !seen.insert(url.spec()).second) {
            continue;
          }
          base::DictValue tab;
          tab.Set("title", contents->GetTitle());
          tab.Set("url", url.spec());
          const Space* space =
              spaces ? spaces->GetSpace(spaces->GetTabSpace(contents)) : nullptr;
          tab.Set("space", space ? space->name : std::string());
          out.Append(std::move(tab));
        }
        return true;
      });
  return out;
}

// --- the same open tabs on every device (LOAF-437) -----------------------------------------

namespace {

std::string TextOr(const base::DictValue& d, const char* key) {
  const std::string* s = d.FindString(key);
  return s ? *s : std::string();
}

bool MirrorOpen(const base::DictValue& e) {
  return e.FindDouble("a").value_or(0) > e.FindDouble("c").value_or(0);
}

TabStripModel* StripOf(content::WebContents* contents) {
  TabStripModel* found = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* window) {
        TabStripModel* model = window->GetTabStripModel();
        if (model && model->GetIndexOfWebContents(contents) !=
                         TabStripModel::kNoTab) {
          found = model;
          return false;
        }
        return true;
      });
  return found;
}

void CloseTab(content::WebContents* contents) {
  if (TabStripModel* strip = StripOf(contents)) {
    // In Ctrl+Shift+T, as a tab closed here.
    strip->CloseWebContentsAt(strip->GetIndexOfWebContents(contents),
                              TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
  }
}

}  // namespace

MirrorPart::MirrorPart(Profile* profile) : profile_(profile) {}
MirrorPart::~MirrorPart() = default;

// static
void MirrorPart::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kMirrorPref);
}

std::string MirrorPart::IdOf(content::WebContents* contents) const {
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile_);
  // A pin's tab is the pin's, which syncs as a pin.
  if (!spaces || !contents || shell::IsPlaceholderTab(contents) ||
      spaces->GetTabPin(contents)) {
    return std::string();
  }
  const GURL& url = contents->GetLastCommittedURL();
  const Space* space = spaces->GetSpace(spaces->GetTabSpace(contents));
  if (!url.SchemeIsHTTPOrHTTPS() || !space || space->name.empty()) {
    return std::string();
  }
  return base::ToLowerASCII(space->name) + kSep + url.spec();
}

std::map<std::string, std::vector<content::WebContents*>> MirrorPart::Collect()
    const {
  std::map<std::string, std::vector<content::WebContents*>> out;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* window) {
        if (window->GetProfile() != profile_ ||
            window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
          return true;
        }
        TabStripModel* model = window->GetTabStripModel();
        for (int i = 0; model && i < model->count(); ++i) {
          content::WebContents* contents = model->GetWebContentsAt(i);
          if (std::string id = IdOf(contents); !id.empty()) {
            out[id].push_back(contents);
          }
        }
        return true;
      });
  return out;
}

bool MirrorPart::Refresh() {
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile_);
  if (!spaces) {
    return false;
  }
  const double now = Now();
  bool changed = false;
  std::vector<base::WeakPtr<content::WebContents>> to_close;
  const auto here = Collect();
  ScopedDictPrefUpdate ledger(profile_->GetPrefs(), kMirrorPref);
  for (const auto& [id, tabs] : here) {
    base::DictValue* e = ledger->FindDict(id);
    if (!e) {
      if (ledger->size() >= kMaxMirror) {
        continue;
      }
      e = ledger->EnsureDict(id);
      e->Set("u", tabs.front()->GetLastCommittedURL().spec());
      e->Set("s", spaces->GetSpace(spaces->GetTabSpace(tabs.front()))->name);
    }
    // Opened here since the last look -- unless it's open already, from a
    // peer or opened there too.
    if (!e->FindBool("h").value_or(false)) {
      e->Set("h", true);
      if (!MirrorOpen(*e)) {
        e->Set("a", now);
        changed = true;
      }
    }
    e->Set("n", base::UTF16ToUTF8(tabs.front()->GetTitle()).substr(0, 300));
    const bool open = MirrorOpen(*e);
    for (content::WebContents* contents : tabs) {
      SpaceTabData* data = SpaceTabData::FromWebContents(contents);
      if (!data) {
        continue;
      }
      // Opened here: an ordinary tab of this device's from now on.
      if (!data->mirrored_from().empty() &&
          !contents->GetController().NeedsReload()) {
        data->set_mirrored_from(std::string());
        spaces->NotifyTabStateChanged();
      }
      if (!data->closed_on().empty()) {
        TabStripModel* strip = StripOf(contents);
        if (open) {
          data->set_closed_on(std::string());
          spaces->NotifyTabStateChanged();
        } else if (!strip || strip->GetActiveWebContents() != contents) {
          to_close.push_back(contents->GetWeakPtr());
        }
      }
    }
  }
  std::vector<std::string> gone;
  std::vector<std::string> stale;
  for (const auto [id, v] : *ledger) {
    const base::DictValue* e = v.GetIfDict();
    if (!e) {
      stale.push_back(id);
    } else if (e->FindBool("h").value_or(false) && !here.contains(id)) {
      gone.push_back(id);
    } else if (!MirrorOpen(*e) &&
               now - e->FindDouble("c").value_or(0) >
                   kMirrorTombLife.InMillisecondsF()) {
      stale.push_back(id);
    }
  }
  for (const std::string& id : gone) {
    base::DictValue* e = ledger->FindDict(id);
    e->Remove("h");
    // Missing since the last run isn't closed: it wasn't restored, and
    // comes back from the others.
    if (refreshed_ && MirrorOpen(*e)) {
      e->Set("c", now);
      changed = true;
    }
  }
  for (const std::string& id : stale) {
    ledger->Remove(id);
  }
  refreshed_ = true;
  for (const auto& contents : to_close) {
    if (contents) {
      CloseTab(contents.get());
    }
  }
  return changed;
}

base::DictValue MirrorPart::Build() {
  base::DictValue out = profile_->GetPrefs()->GetDict(kMirrorPref).Clone();
  for (auto [id, v] : out) {
    if (base::DictValue* e = v.GetIfDict()) {
      e->Remove("h");
    }
  }
  return out;
}

bool MirrorPart::Apply(const base::DictValue& theirs, const std::string& device) {
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile_);
  if (!spaces) {
    return false;
  }
  // This device's closes first, so they aren't undone -- and sent: the next
  // look finds nothing new (LOAF-437, a close made just before a peer's
  // state came never reached it).
  const bool own = Refresh();
  {
    ScopedDictPrefUpdate ledger(profile_->GetPrefs(), kMirrorPref);
    for (const auto [id, v] : theirs) {
      const base::DictValue* t = v.GetIfDict();
      const std::string* u = t ? t->FindString("u") : nullptr;
      const std::string* sp = t ? t->FindString("s") : nullptr;
      if (!u || !sp || sp->empty() || sp->size() > 100 || id.size() > 2200 ||
          !GURL(*u).is_valid() || !GURL(*u).SchemeIsHTTPOrHTTPS() ||
          id != base::ToLowerASCII(*sp) + kSep + GURL(*u).spec()) {
        continue;
      }
      const double a = t->FindDouble("a").value_or(0);
      const double c = t->FindDouble("c").value_or(0);
      base::DictValue* e = ledger->FindDict(id);
      if (!e) {
        // Only what's open there starts a record here.
        if (ledger->size() >= kMaxMirror || a <= c) {
          continue;
        }
        e = ledger->EnsureDict(id);
        e->Set("u", GURL(*u).spec());
        e->Set("s", *sp);
      }
      if (a > e->FindDouble("a").value_or(0)) {
        e->Set("a", a);
        if (const std::string* n = t->FindString("n")) {
          e->Set("n", n->substr(0, 300));
        }
      }
      if (c > e->FindDouble("c").value_or(0)) {
        e->Set("c", c);
      }
    }
  }
  const auto here = Collect();
  std::vector<base::WeakPtr<content::WebContents>> to_close;
  int opened = 0;
  const base::DictValue& ledger = profile_->GetPrefs()->GetDict(kMirrorPref);
  std::vector<std::pair<int32_t, base::DictValue>> to_open;
  for (const auto [id, v] : ledger) {
    const base::DictValue* e = v.GetIfDict();
    if (!e) {
      continue;
    }
    const bool open = MirrorOpen(*e);
    const auto it = here.find(id);
    if (open && it == here.end() && opened < kMaxMirrorOpens) {
      int32_t space_id = 0;
      for (const Space& space : spaces->spaces()) {
        if (base::ToLowerASCII(space.name) ==
            base::ToLowerASCII(TextOr(*e, "s"))) {
          space_id = space.id;
        }
      }
      if (space_id) {
        to_open.emplace_back(space_id, e->Clone());
        ++opened;
      }
    } else if (it != here.end()) {
      for (content::WebContents* contents : it->second) {
        SpaceTabData* data = SpaceTabData::FromWebContents(contents);
        if (open || !data) {
          if (data && !data->closed_on().empty()) {
            data->set_closed_on(std::string());
            spaces->NotifyTabStateChanged();
          }
          continue;
        }
        TabStripModel* strip = StripOf(contents);
        if (strip && strip->GetActiveWebContents() == contents) {
          data->set_closed_on(device.empty() ? "another device" : device);
          spaces->NotifyTabStateChanged();
        } else {
          to_close.push_back(contents->GetWeakPtr());
        }
      }
    }
  }
  // Opening and closing change the windows: after the ledger's walk.
  for (const auto& [space_id, e] : to_open) {
    spaces->OpenAsleep(space_id, GURL(TextOr(e, "u")),
                       base::UTF8ToUTF16(TextOr(e, "n")),
                       device.empty() ? "another device" : device);
  }
  for (const auto& contents : to_close) {
    if (contents) {
      CloseTab(contents.get());
    }
  }
  return Refresh() || own;
}

void MirrorPart::Forget() {
  profile_->GetPrefs()->ClearPref(kMirrorPref);
}

void MirrorPart::KeepOpen(content::WebContents* contents) {
  SpaceTabData* data = SpaceTabData::FromWebContents(contents);
  const std::string id = IdOf(contents);
  if (data) {
    data->set_closed_on(std::string());
  }
  ScopedDictPrefUpdate ledger(profile_->GetPrefs(), kMirrorPref);
  if (base::DictValue* e = id.empty() ? nullptr : ledger->FindDict(id)) {
    // A newer opening: open on the others again too.
    e->Set("a", Now());
  }
}

void MirrorPart::CloseNow(content::WebContents* contents) {
  if (SpaceTabData* data = SpaceTabData::FromWebContents(contents)) {
    data->set_closed_on(std::string());
  }
  CloseTab(contents);
}

void RegisterExtensionPrefs(PrefRegistrySimple* registry) {
  registry->RegisterListPref(kExtensionsSeenPref);
}

base::ListValue CollectExtensions(Profile* profile) {
  base::ListValue list;
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  for (const auto& extension : registry->GenerateInstalledExtensionsSet()) {
    if (extensions::Manifest::IsComponentLocation(extension->location()) ||
        extension->was_installed_by_default() ||
        !extensions::ManifestURL::UpdatesFromGallery(extension.get())) {
      continue;
    }
    base::DictValue item;
    item.Set("id", extension->id());
    item.Set("name", extension->name());
    list.Append(std::move(item));
  }
  return list;
}

int SuggestExtensions(Profile* profile, const base::ListValue& list) {
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  PrefService* prefs = profile->GetPrefs();
  std::set<std::string> seen;
  for (const base::Value& v : prefs->GetList(kExtensionsSeenPref)) {
    if (v.is_string()) {
      seen.insert(v.GetString());
    }
  }
  ScopedListPrefUpdate pending(prefs, kPendingExtensionsPref);
  for (const base::Value& v : *pending) {
    if (const std::string* id = v.is_dict() ? v.GetDict().FindString("id") : nullptr) {
      seen.insert(*id);
    }
  }
  ScopedListPrefUpdate offered(prefs, kExtensionsSeenPref);
  int added = 0;
  for (const base::Value& value : list) {
    const base::DictValue* e = value.GetIfDict();
    const std::string* id = e ? e->FindString("id") : nullptr;
    const std::string* name = e ? e->FindString("name") : nullptr;
    // An id is 32 letters a to p.
    if (!id || id->size() != 32 ||
        !std::all_of(id->begin(), id->end(),
                     [](char c) { return c >= 'a' && c <= 'p'; }) ||
        seen.contains(*id)) {
      continue;
    }
    seen.insert(*id);
    // Installed here already: noted, so removing it here later doesn't
    // bring the suggestion back.
    offered->Append(*id);
    if (registry->GetInstalledExtension(*id)) {
      continue;
    }
    base::DictValue item;
    item.Set("id", *id);
    item.Set("name", name && !name->empty() ? name->substr(0, 200) : *id);
    pending->Append(std::move(item));
    ++added;
  }
  return added;
}

}  // namespace loafer::sync
