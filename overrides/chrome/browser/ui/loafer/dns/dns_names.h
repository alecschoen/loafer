// Names that skip secure DNS (LOAF-412): the list, and the names a tab's
// lookups couldn't find through it.
//
// The list is Local State's loafer.dns.insecure_names, the browser's, as
// secure DNS itself is: an exact name, or "*.domain" for every name under
// it (not the domain itself). Chromium's stub resolver config reader
// registers it and hands it to the network service, whose host resolver
// looks those names up with the system's DNS (gen-privacy's
// gen-dns-exceptions.py). Settings > Privacy > Secure DNS edits it, and so
// does a page's site controls: while secure DNS is "Always", the names this
// tab's page and its requests couldn't find -- ERR_NAME_NOT_RESOLVED -- are
// offered there with "Use normal DNS for it". Only failures already seen;
// nothing is looked up to find out.
//
// LOAF-9's "Retry without private DNS" (dns_retry.h) stays as it was: one
// host, for the session.
#ifndef CHROME_BROWSER_UI_LOAFER_DNS_DNS_NAMES_H_
#define CHROME_BROWSER_UI_LOAFER_DNS_DNS_NAMES_H_

#include <string>
#include <string_view>
#include <vector>

class PrefService;

namespace content {
class WebContents;
}

namespace loafer::dns_names {

inline constexpr char kInsecureNamesPref[] = "loafer.dns.insecure_names";

// |typed| as the list keeps it -- lower case, no dot at the end -- or "" for
// something that isn't a name or "*." and one: an address, a URL, a single
// label under "*.".
std::string Normalize(std::string_view typed);

// |local| is Local State.
std::vector<std::string> Names(PrefService* local);
// Adds |typed|, normalised; false for one that isn't a name. Already there
// is fine.
bool Add(PrefService* local, std::string_view typed);
void Remove(PrefService* local, const std::string& name);
// Whether the list names |host|.
bool Covers(const std::vector<std::string>& names, std::string_view host);

// From CreateThrottlesForNavigation: from a tab's first navigation, its
// failed lookups are noted.
// |local| is Local State, for secure DNS's mode.
void WatchFailures(content::WebContents* contents, PrefService* local);
// The names the page on screen couldn't find through secure DNS, not on
// the list yet; first seen first.
std::vector<std::string> FailedNames(content::WebContents* contents,
                                     PrefService* local);

}  // namespace loafer::dns_names

#endif  // CHROME_BROWSER_UI_LOAFER_DNS_DNS_NAMES_H_
