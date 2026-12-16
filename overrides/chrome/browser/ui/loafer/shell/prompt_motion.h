// Loafer: a site's prompts grow out of where they point (LOAF-343) --
// permission prompts, Widevine's and an extension's asking for the site among
// them, and extension dialogs, below the search bar or on the page's corner
// (LOAF-131). Shown, a prompt scales up from 0.92 at its anchor, dropping 6 px
// into place as it fades in, over kStandard; closed -- answered, or gone with
// its page -- it fades out over 120 ms. Under reduced motion only the fades,
// 120 ms each; under --loafer-no-animations neither, as before.
//
// Chromium's own animation on a bubble's window (wm's drop, which X11 and
// headless give a bubble, a child window of the browser's) is switched off
// either way: replaced, not stacked.
//
// The fade out is only a picture. The widget closes at once, as in Chromium
// -- its answer given, focus back, no clicks on it -- while its layers, kept
// as they were (wm::RecreateLayers, as ash's window close animations do),
// fade where it was. On Wayland a bubble is a window of its own that goes
// with the close, so the picture moves into the browser window it hangs from.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_PROMPT_MOTION_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_PROMPT_MOTION_H_

namespace views {
class Widget;
}

namespace loafer::motion {

// For a prompt's bubble widget, made but not yet shown.
void AnimatePrompt(views::Widget* bubble);

}  // namespace loafer::motion

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_PROMPT_MOTION_H_
