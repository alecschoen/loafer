// "Retry without private DNS" (LOAF-9): the names this session looks up with
// the system's resolver instead of secure DNS.
//
// Loafer resolves names with DoH in secure mode, so a name only the local
// network knows -- a NAS, a router, a work intranet -- fails. Its error page
// then offers a retry without private DNS (gen-dns-retry.py); a click lists
// the host here until Loafer quits, or, from a private window, until that's
// closed.
//
// The names go to the network service with the ones listed in Settings
// (gen-dns-exceptions.py), which decides per lookup: only a listed name goes
// to the system's resolver, whatever asks for it, and every other name a
// listed host's page loads from stays on secure DNS (LOAF-689).
#ifndef CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_
#define CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_

#include <string>
#include <vector>

#include "base/functional/callback_forward.h"
#include "url/gurl.h"

namespace content {
class BrowserContext;
}

namespace loafer::dns_retry {

// Lists |url|'s host until |context| is destroyed. Only http(s) URLs with a
// host name: an IP address never needed DNS.
void Allow(content::BrowserContext* context, const GURL& url);

// Every host listed now.
std::vector<std::string> Names();

// Run whenever Names() changes: StubResolverConfigReader sends them on.
void SetChangedCallback(base::RepeatingClosure callback);

}  // namespace loafer::dns_retry

#endif  // CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_
