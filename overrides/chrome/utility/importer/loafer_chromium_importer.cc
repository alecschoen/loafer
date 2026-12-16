// Loafer: Chrome and its family's profiles, read (LOAF-527). See the header.
#include "chrome/utility/importer/loafer_chromium_importer.h"

#include <algorithm>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/common/importer/importer_autofill_form_data_entry.h"
#include "chrome/common/importer/importer_bridge.h"
#include "components/user_data_importer/common/imported_bookmark_entry.h"
#include "components/user_data_importer/common/importer_data_types.h"
#include "components/user_data_importer/common/importer_url_row.h"
#include "sql/database.h"
#include "sql/statement.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace {

// Chromium's own History database tag: the copy read here is one.
inline constexpr sql::Database::Tag kHistoryTag{"History"};
// And Web Data's.
inline constexpr sql::Database::Tag kWebDataTag{"Web"};

// A history entry or bookmark worth bringing: web pages only, never the
// other browser's own pages (chrome://, edge://, brave://) or its
// extensions'.
bool CanImportURL(const GURL& url) {
  return url.is_valid() && (url.SchemeIs(url::kHttpScheme) ||
                            url.SchemeIs(url::kHttpsScheme) ||
                            url.SchemeIs(url::kFtpScheme) ||
                            url.SchemeIs(url::kFileScheme) ||
                            url.SchemeIs(url::kJavaScriptScheme));
}

// Chromium writes times as microseconds since 1601 (Windows' epoch), in
// History as numbers and in Bookmarks as strings.
base::Time FromChromiumTime(int64_t us) {
  if (us <= 0) {
    return base::Time();
  }
  return base::Time::FromDeltaSinceWindowsEpoch(base::Microseconds(us));
}

base::Time FromChromiumTime(const std::string* us) {
  int64_t value = 0;
  if (!us || !base::StringToInt64(*us, &value)) {
    return base::Time();
  }
  return FromChromiumTime(value);
}

// Walks one bookmark folder's children into `out`, `path` being the folders
// above them.
void WalkBookmarks(const base::DictValue& folder,
                   bool in_toolbar,
                   std::vector<std::u16string>& path,
                   std::vector<user_data_importer::ImportedBookmarkEntry>& out) {
  const base::ListValue* children = folder.FindList("children");
  if (!children) {
    return;
  }
  for (const base::Value& child_value : *children) {
    const base::DictValue* child = child_value.GetIfDict();
    if (!child) {
      continue;
    }
    const std::string* type = child->FindString("type");
    const std::string* name = child->FindString("name");
    const std::u16string title = name ? base::UTF8ToUTF16(*name) : u"";
    if (type && *type == "folder") {
      const base::ListValue* grandchildren = child->FindList("children");
      if (!grandchildren || grandchildren->empty()) {
        // An empty folder is an entry of its own; one with something in it
        // is made by its children's paths, as ProfileWriter builds them.
        user_data_importer::ImportedBookmarkEntry entry;
        entry.in_toolbar = in_toolbar;
        entry.is_folder = true;
        entry.path = path;
        entry.title = title;
        entry.creation_time = FromChromiumTime(child->FindString("date_added"));
        out.push_back(std::move(entry));
        continue;
      }
      path.push_back(title);
      WalkBookmarks(*child, in_toolbar, path, out);
      path.pop_back();
      continue;
    }
    const std::string* url = child->FindString("url");
    if (!url) {
      continue;
    }
    GURL gurl(*url);
    if (!CanImportURL(gurl)) {
      continue;
    }
    user_data_importer::ImportedBookmarkEntry entry;
    entry.in_toolbar = in_toolbar;
    entry.is_folder = false;
    entry.url = std::move(gurl);
    entry.path = path;
    entry.title = title;
    entry.creation_time = FromChromiumTime(child->FindString("date_added"));
    const base::Time last_used =
        FromChromiumTime(child->FindString("date_last_used"));
    if (!last_used.is_null()) {
      entry.last_visit_time = last_used;
    }
    out.push_back(std::move(entry));
  }
}

}  // namespace

LoaferChromiumImporter::LoaferChromiumImporter() = default;

LoaferChromiumImporter::~LoaferChromiumImporter() = default;

