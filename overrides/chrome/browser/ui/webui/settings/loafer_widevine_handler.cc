#include "chrome/browser/ui/webui/settings/loafer_widevine_handler.h"

#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/component_updater/widevine_cdm_component_installer.h"
#include "chrome/browser/lifetime/application_lifetime.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"
#include "content/public/browser/web_ui.h"

namespace settings {

LoaferWidevineHandler::LoaferWidevineHandler(Profile* profile)
    : profile_(profile) {}

LoaferWidevineHandler::~LoaferWidevineHandler() = default;

void LoaferWidevineHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "getLoaferWidevineState",
      base::BindRepeating(&LoaferWidevineHandler::HandleGetState,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "setLoaferWidevineMode",
      base::BindRepeating(&LoaferWidevineHandler::HandleSetMode,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "checkLoaferWidevine",
      base::BindRepeating(&LoaferWidevineHandler::HandleCheck,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "restartLoafer",
      base::BindRepeating(&LoaferWidevineHandler::HandleRestart,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "clearLoaferWidevineNeverAsk",
      base::BindRepeating(&LoaferWidevineHandler::HandleClearNeverAsk,
                          base::Unretained(this)));
}

void LoaferWidevineHandler::OnJavascriptAllowed() {
  // Checks on Loafer's own schedule, and removals, change the state too.
  subscription_ = component_updater::AddLoaferWidevineObserver(
      base::BindRepeating(&LoaferWidevineHandler::OnChanged,
                          base::Unretained(this)));
  registrar_.Init(profile_->GetPrefs());
  registrar_.Add(loafer::kWidevineNeverAskPref,
                 base::BindRepeating(&LoaferWidevineHandler::OnChanged,
                                     base::Unretained(this)));
}

void LoaferWidevineHandler::OnJavascriptDisallowed() {
  registrar_.RemoveAll();
  subscription_ = {};
  weak_factory_.InvalidateWeakPtrs();
}

base::DictValue LoaferWidevineHandler::BuildState() {
  const component_updater::LoaferWidevineState state =
      component_updater::GetLoaferWidevineState();
  base::DictValue dict;
  dict.Set("mode", state.mode);
  dict.Set("version", state.version);
  dict.Set("lastCheck",
           state.last_check.is_null()
               ? 0.0
               : state.last_check.InMillisecondsFSinceUnixEpochIgnoringNull());
  dict.Set("checking", state.checking);
  dict.Set("restartNeeded", state.restart_needed);
  dict.Set("neverAsk", loafer::CountWidevineNeverAskSites(profile_));
  // LOAF-168: on, with no module in use -- one that no longer fits, or a
  // download that never finished.
  dict.Set("unusable", state.unusable);
  dict.Set("lostVersion", state.lost_version);
  return dict;
}

void LoaferWidevineHandler::HandleGetState(const base::ListValue& args) {
  AllowJavascript();
  ResolveJavascriptCallback(args[0], BuildState());
}

void LoaferWidevineHandler::HandleSetMode(const base::ListValue& args) {
  AllowJavascript();
  const int value = args[0].GetIfInt().value_or(0);
  const int mode = (value == 1 || value == 2) ? value : 0;
  const int was = component_updater::GetLoaferWidevineState().mode;
  component_updater::SetLoaferWidevineMode(mode);
  // Choosing Widevine is the consent to download it: now, in either mode.
  if (was == 0 && mode != 0) {
    component_updater::CheckLoaferWidevineNow(
        base::BindOnce(&LoaferWidevineHandler::OnDownloaded,
                       weak_factory_.GetWeakPtr()));
  }
}

void LoaferWidevineHandler::HandleCheck(const base::ListValue& args) {
  AllowJavascript();
  const std::string callback_id = args[0].GetString();
  component_updater::CheckLoaferWidevineNow(base::BindOnce(
      [](base::WeakPtr<LoaferWidevineHandler> handler,
         const std::string& callback_id, const std::string& result) {
        if (handler) {
          handler->ResolveJavascriptCallback(base::Value(callback_id),
                                             base::Value(result));
        }
      },
      weak_factory_.GetWeakPtr(), callback_id));
}

void LoaferWidevineHandler::HandleRestart(const base::ListValue& args) {
  chrome::AttemptRestart();
}

void LoaferWidevineHandler::HandleClearNeverAsk(const base::ListValue& args) {
  loafer::ClearWidevineNeverAskSites(profile_);
}

void LoaferWidevineHandler::OnChanged() {
  FireWebUIListener("loafer-widevine-changed", BuildState());
}

void LoaferWidevineHandler::OnDownloaded(const std::string& result) {
  FireWebUIListener("loafer-widevine-result", base::Value(result));
}

}  // namespace settings
