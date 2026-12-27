#include "chrome/browser/ui/loafer/sync/sync_model.h"

#include <algorithm>
#include <cmath>
#include <set>

#include "base/hash/sha1.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "url/gurl.h"

namespace loafer::sync {

const char kLedgerPref[] = "loafer.sync.ledger";
const char kTombsPref[] = "loafer.sync.tombs";

namespace {

// The separator inside identities: not something a name holds.
constexpr char kSep = '\x1f';
// Deletion records are kept this long: a device away longer than this
// brings back what was deleted meanwhile.
constexpr base::TimeDelta kTombLife = base::Days(180);
// What a peer's state may hold, at most.
constexpr size_t kMaxItems = 20000;
constexpr size_t kMaxText = 2048;

double Now() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

// As the import's merge matches names (loafer_profile_transfer.cc).
std::string Lower(const std::string& s) {
  return base::ToLowerASCII(s);
}

std::string Hash(const base::DictValue& props) {
  std::string json;
  base::JSONWriter::Write(props, &json);
  // Hex: it's kept in a pref, and a pref's strings must be UTF-8.
  return base::HexEncode(base::SHA1HashString(json).substr(0, 8));
}

const std::string* Text(const base::DictValue& d, const char* key) {
  const std::string* s = d.FindString(key);
  return s && s->size() <= kMaxText ? s : nullptr;
}

std::string TextOr(const base::DictValue& d, const char* key) {
  const std::string* s = Text(d, key);
  return s ? *s : std::string();
}

// The theme another device's space has (LOAF-589). A Loafer from before
// themes sends none: this one's stays as it is.
void ApplyTheme(SpacesService* service, int32_t space_id,
                const base::DictValue& d) {
  if (const std::string* theme = d.FindString("theme")) {
    service->SetSpaceTheme(
        space_id, *theme,
        SavedLookName(d.FindString("look"),
                      d.FindBool("oxford_gold").value_or(false)));
  }
}

// A folder path from the state: names, at most 16 deep.
bool Path(const base::DictValue& d, std::vector<std::string>* out) {
  const base::ListValue* list = d.FindList("path");
  if (!list || list->size() > 16) {
    return false;
  }
  for (const base::Value& v : *list) {
    if (!v.is_string() || v.GetString().empty() || v.GetString().size() > 200) {
      return false;
    }
    out->push_back(v.GetString());
  }
  return true;
}

// Whether |here|'s path is |path|, by the names as FolderByPath matches them.
bool SamePath(const base::DictValue& here,
              const std::vector<std::string>& path) {
  std::vector<std::string> mine;
  return Path(here, &mine) &&
         std::ranges::equal(mine, path, {}, &Lower, &Lower);
}

// Pins and favourites sync web pages only.
bool SyncableUrl(const GURL& url) {
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() &&
         url.spec().size() <= 4096;
}

bool HexColor(const std::string& c) {
  if (c.empty()) {
    return true;
  }
  if (c.size() != 7 || c[0] != '#') {
    return false;
  }
  return std::all_of(c.begin() + 1, c.end(), base::IsHexDigit<char>);
}

}  // namespace

SpacesModel::SpacesModel(Profile* profile)
    : profile_(profile), prefs_(profile->GetPrefs()) {}

SpacesModel::~SpacesModel() = default;

// static
void SpacesModel::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterDictionaryPref(kLedgerPref);
  registry->RegisterDictionaryPref(kTombsPref);
}

SpacesService* SpacesModel::spaces() const {
  return SpacesServiceFactory::GetForProfile(profile_);
}

void SpacesModel::Start() {
  if (started_ || !spaces()) {
    return;
  }
  started_ = true;
  observation_.Observe(spaces());
  Refresh();
}

void SpacesModel::Stop() {
  started_ = false;
  observation_.Reset();
}

void SpacesModel::OnSpacesChanged() {
  Refresh();
}

void SpacesModel::OnFavoritesChanged(int32_t profile_id) {
  Refresh();
}

