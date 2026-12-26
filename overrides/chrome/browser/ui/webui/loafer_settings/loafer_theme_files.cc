#include "chrome/browser/ui/webui/loafer_settings/loafer_theme_files.h"

#include <memory>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/i18n/file_util_icu.h"
#include "base/json/json_writer.h"
#include "base/path_service.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/types/expected.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/select_file_policy/chrome_select_file_policy.h"
#include "chrome/common/chrome_paths.h"
#include "content/public/browser/web_contents.h"
#include "ui/shell_dialogs/selected_file_info.h"

namespace {

constexpr base::FilePath::CharType kExtension[] =
    FILE_PATH_LITERAL("loafer-theme");
// A check has no file dialog to press: this file is what was picked.
constexpr char kThemeFileSwitch[] = "loafer-theme-file";
// More than ParseTheme() takes, so it is what says a file is too large.
constexpr size_t kMostRead = 64 * 1024;
constexpr std::string_view kOwn = "own-";
// Room for a look's "-2" after it within an id's 40.
constexpr size_t kMaxOwnId = 36;

// The id a file's theme gets here. One made in Loafer keeps its own, so the
// same theme added again is known; any other's is made from what the file
// says, which can never be a built-in theme's then.
std::string IdHere(const std::string& id) {
  return (id.starts_with(kOwn) ? id : base::StrCat({kOwn, id}))
      .substr(0, kMaxOwnId);
}

const loafer::Theme* OwnTheme(const std::string& id) {
  return loafer::IsBuiltInTheme(id) ? nullptr : loafer::FindTheme(id);
}

std::vector<loafer::SpacesService*> AllSpaces() {
  std::vector<loafer::SpacesService*> out;
  for (Profile* profile :
       g_browser_process->profile_manager()->GetLoadedProfiles()) {
    if (loafer::SpacesService* spaces =
            loafer::SpacesServiceFactory::GetForProfile(profile)) {
      out.push_back(spaces);
    }
  }
  return out;
}

}  // namespace

LoaferThemeFiles::LoaferThemeFiles(content::WebContents* contents)
    : contents_(contents) {}

LoaferThemeFiles::~LoaferThemeFiles() {
  if (dialog_) {
    dialog_->ListenerDestroyed();
  }
}

LoaferThemeFiles::Kept LoaferThemeFiles::Keep(loafer::Theme theme) {
  const std::string id = theme.id;
  if (!OwnTheme(id) &&
      loafer::OwnThemes().size() >= loafer::shell::kMaxOwnThemes) {
    return {"limit", std::string()};
  }
  std::vector<loafer::Theme> saved;
  saved.push_back(std::move(theme));
  return loafer::shell::ChangeOwnThemes(std::move(saved), {})
             ? Kept{std::string(), id}
             : Kept{"limit", std::string()};
}

LoaferThemeFiles::Kept LoaferThemeFiles::Save(const std::string& id,
                                              const std::string& json) {
  base::expected<loafer::Theme, std::string> theme = loafer::ParseTheme(json);
  if (!theme.has_value()) {
    return {theme.error(), std::string()};
  }
  if (id.empty()) {
    return Keep(loafer::shell::WithThemeId(*std::move(theme),
                                           loafer::shell::NewOwnThemeId()));
  }
  if (theme->id != id || loafer::IsBuiltInTheme(id)) {
    return {"It is another theme's", std::string()};
  }
  return Keep(*std::move(theme));
}

LoaferThemeFiles::Kept LoaferThemeFiles::Add(const std::string& json) {
  base::expected<loafer::Theme, std::string> theme = loafer::ParseTheme(json);
  if (!theme.has_value()) {
    return {theme.error(), std::string()};
  }
  if (theme->id != IdHere(theme->id)) {
    return {"It is another theme's", std::string()};
  }
  return Keep(*std::move(theme));
}

std::pair<std::vector<std::string>, bool> LoaferThemeFiles::Use(
    const std::string& id) {
  std::vector<std::string> names;
  for (loafer::SpacesService* spaces : AllSpaces()) {
    for (const int32_t space : spaces->SpacesWearing(id)) {
      names.push_back(spaces->GetSpace(space)->name);
    }
  }
  return {std::move(names), loafer::shell::SavedTheme() == id};
}

void LoaferThemeFiles::Delete(const std::string& id) {
  if (!OwnTheme(id)) {
    return;
  }
  for (loafer::SpacesService* spaces : AllSpaces()) {
    spaces->TakeOffTheme(id);
  }
  if (loafer::shell::SavedTheme() == id) {
    loafer::shell::SetTheme(loafer::kThemeLoafer);
  }
  loafer::shell::ChangeOwnThemes({}, {id});
}

void LoaferThemeFiles::Export(const std::string& json,
                              ExportCallback callback) {
  base::expected<loafer::Theme, std::string> theme = loafer::ParseTheme(json);
  if (!theme.has_value() || export_callback_ || choose_callback_) {
    std::move(callback).Run("invalid", std::string());
    return;
  }
  export_text_ = base::WriteJsonWithOptions(loafer::ThemeToValue(*theme),
                                            base::OPTIONS_PRETTY_PRINT)
                     .value_or(std::string());
  export_callback_ = std::move(callback);
  Ask(ui::SelectFileDialog::SELECT_SAVEAS_FILE, theme->name);
}

