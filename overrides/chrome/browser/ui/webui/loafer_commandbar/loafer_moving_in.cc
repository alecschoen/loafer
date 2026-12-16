// Loafer: the quick start's "Moving in" step (LOAF-527). See the header.
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_moving_in.h"

#include <map>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/memory/ref_counted_memory.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "chrome/browser/affiliations/affiliation_service_factory.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/default_browser/default_browser_controller.h"
#include "chrome/browser/default_browser/default_browser_manager.h"
#include "chrome/browser/icon_manager.h"
#include "chrome/browser/importer/external_process_importer_host.h"
#include "chrome/browser/importer/importer_list.h"
#include "chrome/browser/importer/loafer_chromium_profiles.h"
#include "chrome/browser/importer/profile_writer.h"
#include "chrome/browser/password_manager/factories/account_password_store_factory.h"
#include "chrome/browser/password_manager/factories/profile_password_store_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/shell_integration.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/select_file_policy/chrome_select_file_policy.h"
#include "chrome/common/pref_names.h"
#include "components/autofill/core/browser/webdata/autocomplete/autocomplete_entry.h"
#include "components/bookmarks/common/bookmark_pref_names.h"
#include "components/history/core/browser/history_types.h"
#include "components/keyed_service/core/service_access_type.h"
#include "components/password_manager/core/browser/import/import_results.h"
#include "components/password_manager/core/browser/import/password_importer.h"
#include "components/password_manager/core/browser/password_form.h"
#include "components/password_manager/core/browser/ui/saved_passwords_presenter.h"
#include "components/prefs/pref_service.h"
#include "components/user_data_importer/common/imported_bookmark_entry.h"
#include "components/user_data_importer/common/importer_data_types.h"
#include "components/user_data_importer/common/importer_type.h"
#include "content/public/browser/web_contents.h"
#include "ui/gfx/image/image.h"
#include "ui/shell_dialogs/selected_file_info.h"

namespace {

using user_data_importer::ImportItem;

constexpr char kDefaultBrowserSwitch[] = "loafer-default-browser";
constexpr char kImportFileSwitch[] = "loafer-import-file";
constexpr char kImportPasswordsSwitch[] = "loafer-import-passwords-file";

// An icon file larger than this is no icon (the card shows 22 px).
constexpr int64_t kMaxIconBytes = 512 * 1024;

// --loafer-default-browser's stand-in, kept for the run: once made the
// default it stays so, as the system would.
struct FakeDefault {
  bool made = false;
  bool pending = false;
};

FakeDefault& Fake() {
  static FakeDefault fake;
  return fake;
}

std::string FakeSwitch() {
  return base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
      kDefaultBrowserSwitch);
}

// The stand-in's state now; a pending "ask" is found done on this look.
std::string FakeState(const std::string& mode) {
  if (mode == "policy") {
    return "policy";
  }
  if (mode == "none") {
    return "unavailable";
  }
  if (mode == "yes" || Fake().made) {
    return "default";
  }
  if (Fake().pending) {
    Fake().pending = false;
    Fake().made = true;
    return "default";
  }
  return "not-default";
}

// Settings' own test, from settings_default_browser_handler.cc.
bool DefaultBrowserIsDisabledByPolicy() {
  const PrefService::Preference* pref =
      g_browser_process->local_state()->FindPreference(
          prefs::kDefaultBrowserSettingEnabled);
  return pref && pref->GetValue()->is_bool() && pref->IsManaged() &&
         !pref->GetValue()->GetBool();
}

std::string ItemName(ImportItem item) {
  switch (item) {
    case user_data_importer::FAVORITES:
      return "bookmarks";
    case user_data_importer::HISTORY:
      return "history";
    case user_data_importer::SEARCH_ENGINES:
      return "search";
    case user_data_importer::AUTOFILL_FORM_DATA:
      return "autofill";
    case user_data_importer::PASSWORDS:
      return "passwords";
    default:
      return std::string();
  }
}

uint16_t ItemBit(const std::string& name) {
  if (name == "bookmarks") {
    return user_data_importer::FAVORITES;
  }
  if (name == "history") {
    return user_data_importer::HISTORY;
  }
  if (name == "search") {
    return user_data_importer::SEARCH_ENGINES;
  }
  if (name == "autofill") {
    return user_data_importer::AUTOFILL_FORM_DATA;
  }
  if (name == "passwords") {
    return user_data_importer::PASSWORDS;
  }
  return 0;
}

