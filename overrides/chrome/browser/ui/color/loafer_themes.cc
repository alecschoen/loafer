#include "chrome/browser/ui/color/loafer_themes.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <set>
#include <utility>

#include "base/check.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/raw_ref.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "ui/gfx/color_utils.h"

namespace loafer {

namespace {
constexpr std::string_view kNames[] = {"small", "large", "banner"};
constexpr std::string_view kSites[] = {"icons", "letters"};
constexpr std::string_view kTiles[] = {"filled", "outlined", "round"};
constexpr std::string_view kRows[] = {"plain", "lined"};
constexpr std::string_view kFields[] = {"filled", "lined", "box"};
constexpr std::string_view kSpaces[] = {"icons", "names"};
constexpr std::string_view kChosen[] = {"soft", "reversed", "accent", "bar"};
constexpr std::string_view kButtons[] = {"dots", "rings"};
constexpr std::string_view kProfile[] = {"circle", "tile", "ring", "letter"};
constexpr std::string_view kProfileColor[] = {"profile", "theme"};
}  // namespace

const std::array<ThemePart, kThemePartCount> kThemeParts = {{
    {"names", kNames},    // the space's name, pages' headings
    {"sites", kSites},    // favourites and pinned sites
    {"tiles", kTiles},    // favourites, cards, buttons
    {"rows", kRows},      // tabs, lists
    {"fields", kFields},  // the address, search, text fields
    {"spaces", kSpaces},  // at the bottom of the sidebar
    {"chosen", kChosen},  // the open tab, a menu's item
    {"buttons", kButtons},  // the window's buttons
    {"profile", kProfile},  // a space's profile, beside its name
    {"profile_color", kProfileColor},  // whose colour that is in
}};

ThemeLook::ThemeLook() = default;
ThemeLook::ThemeLook(const ThemeLook&) = default;
ThemeLook::ThemeLook(ThemeLook&&) = default;
ThemeLook& ThemeLook::operator=(const ThemeLook&) = default;
ThemeLook& ThemeLook::operator=(ThemeLook&&) = default;
ThemeLook::~ThemeLook() = default;
Theme::Theme() = default;
Theme::Theme(const Theme&) = default;
Theme::Theme(Theme&&) = default;
Theme& Theme::operator=(const Theme&) = default;
Theme& Theme::operator=(Theme&&) = default;
Theme::~Theme() = default;

std::string_view Theme::Part(std::string_view part) const {
  for (size_t i = 0; i < kThemePartCount; ++i) {
    if (kThemeParts[i].name == part) {
      return parts[i];
    }
  }
  return std::string_view();
}

namespace {

// --- the built-in themes -----------------------------------------------------

constexpr std::string_view kBuiltIn[] = {
    R"json({
  "loafer_theme": 1,
  "id": "loafer",
  "name": "Loafer",
  "description": "Each space its own colour.",
  "parts": {
    "names": "small", "sites": "icons", "tiles": "filled", "rows": "plain",
    "fields": "filled", "spaces": "icons", "chosen": "soft", "buttons": "dots",
    "profile": "circle", "profile_color": "profile"
  },
  "values": {
    "font": "", "heading_font": "", "text_size": "normal", "corners": 10, "lines": 1,
    "shadow": 100, "shadow_kind": "soft", "spacing": "normal", "caps": false, "number": false, "icon": true,
    "icon_lines": "normal", "pattern": "plain"
  },
  "looks": []
})json",
    // LOAF-589.
    R"json({
  "loafer_theme": 1,
  "id": "oxford",
  "name": "Oxford",
  "description": "Serif names and fine lines.",
  "parts": {
    "names": "large", "sites": "letters", "tiles": "outlined", "rows": "lined",
    "fields": "lined", "spaces": "names", "chosen": "reversed", "buttons": "rings",
    "profile": "ring", "profile_color": "theme"
  },
  "values": {
    "font": "inter-tight", "heading_font": "", "text_size": "large", "corners": 6, "lines": 1,
    "shadow": 0, "shadow_kind": "soft", "spacing": "normal", "caps": false, "number": true, "icon": false,
    "icon_lines": "thin", "pattern": "plain"
  },
  "looks": [
    {
      "id": "oxford", "name": "Dark",
      "bg": "#0b0b0c", "on": "#efe9dc", "dim": "#a9a397", "line": "#45413a",
      "accent": "#efe9dc", "dark_text": false,
      "heading_font": "dm-serif-display"
    },
    {
      "id": "oxford-gold", "name": "Gold",
      "bg": "#d8c194", "on": "#17120a", "dim": "#544730", "line": "#8f7c55",
      "accent": "#17120a", "dark_text": true,
      "heading_font": "instrument-serif"
    }
  ]
})json",
    // LOAF-594.
    R"json({
  "loafer_theme": 1,
  "id": "pastel",
  "name": "Slipper",
  "description": "Soft colours that fade, everything round.",
  "parts": {
    "names": "large", "sites": "icons", "tiles": "round", "rows": "plain",
    "fields": "filled", "spaces": "icons", "chosen": "accent", "buttons": "dots",
    "profile": "circle", "profile_color": "profile"
  },
  "values": {
    "font": "nunito", "heading_font": "", "text_size": "normal", "corners": 20, "lines": 0,
    "shadow": 35, "shadow_kind": "soft", "spacing": "roomy", "caps": false, "number": true, "icon": false,
    "icon_lines": "normal", "pattern": "gradient"
  },
  "looks": [
    {
      "id": "pastel", "name": "Candy",
      "bg": "#ffd9ec", "bg2": "#cfe0ff", "on": "#4a3560", "dim": "#674f76",
      "line": "#c5a4bf", "accent": "#ff9ccb", "dark_text": true,
      "heading_font": "fredoka"
    },
    {
      "id": "pastel-sea", "name": "Sea",
      "bg": "#d3f5ea", "bg2": "#cde3ff", "on": "#1f4a58", "dim": "#36606b",
      "line": "#99beb9", "accent": "#74d3c0", "dark_text": true,
      "heading_font": "fredoka"
    }
  ]
})json",
    R"json({
  "loafer_theme": 1,
  "id": "notebook",
  "name": "Plimsoll",
  "description": "Squared paper and handwritten names.",
  "parts": {
    "names": "large", "sites": "letters", "tiles": "outlined", "rows": "plain",
    "fields": "lined", "spaces": "names", "chosen": "bar", "buttons": "dots",
    "profile": "letter", "profile_color": "profile"
  },
  "values": {
    "font": "atkinson-next", "heading_font": "", "text_size": "normal", "corners": 3, "lines": 1,
    "shadow": 25, "shadow_kind": "soft", "spacing": "normal", "caps": false, "number": true, "icon": false,
    "icon_lines": "normal", "pattern": "grid"
  },
  "looks": [
    {
      "id": "notebook", "name": "Paper",
      "bg": "#fbf8ee", "on": "#26324d", "dim": "#535c6f", "line": "#b7b9bb",
      "accent": "#d5473f", "mark": "#dbe6ee", "dark_text": true,
      "heading_font": "caveat"
    },
    {
      "id": "notebook-kraft", "name": "Kraft",
      "bg": "#d9bf98", "on": "#2f2114", "dim": "#473726", "line": "#a38c6e",
      "accent": "#8a2f22", "mark": "#cbae83", "dark_text": true,
      "heading_font": "caveat"
    }
  ]
})json",
    R"json({
  "loafer_theme": 1,
  "id": "poster",
  "name": "Clog",
  "description": "Thick lines, hard shadows, loud colours.",
  "parts": {
    "names": "banner", "sites": "icons", "tiles": "outlined", "rows": "plain",
    "fields": "box", "spaces": "names", "chosen": "accent", "buttons": "dots",
    "profile": "tile", "profile_color": "profile"
  },
  "values": {
    "font": "inter-tight", "heading_font": "", "text_size": "normal", "corners": 0, "lines": 3,
    "shadow": 70, "shadow_kind": "hard", "spacing": "roomy", "caps": true, "number": false, "icon": false,
    "icon_lines": "normal", "pattern": "plain"
  },
  "looks": [
    {
      "id": "poster", "name": "Yellow",
      "bg": "#ffd400", "on": "#111111", "dim": "#4a400d", "line": "#111111",
      "accent": "#ff5a3c", "dark_text": true,
      "heading_font": "archivo-black"
    },
    {
      "id": "poster-pink", "name": "Pink",
      "bg": "#ff8cc3", "on": "#111111", "dim": "#4a2f3c", "line": "#111111",
      "accent": "#3fd0ff", "dark_text": true,
      "heading_font": "archivo-black"
    }
  ]
})json",
    R"json({
  "loafer_theme": 1,
  "id": "terminal",
  "name": "Brogue",
  "description": "One typeface, square and tight.",
  "parts": {
    "names": "small", "sites": "letters", "tiles": "outlined", "rows": "plain",
    "fields": "lined", "spaces": "names", "chosen": "reversed", "buttons": "dots",
    "profile": "tile", "profile_color": "theme"
  },
  "values": {
    "font": "jetbrains-mono", "heading_font": "", "text_size": "normal", "corners": 0, "lines": 1,
    "shadow": 0, "shadow_kind": "soft", "spacing": "tight", "caps": false, "number": false, "icon": true,
    "icon_lines": "normal", "pattern": "lines"
  },
  "looks": [
    {
      "id": "terminal", "name": "Green",
      "bg": "#050a06", "on": "#5df28a", "dim": "#48ba6b", "line": "#215430",
      "accent": "#5df28a", "mark": "#0d1c11", "dark_text": false,
      "heading_font": "jetbrains-mono"
    },
    {
      "id": "terminal-amber", "name": "Amber",
      "bg": "#0b0703", "on": "#ffb347", "dim": "#d1923a", "line": "#593e19",
      "accent": "#ffb347", "mark": "#1f1407", "dark_text": false,
      "heading_font": "jetbrains-mono"
    }
  ]
})json",
};

