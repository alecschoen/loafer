// The error page and Chromium's warning pages in the space's colours on
// Android (LOAF-439, for Loafer Mobile's LMOB-64): "This site can't be
// reached", the offline page and its game, the certificate, clock and Wi-Fi
// sign-in warnings, and any other page that commits as an error document in a
// tab -- Loafer's own warnings too, such as the tracker warning (LOAF-421).
//
// Desktop's loafer::shell::TintErrorPage() (page_colors.cc) reads the colours
// from the tab's window. Android has no such window: the space's colours live
// in the app's Java (Loafer Mobile's LoaferSpaces). So here the embedder
// registers a source that answers, for a tab's WebContents, the look of the
// tab's space; this file turns it into the same --loafer-* properties and
// the class loafer-space that desktop puts on these pages, by the same rules
// (the page the space 7% darker, its text, dim text, field, pill, line and a
// readable red; a gradient space's page see-through over its gradient), which
// gen-error-page.py's stylesheet rules use. Without a source, or for a tab it
// doesn't answer, the page stays as Chromium draws it.
//
// The font isn't set: desktop's is Settings' interface font, which the phone
// doesn't have (LMOB-39).
//
// Android only: //chrome/browser/net's "impl" depends on it under is_android.
#ifndef CHROME_BROWSER_UI_LOAFER_TINT_ERROR_PAGE_TINT_H_
#define CHROME_BROWSER_UI_LOAFER_TINT_ERROR_PAGE_TINT_H_

#include <optional>

#include "base/functional/callback.h"
#include "third_party/skia/include/core/SkColor.h"

namespace content {
class NavigationHandle;
class WebContents;
}  // namespace content

namespace loafer::tint {

// A space's look, as the embedder keeps it: its two ends -- the same colour
// for a solid space -- the colour standing for it (a gradient's midpoint),
// and its text.
struct SpaceLook {
  SkColor top = SK_ColorBLACK;
  SkColor bottom = SK_ColorBLACK;
  SkColor middle = SK_ColorBLACK;
  bool gradient = false;
  bool dark_text = false;
};

// The look of the space |contents|'s tab is in; nullopt to leave its pages as
// Chromium draws them. Asked on the UI thread, each time a page is tinted.
using LookSource =
    base::RepeatingCallback<std::optional<SpaceLook>(content::WebContents*)>;

// Registers the source; a null callback unregisters it. Pages already tinted
// keep their colours until they're tinted again (Retint, RetintAll).
void SetLookSource(LookSource source);

// Called from NetErrorTabHelper::DidFinishNavigation for every navigation:
// tints a committed error page, warning or connection help page in the
// primary main frame, and keeps it tinted when its tab is shown again.
void TintErrorPage(content::NavigationHandle* handle);

// Tints |contents|'s page again from the source's look now, if it shows one
// of these pages; for when its tab moved to another space or its space was
// recoloured. A tab's page is also tinted again each time the tab is shown.
void Retint(content::WebContents* contents);

// Retint() for every tab that has shown one of these pages.
void RetintAll();

}  // namespace loafer::tint

#endif  // CHROME_BROWSER_UI_LOAFER_TINT_ERROR_PAGE_TINT_H_