void LoaferThemeFiles::Choose(ChooseCallback callback) {
  if (export_callback_ || choose_callback_) {
    auto file = loafer_settings::mojom::ThemeFile::New();
    file->result = "cancelled";
    std::move(callback).Run(std::move(file));
    return;
  }
  choose_callback_ = std::move(callback);
  Ask(ui::SelectFileDialog::SELECT_OPEN_FILE, std::string());
}

void LoaferThemeFiles::Ask(ui::SelectFileDialog::Type type,
                           const std::string& name) {
  const base::CommandLine& line = *base::CommandLine::ForCurrentProcess();
  if (line.HasSwitch(kThemeFileSwitch)) {
    FileSelected(
        ui::SelectedFileInfo(line.GetSwitchValuePath(kThemeFileSwitch)), 0);
    return;
  }
  base::FilePath folder;
  if (!base::PathService::Get(chrome::DIR_DEFAULT_DOWNLOADS, &folder)) {
    base::PathService::Get(base::DIR_HOME, &folder);
  }
  const bool saving = type == ui::SelectFileDialog::SELECT_SAVEAS_FILE;
  if (saving) {
    base::FilePath::StringType file =
        base::FilePath::FromUTF8Unsafe(name).value();
    base::i18n::ReplaceIllegalCharactersInPath(&file, '-');
    folder = folder.Append(base::FilePath(file).AddExtension(kExtension));
  }
  ui::SelectFileDialog::FileTypeInfo types;
  types.extensions = {{kExtension}};
  types.include_all_files = true;
  dialog_ = ui::SelectFileDialog::Create(
      this, std::make_unique<ChromeSelectFilePolicy>(contents_));
  dialog_->SelectFile(type, saving ? u"Export this theme" : u"Add a theme",
                      folder, &types, 1, kExtension,
                      contents_->GetTopLevelNativeWindow());
}

void LoaferThemeFiles::FileSelected(const ui::SelectedFileInfo& file,
                                    int index) {
  dialog_ = nullptr;
  const base::FilePath path = file.path();
  const base::TaskTraits traits = {base::MayBlock(),
                                   base::TaskPriority::USER_BLOCKING};
  if (export_callback_) {
    base::ThreadPool::PostTaskAndReplyWithResult(
        FROM_HERE, traits,
        base::BindOnce(
            [](base::FilePath path, std::string text) {
              return base::WriteFile(path, text);
            },
            path, std::exchange(export_text_, std::string())),
        base::BindOnce(
            [](base::WeakPtr<LoaferThemeFiles> self, base::FilePath path,
               bool ok) {
              if (self && self->export_callback_) {
                std::move(self->export_callback_)
                    .Run(ok ? "saved" : "error", path.AsUTF8Unsafe());
              }
            },
            weak_factory_.GetWeakPtr(), path));
    return;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, traits,
      base::BindOnce(
          [](base::FilePath path) -> std::optional<std::string> {
            std::string bytes;
            // What it has of a file larger than that is too large as well.
            if (!base::ReadFileToStringWithMaxSize(path, &bytes, kMostRead) &&
                bytes.empty()) {
              return std::nullopt;
            }
            return bytes;
          },
          path),
      base::BindOnce(&LoaferThemeFiles::Read, weak_factory_.GetWeakPtr()));
}

void LoaferThemeFiles::FileSelectionCanceled() {
  dialog_ = nullptr;
  export_text_.clear();
  if (export_callback_) {
    std::move(export_callback_).Run("cancelled", std::string());
  }
  if (choose_callback_) {
    auto file = loafer_settings::mojom::ThemeFile::New();
    file->result = "cancelled";
    std::move(choose_callback_).Run(std::move(file));
  }
}

void LoaferThemeFiles::Read(std::optional<std::string> bytes) {
  if (!choose_callback_) {
    return;
  }
  auto file = loafer_settings::mojom::ThemeFile::New();
  file->result = "bad";
  if (!bytes) {
    file->error = "It couldn't be read";
    std::move(choose_callback_).Run(std::move(file));
    return;
  }
  std::vector<std::string> unknown;
  base::expected<loafer::Theme, std::string> theme =
      loafer::ParseTheme(*bytes, &unknown);
  if (!theme.has_value()) {
    file->error = theme.error();
    std::move(choose_callback_).Run(std::move(file));
    return;
  }
  loafer::Theme here = *std::move(theme);
  if (const std::string id = IdHere(here.id); id != here.id) {
    here = loafer::shell::WithThemeId(std::move(here), id);
  }
  file->result = "ok";
  file->theme =
      base::WriteJson(loafer::ThemeToValue(here)).value_or(std::string());
  file->unknown = std::move(unknown);
  if (const loafer::Theme* same = OwnTheme(here.id)) {
    file->replaces = same->name;
  }
  std::move(choose_callback_).Run(std::move(file));
}
