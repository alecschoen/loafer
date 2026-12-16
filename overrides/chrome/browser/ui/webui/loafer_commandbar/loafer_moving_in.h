// Loafer: the quick start's "Moving in" step (LOAF-527) -- Loafer as the
// default browser, and bringing things over from the browser the user had.
//
// The default browser goes as Settings' does (Chromium's DefaultBrowserManager
// and its controller): on Linux, xdg-settings makes Loafer the default at
// once; on Windows, Windows' own Settings opens on Default apps and the user
// presses "Set default" there, so the step asks again every few seconds
// until it is. An administrator's policy turning the setting off is said as
// such, and a system where neither works says that.
//
// Bringing things over goes through Chromium's importer: the profiles
// ImporterList finds -- Firefox's, and with LoaferChromiumImporter Chrome's,
// Edge's, Brave's, Vivaldi's and Chromium's -- read in the profile-import
// utility process by ExternalProcessImporterHost, written by a ProfileWriter
// of our own that counts what came and pins the old bookmarks bar into the
// space on screen as the folder "From <browser>". Everything imported is in
// BookmarkModel and History too, where the command bar finds it.
//
// Passwords from Chrome's family come as the CSV the browser exports,
// through Chromium's PasswordImporter, as a bookmarks HTML file comes
// through Chromium's bookmarks-file importer.
//
// Test switches:
//   --loafer-default-browser=no|ask|yes|policy|none
//       a stand-in for the system's default browser, so no check ever
//       changes the real one: "no", not the default, Make default makes it
//       so; "ask", as Windows -- Make default is "asked", and the next look
//       finds it done; "yes", the default; "policy", turned off by an
//       administrator; "none", a system where it can't be told.
//   --loafer-import-file=<path>  a bookmarks HTML file, in the picker's place
//   --loafer-import-passwords-file=<path>  a passwords CSV, the same
//   --loafer-import-root=<dir>   loafer_chromium_profiles.h
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_MOVING_IN_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_MOVING_IN_H_

#include <memory>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/task/cancelable_task_tracker.h"
#include "chrome/browser/importer/importer_progress_observer.h"
#include "chrome/browser/shell_integration.h"
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar.mojom.h"
#include "ui/shell_dialogs/select_file_dialog.h"

class BrowserWindowInterface;
class ExternalProcessImporterHost;
class ImporterList;
class Profile;

namespace content {
class WebContents;
}

namespace default_browser {
class DefaultBrowserController;
}

namespace gfx {
class Image;
}

namespace password_manager {
class PasswordImporter;
class SavedPasswordsPresenter;
struct ImportResults;
}  // namespace password_manager

namespace user_data_importer {
struct SourceProfile;
}

class LoaferMovingIn : public importer::ImporterProgressObserver,
                       public ui::SelectFileDialog::Listener {
 public:
  using StateCallback = base::RepeatingCallback<void(
      loafer_commandbar::mojom::QuickStartImportStatePtr)>;
  using DefaultBrowserCallback = base::OnceCallback<void(const std::string&)>;
  using SourcesCallback = base::OnceCallback<void(
      std::vector<loafer_commandbar::mojom::QuickStartSourcePtr>)>;

  // What came over so far, from one browser (or file).
  struct Counts {
    int bookmarks = 0;
    int history = 0;
    int search = 0;
    int autofill = 0;
    int passwords = 0;
    // The space the bookmarks bar was pinned in, and the folder's name; ""
    // when nothing was pinned.
    std::string space;
    std::string folder;
  };

  // |contents| is the command bar's page, the file picker's owner;
  // |on_state| takes each change in how bringing things over goes.
  LoaferMovingIn(BrowserWindowInterface* browser,
                 content::WebContents* contents,
                 StateCallback on_state);
  LoaferMovingIn(const LoaferMovingIn&) = delete;
  LoaferMovingIn& operator=(const LoaferMovingIn&) = delete;
  ~LoaferMovingIn() override;

  // "default", "not-default", "asked" (waiting on Windows' Settings),
  // "policy" or "unavailable".
  void DefaultBrowser(DefaultBrowserCallback callback);
  void MakeDefault(DefaultBrowserCallback callback);

  // The browser profiles found, the default browser's first.
  void Sources(SourcesCallback callback);
  // Brings |items| ("bookmarks", "history", "search", "autofill",
  // "passwords" -- Firefox's; Chrome's come as a file) over from the source
  // at |index| of Sources().
  void Import(int32_t index, const std::vector<std::string>& items);
  // Asks for a file and brings it in: "bookmarks", an HTML bookmarks
  // export; "passwords", a CSV passwords export. |source|, an index of
  // Sources() or -1: the browser the file is from, counted with what else
  // came from it.
  void ImportFile(const std::string& kind, int32_t source);

  // ui::SelectFileDialog::Listener:
  void FileSelected(const ui::SelectedFileInfo& file, int index) override;
  void FileSelectionCanceled() override;

  // importer::ImporterProgressObserver:
  void ImportStarted() override;
  void ImportItemStarted(user_data_importer::ImportItem item) override;
  void ImportItemEnded(user_data_importer::ImportItem item) override;
  void ImportEnded() override;

 private:
  class Writer;
  struct Found;

  Profile* profile();
  void SourcesFound(SourcesCallback callback);
  void IconsFound(SourcesCallback callback, std::vector<Found> found);
  void ExeIconLoaded(size_t at, gfx::Image image);
  void ReplySources();
  void OnDefaultState(DefaultBrowserCallback callback,
                      shell_integration::DefaultWebClientState state);
  // |from| names it in the step ("Chrome"); |folder| is the pinned folder's
  // name and the bookmarks' folder's ("From Chrome").
  void StartImport(const user_data_importer::SourceProfile& source,
                   uint16_t items,
                   const std::string& from,
                   const std::string& folder);
  void ImportPasswords(const base::FilePath& path);
  void PasswordsImported(const password_manager::ImportResults& results);
  // From the writer, on the UI thread.
  void Counted(const Counts& counts);
  // Starts a fresh tally when |from| is another browser than the last.
  void BeginFrom(const std::string& from);
  void SendState();

  raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<content::WebContents> contents_;
  StateCallback on_state_;

  // The default browser.
  std::unique_ptr<default_browser::DefaultBrowserController> controller_;
  bool asked_ = false;

  // The sources and their icons, as the page was last given them.
  std::unique_ptr<ImporterList> importer_list_;
  std::vector<int32_t> listed_;  // importer_list_ indexes, in the page's order
  std::vector<loafer_commandbar::mojom::QuickStartSourcePtr> pending_sources_;
  SourcesCallback pending_reply_;
  size_t pending_icons_ = 0;
  base::CancelableTaskTracker icon_tracker_;

  // Bringing things over: one at a time.
  raw_ptr<ExternalProcessImporterHost> host_ = nullptr;
  std::string from_;
  std::string item_;
  bool passwords_running_ = false;
  std::string error_;
  Counts counts_;

  // Passwords from a file.
  std::unique_ptr<password_manager::SavedPasswordsPresenter> presenter_;
  std::unique_ptr<password_manager::PasswordImporter> password_importer_;

  // The file picker and what it's for.
  scoped_refptr<ui::SelectFileDialog> file_dialog_;
  std::string file_kind_;
  std::string file_from_;

  base::WeakPtrFactory<LoaferMovingIn> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_MOVING_IN_H_