// The faces with Western European letters only fall back to one like them that
// has the other alphabets: Inter, which Inter Tight was drawn from.
constexpr ThemeFont kFonts[] = {
    {"open-sans", "'Open Sans'", "system-ui, sans-serif"},
    {"inter", "'Inter'", "system-ui, sans-serif"},
    {"inter-tight", "'Inter Tight'", "'Inter', system-ui, sans-serif"},
    {"atkinson-next", "'Atkinson Hyperlegible Next'", "system-ui, sans-serif"},
    {"nunito", "'Nunito'", "system-ui, sans-serif"},
    {"source-sans-3", "'Source Sans 3'", "system-ui, sans-serif"},
    // Every letter as wide as the widest: a little smaller, or little fits.
    {"jetbrains-mono", "'JetBrains Mono'", "ui-monospace, monospace",
     /*text_scale=*/.96, /*heading_scale=*/.85},
    {"dm-serif-display", "'DM Serif Display'", "Georgia, serif", 1, 1, 400},
    // Drawn small for its size.
    {"instrument-serif", "'Instrument Serif'", "Georgia, serif", 1, 1.2, 400,
     /*heading_italic=*/true},
    {"archivo-black", "'Archivo Black'", "'Inter', system-ui, sans-serif", 1,
     .82, 400},
    {"fredoka", "'Fredoka'", "'Nunito', system-ui, sans-serif", 1, .98, 600},
    {"caveat", "'Caveat'", "cursive", 1, 1.25, 700},
};

