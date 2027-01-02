// The ad and tracker blocker's lists (LOAF-381, LOAF-385): which there are,
// where each comes from, and what a list file says about itself.
//
// Each list ships beside the binary (BUILD.gn's "lists") and may be updated
// between Loafer releases from its own host (adblock_updater.h); an update is
// kept in the user data folder, never over the shipped file, and used only
// while it's newer than the shipped one.

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_LISTS_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_LISTS_H_

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/time/time.h"

namespace loafer::adblock {

enum class Kind;

struct ListInfo {
  // Its key in loafer.adblock.lists, and its file's name.
  const char* id;
  const char* file;
  // What Settings calls it, and what it blocks.
  const char* name;
  Kind kind;
  // Where an update comes from (2026-10-27: easylist.to, and GitHub for
  // uBlock Origin's lists).
  const char* url;
  // Its rules may call uBO's "trusted" scriptlets (LOAF-384): uBO's own
  // lists only, as in uBO.
  bool trusted = false;
};

// uBO's scriptlets and redirect resources, beside the lists (LOAF-384): only
// ever the shipped file, never downloaded.
inline constexpr char kResourcesFile[] = "resources.json";

base::span<const ListInfo> Lists();

// The shipped lists' folder, beside the binary (desktop).
base::FilePath ShippedDir();
// A shipped file's text, by its name: from ShippedDir() on desktop, and on
// Android from the APK's assets/loafer_adblock/ (LMOB-6), as Android has no
// folder beside the binary. False if it isn't there.
bool ReadShipped(std::string_view file, std::string* text);
// The updates' folder, in the user data folder: the lists are the browser's,
// not one profile's.
base::FilePath DownloadedDir();

// What a list's header says (EasyList's own "! Version:" and "! Expires:").
// The version is the list's timestamp, 202610271620, compared as a number;
// uBO's lists have none, and their "! Last modified:" date is made into one.
std::optional<uint64_t> ListVersion(std::string_view text);
// Whether that date is still to come (LOAF-687): every later list would be
// older than such a one, so taking it would stop the updates for good. Two
// days of room, for time zones and clocks a little off.
bool IsFromTheFuture(uint64_t version);
// "4 days", "12 hours", "1 day (update frequency)"; nothing if it says none.
std::optional<base::TimeDelta> ListExpires(std::string_view text);
// Its rules: lines that are neither comments ("!") nor the "[Adblock Plus]"
// header.
size_t RuleCount(std::string_view text);

// Whether the engine can be given `text` (LOAF-684). It is Rust, whose
// strings are UTF-8 and nothing else: handing it other bytes ends the whole
// browser. So everything from outside -- a page's names, an address, a
// list -- is asked about here first, in the browser, whatever the page's own
// process has done with it.
bool IsText(std::string_view text);

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_LISTS_H_
