// Settings > Shortcuts: list, rebind, disable and reset browser shortcuts.
// Backed by loafer::shortcuts (Local State). Phase C1b of docs/milestone-3.md.

#ifndef CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_SHORTCUTS_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_SHORTCUTS_HANDLER_H_

#include "base/values.h"
#include "chrome/browser/ui/webui/settings/settings_page_ui_handler.h"
#include "components/prefs/pref_change_registrar.h"

namespace settings {

class LoaferShortcutsHandler : public SettingsPageUIHandler {
 public:
  LoaferShortcutsHandler();
  LoaferShortcutsHandler(const LoaferShortcutsHandler&) = delete;
  LoaferShortcutsHandler& operator=(const LoaferShortcutsHandler&) = delete;
  ~LoaferShortcutsHandler() override;

  // SettingsPageUIHandler:
  void RegisterMessages() override;
  void OnJavascriptAllowed() override;
  void OnJavascriptDisallowed() override;

 private:
  base::ListValue BuildList();
  // "getLoaferShortcuts": [callback_id]
  void HandleGet(const base::ListValue& args);
  // "setLoaferShortcut": [command_id, key_code, modifiers]
  void HandleSet(const base::ListValue& args);
  // "disableLoaferShortcut": [command_id]
  void HandleDisable(const base::ListValue& args);
  // "resetLoaferShortcut": [command_id]
  void HandleReset(const base::ListValue& args);
  // "resetAllLoaferShortcuts": []
  void HandleResetAll(const base::ListValue& args);
  void OnPrefChanged();

  PrefChangeRegistrar registrar_;
};

}  // namespace settings

#endif  // CHROME_BROWSER_UI_WEBUI_SETTINGS_LOAFER_SHORTCUTS_HANDLER_H_
