// Settings > Privacy and security > Protected content (LOAF-8): Widevine
// behind a choice -- off, automatic, or updates when asked for -- the
// installed version, the last check, a check on request, and the restart
// that finishes an install or a removal.

#ifndef CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WIDEVINE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WIDEVINE_HANDLER_H_

#include <string>

#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "chrome/browser/ui/webui/settings/settings_page_ui_handler.h"
#include "components/prefs/pref_change_registrar.h"

class Profile;

namespace settings {

class LoaferWidevineHandler : public SettingsPageUIHandler {
 public:
  explicit LoaferWidevineHandler(Profile* profile);
  LoaferWidevineHandler(const LoaferWidevineHandler&) = delete;
  LoaferWidevineHandler& operator=(const LoaferWidevineHandler&) = delete;
  ~LoaferWidevineHandler() override;

  // SettingsPageUIHandler:
  void RegisterMessages() override;
  void OnJavascriptAllowed() override;
  void OnJavascriptDisallowed() override;

 private:
  // {mode, version ('' when none), lastCheck (ms since the epoch, 0 for
  //  never), checking, restartNeeded, neverAsk (sites that chose "Never"),
  //  unusable and lostVersion (LOAF-168)}
  base::DictValue BuildState();
  // "getLoaferWidevineState": [callback_id]
  void HandleGetState(const base::ListValue& args);
  // "setLoaferWidevineMode": [mode]. Choosing Widevine downloads it.
  void HandleSetMode(const base::ListValue& args);
  // "checkLoaferWidevine": [callback_id] -> "updated", "current",
  // "unreachable" or "off"
  void HandleCheck(const base::ListValue& args);
  // "restartLoafer": []
  void HandleRestart(const base::ListValue& args);
  // "clearLoaferWidevineNeverAsk": [] -- every site may ask again.
  void HandleClearNeverAsk(const base::ListValue& args);
  void OnChanged();
  void OnDownloaded(const std::string& result);

  const raw_ptr<Profile> profile_;
  // The profile's "Never" list, which a prompt adds to.
  PrefChangeRegistrar registrar_;
  base::CallbackListSubscription subscription_;
  base::WeakPtrFactory<LoaferWidevineHandler> weak_factory_{this};
};

}  // namespace settings

#endif  // CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WIDEVINE_HANDLER_H_
