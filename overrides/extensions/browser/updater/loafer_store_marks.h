// Loafer (LOAF-675): what the Chrome Web Store says is wrong with an extension,
// from its answer to an update check: <updatecheck _malware="true" .../>.
// Header-only and without anything of its own, so the manifest parser, the
// downloader and Settings share it without a new build target.
#ifndef EXTENSIONS_BROWSER_UPDATER_LOAFER_STORE_MARKS_H_
#define EXTENSIONS_BROWSER_UPDATER_LOAFER_STORE_MARKS_H_

namespace extensions {

struct LoaferStoreMarks {
  bool malware = false;
  bool policy_violation = false;
  bool potentially_unwanted = false;

  bool any() const {
    return malware || policy_violation || potentially_unwanted;
  }

  friend bool operator==(const LoaferStoreMarks&,
                         const LoaferStoreMarks&) = default;
};

}  // namespace extensions

#endif  // EXTENSIONS_BROWSER_UPDATER_LOAFER_STORE_MARKS_H_
