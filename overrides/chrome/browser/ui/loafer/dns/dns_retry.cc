#include "chrome/browser/ui/loafer/dns/dns_retry.h"

#include <functional>
#include <set>
#include <string>

#include "base/supports_user_data.h"
#include "content/public/browser/browser_context.h"
#include "services/network/public/cpp/resource_request.h"

namespace loafer::dns_retry {

namespace {

const char kKey[] = "loafer_dns_retry_hosts";

// The profile's listed hosts, in memory only.
struct Hosts : public base::SupportsUserData::Data {
  std::set<std::string, std::less<>> hosts;
};

bool Eligible(const GURL& url) {
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() && !url.host().empty() &&
         !url.HostIsIPAddress();
}

class Throttle : public blink::URLLoaderThrottle {
 public:
  void WillStartRequest(network::ResourceRequest* request,
                        bool* defer) override {
    if (!request->trusted_params) {
      request->trusted_params = network::ResourceRequest::TrustedParams();
    }
    request->trusted_params->disable_secure_dns = true;
  }
};

}  // namespace

void Allow(content::BrowserContext* context, const GURL& url) {
  if (!context || !Eligible(url)) {
    return;
  }
  auto* hosts = static_cast<Hosts*>(context->GetUserData(kKey));
  if (!hosts) {
    auto owned = std::make_unique<Hosts>();
    hosts = owned.get();
    context->SetUserData(kKey, std::move(owned));
  }
  hosts->hosts.emplace(url.host());
}

bool IsAllowed(content::BrowserContext* context, const GURL& url) {
  if (!context || !Eligible(url)) {
    return false;
  }
  const auto* hosts = static_cast<const Hosts*>(context->GetUserData(kKey));
  return hosts && hosts->hosts.contains(url.host());
}

std::unique_ptr<blink::URLLoaderThrottle> MaybeCreateThrottle(
    content::BrowserContext* context,
    const GURL& url) {
  if (!IsAllowed(context, url)) {
    return nullptr;
  }
  return std::make_unique<Throttle>();
}

}  // namespace loafer::dns_retry
