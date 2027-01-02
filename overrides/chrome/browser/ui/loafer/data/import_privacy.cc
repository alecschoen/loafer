#include "chrome/browser/ui/loafer/data/import_privacy.h"

#include <algorithm>
#include <map>
#include <optional>
#include <string_view>
#include <utility>

#include "base/containers/fixed_flat_map.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/net/secure_dns_config.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/browser/ui/loafer/data/kept_sites.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/shell/copy_link.h"
#include "chrome/browser/ui/loafer/shell/recognise.h"
#include "components/content_settings/core/browser/content_settings_info.h"
#include "components/content_settings/core/browser/content_settings_registry.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/browser/website_settings_info.h"
#include "components/content_settings/core/browser/website_settings_registry.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_pattern.h"
#include "components/prefs/pref_service.h"
#include "components/search_engines/search_terms_data.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_data.h"
#include "components/search_engines/template_url_service.h"
#include "extensions/browser/loafer_webstore_mode.h"
#include "net/base/ip_address.h"
#include "net/base/url_util.h"
#include "net/dns/public/dns_over_https_config.h"
#include "net/dns/public/doh_provider_entry.h"
#include "url/gurl.h"

namespace loafer {

namespace {

constexpr char kDohModePref[] = "dns_over_https.mode";
constexpr char kDohTemplatesPref[] = "dns_over_https.templates";
constexpr char kCookieControlsModePref[] = "profile.cookie_controls_mode";
constexpr char kSuggestPref[] = "search.suggest_enabled";

// How many sites a row names; the rest are counted.
constexpr size_t kNamed = 3;

using content_settings::WebsiteSettingsInfo;

// A name from a file, as a row may show it: no line breaks, nothing that
// turns the letters around it, and not endless.
std::string Shown(std::u16string name) {
  std::erase_if(name, [](char16_t c) {
    return c < 0x20 || (c >= 0x7f && c < 0xa0) || c == 0x061c ||
           (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) ||
           (c >= 0x2060 && c <= 0x2069) || c == 0xfeff;
  });
  if (name.size() > 60) {
    name = name.substr(0, 60) + u"…";
  }
  return base::UTF16ToUTF8(name);
}

// "a, b, c and 4 more".
std::string Some(const std::vector<std::string>& all) {
  std::vector<std::string> first(
      all.begin(), all.begin() + std::min(all.size(), kNamed));
  std::string text = base::JoinString(first, ", ");
  if (all.size() > kNamed) {
    base::StrAppend(
        &text, {" and ", base::NumberToString(all.size() - kNamed), " more"});
  }
  return text;
}

std::string Sites(size_t n) {
  return base::StrCat({base::NumberToString(n), n == 1 ? " site" : " sites"});
}

// --- secure DNS ----------------------------------------------------------

struct Dns {
  std::string mode;
  std::string templates;
  bool off() const { return mode == "off"; }
  // The network's own provider, where it has one.
  bool network() const { return mode == "automatic" && templates.empty(); }
};

Dns OwnDns() {
  PrefService* local = g_browser_process->local_state();
  return {local->GetString(kDohModePref), local->GetString(kDohTemplatesPref)};
}

std::optional<Dns> FileDns(const base::DictValue& data) {
  const std::string* mode = data.FindStringByDottedPath("settings.local.doh_mode");
  const std::string* templates =
      data.FindStringByDottedPath("settings.local.doh_templates");
  if (!mode && !templates) {
    return std::nullopt;
  }
  const Dns own = OwnDns();
  return Dns{mode ? *mode : own.mode, templates ? *templates : own.templates};
}

// The servers by name where Loafer knows them, else by address.
std::string DnsName(const Dns& dns) {
  std::vector<std::string> names;
  const std::optional<net::DnsOverHttpsConfig> config =
      net::DnsOverHttpsConfig::FromString(dns.templates);
  if (config) {
    for (const net::DnsOverHttpsServerConfig& server : config->servers()) {
      std::string name(GURL(server.server_template()).host());
      if (name == "dns.quad9.net") {
        name = "Quad9";
      }
      for (const net::DohProviderEntry* entry :
           net::DohProviderEntry::GetList()) {
        if (!entry->ui_name.empty() &&
            entry->doh_server_config.server_template() ==
                server.server_template()) {
          name = std::string(entry->ui_name);
        }
      }
      names.push_back(std::move(name));
    }
  }
  return names.empty() ? "another server" : Some(names);
}

std::optional<PrivacyChange> DnsChange(const base::DictValue& data) {
  const std::optional<Dns> file = FileDns(data);
  const Dns own = OwnDns();
  if (!file || (file->mode == own.mode && file->templates == own.templates) ||
      (file->off() && own.off()) ||
      // From no secure DNS at all to the network's own: stricter.
      (own.off() && file->network())) {
    return std::nullopt;
  }
  const std::string now = base::StrCat(
      {"Now: ",
       own.off()       ? "off"
       : own.network() ? "your network's provider, where it offers it"
                       : DnsName(own),
       ". "});
  if (file->off()) {
    return PrivacyChange{
        "secure_dns", "Turn secure DNS off",
        now + "Your network could see and change which sites you look up."};
  }
  if (file->network()) {
    return PrivacyChange{
        "secure_dns", "Use secure DNS only where your network offers it",
        now + "Elsewhere your network could see which sites you look up."};
  }
  if (file->templates == own.templates && !own.off()) {
    if (file->mode == "secure") {
      return std::nullopt;
    }
    return PrivacyChange{
        "secure_dns",
        base::StrCat({"Use plain DNS when ", DnsName(*file), " doesn't answer"}),
        now + "Your network could then see which sites you look up."};
  }
  return PrivacyChange{
      "secure_dns",
      base::StrCat({"Look sites up through ", DnsName(*file)}),
      now + "That server would see the name of every site you open."};
}

// --- search --------------------------------------------------------------

// Whether what is typed may go there.
bool IsSafeSearch(const GURL& url) {
  if (!url.is_valid()) {
    return false;
  }
  if (url.SchemeIs(url::kHttpsScheme)) {
    return true;
  }
  if (!url.SchemeIs(url::kHttpScheme)) {
    return false;
  }
  net::IPAddress address;
  return net::IsLocalhost(url) ||
         (address.AssignFromIPLiteral(url.HostNoBracketsPiece()) &&
          !address.IsPubliclyRoutable());
}

GURL SearchUrl(const std::string& url) {
  TemplateURLData data;
  data.SetShortName(u"x");
  data.SetKeyword(u"x");
  data.SetURL(url);
  const TemplateURL engine(data);
  const SearchTermsData terms;
  return engine.url_ref().IsValid(terms) ? engine.GenerateSearchURL(terms)
                                         : GURL();
}

std::optional<PrivacyChange> SearchChange(Profile* profile,
                                          const base::DictValue& data) {
  const std::string* keyword = data.FindStringByDottedPath("search.default");
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile);
  if (!keyword || keyword->empty() || !service) {
    return std::nullopt;
  }
  const TemplateURL* own = service->GetDefaultSearchProvider();
  if (own && own->keyword() == base::UTF8ToUTF16(*keyword)) {
    return std::nullopt;
  }
  std::u16string name;
  GURL url;
  // One that is here already stays as it is, whatever the file says of it.
  if (const TemplateURL* here =
          service->GetTemplateURLForKeyword(base::UTF8ToUTF16(*keyword))) {
    name = here->short_name();
    url = here->GenerateSearchURL(service->search_terms_data());
  } else if (const base::ListValue* engines =
                 data.FindListByDottedPath("search.engines")) {
    for (const base::Value& value : *engines) {
      const base::DictValue* e = value.GetIfDict();
      const std::string* k = e ? e->FindString("keyword") : nullptr;
      const std::string* n = e ? e->FindString("name") : nullptr;
      const std::string* u = e ? e->FindString("url") : nullptr;
      if (k && *k == *keyword && n && u && !u->empty()) {
        name = base::UTF8ToUTF16(*n);
        url = SearchUrl(*u);
        break;
      }
    }
  }
  if (!url.is_valid()) {
    return std::nullopt;
  }
  return PrivacyChange{
      "search", base::StrCat({"Search with ", Shown(name)}),
      base::StrCat({own ? "Now: " + Shown(own->short_name()) + ". " : "",
                    "What you type to search would go to ", url.host(), "."})};
}

// --- sites ---------------------------------------------------------------

// One rule of a file, read; or nothing where it says nothing usable.
struct Rule {
  ContentSettingsType type;
  std::string name;
  ContentSettingsPattern primary;
  ContentSettingsPattern secondary;
  ContentSetting setting;
  std::string Key() const {
    return base::StrCat(
        {name, "\n", primary.ToString(), "\n", secondary.ToString()});
  }
};

std::optional<Rule> ReadRule(const base::Value& value) {
  const base::DictValue* site = value.GetIfDict();
  const std::string* name = site ? site->FindString("type") : nullptr;
  const std::string* primary = site ? site->FindString("primary") : nullptr;
  const std::string* secondary = site ? site->FindString("secondary") : nullptr;
  const std::optional<int> setting =
      site ? site->FindInt("setting") : std::nullopt;
  const WebsiteSettingsInfo* info =
      name ? content_settings::WebsiteSettingsRegistry::GetInstance()->GetByName(
                 *name)
           : nullptr;
  if (!info || !primary || !secondary || !setting ||
      *setting <= CONTENT_SETTING_DEFAULT ||
      *setting >= CONTENT_SETTING_NUM_SETTINGS ||
      !content_settings::ContentSettingsRegistry::GetInstance()->Get(
          info->type())) {
    return std::nullopt;
  }
  Rule rule{info->type(), *name, ContentSettingsPattern::FromString(*primary),
            ContentSettingsPattern::FromString(*secondary),
            static_cast<ContentSetting>(*setting)};
  if (!rule.primary.IsValid() || !rule.secondary.IsValid()) {
    return std::nullopt;
  }
  return rule;
}

// The rules the person set here, by Rule::Key().
std::map<std::string, Rule> OwnRules(Profile* profile) {
  std::map<std::string, Rule> rules;
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  for (const content_settings::ContentSettingsInfo* info :
       *content_settings::ContentSettingsRegistry::GetInstance()) {
    const WebsiteSettingsInfo* website = info->website_settings_info();
    for (const ContentSettingPatternSource& source :
         map->GetSettingsForOneType(website->type())) {
      if (source.source != content_settings::ProviderType::kPrefProvider ||
          source.incognito || source.IsExpired() ||
          (source.primary_pattern == ContentSettingsPattern::Wildcard() &&
           source.secondary_pattern == ContentSettingsPattern::Wildcard())) {
        continue;
      }
      Rule rule{website->type(), website->name(), source.primary_pattern,
                source.secondary_pattern, source.GetContentSetting()};
      std::string key = rule.Key();
      rules.emplace(std::move(key), std::move(rule));
    }
  }
  return rules;
}

// Whether |rule| lets its site do more than it may here.
bool Loosens(HostContentSettingsMap* map,
             const std::map<std::string, Rule>& own,
             const Rule& rule) {
  const auto here = own.find(rule.Key());
  if (here != own.end() && here->second.setting == rule.setting) {
    return false;
  }
  const ContentSetting now = here != own.end()
                                 ? here->second.setting
                                 : map->GetDefaultContentSetting(rule.type);
  return rule.setting == CONTENT_SETTING_ALLOW ||
         (now == CONTENT_SETTING_BLOCK &&
          rule.setting != CONTENT_SETTING_BLOCK);
}

std::string PermissionName(const std::string& type) {
  static constexpr auto kNames =
      base::MakeFixedFlatMap<std::string_view, std::string_view>({
          {"cookies", "cookies"},
          {"geolocation", "your location"},
          {"media-stream-camera", "the camera"},
          {"media-stream-mic", "the microphone"},
          {"popups", "pop-ups"},
      });
  if (const auto it = kNames.find(type); it != kNames.end()) {
    return std::string(it->second);
  }
  std::string name = type;
  std::ranges::replace(name, '-', ' ');
  return name;
}

std::optional<PrivacyChange> PermissionsChange(Profile* profile,
                                               const base::DictValue& data) {
  const base::ListValue* sites = data.FindList("sites");
  if (!sites) {
    return std::nullopt;
  }
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  const std::map<std::string, Rule> own = OwnRules(profile);
  std::map<std::string, std::set<std::string>> more;
  for (const base::Value& value : *sites) {
    const std::optional<Rule> rule = ReadRule(value);
    if (!rule || !Loosens(map, own, *rule)) {
      continue;
    }
    // Third-party cookies on a site: every site's, in that one.
    const ContentSettingsPattern& where =
        rule->primary.MatchesAllHosts() ? rule->secondary : rule->primary;
    more[where.GetHost().empty() ? where.ToString() : where.GetHost()].insert(
        PermissionName(rule->name));
  }
  if (more.empty()) {
    return std::nullopt;
  }
  std::string sub;
  size_t named = 0;
  for (const auto& [site, what] : more) {
    if (named++ == kNamed) {
      base::StrAppend(&sub, {"And ", Sites(more.size() - kNamed), " more. "});
      break;
    }
    base::StrAppend(
        &sub, {site, ": ",
               Some(std::vector<std::string>(what.begin(), what.end())), ". "});
  }
  return PrivacyChange{
      "site_permissions",
      base::StrCat({"Give ", Sites(more.size()), " more permissions"}),
      sub + "You haven't allowed these here."};
}

// --- ad blocker ----------------------------------------------------------

bool LoosensAds(PrefService* prefs, std::string_view host,
                const base::Value& level) {
  return level.is_int() &&
         level.GetInt() <= static_cast<int>(adblock::SiteLevel::kAllowBoth) &&
         level.GetInt() > static_cast<int>(adblock::LevelFor(prefs, host));
}

std::optional<PrivacyChange> AdSitesChange(PrefService* prefs,
                                           const base::DictValue& data) {
  const base::DictValue* sites =
      data.FindDictByDottedPath("settings.profile.adblock_sites");
  if (!sites) {
    return std::nullopt;
  }
  std::vector<std::string> hosts;
  bool trackers = false;
  for (const auto [host, level] : *sites) {
    if (LoosensAds(prefs, host, level)) {
      hosts.push_back(Shown(base::UTF8ToUTF16(host)));
      trackers |=
          level.GetInt() == static_cast<int>(adblock::SiteLevel::kAllowBoth);
    }
  }
  if (hosts.empty()) {
    return std::nullopt;
  }
  return PrivacyChange{
      "adblock_sites",
      base::StrCat({trackers ? "Allow ads and trackers on " : "Allow ads on ",
                    Sites(hosts.size())}),
      base::StrCat({Some(hosts), ". Now: blocked there."})};
}

// --- harder to recognise (LOAF-629) --------------------------------------

std::optional<PrivacyChange> RecogniseSitesChange(PrefService* prefs,
                                                  const base::DictValue& data) {
  const base::DictValue* sites = data.FindDictByDottedPath(
      "settings.profile.harder_to_recognise_sites_off");
  if (!sites) {
    return std::nullopt;
  }
  std::vector<std::string> names;
  for (const auto [site, off] : *sites) {
    if (off.is_bool() && off.GetBool() && recognise::OnFor(prefs, site)) {
      names.push_back(Shown(base::UTF8ToUTF16(site)));
    }
  }
  if (names.empty()) {
    return std::nullopt;
  }
  return PrivacyChange{
      "harder_to_recognise_sites_off",
      base::StrCat({"Let ", Sites(names.size()), " recognise Loafer easily"}),
      base::StrCat({Some(names), ". Now: harder there."})};
}

}  // namespace

