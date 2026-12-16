#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_SCREENSHOT_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_SCREENSHOT_H_

class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace loafer {

// Screenshots of the tab on screen (LOAF-395), from the command bar and
// their keys -- "Screenshot" on Ctrl+Shift+S, "Full page screenshot"
// bindable:
//  - the page as shown: its own pixels at the screen's resolution, copied
//    from its surface -- no sidebar, margin or rounded corners;
//  - the whole page, top to bottom: Chromium's own full-size capture, the
//    one DevTools' "Capture full size screenshot" uses, run from the
//    browser on the page with no DevTools window.
// Each is copied to the clipboard and, but in a private window, saved as a
// PNG in Downloads, where it lists in the downloads sheet as any download.
// A toast says so, View opening the sheet.
//
// Only a page's: not Loafer's own pages or the empty window.
bool CanScreenshot(content::WebContents* contents);
void TakeScreenshot(BrowserWindowInterface* window, bool full_page);

// The toast's View: the window's downloads sheet.
void ShowScreenshotDownloads(BrowserWindowInterface* window);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_SCREENSHOT_H_