std::vector<SpacesModel::Item> SpacesModel::Collect() const {
  std::vector<Item> items;
  SpacesService* service = spaces();
  if (!service) {
    return items;
  }
  auto profile_name = [&](int32_t id) -> std::string {
    if (id == 0) {
      return std::string();
    }
    const SpaceProfile* p = service->GetSpaceProfile(id);
    return p ? p->name : std::string();
  };
  std::set<std::string> seen;
  // Profiles (LOAF-434): the default's name and colour, each other one by
  // its name, and whether favourites are shared or each profile's own.
  {
    const SpaceProfile& def = service->default_space_profile();
    Item d;
    d.type = 'd';
    d.key = "d";
    base::DictValue props;
    props.Set("name", def.name);
    props.Set("color", def.color);
    d.hash = Hash(props);
    d.data = std::move(props);
    items.push_back(std::move(d));
  }
  for (const SpaceProfile& sp : service->space_profiles()) {
    if (sp.name.empty()) {
      continue;
    }
    Item r;
    r.type = 'r';
    r.key = std::string("r") + kSep + Lower(sp.name);
    if (!seen.insert(r.key).second) {
      continue;
    }
    r.profile_id = sp.id;
    base::DictValue props;
    props.Set("color", sp.color);
    r.hash = Hash(props);
    r.data = props.Clone();
    r.data.Set("name", sp.name);
    items.push_back(std::move(r));
  }
  {
    Item g;
    g.type = 'g';
    g.key = "g";
    base::DictValue props;
    props.Set("separate", service->separate_favorites());
    g.hash = Hash(props);
    g.data = std::move(props);
    items.push_back(std::move(g));
  }
  for (const Space& space : service->spaces()) {
    const std::string sname = Lower(space.name);
    if (sname.empty()) {
      continue;
    }
    Item s;
    s.type = 's';
    s.key = std::string("s") + kSep + sname;
    if (!seen.insert(s.key).second) {
      continue;  // two spaces of one name: the first stands for both
    }
    s.space_id = space.id;
    base::DictValue props;
    props.Set("emoji", space.emoji);
    props.Set("color", space.color);
    props.Set("color2", space.color2);
    props.Set("text", space.text);
    props.Set("profile", profile_name(space.profile_id));
    // The theme (LOAF-589) counts as a change only once there is one: hashed
    // always, the update that brought it would mark every space as just
    // changed. Sent always, so going back to none arrives too.
    // The look by name likewise: only where |oxford_gold|, all an older
    // Loafer reads, doesn't already say it (LOAF-594).
    const bool gold = space.look == kLookOxfordGold;
    const bool named =
        !space.look.empty() && !gold && space.look != kThemeOxford;
    if (!space.theme.empty() || gold || named) {
      props.Set("theme", space.theme);
      props.Set("oxford_gold", gold);
    }
    if (named) {
      props.Set("look", space.look);
    }
    s.hash = Hash(props);
    s.data = props.Clone();
    s.data.Set("theme", space.theme);
    s.data.Set("oxford_gold", gold);
    s.data.Set("look", space.look);
    s.data.Set("name", space.name);
    items.push_back(std::move(s));

    // Folders, by their names' path from the pinned area.
    std::map<int32_t, std::vector<std::string>> paths;
    std::map<int32_t, const SpaceFolder*> by_id;
    for (const SpaceFolder& f : space.folders) {
      by_id[f.id] = &f;
    }
    auto path_of = [&](int32_t id) {
      std::vector<std::string> path;
      for (int depth = 0; id && depth < 16; ++depth) {
        auto it = by_id.find(id);
        if (it == by_id.end()) {
          break;
        }
        path.insert(path.begin(), it->second->name);
        id = it->second->parent_id;
      }
      return path;
    };
    auto path_key = [&](const std::vector<std::string>& path) {
      std::string k;
      for (const std::string& n : path) {
        k += Lower(n) + "/";
      }
      return k;
    };
    auto path_list = [](const std::vector<std::string>& path) {
      base::ListValue list;
      for (const std::string& n : path) {
        list.Append(n);
      }
      return list;
    };
    for (const SpaceFolder& folder : space.folders) {
      std::vector<std::string> path = path_of(folder.id);
      if (path.empty() || folder.name.empty()) {
        continue;
      }
      Item f;
      f.type = 'f';
      f.key = std::string("f") + kSep + sname + kSep + path_key(path);
      if (!seen.insert(f.key).second) {
        continue;
      }
      f.space_id = space.id;
      f.folder_id = folder.id;
      base::DictValue fprops;
      fprops.Set("color", folder.color);
      f.hash = Hash(fprops);
      f.data = fprops.Clone();
      f.data.Set("space", space.name);
      f.data.Set("path", path_list(path));
      items.push_back(std::move(f));
    }
    for (const SpacePin& pin : space.pins) {
      if (!SyncableUrl(pin.url)) {
        continue;
      }
      Item p;
      p.type = 'p';
      p.key = std::string("p") + kSep + sname + kSep + pin.url.spec();
      if (!seen.insert(p.key).second) {
        continue;  // the same page pinned twice: once in sync
      }
      p.space_id = space.id;
      p.pin_id = pin.id;
      std::vector<std::string> path = path_of(pin.folder_id);
      base::DictValue pprops;
      pprops.Set("name", pin.name);
      pprops.Set("folder", path_key(path));
      p.hash = Hash(pprops);
      p.data.Set("name", pin.name);
      p.data.Set("space", space.name);
      p.data.Set("url", pin.url.spec());
      p.data.Set("title", pin.title);
      p.data.Set("path", path_list(path));
      items.push_back(std::move(p));
    }
  }
  // Favourites: the default's list, and each profile's when separate.
  std::vector<int32_t> lists = {0};
  if (service->separate_favorites()) {
    for (const SpaceProfile& p : service->space_profiles()) {
      lists.push_back(p.id);
    }
  }
  for (int32_t pid : lists) {
    const std::string pname = profile_name(pid);
    if (pid && pname.empty()) {
      continue;
    }
    for (const Favorite& fav : service->favorites(pid)) {
      if (!SyncableUrl(fav.url)) {
        continue;
      }
      Item v;
      v.type = 'v';
      v.key = std::string("v") + kSep + Lower(pname) + kSep + fav.url.spec();
      if (!seen.insert(v.key).second) {
        continue;
      }
      v.profile_id = pid;
      v.hash = Hash(base::DictValue());
      v.data.Set("profile", pname);
      v.data.Set("url", fav.url.spec());
      v.data.Set("title", fav.title);
      items.push_back(std::move(v));
    }
  }
  return items;
}

