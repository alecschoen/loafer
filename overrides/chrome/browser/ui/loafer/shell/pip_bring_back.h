#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_PIP_BRING_BACK_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_PIP_BRING_BACK_H_

#include "third_party/skia/include/core/SkColor.h"

namespace content {
class WebContents;
}

namespace loafer {

// "Bring it back" (LOAF-389): while a page's video is out in
// picture-in-picture, a pill over the video's own box in the page -- where
// the page says it's playing in picture-in-picture -- brings it back in.
//
// Part of the page, not a window over it: Loafer's own element, made in an
// isolated world the page's scripts can't reach, its insides in a closed
// shadow root. It follows the box as the page scrolls or resizes, and goes
// as soon as the video is back in, whatever brought it back.
//
// Every frame of |contents| is told; the one whose document has the video
// out puts the pill up. Again with other colours, it only repaints.
void ShowPipBringBack(content::WebContents* contents,
                      SkColor background,
                      SkColor text);
// Takes it down, where it's still up.
void HidePipBringBack(content::WebContents* contents);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_PIP_BRING_BACK_H_