// --- the reader --------------------------------------------------------------

constexpr char kThemesSwitch[] = "loafer-themes";
constexpr char kFormatKey[] = "loafer_theme";
constexpr int kFormat = 1;
constexpr size_t kMaxFile = 32 * 1024;
constexpr size_t kMaxDepth = 6;
constexpr size_t kMaxId = 40;
constexpr size_t kMaxName = 40;
constexpr size_t kMaxDescription = 200;
constexpr size_t kMaxLooks = 4;
constexpr int kMaxCorners = 22;
constexpr double kMaxLines = 4;  // in halves

constexpr std::string_view kShadowKinds[] = {"soft", "hard"};
constexpr std::string_view kSpacings[] = {"normal", "tight", "roomy"};
constexpr std::string_view kTextSizes[] = {"normal", "small", "large"};
constexpr std::string_view kIconLines[] = {"normal", "thin"};
constexpr std::string_view kPatterns[] = {"plain", "gradient", "dots", "grid",
                                          "lines"};

constexpr std::string_view kValues[] = {
    "font",        "heading_font", "corners", "lines", "shadow",
    "shadow_kind", "spacing",      "caps",    "pattern", "number",
    "icon",        "text_size",    "icon_lines"};

// Reads one object's members, and keeps the first thing wrong with any.
class Reader {
 public:
  Reader(const base::DictValue& dict,
         std::string where,
         std::string* error,
         std::vector<std::string>* unknown = nullptr)
      : dict_(dict),
        where_(std::move(where)),
        error_(error),
        unknown_(unknown) {}

  // Text shown to people: something, at most |max| bytes, on one line.
  std::string Text(std::string_view key, size_t max, bool needed) {
    const base::Value* v = Find(key, needed);
    if (!v) {
      return std::string();
    }
    if (!v->is_string()) {
      return Fail(key, "is not text");
    }
    const std::string& s = v->GetString();
    if (needed && s.empty()) {
      return Fail(key, "is empty");
    }
    if (s.size() > max) {
      return Fail(key, "is too long");
    }
    if (std::ranges::any_of(s, [](unsigned char c) {
          return c < 0x20 || c == 0x7f;
        })) {
      return Fail(key, "has characters it can't");
    }
    return s;
  }

