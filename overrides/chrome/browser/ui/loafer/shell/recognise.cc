#include "chrome/browser/ui/loafer/shell/recognise.h"

#include <array>
#include <utility>
#include <vector>

#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/renderer_configuration.mojom.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "crypto/hash.h"
#include "crypto/random.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "third_party/blink/public/common/loafer/picture_noise.h"
#include "url/gurl.h"

namespace loafer::recognise {

namespace {

// Made when Loafer starts and kept nowhere, so a restart changes every
// picture.
const std::string& RunSecret() {
  static const base::NoDestructor<std::string> secret([] {
    std::array<uint8_t, 32> bytes;
    crypto::RandBytes(bytes);
    return std::string(bytes.begin(), bytes.end());
  }());
  return *secret;
}

}  // namespace

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(kEnabledPref, false);
  registry->RegisterDictionaryPref(kSitesOffPref);
}

std::string SiteOf(const GURL& url) {
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return std::string();
  }
  std::string domain = net::registry_controlled_domains::GetDomainAndRegistry(
      url, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  return domain.empty() ? std::string(url.host()) : domain;
}

bool OnFor(const PrefService* prefs, std::string_view site) {
  return prefs->GetBoolean(kEnabledPref) &&
         !prefs->GetDict(kSitesOffPref).FindBool(site).value_or(false);
}

void SetSiteOff(PrefService* prefs, std::string_view site, bool off) {
  if (site.empty()) {
    return;
  }
  ScopedDictPrefUpdate update(prefs, kSitesOffPref);
  if (off) {
    update->Set(site, true);
  } else {
    update->Remove(site);
  }
}

void AddPrefs(PrefChangeRegistrar* registrar, base::RepeatingClosure changed) {
  registrar->Add(kEnabledPref, changed);
  registrar->Add(kSitesOffPref, std::move(changed));
}

chrome::mojom::PictureNoisePtr NoiseFor(Profile* profile,
                                        content::RenderProcessHost* host) {
  const PrefService* prefs = profile->GetPrefs();
  if (!prefs->GetBoolean(kEnabledPref)) {
    return nullptr;
  }
  // Another secret for each profile, for a private window, and for a space
  // with its own logins, which is a storage partition of its own: the same
  // site in two of them can't tell by its pictures that they are one person.
  const content::StoragePartitionConfig& partition =
      host->GetStoragePartition()->GetConfig();
  const std::array<uint8_t, crypto::hash::kSha256Size> secret =
      crypto::hash::Sha256(base::StrCat(
          {RunSecret(), profile->UniqueId(), "/",
           partition.partition_domain(), "/", partition.partition_name()}));
  auto noise = chrome::mojom::PictureNoise::New();
  noise->secret.assign(secret.begin(), secret.end());
  for (const auto [site, off] : prefs->GetDict(kSitesOffPref)) {
    if (off.is_bool() && off.GetBool()) {
      noise->sites_off.push_back(
          blink::loafer::PictureNoiseNumber(noise->secret, site));
    }
  }
  return noise;
}

}  // namespace loafer::recognise
