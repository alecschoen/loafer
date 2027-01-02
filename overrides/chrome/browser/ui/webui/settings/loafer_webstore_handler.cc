#include "chrome/browser/ui/webui/settings/loafer_webstore_handler.h"

#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/extensions/extension_management.h"
#include "chrome/browser/extensions/updater/extension_updater.h"
#include "chrome/browser/profiles/profile.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/web_ui.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/loafer_webstore_mode.h"
#include "extensions/browser/updater/extension_downloader_types.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest.h"
#include "url/gurl.h"

namespace settings {

namespace {

namespace webstore = extensions::loafer_webstore;

// A check that cannot connect retries with backoff for a long while; the page
// says so well before that.
constexpr base::TimeDelta kCheckTimeout = base::Seconds(30);

double ToPageTime(base::Time time) {
  return time.is_null() ? 0.0 : time.InMillisecondsFSinceUnixEpochIgnoringNull();
}

}  // namespace

LoaferWebstoreHandler::LoaferWebstoreHandler(Profile* profile)
    : profile_(profile) {}

LoaferWebstoreHandler::~LoaferWebstoreHandler() = default;

void LoaferWebstoreHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "getLoaferWebstoreState",
      base::BindRepeating(&LoaferWebstoreHandler::HandleGetState,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "setLoaferWebstoreMode",
      base::BindRepeating(&LoaferWebstoreHandler::HandleSetMode,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "checkLoaferExtensionUpdates",
      base::BindRepeating(&LoaferWebstoreHandler::HandleCheck,
                          base::Unretained(this)));
}

void LoaferWebstoreHandler::OnJavascriptAllowed() {
  // The mode also changes from the first-install dialog, and the last check
  // from any check; an open page follows both.
  registrar_.Init(profile_->GetPrefs());
  registrar_.Add(webstore::kModePref,
                 base::BindRepeating(&LoaferWebstoreHandler::OnPrefChanged,
                                     base::Unretained(this)));
  registrar_.Add(webstore::kLastCheckPref,
                 base::BindRepeating(&LoaferWebstoreHandler::OnPrefChanged,
                                     base::Unretained(this)));
  registrar_.Add(webstore::kLastElsewhereCheckPref,
                 base::BindRepeating(&LoaferWebstoreHandler::OnPrefChanged,
                                     base::Unretained(this)));
}

void LoaferWebstoreHandler::OnJavascriptDisallowed() {
  registrar_.RemoveAll();
  // A check still running answers nobody now.
  check_callback_id_.clear();
  check_timeout_.Stop();
  weak_factory_.InvalidateWeakPtrs();
}

LoaferWebstoreHandler::Counts LoaferWebstoreHandler::Count() const {
  // What an update check covers: extensions installed from somewhere that
  // updates them (the store, or an update URL) -- not unpacked ones.
  Counts counts;
  auto* management =
      extensions::ExtensionManagementFactory::GetForBrowserContext(profile_);
  for (const auto& extension : extensions::ExtensionRegistry::Get(profile_)
                                   ->GenerateInstalledExtensionsSet()) {
    if (extensions::Manifest::IsAutoUpdateableLocation(
            extension->location()) &&
        !extension->is_theme() && !extension->is_hosted_app()) {
      const GURL update_url = management->GetEffectiveUpdateURL(*extension);
      if (webstore::IsFromStore(update_url)) {
        ++counts.store;
        counts.came_from_store += update_url.is_empty() ? 0 : 1;
      } else if (webstore::UpdatesFromElsewhere(update_url)) {
        ++counts.elsewhere;
        counts.elsewhere_ids.Append(extension->id());
      } else {
        ++counts.insecure;
      }
    }
  }
  return counts;
}

bool LoaferWebstoreHandler::StoreAnswers() const {
  const Counts counts = Count();
  return counts.elsewhere == 0 ||
         (counts.store > 0 &&
          webstore::GetMode(profile_) != webstore::Mode::kOff);
}

base::DictValue LoaferWebstoreHandler::BuildState() {
  Counts counts = Count();
  base::DictValue marks;
  const auto* prefs = extensions::ExtensionPrefs::Get(profile_);
  for (const auto& extension : extensions::ExtensionRegistry::Get(profile_)
                                   ->GenerateInstalledExtensionsSet()) {
    const extensions::LoaferStoreMarks mark =
        webstore::GetMarks(prefs, extension->id());
    if (mark.any()) {
      marks.Set(extension->id(), mark.malware            ? "malware"
                                 : mark.policy_violation ? "policy"
                                                         : "unwanted");
    }
  }
  base::DictValue state;
  state.Set("mode", static_cast<int>(webstore::GetMode(profile_)));
  state.Set("lastCheck",
            ToPageTime(webstore::GetLastCheck(
                profile_, counts.store > 0 || counts.elsewhere == 0)));
  state.Set("checking", !check_callback_id_.empty());
  state.Set("updatable", counts.store + counts.elsewhere + counts.insecure);
  state.Set("storeCount", counts.store);
  state.Set("cameFromStoreCount", counts.came_from_store);
  state.Set("elsewhereCount", counts.elsewhere);
  state.Set("elsewhere", std::move(counts.elsewhere_ids));
  state.Set("insecureCount", counts.insecure);
  state.Set("lastElsewhereCheck",
            ToPageTime(webstore::GetLastCheck(profile_, /*store=*/false)));
  state.Set("marks", std::move(marks));
  return state;
}

void LoaferWebstoreHandler::HandleGetState(const base::ListValue& args) {
  AllowJavascript();
  ResolveJavascriptCallback(args[0], BuildState());
}

void LoaferWebstoreHandler::HandleSetMode(const base::ListValue& args) {
  AllowJavascript();
  const int value = args[0].GetIfInt().value_or(0);
  const webstore::Mode mode = value == 1   ? webstore::Mode::kAutomatic
                              : value == 2 ? webstore::Mode::kOnRequest
                                           : webstore::Mode::kOff;
  const webstore::Mode was = webstore::GetMode(profile_);
  webstore::SetMode(profile_, mode);
  // Automatic from now, not from the next scheduled check, hours away.
  // Leaving automatic needs nothing: every check asks the mode first.
  auto* updater = extensions::ExtensionUpdater::Get(profile_);
  if (mode == webstore::Mode::kAutomatic && was != mode && updater &&
      updater->enabled()) {
    updater->CheckSoon();
  }
}

void LoaferWebstoreHandler::HandleCheck(const base::ListValue& args) {
  AllowJavascript();
  const base::Value& callback_id = args[0];
  // With the store off, those from elsewhere are still checked.
  const Counts counts = Count();
  if (webstore::GetMode(profile_) == webstore::Mode::kOff &&
      counts.elsewhere == 0) {
    ResolveJavascriptCallback(callback_id, base::Value("off"));
    return;
  }
  if (counts.store + counts.elsewhere == 0) {
    ResolveJavascriptCallback(callback_id, base::Value("nothing"));
    return;
  }
  auto* updater = extensions::ExtensionUpdater::Get(profile_);
  if (!updater || !updater->enabled()) {
    ResolveJavascriptCallback(callback_id, base::Value("unreachable"));
    return;
  }
  if (!check_callback_id_.empty()) {
    // One check at a time (the page disables its button meanwhile).
    ResolveJavascriptCallback(callback_id, base::Value("checking"));
    return;
  }
  check_callback_id_ = callback_id.GetString();
  ++check_number_;
  check_store_ = StoreAnswers();
  check_started_last_ = webstore::GetLastCheck(profile_, check_store_);
  check_timeout_.Start(FROM_HERE, kCheckTimeout,
                       base::BindOnce(&LoaferWebstoreHandler::FinishCheck,
                                      weak_factory_.GetWeakPtr(),
                                      check_number_));
  FireWebUIListener("loafer-webstore-changed", BuildState());

  // As the extensions page's Update does: a foreground check, which is what
  // on request lets through.
  extensions::ExtensionUpdater::CheckParams params;
  params.fetch_priority = extensions::DownloadFetchPriority::kForeground;
  params.install_immediately = true;
  params.callback = base::BindOnce(&LoaferWebstoreHandler::FinishCheck,
                                   weak_factory_.GetWeakPtr(), check_number_);
  updater->CheckNow(std::move(params));
}

void LoaferWebstoreHandler::FinishCheck(int number) {
  // A check answered early still has its updater callback and timeout to
  // come; they must not finish a later one.
  if (check_callback_id_.empty() || number != check_number_) {
    return;
  }
  const bool reached =
      webstore::GetLastCheck(profile_, check_store_) > check_started_last_;
  const std::string callback_id = std::move(check_callback_id_);
  check_callback_id_.clear();
  check_timeout_.Stop();
  ResolveJavascriptCallback(base::Value(callback_id),
                            base::Value(reached ? "checked" : "unreachable"));
  FireWebUIListener("loafer-webstore-changed", BuildState());
}

void LoaferWebstoreHandler::OnPrefChanged() {
  if (!check_callback_id_.empty() &&
      webstore::GetLastCheck(profile_, check_store_) > check_started_last_) {
    FinishCheck(check_number_);  // Fires the new state itself.
    return;
  }
  FireWebUIListener("loafer-webstore-changed", BuildState());
}

}  // namespace settings
