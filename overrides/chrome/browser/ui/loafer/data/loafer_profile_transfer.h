// Loafer: taking a profile to another device (LOAF-157). An export is one
// file the user moves themselves -- no cloud: spaces, pins and favourites,
// Loafer's settings and shortcuts, search engines, the site settings the
// user set, the extension list and, if chosen, history. Never login cookies
// or saved passwords.
//
// Locked with a password (the default), the file is a header line and the
// sealed contents: scrypt (N 2^20, r 8, p 1: about 1 GiB and a few seconds
// per try) derives the key, AES-256-GCM seals the JSON with the header as
// associated data -- a wrong password, a changed byte or a changed header
// all fail to open. Unlocked, it is the JSON itself.
#ifndef CHROME_BROWSER_UI_LOAFER_DATA_LOAFER_PROFILE_TRANSFER_H_
#define CHROME_BROWSER_UI_LOAFER_DATA_LOAFER_PROFILE_TRANSFER_H_

#include <optional>
#include <set>
#include <string>

#include "base/functional/callback.h"
#include "base/values.h"

class Profile;
class PrefRegistrySimple;

namespace loafer {

// The extensions of an imported profile not installed here, from the Web
// Store: [{"id", "name"}], until installed or dismissed. A profile pref.
extern const char kPendingExtensionsPref[];
void RegisterProfileTransferPrefs(PrefRegistrySimple* registry);

// The shortest password an export may be locked with.
inline constexpr size_t kMinExportPasswordLength = 12;

// Collects the export. History is read from the history service, so this
// answers later; everything else is at hand.
void BuildProfileExport(Profile* profile,
                        bool include_history,
                        base::OnceCallback<void(base::DictValue)> done);

// The file's bytes: sealed with |password| when it isn't empty. Slow when
// sealed (scrypt): call it off the UI thread.
std::string EncodeProfileFile(const base::DictValue& data,
                              const std::string& password);

enum class DecodeResult {
  kOk,
  kNeedsPassword,  // sealed, and no password given
  kWrongPassword,  // or a changed file: GCM can't tell them apart
  kNotAnExport,    // unreadable, or not Loafer's
  kTooNew,         // made by a newer Loafer, in a format this one can't read
};
// Reads a file. |password| is only used for a sealed one. Slow when sealed:
// call it off the UI thread.
DecodeResult DecodeProfileFile(const std::string& bytes,
                               const std::string& password,
                               base::DictValue* out);

// What an export holds, counted, for the preview before an import.
struct ProfileSummary {
  int spaces = 0;
  int folders = 0;
  int pins = 0;
  int favorites = 0;
  int engines = 0;
  int themes = 0;
  int sites = 0;
  int extensions = 0;
  int history = 0;
  bool settings = false;
  std::string made_by;  // the Loafer version that made it
  double created = 0;   // JavaScript time
};
ProfileSummary SummarizeProfileExport(const base::DictValue& data);

struct ImportChoices {
  // Its spaces, favourites and the imported site-setting types are cleared
  // first; otherwise it merges (spaces by name, pins by URL, exceptions
  // added).
  bool replace = false;
  // The changes to privacy wanted from it, by id (import_privacy.h). Every
  // other one is left out, and this profile's own kept.
  std::set<std::string> privacy;
  // This profile's own from before (sync's undo): all of it, nothing asked.
  bool own = false;
};
// Applies an export to |profile|. |done| gets a line for the user.
void ApplyProfileImport(Profile* profile,
                        const base::DictValue& data,
                        ImportChoices choices,
                        base::OnceCallback<void(const std::string&)> done);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_DATA_LOAFER_PROFILE_TRANSFER_H_