void SpacesModel::Refresh() {
  if (!started_ || applying_) {
    return;
  }
  const double now = Now();
  const std::vector<Item> items = Collect();
  bool changed = false;
  {
    ScopedDictPrefUpdate ledger(prefs_, kLedgerPref);
    ScopedDictPrefUpdate tombs(prefs_, kTombsPref);
    std::set<std::string> present;
    for (const Item& item : items) {
      present.insert(item.key);
      base::DictValue* entry = ledger->FindDict(item.key);
      if (!entry) {
        base::DictValue e;
        e.Set("a", now);
        e.Set("c", now);
        e.Set("h", item.hash);
        ledger->Set(item.key, std::move(e));
        tombs->Remove(item.key);
        changed = true;
      } else if (const std::string* h = entry->FindString("h");
                 !h || *h != item.hash) {
        entry->Set("c", now);
        entry->Set("h", item.hash);
        changed = true;
      }
    }
    std::vector<std::string> gone;
    for (const auto [key, value] : *ledger) {
      if (!present.contains(key)) {
        gone.push_back(key);
      }
    }
    for (const std::string& key : gone) {
      ledger->Remove(key);
      tombs->Set(key, now);
      changed = true;
    }
    // Old deletion records go.
    const double oldest = now - kTombLife.InMillisecondsF();
    std::vector<std::string> old;
    for (const auto [key, value] : *tombs) {
      if (!value.is_double() || value.GetDouble() < oldest) {
        old.push_back(key);
      }
    }
    for (const std::string& key : old) {
      tombs->Remove(key);
    }
  }
  if (changed && on_change_) {
    on_change_.Run();
  }
}