  std::string Id(std::string_view key) {
    const std::string id = Text(key, kMaxId, /*needed=*/true);
    // An id is where a space's text choice is too.
    if (error_->empty() &&
        (!IsThemeId(id) || id == "auto" || id == "light" || id == "dark")) {
      return Fail(key, "is not a name of small letters, digits and dashes");
    }
    return id;
  }

  // One of |known|; its first for none, or one a newer Loafer knows.
  std::string_view Choice(std::string_view key,
                          base::span<const std::string_view> known) {
    const base::Value* v = Find(key, /*needed=*/false);
    if (v && !v->is_string()) {
      Fail(key, "is not text");
    } else if (v) {
      const auto it = std::ranges::find(known, v->GetString());
      if (it != known.end()) {
        return *it;
      }
      Unknown(key);
    }
    return known.front();
  }

  std::string Font(std::string_view key) {
    const base::Value* v = Find(key, /*needed=*/false);
    if (v && !v->is_string()) {
      return Fail(key, "is not text");
    }
    if (!v || v->GetString().empty()) {
      return std::string();
    }
    if (!FindThemeFont(v->GetString())) {
      Unknown(key);
      return std::string();
    }
    return v->GetString();
  }

  // Notes anything the object has that isn't one of |known|.
  void Others(base::span<const std::string_view> known) {
    for (const auto [key, value] : *dict_) {
      if (!std::ranges::contains(known, key)) {
        Unknown("other");
      }
    }
  }

  // From 0 to |max|, in |step|s.
  double Number(std::string_view key, double max, double step, double none) {
    const base::Value* v = Find(key, /*needed=*/false);
    if (!v) {
      return none;
    }
    if (!v->is_int() && !v->is_double()) {
      Fail(key, "is not a number");
      return none;
    }
    const double n = v->GetDouble();
    if (!(n >= 0 && n <= max) || std::fmod(n, step) != 0) {
      Fail(key, base::StrCat({"is not from 0 to ", base::NumberToString(max),
                              step == 1 ? "" : " in halves"}));
      return none;
    }
    return n;
  }

  bool Bool(std::string_view key, bool needed) {
    const base::Value* v = Find(key, needed);
    if (v && !v->is_bool()) {
      Fail(key, "is not true or false");
    }
    return v && v->is_bool() && v->GetBool();
  }

  // |otherwise| for none.
  bool BoolOr(std::string_view key, bool otherwise) {
    return Find(key, /*needed=*/false) ? Bool(key, /*needed=*/false)
                                       : otherwise;
  }

  std::optional<SkColor> Color(std::string_view key, bool needed) {
    const base::Value* v = Find(key, needed);
    if (!v) {
      return std::nullopt;
    }
    uint32_t rgb = 0;
    const std::string* s = v->GetIfString();
    if (!s || s->size() != 7 || s->front() != '#' ||
        !std::ranges::all_of(s->substr(1), base::IsHexDigit<char>) ||
        !base::HexStringToUInt(s->substr(1), &rgb)) {
      Fail(key, "is not a colour like #1e2b4a");
      return std::nullopt;
    }
    return SkColorSetRGB((rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);
  }

  std::string Fail(std::string_view key, std::string_view what) {
    if (error_->empty()) {
      *error_ = base::StrCat({where_, "\"", key, "\" ", what});
    }
    return std::string();
  }

 private:
  const base::Value* Find(std::string_view key, bool needed) {
    const base::Value* v = dict_->Find(key);
    if (!v && needed) {
      Fail(key, "is missing");
    }
    return v;
  }

  const raw_ref<const base::DictValue> dict_;
  const std::string where_;
  void Unknown(std::string_view key) {
    if (unknown_ && !std::ranges::contains(*unknown_, key)) {
      unknown_->emplace_back(key);
    }
  }

  const raw_ptr<std::string> error_;
  const raw_ptr<std::vector<std::string>> unknown_;
};

const base::DictValue& DictOrNone(const base::DictValue& dict,
                                  std::string_view key,
                                  Reader& reader) {
  static const base::NoDestructor<base::DictValue> kNone;
  const base::Value* v = dict.Find(key);
  if (v && !v->is_dict()) {
    reader.Fail(key, "is not an object");
  }
  return v && v->is_dict() ? v->GetDict() : *kNone;
}

ThemeLook ReadLook(const base::DictValue& dict,
                   const std::string& theme,
                   std::string where,
                   std::string* error,
                   std::vector<std::string>* unknown) {
  Reader r(dict, std::move(where), error, unknown);
  ThemeLook look;
  look.id = r.Id("id");
  if (error->empty() && look.id != theme &&
      !look.id.starts_with(base::StrCat({theme, "-"}))) {
    r.Fail("id", "doesn't start with the theme's");
  }
  look.name = r.Text("name", kMaxName, /*needed=*/true);
  look.bg = r.Color("bg", true).value_or(look.bg);
  look.bg2 = r.Color("bg2", false);
  look.on = r.Color("on", true).value_or(look.on);
  look.dim = r.Color("dim", true).value_or(look.dim);
  look.line = r.Color("line", true).value_or(look.line);
  look.accent = r.Color("accent", true).value_or(look.accent);
  look.mark = r.Color("mark", false);
  look.dark_text = r.Bool("dark_text", /*needed=*/true);
  look.heading_font = r.Font("heading_font");
  return look;
}

// A theme, and the one look of it if it has none (own_colors). Never moved:
// both are pointed at.
struct Entry {
  explicit Entry(Theme t) : theme(std::move(t)) {
    if (theme.looks.empty() && theme.id != kThemeLoafer) {
      own_colors = std::make_unique<ThemeLook>();
      own_colors->id = theme.id;
      own_colors->own_colors = true;
    }
  }

