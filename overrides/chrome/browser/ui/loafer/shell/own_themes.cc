#include "chrome/browser/ui/loafer/shell/own_themes.h"

#include <algorithm>
#include <optional>
#include <utility>

#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "ui/color/color_provider_manager.h"
#include "ui/native_theme/native_theme.h"

namespace loafer::shell {

const char kOwnThemesPref[] = "loafer.shell.own_themes";

namespace {

using CallbackList = base::RepeatingCallbackList<void(bool)>;

struct State {
  bool loaded = false;
  int generation = 0;
  CallbackList pages;
  CallbackList rest;
};

State& GetState() {
  static base::NoDestructor<State> state;
  return *state;
}

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

// By name, as they are listed; the same on every device.
void Register(std::vector<loafer::Theme> themes) {
  std::ranges::sort(themes, {}, [](const loafer::Theme& theme) {
    return std::pair(base::ToLowerASCII(theme.name), theme.id);
  });
  SetOwnThemes(std::move(themes));
}

}  // namespace

void RegisterOwnThemesPref(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kOwnThemesPref);
}

void LoadOwnThemes() {
  PrefService* ls = LocalState();
  if (!ls || GetState().loaded) {
    return;
  }
  GetState().loaded = true;
  std::vector<loafer::Theme> themes;
  for (const auto [id, value] : ls->GetDict(kOwnThemesPref)) {
    if (themes.size() == kMostOwnThemes) {
      break;
    }
    base::expected<loafer::Theme, std::string> theme =
        ParseTheme(base::WriteJson(value).value_or(""));
    if (!theme.has_value() || theme->id != id) {
      LOG(WARNING) << "Loafer: a theme of yours doesn't read: "
                   << (theme.has_value() ? "it has another's name"
                                         : theme.error());
      continue;
    }
    themes.push_back(*std::move(theme));
  }
  Register(std::move(themes));
}

std::string NewOwnThemeId() {
  constexpr std::string_view kLetters = "abcdefghijklmnopqrstuvwxyz0123456789";
  std::string id;
  do {
    id = "own-";
    for (int i = 0; i < 8; ++i) {
      id += kLetters[base::RandGenerator(kLetters.size())];
    }
  } while (FindTheme(id));
  return id;
}

bool IsOwnThemeId(std::string_view id) {
  return id.starts_with("own-") && IsThemeId(id) && !IsBuiltInTheme(id);
}

loafer::Theme WithThemeId(loafer::Theme theme, const std::string& id) {
  theme.id = id;
  for (size_t i = 0; i < theme.looks.size(); ++i) {
    theme.looks[i].id =
        i ? base::StrCat({id, "-", base::NumberToString(i + 1)}) : id;
  }
  return theme;
}

bool ChangeOwnThemes(std::vector<loafer::Theme> saved,
                     const std::vector<std::string>& removed) {
  PrefService* ls = LocalState();
  if (!ls) {
    return false;
  }
  LoadOwnThemes();
  const std::string font = UiFontFamily();
  std::vector<loafer::Theme> themes;
  for (const loafer::Theme* theme : OwnThemes()) {
    if (!std::ranges::contains(removed, theme->id) &&
        !std::ranges::contains(saved, theme->id, &loafer::Theme::id)) {
      themes.push_back(*theme);
    }
  }
  bool room = true;
  {
    ScopedDictPrefUpdate update(ls, kOwnThemesPref);
    for (const std::string& id : removed) {
      update->Remove(id);
    }
    for (loafer::Theme& theme : saved) {
      if (IsBuiltInTheme(theme.id)) {
        continue;
      }
      if (themes.size() >= kMostOwnThemes) {
        room = false;
        break;
      }
      update->Set(theme.id, ThemeToValue(theme));
      themes.push_back(std::move(theme));
    }
  }
  Register(std::move(themes));

  State& state = GetState();
  ++state.generation;
  const bool ui_font = UiFontFamily() != font;
  state.pages.Notify(ui_font);
  state.rest.Notify(ui_font);
  // Every window is on the new looks now, so the old ones' numbers can go;
  // with them what was painted by those numbers.
  if (ThemeLookSlotsLow()) {
    FreeThemeLookSlots();
    ui::ColorProviderManager::Get().ResetColorProviderCache();
    ui::NativeTheme::GetInstanceForNativeUi()->NotifyOnNativeThemeUpdated();
  }
  return room;
}

int OwnThemesGeneration() {
  return GetState().generation;
}

std::string OwnThemesJson() {
  base::ListValue list;
  for (const loafer::Theme* theme : OwnThemes()) {
    list.Append(ThemeToValue(*theme));
  }
  return base::WriteJson(list).value_or("[]");
}

base::CallbackListSubscription OnOwnThemesForPages(OwnThemesCallback callback) {
  return GetState().pages.Add(std::move(callback));
}

base::CallbackListSubscription OnOwnThemes(OwnThemesCallback callback) {
  return GetState().rest.Add(std::move(callback));
}

base::CallbackListSubscription PushOwnThemes(
    base::RepeatingCallback<void(const std::string& json)> push) {
  if (OwnThemesGeneration()) {
    push.Run(OwnThemesJson());
  }
  return OnOwnThemesForPages(base::BindRepeating(
      [](const base::RepeatingCallback<void(const std::string&)>& push, bool) {
        push.Run(OwnThemesJson());
      },
      std::move(push)));
}

}  // namespace loafer::shell
