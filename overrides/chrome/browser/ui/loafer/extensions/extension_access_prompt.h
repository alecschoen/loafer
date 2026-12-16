// Copyright 2026 Alec Schoenmaekers
// SPDX-License-Identifier: MPL-2.0
// An extension held back to "Ask on each site" asking for the page's site
// (LOAF-94): a prompt under the search bar, as a site's permission request --
// "<extension> wants to run on this site": Allow on this site, Not now (asks
// again on the next visit), Never on this site (no more asking there, and it
// stays held back). "Never" is Loafer's own, per extension and per site;
// Settings lists and undoes it.

#ifndef CHROME_BROWSER_UI_LOAFER_EXTENSIONS_EXTENSION_ACCESS_PROMPT_H_
#define CHROME_BROWSER_UI_LOAFER_EXTENSIONS_EXTENSION_ACCESS_PROMPT_H_

#include <map>
#include <string>
#include <vector>

class Profile;

namespace content {
class WebContents;
}

namespace extensions {
class Extension;
}

namespace url {
class Origin;
}

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer {

// Profile: extension id -> the origins it never asks on.
inline constexpr char kExtensionNeverAskPref[] =
    "loafer.extensions.never_ask_sites";

void RegisterExtensionAccessPrefs(user_prefs::PrefRegistrySyncable* registry);

bool IsExtensionNeverAsk(Profile* profile,
                         const std::string& extension_id,
                         const url::Origin& origin);
void SetExtensionNeverAsk(Profile* profile,
                          const std::string& extension_id,
                          const std::string& origin,
                          bool never);
// For Settings: every extension's "never" sites, as origin strings.
std::map<std::string, std::vector<std::string>> ExtensionNeverAskSites(
    Profile* profile);

// Asks, once per page, for |extension| to run on |contents|' site -- unless
// it's a "never" site for it, or it was already asked on this page.
void MaybeAskExtensionAccess(content::WebContents* contents,
                             const extensions::Extension& extension);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_EXTENSIONS_EXTENSION_ACCESS_PROMPT_H_