void RefuseUnsafe(base::DictValue& data) {
  if (base::ListValue* sites = data.FindList("sites")) {
    sites->EraseIf([](const base::Value& value) {
      const std::optional<Rule> rule = ReadRule(value);
      return !rule || (IsForEverySite(rule->primary) &&
                       IsForEverySite(rule->secondary));
    });
  }
  if (base::ListValue* engines = data.FindListByDottedPath("search.engines")) {
    engines->EraseIf([](const base::Value& value) {
      const base::DictValue* e = value.GetIfDict();
      const std::string* url = e ? e->FindString("url") : nullptr;
      const std::string* keyword = e ? e->FindString("keyword") : nullptr;
      return !url || url->empty() || !IsSafeSearch(SearchUrl(*url)) ||
             !keyword || !IsUsableKeyword(*keyword);
    });
    for (base::Value& value : *engines) {
      const std::string* suggest = value.GetDict().FindString("suggest");
      if (suggest && !suggest->empty() && !IsSafeSearch(SearchUrl(*suggest))) {
        value.GetDict().Remove("suggest");
      }
    }
  }
  if (base::DictValue* local = data.FindDictByDottedPath("settings.local")) {
    const std::string* mode = local->FindString("doh_mode");
    const std::string* templates = local->FindString("doh_templates");
    const bool servers = templates && !templates->empty();
    if ((mode && !SecureDnsConfig::ParseMode(*mode)) ||
        (servers && !net::DnsOverHttpsConfig::FromString(*templates)) ||
        // Always, with nobody: no site would open.
        (mode && *mode == "secure" && !servers)) {
      local->Remove("doh_mode");
      local->Remove("doh_templates");
    }
  }
}

