// Loafer (LOAF-91): how this profile may use the Chrome Web Store.
//
// ungoogled-chromium cuts the store's download and every extension update
// check at build time. Loafer puts those back behind this choice, which is
// off until the user makes it -- the first "Add to Chrome" asks -- and can
// be changed in Settings:
//   kOff        no contact with Google for extensions (ungoogled's way)
//   kAutomatic  store installs, and update checks at launch and every few hours
//   kOnRequest  store installs, and update checks only when asked for
//
// An extension from elsewhere, with an update address of its own, isn't the
// store's: it asks its own site whatever is chosen here (LOAF-675). What the
// store says is wrong with one of its own is kept here too.
//
// Header-only, so //extensions code and //chrome code share it without a
// new build target.
#ifndef EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_
#define EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_

#include <optional>

#include "base/time/time.h"
#include "base/values.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/browser_context.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/browser/updater/loafer_store_marks.h"
#include "extensions/common/extension_id.h"
#include "extensions/common/extension_urls.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace extensions::loafer_webstore {

// Profile pref, registered with the extension prefs.
inline constexpr char kModePref[] = "loafer.extensions.webstore_mode";
// When an update check last reached the store (a manifest came back); a check
// that could not connect leaves it. Settings shows it.
inline constexpr char kLastCheckPref[] = "loafer.extensions.last_update_check";
// The same, for extensions from elsewhere.
inline constexpr char kLastElsewhereCheckPref[] =
    "loafer.extensions.last_elsewhere_check";
// In an extension's own prefs: the store's marks, as the bits below.
inline constexpr char kMarksKey[] = "loafer_store_marks";
inline constexpr int kMarkMalware = 1;
inline constexpr int kMarkPolicyViolation = 2;
inline constexpr int kMarkPotentiallyUnwanted = 4;
// Beside them: it was switched off for malware, and the person wasn't told yet
// (chrome/browser/ui/loafer/extensions/malware_notice.h).
inline constexpr char kMalwareUnsaidKey[] = "loafer_malware_unsaid";

enum class Mode : int {
  kOff = 0,
  kAutomatic = 1,
  kOnRequest = 2,
};

inline Mode GetMode(content::BrowserContext* context) {
  ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr;
  if (!prefs || !prefs->pref_service()) {
    return Mode::kOff;
  }
  const int value = prefs->pref_service()->GetInteger(kModePref);
  return value == 1 ? Mode::kAutomatic
         : value == 2 ? Mode::kOnRequest
                      : Mode::kOff;
}

inline void SetMode(content::BrowserContext* context, Mode mode) {
  if (ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr) {
    prefs->pref_service()->SetInteger(kModePref, static_cast<int>(mode));
  }
}

// Where an extension's updates come from, by its effective update address. One
// without an address is asked for at the store.
inline bool IsFromStore(const GURL& update_url) {
  return update_url.is_empty() ||
         extension_urls::IsWebstoreUpdateUrl(update_url);
}

// From elsewhere, and checked: only over https.
inline bool UpdatesFromElsewhere(const GURL& update_url) {
  return !IsFromStore(update_url) && update_url.SchemeIs(url::kHttpsScheme);
}

inline base::Time GetLastCheck(content::BrowserContext* context,
                               bool store = true) {
  ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr;
  if (!prefs || !prefs->pref_service()) {
    return base::Time();
  }
  return prefs->pref_service()->GetTime(store ? kLastCheckPref
                                              : kLastElsewhereCheckPref);
}

inline void SetLastCheck(content::BrowserContext* context,
                         base::Time time,
                         bool store = true) {
  if (ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr) {
    prefs->pref_service()->SetTime(
        store ? kLastCheckPref : kLastElsewhereCheckPref, time);
  }
}

inline LoaferStoreMarks GetMarks(const ExtensionPrefs* prefs,
                                 const ExtensionId& id) {
  int bits = 0;
  if (prefs) {
    prefs->ReadPrefAsInteger(id, kMarksKey, &bits);
  }
  return {.malware = (bits & kMarkMalware) != 0,
          .policy_violation = (bits & kMarkPolicyViolation) != 0,
          .potentially_unwanted = (bits & kMarkPotentiallyUnwanted) != 0};
}

inline void SetMarks(ExtensionPrefs* prefs,
                     const ExtensionId& id,
                     const LoaferStoreMarks& marks) {
  const int bits = (marks.malware ? kMarkMalware : 0) |
                   (marks.policy_violation ? kMarkPolicyViolation : 0) |
                   (marks.potentially_unwanted ? kMarkPotentiallyUnwanted : 0);
  prefs->UpdateExtensionPref(
      id, kMarksKey,
      bits ? std::optional<base::Value>(base::Value(bits)) : std::nullopt);
}

inline bool IsMalwareUnsaid(const ExtensionPrefs* prefs,
                            const ExtensionId& id) {
  bool unsaid = false;
  return prefs && prefs->ReadPrefAsBoolean(id, kMalwareUnsaidKey, &unsaid) &&
         unsaid;
}

inline void SetMalwareUnsaid(ExtensionPrefs* prefs,
                             const ExtensionId& id,
                             bool unsaid) {
  prefs->UpdateExtensionPref(
      id, kMalwareUnsaidKey,
      unsaid ? std::optional<base::Value>(base::Value(true)) : std::nullopt);
}

}  // namespace extensions::loafer_webstore

#endif  // EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_