// The name the step says: "Chrome", "Firefox" (Firefox's importer calls it
// "Mozilla Firefox").
std::string ShownName(const user_data_importer::SourceProfile& source) {
  if (loafer::BrowserKeyOf(source) == "firefox") {
    return "Firefox";
  }
  return base::UTF16ToUTF8(source.importer_name);
}

std::string PngDataUrl(base::span<const uint8_t> png) {
  return "data:image/png;base64," + base::Base64Encode(png);
}

}  // namespace

// What a source's card needs that takes the disk: its icon, and whether it
// is the default browser.
struct LoaferMovingIn::Found {
  // A data: URL of a PNG read here, or the .exe whose icon IconManager
  // loads (Windows).
  std::string icon;
  base::FilePath exe;
  bool is_default = false;
};

// ProfileWriter, counting what comes, keeping Chromium's bookmarks bar off,
// and pinning the old browser's bar into the space on screen.
class LoaferMovingIn::Writer : public ProfileWriter {
 public:
  Writer(Profile* profile,
         int32_t space,
         std::string folder,
         base::RepeatingCallback<void(const Counts&)> counted)
      : ProfileWriter(profile),
        profile_(profile),
        space_(space),
        folder_(std::move(folder)),
        counted_(std::move(counted)) {}
  Writer(const Writer&) = delete;
  Writer& operator=(const Writer&) = delete;

  void AddBookmarks(
      const std::vector<user_data_importer::ImportedBookmarkEntry>& bookmarks,
      const std::u16string& top_level_folder_name) override {
    // ProfileWriter shows Chromium's bookmarks bar when it fills it; Loafer
    // draws none, and its pref is put back as it was.
    PrefService* prefs = profile_->GetPrefs();
    const bool bar_set = prefs->HasPrefPath(bookmarks::prefs::kShowBookmarkBar);
    const bool bar = prefs->GetBoolean(bookmarks::prefs::kShowBookmarkBar);
    // The folder in BookmarkModel is named as the pinned one.
    ProfileWriter::AddBookmarks(bookmarks, base::UTF8ToUTF16(folder_));
    if (bar_set) {
      prefs->SetBoolean(bookmarks::prefs::kShowBookmarkBar, bar);
    } else {
      prefs->ClearPref(bookmarks::prefs::kShowBookmarkBar);
    }

    Counts counts;
    for (const auto& entry : bookmarks) {
      if (!entry.is_folder && entry.url.is_valid()) {
        ++counts.bookmarks;
      }
    }
    Pin(bookmarks, counts);
    counted_.Run(counts);
  }

  void AddHistoryPage(const history::URLRows& page,
                      history::VisitSource visit_source) override {
    ProfileWriter::AddHistoryPage(page, visit_source);
    Counts counts;
    counts.history = static_cast<int>(page.size());
    counted_.Run(counts);
  }

  void AddKeywords(TemplateURLService::OwnedTemplateURLVector template_urls,
                   bool unique_on_host_and_path) override {
    Counts counts;
    counts.search = static_cast<int>(template_urls.size());
    ProfileWriter::AddKeywords(std::move(template_urls),
                               unique_on_host_and_path);
    counted_.Run(counts);
  }

  void AddAutocompleteFormDataEntries(
      const std::vector<autofill::AutocompleteEntry>& entries) override {
    ProfileWriter::AddAutocompleteFormDataEntries(entries);
    Counts counts;
    counts.autofill = static_cast<int>(entries.size());
    counted_.Run(counts);
  }

  // Firefox's, read by its importer.
  void AddPasswordForm(const password_manager::PasswordForm& form) override {
    ProfileWriter::AddPasswordForm(form);
    Counts counts;
    counts.passwords = 1;
    counted_.Run(counts);
  }

 private:
  ~Writer() override = default;

