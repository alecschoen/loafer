#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"

#include <string>

#include "base/strings/string_number_conversions.h"
#include "base/values.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/browser_process.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"

namespace loafer::shortcuts {

const char kPrefName[] = "loafer.shortcuts";

namespace {

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

std::string Key(int command_id) {
  return base::NumberToString(command_id);
}

}  // namespace

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kPrefName);
}

void ApplyOverrides(std::vector<AcceleratorMapping>* accelerators) {
  PrefService* ls = LocalState();
  if (!ls) {
    return;
  }
  const base::DictValue& d = ls->GetDict(kPrefName);
  if (d.empty()) {
    return;
  }
  std::vector<AcceleratorMapping> out;
  std::vector<AcceleratorMapping> user;
  for (const auto [key, value] : d) {
    const base::DictValue* o = value.GetIfDict();
    int id = 0;
    if (!o || !base::StringToInt(key, &id) || o->FindBool("disabled").value_or(false)) {
      continue;
    }
    std::optional<int> k = o->FindInt("key");
    std::optional<int> mods = o->FindInt("mods");
    if (k && mods) {
      user.push_back({static_cast<ui::KeyboardCode>(*k), *mods, id});
    }
  }
  for (const AcceleratorMapping& m : *accelerators) {
    if (d.FindDict(Key(m.command_id))) {
      continue;  // overridden or disabled: the default entry goes away
    }
    bool collides = false;
    for (const AcceleratorMapping& u : user) {
      if (u.keycode == m.keycode && u.modifiers == m.modifiers) {
        collides = true;  // the user's chord wins
        break;
      }
    }
    if (!collides) {
      out.push_back(m);
    }
  }
  out.insert(out.end(), user.begin(), user.end());
  *accelerators = std::move(out);
}

std::optional<ui::Accelerator> GetDefault(int command_id) {
  for (const AcceleratorMapping& m : GetDefaultAcceleratorList()) {
    if (m.command_id == command_id) {
      return ui::Accelerator(m.keycode, m.modifiers);
    }
  }
  return std::nullopt;
}

bool IsBindable(int command_id) {
  // No default key, but in Settings > Shortcuts to be given one.
  switch (command_id) {
    case IDC_LOAFER_UNLOAD_OTHER_TABS:  // LOAF-401
    case IDC_LOAFER_UNLOAD_SPACE:
    case IDC_LOAFER_SCREENSHOT_FULL_PAGE:  // LOAF-395, listed since LOAF-405
    case IDC_LOAFER_TOGGLE_TOOLBAR:        // LOAF-191
    case IDC_LOAFER_OPEN_IN_MAIN_WINDOW:   // LOAF-504, a small window's
    case IDC_LOAFER_CHECK_FOR_UPDATES:     // LOAF-498
    case IDC_LOAFER_RESTART_TO_UPDATE:
      return true;
    default:
      return GetDefault(command_id).has_value();
  }
}

std::optional<ui::Accelerator> GetOverride(int command_id) {
  PrefService* ls = LocalState();
  if (!ls) {
    return std::nullopt;
  }
  const base::DictValue* o = ls->GetDict(kPrefName).FindDict(Key(command_id));
  if (!o) {
    return std::nullopt;
  }
  if (o->FindBool("disabled").value_or(false)) {
    return ui::Accelerator();
  }
  std::optional<int> k = o->FindInt("key");
  std::optional<int> mods = o->FindInt("mods");
  if (k && mods) {
    return ui::Accelerator(static_cast<ui::KeyboardCode>(*k), *mods);
  }
  return std::nullopt;
}

namespace {
void WriteEntry(int command_id, base::DictValue entry) {
  PrefService* ls = LocalState();
  if (!ls) {
    return;
  }
  ScopedDictPrefUpdate update(ls, kPrefName);
  update->Set(Key(command_id), std::move(entry));
}
}  // namespace

bool SetOverride(int command_id, const ui::Accelerator& accelerator) {
  if (!IsBindable(command_id) && !GetOverride(command_id)) {
    return false;  // not a command the table knows
  }
  base::DictValue entry;
  entry.Set("key", static_cast<int>(accelerator.key_code()));
  entry.Set("mods", accelerator.modifiers());
  WriteEntry(command_id, std::move(entry));
  return true;
}

bool SetDisabled(int command_id) {
  if (!IsBindable(command_id) && !GetOverride(command_id)) {
    return false;
  }
  base::DictValue entry;
  entry.Set("disabled", true);
  WriteEntry(command_id, std::move(entry));
  return true;
}

void ResetOverride(int command_id) {
  if (PrefService* ls = LocalState()) {
    ScopedDictPrefUpdate update(ls, kPrefName);
    update->Remove(Key(command_id));
  }
}

void ResetAll() {
  if (PrefService* ls = LocalState()) {
    ls->ClearPref(kPrefName);
  }
}

std::u16string KeyText(const ui::Accelerator& key) {
  const int f = key.key_code() - ui::VKEY_F1 + 1;
  if (f < 1 || f > 24) {
    return key.GetShortcutText();
  }
  // F1's, its last figure put right.
  std::u16string text =
      ui::Accelerator(ui::VKEY_F1, key.modifiers()).GetShortcutText();
  if (!text.empty()) {
    text.pop_back();
  }
  return text + base::NumberToString16(f);
}

std::u16string ShortcutText(int command_id) {
  if (std::optional<ui::Accelerator> key = GetOverride(command_id)) {
    // An empty override is a key switched off.
    return key->key_code() != ui::VKEY_UNKNOWN ? KeyText(*key)
                                               : std::u16string();
  }
  // The first default with something to read: a command's first entry can
  // be a media key with none (New Tab's, before Ctrl+T).
  for (const AcceleratorMapping& m : GetDefaultAcceleratorList()) {
    if (m.command_id == command_id) {
      std::u16string text = KeyText(ui::Accelerator(m.keycode, m.modifiers));
      if (!text.empty()) {
        return text;
      }
    }
  }
  return std::u16string();
}

bool IsKeyFor(int command_id, const ui::Accelerator& accelerator) {
  if (accelerator.key_code() == ui::VKEY_UNKNOWN) {
    return false;
  }
  for (const AcceleratorMapping& m : GetAcceleratorList()) {
    if (m.command_id == command_id &&
        ui::Accelerator(m.keycode, m.modifiers) == accelerator) {
      return true;
    }
  }
  return false;
}

}  // namespace loafer::shortcuts
