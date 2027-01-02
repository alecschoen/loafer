#include "chrome/browser/ui/loafer/data/loafer_profile_transfer.h"

#include <algorithm>
#include <map>
#include <memory>
#include <set>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/cancelable_task_tracker.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/adblock/adblock_updater.h"
#include "chrome/browser/ui/loafer/data/import_privacy.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/extensions/extension_access_prompt.h"
#include "chrome/browser/ui/loafer/loafer_version.h"
#include "chrome/browser/ui/loafer/shell/copy_link.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/common/pref_names.h"
#include "components/content_settings/core/browser/content_settings_info.h"
#include "components/content_settings/core/browser/content_settings_registry.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/browser/website_settings_info.h"
#include "components/content_settings/core/browser/website_settings_registry.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_pattern.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/browser/history_types.h"
#include "components/history/core/browser/url_row.h"
#include "components/keyed_service/core/service_access_type.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_data.h"
#include "components/search_engines/template_url_service.h"
#include "crypto/aead.h"
#include "crypto/random.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/loafer_webstore_mode.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest.h"
#include "extensions/common/manifest_handlers/manifest_url_handlers.h"
#include "third_party/boringssl/src/include/openssl/evp.h"
#include "url/gurl.h"

namespace loafer {

const char kPendingExtensionsPref[] = "loafer.import.pending_extensions";

namespace {

constexpr char kFormat[] = "loafer-profile";
constexpr char kSealedFormat[] = "loafer-profile-encrypted";
constexpr int kVersion = 1;

// scrypt: N 2^20, r 8 -- 128 * r * N = 1 GiB of memory per try, a few
// seconds on a desktop, and just as costly for anyone guessing. Kept in the
// header, so a later Loafer can raise it and still read these files.
constexpr uint64_t kScryptN = uint64_t{1} << 20;
constexpr uint64_t kScryptR = 8;
constexpr uint64_t kScryptP = 1;
constexpr size_t kSaltLength = 32;
constexpr size_t kKeyLength = 32;
constexpr size_t kNonceLength = 12;

// Local State and profile prefs this carries, by the names Chromium and
// Loafer register them under.
constexpr char kShortcutsPref[] = "loafer.shortcuts";
constexpr char kSpacesPref[] = "loafer.spaces";
constexpr char kWindowLookPref[] = "loafer.window_space_look";
constexpr char kDohModePref[] = "dns_over_https.mode";
constexpr char kDohTemplatesPref[] = "dns_over_https.templates";
constexpr char kCookieControlsModePref[] = "profile.cookie_controls_mode";
constexpr char kSuggestPref[] = "search.suggest_enabled";
constexpr char kRestoreOnStartupPref[] = "session.restore_on_startup";

// No more history than this in one export: years of browsing.
constexpr size_t kMaxHistory = 100000;

std::string Major(const std::string& version) {
  // "0.4.1" -> "0.4": the shortcuts' command ids are the build's own.
  const size_t first = version.find('.');
  if (first == std::string::npos) {
    return version;
  }
  const size_t second = version.find('.', first + 1);
  return second == std::string::npos ? version : version.substr(0, second);
}

std::string ThisVersion() {
  return base::UTF16ToUTF8(kLoaferVersion);
}

// --- collecting ----------------------------------------------------------

base::DictValue CollectSettings(Profile* profile) {
  PrefService* local = g_browser_process->local_state();
  PrefService* prefs = profile->GetPrefs();
  base::DictValue settings;
  base::DictValue l;
  l.Set("sidebar_hidden", local->GetBoolean(shell::kSidebarHiddenPref));
  l.Set("new_tab_opens_command_bar",
        local->GetBoolean(shell::kNewTabOpensCommandBarPref));
  l.Set("keep_window_on_last_tab_close",
        local->GetBoolean(shell::kKeepWindowOnLastTabClosePref));
  l.Set("link_window", local->GetBoolean(shell::kLinkWindowPref));
  l.Set("top_one_line", local->GetBoolean(shell::kTopOneLinePref));
  l.Set("doh_mode", local->GetString(kDohModePref));
  l.Set("doh_templates", local->GetString(kDohTemplatesPref));
  l.Set("shortcuts", local->GetDict(kShortcutsPref).Clone());
  l.Set("adblock_update_mode", local->GetInteger(adblock::kUpdateModePref));
  settings.Set("local", std::move(l));

  base::DictValue p;
  p.Set("middle_click_autoscroll",
        prefs->GetBoolean(shell::kMiddleClickAutoscrollPref));
  p.Set("pip_on_tab_switch", prefs->GetBoolean(shell::kPipOnTabSwitchPref));
  p.Set("pip_when_covered", prefs->GetBoolean(shell::kPipWhenCoveredPref));
  p.Set("copy_clean_links", prefs->GetBoolean(shell::kCopyCleanLinksPref));
  // The ad and tracker blocker (LOAF-381): its switch, and the sites whose
  // ads, or ads and trackers, are allowed.
  p.Set("adblock_enabled", prefs->GetBoolean(adblock::kEnabledPref));
  p.Set("adblock_sites", prefs->GetDict(adblock::kSitesPref).Clone());
  // Sites' own ad boxes, hidden or left, and each site's own (LOAF-396).
  p.Set("adblock_leave_own_boxes",
        prefs->GetBoolean(adblock::kLeaveOwnBoxesPref));
  p.Set("adblock_site_own_boxes",
        prefs->GetDict(adblock::kSiteOwnBoxesPref).Clone());
  // Harder to recognise, and the sites it is off for (LOAF-629).
  p.Set("harder_to_recognise", prefs->GetBoolean(recognise::kEnabledPref));
  p.Set("harder_to_recognise_sites_off",
        prefs->GetDict(recognise::kSitesOffPref).Clone());
  if (SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile)) {
    p.Set("archive_hours", spaces->archive_hours());
  }
  p.Set("window_look", prefs->GetDict(kWindowLookPref).Clone());
  p.Set("sidebar_width", prefs->GetInteger(prefs::kVerticalTabsUncollapsedWidth));
  p.Set("webstore_mode", prefs->GetInteger(extensions::loafer_webstore::kModePref));
  p.Set("cookie_controls_mode", prefs->GetInteger(kCookieControlsModePref));
  p.Set("suggest", prefs->GetBoolean(kSuggestPref));
  p.Set("restore_on_startup", prefs->GetInteger(kRestoreOnStartupPref));
  p.Set("extension_never_ask", prefs->GetDict(kExtensionNeverAskPref).Clone());
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  p.Set("clear_on_quit",
        map->GetDefaultContentSetting(ContentSettingsType::COOKIES) ==
            CONTENT_SETTING_SESSION_ONLY);
  settings.Set("profile", std::move(p));
  return settings;
}

// The person's own themes (LOAF-592), each as its file is.
base::ListValue CollectThemes() {
  base::ListValue themes;
  for (const Theme* theme : OwnThemes()) {
    themes.Append(ThemeToValue(*theme));
  }
  return themes;
}

base::DictValue CollectSearch(Profile* profile) {
  base::DictValue search;
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile);
  if (!service || !service->loaded()) {
    return search;
  }
  base::ListValue engines;
  for (const TemplateURL* url : service->GetTemplateURLs()) {
    if (!IsChosenEngine(*service, url)) {
      continue;
    }
    base::DictValue engine;
    engine.Set("name", url->short_name());
    engine.Set("keyword", url->keyword());
    engine.Set("url", url->url());
    engine.Set("suggest", url->suggestions_url());
    engine.Set("favicon", url->favicon_url().spec());
    engines.Append(std::move(engine));
  }
  search.Set("engines", std::move(engines));
  if (const TemplateURL* chosen = service->GetDefaultSearchProvider()) {
    search.Set("default", chosen->keyword());
  }
  return search;
}

