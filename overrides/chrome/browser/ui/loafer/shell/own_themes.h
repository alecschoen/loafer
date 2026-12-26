// The person's own themes (LOAF-592): made in Settings, added from a file, or
// brought by sync or an import. Kept in Local State, so every window and every
// profile has them, and handed to loafer_themes.h's one list of themes.
//
// Whatever brings one, it has been through ParseTheme(): the file it came in
// is never kept, only what Loafer read from it.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_OWN_THEMES_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_OWN_THEMES_H_

#include <stddef.h>

#include <string>
#include <string_view>
#include <vector>

#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "chrome/browser/ui/color/loafer_themes.h"

class PrefRegistrySimple;

namespace loafer::shell {

// "loafer.shell.own_themes": each theme by its id, in its file's shape.
extern const char kOwnThemesPref[];
// As many as can be made or added here. What other devices have made comes on
// top, up to kMostOwnThemes.
inline constexpr size_t kMaxOwnThemes = 24;
inline constexpr size_t kMostOwnThemes = 48;

void RegisterOwnThemesPref(PrefRegistrySimple* registry);

// Reads them from Local State, once: before the first window and page. One
// that doesn't read is left out and stays where it is, for a Loafer that can.
void LoadOwnThemes();

// A name for a new one, "own-" and eight letters and digits. Never made from
// what the theme is called: two devices can each have a "My theme".
std::string NewOwnThemeId();
// Whether |id| is one such, and so never one of Loafer's own.
bool IsOwnThemeId(std::string_view id);
// |theme| as a theme called |id|, its looks named after it.
loafer::Theme WithThemeId(loafer::Theme theme, const std::string& id);

// Keeps |saved|, in place of any with the same ids, and drops |removed|; then
// tells everything, once. False if there was no room for all of them.
bool ChangeOwnThemes(std::vector<loafer::Theme> saved,
                     const std::vector<std::string>& removed);

// How often they changed since Loafer started: 0, and a page's load-time data
// is still right.
int OwnThemesGeneration();
// All of them, a JSON list of files' shapes, for the pages.
std::string OwnThemesJson();

// Told of a change in two rounds. Loafer's pages first, so each has the new
// list before anything it's told names a theme in it; then what colours
// windows, fonts and sync. |ui_font| says the font Loafer is drawn in changed.
using OwnThemesCallback = base::RepeatingCallback<void(bool ui_font)>;
base::CallbackListSubscription OnOwnThemesForPages(OwnThemesCallback callback);
base::CallbackListSubscription OnOwnThemes(OwnThemesCallback callback);

// The first of those for a page's handler: |push| with the list now, if the
// page may have been given an older one, and on every change.
base::CallbackListSubscription PushOwnThemes(
    base::RepeatingCallback<void(const std::string& json)> push);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_OWN_THEMES_H_