  const Theme theme;
  std::unique_ptr<ThemeLook> own_colors;
};

// The themes and their looks, found by name often: a space's look is asked for
// with every change of what a window shows.
class Registry {
 public:
  Registry() {
    for (const std::string_view json : kBuiltIn) {
      const std::string error = AddBuiltIn(json);
      CHECK(error.empty()) << error;
    }
    AddFromSwitch();
    Index();
    for (const ThemeLook* look : looks_) {
      Slot(look);
    }
  }

  void SetOwn(std::vector<Theme> themes) {
    std::vector<std::unique_ptr<Entry>> before = std::move(own_);
    own_.clear();
    for (Theme& theme : themes) {
      if (IsBuiltIn(theme.id) || std::ranges::any_of(own_, [&](const auto& e) {
            return e->theme.id == theme.id;
          })) {
        continue;
      }
      const auto same = std::ranges::find_if(before, [&](const auto& e) {
        return e && ThemeToValue(e->theme) == ThemeToValue(theme);
      });
      own_.push_back(same != before.end()
                         ? std::move(*same)
                         : std::make_unique<Entry>(std::move(theme)));
    }
    for (std::unique_ptr<Entry>& entry : before) {
      if (entry) {
        retired_.push_back(std::move(entry));
      }
    }
    Index();
  }

  bool IsBuiltIn(std::string_view id) const {
    return std::ranges::any_of(
        built_in_, [&](const auto& e) { return e->theme.id == id; });
  }

  // |look|'s number, given it now if it has none; 0 for one that isn't a
  // look of these, and when there are no more.
  int Slot(const ThemeLook* look) {
    if (!look) {
      return 0;
    }
    const auto it = std::ranges::find(slots_, look);
    if (it != slots_.end()) {
      return static_cast<int>(it - slots_.begin()) + 1;
    }
    const auto free = std::ranges::find(slots_, nullptr);
    if (free == slots_.end() || !std::ranges::contains(looks_, look)) {
      return 0;
    }
    *free = look;
    return static_cast<int>(free - slots_.begin()) + 1;
  }

  const ThemeLook* At(int slot) const {
    return slot > 0 && slot <= kThemeLookSlots ? slots_[slot - 1].get()
                                               : nullptr;
  }

  bool SlotsLow() const {
    constexpr int kFew = 8;
    return std::ranges::count(slots_, nullptr) < kFew &&
           std::ranges::any_of(slots_, [&](const ThemeLook* look) {
             return look && !std::ranges::contains(looks_, look);
           });
  }

  void FreeSlots() {
    for (raw_ptr<const ThemeLook>& look : slots_) {
      if (look && !std::ranges::contains(looks_, look)) {
        look = nullptr;
      }
    }
  }

  const std::vector<raw_ptr<const Theme>>& themes() const { return themes_; }
  const std::vector<raw_ptr<const Theme>>& own() const { return own_themes_; }
  const std::vector<raw_ptr<const ThemeLook>>& looks() const { return looks_; }

 private:
  std::string AddBuiltIn(std::string_view json) {
    base::expected<Theme, std::string> theme = ParseTheme(json);
    if (!theme.has_value()) {
      return theme.error();
    }
    if (IsBuiltIn(theme->id)) {
      return base::StrCat({"There are two of ", theme->id});
    }
    built_in_.push_back(std::make_unique<Entry>(*std::move(theme)));
    return std::string();
  }