// The exceptions the user set -- not a policy's, an extension's or the
// defaults -- of every type that is a plain content setting.
base::ListValue CollectSites(Profile* profile) {
  base::ListValue sites;
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  for (const content_settings::ContentSettingsInfo* info :
       *content_settings::ContentSettingsRegistry::GetInstance()) {
    const ContentSettingsType type = info->website_settings_info()->type();
    for (const ContentSettingPatternSource& rule :
         map->GetSettingsForOneType(type)) {
      if (rule.source != content_settings::ProviderType::kPrefProvider ||
          rule.incognito || rule.IsExpired() ||
          (rule.primary_pattern == ContentSettingsPattern::Wildcard() &&
           rule.secondary_pattern == ContentSettingsPattern::Wildcard())) {
        continue;
      }
      base::DictValue site;
      site.Set("type", info->website_settings_info()->name());
      site.Set("primary", rule.primary_pattern.ToString());
      site.Set("secondary", rule.secondary_pattern.ToString());
      site.Set("setting", static_cast<int>(rule.GetContentSetting()));
      sites.Append(std::move(site));
    }
  }
  return sites;
}

base::ListValue CollectExtensions(Profile* profile) {
  base::ListValue list;
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  for (const auto& extension : registry->GenerateInstalledExtensionsSet()) {
    if (extensions::Manifest::IsComponentLocation(extension->location()) ||
        extension->was_installed_by_default()) {
      continue;
    }
    base::DictValue item;
    item.Set("id", extension->id());
    item.Set("name", extension->name());
    item.Set("enabled", registry->enabled_extensions().Contains(extension->id()));
    item.Set("store",
             extensions::ManifestURL::UpdatesFromGallery(extension.get()));
    list.Append(std::move(item));
  }
  return list;
}

// --- sealing -------------------------------------------------------------

bool DeriveKey(const std::string& password,
               base::span<const uint8_t> salt,
               uint64_t n,
               uint64_t r,
               uint64_t p,
               base::span<uint8_t> key) {
  // Room for scrypt's working memory at these parameters, and a little more.
  const size_t max_mem = static_cast<size_t>(128 * r * (n + p + 2)) + (64 << 20);
  return EVP_PBE_scrypt(password.data(), password.size(), salt.data(),
                        salt.size(), n, r, p, max_mem, key.data(),
                        key.size()) == 1;
}

// A sealed file's header, checked before anything is derived from it: a
// file claiming absurd parameters mustn't make Loafer allocate gigabytes.
bool ReadHeader(const base::DictValue& header,
                uint64_t* n,
                uint64_t* r,
                uint64_t* p,
                std::vector<uint8_t>* salt,
                std::vector<uint8_t>* nonce) {
  const base::DictValue* kdf = header.FindDict("kdf");
  const base::DictValue* cipher = header.FindDict("cipher");
  if (!kdf || !cipher) {
    return false;
  }
  const std::string* kdf_name = kdf->FindString("name");
  const std::string* cipher_name = cipher->FindString("name");
  const std::optional<double> nd = kdf->FindDouble("n");
  const std::optional<int> ri = kdf->FindInt("r");
  const std::optional<int> pi = kdf->FindInt("p");
  const std::string* salt64 = kdf->FindString("salt");
  const std::string* nonce64 = cipher->FindString("nonce");
  if (!kdf_name || *kdf_name != "scrypt" || !cipher_name ||
      *cipher_name != "aes-256-gcm" || !nd || !ri || !pi || !salt64 ||
      !nonce64) {
    return false;
  }
  // As a number first: a huge or negative one has no uint64_t.
  if (!(*nd >= (1 << 14) && *nd <= (1 << 22)) || *ri < 1 || *ri > 32 ||
      *pi < 1 || *pi > 16) {
    return false;
  }
  const uint64_t nv = static_cast<uint64_t>(*nd);
  // All three together ask for no more than Loafer's own files do, 1 GB of
  // memory once over (LOAF-688): each at its own limit, they asked for 16 GB.
  if ((nv & (nv - 1)) || nv * static_cast<uint64_t>(*ri) *
                                 static_cast<uint64_t>(*pi) >
                             kScryptN * kScryptR * kScryptP) {
    return false;
  }
  std::optional<std::vector<uint8_t>> s = base::Base64Decode(*salt64);
  std::optional<std::vector<uint8_t>> iv = base::Base64Decode(*nonce64);
  if (!s || s->size() < 16 || s->size() > 64 || !iv ||
      iv->size() != kNonceLength) {
    return false;
  }
  *n = nv;
  *r = static_cast<uint64_t>(*ri);
  *p = static_cast<uint64_t>(*pi);
  *salt = std::move(*s);
  *nonce = std::move(*iv);
  return true;
}