std::vector<PrivacyChange> PrivacyChangesIn(Profile* profile,
                                            const base::DictValue& data) {
  std::vector<PrivacyChange> changes;
  const auto add = [&changes](std::optional<PrivacyChange> change) {
    if (change) {
      changes.push_back(*std::move(change));
    }
  };
  PrefService* prefs = profile->GetPrefs();
  add(DnsChange(data));
  add(SearchChange(profile, data));
  const base::DictValue* p = data.FindDictByDottedPath("settings.profile");
  if (p && p->FindBool("suggest").value_or(false) &&
      !prefs->GetBoolean(kSuggestPref)) {
    add(PrivacyChange{"suggest", "Show search suggestions as you type",
                      "Now: off. What you type would go to your search engine "
                      "before you press Enter."});
  }
  if (p && !p->FindBool("adblock_enabled").value_or(true) &&
      prefs->GetBoolean(adblock::kEnabledPref)) {
    add(PrivacyChange{"adblock", "Turn the ad blocker off",
                      "Now: on. Ads and trackers would load again."});
  }
  if (p && !p->FindBool("copy_clean_links").value_or(true) &&
      prefs->GetBoolean(shell::kCopyCleanLinksPref)) {
    add(PrivacyChange{"copy_clean_links", "Copy links with their tracking parts",
                      "Now: left out. A link you share would say where you got "
                      "it."});
  }
  if (p && !p->FindBool("harder_to_recognise").value_or(true) &&
      prefs->GetBoolean(recognise::kEnabledPref)) {
    add(PrivacyChange{"harder_to_recognise",
                      "Make Loafer easier to recognise again",
                      "Now: harder. Sites could tell your browser from others "
                      "by how it draws a picture."});
  }
  add(RecogniseSitesChange(prefs, data));
  add(AdSitesChange(prefs, data));
  add(PermissionsChange(profile, data));
  if (p) {
    // 1 blocks them, 2 in private windows only, 0 nowhere.
    const auto strict = [](int mode) { return mode == 1 ? 2 : mode == 2; };
    const std::optional<int> file = p->FindInt("cookie_controls_mode");
    const int own = prefs->GetInteger(kCookieControlsModePref);
    if (file && *file >= 0 && *file <= 2 && strict(*file) < strict(own)) {
      add(PrivacyChange{
          "cookies",
          *file == 2 ? "Block third-party cookies in private windows only"
                     : "Allow third-party cookies",
          base::StrCat({"Now: blocked", own == 2 ? " in private windows" : "",
                        ". Sites could use them to follow you across other "
                        "sites."})});
    }
    using extensions::loafer_webstore::Mode;
    // Off, when asked, by itself.
    const auto asks = [](int mode) {
      return mode == static_cast<int>(Mode::kAutomatic)  ? 2
             : mode == static_cast<int>(Mode::kOnRequest) ? 1
                                                          : 0;
    };
    const std::optional<int> store = p->FindInt("webstore_mode");
    const int own_store =
        static_cast<int>(extensions::loafer_webstore::GetMode(profile));
    if (store && *store >= 0 && *store <= 2 && asks(*store) > asks(own_store)) {
      const std::string now =
          asks(own_store) ? "Now: when you ask. " : "Now: off. ";
      add(asks(*store) == 2
              ? PrivacyChange{"webstore", "Update extensions by itself",
                              now + "Google would see which extensions you "
                                    "have and your IP address."}
              : PrivacyChange{"webstore", "Get extensions from Google's store",
                              now + "Google would be contacted when you "
                                    "install one or check for updates."});
    }
    if (!p->FindBool("clear_on_quit").value_or(true) &&
        HostContentSettingsMapFactory::GetForProfile(profile)
                ->GetDefaultContentSetting(ContentSettingsType::COOKIES) !=
            CONTENT_SETTING_ALLOW) {
      add(PrivacyChange{"clear_on_quit", "Keep cookies when Loafer quits",
                        "Now: cleared. Sites would still know you the next "
                        "time."});
    }
  }
  return changes;
}