void LoaferChromiumImporter::StartImport(
    const user_data_importer::SourceProfile& source_profile,
    uint16_t items,
    ImporterBridge* bridge) {
  bridge_ = bridge;
  source_path_ = source_profile.source_path;
  browser_name_ = source_profile.importer_name;
  // The temp folder for the copies; without one the SQLite parts are
  // skipped, the bookmarks still read.
  (void)copies_.CreateUniqueTempDir();

  bridge_->NotifyStarted();

  if ((items & user_data_importer::FAVORITES) && !cancelled()) {
    bridge_->NotifyItemStarted(user_data_importer::FAVORITES);
    ImportBookmarks();
    bridge_->NotifyItemEnded(user_data_importer::FAVORITES);
  }
  if ((items & user_data_importer::HISTORY) && !cancelled()) {
    bridge_->NotifyItemStarted(user_data_importer::HISTORY);
    ImportHistory();
    bridge_->NotifyItemEnded(user_data_importer::HISTORY);
  }
  if ((items & user_data_importer::SEARCH_ENGINES) && !cancelled()) {
    bridge_->NotifyItemStarted(user_data_importer::SEARCH_ENGINES);
    ImportSearchEngines();
    bridge_->NotifyItemEnded(user_data_importer::SEARCH_ENGINES);
  }
  if ((items & user_data_importer::AUTOFILL_FORM_DATA) && !cancelled()) {
    bridge_->NotifyItemStarted(user_data_importer::AUTOFILL_FORM_DATA);
    ImportAutofillFormData();
    bridge_->NotifyItemEnded(user_data_importer::AUTOFILL_FORM_DATA);
  }

  bridge_->NotifyEnded();
}

base::FilePath LoaferChromiumImporter::CopyOf(
    const base::FilePath::StringType& name) {
  const base::FilePath from = source_path_.Append(name);
  if (!copies_.IsValid() || !base::PathExists(from)) {
    return base::FilePath();
  }
  const base::FilePath to = copies_.GetPath().Append(name);
  if (!base::CopyFile(from, to)) {
    return base::FilePath();
  }
  return to;
}

void LoaferChromiumImporter::ImportBookmarks() {
  std::string json;
  if (!base::ReadFileToString(source_path_.AppendASCII("Bookmarks"), &json)) {
    return;
  }
  std::optional<base::DictValue> file =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  const base::DictValue* roots = file ? file->FindDict("roots") : nullptr;
  if (!roots) {
    return;
  }

  std::vector<user_data_importer::ImportedBookmarkEntry> entries;
  std::vector<std::u16string> path;
  if (const base::DictValue* bar = roots->FindDict("bookmark_bar")) {
    // The bar's entries carry its name first, as Firefox's carry
    // "Bookmarks Toolbar": ProfileWriter skips it when they go straight
    // onto an empty bar, and keeps it as their folder otherwise.
    const std::string* name = bar->FindString("name");
    path.push_back(name ? base::UTF8ToUTF16(*name) : u"Bookmarks bar");
    WalkBookmarks(*bar, /*in_toolbar=*/true, path, entries);
    path.clear();
  }
  // The others go under the "From <browser>" folder as they are, their
  // own root's name dropped: "Other bookmarks" inside it says nothing.
  if (const base::DictValue* other = roots->FindDict("other")) {
    WalkBookmarks(*other, /*in_toolbar=*/false, path, entries);
  }
  if (const base::DictValue* synced = roots->FindDict("synced")) {
    const std::string* name = synced->FindString("name");
    path.push_back(name ? base::UTF8ToUTF16(*name) : u"Mobile bookmarks");
    WalkBookmarks(*synced, /*in_toolbar=*/false, path, entries);
    path.clear();
  }

  if (!entries.empty() && !cancelled()) {
    bridge_->AddBookmarks(entries, u"From " + browser_name_);
  }
}

