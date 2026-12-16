#include "chrome/browser/ui/color/loafer_scrollbar_color_mixer.h"

#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/color/color_id.h"
#include "ui/color/color_mixer.h"
#include "ui/color/color_provider.h"
#include "ui/color/color_recipe.h"
#include "ui/color/color_transform.h"
#include "ui/gfx/color_utils.h"

namespace {

// What the thumb sits on: the page, light or dark by the page's own
// color-scheme -- each gets its own map -- not the space colour.
constexpr SkColor kLightPage = SK_ColorWHITE;
constexpr SkColor kDarkPage = SkColorSetRGB(0x20, 0x21, 0x24);

// Readable on that page whatever the space: at least 3:1 at rest, stronger
// under the pointer and while dragged.
constexpr float kRestContrast = 3.0f;
constexpr float kHoverContrast = 4.5f;
constexpr float kPressedContrast = 6.0f;

}  // namespace

void AddLoaferScrollbarColorMixer(ui::ColorProvider* provider,
                                  const ui::ColorProviderKey& key) {
  // The space colour is the window's own user colour (SpacesService::
  // ApplySpaceOutline, "Colour the window too", on by default; LOAF-14).
  // Without it -- the option off -- Fluent's neutral grey stays.
  const std::optional<SkColor> window_space = LoaferSpaceColor(key);
  if (!window_space) {
    return;
  }
  const SkColor space = *window_space;
  const SkColor page = key.color_mode == ui::ColorProviderKey::ColorMode::kDark
                           ? kDarkPage
                           : kLightPage;
  const auto readable = [&](float contrast) {
    return color_utils::BlendForMinContrast(space, page, std::nullopt,
                                            contrast)
        .color;
  };
  ui::ColorMixer& mixer = provider->AddMixer();
  mixer[ui::kColorWebNativeControlScrollbarThumb] = {readable(kRestContrast)};
  mixer[ui::kColorWebNativeControlScrollbarThumbOverlayMinimalMode] = {
      readable(kRestContrast)};
  mixer[ui::kColorWebNativeControlScrollbarThumbHovered] = {
      readable(kHoverContrast)};
  mixer[ui::kColorWebNativeControlScrollbarThumbPressed] = {
      readable(kPressedContrast)};
}