base::DictValue SpacesModel::Build(bool spaces_part, bool favorites_part) {
  Refresh();
  base::DictValue state;
  if (!started_) {
    return state;
  }
  auto wanted = [&](char type) {
    return type == 'v' || type == 'g' ? favorites_part : spaces_part;
  };
  const base::DictValue& ledger = prefs_->GetDict(kLedgerPref);
  base::ListValue list;
  for (Item& item : Collect()) {
    if (!wanted(item.type)) {
      continue;
    }
    const base::DictValue* entry = ledger.FindDict(item.key);
    if (!entry) {
      continue;
    }
    base::DictValue out;
    out.Set("k", item.key);
    out.Set("t", std::string(1, item.type));
    out.Set("a", entry->FindDouble("a").value_or(0));
    out.Set("c", entry->FindDouble("c").value_or(0));
    out.Set("d", std::move(item.data));
    list.Append(std::move(out));
  }
  base::DictValue tombs;
  for (const auto [key, value] : prefs_->GetDict(kTombsPref)) {
    if (!key.empty() && wanted(key[0]) && value.is_double()) {
      tombs.Set(key, value.GetDouble());
    }
  }
  state.Set("items", std::move(list));
  state.Set("tombs", std::move(tombs));
  return state;
}

int32_t SpacesModel::ProfileByName(const std::string& name, bool create) {
  SpacesService* service = spaces();
  if (name.empty()) {
    return 0;
  }
  for (const SpaceProfile& p : service->space_profiles()) {
    if (Lower(p.name) == Lower(name)) {
      return p.id;
    }
  }
  return create ? service->CreateSpaceProfile(name) : 0;
}

int32_t SpacesModel::SpaceByName(const std::string& name) const {
  for (const Space& space : spaces()->spaces()) {
    if (Lower(space.name) == Lower(name)) {
      return space.id;
    }
  }
  return 0;
}

int32_t SpacesModel::FolderByPath(int32_t space_id,
                                  const std::vector<std::string>& path,
                                  bool create) {
  SpacesService* service = spaces();
  int32_t parent = 0;
  for (const std::string& name : path) {
    const Space* space = service->GetSpace(space_id);
    if (!space) {
      return -1;
    }
    int32_t found = 0;
    for (const SpaceFolder& f : space->folders) {
      if (f.parent_id == parent && Lower(f.name) == Lower(name)) {
        found = f.id;
        break;
      }
    }
    if (!found) {
      if (!create) {
        return -1;
      }
      found = service->CreateFolder(space_id, name, parent);
      if (!found) {
        return -1;
      }
    }
    parent = found;
  }
  return parent;
}