  // --loafer-themes, a list of themes as their files have them: how a check
  // puts on what no built-in theme has.
  void AddFromSwitch() {
    const base::CommandLine& line = *base::CommandLine::ForCurrentProcess();
    if (!line.HasSwitch(kThemesSwitch)) {
      return;
    }
    const std::optional<base::Value> list = base::JSONReader::Read(
        line.GetSwitchValueUTF8(kThemesSwitch), base::JSON_PARSE_RFC);
    if (!list || !list->is_list()) {
      LOG(ERROR) << kThemesSwitch << " is not a list";
      return;
    }
    for (const base::Value& theme : list->GetList()) {
      const std::string error = AddBuiltIn(base::WriteJson(theme).value_or(""));
      LOG_IF(ERROR, !error.empty()) << kThemesSwitch << ": " << error;
    }
  }

  void Index() {
    themes_.clear();
    own_themes_.clear();
    looks_.clear();
    for (const auto* list : {&built_in_, &own_}) {
      for (const std::unique_ptr<Entry>& entry : *list) {
        themes_.push_back(&entry->theme);
        if (list == &own_) {
          own_themes_.push_back(&entry->theme);
        }
        for (const ThemeLook& look : entry->theme.looks) {
          looks_.push_back(&look);
        }
        if (entry->own_colors) {
          looks_.push_back(entry->own_colors.get());
        }
      }
    }
  }

  std::vector<std::unique_ptr<Entry>> built_in_;
  std::vector<std::unique_ptr<Entry>> own_;
  // Changed or removed since Loafer started.
  std::vector<std::unique_ptr<Entry>> retired_;
  std::vector<raw_ptr<const Theme>> themes_;
  std::vector<raw_ptr<const Theme>> own_themes_;
  std::vector<raw_ptr<const ThemeLook>> looks_;
  std::array<raw_ptr<const ThemeLook>, kThemeLookSlots> slots_{};
};

Registry& GetRegistry() {
  static base::NoDestructor<Registry> registry;
  return *registry;
}

double Contrast(SkColor a, SkColor b) {
  return color_utils::GetContrastRatio(a, b);
}

}  // namespace

const ThemeFont* FindThemeFont(std::string_view id) {
  const auto it = std::ranges::find(kFonts, id, &ThemeFont::id);
  return it == std::end(kFonts) ? nullptr : &*it;
}

base::ListValue ThemeFontsToValue() {
  base::ListValue out;
  for (const ThemeFont& font : kFonts) {
    out.Append(base::DictValue()
                   .Set("id", font.id)
                   .Set("stack", base::StrCat({font.family, ", ", font.fallbacks}))
                   .Set("text_scale", font.text_scale)
                   .Set("heading_scale", font.heading_scale)
                   .Set("heading_weight", font.heading_weight)
                   .Set("heading_italic", font.heading_italic));
  }
  return out;
}

const std::vector<raw_ptr<const Theme>>& Themes() {
  return GetRegistry().themes();
}

const std::vector<raw_ptr<const Theme>>& OwnThemes() {
  return GetRegistry().own();
}

void SetOwnThemes(std::vector<Theme> themes) {
  GetRegistry().SetOwn(std::move(themes));
}

bool IsBuiltInTheme(std::string_view id) {
  return GetRegistry().IsBuiltIn(id);
}

const Theme* FindTheme(std::string_view id) {
  for (const Theme* theme : Themes()) {
    if (theme->id == id) {
      return theme;
    }
  }
  return nullptr;
}

const ThemeLook* FindThemeLook(std::string_view text) {
  const size_t colon = text.find(':');
  const std::string_view id = text.substr(0, colon);
  for (const ThemeLook* look : GetRegistry().looks()) {
    if (look->id == id && look->own_colors == (colon != text.npos)) {
      return look;
    }
  }
  return nullptr;
}

const Theme* ThemeOfLook(const ThemeLook* look) {
  if (!look) {
    return nullptr;
  }
  if (look->own_colors) {
    return FindTheme(look->id);
  }
  for (const Theme* theme : Themes()) {
    if (std::ranges::contains(theme->looks, look->id, &ThemeLook::id)) {
      return theme;
    }
  }
  return nullptr;
}

std::string OwnColorsText(std::string_view theme, std::string_view mode) {
  return base::StrCat({theme, ":", mode.empty() ? "auto" : mode});
}

std::string_view TextMode(std::string_view text) {
  const size_t colon = text.find(':');
  return colon == text.npos ? text : text.substr(colon + 1);
}

