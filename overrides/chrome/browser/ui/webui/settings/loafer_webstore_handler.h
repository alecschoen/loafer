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
  // How many installed extensions update, and where (LOAF-675).
  struct Counts {
    // From the store, or asked for there because they name no update address.
    int store = 0;
    // Of those, the ones that do name the store.
    int came_from_store = 0;
    // From elsewhere: checked at their own site, whatever the store's mode is.
    int elsewhere = 0;
    base::ListValue elsewhere_ids;
    // From elsewhere too, but never checked: their address isn't https.
    int insecure = 0;
  };
  Counts Count() const;
  // Whether a check started now is over once the store has answered, or, when
  // it only covers extensions from elsewhere, one of their sites.
  bool StoreAnswers() const;
  // {mode, lastCheck (ms since the epoch, 0 for never; the store's as long as
  //  something is from there), checking, updatable (installed extensions that
  //  can update), storeCount, cameFromStoreCount, elsewhereCount, insecureCount,
  //  elsewhere (the ids elsewhereCount counts), lastElsewhereCheck, marks ({extension id: "malware", "policy" or
  //  "unwanted"}, what the store says is wrong with it; only "malware" is
  //  switched off for it)}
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
  // What the running check waits for, and when that last answered before it.
  bool check_store_ = true;
  base::Time check_started_last_;
  base::OneShotTimer check_timeout_;
  base::WeakPtrFactory<LoaferWebstoreHandler> weak_factory_{this};
};

}  // namespace settings

#endif  // CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_WEBSTORE_HANDLER_H_