DecodeResult ReadPlain(const std::string& json, base::DictValue* out) {
  std::optional<base::Value> value = base::JSONReader::Read(
      json, base::JSON_PARSE_RFC);
  if (!value || !value->is_dict()) {
    return DecodeResult::kNotAnExport;
  }
  const std::string* format = value->GetDict().FindString("format");
  if (!format || *format != kFormat) {
    return DecodeResult::kNotAnExport;
  }
  if (value->GetDict().FindInt("version").value_or(0) > kVersion) {
    return DecodeResult::kTooNew;
  }
  *out = std::move(value->GetDict());
  return DecodeResult::kOk;
}

// --- applying ------------------------------------------------------------

std::string Lower(const std::string& s) {
  return base::ToLowerASCII(s);
}

struct Applied {
  int spaces = 0;
  int pins = 0;
  int favorites = 0;
  int engines = 0;
  int themes = 0;
  int sites = 0;
  int history = 0;
  int to_install = 0;
  bool settings = false;
  bool shortcuts_skipped = false;
};

void ApplySpaces(Profile* profile,
                 const base::DictValue& spaces_dict,
                 bool replace,
                 Applied* applied) {
  SpacesService* service = SpacesServiceFactory::GetForProfile(profile);
  if (!service) {
    return;
  }
  std::vector<int32_t> old_ids;
  for (const Space& space : service->spaces()) {
    old_ids.push_back(space.id);
  }
  // Profiles (LOAF-301): the file's, matched to one here by name or made,
  // never their cookies -- those stay on the computer they're on.
  std::map<int32_t, int32_t> profile_ids;
  if (const base::ListValue* profiles = spaces_dict.FindList("profiles")) {
    for (const base::Value& value : *profiles) {
      const base::DictValue* p = value.GetIfDict();
      const std::string* name = p ? p->FindString("name") : nullptr;
      const int32_t old_id = p ? p->FindInt("id").value_or(0) : 0;
      if (!name || name->empty() || old_id <= 0) {
        continue;
      }
      int32_t id = 0;
      for (const SpaceProfile& mine : service->space_profiles()) {
        if (Lower(mine.name) == Lower(*name)) {
          id = mine.id;
          break;
        }
      }
      profile_ids[old_id] = id ? id : service->CreateSpaceProfile(*name);
    }
  }
  // The default's name and colour (LOAF-301), when the file has them.
  if (const base::DictValue* def = spaces_dict.FindDict("default_profile")) {
    if (const std::string* name = def->FindString("name")) {
      service->RenameSpaceProfile(0, *name);
    }
    if (const std::string* color = def->FindString("color"); color && !color->empty()) {
      service->SetSpaceProfileColor(0, *color);
    }
  }
  if (const base::ListValue* spaces = spaces_dict.FindList("spaces")) {
    for (const base::Value& value : *spaces) {
      const base::DictValue* in = value.GetIfDict();
      if (!in) {
        continue;
      }
      const std::string name = in->FindString("name") ? *in->FindString("name") : "";
      int32_t target = 0;
      if (!replace) {
        for (const Space& space : service->spaces()) {
          if (!name.empty() && Lower(space.name) == Lower(name)) {
            target = space.id;
            break;
          }
        }
      }
      if (!target) {
        auto str = [&](const char* key) {
          const std::string* v = in->FindString(key);
          return v ? *v : std::string();
        };
        target = service->CreateSpace(name, str("emoji"), str("color"),
                                      str("color2"), str("text"));
        service->SetSpaceTheme(
            target, IsThemeId(str("theme")) ? str("theme") : "",
            SavedLookName(in->FindString("look"),
                          in->FindBool("oxford_gold").value_or(false)));
        ++applied->spaces;
      }
      if (!target) {
        continue;
      }
      if (auto it = profile_ids.find(in->FindInt("profile").value_or(0));
          it != profile_ids.end() && it->second) {
        service->SetSpaceProfile(target, it->second);
      }
      // Folders, parents first: the file's ids mapped onto new ones, and
      // in a merge onto a same-named folder under the same parent.
      std::map<int32_t, int32_t> folder_ids = {{0, 0}};
      std::vector<const base::DictValue*> folders;
      if (const base::ListValue* list = in->FindList("folders")) {
        for (const base::Value& f : *list) {
          if (f.is_dict()) {
            folders.push_back(&f.GetDict());
          }
        }
      }
      std::ranges::sort(folders, {}, [](const base::DictValue* f) {
        return f->FindInt("pos").value_or(0);
      });
      for (size_t pass = 0; pass <= folders.size(); ++pass) {
        bool placed_any = false;
        for (const base::DictValue* f : folders) {
          const int32_t old_id = f->FindInt("id").value_or(0);
          const int32_t old_parent = f->FindInt("parent").value_or(0);
          if (!old_id || folder_ids.contains(old_id) ||
              !folder_ids.contains(old_parent)) {
            continue;
          }
          const int32_t parent = folder_ids[old_parent];
          const std::string fname =
              f->FindString("name") ? *f->FindString("name") : "";
          int32_t id = 0;
          if (const Space* space = service->GetSpace(target); space && !replace) {
            for (const SpaceFolder& existing : space->folders) {
              if (existing.parent_id == parent && existing.name == fname) {
                id = existing.id;
                break;
              }
            }
          }
          if (!id) {
            id = service->CreateFolder(target, fname, parent);
            if (const std::string* color = f->FindString("color");
                id && color && !color->empty()) {
              service->SetFolderColor(target, id, *color);
            }
            if (id && f->FindBool("collapsed").value_or(false)) {
              service->SetFolderCollapsed(target, id, true);
            }
          }
          folder_ids[old_id] = id;
          placed_any = true;
        }
        if (!placed_any) {
          break;
        }
      }
      // Pins, in their order; in a merge, not twice by URL.
      std::vector<const base::DictValue*> pins;
      if (const base::ListValue* list = in->FindList("pins")) {
        for (const base::Value& p : *list) {
          if (p.is_dict()) {
            pins.push_back(&p.GetDict());
          }
        }
      }
      std::ranges::sort(pins, {}, [](const base::DictValue* p) {
        return p->FindInt("pos").value_or(0);
      });
      for (const base::DictValue* p : pins) {
        const std::string* spec = p->FindString("url");
        const GURL url(spec ? *spec : "");
        if (!url.is_valid()) {
          continue;
        }
        bool have = false;
        if (const Space* space = service->GetSpace(target)) {
          for (const SpacePin& existing : space->pins) {
            have = have || existing.url == url;
          }
        }
        if (have) {
          continue;
        }
        const int32_t old_folder = p->FindInt("folder").value_or(0);
        const auto folder = folder_ids.find(old_folder);
        const std::string* title = p->FindString("title");
        const int32_t id = service->AddPin(
            target, url, title ? *title : "",
            folder == folder_ids.end() ? 0 : folder->second);
        if (!id) {
          continue;
        }
        ++applied->pins;
        if (const std::string* pin_name = p->FindString("name");
            pin_name && !pin_name->empty()) {
          service->RenamePin(target, id, *pin_name);
        }
      }
    }
  }
  // Favourites: the file's default list, and with separate favourites
  // (LOAF-380) each profile's, by the file's ids. Each goes to its profile
  // here; into shared favourites they all merge into one list, the
  // default's first, as turning separate favourites off does. Replaced,
  // this profile takes the file's switch and only its lists.
  const bool file_separate =
      spaces_dict.FindBool("separate_favorites").value_or(false);
  if (replace) {
    service->SetSeparateFavorites(file_separate, /*copy=*/false);
    service->ClearFavorites(0);
    for (const SpaceProfile& p : service->space_profiles()) {
      service->ClearFavorites(p.id);
    }
  }
  auto add_favorites = [&](int32_t profile_id, const base::ListValue* list) {
    if (!list) {
      return;
    }
    for (const base::Value& value : *list) {
      const base::DictValue* f = value.GetIfDict();
      const std::string* spec = f ? f->FindString("url") : nullptr;
      const std::string* title = f ? f->FindString("title") : nullptr;
      if (spec && service->AddFavorite(profile_id, GURL(*spec),
                                       title ? *title : "")) {
        ++applied->favorites;
      }
    }
  };
  add_favorites(0, spaces_dict.FindList("favorites"));
  if (const base::DictValue* by = spaces_dict.FindDict("favorites_by_profile");
      by && file_separate) {
    // In the order the file's profiles were made: their ids'.
    for (const auto& [old_id, id] : profile_ids) {
      if (id) {
        add_favorites(id, by->FindList(base::NumberToString(old_id)));
      }
    }
  }
  // Replace: the profile's own spaces go, their tabs moving into the first
  // space left -- the file's first. Breakout windows' spaces stay.
  if (replace && applied->spaces > 0) {
    for (int32_t id : old_ids) {
      service->DeleteSpace(id);
    }
  }
}

