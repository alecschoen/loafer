// Loafer (LOAF-91): the choice shown on the first "Add to Chrome" while the
// Chrome Web Store is off -- let it update extensions automatically, only
// when asked, or not at all (cancel).
#ifndef CHROME_BROWSER_UI_EXTENSIONS_LOAFER_WEBSTORE_CONSENT_DIALOG_H_
#define CHROME_BROWSER_UI_EXTENSIONS_LOAFER_WEBSTORE_CONSENT_DIALOG_H_

#include "base/functional/callback.h"
#include "extensions/browser/loafer_webstore_mode.h"

namespace content {
class WebContents;
}

namespace extensions {

// Shows the choice in |web_contents|' tab. |done| runs once with the mode
// chosen, or kOff if the dialog was cancelled or closed.
void ShowLoaferWebstoreConsentDialog(
    content::WebContents* web_contents,
    base::OnceCallback<void(loafer_webstore::Mode)> done);

}  // namespace extensions

#endif  // CHROME_BROWSER_UI_EXTENSIONS_LOAFER_WEBSTORE_CONSENT_DIALOG_H_
