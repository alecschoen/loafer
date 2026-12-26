// The pattern on a themed space's background (LOAF-594), laid over its colour
// wherever that is painted: the window, the hidden sidebar's card and Windows'
// caption strip here, and the pages that paint the space themselves
// (spacePattern() in loafer_space_colors.ts), which draws the same from the
// same corner, the window's top left, so they meet without a seam.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_SPACE_PATTERN_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_SPACE_PATTERN_H_

#include "base/functional/function_ref.h"
#include "cc/paint/paint_flags.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/geometry/point_f.h"

namespace loafer {

struct ThemeLook;

namespace shell {

// How much of each pattern shows, as the colour it's drawn in: see-through is
// not at all. One look has at most one; two spaces blending can show two.
struct SpacePattern {
  // Two pixels of every four, as a screen's lines.
  SkColor lines = SK_ColorTRANSPARENT;
  // A line of one pixel every twenty, both ways, as squared paper's.
  SkColor grid = SK_ColorTRANSPARENT;
  // A dot in the middle of every fourteen pixels, both ways.
  SkColor dots = SK_ColorTRANSPARENT;
  bool operator==(const SpacePattern&) const = default;
};

// |look|'s; none for null, a space in Loafer's look. One with own_colors has
// its colours by now (LookOn()).
SpacePattern PatternOf(const ThemeLook* look);

// |t| of the way from one to the other: one pattern in two colours changes
// colour, one only one of them has comes in or goes.
SpacePattern MixPatterns(const SpacePattern& from,
                         const SpacePattern& to,
                         double t);

// Paints |pattern| with |draw|, which draws the shape the colour under it was
// drawn in. |origin| is the window's top left corner, where |draw| draws, and
// |scale| the screen's: the pages' dots are whole pixels apart.
void PaintPattern(const SpacePattern& pattern,
                  gfx::PointF origin,
                  float scale,
                  base::FunctionRef<void(const cc::PaintFlags&)> draw);

}  // namespace shell
}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_SPACE_PATTERN_H_
