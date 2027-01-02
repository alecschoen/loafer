#include "chrome/browser/ui/webui/settings/loafer_shortcuts_handler.h"

#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/web_ui.h"
#include "ui/base/accelerators/accelerator.h"

namespace settings {

namespace {

// The commands a person is likely to want to rebind, with readable names,
// in the groups Settings > Shortcuts shows them in (LOAF-405), in order:
// the page draws a heading and a card per group as it first meets it. A new
// command goes in its group here. English literals for now (i18n is a later
// pass). A command missing here is still rebindable through the API, just
// not listed.
struct NamedCommand {
  int id;
  const char* name;
  const char* group;
};
constexpr NamedCommand kCommands[] = {
    {IDC_LOAFER_COMMAND_BAR, "Command bar", "loafer"},
    {IDC_LOAFER_TOGGLE_SIDEBAR, "Show or hide the sidebar", "loafer"},
    {IDC_LOAFER_TOGGLE_TOOLBAR, "Show or hide the toolbar", "loafer"},
    // LOAF-498: Loafer's own updates, as the command bar offers them.
    {IDC_LOAFER_CHECK_FOR_UPDATES, "Check for updates", "loafer"},
    {IDC_LOAFER_RESTART_TO_UPDATE, "Restart to update", "loafer"},
    {IDC_LOAFER_NEXT_SPACE, "Next space", "spaces"},
    {IDC_LOAFER_PREVIOUS_SPACE, "Previous space", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_1, "Space 1", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_2, "Space 2", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_3, "Space 3", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_4, "Space 4", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_5, "Space 5", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_6, "Space 6", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_7, "Space 7", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_8, "Space 8", "spaces"},
    {IDC_LOAFER_SELECT_SPACE_9, "Space 9", "spaces"},
    {IDC_LOAFER_CLEAR_SPACE, "Clear unpinned tabs", "spaces"},
    {IDC_NEW_TAB, "New tab", "tabs"},
    {IDC_CLOSE_TAB, "Close tab", "tabs"},
    {IDC_RESTORE_TAB, "Reopen closed tab", "tabs"},
    {IDC_SELECT_NEXT_TAB, "Next tab", "tabs"},
    {IDC_SELECT_PREVIOUS_TAB, "Previous tab", "tabs"},
    {IDC_MOVE_TAB_NEXT, "Move tab right", "tabs"},
    {IDC_MOVE_TAB_PREVIOUS, "Move tab left", "tabs"},
    {IDC_DUPLICATE_TAB, "Duplicate tab", "tabs"},
    {IDC_LOAFER_TOGGLE_PIN, "Pin or unpin tab", "tabs"},
    {IDC_LOAFER_UNLOAD_OTHER_TABS, "Unload other tabs", "tabs"},
    {IDC_LOAFER_UNLOAD_SPACE, "Unload this space", "tabs"},
    {IDC_NEW_SPLIT_TAB, "Split view", "split"},
    {IDC_LOAFER_CLOSE_SPLIT, "Close split view", "split"},
    {IDC_LOAFER_FOCUS_SPLIT_1, "Focus first half of split", "split"},
    {IDC_LOAFER_FOCUS_SPLIT_2, "Focus second half of split", "split"},
    {IDC_NEW_WINDOW, "New window", "windows"},
    {IDC_NEW_INCOGNITO_WINDOW, "New private window", "windows"},
    {IDC_LOAFER_NEW_LINK_WINDOW, "New small window", "windows"},  // LOAF-504
    {IDC_LOAFER_OPEN_IN_MAIN_WINDOW, "Open in the main window", "windows"},
    {IDC_CLOSE_WINDOW, "Close window", "windows"},
    {IDC_FULLSCREEN, "Fullscreen", "windows"},
    {IDC_BACK, "Back", "page"},
    {IDC_FORWARD, "Forward", "page"},
    {IDC_RELOAD, "Reload", "page"},
    {IDC_RELOAD_BYPASSING_CACHE, "Reload ignoring cache", "page"},
    {IDC_STOP, "Stop loading", "page"},
    {IDC_HOME, "Home", "page"},
    {IDC_FIND, "Find in page", "page"},
    {IDC_FIND_NEXT, "Find next", "page"},
    {IDC_FIND_PREVIOUS, "Find previous", "page"},
    {IDC_ZOOM_PLUS, "Zoom in", "page"},
    {IDC_ZOOM_MINUS, "Zoom out", "page"},
    {IDC_ZOOM_NORMAL, "Reset zoom", "page"},
    {IDC_COPY_URL, "Copy link", "page"},
    {IDC_FOCUS_LOCATION, "Focus address bar", "page"},
    {IDC_FOCUS_SEARCH, "Search", "page"},
    {IDC_SAVE_PAGE, "Save page", "page"},
    {IDC_PRINT, "Print", "page"},
    {IDC_LOAFER_PICTURE_IN_PICTURE, "Picture in picture", "page"},
    {IDC_LOAFER_READER_VIEW, "Reader view", "page"},
    {IDC_LOAFER_SCREENSHOT, "Screenshot", "page"},
    {IDC_LOAFER_SCREENSHOT_FULL_PAGE, "Full page screenshot", "page"},
    {IDC_BOOKMARK_THIS_TAB, "Bookmark this tab", "data"},
    {IDC_SHOW_BOOKMARK_BAR, "Show bookmarks bar", "data"},
    {IDC_SHOW_BOOKMARK_MANAGER, "Bookmark manager", "data"},
    {IDC_SHOW_HISTORY, "History", "data"},
    {IDC_SHOW_DOWNLOADS, "Downloads", "data"},
    {IDC_CLEAR_BROWSING_DATA, "Clear browsing data", "data"},
    {IDC_OPTIONS, "Settings", "tools"},
    {IDC_TASK_MANAGER, "Task manager", "tools"},
    {IDC_DEV_TOOLS, "Developer tools", "tools"},
    {IDC_DEV_TOOLS_CONSOLE, "JavaScript console", "tools"},
    {IDC_DEV_TOOLS_INSPECT, "Inspect element", "tools"},
    {IDC_VIEW_SOURCE, "View page source", "tools"},
    {IDC_OPEN_FILE, "Open file", "tools"},
    {IDC_SHOW_APP_MENU, "Open the menu", "tools"},
    {IDC_EXIT, "Quit", "tools"},
};

std::string ShortcutText(const std::optional<ui::Accelerator>& a) {
  if (!a || a->key_code() == ui::VKEY_UNKNOWN) {
    return std::string();
  }
  // Punctuation as the key shows it: Chromium names these "Comma" and the
  // like on Linux; Ctrl+, reads as it's pressed (LOAF-190).
  std::string text = base::UTF16ToUTF8(loafer::shortcuts::KeyText(*a));
  static constexpr std::pair<const char*, const char*> kKeys[] = {
      {"+Comma", "+,"},     {"+Period", "+."}, {"+Slash", "+/"},
      {"+Semicolon", "+;"}, {"+Minus", "+-"},  {"+Equal", "+="},
  };
  for (const auto& [name, key] : kKeys) {
    if (base::EndsWith(text, name)) {
      text = text.substr(0, text.size() - strlen(name)) + key;
      break;
    }
  }
  return text;
}

}  // namespace

LoaferShortcutsHandler::LoaferShortcutsHandler() = default;
LoaferShortcutsHandler::~LoaferShortcutsHandler() = default;

void LoaferShortcutsHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "getLoaferShortcuts",
      base::BindRepeating(&LoaferShortcutsHandler::HandleGet,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "setLoaferShortcut",
      base::BindRepeating(&LoaferShortcutsHandler::HandleSet,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "disableLoaferShortcut",
      base::BindRepeating(&LoaferShortcutsHandler::HandleDisable,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "resetLoaferShortcut",
      base::BindRepeating(&LoaferShortcutsHandler::HandleReset,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "resetAllLoaferShortcuts",
      base::BindRepeating(&LoaferShortcutsHandler::HandleResetAll,
                          base::Unretained(this)));
}

void LoaferShortcutsHandler::OnJavascriptAllowed() {
  if (g_browser_process && g_browser_process->local_state()) {
    registrar_.Init(g_browser_process->local_state());
    registrar_.Add(loafer::shortcuts::kPrefName,
                   base::BindRepeating(&LoaferShortcutsHandler::OnPrefChanged,
                                       base::Unretained(this)));
  }
}

void LoaferShortcutsHandler::OnJavascriptDisallowed() {
  registrar_.RemoveAll();
}

base::ListValue LoaferShortcutsHandler::BuildList() {
  base::ListValue list;
  for (const NamedCommand& c : kCommands) {
    std::optional<ui::Accelerator> def = loafer::shortcuts::GetDefault(c.id);
    std::optional<ui::Accelerator> user = loafer::shortcuts::GetOverride(c.id);
    if (!user && !loafer::shortcuts::IsBindable(c.id)) {
      continue;  // not bound in this build (platform-specific command)
    }
    const bool disabled = user && user->key_code() == ui::VKEY_UNKNOWN;
    const std::optional<ui::Accelerator>& current = user ? user : def;
    base::DictValue d;
    d.Set("id", c.id);
    d.Set("name", c.name);
    d.Set("group", c.group);
    d.Set("defaultText", ShortcutText(def));
    d.Set("currentText", disabled ? std::string() : ShortcutText(current));
    d.Set("isDefault", !user.has_value());
    d.Set("disabled", disabled);
    list.Append(std::move(d));
  }
  return list;
}

void LoaferShortcutsHandler::HandleGet(const base::ListValue& args) {
  AllowJavascript();
  CHECK_EQ(1u, args.size());
  ResolveJavascriptCallback(args[0], BuildList());
}

void LoaferShortcutsHandler::HandleSet(const base::ListValue& args) {
  AllowJavascript();
  CHECK_EQ(3u, args.size());
  const int id = args[0].GetInt();
  const int key = args[1].GetInt();
  const int mods = args[2].GetInt();
  loafer::shortcuts::SetOverride(
      id, ui::Accelerator(static_cast<ui::KeyboardCode>(key), mods));
}

void LoaferShortcutsHandler::HandleDisable(const base::ListValue& args) {
  AllowJavascript();
  CHECK_EQ(1u, args.size());
  loafer::shortcuts::SetDisabled(args[0].GetInt());
}

void LoaferShortcutsHandler::HandleReset(const base::ListValue& args) {
  AllowJavascript();
  CHECK_EQ(1u, args.size());
  loafer::shortcuts::ResetOverride(args[0].GetInt());
}

void LoaferShortcutsHandler::HandleResetAll(const base::ListValue& args) {
  AllowJavascript();
  loafer::shortcuts::ResetAll();
}

void LoaferShortcutsHandler::OnPrefChanged() {
  FireWebUIListener("loafer-shortcuts-changed", BuildList());
}

}  // namespace settings