ThemeLook LookOn(const ThemeLook& look,
                 SkColor from,
                 std::optional<SkColor> to,
                 bool dark_text) {
  if (!look.own_colors) {
    return look;
  }
  const Theme* theme = ThemeOfLook(&look);
  const auto over = [](SkColor top, float alpha, SkColor under) {
    return color_utils::AlphaBlend(top, under, alpha);
  };
  ThemeLook out = look;
  out.bg = from;
  out.bg2 = to;
  out.dark_text = dark_text;
  // The sidebar's text colours (loafer_space_color_mixer.cc).
  out.on = dark_text ? SkColorSetRGB(0x0E, 0x16, 0x21) : SK_ColorWHITE;
  const SkColor middle = to ? over(*to, 0.5f, from) : from;
  out.dim = over(out.on, 0.62f, middle);
  out.line = theme && theme->lines > 2 ? out.on : over(out.on, 0.32f, middle);
  out.accent = over(out.on, 0.55f, middle);
  // Laid over the colour, whatever it is there: two spaces can blend under it.
  out.mark = SkColorSetA(out.on, 0x14);
  return out;
}

SkColor ThemeOnAccent(SkColor accent) {
  constexpr SkColor kInk = SkColorSetRGB(0x11, 0x11, 0x11);
  if (Contrast(kInk, accent) >= 4.5) {
    return kInk;
  }
  // One of the two always does.
  return Contrast(SK_ColorWHITE, accent) >= 4.5 ? SK_ColorWHITE
                                                : SK_ColorBLACK;
}

const ThemeLook* ShownThemeLook(std::string_view theme, std::string_view look) {
  const Theme* t = FindTheme(theme);
  if (!t) {
    return nullptr;
  }
  if (t->looks.empty()) {
    return FindThemeLook(OwnColorsText(theme, ""));
  }
  const auto it = std::ranges::find(t->looks, look, &ThemeLook::id);
  if (it != t->looks.end()) {
    return &*it;
  }
  // One of their own (LOAF-592) loses a look when that is taken out of it, not
  // because this Loafer is older.
  return look.starts_with(base::StrCat({theme, "-"})) && IsBuiltInTheme(theme)
             ? nullptr
             : &t->looks.front();
}

bool IsThemeId(std::string_view id) {
  return !id.empty() && id.size() <= kMaxId && base::IsAsciiLower(id.front()) &&
         std::ranges::all_of(id, [](char c) {
           return base::IsAsciiLower(c) || base::IsAsciiDigit(c) || c == '-';
         });
}

std::string SavedLookName(const std::string* look, bool oxford_gold) {
  if (look && IsThemeId(*look) && (*look == kLookOxfordGold) == oxford_gold) {
    return *look;
  }
  return oxford_gold ? kLookOxfordGold : "";
}

