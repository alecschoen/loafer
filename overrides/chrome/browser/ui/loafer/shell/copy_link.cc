#include "chrome/browser/ui/loafer/shell/copy_link.h"

#include <string>
#include <string_view>
#include <vector>

#include "base/containers/fixed_flat_set.h"
#include "base/strings/strcat.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/toasts/api/toast_id.h"
#include "chrome/browser/ui/toasts/toast_controller.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace loafer::shell {

const char kCopyCleanLinksPref[] = "loafer.copy_clean_links";

namespace {

// What only ever says where a link was seen, in which advert or email, or by
// whom. A name any site might use for something real doesn't belong here
// ("ref", "source", "si", "id"), nor does one that does something on some
// page: Marketo's mkt_tok, say, is how its unsubscribe page knows who asks.
constexpr auto kTracking = base::MakeFixedFlatSet<std::string_view>({
    // Google Ads and Merchant Center.
    "dclid",
    "gad_campaignid",
    "gad_source",
    "gbraid",
    "gclid",
    "gclsrc",
    "srsltid",
    "wbraid",
    // Facebook and Instagram.
    "fbclid",
    "igsh",
    "igshid",
    // Microsoft Advertising.
    "msclkid",
    // X, TikTok, LinkedIn and Yandex.
    "li_fat_id",
    "ttclid",
    "twclid",
    "yclid",
    // Mailchimp and HubSpot, in the emails they send.
    "_hsenc",
    "_hsmi",
    "mc_cid",
    "mc_eid",
});

// Google Analytics' own, utm_source and the rest.
constexpr std::string_view kTrackingPrefix = "utm_";

bool IsTracking(std::string_view part) {
  const std::string_view name = part.substr(0, part.find('='));
  return name.starts_with(kTrackingPrefix) || kTracking.contains(name);
}

// Cut from the address as text, so that what stays is byte for byte the same.
LinkToCopy WithoutTracking(const GURL& url) {
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || !url.has_query()) {
    return {url};
  }
  std::vector<std::string_view> kept;
  bool cleaned = false, any = false;
  const std::string query(url.query());
  for (std::string_view part : base::SplitStringPiece(
           query, "&", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL)) {
    if (IsTracking(part)) {
      cleaned = true;
      continue;
    }
    kept.push_back(part);
    any |= !part.empty();
  }
  if (!cleaned) {
    return {url};
  }
  // The query can't hold a '#', nor what is before it a '?'.
  const std::string& spec = url.spec();
  const size_t mark = spec.find('?');
  return {GURL(base::StrCat({spec.substr(0, mark), any ? "?" : "",
                             any ? base::JoinString(kept, "&") : "",
                             spec.substr(mark + 1 + query.size())})),
          true};
}

}  // namespace

void RegisterCopyLinkPrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kCopyCleanLinksPref, true);
}

LinkToCopy GetLinkToCopy(content::BrowserContext* context, const GURL& url) {
  // A private window's too: the setting is the profile's.
  const PrefService* prefs = Profile::FromBrowserContext(context)
                                 ->GetOriginalProfile()
                                 ->GetPrefs();
  return prefs->GetBoolean(kCopyCleanLinksPref) ? WithoutTracking(url)
                                                : LinkToCopy{url};
}

ToastParams LinkCopiedToast(bool cleaned) {
  ToastParams params(ToastId::kLinkCopied);
  if (cleaned) {
    params.body_string_override = u"Link copied without tracking";
  }
  return params;
}

}  // namespace loafer::shell
