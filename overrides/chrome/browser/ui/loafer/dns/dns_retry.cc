#include "chrome/browser/ui/loafer/dns/dns_retry.h"

#include <memory>
#include <set>
#include <utility>

#include "base/functional/callback.h"
#include "base/no_destructor.h"
#include "base/supports_user_data.h"
#include "content/public/browser/browser_context.h"

namespace loafer::dns_retry {

namespace {

const char kKey[] = "loafer_dns_retry_hosts";

// Once per profile that listed it.
std::multiset<std::string>& All() {
  static base::NoDestructor<std::multiset<std::string>> all;
  return *all;
}

base::RepeatingClosure& Changed() {
  static base::NoDestructor<base::RepeatingClosure> changed;
  return *changed;
}

void NotifyChanged() {
  if (Changed()) {
    Changed().Run();
  }
}

// The profile's listed hosts, in memory only; off the list as it goes.
struct Hosts : public base::SupportsUserData::Data {
  ~Hosts() override {
    for (const std::string& host : hosts) {
      if (auto it = All().find(host); it != All().end()) {
        All().erase(it);
      }
    }
    NotifyChanged();
  }
  std::set<std::string> hosts;
};

}  // namespace

void Allow(content::BrowserContext* context, const GURL& url) {
  if (!context || !url.is_valid() || !url.SchemeIsHTTPOrHTTPS() ||
      url.host().empty() || url.HostIsIPAddress()) {
    return;
  }
  auto* hosts = static_cast<Hosts*>(context->GetUserData(kKey));
  if (!hosts) {
    auto owned = std::make_unique<Hosts>();
    hosts = owned.get();
    context->SetUserData(kKey, std::move(owned));
  }
  const std::string host(url.host());
  if (hosts->hosts.insert(host).second) {
    All().insert(host);
    NotifyChanged();
  }
}

std::vector<std::string> Names() {
  const std::set<std::string> once(All().begin(), All().end());
  return std::vector<std::string>(once.begin(), once.end());
}

void SetChangedCallback(base::RepeatingClosure callback) {
  Changed() = std::move(callback);
}

}  // namespace loafer::dns_retry
