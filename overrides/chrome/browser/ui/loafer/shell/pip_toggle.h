#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_PIP_TOGGLE_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_PIP_TOGGLE_H_

class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace loafer {

// Picture in picture on purpose (LOAF-390), beside the automatic one
// (LOAF-116) that pops a playing video out on switching away.
//
// The toggle: a round button in the top right corner of the video under the
// pointer -- one at least 200 px wide, playing or paused -- that pops it
// out. As LOAF-389's pill, it is Loafer's element in the page, made in an
// isolated world the page's scripts can't reach, its insides in a closed
// shadow root, and anchored to the video (CSS anchor positioning), so it
// moves with the page in the same frame. Its tooltip names the key as bound.
//
// Every tab is watched (TabHelpers): each frame that loads gets the toggle.
void WatchPipToggle(content::WebContents* contents);

// The key, Alt+P by default (IDC_LOAFER_PICTURE_IN_PICTURE), and the command
// bar's "Picture in picture": the tab on screen's video out if it's in its
// page -- the one its media session plays, as the sidebar player's button
// does -- or back in if it's out.
//
// Out on purpose, by either, it stays out when its tab shows again: only
// its own "back", the key, or "Bring it back" (LOAF-389) brings it in.
void TogglePictureInPicture(BrowserWindowInterface* window);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_PIP_TOGGLE_H_