int SpacesModel::Apply(const base::DictValue& state,
                       bool spaces_part,
                       bool favorites_part) {
  SpacesService* service = spaces();
  if (!started_ || !service) {
    return 0;
  }
  auto wanted = [&](char type) {
    return (type == 'v' || type == 'g' ? favorites_part : spaces_part) &&
           (type == 's' || type == 'f' || type == 'p' || type == 'v' ||
            type == 'r' || type == 'd' || type == 'g');
  };
  Refresh();
  applying_ = true;
  int done = 0;
  changes_.clear();
  base::DictValue ledger = prefs_->GetDict(kLedgerPref).Clone();
  base::DictValue tombs = prefs_->GetDict(kTombsPref).Clone();
  std::map<std::string, Item> here;
  for (Item& item : Collect()) {
    here[item.key] = std::move(item);
  }

  // 1. Its deletions: what arrived here before it was deleted there goes.
  if (const base::DictValue* theirs = state.FindDict("tombs");
      theirs && theirs->size() <= kMaxItems) {
    std::vector<const Item*> doomed;
    for (const auto [key, value] : *theirs) {
      if (key.empty() || !wanted(key[0]) || !value.is_double() ||
          !std::isfinite(value.GetDouble())) {
        continue;
      }
      const double t = value.GetDouble();
      const std::optional<double> mine = tombs.FindDouble(key);
      if (!mine || *mine < t) {
        tombs.Set(key, t);
      }
      // A profile is never deleted from afar: its sign-ins and site data
      // live on this device. The default and the favourites mode are
      // always there.
      if (key[0] == 'r' || key[0] == 'd' || key[0] == 'g') {
        continue;
      }
      auto it = here.find(key);
      const base::DictValue* entry = ledger.FindDict(key);
      if (it != here.end() && entry && entry->FindDouble("a").value_or(0) < t) {
        doomed.push_back(&it->second);
        ledger.Remove(key);
      }
    }
    // Pins and favourites, then folders deepest first, then spaces.
    auto rank = [](const Item* i) {
      return i->type == 'p' || i->type == 'v' ? 0 : i->type == 'f' ? 1 : 2;
    };
    std::ranges::stable_sort(doomed, {}, rank);
    for (const Item* item : doomed) {
      Note('-', *item);
      switch (item->type) {
        case 'p':
          if (const Space* space = service->GetSpace(item->space_id)) {
            for (size_t i = 0; i < space->pins.size(); ++i) {
              if (space->pins[i].id == item->pin_id) {
                done += service->RemovePin(item->space_id, i) ? 1 : 0;
                break;
              }
            }
          }
          break;
        case 'v': {
          const GURL url(TextOr(item->data, "url"));
          const std::vector<Favorite>& favs = service->favorites(item->profile_id);
          for (size_t i = 0; i < favs.size(); ++i) {
            if (favs[i].url == url) {
              done += service->RemoveFavorite(item->profile_id, i) ? 1 : 0;
              break;
            }
          }
          break;
        }
        case 'f':
          if (service->GetSpace(item->space_id)) {
            done += service->DeleteFolder(item->space_id, item->folder_id) ? 1 : 0;
          }
          break;
        case 's':
          if (service->spaces().size() > 1) {
            done += service->DeleteSpace(item->space_id) ? 1 : 0;
          }
          break;
      }
    }
  }

  // 2. Its items: new ones arrive unless deleted here since; changed ones
  //    take the newer properties.
  const base::ListValue* items = state.FindList("items");
  std::vector<const base::DictValue*> incoming;
  if (items && items->size() <= kMaxItems) {
    for (const base::Value& v : *items) {
      const base::DictValue* d = v.GetIfDict();
      const std::string* t = d ? d->FindString("t") : nullptr;
      if (d && t && t->size() == 1 && wanted((*t)[0]) && Text(*d, "k") &&
          d->FindDict("d") && std::isfinite(d->FindDouble("a").value_or(NAN)) &&
          std::isfinite(d->FindDouble("c").value_or(NAN))) {
        incoming.push_back(d);
      }
    }
  }
  auto order = [](const base::DictValue* d) {
    const char t = (*d->FindString("t"))[0];
    const base::ListValue* path = d->FindDict("d")->FindList("path");
    const int depth = path ? static_cast<int>(path->size()) : 0;
    return t == 'd' || t == 'r' ? -1
           : t == 's'          ? 0
           : t == 'f'          ? 1 + depth
           : t == 'p'          ? 100
           : t == 'g'          ? 150
                               : 200;
  };
  std::ranges::stable_sort(incoming, {}, order);
  for (const base::DictValue* in : incoming) {
    const std::string key = *in->FindString("k");
    const char type = (*in->FindString("t"))[0];
    const base::DictValue& d = *in->FindDict("d");
    const double a = *in->FindDouble("a");
    const double c = *in->FindDouble("c");
    if (key[0] != type) {
      continue;
    }
    base::DictValue* entry = ledger.FindDict(key);
    if (entry) {
      // Here already: its properties, if changed there more recently.
      if (c <= entry->FindDouble("c").value_or(0)) {
        continue;
      }
      auto it = here.find(key);
      if (it == here.end()) {
        continue;
      }
      const Item& item = it->second;
      bool applied = false;
      if (type == 's') {
        const std::string emoji = TextOr(d, "emoji");
        const std::string color = TextOr(d, "color");
        const std::string color2 = TextOr(d, "color2");
        const std::string text = TextOr(d, "text");
        if (HexColor(color) && HexColor(color2) && !color.empty()) {
          service->SetSpaceEmoji(item.space_id, emoji);
          service->SetSpaceColor(item.space_id, color, color2);
          service->SetSpaceText(item.space_id, text);
          ApplyTheme(service, item.space_id, d);
          service->SetSpaceProfile(item.space_id,
                                   ProfileByName(TextOr(d, "profile"), true));
          applied = true;
        }
      } else if (type == 'f') {
        const std::string color = TextOr(d, "color");
        if (HexColor(color)) {
          applied = service->SetFolderColor(item.space_id, item.folder_id, color);
        }
      } else if (type == 'r') {
        const std::string color = TextOr(d, "color");
        if (HexColor(color)) {
          applied = service->SetSpaceProfileColor(item.profile_id, color) ||
                    true;
        }
      } else if (type == 'd') {
        const std::string name = TextOr(d, "name");
        const std::string color = TextOr(d, "color");
        if (!name.empty() && name.size() <= 64 && HexColor(color)) {
          service->RenameSpaceProfile(0, name);
          if (!color.empty()) {
            service->SetSpaceProfileColor(0, color);
          }
          applied = true;
        }
      } else if (type == 'g') {
        if (std::optional<bool> on = d.FindBool("separate");
            on && *on != service->separate_favorites()) {
          // Each profile's own lists then arrive as their favourites.
          service->SetSeparateFavorites(*on, /*copy=*/false);
          applied = true;
        } else {
          applied = on.has_value();
        }
      } else if (type == 'p') {
        service->RenamePin(item.space_id, item.pin_id, TextOr(d, "name"));
        std::vector<std::string> path;
        // Only when its folder differs: MovePin puts it last there, and the
        // order is each device's own (LOAF-628).
        if (Path(d, &path) && !SamePath(item.data, path)) {
          const int32_t folder = FolderByPath(item.space_id, path, true);
          if (folder >= 0) {
            service->MovePin(item.space_id, item.pin_id, folder, -1);
          }
        }
        applied = true;
      }
      if (applied) {
        entry->Set("c", c);
        Note('~', item);
        ++done;
      }
      continue;
    }
    // Not here: deleted here after it arrived there?
    if (tombs.FindDouble(key).value_or(-1) >= a) {
      continue;
    }
    bool made = false;
    if (type == 's') {
      const std::string name = TextOr(d, "name");
      const std::string color = TextOr(d, "color");
      const std::string color2 = TextOr(d, "color2");
      if (!name.empty() && name.size() <= 200 && !color.empty() &&
          HexColor(color) && HexColor(color2) && !SpaceByName(name)) {
        const int32_t id = service->CreateSpace(name, TextOr(d, "emoji"), color,
                                                color2, TextOr(d, "text"));
        if (id) {
          ApplyTheme(service, id, d);
          service->SetSpaceProfile(id, ProfileByName(TextOr(d, "profile"), true));
          made = true;
        }
      }
    } else if (type == 'f') {
      std::vector<std::string> path;
      const int32_t space_id = SpaceByName(TextOr(d, "space"));
      if (space_id && Path(d, &path) && !path.empty()) {
        const int32_t folder = FolderByPath(space_id, path, true);
        const std::string color = TextOr(d, "color");
        if (folder > 0 && HexColor(color) && !color.empty()) {
          service->SetFolderColor(space_id, folder, color);
        }
        made = folder > 0;
      }
    } else if (type == 'p') {
      std::vector<std::string> path;
      const int32_t space_id = SpaceByName(TextOr(d, "space"));
      const GURL url(TextOr(d, "url"));
      if (space_id && SyncableUrl(url) && Path(d, &path)) {
        const int32_t folder = FolderByPath(space_id, path, true);
        const int32_t id = service->AddPin(space_id, url, TextOr(d, "title"),
                                           folder > 0 ? folder : 0);
        if (id) {
          if (const std::string name = TextOr(d, "name"); !name.empty()) {
            service->RenamePin(space_id, id, name);
          }
          made = true;
        }
      }
    } else if (type == 'r') {
      const std::string name = TextOr(d, "name");
      const std::string color = TextOr(d, "color");
      if (!name.empty() && name.size() <= 64 && HexColor(color)) {
        const int32_t id = ProfileByName(name, true);
        if (id && !color.empty()) {
          service->SetSpaceProfileColor(id, color);
        }
        made = id != 0;
      }
    } else if (type == 'v') {
      const GURL url(TextOr(d, "url"));
      if (SyncableUrl(url)) {
        const int32_t pid = ProfileByName(TextOr(d, "profile"), true);
        made = service->AddFavorite(pid, url, TextOr(d, "title"));
      }
    }
    if (made) {
      Item seen_item;
      seen_item.type = type;
      seen_item.data = d.Clone();
      Note('+', seen_item);
      base::DictValue e;
      e.Set("a", a);
      e.Set("c", c);
      e.Set("h", "");  // filled in from what was made, below
      ledger.Set(key, std::move(e));
      tombs.Remove(key);
      ++done;
    }
  }

  // The ledger, with the hashes of what is here now; what was applied keeps
  // the peer's times, so it isn't sent back as this device's own change.
  for (const Item& item : Collect()) {
    if (base::DictValue* entry = ledger.FindDict(item.key)) {
      entry->Set("h", item.hash);
    }
  }
  prefs_->SetDict(kLedgerPref, std::move(ledger));
  prefs_->SetDict(kTombsPref, std::move(tombs));
  applying_ = false;
  // Anything the merge brought that no entry covers yet (a folder made for
  // a pin) is recorded as new now.
  Refresh();
  return done;
}

