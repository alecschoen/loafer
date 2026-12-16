// Loafer (LOAF-91): how this profile may use the Chrome Web Store.
//
// ungoogled-chromium cuts the store's download and every extension update
// check at build time. Loafer puts those back behind this choice, which is
// off until the user makes it -- the first "Add to Chrome" asks -- and can
// be changed in Settings:
//   kOff        no contact with Google for extensions (ungoogled's way)
//   kAutomatic  store installs, and update checks at launch and every few hours
//   kOnRequest  store installs, and update checks only when asked for
// Header-only, so //extensions code and //chrome code share it without a
// new build target.
#ifndef EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_
#define EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_

#include "base/time/time.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/browser_context.h"
#include "extensions/browser/extension_prefs.h"

namespace extensions::loafer_webstore {

// Profile pref, registered with the extension prefs.
inline constexpr char kModePref[] = "loafer.extensions.webstore_mode";
// When an update check last reached an update service (a manifest came
// back); a check that could not connect leaves it. Settings shows it.
inline constexpr char kLastCheckPref[] = "loafer.extensions.last_update_check";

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

inline base::Time GetLastCheck(content::BrowserContext* context) {
  ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr;
  if (!prefs || !prefs->pref_service()) {
    return base::Time();
  }
  return prefs->pref_service()->GetTime(kLastCheckPref);
}

inline void SetLastCheck(content::BrowserContext* context, base::Time time) {
  if (ExtensionPrefs* prefs = context ? ExtensionPrefs::Get(context) : nullptr) {
    prefs->pref_service()->SetTime(kLastCheckPref, time);
  }
}

}  // namespace extensions::loafer_webstore

#endif  // EXTENSIONS_BROWSER_LOAFER_WEBSTORE_MODE_H_
