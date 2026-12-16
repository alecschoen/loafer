// Loafer: an importer for Chrome and the browsers built on Chromium -- Edge,
// Brave, Vivaldi, Chromium itself (LOAF-527). Chromium's importer reads
// Firefox, Safari, the old Edge and Internet Explorer, never its own family.
//
// It runs in the profile-import utility process as the others do, given one
// profile folder (SourceProfile::source_path, found by
// loafer_chromium_profiles.cc), and reads, never writes:
//
//   Bookmarks   the JSON file: the bar's contents in_toolbar, their path
//               starting with the bar's own name as Firefox's do; the other
//               and mobile bookmarks under the "From <browser>" folder.
//   History     its `urls` table, from a copy: the browser may be running.
//   Web Data    `keywords` (the user's own site searches, not the ones it
//               came with) and `autofill` (what was typed into forms).
//
// Saved passwords are not read: Chrome seals them with a key it alone holds
// (the OS keyring, DPAPI with app-bound encryption on Windows). They come
// over as the CSV Chrome exports, through Chromium's password importer, in
// the browser process.
#ifndef CHROME_UTILITY_IMPORTER_LOAFER_CHROMIUM_IMPORTER_H_
#define CHROME_UTILITY_IMPORTER_LOAFER_CHROMIUM_IMPORTER_H_

#include <stdint.h>

#include "base/files/file_path.h"
#include "base/files/scoped_temp_dir.h"
#include "chrome/utility/importer/importer.h"

namespace user_data_importer {
struct SourceProfile;
}

class LoaferChromiumImporter : public Importer {
 public:
  LoaferChromiumImporter();

  LoaferChromiumImporter(const LoaferChromiumImporter&) = delete;
  LoaferChromiumImporter& operator=(const LoaferChromiumImporter&) = delete;

  // Importer:
  void StartImport(const user_data_importer::SourceProfile& source_profile,
                   uint16_t items,
                   ImporterBridge* bridge) override;

 private:
  ~LoaferChromiumImporter() override;

  void ImportBookmarks();
  void ImportHistory();
  void ImportSearchEngines();
  void ImportAutofillFormData();

  // A copy of `name` from the profile folder in a folder of our own, or an
  // empty path when there is none. SQLite files are read from copies: the
  // other browser may have them open, and a read must never touch its files.
  base::FilePath CopyOf(const base::FilePath::StringType& name);

  base::FilePath source_path_;
  std::u16string browser_name_;
  base::ScopedTempDir copies_;
};

#endif  // CHROME_UTILITY_IMPORTER_LOAFER_CHROMIUM_IMPORTER_H_
