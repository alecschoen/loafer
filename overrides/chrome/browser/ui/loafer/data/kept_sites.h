// Loafer: a site whose cookies and site data stay when the rest are cleared
// as Loafer quits (LOAF-69), kept as a cookie exception of the person's own.
#ifndef CHROME_BROWSER_UI_LOAFER_DATA_KEPT_SITES_H_
#define CHROME_BROWSER_UI_LOAFER_DATA_KEPT_SITES_H_

#include <optional>
#include <string_view>

#include "components/content_settings/core/common/content_settings_pattern.h"

class Profile;

namespace loafer {

// Every site, or everything under .com or .co.uk.
bool IsForEverySite(const ContentSettingsPattern& pattern);

// The pattern that keeps |host| (LOAF-699): the site and its subdomains, or
// an IP address as it is. An ending anyone can have a site under, "github.io"
// say, only for itself: the sites under it belong to other people. None for
// what isn't a site: ".com", "co.uk".
std::optional<ContentSettingsPattern> KeptSitePattern(std::string_view host);

// Keeps |host| in |profile|; false, with nothing kept, for what isn't a site.
bool KeepSite(Profile* profile, std::string_view host);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_DATA_KEPT_SITES_H_