base::expected<Theme, std::string> ParseTheme(
    std::string_view json,
    std::vector<std::string>* unknown) {
  if (json.size() > kMaxFile) {
    return base::unexpected("The file is too large");
  }
  const std::optional<base::DictValue> dict =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC, kMaxDepth);
  if (!dict) {
    return base::unexpected("It is not a theme's file");
  }
  const std::optional<int> format = dict->FindInt(kFormatKey);
  if (!format || *format < 1) {
    return base::unexpected("It is not a theme's file");
  }
  if (*format > kFormat) {
    return base::unexpected("It is from a newer Loafer");
  }

  std::string error;
  Reader r(*dict, "", &error);
  Theme theme;
  theme.id = r.Id("id");
  theme.name = r.Text("name", kMaxName, /*needed=*/true);
  theme.description = r.Text("description", kMaxDescription, /*needed=*/false);
  theme.made_by = r.Text("made_by", kMaxName, /*needed=*/false);

  Reader parts(DictOrNone(*dict, "parts", r), "parts: ", &error, unknown);
  for (size_t i = 0; i < kThemePartCount; ++i) {
    theme.parts[i] = parts.Choice(kThemeParts[i].name, kThemeParts[i].choices);
  }

  std::array<std::string_view, kThemePartCount> part_names;
  std::ranges::transform(kThemeParts, part_names.begin(), &ThemePart::name);
  parts.Others(part_names);

  Reader values(DictOrNone(*dict, "values", r), "values: ", &error, unknown);
  theme.font = values.Font("font");
  theme.heading_font = values.Font("heading_font");
  theme.text_size = std::string(values.Choice("text_size", kTextSizes));
  theme.corners =
      static_cast<int>(values.Number("corners", kMaxCorners, 1, theme.corners));
  theme.lines = values.Number("lines", kMaxLines, 0.5, theme.lines);
  theme.shadow = static_cast<int>(values.Number("shadow", 100, 1, theme.shadow));
  theme.shadow_kind = std::string(values.Choice("shadow_kind", kShadowKinds));
  theme.spacing = std::string(values.Choice("spacing", kSpacings));
  theme.caps = values.Bool("caps", /*needed=*/false);
  // One from before these two (LOAF-597) has what its names had then: the
  // number beside a large one, the icon beside a small one.
  const std::string_view names = theme.Part("names");
  theme.number = values.BoolOr("number", names == "large");
  theme.icon = values.BoolOr("icon", names == "small");
  theme.icon_lines = std::string(values.Choice("icon_lines", kIconLines));
  theme.pattern = std::string(values.Choice("pattern", kPatterns));
  values.Others(kValues);

  const base::ListValue* looks = dict->FindList("looks");
  if (!looks) {
    r.Fail("looks", "is missing or not a list");
  } else if (looks->size() > kMaxLooks) {
    r.Fail("looks", "has more than 4");
  } else {
    std::set<std::string> ids;
    for (const base::Value& v : *looks) {
      const std::string where = base::StrCat(
          {"look ", base::NumberToString(theme.looks.size() + 1), ": "});
      if (!v.is_dict()) {
        r.Fail("looks", "has something that isn't one");
        break;
      }
      ThemeLook look = ReadLook(v.GetDict(), theme.id, where, &error, unknown);
      if (!ids.insert(look.id).second) {
        r.Fail("looks", "has two of one name");
      }
      theme.looks.push_back(std::move(look));
    }
  }
  if (!error.empty()) {
    return base::unexpected(std::move(error));
  }
  if (theme.pattern != "plain" && theme.pattern != "gradient") {
    for (ThemeLook& look : theme.looks) {
      look.mark = look.mark.value_or(
          color_utils::AlphaBlend(look.on, look.bg, 0.08f));
    }
  }
  return theme;
}

base::DictValue ThemeToValue(const Theme& theme) {
  base::DictValue parts;
  for (size_t i = 0; i < kThemePartCount; ++i) {
    parts.Set(kThemeParts[i].name, theme.parts[i]);
  }
  base::DictValue values;
  values.Set("font", theme.font);
  values.Set("heading_font", theme.heading_font);
  values.Set("text_size", theme.text_size);
  values.Set("corners", theme.corners);
  values.Set("lines", theme.lines);
  values.Set("shadow", theme.shadow);
  values.Set("shadow_kind", theme.shadow_kind);
  values.Set("spacing", theme.spacing);
  values.Set("caps", theme.caps);
  values.Set("number", theme.number);
  values.Set("icon", theme.icon);
  values.Set("icon_lines", theme.icon_lines);
  values.Set("pattern", theme.pattern);
  base::ListValue looks;
  for (const ThemeLook& look : theme.looks) {
    base::DictValue l;
    l.Set("id", look.id);
    l.Set("name", look.name);
    l.Set("bg", ThemeColorHex(look.bg));
    if (look.bg2) {
      l.Set("bg2", ThemeColorHex(*look.bg2));
    }
    l.Set("on", ThemeColorHex(look.on));
    l.Set("dim", ThemeColorHex(look.dim));
    l.Set("line", ThemeColorHex(look.line));
    l.Set("accent", ThemeColorHex(look.accent));
    if (look.mark) {
      l.Set("mark", ThemeColorHex(*look.mark));
    }
    l.Set("dark_text", look.dark_text);
    l.Set("heading_font", look.heading_font);
    looks.Append(std::move(l));
  }
  base::DictValue out;
  out.Set(kFormatKey, kFormat);
  out.Set("id", theme.id);
  out.Set("name", theme.name);
  out.Set("description", theme.description);
  if (!theme.made_by.empty()) {
    out.Set("made_by", theme.made_by);
  }
  out.Set("parts", std::move(parts));
  out.Set("values", std::move(values));
  out.Set("looks", std::move(looks));
  return out;
}

std::string ThemeColorHex(SkColor color) {
  return base::StringPrintf("#%02x%02x%02x", SkColorGetR(color),
                            SkColorGetG(color), SkColorGetB(color));
}

int ThemeLookSlot(const ThemeLook* look) {
  return GetRegistry().Slot(look);
}

const ThemeLook* ThemeLookAt(int slot) {
  return GetRegistry().At(slot);
}

bool ThemeLookSlotsLow() {
  return GetRegistry().SlotsLow();
}

void FreeThemeLookSlots() {
  GetRegistry().FreeSlots();
}

}  // namespace loafer
