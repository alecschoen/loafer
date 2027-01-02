#include "chrome/browser/ui/loafer/search/site_searches.h"

#include <algorithm>
#include <memory>
#include <string>

#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_data.h"
#include "components/search_engines/template_url_service.h"
#include "components/search_engines/template_url_starter_pack_data.h"
#include "url/gurl.h"

namespace loafer {

namespace {

// How many of kSites the profile has been given: a later Loafer adding more
// adds only the new ones, and one the user removed doesn't come back.
constexpr char kSeededPref[] = "loafer.site_searches_seeded";

struct Site {
  const char16_t* name;
  const char16_t* keyword;
  const char* url;  // the site's own search page, {searchTerms} for the query
};

// Only ever appended to (kSeededPref counts them). Every one is the site's
// own search: none goes through a search engine, and none is Google's.
constexpr Site kSites[] = {
    {u"YouTube", u"yt", "https://www.youtube.com/results?search_query={searchTerms}"},
    {u"Wikipedia", u"w", "https://en.wikipedia.org/wiki/Special:Search?search={searchTerms}"},
    {u"Wiktionary", u"wt", "https://en.wiktionary.org/wiki/Special:Search?search={searchTerms}"},
    {u"GitHub", u"gh", "https://github.com/search?q={searchTerms}"},
    {u"Reddit", u"r", "https://www.reddit.com/search/?q={searchTerms}"},
    {u"Stack Overflow", u"so", "https://stackoverflow.com/search?q={searchTerms}"},
    {u"MDN Web Docs", u"mdn", "https://developer.mozilla.org/search?q={searchTerms}"},
    {u"Arch Wiki", u"aw", "https://wiki.archlinux.org/index.php?search={searchTerms}"},
    {u"AUR", u"aur", "https://aur.archlinux.org/packages?K={searchTerms}"},
    {u"Arch packages", u"ap", "https://archlinux.org/packages/?q={searchTerms}"},
    {u"OpenStreetMap", u"osm", "https://www.openstreetmap.org/search?query={searchTerms}"},
    {u"IMDb", u"imdb", "https://www.imdb.com/find/?q={searchTerms}"},
    {u"Amazon", u"amz", "https://www.amazon.com/s?k={searchTerms}"},
    {u"eBay", u"ebay", "https://www.ebay.com/sch/i.html?_nkw={searchTerms}"},
    {u"Spotify", u"sp", "https://open.spotify.com/search/{searchTerms}"},
    {u"Twitch", u"tw", "https://www.twitch.tv/search?term={searchTerms}"},
    {u"DeepL", u"dl", "https://www.deepl.com/translator#auto/en/{searchTerms}"},
    {u"Wolfram Alpha", u"wa", "https://www.wolframalpha.com/input?i={searchTerms}"},
    {u"Internet Archive", u"ia", "https://archive.org/search?query={searchTerms}"},
    {u"Hacker News", u"hn", "https://hn.algolia.com/?q={searchTerms}"},
    {u"Wikimedia Commons", u"wc", "https://commons.wikimedia.org/w/index.php?search={searchTerms}"},
    {u"npm", u"npm", "https://www.npmjs.com/search?q={searchTerms}"},
    {u"PyPI", u"pypi", "https://pypi.org/search/?q={searchTerms}"},
    {u"Crates.io", u"crates", "https://crates.io/search?q={searchTerms}"},
    {u"Docker Hub", u"docker", "https://hub.docker.com/search?q={searchTerms}"},
    {u"Genius", u"lyrics", "https://genius.com/search?q={searchTerms}"},
    {u"Discogs", u"discogs", "https://www.discogs.com/search/?q={searchTerms}"},
    {u"Letterboxd", u"lb", "https://letterboxd.com/search/{searchTerms}/"},
    {u"Goodreads", u"gr", "https://www.goodreads.com/search?q={searchTerms}"},
    {u"Steam", u"steam", "https://store.steampowered.com/search/?term={searchTerms}"},
};

}  // namespace

void RegisterSiteSearchPrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterIntegerPref(kSeededPref, 0);
}

void SeedSiteSearches(Profile* profile) {
  if (!profile || profile->IsOffTheRecord()) {
    return;
  }
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile);
  if (!service) {
    return;
  }
  if (!service->loaded()) {
    service->Load();
    return;  // added at the next call, once they are in
  }
  PrefService* prefs = profile->GetPrefs();
  const int seeded = prefs->GetInteger(kSeededPref);
  const int total = static_cast<int>(std::size(kSites));
  for (int i = std::max(0, seeded); i < total; ++i) {
    const Site& site = kSites[i];
    if (service->GetTemplateURLForKeyword(site.keyword)) {
      continue;  // the profile's own, kept
    }
    TemplateURLData data;
    data.SetShortName(site.name);
    data.SetKeyword(site.keyword);
    data.SetURL(site.url);
    const GURL origin = GURL(site.url).GetWithEmptyPath();
    data.favicon_url = origin.Resolve("/favicon.ico");
    // Active: usable by its keyword, as a site search a user added is.
    data.is_active = TemplateURLData::ActiveStatus::kTrue;
    data.safe_for_autoreplace = false;
    data.date_created = base::Time::Now();
    data.last_modified = data.date_created;
    service->Add(std::make_unique<TemplateURL>(data));
  }
  if (seeded < total) {
    prefs->SetInteger(kSeededPref, total);
  }
}

void ReseedSiteSearches(Profile* profile) {
  if (!profile || profile->IsOffTheRecord()) {
    return;
  }
  profile->GetPrefs()->ClearPref(kSeededPref);
  SeedSiteSearches(profile);
}

bool IsUsableKeyword(std::string_view keyword) {
  std::u16string typed;
  // As TemplateURLData::SetKeyword() does.
  base::RemoveChars(base::UTF8ToUTF16(keyword), base::kWhitespaceUTF16, &typed);
  return !typed.empty() && std::ranges::none_of(typed, [](char16_t c) {
    return c < 0x20 || (c >= 0x7f && c < 0xa0);
  });
}

bool IsCustomEngine(const TemplateURL* url) {
  return url->type() == TemplateURL::NORMAL && url->prepopulate_id() == 0 &&
         url->starter_pack_id() ==
             template_url_starter_pack_data::StarterPackId::kNone &&
         !url->CreatedByPolicy();
}

bool IsChosenEngine(const TemplateURLService& service, const TemplateURL* url) {
  return IsCustomEngine(url) && (!url->safe_for_autoreplace() ||
                                 url == service.GetDefaultSearchProvider());
}

bool IsReadyMadeEngine(const TemplateURLData& data) {
  return std::ranges::any_of(kSites, [&data](const Site& site) {
    return data.keyword() == site.keyword && data.short_name() == site.name &&
           data.url() == site.url && data.suggestions_url.empty();
  });
}

}  // namespace loafer
