// Loafer: Chromium's WebUI pages in the space's colours (LOAF-253, LOAF-247's
// 3b) -- history, bookmarks, Chromium's settings and the rest a tab can show
// draw as Loafer's own Settings window does, the page a shade of its space.
//
// Two places ask about a page's tab: chrome://theme/colors.css takes its
// colours from PageColorProvider() (theme_source.cc, gen-webui-colors.py),
// and the page's prefers-color-scheme follows PageDarkScheme()
// (chrome_content_browser_client.cc), so Chromium's own fallback colours --
// a dark grey icon, a light-mode border -- read on the space too.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_PAGE_COLORS_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_PAGE_COLORS_H_

#include <memory>

#include <optional>
#include <string>

class GURL;

namespace content {
class NavigationHandle;
class WebContents;
}

namespace ui {
class ColorProvider;
}
namespace views {
class Background;
class Widget;
}

namespace loafer::shell {

// The page colours for a tab in a space's window; null in a window without
// a space (Loafer's Settings window), which keeps Chromium's.
const ui::ColorProvider* PageColorProvider(content::WebContents* contents);

// Whether such a page runs in dark mode: true where the space's text is
// white, false where it's dark; nullopt in a window without a space.
std::optional<bool> PageDarkScheme(content::WebContents* contents);

// What colors.css adds for such a page: Google's grey and blue palette, which
// Chromium's pages fall back to where no system colour reaches (a dark-mode
// icon is --google-grey-500, a light-mode border --google-grey-300), mapped
// onto the space's text and its shades, in the stylesheet's own selector
// (|url|'s shadow_host).
std::string PageFallbackCss(const ui::ColorProvider& page,
                            content::WebContents* contents,
                            const GURL& url);

// On a gradient space, the page paints the window's two colours, 7% darker
// as a tab's page is, at the window's 165 degrees, instead of one colour --
// the gradient's midpoint, a grey neither end has (LOAF-262, the maintainer's 2A).
// Rewrites |css|, colors.css as theme_source made it: every colour that is
// the page's own shade becomes transparent, the page's fields, pills, hovers
// and lines see-through overlays as Loafer's Settings window draws them, so
// all of them show the gradient behind; menus and dialogs, which float over
// the page, keep the solid shade. Nothing for a solid space.
void PageGradientCss(const ui::ColorProvider& page,
                     content::WebContents* contents,
                     const GURL& url,
                     std::string& css);

// The PDF viewer is an extension page, not a WebUI: it has no colour-change
// listener, so it kept the colours of the space it opened in (LOAF-260). Once
// a tab's viewer has fetched colors.css, the tab is watched, and when its
// colours change -- moved to another space, the space recoloured -- the
// viewer fetches the stylesheet again, as Chromium's pages do on their own.
void WatchPageColors(content::WebContents* contents);

// The interface font for Chromium's WebUI (LOAF-326): `:root{--loafer-ui-font:
// <stack>}`, appended to every colors.css, which text_defaults_md.css's
// font-family reads (gen-ui-font.py). WatchUiFont has |contents| fetch its
// colors.css again when Settings' font changes, so the page follows.
// DevTools' (LOAF-330) also carries the face itself, inline -- its page can't
// load chrome://resources -- and makes it DevTools' interface font; its code
// stays in its monospace font.
std::string UiFontCss(content::WebContents* contents);
void WatchUiFont(content::WebContents* contents);

// DevTools, docked in a space's window (LOAF-292): its surfaces -- the panels,
// the bars, their lines and text -- in the space's lighter shades, as
// Loafer's Settings and the history page draw them. DevTools takes Chrome's
// colours from colors.css (its "Match Chrome color theme", on by default)
// but, on Chrome's default theme, keeps its own white or grey surfaces over
// them; this outranks those. Empty for anything but DevTools' own page.
std::string DevToolsCss(const ui::ColorProvider& page,
                        content::WebContents* contents);

// The error page and Chromium's warning pages -- what a tab shows when a site
// can't be reached or isn't safe -- and the connection help pages, in the
// space's colours (LOAF-304). The first two aren't WebUI and can't load
// colors.css: once such a page commits in a space's tab, the browser puts the
// space's colours on it as CSS custom properties (--loafer-page,
// --loafer-text, --loafer-dim-text, the field, pill and line shades, a
// readable red) with the class loafer-space, which their stylesheets use
// (gen-error-page.py). On a gradient space the page is see-through over the
// gradient, as PageGradientCss() makes colors.css. A window without a space
// leaves them as Chromium draws them. They follow the tab's colours as they
// change (LOAF-307), and the offline page's game is recoloured with them.
// In any window, their text is in Settings' interface font, the face inline
// (LOAF-330), following a change; the system font leaves Chromium's.
// Called from NetErrorTabHelper.
void TintErrorPage(content::NavigationHandle* handle);

// A background for a native view in a tab's place -- the crashed page ("Aw,
// Snap!") -- that on a gradient space paints the page's gradient as the
// pages do (the window's two colours, 7% darker, at 165 degrees), not the
// flat midpoint its dialog colour is; on a solid space, that dialog colour.
// Read as it paints, so it follows a space switch (LOAF-306, LOAF-307).
std::unique_ptr<views::Background> TabPageGradientBackground(views::Widget* widget);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_PAGE_COLORS_H_