// Those that aren't here. The file can come from anyone: ParseTheme() reads
// each, and none can be one of Loafer's own.
void ApplyThemes(const base::ListValue& themes, Applied* applied) {
  std::vector<Theme> added;
  for (const base::Value& value : themes) {
    if (OwnThemes().size() + added.size() >= shell::kMostOwnThemes) {
      break;
    }
    base::expected<Theme, std::string> theme =
        ParseTheme(base::WriteJson(value).value_or(""));
    if (theme.has_value() && shell::IsOwnThemeId(theme->id) &&
        !FindTheme(theme->id) &&
        !std::ranges::contains(added, theme->id, &Theme::id)) {
      added.push_back(*std::move(theme));
    }
  }
  if (!added.empty()) {
    applied->themes = static_cast<int>(added.size());
    shell::ChangeOwnThemes(std::move(added), {});
  }
}

void ApplySettings(Profile* profile,
                   const base::DictValue& settings,
                   const std::string& made_by,
                   Applied* applied) {
  PrefService* local = g_browser_process->local_state();
  PrefService* prefs = profile->GetPrefs();
  if (const base::DictValue* l = settings.FindDict("local")) {
    if (std::optional<bool> v = l->FindBool("sidebar_hidden")) {
      shell::SetSidebarHidden(*v);
    }
    if (std::optional<bool> v = l->FindBool("new_tab_opens_command_bar")) {
      local->SetBoolean(shell::kNewTabOpensCommandBarPref, *v);
    }
    if (std::optional<bool> v = l->FindBool("keep_window_on_last_tab_close")) {
      local->SetBoolean(shell::kKeepWindowOnLastTabClosePref, *v);
    }
    if (std::optional<bool> v = l->FindBool("link_window")) {
      local->SetBoolean(shell::kLinkWindowPref, *v);
    }
    if (std::optional<bool> v = l->FindBool("top_one_line")) {
      local->SetBoolean(shell::kTopOneLinePref, *v);
    }
    if (const std::string* v = l->FindString("doh_mode")) {
      local->SetString(kDohModePref, *v);
    }
    if (const std::string* v = l->FindString("doh_templates")) {
      local->SetString(kDohTemplatesPref, *v);
    }
    if (std::optional<int> v = l->FindInt("adblock_update_mode")) {
      adblock::Updater::Get().SetMode(*v);
    }
    // Shortcuts are keyed by the build's command ids: only from the same
    // Loafer version (x.y), where they mean the same commands.
    if (const base::DictValue* v = l->FindDict("shortcuts")) {
      if (Major(made_by) == Major(ThisVersion())) {
        local->SetDict(kShortcutsPref, v->Clone());
      } else if (!v->empty()) {
        applied->shortcuts_skipped = true;
      }
    }
  }
  if (const base::DictValue* p = settings.FindDict("profile")) {
    if (std::optional<bool> v = p->FindBool("middle_click_autoscroll")) {
      prefs->SetBoolean(shell::kMiddleClickAutoscrollPref, *v);
    }
    if (std::optional<bool> v = p->FindBool("pip_on_tab_switch")) {
      prefs->SetBoolean(shell::kPipOnTabSwitchPref, *v);
    }
    if (std::optional<bool> v = p->FindBool("pip_when_covered")) {
      prefs->SetBoolean(shell::kPipWhenCoveredPref, *v);
    }
    if (std::optional<bool> v = p->FindBool("copy_clean_links")) {
      prefs->SetBoolean(shell::kCopyCleanLinksPref, *v);
    }
    if (std::optional<bool> v = p->FindBool("harder_to_recognise")) {
      prefs->SetBoolean(recognise::kEnabledPref, *v);
    }
    if (const base::DictValue* v =
            p->FindDict("harder_to_recognise_sites_off")) {
      for (const auto [site, off] : *v) {
        if (off.is_bool() && off.GetBool()) {
          recognise::SetSiteOff(prefs, site, true);
        }
      }
    }
    if (std::optional<bool> v = p->FindBool("adblock_enabled")) {
      prefs->SetBoolean(adblock::kEnabledPref, *v);
    }
    // Each site's choice, added to this profile's: a site chosen here and
    // not in the file keeps its own.
    if (const base::DictValue* v = p->FindDict("adblock_sites")) {
      for (const auto [host, level] : *v) {
        if (level.is_int() &&
            level.GetInt() >= static_cast<int>(adblock::SiteLevel::kBlockBoth) &&
            level.GetInt() <= static_cast<int>(adblock::SiteLevel::kAllowBoth)) {
          adblock::SetLevel(prefs, host,
                            static_cast<adblock::SiteLevel>(level.GetInt()));
        }
      }
    }
    if (std::optional<bool> v = p->FindBool("adblock_leave_own_boxes")) {
      prefs->SetBoolean(adblock::kLeaveOwnBoxesPref, *v);
    }
    // After the setting, so a site's choice equal to it keeps nothing.
    if (const base::DictValue* v = p->FindDict("adblock_site_own_boxes")) {
      for (const auto [host, leave] : *v) {
        if (leave.is_bool()) {
          adblock::SetSiteLeavesOwnBoxes(prefs, host, leave.GetBool());
        }
      }
    }
    if (std::optional<int> v = p->FindInt("archive_hours")) {
      if (SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile)) {
        spaces->SetArchiveHours(*v);
      }
    }
    if (const base::DictValue* v = p->FindDict("window_look")) {
      prefs->SetDict(kWindowLookPref, v->Clone());
    }
    if (std::optional<int> v = p->FindInt("sidebar_width")) {
      prefs->SetInteger(prefs::kVerticalTabsUncollapsedWidth,
                        std::clamp(*v, 150, 500));
    }
    if (std::optional<int> v = p->FindInt("webstore_mode");
        v && *v >= 0 && *v <= 2) {
      extensions::loafer_webstore::SetMode(
          profile, static_cast<extensions::loafer_webstore::Mode>(*v));
    }
    if (std::optional<int> v = p->FindInt("cookie_controls_mode");
        v && *v >= 0 && *v <= 2) {
      prefs->SetInteger(kCookieControlsModePref, *v);
    }
    if (std::optional<bool> v = p->FindBool("suggest")) {
      prefs->SetBoolean(kSuggestPref, *v);
    }
    if (std::optional<int> v = p->FindInt("restore_on_startup")) {
      prefs->SetInteger(kRestoreOnStartupPref, *v);
    }
    if (const base::DictValue* v = p->FindDict("extension_never_ask")) {
      for (const auto [id, origins] : *v) {
        if (!origins.is_list()) {
          continue;
        }
        for (const base::Value& origin : origins.GetList()) {
          if (origin.is_string()) {
            SetExtensionNeverAsk(profile, id, origin.GetString(), true);
          }
        }
      }
    }
    if (std::optional<bool> v = p->FindBool("clear_on_quit")) {
      HostContentSettingsMapFactory::GetForProfile(profile)
          ->SetDefaultContentSetting(ContentSettingsType::COOKIES,
                                     *v ? CONTENT_SETTING_SESSION_ONLY
                                        : CONTENT_SETTING_ALLOW);
    }
  }
  applied->settings = true;
}