  // The bar's entries as a pinned folder: its folders as folders, its
  // bookmarks as pins, in their order. path[0] is the bar's own name.
  void Pin(
      const std::vector<user_data_importer::ImportedBookmarkEntry>& bookmarks,
      Counts& counts) {
    loafer::SpacesService* spaces =
        loafer::SpacesServiceFactory::GetForProfile(profile_);
    const loafer::Space* space = spaces ? spaces->GetSpace(space_) : nullptr;
    if (!space) {
      return;
    }
    const std::string space_name = space->name;
    int32_t root = 0;
    std::map<std::vector<std::u16string>, int32_t> folders;
    for (const auto& entry : bookmarks) {
      if (!entry.in_toolbar || (!entry.is_folder && !entry.url.is_valid())) {
        continue;
      }
      if (!root) {
        root = spaces->CreateFolder(space_, folder_, /*parent_id=*/0);
        if (!root) {
          return;
        }
        // A bar can hold dozens: folded until opened.
        spaces->SetFolderCollapsed(space_, root, true);
      }
      int32_t parent = root;
      std::vector<std::u16string> at;
      for (size_t i = 1; i < entry.path.size(); ++i) {
        at.push_back(entry.path[i]);
        auto it = folders.find(at);
        if (it == folders.end()) {
          parent = spaces->CreateFolder(
              space_, base::UTF16ToUTF8(entry.path[i]), parent);
          folders.emplace(at, parent);
        } else {
          parent = it->second;
        }
      }
      if (entry.is_folder) {
        at.push_back(entry.title);
        if (!folders.contains(at)) {
          folders.emplace(at, spaces->CreateFolder(
                                  space_, base::UTF16ToUTF8(entry.title),
                                  parent));
        }
      } else {
        spaces->AddPin(space_, entry.url, base::UTF16ToUTF8(entry.title),
                       parent);
      }
    }
    if (root) {
      counts.space = space_name;
      counts.folder = folder_;
    }
  }

  const raw_ptr<Profile> profile_;
  const int32_t space_;
  const std::string folder_;
  base::RepeatingCallback<void(const Counts&)> counted_;
};

LoaferMovingIn::LoaferMovingIn(BrowserWindowInterface* browser,
                               content::WebContents* contents,
                               StateCallback on_state)
    : browser_(browser), contents_(contents), on_state_(std::move(on_state)) {}

LoaferMovingIn::~LoaferMovingIn() {
  // An import under way goes on and lands -- its writer pins without us --
  // but tells no one.
  if (host_) {
    host_->set_observer(nullptr);
    host_ = nullptr;
  }
  if (file_dialog_) {
    file_dialog_->ListenerDestroyed();
  }
}

Profile* LoaferMovingIn::profile() {
  return browser_->GetProfile();
}

// --- the default browser ---------------------------------------------------

void LoaferMovingIn::DefaultBrowser(DefaultBrowserCallback callback) {
  if (const std::string fake = FakeSwitch(); !fake.empty()) {
    std::move(callback).Run(FakeState(fake));
    return;
  }
  if (DefaultBrowserIsDisabledByPolicy()) {
    std::move(callback).Run("policy");
    return;
  }
  default_browser::DefaultBrowserManager::From(g_browser_process)
      ->GetDefaultBrowserState(base::BindOnce(&LoaferMovingIn::OnDefaultState,
                                              weak_factory_.GetWeakPtr(),
                                              std::move(callback)));
}

void LoaferMovingIn::OnDefaultState(
    DefaultBrowserCallback callback,
    shell_integration::DefaultWebClientState state) {
  if (state == shell_integration::IS_DEFAULT) {
    asked_ = false;
    std::move(callback).Run("default");
  } else if (!shell_integration::CanSetAsDefaultBrowser()) {
    std::move(callback).Run("unavailable");
  } else {
    std::move(callback).Run(asked_ ? "asked" : "not-default");
  }
}

void LoaferMovingIn::MakeDefault(DefaultBrowserCallback callback) {
  if (const std::string fake = FakeSwitch(); !fake.empty()) {
    if (fake == "ask" && !Fake().made) {
      Fake().pending = true;
      std::move(callback).Run("asked");
      return;
    }
    if (fake == "no") {
      Fake().made = true;
    }
    std::move(callback).Run(FakeState(fake));
    return;
  }
  if (DefaultBrowserIsDisabledByPolicy()) {
    std::move(callback).Run("policy");
    return;
  }
  controller_ = default_browser::DefaultBrowserManager::CreateControllerFor(
      default_browser::DefaultBrowserEntrypointType::kSettingsPage);
  if (!controller_) {
    std::move(callback).Run("unavailable");
    return;
  }
  controller_->OnShown();
  // On Windows the setter opens Windows' Settings and comes back before the
  // user has chosen: the step says so, and asks again until it's done.
  asked_ = shell_integration::GetDefaultBrowserSetPermission() ==
           shell_integration::SET_DEFAULT_INTERACTIVE;
  controller_->OnAccepted(base::BindOnce(&LoaferMovingIn::OnDefaultState,
                                         weak_factory_.GetWeakPtr(),
                                         std::move(callback)));
}

