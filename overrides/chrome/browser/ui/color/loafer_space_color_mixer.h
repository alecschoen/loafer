// Loafer: Chromium's own menus, bubbles and dialogs in the window's space
// colours (LOAF-14, LOAF-131) -- the colours the sidebar's menus and
// Loafer's panels are drawn in, so a page's right-click menu or a
// permission prompt looks like Loafer's own, in each window its own space.
#ifndef CHROME_BROWSER_UI_COLOR_LOAFER_SPACE_COLOR_MIXER_H_
#define CHROME_BROWSER_UI_COLOR_LOAFER_SPACE_COLOR_MIXER_H_

#include <optional>

#include "third_party/skia/include/core/SkColor.h"
#include "ui/color/color_provider_key.h"

namespace loafer {
struct ThemeLook;
}
namespace ui {
class ColorProvider;
}

// The window's space colour, when it has one: SpacesService sets it as the
// browser widget's user colour, which every bubble and menu anchored in the
// window inherits. None with "Colour the window too" off.
std::optional<SkColor> LoaferSpaceColor(const ui::ColorProviderKey& key);

// The space's text choice rides in the user colour's alpha byte (LOAF-166):
// SpacesService resolves the sidebar's own rule -- the space's "light" or
// "dark", or its "auto" -- and marks the colour with it, so a popup's text is
// the sidebar's. Another opaque user colour (none of Loafer's) has no choice.
inline constexpr SkAlpha kLoaferLightTextAlpha = 0xFE;
inline constexpr SkAlpha kLoaferDarkTextAlpha = 0xFD;
std::optional<bool> LoaferSpaceDarkText(const ui::ColorProviderKey& key);

// So does its theme's look (LOAF-589, LOAF-594): each look's marks
// are the six here -- text light or dark, for a window, a page in a tab and a
// page of its own -- kLoaferLookStep lower for each look's number
// (loafer::ThemeLookSlot). The colour stays the space's: Chromium derives
// others from it. A byte has room for kLoaferLookSlots looks; one past that
// is drawn in the plain shades of its colour.
inline constexpr SkAlpha kLoaferLookStep = 6;
inline constexpr int kLoaferLookSlots = 41;
// The mark for a window's colour. |look| null: the space's own colours.
SkAlpha LoaferSpaceMark(bool dark_text, const loafer::ThemeLook* look);
// The look a marked key carries, or null.
const loafer::ThemeLook* LoaferThemeLookOf(const ui::ColorProviderKey& key);

// How much lighter than the space the empty window's page is: the maintainer
// chose 25% (2026-09-23), a clearly lighter card inside the frame, still
// recognisably the space. #232E3E -> #5A626F, #2FDA85 -> #63E3A4. Here, as the
// colour target can't reach chrome/browser/ui;
// loafer::shell::EmptyPageLighten() returns it.
inline constexpr float kLoaferEmptyPageLighten = 0.25f;

// The colours a Chromium WebUI page in a space-coloured window is drawn in --
// history, bookmarks, Chromium's settings, through chrome://theme/colors.css
// (LOAF-253): the page in the space's colours, as Loafer's own Settings
// window is (AddLoaferSpaceColorMixer's page mixer), rather than the window's
// colours for menus and bubbles over the space or Chromium's palette. The
// same key marked as a page's. Null in a window without a space, which keeps
// its own.
//
// |own_window|: the page is a window of its own (the certificate viewer, the
// print preview dialog), so it is the space's colour itself; in a tab it is
// a shade deeper, to stand out from the margin around it.
inline constexpr SkAlpha kLoaferPageLightTextAlpha = 0xFC;
inline constexpr SkAlpha kLoaferPageDarkTextAlpha = 0xFB;
inline constexpr SkAlpha kLoaferPageWindowLightTextAlpha = 0xFA;
inline constexpr SkAlpha kLoaferPageWindowDarkTextAlpha = 0xF9;
const ui::ColorProvider* LoaferPageColorProvider(const ui::ColorProviderKey& key,
                                                 bool own_window);
bool LoaferIsPageKey(const ui::ColorProviderKey& key);

// Added last in AddChromeColorMixers, after the theme's own mixers.
void AddLoaferSpaceColorMixer(ui::ColorProvider* provider,
                              const ui::ColorProviderKey& key);

#endif  // CHROME_BROWSER_UI_COLOR_LOAFER_SPACE_COLOR_MIXER_H_
