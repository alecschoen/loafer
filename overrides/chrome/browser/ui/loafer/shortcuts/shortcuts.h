// Loafer's shortcuts, which the person can change (Settings > Shortcuts).
//
// Chromium's browser shortcuts all flow through GetAcceleratorList() in
// chrome/browser/ui/accelerator_table.cc. This adds a user override layer on
// top of that table, stored in Local State (accelerators are per window, not
// per profile), so a rebind applies to every window and shows up in menus.
//
//   loafer.shortcuts = { "<command id>": {"key": <ui::KeyboardCode>,
//                                          "mods": <ui::EventFlags>}
//                        | {"disabled": true} }
//
// A user chord wins over any default chord it collides with.

#ifndef CHROME_BROWSER_UI_LOAFER_SHORTCUTS_SHORTCUTS_H_
#define CHROME_BROWSER_UI_LOAFER_SHORTCUTS_SHORTCUTS_H_

#include <optional>
#include <string>
#include <vector>

#include "chrome/browser/ui/accelerator_table.h"
#include "ui/base/accelerators/accelerator.h"

class PrefRegistrySimple;

// Defined in accelerator_table.cc (patched): the built-in table with no user
// overrides applied. Declared here rather than in accelerator_table.h so no
// widely-included Chromium header changes.
std::vector<AcceleratorMapping> GetDefaultAcceleratorList();

namespace loafer::shortcuts {

extern const char kPrefName[];

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// Rewrite |accelerators| (the default table) with the user's overrides.
void ApplyOverrides(std::vector<AcceleratorMapping>* accelerators);

// Bind |command_id| to |accelerator| (replacing any default binding of that
// command). Returns false if the command id is unknown to the default table.
bool SetOverride(int command_id, const ui::Accelerator& accelerator);
// Remove the command's shortcut entirely.
bool SetDisabled(int command_id);
// Back to the default binding.
void ResetOverride(int command_id);
void ResetAll();

// The user's binding, if any (nullopt = default; an empty Accelerator =
// disabled).
std::optional<ui::Accelerator> GetOverride(int command_id);

// The default (built-in) accelerator for a command, ignoring overrides.
std::optional<ui::Accelerator> GetDefault(int command_id);
// Whether |command_id| can be given a key: one with a default, or one of
// Loafer's commands made to have none until the user picks one (LOAF-401).
bool IsBindable(int command_id);
// |key| as text ("Ctrl+F9"). Chromium names F1, F4, F6 and F11 alone, and the
// others came out empty (LOAF-600).
std::u16string KeyText(const ui::Accelerator& key);
// The key |command_id| is on now, as text ("Ctrl+Shift+N"): the user's own
// binding, else the first default with something to read; "" for one
// switched off or with none. For the quick start's chips and the sidebar's
// menu, which follow a rebinding.
std::u16string ShortcutText(int command_id);

// Whether |accelerator| is one of the keys |command_id| is on now, as every
// window registers them (GetAcceleratorList(), the user's rebinds applied):
// for a window of Loafer's own, with no browser shortcuts, that answers one
// command's key itself -- the Settings window closing on Settings' key
// (LOAF-408).
bool IsKeyFor(int command_id, const ui::Accelerator& accelerator);

}  // namespace loafer::shortcuts

#endif  // CHROME_BROWSER_UI_LOAFER_SHORTCUTS_SHORTCUTS_H_
