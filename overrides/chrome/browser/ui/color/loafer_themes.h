// Loafer's themes as plain data (LOAF-594): what each part of the interface is
// drawn as, a set of values, and the looks a space can pick from. The one list
// of them, which everything reads: the windows and their popups
// (loafer_space_color_mixer.h, SpacesService), and Loafer's pages, which get
// it in their load-time data (loafer_space_colors.ts).
//
// The built-in themes are written in loafer_themes.cc as JSON, in exactly the
// shape a theme's file has, and read by the same strict reader a file will be.
// Here, as the colour mixers can't reach chrome/browser/ui.
#ifndef CHROME_BROWSER_UI_COLOR_LOAFER_THEMES_H_
#define CHROME_BROWSER_UI_COLOR_LOAFER_THEMES_H_

#include <stddef.h>

#include <array>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/containers/span.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/raw_ptr_exclusion.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "third_party/skia/include/core/SkColor.h"

namespace loafer {

// The parts of the interface a theme chooses for (LOAF-593), and their
// choices: the first is Loafer's own look, the pages' own style sheets; the
// others are in each page's themes.css.
struct ThemePart {
  std::string_view name;
  // A list written into the program: never freed.
  RAW_PTR_EXCLUSION base::span<const std::string_view> choices;
};
inline constexpr size_t kThemePartCount = 10;
extern const std::array<ThemePart, kThemePartCount> kThemeParts;

// One of a theme's looks: its colours. A space in it has |bg| (to |bg2|) as
// its colour and |id| as its text choice, so the look goes wherever a space's
// colours go.
struct ThemeLook {
  ThemeLook();
  ThemeLook(const ThemeLook&);
  ThemeLook(ThemeLook&&);
  ThemeLook& operator=(const ThemeLook&);
  ThemeLook& operator=(ThemeLook&&);
  ~ThemeLook();

  // The theme's own id, or that and more: "oxford", "oxford-gold". So no two
  // themes' looks can have one name.
  std::string id;
  // The one look of a theme without any, whose spaces keep the colours picked
  // for them: its colours here are none until LookOn() works them out.
  bool own_colors = false;
  std::string name;
  SkColor bg = SK_ColorBLACK;
  std::optional<SkColor> bg2;  // the other end, where the background fades
  SkColor on = SK_ColorWHITE;  // text
  SkColor dim = SK_ColorGRAY;  // second-line text
  SkColor line = SK_ColorGRAY;
  SkColor accent = SK_ColorWHITE;
  // What the theme's pattern is drawn in, over the background. A theme with a
  // pattern always has one: read without, a faint shade of its text.
  std::optional<SkColor> mark;
  // Whether its text is the dark kind, as a light space's is: for what has
  // only a light and a dark version.
  bool dark_text = false;
  // One of the fonts below for names and headings; empty: the theme's.
  std::string heading_font;
};

struct Theme {
  Theme();
  Theme(const Theme&);
  Theme(Theme&&);
  Theme& operator=(const Theme&);
  Theme& operator=(Theme&&);
  ~Theme();

  std::string id;
  std::string name;
  std::string description;
  // Who made it, if they said so (LOAF-592): only ever what was typed there.
  std::string made_by;
  // A choice for each of kThemeParts, in its order.
  std::array<std::string_view, kThemePartCount> parts;
  // The choice for the part of that name.
  std::string_view Part(std::string_view name) const;

  // The values. Every default is Loafer's.
  std::string font;     // one of the fonts below; empty: the one chosen
  std::string heading_font;  // names and headings; empty: |font|
  std::string text_size;     // of all the text but names drawn large
  int corners = 10;     // a row's, in px
  double lines = 1;     // px
  int shadow = 100;     // per cent
  std::string shadow_kind;  // hard: a copy of the shape, set off from it
  std::string spacing;
  bool caps = false;  // names in capitals
  // Beside a space's name, whichever size it has (LOAF-597).
  bool number = false;  // its place, "1 of 3"
  bool icon = true;     // its icon
  std::string icon_lines;  // how thick Loafer's own icons are drawn
  std::string pattern;  // of the background: loafer/shell/space_pattern.h