void KeepOwnPrivacy(Profile* profile,
                    const std::set<std::string>& accepted,
                    bool replace,
                    base::DictValue& data) {
  base::DictValue* local = data.FindDictByDottedPath("settings.local");
  base::DictValue* p = data.FindDictByDottedPath("settings.profile");
  base::ListValue* sites = data.FindList("sites");
  HostContentSettingsMap* map =
      HostContentSettingsMapFactory::GetForProfile(profile);
  const std::map<std::string, Rule> own = OwnRules(profile);
  for (const PrivacyChange& change : PrivacyChangesIn(profile, data)) {
    if (accepted.contains(change.id)) {
      continue;
    }
    if (change.id == "secure_dns") {
      local->Remove("doh_mode");
      local->Remove("doh_templates");
    } else if (change.id == "adblock") {
      p->Remove("adblock_enabled");
    } else if (change.id == "adblock_sites") {
      p->FindDict("adblock_sites")->EraseIf([&](const auto& site) {
        return LoosensAds(profile->GetPrefs(), site.first, site.second);
      });
    } else if (change.id == "site_permissions") {
      sites->EraseIf([&](const base::Value& value) {
        const std::optional<Rule> rule = ReadRule(value);
        return !rule || Loosens(map, own, *rule);
      });
    } else if (change.id == "cookies") {
      p->Remove("cookie_controls_mode");
    } else if (change.id == "suggest" || change.id == "webstore" ||
               change.id == "clear_on_quit" ||
               change.id == "copy_clean_links" ||
               change.id == "harder_to_recognise" ||
               change.id == "harder_to_recognise_sites_off") {
      p->Remove(change.id == "webstore" ? "webstore_mode" : change.id);
    }
  }
  // Whether or not it could be named: the search engines may have loaded
  // only after the preview was made.
  if (base::DictValue* search = data.FindDict("search");
      search && !accepted.contains("search")) {
    search->Remove("default");
  }
  if (!replace || !sites) {
    return;
  }
  // A site blocked here stays blocked; and what is allowed here stays so,
  // unless the file's permissions were wanted in its place.
  std::set<std::string> listed;
  for (const base::Value& value : *sites) {
    if (const std::optional<Rule> rule = ReadRule(value)) {
      listed.insert(rule->Key());
    }
  }
  for (const auto& [key, rule] : own) {
    if (!listed.contains(key) &&
        (rule.setting == CONTENT_SETTING_BLOCK ||
         !accepted.contains("site_permissions"))) {
      sites->Append(base::DictValue()
                        .Set("type", rule.name)
                        .Set("primary", rule.primary.ToString())
                        .Set("secondary", rule.secondary.ToString())
                        .Set("setting", static_cast<int>(rule.setting)));
    }
  }
}

}  // namespace loafer
