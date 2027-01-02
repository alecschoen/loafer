// Loafer: the interface font beyond Loafer's pages (LOAF-330) -- the face
// Settings > Look and feel > Text picks (LOAF-326) in native menus, dialogs,
// bubbles and tooltips, the error page and DevTools.
//
// Never registered with fontconfig: a web page's renderer asks the browser
// for fonts through the global fontconfig (FontServiceApp), so a registered
// face would be one any site could detect, a fingerprint telling Loafer's
// users apart. Instead the browser process decodes Loafer's own files (the
// woff2s in chrome://resources, one per alphabet) and hands the typefaces to
// ui/gfx, which makes the family from them when asked for it by name, in
// this process only (PlatformFontSkia::SetLoaferUiFont, gen-native-font.py).
// Pages that can't load chrome://resources -- the error page, DevTools --
// get the same files inline, as data: URLs.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_UI_FONT_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_UI_FONT_H_

#include <string>
#include <vector>

namespace loafer::shell {

// Native views in Settings' font from now on, following each change at once
// (menus and dialogs opened after it; what is already open keeps its font).
// "System font" leaves the desktop's. Called once before the first window
// (ChromeBrowserMainParts::PreProfileInit); Stop before Local State goes.
void StartNativeUiFont();
void StopNativeUiFont();

// The @font-face rules of the chosen font with its files inline, each
// alphabet with its unicode-range as loafer_fonts.css has it, under the
// face's own family name (so UiFontStack() names it). Empty for the system
// font.
std::string UiFontFaceCss();

// The same files one by one, for a page that takes only those it has text
// for (the reader view, LOAF-600): each one's alphabet and weights as
// loafer_fonts.css has them. None for the system font.
struct UiFontFile {
  std::string range;
  std::string weight;
  std::string path;
};
std::vector<UiFontFile> UiFontFiles();
std::string UiFontFileBase64(const UiFontFile& file);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_UI_FONT_H_
