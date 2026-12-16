// Settings > Privacy and security > Extensions from the Chrome Web Store
// (LOAF-91): the store's mode -- off, automatic, or on request -- when
// extensions were last checked for updates, and a check on request.

#ifndef CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WEBSTORE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WEBSTORE_HANDLER_H_

#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/ui/webui/settings/settings_page_ui_handler.h"
#include "components/prefs/pref_change_registrar.h"

class Profile;

namespace settings {

class LoaferWebstoreHandler : public SettingsPageUIHandler {
 public:
  explicit LoaferWebstoreHandler(Profile* profile);
  LoaferWebstoreHandler(const LoaferWebstoreHandler&) = delete;
  LoaferWebstoreHandler& operator=(const LoaferWebstoreHandler&) = delete;
  ~LoaferWebstoreHandler() override;

  // SettingsPageUIHandler:
  void RegisterMessages() override;
  void OnJavascriptAllowed() override;
  void OnJavascriptDisallowed() override;

 private:
  // {mode, lastCheck (ms since the epoch, 0 for never), checking,
  //  updatable (installed extensions that can update)}
  base::DictValue BuildState();
  // "getLoaferWebstoreState": [callback_id]
  void HandleGetState(const base::ListValue& args);
  // "setLoaferWebstoreMode": [mode]
  void HandleSetMode(const base::ListValue& args);
  // "checkLoaferExtensionUpdates": [callback_id] -> "checked",
  // "unreachable", "nothing" or "off"
  void HandleCheck(const base::ListValue& args);
  // The check is answered as soon as an update service has (the last-check
  // pref moves); downloads carry on without holding the page. Otherwise
  // when the check is over, or after half a minute.
  void FinishCheck(int number);
  void OnPrefChanged();

  raw_ptr<Profile> profile_;
  PrefChangeRegistrar registrar_;
  std::string check_callback_id_;
  int check_number_ = 0;
  base::Time check_started_last_;
  base::OneShotTimer check_timeout_;
  base::WeakPtrFactory<LoaferWebstoreHandler> weak_factory_{this};
};

}  // namespace settings

#endif  // CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WEBSTORE_HANDLER_H_