// --- the sources -----------------------------------------------------------

void LoaferMovingIn::Sources(SourcesCallback callback) {
  if (pending_reply_) {
    std::move(pending_reply_).Run({});
  }
  icon_tracker_.TryCancelAll();
  pending_icons_ = 0;
  // A new list each time the step shows: a browser installed or a file
  // changed since is found. Not while an import reads from the old one.
  if (!host_) {
    importer_list_ = std::make_unique<ImporterList>();
  }
  if (host_ && importer_list_) {
    SourcesFound(std::move(callback));
    return;
  }
  importer_list_->DetectSourceProfiles(
      g_browser_process->GetApplicationLocale(),
      /*include_interactive_profiles=*/false,
      base::BindOnce(&LoaferMovingIn::SourcesFound, weak_factory_.GetWeakPtr(),
                     std::move(callback)));
}

void LoaferMovingIn::SourcesFound(SourcesCallback callback) {
  listed_.clear();
  std::vector<user_data_importer::SourceProfile> profiles;
  for (size_t i = 0; i < importer_list_->count(); ++i) {
    const user_data_importer::SourceProfile& source =
        importer_list_->GetSourceProfileAt(i);
    // Internet Explorer is listed on every Windows and the old Edge's store
    // is long gone: neither is a browser anyone is moving from now. They
    // stay in Settings' list.
    if (source.importer_type != user_data_importer::TYPE_FIREFOX &&
        source.importer_type != user_data_importer::TYPE_LOAFER_CHROMIUM) {
      continue;
    }
    listed_.push_back(static_cast<int32_t>(i));
    profiles.push_back(source);
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(
          [](std::vector<user_data_importer::SourceProfile> profiles) {
            const std::string default_key = loafer::DefaultBrowserKey();
            std::vector<Found> found;
            for (const auto& source : profiles) {
              Found f;
              f.is_default = !default_key.empty() &&
                             loafer::BrowserKeyOf(source) == default_key;
              const base::FilePath icon = loafer::BrowserIconSource(source);
              if (icon.MatchesExtension(FILE_PATH_LITERAL(".png"))) {
                std::optional<int64_t> size = base::GetFileSize(icon);
                std::string bytes;
                if (size && *size <= kMaxIconBytes &&
                    base::ReadFileToString(icon, &bytes)) {
                  f.icon = PngDataUrl(base::as_byte_span(bytes));
                }
              } else if (!icon.empty()) {
                f.exe = icon;
              }
              found.push_back(std::move(f));
            }
            return found;
          },
          std::move(profiles)),
      base::BindOnce(&LoaferMovingIn::IconsFound, weak_factory_.GetWeakPtr(),
                     std::move(callback)));
}

void LoaferMovingIn::IconsFound(SourcesCallback callback,
                                std::vector<Found> found) {
  pending_sources_.clear();
  for (size_t i = 0; i < listed_.size() && i < found.size(); ++i) {
    const user_data_importer::SourceProfile& source =
        importer_list_->GetSourceProfileAt(listed_[i]);
    auto s = loafer_commandbar::mojom::QuickStartSource::New();
    s->index = static_cast<int32_t>(i);
    s->key = loafer::BrowserKeyOf(source);
    s->name = ShownName(source);
    s->profile = base::UTF16ToUTF8(source.profile);
    s->icon = found[i].icon;
    s->is_default = found[i].is_default;
    s->passwords_as_file =
        source.importer_type == user_data_importer::TYPE_LOAFER_CHROMIUM;
    const uint16_t items = source.services_supported;
    s->bookmarks = items & user_data_importer::FAVORITES;
    s->history = items & user_data_importer::HISTORY;
    s->search = items & user_data_importer::SEARCH_ENGINES;
    s->autofill = items & user_data_importer::AUTOFILL_FORM_DATA;
    s->passwords =
        (items & user_data_importer::PASSWORDS) || s->passwords_as_file;
    pending_sources_.push_back(std::move(s));
  }
  pending_reply_ = std::move(callback);
  for (size_t i = 0; i < found.size() && i < pending_sources_.size(); ++i) {
    if (found[i].exe.empty() || !g_browser_process->icon_manager()) {
      continue;
    }
    ++pending_icons_;
    g_browser_process->icon_manager()->LoadIcon(
        found[i].exe, IconLoader::LARGE, /*scale=*/1.0f,
        base::BindOnce(&LoaferMovingIn::ExeIconLoaded,
                       weak_factory_.GetWeakPtr(), i),
        &icon_tracker_);
  }
  if (!pending_icons_) {
    ReplySources();
  }
}

