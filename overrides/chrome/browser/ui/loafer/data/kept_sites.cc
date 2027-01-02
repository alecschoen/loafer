#include "chrome/browser/ui/loafer/data/kept_sites.h"

#include <string>

#include "base/strings/strcat.h"
#include "base/strings/string_util.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/common/content_settings.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "net/base/url_util.h"
#include "url/url_canon_ip.h"

namespace loafer {

namespace registries = net::registry_controlled_domains;

bool IsForEverySite(const ContentSettingsPattern& pattern) {
  return pattern.MatchesAllHosts() ||
         (pattern.HasDomainWildcard() &&
          registries::HostIsRegistryIdentifier(
              pattern.GetHost(), registries::EXCLUDE_PRIVATE_REGISTRIES));
}

std::optional<ContentSettingsPattern> KeptSitePattern(std::string_view typed) {
  url::CanonHostInfo info;
  std::string host = net::CanonicalizeHost(typed, &info);
  if (info.IsIPAddress()) {
    return ContentSettingsPattern::FromString(host);
  }
  if (host.ends_with('.')) {
    host.pop_back();
  }
  if (info.family != url::CanonHostInfo::NEUTRAL || host.empty() ||
      host.starts_with('.') || host.ends_with('.') || host.contains("..") ||
      host.contains('%')) {  // a "*" or a space, as a host spells it
    return std::nullopt;
  }
  // The site itself, unless that leaves only its ending (www.gov.uk).
  if (const std::string_view rest(host);
      rest.starts_with("www.") &&
      !registries::HostIsRegistryIdentifier(
          rest.substr(4), registries::INCLUDE_PRIVATE_REGISTRIES)) {
    host.erase(0, 4);
  }
  if (registries::HostIsRegistryIdentifier(
          host, registries::EXCLUDE_PRIVATE_REGISTRIES)) {
    return std::nullopt;
  }
  const bool shared = registries::HostIsRegistryIdentifier(
      host, registries::INCLUDE_PRIVATE_REGISTRIES);
  ContentSettingsPattern pattern = ContentSettingsPattern::FromString(
      shared ? host : base::StrCat({"[*.]", host}));
  if (!pattern.IsValid()) {
    return std::nullopt;
  }
  return pattern;
}

bool KeepSite(Profile* profile, std::string_view host) {
  const std::optional<ContentSettingsPattern> pattern = KeptSitePattern(host);
  if (!pattern) {
    return false;
  }
  HostContentSettingsMapFactory::GetForProfile(profile)
      ->SetContentSettingCustomScope(
          *pattern, ContentSettingsPattern::Wildcard(),
          ContentSettingsType::COOKIES, CONTENT_SETTING_ALLOW);
  return true;
}

}  // namespace loafer
