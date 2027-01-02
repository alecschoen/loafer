// Loafer's ready-made site searches (LOAF-16): YouTube, Wikipedia, GitHub
// and the like, each searched from the command bar by name or keyword. They
// are ordinary search engines of the profile, added once: edited or removed
// under Manage search engines, they stay as left.
#ifndef CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_
#define CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_

#include <string_view>

class Profile;
class TemplateURL;
class TemplateURLService;
struct TemplateURLData;

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer {

void RegisterSiteSearchPrefs(user_prefs::PrefRegistrySyncable* registry);

// Adds the ones this version of Loafer brings that the profile hasn't had
// yet, if its search engines have loaded; otherwise nothing, for the next
// call. A keyword the profile already uses is left to it.
void SeedSiteSearches(Profile* profile);

// All of them again, as for a new profile: after a reset removed the
// engines the profile added (LOAF-269).
void ReseedSiteSearches(Profile* profile);

// Whether a site search from a file or another device can have |keyword|
// (LOAF-691): nobody can type a control character, and one with a zero in it
// can't be removed again cleanly. Nor one of nothing but spaces, which
// Chromium takes out.
bool IsUsableKeyword(std::string_view keyword);

// Whether |url| is one of the profile's own: not built in, and not a policy's
// or an extension's.
bool IsCustomEngine(const TemplateURL* url);

// Whether |url| goes to the person's other devices and into an exported file
// (LOAF-701): one of the profile's own, but not one Chromium picked up by
// itself from a site visited, unless they search with it.
bool IsChosenEngine(const TemplateURLService& service, const TemplateURL* url);

// Whether |data| is one of the ready-made ones, as it came.
bool IsReadyMadeEngine(const TemplateURLData& data);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_