void ApplySites(Profile* profile,
                const base::ListValue& sites,
                bool replace,
                Applied* applied) {
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  auto* content_registry = content_settings::ContentSettingsRegistry::GetInstance();
  auto* website_registry = content_settings::WebsiteSettingsRegistry::GetInstance();
  // Replace: the user's own exceptions of each type the file carries go
  // first.
  if (replace) {
    std::set<ContentSettingsType> types;
    for (const base::Value& value : sites) {
      const base::DictValue* site = value.GetIfDict();
      const std::string* name = site ? site->FindString("type") : nullptr;
      const content_settings::WebsiteSettingsInfo* info =
          name ? website_registry->GetByName(*name) : nullptr;
      if (info && content_registry->Get(info->type())) {
        types.insert(info->type());
      }
    }
    for (ContentSettingsType type : types) {
      for (const ContentSettingPatternSource& rule :
           map->GetSettingsForOneType(type)) {
        if (rule.source == content_settings::ProviderType::kPrefProvider &&
            !rule.incognito &&
            !(rule.primary_pattern == ContentSettingsPattern::Wildcard() &&
              rule.secondary_pattern == ContentSettingsPattern::Wildcard())) {
          map->SetContentSettingCustomScope(rule.primary_pattern,
                                            rule.secondary_pattern, type,
                                            CONTENT_SETTING_DEFAULT);
        }
      }
    }
  }
  for (const base::Value& value : sites) {
    const base::DictValue* site = value.GetIfDict();
    if (!site) {
      continue;
    }
    const std::string* name = site->FindString("type");
    const std::string* primary = site->FindString("primary");
    const std::string* secondary = site->FindString("secondary");
    const std::optional<int> setting = site->FindInt("setting");
    const content_settings::WebsiteSettingsInfo* website =
        name ? website_registry->GetByName(*name) : nullptr;
    const content_settings::ContentSettingsInfo* info =
        website ? content_registry->Get(website->type()) : nullptr;
    if (!info || !primary || !secondary || !setting ||
        *setting <= CONTENT_SETTING_DEFAULT ||
        *setting >= CONTENT_SETTING_NUM_SETTINGS ||
        !info->IsSettingValid(static_cast<ContentSetting>(*setting))) {
      continue;
    }
    const ContentSettingsPattern p = ContentSettingsPattern::FromString(*primary);
    const ContentSettingsPattern s = ContentSettingsPattern::FromString(*secondary);
    if (!p.IsValid() || !s.IsValid()) {
      continue;
    }
    // A second site, for a permission that has none: storing it would end the
    // browser (LOAF-692).
    if (s != ContentSettingsPattern::Wildcard() &&
        !website->SupportsSecondaryPattern()) {
      continue;
    }
    map->SetContentSettingCustomScope(p, s, website->type(),
                                      static_cast<ContentSetting>(*setting));
    ++applied->sites;
  }
}

