// Loafer: the blank tab a window falls back to when its last real tab is
// closed. Chromium closes a window whose tab strip empties; Loafer keeps the
// window and shows nothing in it, which needs *something* in the strip.
//
// The marker rides on the WebContents so the sidebar can leave it out of the
// tab list, and so the command bar knows it may navigate it in place instead
// of opening yet another tab.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_PLACEHOLDER_TAB_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_PLACEHOLDER_TAB_H_

#include <optional>

#include "third_party/skia/include/core/SkColor.h"

class GURL;

namespace content {
class WebContents;
}

namespace loafer::shell {

// Marking also gives the page the window's space tint (LOAF-66); the tint
// goes again as soon as the tab navigates anywhere, or is cleared.
void MarkPlaceholderTab(content::WebContents* contents);
void ClearPlaceholderTab(content::WebContents* contents);
// Sets the page base background of a placeholder (nullopt = the default).
// With |tint_to|, the page is a gradient from |tint| to it, as a gradient
// space's window is (LOAF-73). A no-op on a tab that is not a placeholder.
void SetPlaceholderTint(content::WebContents* contents,
                        std::optional<SkColor> tint,
                        std::optional<SkColor> tint_to);

// True only while the tab is still blank: navigating it anywhere makes it an
// ordinary tab, with no need to observe the navigation.
bool IsPlaceholderTab(content::WebContents* contents);

// What startup opens instead of the new tab page, so a new window starts as
// empty as one whose last tab was closed (LOAF-65). A blank page with a
// marker fragment, so startup can tell its own tab from an about:blank that
// was asked for, and mark only that one.
GURL StartupPlaceholderURL();
bool IsStartupPlaceholderURL(const GURL& url);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_PLACEHOLDER_TAB_H_