  // None: each space has its own colours, as in Loafer's.
  std::vector<ThemeLook> looks;
};

// A font a theme can use: one of Loafer's own files (loafer_fonts.css), and
// how to draw it, as faces of one size aren't equally large.
struct ThemeFont {
  std::string_view id;
  std::string_view family;     // quoted, for CSS
  std::string_view fallbacks;  // the rest of its font-family stack
  double text_scale = 1;       // Loafer's text sizes, in it
  // Names and headings in it.
  double heading_scale = 1;
  int heading_weight = 700;
  bool heading_italic = false;
};
// Null for an id Loafer has no font for, and for "".
const ThemeFont* FindThemeFont(std::string_view id);
// All of them, for the pages.
base::ListValue ThemeFontsToValue();

inline constexpr char kThemeLoafer[] = "loafer";
inline constexpr char kThemeOxford[] = "oxford";
// Oxford's second look. A space in it used to be saved as "oxford_gold",
// which is still written for a Loafer from before looks had names.
inline constexpr char kLookOxfordGold[] = "oxford-gold";

// Every theme this Loafer has, Loafer's own first, then the ones it came with,
// then the person's own (LOAF-592).
const std::vector<raw_ptr<const Theme>>& Themes();
// The person's own: made in Settings, added from a file, or from another of
// their devices. chrome/browser/ui/loafer/shell/own_themes.h keeps them and
// says when they change; nothing else calls SetOwnThemes().
const std::vector<raw_ptr<const Theme>>& OwnThemes();
// Replaces them. One that is as it was stays the same object, so what it's
// worn by has nothing to do; one changed or gone is kept until Loafer quits,
// as windows hold pointers to its looks. A theme with a built-in's id is left
// out.
void SetOwnThemes(std::vector<Theme> themes);
bool IsBuiltInTheme(std::string_view id);
// Null for one it doesn't have.
const Theme* FindTheme(std::string_view id);
// By a look's id, or what a space in a theme without looks has as its text
// choice, "<theme>:<auto, light or dark>" (OwnColorsText()): that theme's one
// look, with own_colors set.
const ThemeLook* FindThemeLook(std::string_view text);
// The theme |look|, one FindThemeLook() found or a copy, is of. Null once that
// theme is gone.
const Theme* ThemeOfLook(const ThemeLook* look);

// The text choice of a space in its own colours in |theme|, which has no
// looks; |mode| is "auto", "light" or "dark". The mode of one, or |text|.
std::string OwnColorsText(std::string_view theme, std::string_view mode);
std::string_view TextMode(std::string_view text);
// |look| as it is on a space from |from| to |to|: itself, or, with own_colors,
// its colours worked out from the space's, as themeShades() in
// loafer_space_colors.ts does.
ThemeLook LookOn(const ThemeLook& look,
                 SkColor from,
                 std::optional<SkColor> to,
                 bool dark_text);
// The text that reads best on |accent|: near black, or white.
SkColor ThemeOnAccent(SkColor accent);

// The look a space in |theme| that asks for |look| shows. The theme's first
// for a space that never chose, or chose in another theme, and for a theme
// without looks its one with own_colors. Null, Loafer's own look, for
// Loafer's, one this Loafer doesn't have, or a look of a built-in theme's it
// doesn't.
const ThemeLook* ShownThemeLook(std::string_view theme, std::string_view look);

// Whether |id| could be a theme's or a look's, one this Loafer has or not:
// what may be kept and passed on.
bool IsThemeId(std::string_view id);

// The look a space or a window was saved with: |look| by name, and
// |oxford_gold| beside it. One saved by a Loafer from before looks had names
// has only the second, or, where that Loafer changed one saved since, a
// second that disagrees: it is the newer of the two then.
std::string SavedLookName(const std::string* look, bool oxford_gold);

// Reads a theme from its JSON. Strict, as it will read files from anyone: the
// types, the colours, the limits on lengths, numbers and how many looks. What
// it doesn't know is left out and never passed on, so a file can't carry code,
// addresses or fonts; a choice it doesn't know (a newer Loafer's) is
// Loafer's. Otherwise what is wrong with it, in words. |unknown|: which parts
// and values had such a choice, by their names here; "other" for a part or a
// value there is none of here. Nothing of the file's own words.
base::expected<Theme, std::string> ParseTheme(
    std::string_view json,
    std::vector<std::string>* unknown = nullptr);
// The same shape back, whole.
base::DictValue ThemeToValue(const Theme& theme);

// "#rrggbb".
std::string ThemeColorHex(SkColor color);

// A look's number, from 1, for the window's colour key
// (loafer_space_color_mixer.h), and the look with a number, or null. The
// built-in ones have theirs from the start; an own theme's look (LOAF-592)
// gets one the first time a window shows it, 0 once there are none left: that
// window's native menus are then Loafer's own shades. An edited look is a new
// one with a new number, so nothing drawn in the old one is ever taken for it.
inline constexpr int kThemeLookSlots = 41;
int ThemeLookSlot(const ThemeLook* look);
const ThemeLook* ThemeLookAt(int slot);
// Whether the numbers are nearly used up by looks that are no more. After
// every window has been told of a change, FreeThemeLookSlots() then takes
// those back; the colours made for them must be thrown away at once.
bool ThemeLookSlotsLow();
void FreeThemeLookSlots();

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_COLOR_LOAFER_THEMES_H_