void ApplySearch(Profile* profile,
                 const base::DictValue& search,
                 Applied* applied) {
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile);
  if (!service || !service->loaded()) {
    return;
  }
  if (const base::ListValue* engines = search.FindList("engines")) {
    for (const base::Value& value : *engines) {
      const base::DictValue* e = value.GetIfDict();
      const std::string* name = e ? e->FindString("name") : nullptr;
      const std::string* keyword = e ? e->FindString("keyword") : nullptr;
      const std::string* url = e ? e->FindString("url") : nullptr;
      if (!name || !keyword || !url || keyword->empty() || url->empty() ||
          service->GetTemplateURLForKeyword(base::UTF8ToUTF16(*keyword))) {
        continue;
      }
      TemplateURLData data;
      data.SetShortName(base::UTF8ToUTF16(*name));
      data.SetKeyword(base::UTF8ToUTF16(*keyword));
      data.SetURL(*url);
      if (const std::string* suggest = e->FindString("suggest")) {
        data.suggestions_url = *suggest;
      }
      if (const std::string* favicon = e->FindString("favicon")) {
        data.favicon_url = GURL(*favicon);
      }
      data.safe_for_autoreplace = false;
      data.is_active = TemplateURLData::ActiveStatus::kTrue;
      if (service->Add(std::make_unique<TemplateURL>(data))) {
        ++applied->engines;
      }
    }
  }
  if (const std::string* keyword = search.FindString("default")) {
    TemplateURL* chosen =
        service->GetTemplateURLForKeyword(base::UTF8ToUTF16(*keyword));
    if (chosen && service->CanMakeDefault(chosen) &&
        chosen != service->GetDefaultSearchProvider()) {
      service->SetUserSelectedDefaultSearchProvider(chosen);
    }
  }
}

void ApplyExtensions(Profile* profile,
                     const base::ListValue& list,
                     Applied* applied) {
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  ScopedListPrefUpdate pending(profile->GetPrefs(), kPendingExtensionsPref);
  std::set<std::string> listed;
  for (const base::Value& v : *pending) {
    if (const std::string* id = v.is_dict() ? v.GetDict().FindString("id") : nullptr) {
      listed.insert(*id);
    }
  }
  for (const base::Value& value : list) {
    const base::DictValue* e = value.GetIfDict();
    const std::string* id = e ? e->FindString("id") : nullptr;
    const std::string* name = e ? e->FindString("name") : nullptr;
    if (!id || !e->FindBool("store").value_or(false) ||
        registry->GetInstalledExtension(*id) || listed.contains(*id)) {
      continue;
    }
    base::DictValue item;
    item.Set("id", *id);
    item.Set("name", name ? *name : *id);
    pending->Append(std::move(item));
    listed.insert(*id);
    ++applied->to_install;
  }
}

void ApplyHistory(Profile* profile,
                  const base::ListValue& history,
                  Applied* applied) {
  history::HistoryService* service = HistoryServiceFactory::GetForProfile(
      profile, ServiceAccessType::EXPLICIT_ACCESS);
  if (!service) {
    return;
  }
  history::URLRows rows;
  for (const base::Value& value : history) {
    const base::DictValue* h = value.GetIfDict();
    const std::string* spec = h ? h->FindString("url") : nullptr;
    const GURL url(spec ? *spec : "");
    if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
      continue;
    }
    history::URLRow row(url);
    if (const std::string* title = h->FindString("title")) {
      row.set_title(base::UTF8ToUTF16(*title));
    }
    row.set_visit_count(std::max(1, h->FindInt("visits").value_or(1)));
    row.set_typed_count(std::max(0, h->FindInt("typed").value_or(0)));
    row.set_last_visit(base::Time::FromMillisecondsSinceUnixEpoch(
        h->FindDouble("last").value_or(0)));
    rows.push_back(std::move(row));
  }
  if (!rows.empty()) {
    applied->history = static_cast<int>(rows.size());
    service->AddPagesWithDetails(rows, history::SOURCE_OS_MIGRATION_IMPORTED);
  }
}