void LoaferChromiumImporter::ImportHistory() {
  const base::FilePath file = CopyOf(FILE_PATH_LITERAL("History"));
  if (file.empty()) {
    return;
  }
  sql::Database db(kHistoryTag);
  if (!db.Open(file)) {
    return;
  }
  sql::Statement s(db.GetUniqueStatement(
      "SELECT url, title, visit_count, typed_count, last_visit_time, hidden "
      "FROM urls WHERE last_visit_time > 0 ORDER BY last_visit_time DESC"));
  if (!s.is_valid()) {
    return;
  }
  std::vector<user_data_importer::ImporterURLRow> rows;
  while (s.Step() && !cancelled()) {
    GURL url(s.ColumnStringView(0));
    if (!url.SchemeIsHTTPOrHTTPS()) {
      continue;
    }
    user_data_importer::ImporterURLRow row(url);
    row.title = s.ColumnString16(1);
    row.visit_count = std::max(1, s.ColumnInt(2));
    row.typed_count = s.ColumnInt(3);
    row.last_visit = FromChromiumTime(s.ColumnInt64(4));
    row.hidden = s.ColumnInt(5) != 0;
    rows.push_back(std::move(row));
  }
  if (!rows.empty() && !cancelled()) {
    // Firefox's mark, the one "imported from another browser" Chromium has:
    // history::VisitSource has no Chrome of its own.
    bridge_->SetHistoryItems(rows,
                             user_data_importer::VISIT_SOURCE_FIREFOX_IMPORTED);
  }
}

void LoaferChromiumImporter::ImportSearchEngines() {
  const base::FilePath file = CopyOf(FILE_PATH_LITERAL("Web Data"));
  if (file.empty()) {
    return;
  }
  sql::Database db(kWebDataTag);
  if (!db.Open(file)) {
    return;
  }
  // The user's own: not the engines the browser came with
  // (prepopulate_id), not the ones it made by itself from sites visited
  // (safe_for_autoreplace), not its "@" starter pack, nothing a policy set.
  sql::Statement s(db.GetUniqueStatement(
      "SELECT short_name, keyword, url FROM keywords "
      "WHERE prepopulate_id = 0 AND safe_for_autoreplace = 0 "
      "AND created_by_policy = 0"));
  if (!s.is_valid()) {
    return;
  }
  std::vector<user_data_importer::SearchEngineInfo> engines;
  while (s.Step() && !cancelled()) {
    user_data_importer::SearchEngineInfo info;
    info.display_name = s.ColumnString16(0);
    info.keyword = s.ColumnString16(1);
    info.url = s.ColumnString16(2);
    // Google's own replacement terms ({google:baseURL}) mean nothing
    // outside Google's builds, and a keyword starting with "@" is a
    // built-in scope.
    if (info.keyword.empty() || info.url.empty() ||
        base::StartsWith(info.keyword, u"@") ||
        info.url.find(u"{google:") != std::u16string::npos ||
        info.url.find(u"{searchTerms}") == std::u16string::npos) {
      continue;
    }
    // TemplateURLRef::DisplayURLToURLRef turns %s into {searchTerms} and
    // leaves the rest, so the stored form passes through as it is.
    engines.push_back(std::move(info));
  }
  if (!engines.empty() && !cancelled()) {
    bridge_->SetKeywords(engines, /*unique_on_host_and_path=*/true);
  }
}

void LoaferChromiumImporter::ImportAutofillFormData() {
  const base::FilePath file = CopyOf(FILE_PATH_LITERAL("Web Data"));
  if (file.empty()) {
    return;
  }
  sql::Database db(kWebDataTag);
  if (!db.Open(file)) {
    return;
  }
  sql::Statement s(db.GetUniqueStatement(
      "SELECT name, value, count, date_created, date_last_used "
      "FROM autofill"));
  if (!s.is_valid()) {
    return;
  }
  std::vector<ImporterAutofillFormDataEntry> entries;
  while (s.Step() && !cancelled()) {
    ImporterAutofillFormDataEntry entry;
    entry.name = s.ColumnString16(0);
    entry.value = s.ColumnString16(1);
    entry.times_used = s.ColumnInt(2);
    // Autofill's times are seconds since 1970, not History's microseconds.
    entry.first_used = base::Time::FromTimeT(s.ColumnInt64(3));
    entry.last_used = base::Time::FromTimeT(s.ColumnInt64(4));
    if (entry.name.empty() || entry.value.empty()) {
      continue;
    }
    entries.push_back(std::move(entry));
  }
  if (!entries.empty() && !cancelled()) {
    bridge_->SetAutofillFormData(entries);
  }
}
