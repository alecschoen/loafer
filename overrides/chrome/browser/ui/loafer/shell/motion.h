// Loafer's motion timings for the native views (LOAF-331): the window colour,
// the sidebar's slide, prompts, the tab switch. The pages have the same set
// in chrome://resources/css/loafer_motion.css and js/loafer_motion.js, with
// the scale handed to them by AddToSource().
//
//   --loafer-no-animations   no animation anywhere: the test suite's checks
//                            never wait on, or race with, one.
//   --loafer-motion-scale=N  every length times N, for a check that has to
//                            catch frames (as --loafer-peek-slide-ms does).
//
// When the system asks for less motion (gfx::Animation::
// PrefersReducedMotion(): on Linux, the desktop's animations switched off;
// --force-prefers-reduced-motion in tests), an animation keeps only a short
// fade: reduced, not off (Alec, LOAF-176).
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_MOTION_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_MOTION_H_

#include "base/time/time.h"

namespace content {
class WebUIDataSource;
}

namespace loafer::motion {

inline constexpr base::TimeDelta kFast = base::Milliseconds(150);
inline constexpr base::TimeDelta kStandard = base::Milliseconds(200);
inline constexpr base::TimeDelta kTravel = base::Milliseconds(300);
inline constexpr base::TimeDelta kReduced = base::Milliseconds(120);

// False under --loafer-no-animations.
bool On();

// The system asks for less motion.
bool Reduced();

// The multiplier on every length: 0 under --loafer-no-animations.
double Scale();

// `full`, scaled; under reduced motion the reduced fade's length instead (or
// `full`'s, if shorter); zero under --loafer-no-animations. A caller under
// Reduced() animates only opacity.
base::TimeDelta Duration(base::TimeDelta full);

// Hands the scale to a Loafer page as loadTimeData's loaferMotionScale, for
// loafer_motion.js.
void AddToSource(content::WebUIDataSource* source);

}  // namespace loafer::motion

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_MOTION_H_
