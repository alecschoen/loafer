#include "chrome/browser/ui/loafer/shell/ui_font.h"

#include <algorithm>
#include <memory>
#include <string_view>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/string_util.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/prefs/pref_service.h"
#include "skia/ext/font_utils.h"
#include "third_party/skia/include/core/SkData.h"
#include "third_party/skia/include/core/SkFontMgr.h"
#include "third_party/skia/include/core/SkTypeface.h"
#include "third_party/woff2/include/woff2/decode.h"
#include "third_party/woff2/include/woff2/output.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/gfx/platform_font_skia.h"
#include "ui/webui/resources/grit/webui_resources.h"
#include "ui/webui/resources/grit/webui_resources_map.h"

namespace loafer::shell {

namespace {

// One @font-face of loafer_fonts.css: the family as the CSS writes it
// ("'Open Sans'"), its file's path in chrome://resources
// ("fonts/loafer/open-sans/latin.woff2"), and the rule itself.
struct FaceRule {
  std::string family;
  std::string path;
  std::string rule;
};

// |rule|'s value for |property| ("font-family:"), trimmed; empty if absent.
std::string Value(std::string_view rule, std::string_view property) {
  const size_t at = rule.find(property);
  if (at == std::string_view::npos) {
    return std::string();
  }
  const size_t start = at + property.size();
  const size_t end = rule.find(';', start);
  return std::string(base::TrimWhitespaceASCII(
      rule.substr(start, end == std::string_view::npos ? end : end - start),
      base::TRIM_ALL));
}

constexpr std::string_view kUrlStart = "url(//resources/";

// Every face of loafer_fonts.css, read once: the stylesheet Loafer's pages
// and Chromium's WebUI load the faces with, so the files and their
// alphabets are listed in one place.
const std::vector<FaceRule>& FaceRules() {
  static const base::NoDestructor<std::vector<FaceRule>> rules([] {
    std::vector<FaceRule> out;
    const std::string css =
        ui::ResourceBundle::GetSharedInstance().LoadDataResourceString(
            IDR_WEBUI_CSS_LOAFER_FONTS_CSS);
    size_t at = 0;
    while ((at = css.find("@font-face", at)) != std::string::npos) {
      const size_t end = css.find('}', at);
      if (end == std::string::npos) {
        break;
      }
      FaceRule face;
      face.rule = css.substr(at, end + 1 - at);
      face.family = Value(face.rule, "font-family:");
      const size_t url = face.rule.find(kUrlStart);
      const size_t url_end =
          url == std::string::npos ? url : face.rule.find(')', url);
      if (url_end != std::string::npos) {
        face.path = face.rule.substr(url + kUrlStart.size(),
                                     url_end - url - kUrlStart.size());
        out.push_back(std::move(face));
      }
      at = end;
    }
    return out;
  }());
  return *rules;
}

// A file of chrome://resources by its path; empty if there's none.
std::string LoadResource(std::string_view path) {
  for (const webui::ResourcePath& resource : kWebuiResources) {
    if (path == resource.path) {
      return ui::ResourceBundle::GetSharedInstance().LoadDataResourceString(
          resource.id);
    }
  }
  return std::string();
}

// The chosen face as the CSS writes it, "'Open Sans'"; empty for the
// system font.
std::string ChosenCssFamily() {
  return UiFontFamily();
}

// A woff2 file as a typeface, decoded here in the browser process: Skia's
// font manager reads TTF, not woff2. Null if it doesn't decode.
sk_sp<SkTypeface> Decode(const std::string& woff2) {
  const auto* data = reinterpret_cast<const uint8_t*>(woff2.data());
  std::string ttf(std::min(woff2::ComputeWOFF2FinalSize(data, woff2.size()),
                           woff2::kDefaultMaxSize),
                  '\0');
  woff2::WOFF2StringOut out(&ttf);
  if (woff2.empty() || !woff2::ConvertWOFF2ToTTF(data, woff2.size(), &out)) {
    return nullptr;
  }
  ttf.resize(out.Size());
  return skia::DefaultFontMgr()->makeFromData(
      SkData::MakeWithCopy(ttf.data(), ttf.size()));
}

// Native views take the chosen face: its files decoded, the Latin one
// first (what the family asked for by name is), handed to ui/gfx, and
// ResourceBundle's fonts made again from the new default.
void ApplyNativeUiFont() {
  const std::string css_family = ChosenCssFamily();
  std::vector<sk_sp<SkTypeface>> faces;
  if (!css_family.empty()) {
    for (const FaceRule& face : FaceRules()) {
      if (face.family != css_family) {
        continue;
      }
      sk_sp<SkTypeface> typeface = Decode(LoadResource(face.path));
      if (!typeface) {
        LOG(ERROR) << "Loafer: the interface font's " << face.path
                   << " didn't decode";
        continue;
      }
      if (face.path.ends_with("/latin.woff2")) {
        faces.insert(faces.begin(), std::move(typeface));
      } else {
        faces.push_back(std::move(typeface));
      }
    }
  }
  std::string family;
  base::TrimString(css_family, "'\"", &family);
  gfx::PlatformFontSkia::SetLoaferUiFont(family, std::move(faces));
  ui::ResourceBundle::GetSharedInstance().ReloadFonts();
}

std::unique_ptr<PrefChangeRegistrar>& Registrar() {
  static base::NoDestructor<std::unique_ptr<PrefChangeRegistrar>> registrar;
  return *registrar;
}

base::CallbackListSubscription& OwnThemesSubscription() {
  static base::NoDestructor<base::CallbackListSubscription> subscription;
  return *subscription;
}

}  // namespace

void StartNativeUiFont() {
  PrefService* local_state =
      g_browser_process ? g_browser_process->local_state() : nullptr;
  if (!local_state || Registrar()) {
    return;
  }
  LoadOwnThemes();
  ApplyNativeUiFont();
  Registrar() = std::make_unique<PrefChangeRegistrar>();
  Registrar()->Init(local_state);
  Registrar()->Add(kUiFontPref, base::BindRepeating(&ApplyNativeUiFont));
  Registrar()->Add(kThemePref, base::BindRepeating(&ApplyNativeUiFont));
  // The theme for everywhere can be one of the person's own, and edited.
  OwnThemesSubscription() = OnOwnThemes(base::BindRepeating([](bool ui_font) {
    if (ui_font) {
      ApplyNativeUiFont();
    }
  }));
}

void StopNativeUiFont() {
  Registrar().reset();
  OwnThemesSubscription() = {};
}

std::string UiFontFaceCss() {
  const std::string css_family = ChosenCssFamily();
  if (css_family.empty()) {
    return std::string();
  }
  // Made once per face: the files are megabytes of base64 together.
  static base::NoDestructor<std::pair<std::string, std::string>> cached;
  if (cached->first == css_family) {
    return cached->second;
  }
  std::string css;
  for (const FaceRule& face : FaceRules()) {
    if (face.family != css_family) {
      continue;
    }
    const std::string file = LoadResource(face.path);
    if (file.empty()) {
      continue;
    }
    std::string rule = face.rule;
    base::ReplaceFirstSubstringAfterOffset(
        &rule, 0, base::StrCat({kUrlStart, face.path}),
        "url(data:font/woff2;base64," + base::Base64Encode(file));
    // The data is at hand: block for it rather than draw the fallback first.
    base::ReplaceFirstSubstringAfterOffset(&rule, 0, "font-display: swap",
                                           "font-display: block");
    css += rule;
  }
  *cached = {css_family, css};
  return css;
}

std::vector<UiFontFile> UiFontFiles() {
  std::vector<UiFontFile> files;
  const std::string css_family = ChosenCssFamily();
  if (css_family.empty()) {
    return files;
  }
  for (const FaceRule& face : FaceRules()) {
    if (face.family == css_family) {
      files.push_back({Value(face.rule, "unicode-range:"),
                       Value(face.rule, "font-weight:"), face.path});
    }
  }
  return files;
}

std::string UiFontFileBase64(const UiFontFile& file) {
  return base::Base64Encode(LoadResource(file.path));
}

}  // namespace loafer::shell
