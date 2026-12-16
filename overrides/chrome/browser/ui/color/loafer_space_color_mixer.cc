#include "chrome/browser/ui/color/loafer_space_color_mixer.h"

#include "build/build_config.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "ui/color/color_id.h"
#include "ui/color/color_mixer.h"
#include "ui/color/color_provider.h"
#include "ui/color/color_provider_manager.h"
#include "ui/color/color_recipe.h"
#include "ui/gfx/color_utils.h"

namespace {

// The sidebar's text colours and its rule for choosing (accentVars() and
// autoDarkText() in sidebar.ts): a colour lighter than this takes dark text.
constexpr SkColor kTextLight = SK_ColorWHITE;
constexpr SkColor kTextDark = SkColorSetRGB(0x0E, 0x16, 0x21);
constexpr float kLightColour = 0.45f;

SkColor Over(SkColor top, float alpha, SkColor under) {
  return color_utils::AlphaBlend(top, under, alpha);
}

// LOAF-356, as nearWhite() in sidebar.ts: a white glow can't show on a
// space whose every channel is 240 or more. There the field, hover and
// pill are faint tints of the dark text instead -- the pill too, as a
// native menu has no shadow to lift a white one, as the sidebar's does.
bool NearWhite(SkColor c) {
  return SkColorGetR(c) >= 240 && SkColorGetG(c) >= 240 && SkColorGetB(c) >= 240;
}
struct Shades {
  SkColor field, pill, hover;
};
Shades GlowShades(SkColor space, bool light, SkColor under) {
  if (NearWhite(space)) {
    return {Over(kTextDark, 0.06f, under), Over(kTextDark, 0.09f, under),
            Over(kTextDark, 0.05f, under)};
  }
  return {Over(SK_ColorWHITE, light ? 0.34f : 0.08f, under),
          Over(SK_ColorWHITE, light ? 0.72f : 0.16f, under),
          Over(SK_ColorWHITE, light ? 0.26f : 0.07f, under)};
}

}  // namespace

std::optional<SkColor> LoaferSpaceColor(const ui::ColorProviderKey& key) {
  // Only a colour SpacesService set, marked in its alpha with the text
  // choice (or LoaferPageColorProvider(), with a page's mark). Any other user
  // colour -- the desktop's accent, which a window without a space (the
  // Settings window, a devtools window) inherits from the native theme --
  // keeps Chromium's own colours (LOAF-195).
  if (!LoaferSpaceDarkText(key)) {
    return std::nullopt;
  }
  return SkColorSetA(*key.user_color, SK_AlphaOPAQUE);
}

std::optional<bool> LoaferSpaceDarkText(const ui::ColorProviderKey& key) {
  if (!key.user_color) {
    return std::nullopt;
  }
  switch (SkColorGetA(*key.user_color)) {
    case kLoaferDarkTextAlpha:
    case kLoaferPageDarkTextAlpha:
    case kLoaferPageWindowDarkTextAlpha:
      return true;
    case kLoaferLightTextAlpha:
    case kLoaferPageLightTextAlpha:
    case kLoaferPageWindowLightTextAlpha:
      return false;
    default:
      return std::nullopt;
  }
}

bool LoaferIsPageKey(const ui::ColorProviderKey& key) {
  if (!key.user_color) {
    return false;
  }
  const SkAlpha a = SkColorGetA(*key.user_color);
  return a == kLoaferPageDarkTextAlpha || a == kLoaferPageLightTextAlpha ||
         a == kLoaferPageWindowDarkTextAlpha || a == kLoaferPageWindowLightTextAlpha;
}

namespace {
bool IsPageWindowKey(const ui::ColorProviderKey& key) {
  return key.user_color && (SkColorGetA(*key.user_color) == kLoaferPageWindowDarkTextAlpha ||
                            SkColorGetA(*key.user_color) == kLoaferPageWindowLightTextAlpha);
}
}  // namespace

