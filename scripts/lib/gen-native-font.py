#!/usr/bin/env python3
"""The interface font in native views, never exposed to web pages (LOAF-330).

  gen-native-font.py <chromium work tree>

LOAF-326 put Loafer's pages and Chromium's WebUI in the font Settings > Look
and feel > Text picks (Open Sans by default); native menus, dialogs, bubbles
and tooltips kept the desktop's. Registering the bundled faces with
fontconfig would reach them, but web pages' renderers ask the browser for
fonts through that same global fontconfig (FontServiceApp), so any site
could tell the faces are installed: a fingerprint. Instead:

  - ui/gfx keeps Loafer's typefaces, decoded by chrome/ from the woff2 files
    in chrome://resources (loafer::shell::StartNativeUiFont, ui_font.cc):
    PlatformFontSkia::SetLoaferUiFont. The default font takes the chosen
    family at the desktop's size, and the family asked for by name --
    PlatformFontSkia's CreateSkTypeface (fonts and their derived weights)
    and RenderTextHarfBuzz's CreateSkiaTypeface (each run's rematch) -- is
    made from those typefaces, at the weight asked for along the variable
    weight axis. In the browser process only; fontconfig never sees them.
  - The files are split by alphabet, as the web pages load them: Linux's
    font fallback (GetFallbackFont, linux/gen-native-font.py in
    patches/30-linux) looks in Loafer's other alphabets first, then
    fontconfig, so Cyrillic and Greek stay in the face.
  - A change reloads the default font; what keeps fonts of its own is
    measured again: the menus' MenuConfig and the dialogs' line heights
    (ChromeTypographyProvider, whose statics upstream already notes should
    follow ReloadFonts).
  - UI DevTools shows the face a label or menu item really draws its text
    in, read from the typeface, under a "Loafer" group (verify-ui-font.mjs).
  - ChromeBrowserMainParts starts it before the first window and stops it
    before Local State goes; chrome/browser/ui/BUILD.gn gets ui_font.cc and
    Chromium's woff2 decoder.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit(f"gen-native-font: anchor for '{what}' found {src.count(old)} times in {path}, want {count}")
    open(path, "w", encoding="utf-8").write(src.replace(old, new))


def main():
    root = sys.argv[1]

    # 1. ui/gfx: Loafer's typefaces, by family name.
    pfs_h = root + "/ui/gfx/platform_font_skia.h"
    edit(pfs_h,
         '#include <memory>\n'
         '#include <string>\n',
         '#include <memory>\n'
         '#include <string>\n'
         '#include <string_view>\n'
         '#include <vector>\n',
         "platform_font_skia.h: includes")
    edit(pfs_h,
         '  static void SetDefaultFontDescription(const std::string& font_description);\n',
         '  static void SetDefaultFontDescription(const std::string& font_description);\n'
         '\n'
         '  // Loafer (LOAF-330): the interface font Settings picks, in native views\n'
         '  // too, and never registered with fontconfig -- web pages\' renderers ask\n'
         '  // for fonts through the global fontconfig, so a registered face is one\n'
         '  // any site could detect. chrome/ decodes Loafer\'s own files and hands\n'
         '  // them in, one face per alphabet, the Latin one first; |family| is then\n'
         '  // the default font\'s family (at the desktop\'s size) and, asked for by\n'
         '  // name, is made from them -- in this process only. An empty |family| or\n'
         '  // no |faces| leaves the desktop\'s font. Reloads the default font;\n'
         '  // chrome/ then reloads ResourceBundle\'s.\n'
         '  static void SetLoaferUiFont(const std::string& family,\n'
         '                              std::vector<sk_sp<SkTypeface>> faces);\n'
         '  // |family|\'s face at |style|\'s weight when it\'s Loafer\'s and upright;\n'
         '  // null otherwise (an italic is the system\'s).\n'
         '  static sk_sp<SkTypeface> LoaferUiTypeface(const std::string& family,\n'
         '                                            SkFontStyle style);\n'
         '  // For font fallback: the first of Loafer\'s faces for |family| that has\n'
         '  // every character of |text|, at |weight|; null when none has.\n'
         '  static sk_sp<SkTypeface> LoaferUiFallbackTypeface(\n'
         '      const std::string& family,\n'
         '      int weight,\n'
         '      std::u16string_view text);\n'
         '  // Counts the changes, for what measures fonts once and keeps them.\n'
         '  static int LoaferUiFontGeneration();\n'
         '  // The family set, empty for the desktop\'s font: for what takes a\n'
         '  // font of its own rather than the default\'s (Windows\' menus, LOAF-476).\n'
         '  static std::string LoaferUiFamily();\n',
         "platform_font_skia.h: SetLoaferUiFont")

    pfs = root + "/ui/gfx/platform_font_skia.cc"
    edit(pfs,
         '#include "base/logging.h"\n'
         '#include "base/no_destructor.h"\n',
         '#include "base/containers/span.h"\n'
         '#include "base/i18n/char_iterator.h"\n'
         '#include "base/logging.h"\n'
         '#include "base/no_destructor.h"\n'
         '#include "base/synchronization/lock.h"\n',
         "platform_font_skia.cc: base includes")
    edit(pfs,
         '#include "third_party/skia/include/core/SkFont.h"\n',
         '#include "third_party/icu/source/common/unicode/uchar.h"\n'
         '#include "third_party/skia/include/core/SkFont.h"\n'
         '#include "third_party/skia/include/core/SkFontArguments.h"\n'
         '#include "third_party/skia/include/core/SkFontParameters.h"\n',
         "platform_font_skia.cc: skia includes")
    edit(pfs,
         '#include <algorithm>\n'
         '#include <string>\n',
         '#include <algorithm>\n'
         '#include <array>\n'
         '#include <map>\n'
         '#include <string>\n'
         '#include <utility>\n',
         "platform_font_skia.cc: std includes")
    edit(pfs,
         '// Creates a SkTypeface for the passed-in Font::FontStyle and family. If a\n',
         '// Loafer (LOAF-330): see PlatformFontSkia::SetLoaferUiFont.\n'
         'struct LoaferUiFont {\n'
         '  base::Lock lock;\n'
         '  std::string family;\n'
         '  std::vector<sk_sp<SkTypeface>> faces;\n'
         '  // Each face at each weight asked for, made once: a typeface\'s id keys\n'
         '  // the glyph caches and RenderText\'s fonts already tried.\n'
         '  std::map<std::pair<size_t, int>, sk_sp<SkTypeface>> weighted;\n'
         '  int generation = 0;\n'
         '};\n'
         '\n'
         'LoaferUiFont& GetLoaferUiFont() {\n'
         '  static base::NoDestructor<LoaferUiFont> font;\n'
         '  return *font;\n'
         '}\n'
         '\n'
         '// |font|.faces[index] at |weight| along its weight axis, within the\n'
         '// axis\' range; the face itself if it has none. |font|.lock held.\n'
         'sk_sp<SkTypeface> LoaferWeighted(LoaferUiFont& font, size_t index, int weight) {\n'
         '  sk_sp<SkTypeface>& made = font.weighted[{index, weight}];\n'
         '  if (made) {\n'
         '    return made;\n'
         '  }\n'
         '  const sk_sp<SkTypeface>& face = font.faces[index];\n'
         '  made = face;\n'
         '  std::array<SkFontParameters::Variation::Axis, 8> axes;\n'
         '  const int count = face->getVariationDesignParameters(axes);\n'
         '  const size_t used = static_cast<size_t>(\n'
         '      std::clamp(count, 0, static_cast<int>(axes.size())));\n'
         '  for (const auto& axis : base::span(axes).first(used)) {\n'
         '    if (axis.tag != SkFontArguments::VariationPosition::Coordinate::wght) {\n'
         '      continue;\n'
         '    }\n'
         '    const SkFontArguments::VariationPosition::Coordinate wght = {\n'
         '        axis.tag,\n'
         '        std::clamp(static_cast<float>(weight), axis.min, axis.max)};\n'
         '    SkFontArguments args;\n'
         '    args.setVariationDesignPosition({&wght, 1});\n'
         '    if (sk_sp<SkTypeface> clone = face->makeClone(args)) {\n'
         '      made = std::move(clone);\n'
         '    }\n'
         '  }\n'
         '  return made;\n'
         '}\n'
         '\n'
         '// Creates a SkTypeface for the passed-in Font::FontStyle and family. If a\n',
         "platform_font_skia.cc: Loafer's typefaces")
    edit(pfs,
         '  sk_sp<SkTypeface> typeface;\n'
         '  {\n'
         '    TRACE_EVENT1(TRACE_DISABLED_BY_DEFAULT("fonts"),\n'
         '                 "skia::MakeTypefaceFromName", "family", *family);\n',
         '  // Loafer (LOAF-330): the interface font, from Loafer\'s own files.\n'
         '  if (sk_sp<SkTypeface> loafer =\n'
         '          PlatformFontSkia::LoaferUiTypeface(*family, sk_style)) {\n'
         '    *out_success = true;\n'
         '    return loafer;\n'
         '  }\n'
         '  sk_sp<SkTypeface> typeface;\n'
         '  {\n'
         '    TRACE_EVENT1(TRACE_DISABLED_BY_DEFAULT("fonts"),\n'
         '                 "skia::MakeTypefaceFromName", "family", *family);\n',
         "platform_font_skia.cc: CreateSkTypeface")
    edit(pfs,
         '  bool success = false;\n'
         '  sk_sp<SkTypeface> typeface =\n'
         '      CreateSkTypeface(style & Font::ITALIC, weight, &family, &success);\n'
         '\n'
         '  // It\'s possible that the Skia interface is not longer able to proxy queries\n',
         '  // Loafer (LOAF-330): the interface font Settings picks, at the\n'
         '  // desktop\'s size.\n'
         '  {\n'
         '    LoaferUiFont& loafer = GetLoaferUiFont();\n'
         '    base::AutoLock lock(loafer.lock);\n'
         '    if (!loafer.family.empty()) {\n'
         '      family = loafer.family;\n'
         '    }\n'
         '  }\n'
         '\n'
         '  bool success = false;\n'
         '  sk_sp<SkTypeface> typeface =\n'
         '      CreateSkTypeface(style & Font::ITALIC, weight, &family, &success);\n'
         '\n'
         '  // It\'s possible that the Skia interface is not longer able to proxy queries\n',
         "platform_font_skia.cc: the default font's family")
    edit(pfs,
         '// static\n'
         'void PlatformFontSkia::SetDefaultFontDescription(\n',
         '// static\n'
         'void PlatformFontSkia::SetLoaferUiFont(const std::string& family,\n'
         '                                       std::vector<sk_sp<SkTypeface>> faces) {\n'
         '  {\n'
         '    LoaferUiFont& font = GetLoaferUiFont();\n'
         '    base::AutoLock lock(font.lock);\n'
         '    font.family = faces.empty() ? std::string() : family;\n'
         '    font.faces = std::move(faces);\n'
         '    font.weighted.clear();\n'
         '    ++font.generation;\n'
         '  }\n'
         '  ReloadDefaultFont();\n'
         '}\n'
         '\n'
         '// static\n'
         'sk_sp<SkTypeface> PlatformFontSkia::LoaferUiTypeface(const std::string& family,\n'
         '                                                     SkFontStyle style) {\n'
         '  LoaferUiFont& font = GetLoaferUiFont();\n'
         '  base::AutoLock lock(font.lock);\n'
         '  if (font.family.empty() || family != font.family ||\n'
         '      style.slant() != SkFontStyle::kUpright_Slant) {\n'
         '    return nullptr;\n'
         '  }\n'
         '  return LoaferWeighted(font, 0, style.weight());\n'
         '}\n'
         '\n'
         '// static\n'
         'sk_sp<SkTypeface> PlatformFontSkia::LoaferUiFallbackTypeface(\n'
         '    const std::string& family,\n'
         '    int weight,\n'
         '    std::u16string_view text) {\n'
         '  LoaferUiFont& font = GetLoaferUiFont();\n'
         '  base::AutoLock lock(font.lock);\n'
         '  if (font.family.empty() || family != font.family || text.empty()) {\n'
         '    return nullptr;\n'
         '  }\n'
         '  for (size_t i = 0; i < font.faces.size(); ++i) {\n'
         '    bool all = true;\n'
         '    for (base::i18n::UTF16CharIterator it(text); all && !it.end();\n'
         '         it.Advance()) {\n'
         '      const UChar32 c = it.get();\n'
         '      all = u_hasBinaryProperty(c, UCHAR_DEFAULT_IGNORABLE_CODE_POINT) ||\n'
         '            font.faces[i]->unicharToGlyph(c) != 0;\n'
         '    }\n'
         '    if (all) {\n'
         '      return LoaferWeighted(\n'
         '          font, i, weight > 0 ? weight : static_cast<int>(Font::Weight::NORMAL));\n'
         '    }\n'
         '  }\n'
         '  return nullptr;\n'
         '}\n'
         '\n'
         '// static\n'
         'int PlatformFontSkia::LoaferUiFontGeneration() {\n'
         '  LoaferUiFont& font = GetLoaferUiFont();\n'
         '  base::AutoLock lock(font.lock);\n'
         '  return font.generation;\n'
         '}\n'
         '\n'
         '// static\n'
         'std::string PlatformFontSkia::LoaferUiFamily() {\n'
         '  LoaferUiFont& font = GetLoaferUiFont();\n'
         '  base::AutoLock lock(font.lock);\n'
         '  return font.family;\n'
         '}\n'
         '\n'
         '// static\n'
         'void PlatformFontSkia::SetDefaultFontDescription(\n',
         "platform_font_skia.cc: SetLoaferUiFont")

    rth = root + "/ui/gfx/render_text_harfbuzz.cc"
    edit(rth,
         '#include "ui/gfx/text_utils.h"\n',
         '#include "ui/gfx/text_utils.h"\n'
         '\n'
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '#include "ui/gfx/platform_font_skia.h"\n'
         '#endif\n',
         "render_text_harfbuzz.cc: include")
    edit(rth,
         '  return skia::MakeTypefaceFromName(font.GetFontName().c_str(), skia_style);\n',
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '  // Loafer (LOAF-330): the interface font, from Loafer\'s own files.\n'
         '  if (sk_sp<SkTypeface> loafer =\n'
         '          PlatformFontSkia::LoaferUiTypeface(font.GetFontName(), skia_style)) {\n'
         '    return loafer;\n'
         '  }\n'
         '#endif\n'
         '  return skia::MakeTypefaceFromName(font.GetFontName().c_str(), skia_style);\n',
         "render_text_harfbuzz.cc: CreateSkiaTypeface")

    # 2. What keeps fonts of its own, measured again on a change.
    menu = root + "/ui/views/controls/menu/menu_config.cc"
    edit(menu,
         '#include "ui/views/style/typography_provider.h"\n',
         '#include "ui/views/style/typography_provider.h"\n'
         '\n'
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '#include "ui/gfx/platform_font_skia.h"\n'
         '#endif\n',
         "menu_config.cc: include")
    edit(menu,
         '  static base::NoDestructor<MenuConfig> instance;\n'
         '  return *instance;\n',
         '  static base::NoDestructor<MenuConfig> instance;\n'
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '  // Loafer (LOAF-330): the menus\' fonts are kept here; when the interface\n'
         '  // font changes, they\'re the new one\'s.\n'
         '  static int generation = gfx::PlatformFontSkia::LoaferUiFontGeneration();\n'
         '  if (generation != gfx::PlatformFontSkia::LoaferUiFontGeneration()) {\n'
         '    generation = gfx::PlatformFontSkia::LoaferUiFontGeneration();\n'
         '    instance->InitCommon();\n'
         '    instance->InitPlatform();\n'
         '  }\n'
         '#endif\n'
         '  return *instance;\n',
         "menu_config.cc: instance()")

    typo = root + "/chrome/browser/ui/views/chrome_typography_provider.cc"
    edit(typo,
         '#include "ui/gfx/platform_font.h"\n',
         '#include "ui/gfx/platform_font.h"\n'
         '\n'
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '#include "ui/gfx/platform_font_skia.h"\n'
         '#endif\n',
         "chrome_typography_provider.cc: include")
    edit(typo,
         '  static const int title_height =\n'
         '      GetFont(views::style::CONTEXT_DIALOG_TITLE, kTemplateStyle).GetHeight() -\n'
         '      kTitlePlatformHeight + kTitleHeight;\n'
         '  static const int body_large_height =\n'
         '      GetFont(views::style::CONTEXT_DIALOG_BODY_TEXT, kTemplateStyle)\n'
         '          .GetHeight() -\n'
         '      kBodyTextLargePlatformHeight + kBodyHeight;\n'
         '  static const int control_height =\n'
         '      GetFont(CONTEXT_DIALOG_BODY_TEXT_SMALL, kTemplateStyle).GetHeight() -\n'
         '      kBodyTextSmallPlatformHeight + kControlHeight;\n'
         '  static const int default_height =\n'
         '      GetFont(CONTEXT_DIALOG_BODY_TEXT_SMALL, kTemplateStyle).GetHeight() -\n'
         '      kBodyTextSmallPlatformHeight + kBodyHeight;\n',
         '  // Loafer (LOAF-330): measured again when the interface font changes.\n'
         '  static int measured_for = -1;\n'
         '  static int title_height, body_large_height, control_height, default_height;\n'
         '#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)\n'
         '  const int generation = gfx::PlatformFontSkia::LoaferUiFontGeneration();\n'
         '#else\n'
         '  const int generation = 0;\n'
         '#endif\n'
         '  if (measured_for != generation) {\n'
         '    measured_for = generation;\n'
         '    title_height =\n'
         '        GetFont(views::style::CONTEXT_DIALOG_TITLE, kTemplateStyle).GetHeight() -\n'
         '        kTitlePlatformHeight + kTitleHeight;\n'
         '    body_large_height =\n'
         '        GetFont(views::style::CONTEXT_DIALOG_BODY_TEXT, kTemplateStyle)\n'
         '            .GetHeight() -\n'
         '        kBodyTextLargePlatformHeight + kBodyHeight;\n'
         '    control_height =\n'
         '        GetFont(CONTEXT_DIALOG_BODY_TEXT_SMALL, kTemplateStyle).GetHeight() -\n'
         '        kBodyTextSmallPlatformHeight + kControlHeight;\n'
         '    default_height =\n'
         '        GetFont(CONTEXT_DIALOG_BODY_TEXT_SMALL, kTemplateStyle).GetHeight() -\n'
         '        kBodyTextSmallPlatformHeight + kBodyHeight;\n'
         '  }\n',
         "chrome_typography_provider.cc: line heights")

    # 3. UI DevTools: the face a label or menu item draws in.
    ve = root + "/components/ui_devtools/views/view_element.cc"
    edit(ve,
         '#include "ui/views/controls/textfield/textfield.h"\n',
         '#include "ui/views/controls/label.h"\n'
         '#include "ui/views/controls/menu/menu_config.h"\n'
         '#include "ui/views/controls/menu/menu_controller.h"\n'
         '#include "ui/views/controls/menu/menu_item_view.h"\n'
         '#include "ui/views/controls/textfield/textfield.h"\n'
         '#include "third_party/skia/include/core/SkString.h"\n'
         '#include "third_party/skia/include/core/SkTypeface.h"\n'
         '#include "ui/gfx/font_list.h"\n'
         '#include "ui/gfx/platform_font.h"\n',
         "view_element.cc: includes")
    edit(ve,
         '    groups.emplace_back("Background", instance_getter, bg_props, custom_setter,\n'
         '                        base::BindRepeating(\n'
         '                            [](views::View* v) {\n'
         '                              if (v) {\n'
         '                                v->SchedulePaint();\n'
         '                              }\n'
         '                            },\n'
         '                            view_.get()));\n'
         '  }\n'
         '\n'
         '  return groups;\n',
         '    groups.emplace_back("Background", instance_getter, bg_props, custom_setter,\n'
         '                        base::BindRepeating(\n'
         '                            [](views::View* v) {\n'
         '                              if (v) {\n'
         '                                v->SchedulePaint();\n'
         '                              }\n'
         '                            },\n'
         '                            view_.get()));\n'
         '  }\n'
         '\n'
         '  // 5. Loafer (LOAF-330): the face a label or a menu item draws its text\n'
         '  //    in, read from the typeface itself (its file\'s family), beside the\n'
         '  //    family asked for -- the menu\'s as MenuItemView::GetFontList() picks\n'
         '  //    it, its delegate\'s own aside. verify-ui-font.mjs reads it.\n'
         '  std::optional<gfx::FontList> fonts;\n'
         '  if (auto* label = views::AsViewClass<views::Label>(view_)) {\n'
         '    fonts = label->font_list();\n'
         '  } else if (auto* item = views::AsViewClass<views::MenuItemView>(view_)) {\n'
         '    const views::MenuController* controller = item->GetMenuController();\n'
         '    fonts = controller && controller->IsContextMenu()\n'
         '                ? views::MenuConfig::instance().context_menu_font_list\n'
         '                : views::MenuConfig::instance().font_list;\n'
         '  }\n'
         '  if (fonts) {\n'
         '    const gfx::Font& font = fonts->GetPrimaryFont();\n'
         '    SkString face;\n'
         '    if (sk_sp<SkTypeface> typeface =\n'
         '            font.platform_font()->GetNativeSkTypeface()) {\n'
         '      typeface->getFamilyName(&face);\n'
         '    }\n'
         '    std::vector<UIElement::UIProperty> font_props;\n'
         '    font_props.emplace_back("face", std::string(face.c_str()));\n'
         '    font_props.emplace_back("family", font.GetFontName());\n'
         '    font_props.emplace_back("size", base::NumberToString(font.GetFontSize()));\n'
         '    groups.emplace_back("Loafer", font_props);\n'
         '  }\n'
         '\n'
         '  return groups;\n',
         "view_element.cc: the Loafer group")
    edit(ve,
         '#include "base/strings/strcat.h"\n',
         '#include "base/strings/strcat.h"\n'
         '#include "base/strings/string_number_conversions.h"\n',
         "view_element.cc: string_number_conversions")
    edit(ve, '#include <algorithm>\n', '#include <algorithm>\n#include <optional>\n',
         "view_element.cc: <optional>")

    # 4. Started before the first window, stopped before Local State goes.
    main_cc = root + "/chrome/browser/chrome_browser_main.cc"
    edit(main_cc,
         '#include "chrome/browser/ui/javascript_dialogs/chrome_javascript_app_modal_dialog_view_factory.h"\n',
         '#include "chrome/browser/ui/javascript_dialogs/chrome_javascript_app_modal_dialog_view_factory.h"\n'
         '#include "chrome/browser/ui/loafer/shell/ui_font.h"\n',
         "chrome_browser_main.cc: include")
    edit(main_cc,
         '  for (auto& chrome_extra_part : chrome_extra_parts_) {\n'
         '    chrome_extra_part->PreProfileInit();\n'
         '  }\n',
         '  for (auto& chrome_extra_part : chrome_extra_parts_) {\n'
         '    chrome_extra_part->PreProfileInit();\n'
         '  }\n'
         '\n'
         '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n'
         '  // Loafer (LOAF-330): native views in the interface font Settings picks,\n'
         '  // from before the first window, following it.\n'
         '  loafer::shell::StartNativeUiFont();\n'
         '#endif\n',
         "chrome_browser_main.cc: PreProfileInit")
    edit(main_cc,
         '  // Shutdown the UpgradeDetector here before `ChromeBrowserMainPartsAsh`\n',
         '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n'
         '  // Loafer (LOAF-330): no longer following Settings\' font, before Local\n'
         '  // State goes.\n'
         '  loafer::shell::StopNativeUiFont();\n'
         '#endif\n'
         '\n'
         '  // Shutdown the UpgradeDetector here before `ChromeBrowserMainPartsAsh`\n',
         "chrome_browser_main.cc: PostMainMessageLoopRun")

    # 5. The build: ui_font.cc beside Loafer's other files, and the woff2
    #    decoder. M157 dissolved chrome/browser/ui's "ui" target; they are in
    #    //chrome/browser:core now, as gen-shell.py's are.
    browser_build = root + "/chrome/browser/BUILD.gn"
    anchor = '      "repost_form_warning_controller.cc",\n'
    edit(browser_build, anchor,
         anchor +
         '      "ui/loafer/shell/ui_font.cc",\n'
         '      "ui/loafer/shell/ui_font.h",\n',
         "browser BUILD.gn: ui_font.cc")
    anchor = ('    deps += [\n      ":chrome_process_singleton",\n'
              '      ":repost_form_warning_controller",\n')
    edit(browser_build, anchor,
         '    # Loafer (LOAF-330): the interface font\'s files decoded for native\n'
         '    # views (loafer/shell/ui_font.cc).\n'
         '    deps += [ "//third_party/woff2:woff2_dec" ]\n' + anchor,
         "browser BUILD.gn: woff2_dec")


if __name__ == "__main__":
    main()