void LoaferMovingIn::ExeIconLoaded(size_t at, gfx::Image image) {
  if (at < pending_sources_.size() && !image.IsEmpty()) {
    if (scoped_refptr<base::RefCountedMemory> png = image.As1xPNGBytes();
        png && png->size()) {
      pending_sources_[at]->icon =
          PngDataUrl(base::span<const uint8_t>(*png));
    }
  }
  if (pending_icons_ && --pending_icons_ == 0) {
    ReplySources();
  }
}

void LoaferMovingIn::ReplySources() {
  if (pending_reply_) {
    std::move(pending_reply_).Run(std::move(pending_sources_));
  }
  pending_sources_.clear();
}

// --- bringing things over ---------------------------------------------------

void LoaferMovingIn::Import(int32_t index,
                            const std::vector<std::string>& items) {
  if (host_ || !importer_list_ || index < 0 ||
      static_cast<size_t>(index) >= listed_.size()) {
    return;
  }
  const user_data_importer::SourceProfile& source =
      importer_list_->GetSourceProfileAt(listed_[index]);
  uint16_t mask = 0;
  for (const std::string& item : items) {
    mask |= ItemBit(item);
  }
  mask &= source.services_supported;
  if (!mask) {
    return;
  }
  const std::string from = ShownName(source);
  StartImport(source, mask, from, "From " + from);
}

void LoaferMovingIn::StartImport(
    const user_data_importer::SourceProfile& source,
    uint16_t items,
    const std::string& from,
    const std::string& folder) {
  BeginFrom(from);
  error_.clear();
  item_.clear();
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(profile());
  const int32_t space =
      spaces ? spaces->GetActiveSpace(browser_->GetSessionID().id()) : 0;
  auto writer = base::MakeRefCounted<Writer>(
      profile(), space, folder,
      base::BindRepeating(&LoaferMovingIn::Counted,
                          weak_factory_.GetWeakPtr()));
  host_ = new ExternalProcessImporterHost();
  host_->set_observer(this);
  if (contents_) {
    host_->set_parent_window(contents_->GetTopLevelNativeWindow());
  }
  host_->StartImportSettings(source, profile(), items, writer.get());
  SendState();
}

void LoaferMovingIn::ImportFile(const std::string& kind, int32_t source) {
  if (kind != "bookmarks" && kind != "passwords") {
    return;
  }
  if (file_dialog_ || (kind == "bookmarks" && host_) ||
      (kind == "passwords" && passwords_running_)) {
    return;
  }
  file_kind_ = kind;
  // The passwords of a browser on the page's list: counted with what came
  // from it.
  file_from_.clear();
  if (importer_list_ && source >= 0 &&
      static_cast<size_t>(source) < listed_.size()) {
    file_from_ = ShownName(importer_list_->GetSourceProfileAt(listed_[source]));
  }

  const base::CommandLine& cl = *base::CommandLine::ForCurrentProcess();
  const char* test_switch =
      kind == "bookmarks" ? kImportFileSwitch : kImportPasswordsSwitch;
  if (cl.HasSwitch(test_switch)) {
    FileSelected(ui::SelectedFileInfo(cl.GetSwitchValuePath(test_switch)), 0);
    return;
  }

  ui::SelectFileDialog::FileTypeInfo types;
  if (kind == "bookmarks") {
    types.extensions = {{FILE_PATH_LITERAL("html"), FILE_PATH_LITERAL("htm")}};
  } else {
    types.extensions = {{FILE_PATH_LITERAL("csv")}};
  }
  types.include_all_files = true;
  file_dialog_ = ui::SelectFileDialog::Create(
      this, contents_ ? std::make_unique<ChromeSelectFilePolicy>(contents_)
                      : nullptr);
  base::FilePath downloads;
  file_dialog_->SelectFile(
      ui::SelectFileDialog::SELECT_OPEN_FILE,
      kind == "bookmarks" ? u"Choose your bookmarks file"
                          : u"Choose your passwords file",
      downloads, &types, 1, base::FilePath::StringType(),
      contents_ ? contents_->GetTopLevelNativeWindow() : gfx::NativeWindow());
}

