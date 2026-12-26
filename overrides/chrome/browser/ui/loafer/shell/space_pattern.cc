#include "chrome/browser/ui/loafer/shell/space_pattern.h"

#include <algorithm>
#include <cmath>

#include "cc/paint/paint_op_buffer.h"
#include "cc/paint/paint_record.h"
#include "cc/paint/paint_recorder.h"
#include "cc/paint/paint_shader.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "third_party/skia/include/core/SkMatrix.h"
#include "third_party/skia/include/core/SkPoint.h"
#include "third_party/skia/include/core/SkTileMode.h"
#include "ui/gfx/animation/tween.h"

namespace loafer::shell {

namespace {

bool Shows(SkColor color) {
  return SkColorGetA(color) != 0;
}

SkColor4f SeeThrough(SkColor4f color) {
  return {color.fR, color.fG, color.fB, 0};
}

// |v| in whole pixels of a screen at |scale|, one at least: a grid's hairlines
// and a dot's tile, which would otherwise be drawn a pixel wider here and
// there. The pages round the same (whole() in loafer_space_colors.ts).
float Whole(float v, float scale) {
  return std::max(1.0f, std::round(v * scale)) / scale;
}

// Stripes |on| wide, one every |every| pixels from |origin|, going down the
// window or across it: one shader, however large the window.
void PaintStripes(SkColor color,
                  float on,
                  float every,
                  bool across,
                  gfx::PointF origin,
                  base::FunctionRef<void(const cc::PaintFlags&)> draw) {
  const SkPoint points[2] = {
      SkPoint::Make(origin.x(), origin.y()),
      SkPoint::Make(origin.x() + (across ? every : 0),
                    origin.y() + (across ? 0 : every))};
  const SkColor4f in = SkColor4f::FromColor(color);
  const SkColor4f out = SeeThrough(in);
  const SkColor4f colors[4] = {in, in, out, out};
  const SkScalar stops[4] = {0, on / every, on / every, 1};
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setShader(cc::PaintShader::MakeLinearGradient(
      points, colors, stops, 4, SkTileMode::kRepeat));
  draw(flags);
}

// radial-gradient(color 1.6px, transparent 2px) every 14 pixels, which the
// pages draw in tiles of whole pixels of the screen.
void PaintDots(SkColor color,
               gfx::PointF origin,
               float scale,
               base::FunctionRef<void(const cc::PaintFlags&)> draw) {
  const float tile = Whole(14, scale);
  const SkColor4f in = SkColor4f::FromColor(color);
  const SkColor4f colors[2] = {in, SeeThrough(in)};
  const SkScalar stops[2] = {.8f, 1};
  cc::PaintFlags dot;
  dot.setAntiAlias(true);
  dot.setShader(cc::PaintShader::MakeRadialGradient(
      SkPoint::Make(tile / 2, tile / 2), 2, colors, stops, 2,
      SkTileMode::kClamp));
  cc::PaintRecorder recorder;
  const SkRect box = SkRect::MakeWH(tile, tile);
  recorder.beginRecording()->drawRect(box, dot);
  const SkMatrix from = SkMatrix::Translate(origin.x(), origin.y());
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setShader(cc::PaintShader::MakePaintRecord(
      recorder.finishRecordingAsPicture(), box, SkTileMode::kRepeat,
      SkTileMode::kRepeat, &from));
  draw(flags);
}

}  // namespace

SpacePattern PatternOf(const ThemeLook* look) {
  SpacePattern pattern;
  const Theme* theme = ThemeOfLook(look);
  if (!theme || !look->mark) {
    return pattern;
  }
  if (theme->pattern == "lines") {
    pattern.lines = *look->mark;
  } else if (theme->pattern == "grid") {
    pattern.grid = *look->mark;
  } else if (theme->pattern == "dots") {
    pattern.dots = *look->mark;
  }
  return pattern;
}

SpacePattern MixPatterns(const SpacePattern& from,
                         const SpacePattern& to,
                         double t) {
  // Premultiplied, so a colour coming in from see-through stays itself.
  return {.lines = gfx::Tween::ColorValueBetween(t, from.lines, to.lines),
          .grid = gfx::Tween::ColorValueBetween(t, from.grid, to.grid),
          .dots = gfx::Tween::ColorValueBetween(t, from.dots, to.dots)};
}

void PaintPattern(const SpacePattern& pattern,
                  gfx::PointF origin,
                  float scale,
                  base::FunctionRef<void(const cc::PaintFlags&)> draw) {
  const gfx::PointF at(std::round(origin.x() * scale) / scale,
                       std::round(origin.y() * scale) / scale);
  if (Shows(pattern.lines)) {
    PaintStripes(pattern.lines, 2, 4, /*across=*/false, origin, draw);
  }
  if (Shows(pattern.grid)) {
    const float line = Whole(1, scale), every = Whole(20, scale);
    PaintStripes(pattern.grid, line, every, /*across=*/false, at, draw);
    PaintStripes(pattern.grid, line, every, /*across=*/true, at, draw);
  }
  if (Shows(pattern.dots)) {
    PaintDots(pattern.dots, at, scale, draw);
  }
}

}  // namespace loafer::shell