void SpacesModel::Note(char sign, const Item& item) {
  if (changes_.size() >= 40) {
    return;
  }
  const std::string name = TextOr(item.data, "name");
  const std::string title = TextOr(item.data, "title");
  std::string what;
  switch (item.type) {
    case 's':
      what = "Space " + name;
      break;
    case 'f':
      what = "Folder in " + TextOr(item.data, "space");
      break;
    case 'p':
      what = "Pin " + (name.empty() ? (title.empty() ? TextOr(item.data, "url") : title) : name) +
             " in " + TextOr(item.data, "space");
      break;
    case 'v':
      what = "Favourite " + (title.empty() ? TextOr(item.data, "url") : title);
      break;
    case 'r':
      what = "Profile " + name;
      break;
    case 'd':
      what = "The default profile";
      break;
    case 'g':
      what = std::string("Favourites ") +
             (item.data.FindBool("separate").value_or(false) ? "each profile's own"
                                                             : "shared");
      break;
    default:
      return;
  }
  changes_.push_back(std::string(1, sign) + what);
}

int SpacesModel::Adopt(const base::DictValue& state,
                       bool spaces_part,
                       bool favorites_part) {
  // Theirs, as if every item had just changed there: it arrives, or its
  // properties replace this device's. First, so the space shown is never
  // the last one left when this device's own go.
  const double now = Now() + 1;
  base::DictValue taken;
  base::ListValue items;
  std::set<std::string> theirs;
  if (const base::ListValue* list = state.FindList("items");
      list && list->size() <= kMaxItems) {
    for (const base::Value& v : *list) {
      if (!v.is_dict()) {
        continue;
      }
      base::DictValue d = v.GetDict().Clone();
      if (const std::string* k = d.FindString("k")) {
        theirs.insert(*k);
      }
      d.Set("a", now);
      d.Set("c", now);
      items.Append(std::move(d));
    }
  }
  taken.Set("items", std::move(items));
  int done = Apply(taken, spaces_part, favorites_part);
  // Then this device's own that they lack go, as deletions made now.
  base::DictValue tombs;
  for (const Item& item : Collect()) {
    const bool wanted =
        item.type == 'v' ? favorites_part : spaces_part;
    if (wanted && item.type != 'r' && item.type != 'd' && item.type != 'g' &&
        !theirs.contains(item.key)) {
      tombs.Set(item.key, now);
    }
  }
  base::DictValue gone;
  gone.Set("tombs", std::move(tombs));
  std::vector<std::string> arrived = std::move(changes_);
  done += Apply(gone, spaces_part, favorites_part);
  changes_.insert(changes_.begin(), arrived.begin(), arrived.end());
  return done;
}

