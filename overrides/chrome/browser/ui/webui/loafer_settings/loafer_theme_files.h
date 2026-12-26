// The person's own themes, for Settings' page (LOAF-592): kept, deleted, and
// written to and read from the files they are passed on as.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_THEME_FILES_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_THEME_FILES_H_

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_path.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings.mojom.h"
#include "ui/shell_dialogs/select_file_dialog.h"

namespace content {
class WebContents;
}
namespace loafer {
struct Theme;
}
namespace ui {
struct SelectedFileInfo;
}

class LoaferThemeFiles : public ui::SelectFileDialog::Listener {
 public:
  explicit LoaferThemeFiles(content::WebContents* contents);
  LoaferThemeFiles(const LoaferThemeFiles&) = delete;
  LoaferThemeFiles& operator=(const LoaferThemeFiles&) = delete;
  ~LoaferThemeFiles() override;

  // What is wrong, or "", and the id it is kept under.
  using Kept = std::pair<std::string, std::string>;
  Kept Save(const std::string& id, const std::string& json);
  Kept Add(const std::string& json);
  std::pair<std::vector<std::string>, bool> Use(const std::string& id);
  void Delete(const std::string& id);

  using ExportCallback =
      base::OnceCallback<void(const std::string& result,
                              const std::string& path)>;
  void Export(const std::string& json, ExportCallback callback);
  using ChooseCallback =
      base::OnceCallback<void(loafer_settings::mojom::ThemeFilePtr)>;
  void Choose(ChooseCallback callback);

  // ui::SelectFileDialog::Listener:
  void FileSelected(const ui::SelectedFileInfo& file, int index) override;
  void FileSelectionCanceled() override;

 private:
  Kept Keep(loafer::Theme theme);
  void Ask(ui::SelectFileDialog::Type type, const std::string& name);
  void Read(std::optional<std::string> bytes);

  const raw_ptr<content::WebContents> contents_;
  scoped_refptr<ui::SelectFileDialog> dialog_;
  // One at a time: the one asked for has its callback.
  std::string export_text_;
  ExportCallback export_callback_;
  ChooseCallback choose_callback_;
  base::WeakPtrFactory<LoaferThemeFiles> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_THEME_FILES_H_