const ui::ColorProvider* LoaferPageColorProvider(const ui::ColorProviderKey& key,
                                                 bool own_window) {
  const std::optional<bool> dark_text = LoaferSpaceDarkText(key);
  if (!dark_text || LoaferIsPageKey(key)) {
    return nullptr;
  }
  // The same key, its colour marked as a page's: AddLoaferSpaceColorMixer
  // then adds the page mixer instead of the window's.
  ui::ColorProviderKey page_key = key;
  const SkAlpha mark =
      own_window ? (*dark_text ? kLoaferPageWindowDarkTextAlpha : kLoaferPageWindowLightTextAlpha)
                 : (*dark_text ? kLoaferPageDarkTextAlpha : kLoaferPageLightTextAlpha);
  page_key.user_color = SkColorSetA(*key.user_color, mark);
  return ui::ColorProviderManager::Get().GetColorProviderFor(page_key);
}

namespace {

// A Chromium WebUI page in the space's colours (LOAF-253, LOAF-247's 3b),
// as Loafer's own Settings window is drawn: the page a slightly deeper
// shade of the space, so its card still stands out from the margin; text the
// sidebar's; lists and fields on the Settings window's light overlays; the
// main button and accents in the text colour, the space's colour on them.
// Material's system colours are set, and Chromium's own recipes for
// buttons, links, toggles and the rest derive from them.
void AddLoaferPageMixer(ui::ColorProvider* provider,
                        SkColor bg,
                        bool light,
                        bool own_window) {
  const SkColor on = light ? kTextDark : kTextLight;
  const SkColor page = own_window ? bg : Over(SK_ColorBLACK, 0.07f, bg);
  // settings.css's --text-dim, --field, --pill, --hover and --line, over
  // the page; for a dark-text space the sidebar's lighter overlays.
  const SkColor dim = Over(on, 0.70f, page);
  const auto [field, pill, hover] = GlowShades(page, light, page);
  const SkColor line = light ? Over(SK_ColorBLACK, 0.14f, page)
                             : Over(SK_ColorWHITE, 0.14f, page);
  const SkColor focus = Over(on, 0.60f, page);
  // Material's dark and light error tones, whichever reads on the page.
  const SkColor error = light ? SkColorSetRGB(0xB3, 0x26, 0x1E)
                              : SkColorSetRGB(0xFF, 0xB4, 0xAB);

  ui::ColorMixer& mixer = provider->AddMixer();
  for (ui::ColorId id :
       {ui::kColorSysSurface, ui::kColorSysSurface1, ui::kColorSysSurface2,
        ui::kColorSysBaseContainer, ui::kColorSysHeader, ui::kColorSysHeaderInactive,
        ui::kColorSysHeaderContainer, ui::kColorSysHeaderContainerInactive,
        ui::kColorSysOnPrimary, ui::kColorSysOnSecondary, ui::kColorSysOnTertiary}) {
    mixer[id] = {page};
  }
  // What sits on the page: sections, cards, fields, menus.
  for (ui::ColorId id :
       {ui::kColorSysBase, ui::kColorSysBaseContainerElevated, ui::kColorSysSurface3,
        ui::kColorSysSurface4, ui::kColorSysSurface5, ui::kColorSysSurfaceVariant,
        ui::kColorSysSurfaceSection, ui::kColorSysBaseContainerOnSurface,
        ui::kColorSysNeutralContainer, ui::kColorSysBaseTonalContainer,
        ui::kColorSysOmniboxContainer}) {
    mixer[id] = {field};
  }
  for (ui::ColorId id :
       {ui::kColorSysOnSurface, ui::kColorSysOnSurfacePrimary, ui::kColorSysPrimary,
        ui::kColorSysSecondary, ui::kColorSysTertiary, ui::kColorSysOnPrimaryContainer,
        ui::kColorSysOnSecondaryContainer, ui::kColorSysOnTertiaryContainer,
        ui::kColorSysOnTonalContainer, ui::kColorSysOnBaseTonalContainer,
        ui::kColorSysOnHeaderPrimary, ui::kColorSysStateOnTextHighlight}) {
    mixer[id] = {on};
  }
  for (ui::ColorId id :
       {ui::kColorSysOnSurfaceSecondary, ui::kColorSysOnSurfaceSubtle,
        ui::kColorSysOnSurfaceVariant, ui::kColorSysOnSurfacePrimaryInactive,
        ui::kColorSysOnHeaderPrimaryInactive}) {
    mixer[id] = {dim};
  }
  for (ui::ColorId id :
       {ui::kColorSysTonalContainer, ui::kColorSysPrimaryContainer,
        ui::kColorSysSecondaryContainer, ui::kColorSysTertiaryContainer,
        ui::kColorSysStateHeaderSelect}) {
    mixer[id] = {pill};
  }
  for (ui::ColorId id :
       {ui::kColorSysOutline, ui::kColorSysNeutralOutline, ui::kColorSysTonalOutline,
        ui::kColorSysDivider, ui::kColorSysOnHeaderDivider,
        ui::kColorSysOnHeaderDividerInactive}) {
    mixer[id] = {line};
  }
  mixer[ui::kColorSysStateHeaderHover] = {hover};
  mixer[ui::kColorSysStateFocusRing] = {focus};
  mixer[ui::kColorSysStateTextHighlight] = {Over(on, 0.30f, page)};
  mixer[ui::kColorSysError] = {error};
}

}  // namespace