std::string Describe(const Applied& a) {
  std::vector<std::string> parts;
  auto count = [&](int n, const char* one, const char* many) {
    if (n > 0) {
      parts.push_back(base::StrCat(
          {base::NumberToString(n), " ", n == 1 ? one : many}));
    }
  };
  count(a.spaces, "space", "spaces");
  count(a.pins, "pin", "pins");
  count(a.favorites, "favourite", "favourites");
  count(a.engines, "search engine", "search engines");
  count(a.themes, "theme", "themes");
  count(a.sites, "site setting", "site settings");
  count(a.history, "history entry", "history entries");
  if (a.settings) {
    parts.push_back("your settings");
  }
  std::string text = parts.empty()
                         ? "Nothing new to import: this profile already has it all."
                         : base::StrCat({"Imported ", base::JoinString(parts, ", "), "."});
  if (a.to_install > 0) {
    base::StrAppend(&text, {" ", base::NumberToString(a.to_install),
                            a.to_install == 1 ? " extension" : " extensions",
                            " to install: Settings > Extensions."});
  }
  if (a.shortcuts_skipped) {
    text += " Shortcuts weren't imported: they were made by another Loafer version.";
  }
  return text;
}

// One import, alive until the search engines have loaded (they usually have).
class ImportRun {
 public:
  ImportRun(Profile* profile,
            base::DictValue data,
            bool replace,
            base::OnceCallback<void(const std::string&)> done)
      : profile_(profile),
        data_(std::move(data)),
        replace_(replace),
        done_(std::move(done)) {}

  void Start() {
    const std::string* made_by = data_.FindString("loafer");
    // First: a space can have one, and so can everywhere.
    if (const base::ListValue* themes = data_.FindList("themes")) {
      ApplyThemes(*themes, &applied_);
    }
    if (const base::DictValue* spaces = data_.FindDict("spaces")) {
      ApplySpaces(profile_, *spaces, replace_, &applied_);
    }
    if (const base::DictValue* settings = data_.FindDict("settings")) {
      ApplySettings(profile_, *settings, made_by ? *made_by : "", &applied_);
    }
    if (const base::ListValue* sites = data_.FindList("sites")) {
      ApplySites(profile_, *sites, replace_, &applied_);
    }
    if (const base::ListValue* extensions = data_.FindList("extensions")) {
      ApplyExtensions(profile_, *extensions, &applied_);
    }
    if (const base::ListValue* history = data_.FindList("history")) {
      ApplyHistory(profile_, *history, &applied_);
    }
    TemplateURLService* search =
        TemplateURLServiceFactory::GetForProfile(profile_);
    if (search && !search->loaded() && data_.FindDict("search")) {
      loaded_ = search->RegisterOnLoadedCallback(
          base::BindOnce(&ImportRun::Finish, base::Unretained(this)));
      search->Load();
      return;
    }
    Finish();
  }

 private:
  void Finish() {
    if (const base::DictValue* search = data_.FindDict("search")) {
      ApplySearch(profile_, *search, &applied_);
    }
    std::move(done_).Run(Describe(applied_));
    base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE, this);
  }

  raw_ptr<Profile> profile_;
  base::DictValue data_;
  bool replace_;
  base::OnceCallback<void(const std::string&)> done_;
  Applied applied_;
  base::CallbackListSubscription loaded_;
};

}  // namespace

void RegisterProfileTransferPrefs(PrefRegistrySimple* registry) {
  registry->RegisterListPref(kPendingExtensionsPref);
}

void BuildProfileExport(Profile* profile,
                        bool include_history,
                        base::OnceCallback<void(base::DictValue)> done) {
  base::DictValue data;
  data.Set("format", kFormat);
  data.Set("version", kVersion);
  data.Set("loafer", ThisVersion());
  data.Set("created", base::Time::Now().InMillisecondsFSinceUnixEpoch());
  data.Set("spaces", profile->GetPrefs()->GetDict(kSpacesPref).Clone());
  data.Set("settings", CollectSettings(profile));
  data.Set("themes", CollectThemes());
  data.Set("search", CollectSearch(profile));
  data.Set("sites", CollectSites(profile));
  data.Set("extensions", CollectExtensions(profile));
  history::HistoryService* history =
      include_history ? HistoryServiceFactory::GetForProfile(
                            profile, ServiceAccessType::EXPLICIT_ACCESS)
                      : nullptr;
  if (!history) {
    std::move(done).Run(std::move(data));
    return;
  }
  history::QueryOptions options;
  options.max_count = kMaxHistory;
  options.duplicate_policy = history::QueryOptions::REMOVE_ALL_DUPLICATES;
  auto* tracker = new base::CancelableTaskTracker();
  history->QueryHistory(
      std::u16string(), options,
      base::BindOnce(
          [](base::DictValue data, base::CancelableTaskTracker* tracker,
             base::OnceCallback<void(base::DictValue)> done,
             history::QueryResults results) {
            base::ListValue list;
            for (const history::URLResult& row : results) {
              if (!row.url().SchemeIsHTTPOrHTTPS()) {
                continue;
              }
              base::DictValue h;
              h.Set("url", row.url().spec());
              h.Set("title", row.title());
              h.Set("visits", row.visit_count());
              h.Set("typed", row.typed_count());
              h.Set("last", row.last_visit().InMillisecondsFSinceUnixEpoch());
              list.Append(std::move(h));
            }
            data.Set("history", std::move(list));
            base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(
                FROM_HERE, tracker);
            std::move(done).Run(std::move(data));
          },
          std::move(data), tracker, std::move(done)),
      tracker);
}