SpacesModel::Preview SpacesModel::Compare(const base::DictValue& state,
                                          bool spaces_part,
                                          bool favorites_part) const {
  Preview out;
  std::map<std::string, const base::DictValue*> theirs;
  if (const base::ListValue* list = state.FindList("items")) {
    for (const base::Value& v : *list) {
      const base::DictValue* d = v.GetIfDict();
      const std::string* k = d ? d->FindString("k") : nullptr;
      if (k && !k->empty() && d->FindDict("d")) {
        theirs[*k] = d;
      }
    }
  }
  std::map<std::string, Item> mine;
  for (Item& item : Collect()) {
    mine[item.key] = std::move(item);
  }
  // Pins per space, to say "Media, with 8 pins".
  auto count_pins = [](const auto& items, const std::string& space_lower,
                       auto key_of) {
    int n = 0;
    for (const auto& entry : items) {
      const std::string& k = key_of(entry);
      if (k.size() > 2 && k[0] == 'p' &&
          k.compare(2, space_lower.size() + 1, space_lower + kSep) == 0) {
        ++n;
      }
    }
    return n;
  };
  const auto their_key = [](const auto& e) -> const std::string& { return e.first; };
  if (spaces_part) {
    for (const auto& [key, d] : theirs) {
      if (key[0] == 's' && !mine.contains(key)) {
        const std::string name = TextOr(*d->FindDict("d"), "name");
        out.spaces_added.push_back(
            {name, count_pins(theirs, key.substr(2), their_key)});
      }
      if (key[0] == 'r' && !mine.contains(key)) {
        out.profiles_added.push_back(TextOr(*d->FindDict("d"), "name"));
      }
    }
    for (const auto& [key, item] : mine) {
      if (key[0] == 's' && !theirs.contains(key)) {
        out.spaces_removed.push_back(
            {TextOr(item.data, "name"), count_pins(mine, key.substr(2), their_key)});
      }
    }
  }
  if (favorites_part) {
    int added = 0, removed = 0;
    for (const auto& [key, d] : theirs) {
      added += key[0] == 'v' && !mine.contains(key);
    }
    for (const auto& [key, item] : mine) {
      removed += key[0] == 'v' && !theirs.contains(key);
    }
    out.favorites_added = added;
    out.favorites_removed = removed;
    auto g = theirs.find("g");
    auto my_g = mine.find("g");
    if (g != theirs.end() && my_g != mine.end()) {
      const std::optional<bool> their_sep =
          g->second->FindDict("d")->FindBool("separate");
      const bool my_sep = my_g->second.data.FindBool("separate").value_or(false);
      if (their_sep && *their_sep != my_sep) {
        out.favorites_mode = *their_sep ? "each profile's own" : "shared";
        out.favorites_mode_from = my_sep ? "each profile's own" : "shared";
      }
    }
  }
  return out;
}

}  // namespace loafer::sync
