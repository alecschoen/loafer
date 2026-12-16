// "Retry without private DNS" (LOAF-9): the hosts this session lets resolve
// through the system's resolver instead of secure DNS.
//
// Loafer resolves names with DoH in secure mode, so a name only the local
// network knows -- a NAS, a router, a work intranet -- fails. Its error page
// then offers a retry without private DNS (gen-dns-retry.py); a click lists
// the host here, for this profile, until Loafer quits. A private window has
// its own list. Nothing else changes: every other host stays on secure DNS.
#ifndef CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_
#define CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_

#include <memory>

#include "third_party/blink/public/common/loader/url_loader_throttle.h"
#include "url/gurl.h"

namespace content {
class BrowserContext;
}

namespace loafer::dns_retry {

// Lists |url|'s host for |context| until it's destroyed. Only http(s) URLs
// with a host name: an IP address never needed DNS.
void Allow(content::BrowserContext* context, const GURL& url);
bool IsAllowed(content::BrowserContext* context, const GURL& url);

// A request to a listed host, made by the browser: page loads above all.
// Sets the request's disable_secure_dns -- the captive-portal window's
// mechanism -- so the network service resolves it without DoH.
std::unique_ptr<blink::URLLoaderThrottle> MaybeCreateThrottle(
    content::BrowserContext* context,
    const GURL& url);

}  // namespace loafer::dns_retry

#endif  // CHROME_BROWSER_UI_LOAFER_DNS_DNS_RETRY_H_