std::string EncodeProfileFile(const base::DictValue& data,
                              const std::string& password) {
  if (password.empty()) {
    std::string json;
    base::JSONWriter::WriteWithOptions(
        data, base::JSONWriter::OPTIONS_PRETTY_PRINT, &json);
    return json;
  }
  std::string plain;
  base::JSONWriter::Write(data, &plain);
  const std::vector<uint8_t> salt = crypto::RandBytesAsVector(kSaltLength);
  const std::vector<uint8_t> nonce = crypto::RandBytesAsVector(kNonceLength);
  std::vector<uint8_t> key(kKeyLength);
  if (!DeriveKey(password, salt, kScryptN, kScryptR, kScryptP, key)) {
    return std::string();
  }
  base::DictValue kdf;
  kdf.Set("name", "scrypt");
  kdf.Set("n", static_cast<double>(kScryptN));
  kdf.Set("r", static_cast<int>(kScryptR));
  kdf.Set("p", static_cast<int>(kScryptP));
  kdf.Set("salt", base::Base64Encode(salt));
  base::DictValue cipher;
  cipher.Set("name", "aes-256-gcm");
  cipher.Set("nonce", base::Base64Encode(nonce));
  base::DictValue header;
  header.Set("format", kSealedFormat);
  header.Set("version", kVersion);
  header.Set("kdf", std::move(kdf));
  header.Set("cipher", std::move(cipher));
  std::string header_line;
  base::JSONWriter::Write(header, &header_line);
  const std::vector<uint8_t> sealed = crypto::aead::Seal(
      crypto::aead::AES_256_GCM, key, base::as_byte_span(plain), nonce,
      base::as_byte_span(header_line));
  if (sealed.empty()) {
    return std::string();
  }
  return base::StrCat({header_line, "\n", base::Base64Encode(sealed), "\n"});
}

DecodeResult DecodeProfileFile(const std::string& bytes,
                               const std::string& password,
                               base::DictValue* out) {
  const size_t newline = bytes.find('\n');
  const std::string first =
      newline == std::string::npos ? bytes : bytes.substr(0, newline);
  std::optional<base::Value> header =
      base::JSONReader::Read(first, base::JSON_PARSE_RFC);
  const std::string* format =
      header && header->is_dict() ? header->GetDict().FindString("format")
                                  : nullptr;
  if (!format || *format != kSealedFormat) {
    return ReadPlain(bytes, out);
  }
  if (header->GetDict().FindInt("version").value_or(0) > kVersion) {
    return DecodeResult::kTooNew;
  }
  uint64_t n = 0, r = 0, p = 0;
  std::vector<uint8_t> salt, nonce;
  if (!ReadHeader(header->GetDict(), &n, &r, &p, &salt, &nonce)) {
    return DecodeResult::kNotAnExport;
  }
  if (password.empty()) {
    return DecodeResult::kNeedsPassword;
  }
  std::string body(base::TrimWhitespaceASCII(bytes.substr(newline + 1),
                                             base::TRIM_ALL));
  std::optional<std::vector<uint8_t>> sealed = base::Base64Decode(body);
  if (!sealed) {
    return DecodeResult::kWrongPassword;
  }
  std::vector<uint8_t> key(kKeyLength);
  if (!DeriveKey(password, salt, n, r, p, key)) {
    return DecodeResult::kNotAnExport;
  }
  // The header line exactly as written is the associated data: a changed
  // parameter fails the tag like a changed byte of the contents.
  std::optional<std::vector<uint8_t>> plain =
      crypto::aead::Open(crypto::aead::AES_256_GCM, key, *sealed, nonce,
                         base::as_byte_span(first));
  if (!plain) {
    return DecodeResult::kWrongPassword;
  }
  return ReadPlain(std::string(plain->begin(), plain->end()), out);
}

ProfileSummary SummarizeProfileExport(const base::DictValue& data) {
  ProfileSummary s;
  if (const base::DictValue* spaces = data.FindDict("spaces")) {
    if (const base::ListValue* list = spaces->FindList("spaces")) {
      for (const base::Value& v : *list) {
        if (!v.is_dict()) {
          continue;
        }
        ++s.spaces;
        if (const base::ListValue* f = v.GetDict().FindList("folders")) {
          s.folders += static_cast<int>(f->size());
        }
        if (const base::ListValue* p = v.GetDict().FindList("pins")) {
          s.pins += static_cast<int>(p->size());
        }
      }
    }
    if (const base::ListValue* f = spaces->FindList("favorites")) {
      s.favorites = static_cast<int>(f->size());
    }
    // Each profile's own too (LOAF-380).
    if (const base::DictValue* by = spaces->FindDict("favorites_by_profile");
        by && spaces->FindBool("separate_favorites").value_or(false)) {
      for (const auto [id, list] : *by) {
        if (list.is_list()) {
          s.favorites += static_cast<int>(list.GetList().size());
        }
      }
    }
  }
  if (const base::DictValue* search = data.FindDict("search")) {
    if (const base::ListValue* e = search->FindList("engines")) {
      s.engines = static_cast<int>(e->size());
    }
  }
  if (const base::ListValue* l = data.FindList("sites")) {
    s.sites = static_cast<int>(l->size());
  }
  if (const base::ListValue* l = data.FindList("extensions")) {
    s.extensions = static_cast<int>(l->size());
  }
  if (const base::ListValue* l = data.FindList("history")) {
    s.history = static_cast<int>(l->size());
  }
  if (const base::ListValue* l = data.FindList("themes")) {
    s.themes = static_cast<int>(l->size());
  }
  s.settings = !!data.FindDict("settings");
  if (const std::string* v = data.FindString("loafer")) {
    s.made_by = *v;
  }
  s.created = data.FindDouble("created").value_or(0);
  return s;
}

void ApplyProfileImport(Profile* profile,
                        const base::DictValue& data,
                        ImportChoices choices,
                        base::OnceCallback<void(const std::string&)> done) {
  base::DictValue wanted = data.Clone();
  if (!choices.own) {
    RefuseUnsafe(wanted);
    KeepOwnPrivacy(profile, choices.privacy, choices.replace, wanted);
  }
  (new ImportRun(profile, std::move(wanted), choices.replace, std::move(done)))
      ->Start();
}

}  // namespace loafer
