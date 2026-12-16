// Loafer: links from other apps open in a small window of their own
// (LOAF-504), as Arc's Little Arc. See link_window.cc.

#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_LINK_WINDOW_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_LINK_WINDOW_H_

#include <vector>

class BrowserWindowInterface;
class GURL;
class Profile;

namespace base {
class CommandLine;
}

namespace gfx {
class Size;
}

namespace loafer::shell {

// Whether the URLs a second launch hands over (|command_line|, the one it
// sent) open in link windows: the Settings switch is on, and neither this
// browser nor that launch is driven by a test or DevTools -- unless one of
// them asks for them with --loafer-link-window (the switch still rules).
bool WantsLinkWindows(const base::CommandLine& command_line);

// Opens each of |urls| in a link window of |profile|, the last in front;
// |command_line| carries the desktop's activation token. Returns the last.
BrowserWindowInterface* OpenLinkWindows(Profile* profile,
                                        const std::vector<GURL>& urls,
                                        const base::CommandLine& command_line);

// An empty one, on the empty window's page with the command bar open: the
// key's (IDC_LOAFER_NEW_LINK_WINDOW).
BrowserWindowInterface* OpenEmptyLinkWindow(Profile* profile);

// The size a link window was last given, kept for the next one.
void SaveLinkWindowSize(const gfx::Size& size);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_LINK_WINDOW_H_
