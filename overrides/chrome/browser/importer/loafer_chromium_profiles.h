// Loafer: finding the profiles of Chrome and the browsers built on Chromium
// on this computer (LOAF-527), for Chromium's importer list -- so the quick
// start's "Moving in" step and Settings' "Import from another browser" both
// offer them -- read by LoaferChromiumImporter in the utility process.
//
// Each browser keeps its profiles in a user-data folder:
//
//   Windows  %LOCALAPPDATA%\Google\Chrome\User Data, Microsoft\Edge\...,
//            BraveSoftware\Brave-Browser\..., Vivaldi\..., Chromium\...
//   Linux    ~/.config/google-chrome, microsoft-edge,
//            BraveSoftware/Brave-Browser, vivaldi, chromium, and each one's
//            Flatpak folder (~/.var/app/<id>/config/...)
//   macOS    ~/Library/Application Support/Google/Chrome, ...
//
// Its `Local State` names the profiles (profile.info_cache, in
// profile.profiles_order); a profile with neither Bookmarks nor History is
// left out. The system's default browser, when it is one of these, comes
// first.
//
// --loafer-import-root=<dir> puts <dir> in the place of all of it, for the
// checks: <dir>/chrome is Chrome's user-data folder, <dir>/edge Edge's (the
// keys below), <dir>/default holds the default browser's key, and
// <dir>/<key>/icon.png is the browser's icon.
#ifndef CHROME_BROWSER_IMPORTER_LOAFER_CHROMIUM_PROFILES_H_
#define CHROME_BROWSER_IMPORTER_LOAFER_CHROMIUM_PROFILES_H_

#include <string>
#include <vector>

#include "base/files/file_path.h"

namespace user_data_importer {
struct SourceProfile;
}

namespace loafer {

inline constexpr char kImportRootSwitch[] = "loafer-import-root";

// Adds the profiles found to `profiles`: the default browser's at the
// front, the others at the end. Under the test root, it holds only those
// found there. Blocks; runs on the importer list's thread.
void DetectChromiumProfiles(
    std::vector<user_data_importer::SourceProfile>* profiles);

// The key of the system's default browser -- "chrome", "edge", "brave",
// "vivaldi", "chromium", "firefox" -- or "" when it is another (Loafer
// included) or can't be told. Blocks.
std::string DefaultBrowserKey();

// The key of the browser a source profile is from, by its type and name;
// "" for a bookmarks file or an unknown one.
std::string BrowserKeyOf(const user_data_importer::SourceProfile& profile);

// Where the browser's own icon is: a PNG file (Linux's icon theme, or the
// test root's), or the browser's .exe on Windows, whose icon the caller
// loads with IconManager. Empty when none is found. Blocks.
base::FilePath BrowserIconSource(
    const user_data_importer::SourceProfile& profile);

}  // namespace loafer

#endif  // CHROME_BROWSER_IMPORTER_LOAFER_CHROMIUM_PROFILES_H_