void LoaferMovingIn::FileSelected(const ui::SelectedFileInfo& file,
                                  int index) {
  file_dialog_ = nullptr;
  const std::string kind = std::exchange(file_kind_, std::string());
  if (kind == "passwords") {
    ImportPasswords(file.path());
    return;
  }
  if (kind == "bookmarks" && !host_) {
    user_data_importer::SourceProfile source;
    source.importer_name = u"a file";
    source.importer_type = user_data_importer::TYPE_BOOKMARKS_FILE;
    source.source_path = file.path();
    source.services_supported = user_data_importer::FAVORITES;
    StartImport(source, user_data_importer::FAVORITES,
                file_from_.empty() ? "a file" : file_from_,
                "Imported bookmarks");
  }
}

void LoaferMovingIn::FileSelectionCanceled() {
  file_dialog_ = nullptr;
  file_kind_.clear();
}

void LoaferMovingIn::ImportPasswords(const base::FilePath& path) {
  if (!presenter_) {
    presenter_ = std::make_unique<password_manager::SavedPasswordsPresenter>(
        AffiliationServiceFactory::GetForProfile(profile()),
        ProfilePasswordStoreFactory::GetForProfile(
            profile(), ServiceAccessType::EXPLICIT_ACCESS),
        AccountPasswordStoreFactory::GetForProfile(
            profile(), ServiceAccessType::EXPLICIT_ACCESS));
    presenter_->Init();
    password_importer_ =
        std::make_unique<password_manager::PasswordImporter>(*presenter_);
  }
  BeginFrom(file_from_.empty() ? "a file" : file_from_);
  error_.clear();
  passwords_running_ = true;
  SendState();
  password_importer_->Import(
      path, password_manager::PasswordForm::Store::kProfileStore,
      base::BindOnce(&LoaferMovingIn::PasswordsImported,
                     weak_factory_.GetWeakPtr()));
}

void LoaferMovingIn::PasswordsImported(
    const password_manager::ImportResults& results) {
  passwords_running_ = false;
  using Status = password_manager::ImportResults::Status;
  switch (results.status) {
    case Status::SUCCESS:
    case Status::CONFLICTS:
      counts_.passwords += static_cast<int>(results.number_imported);
      break;
    case Status::BAD_FORMAT:
      error_ = "That file isn't a passwords export.";
      break;
    case Status::IO_ERROR:
      error_ = "That file couldn't be read.";
      break;
    case Status::MAX_FILE_SIZE:
      error_ = "That file is too big to be a passwords export.";
      break;
    case Status::NUM_PASSWORDS_EXCEEDED:
      error_ = "That file has more passwords than can come over at once.";
      break;
    default:
      error_ = "The passwords couldn't be brought over.";
      break;
  }
  SendState();
}

void LoaferMovingIn::Counted(const Counts& counts) {
  counts_.bookmarks += counts.bookmarks;
  counts_.history += counts.history;
  counts_.search += counts.search;
  counts_.autofill += counts.autofill;
  counts_.passwords += counts.passwords;
  if (!counts.folder.empty()) {
    counts_.space = counts.space;
    counts_.folder = counts.folder;
  }
  SendState();
}

void LoaferMovingIn::BeginFrom(const std::string& from) {
  if (from != from_) {
    counts_ = Counts();
    from_ = from;
  }
}

void LoaferMovingIn::ImportStarted() {
  SendState();
}

void LoaferMovingIn::ImportItemStarted(ImportItem item) {
  item_ = ItemName(item);
  SendState();
}

void LoaferMovingIn::ImportItemEnded(ImportItem item) {}

void LoaferMovingIn::ImportEnded() {
  // The host deletes itself after this.
  host_ = nullptr;
  item_.clear();
  SendState();
}

void LoaferMovingIn::SendState() {
  auto state = loafer_commandbar::mojom::QuickStartImportState::New();
  state->running = !!host_ || passwords_running_;
  state->from = from_;
  state->item = passwords_running_ && !host_ ? "passwords" : item_;
  state->bookmarks = counts_.bookmarks;
  state->history = counts_.history;
  state->search = counts_.search;
  state->autofill = counts_.autofill;
  state->passwords = counts_.passwords;
  state->space = counts_.space;
  state->folder = counts_.folder;
  state->error = error_;
  on_state_.Run(std::move(state));
}
