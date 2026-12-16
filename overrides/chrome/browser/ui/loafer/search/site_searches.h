// Loafer's ready-made site searches (LOAF-16): YouTube, Wikipedia, GitHub
// and the like, each searched from the command bar by name or keyword. They
// are ordinary search engines of the profile, added once: edited or removed
// under Manage search engines, they stay as left.
#ifndef CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_
#define CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_

class Profile;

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

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SEARCH_SITE_SEARCHES_H_