void AddLoaferSpaceColorMixer(ui::ColorProvider* provider,
                              const ui::ColorProviderKey& key) {
  const std::optional<SkColor> space = LoaferSpaceColor(key);
  if (!space) {
    return;
  }
  if (LoaferIsPageKey(key)) {
    AddLoaferPageMixer(provider, *space, *LoaferSpaceDarkText(key),
                       IsPageWindowKey(key));
    return;
  }
  // The sidebar's menu surfaces (sidebar.ts, accentVars()), laid over the
  // space colour as the page lays them. The window's colour mode is left as
  // it is: web pages' prefers-color-scheme follows it, and a dark space
  // mustn't turn every page dark.
  const SkColor bg = *space;
  // The sidebar's text: the space's own choice when SpacesService marked it,
  // else the sidebar's "auto" rule on this colour.
  const bool light = LoaferSpaceDarkText(key).value_or(
      color_utils::GetRelativeLuminance(bg) > kLightColour);
  const SkColor on = light ? kTextDark : kTextLight;
  // Text in bubbles, dialogs and bars: the sidebar's, as it is (LOAF-166,
  // Alec's choice). It used to be pushed until it read at 4.5:1 (LOAF-131),
  // which turned white on a mid blue near-black beside a white-text
  // sidebar; the labels' own push to 4.5:1 is off in a space-coloured
  // window too (ui/views/controls/label.cc, gen-shell.py). The cost, taken
  // knowingly: a mid-tone space's popups read like its sidebar, about 3:1.
  const SkColor text = on;
  const SkColor dim = Over(on, 0.62f, bg);
  const SkColor text_dim = Over(text, 0.62f, bg);
  const SkColor disabled = Over(on, 0.38f, bg);
  const SkColor text_disabled = Over(text, 0.38f, bg);
  const SkColor raised = Over(on, 0.10f, bg);
  const auto [field, pill, hover] = GlowShades(bg, light, bg);
  const SkColor line = light ? Over(SK_ColorBLACK, 0.14f, bg)
                             : Over(SK_ColorWHITE, 0.14f, bg);

  ui::ColorMixer& mixer = provider->AddMixer();

  // The grip in a split's gap (LOAF-175): a selected row's colour, as the
  // sidebar's resize handle is. The empty window's shade was all but
  // invisible on a light space (Alec, 2026-09-28).
  mixer[kColorSidePanelHoverResizeAreaHandle] = {pill};

#if BUILDFLAG(IS_WIN)
  // Windows' caption buttons, over the space colour (LOAF-471): its text's
  // colour, dimmed in an inactive window, and hovered as a tint of it --
  // close too, never Windows' red (LOAF-481). High contrast keeps the
  // system's own colours.
  if (key.contrast_mode != ui::ColorProviderKey::ContrastMode::kHigh) {
    mixer[kColorCaptionButtonForegroundActive] = {on};
    mixer[kColorCaptionButtonForegroundInactive] = {dim};
    mixer[kColorCaptionButtonOnToolbar] = {on};
    mixer[kColorWindowControlButtonBackgroundActive] = {bg};
    mixer[kColorWindowControlButtonBackgroundInactive] = {bg};
  }
#endif

  // Menus: the page's right-click menu, "More…", a select's popup.
  mixer[ui::kColorMenuBackground] = {bg};
  mixer[ui::kColorMenuBorder] = {line};
  mixer[ui::kColorMenuSeparator] = {line};
  mixer[ui::kColorMenuItemForeground] = {on};
  mixer[ui::kColorMenuItemForegroundHighlighted] = {on};
  mixer[ui::kColorMenuItemForegroundSelected] = {on};
  mixer[ui::kColorMenuItemForegroundSecondary] = {dim};
  mixer[ui::kColorMenuItemForegroundDisabled] = {disabled};
  mixer[ui::kColorMenuItemBackgroundHighlighted] = {hover};
  mixer[ui::kColorMenuItemBackgroundSelected] = {pill};
  mixer[ui::kColorMenuSelectionBackground] = {hover};
  mixer[ui::kColorMenuIcon] = {on};
  mixer[ui::kColorMenuIconDisabled] = {disabled};
  mixer[ui::kColorMenuDropmarker] = {on};

  // Bubbles and dialogs: permission prompts, "Restore pages?", a page's
  // alert(), and the rest. Their text is labels.
  mixer[ui::kColorBubbleBackground] = {bg};
  mixer[ui::kColorBubbleBorder] = {line};
  mixer[ui::kColorBubbleFooterBackground] = {raised};
  mixer[ui::kColorBubbleFooterBorder] = {line};
  mixer[ui::kColorDialogBackground] = {bg};
  mixer[ui::kColorDialogForeground] = {text};
  mixer[ui::kColorLabelForeground] = {text};
  mixer[ui::kColorLabelForegroundSecondary] = {text_dim};
  mixer[ui::kColorLabelForegroundDisabled] = {text_disabled};
  mixer[ui::kColorLinkForeground] = {text};
  mixer[ui::kColorLinkForegroundDefault] = {text};
  mixer[ui::kColorFocusableBorderFocused] = {text_dim};
  mixer[ui::kColorIcon] = {text};
  mixer[ui::kColorIconDisabled] = {text_disabled};
  mixer[ui::kColorIconHovered] = {text};
  mixer[ui::kColorIconSecondary] = {text_dim};
  // A permission prompt's "Show notifications" line.
  mixer[kColorPermissionPromptRequestText] = {text};

  // The frame's own colour, which shows only where the window's rounded
  // edge meets what it frames: the space's, so no sliver of Chromium's dark
  // frame shade outlines a popup (LOAF-268).
  mixer[ui::kColorFrameActive] = {bg};
  mixer[ui::kColorFrameInactive] = {bg};

  // Buttons, as the space sheet's: the main one the text colour with the
  // space colour on it, the others a field.
  mixer[ui::kColorButtonBackground] = {field};
  mixer[ui::kColorButtonBackgroundPressed] = {hover};
  mixer[ui::kColorButtonHoverBackgroundText] = {hover};
  mixer[ui::kColorButtonBorder] = {field};
  mixer[ui::kColorButtonBorderDisabled] = {field};
  mixer[ui::kColorButtonForeground] = {text};
  mixer[ui::kColorButtonForegroundDisabled] = {text_disabled};
  mixer[ui::kColorButtonBackgroundProminent] = {text};
  mixer[ui::kColorButtonBackgroundProminentFocused] = {text};
  mixer[ui::kColorButtonBackgroundProminentDisabled] = {field};
  mixer[ui::kColorButtonForegroundProminent] = {bg};
  mixer[ui::kColorButtonBackgroundTonal] = {field};
  mixer[ui::kColorButtonBackgroundTonalFocused] = {hover};
  mixer[ui::kColorButtonBackgroundTonalDisabled] = {field};
  mixer[ui::kColorButtonForegroundTonal] = {text};

  // Fields in a bubble (a bookmark's name) and in the find bar.
  mixer[ui::kColorTextfieldBackground] = {field};
  mixer[ui::kColorTextfieldForeground] = {text};
  mixer[ui::kColorTextfieldForegroundPlaceholder] = {text_dim};
  mixer[ui::kColorTextfieldOutline] = {line};
  // Drop-down lists (a camera or microphone to choose, LOAF-198): Chromium's
  // are the desktop theme's surface, black in a dark one, under the space's
  // text.
  mixer[ui::kColorComboboxBackground] = {field};
  mixer[ui::kColorComboboxBackgroundDisabled] = {field};
  mixer[ui::kColorComboboxContainerOutline] = {line};
  mixer[ui::kColorComboboxInkDropHovered] = {hover};
  // The autofill drop-down: a datalist's options, saved addresses, cards and
  // passwords, and the password generation popup (LOAF-251). Its card is
  // kColorDropdownBackground, which only these popups use and Chromium makes
  // Material's light surface, under labels in the space's text colour: white
  // on white on a blue space. The space's menu colours instead, as a
  // select's popup has.
  mixer[ui::kColorDropdownBackground] = {bg};
  mixer[ui::kColorDropdownBackgroundSelected] = {hover};
  mixer[ui::kColorDropdownForeground] = {text};
  mixer[ui::kColorDropdownForegroundSelected] = {text};

  // The camera and microphone preview in a permission prompt, and the
  // screen-share picker (LOAF-198): their frames and wells are the desktop
  // theme's surfaces, which only these (and the hidden media controls) use.
  // A shade of the space instead.
  mixer[ui::kColorSysSurface4] = {raised};
  mixer[ui::kColorSysSurface2] = {raised};
  mixer[ui::kColorSysSurface5] = {field};
  // The screen-share picker's own: its list well and outline, the preview
  // box and a chosen source (tonal container), its description, and the
  // tabs across its top (the tabbed pane's). Used by little else: picture-
  // in-picture's buttons and a tab group bubble Loafer doesn't show.
  mixer[ui::kColorSysSurface1] = {field};
  mixer[ui::kColorSysNeutralOutline] = {line};
  mixer[ui::kColorSysTonalContainer] = {pill};
  mixer[ui::kColorSysOnTonalContainer] = {text};
  mixer[ui::kColorSysPrimaryContainer] = {text_dim};
  mixer[kColorDesktopMediaPickerDescriptionLabel] = {text_dim};
  mixer[ui::kColorTabForeground] = {text_dim};
  mixer[ui::kColorTabForegroundSelected] = {text};
  mixer[ui::kColorTabBorderSelected] = {text};
  mixer[ui::kColorTabContentSeparator] = {line};
  // Its list of tabs is a table, whose colours are only for tables.
  mixer[ui::kColorTableBackground] = {field};
  mixer[ui::kColorTableBackgroundAlternate] = {field};
  mixer[ui::kColorTableBackgroundSelectedFocused] = {pill};
  mixer[ui::kColorTableBackgroundSelectedUnfocused] = {pill};
  mixer[ui::kColorTableForeground] = {text};
  mixer[ui::kColorTableForegroundSelectedFocused] = {text};
  mixer[ui::kColorTableForegroundSelectedUnfocused] = {text};
  mixer[ui::kColorTableRowHighlight] = {hover};
  mixer[ui::kColorTableIconBackground] = {field};
  mixer[ui::kColorTableGroupingIndicator] = {line};
  mixer[ui::kColorTableHeaderBackground] = {field};
  mixer[ui::kColorTableHeaderForeground] = {text};
  mixer[ui::kColorTableHeaderSeparator] = {line};

  // Infobars and the find bar hold those buttons and fields, so they are
  // the space's too.
  mixer[kColorInfoBarBackground] = {bg};
  mixer[kColorInfoBarForeground] = {text};
  mixer[kColorInfoBarButtonIcon] = {text};
  mixer[kColorInfoBarButtonIconHovered] = {text};
  mixer[kColorInfoBarButtonIconDisabled] = {text_disabled};
  mixer[kColorInfoBarContentAreaSeparator] = {line};
  mixer[kColorFindBarBackground] = {bg};
  mixer[kColorFindBarForeground] = {text};
  mixer[kColorFindBarMatchCount] = {text_dim};
  mixer[kColorFindBarButtonIcon] = {text};
  mixer[kColorFindBarButtonIconHovered] = {text};
  mixer[kColorFindBarButtonIconDisabled] = {text_disabled};
  // What shows where a page hasn't drawn yet: the empty window's shade
  // (SpacesService::PlaceholderTintFor), its gradient's midpoint on a
  // gradient space. A private window's blank page, under its dark colour
  // scheme, ignores the base colour the empty page is tinted with until its
  // injected style lands, and this showed instead: Material's surface made
  // from the space's colour, from black a mauve, for the first frame
  // (LOAF-211).
  mixer[kColorWebContentsBackground] = {
      Over(SK_ColorWHITE, kLoaferEmptyPageLighten, bg)};
}
