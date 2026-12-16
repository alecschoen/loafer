// Loafer: what sync carries for spaces, pins, folders and favourites, and
// how a paired device's state merges into this one (LOAF-209, LOAF-428).
//
// Each item has an identity that means the same on every device -- a space
// by its name, a folder by its path in its space, a pin by its space and
// URL, a favourite by its profile and URL -- and a ledger entry: when it
// appeared here ("a"), when its properties last changed ("c") and a hash of
// those properties. What disappears leaves a deletion record (a tombstone)
// with its time. Merging another device's state:
//  - its deletion of an item removes it here, when the deletion is newer
//    than the item's arrival here;
//  - its items arrive here, unless this device deleted them after they
//    arrived there;
//  - an item's properties follow whichever device changed them last.
// Order on screen isn't synced: each device keeps its own.
#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_MODEL_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_MODEL_H_

#include <map>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "base/values.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"

class PrefRegistrySimple;
class PrefService;
class Profile;

namespace loafer::sync {

extern const char kLedgerPref[];
extern const char kTombsPref[];

// The parts a state carries, as Settings names them.
inline constexpr char kPartSpaces[] = "spaces";
inline constexpr char kPartFavorites[] = "favorites";

class SpacesModel : public SpacesService::Observer {
 public:
  explicit SpacesModel(Profile* profile);
  SpacesModel(const SpacesModel&) = delete;
  SpacesModel& operator=(const SpacesModel&) = delete;
  ~SpacesModel() override;

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);

  // Follows the spaces from now on, keeping the ledger. Called while sync
  // is set up; nothing is recorded otherwise.
  void Start();
  void Stop();
  // Run after a change of this device's own (not one applied from a peer).
  void set_on_change(base::RepeatingClosure cb) { on_change_ = std::move(cb); }

  // This device's state for |spaces| and |favorites|.
  base::DictValue Build(bool spaces, bool favorites);
  // Merges a peer's state. Untrusted input: what doesn't fit is skipped.
  // Returns how many items were added, changed or removed here.
  int Apply(const base::DictValue& state, bool spaces, bool favorites);
  // Pairing's "Use Laptop's" (LOAF-433): this device becomes the peer's --
  // its items arrive or replace this device's, and this device's own the
  // peer lacks are deleted. Profiles are never deleted.
  int Adopt(const base::DictValue& state, bool spaces, bool favorites);

  // What adopting |state| would change here, for pairing's preview.
  struct SpaceCount {
    std::string name;
    int pins = 0;
  };
  struct Preview {
    std::vector<SpaceCount> spaces_added;
    std::vector<SpaceCount> spaces_removed;
    std::vector<std::string> profiles_added;
    int favorites_added = 0;
    int favorites_removed = 0;
    std::string favorites_mode;  // "" unchanged
    std::string favorites_mode_from;
  };
  Preview Compare(const base::DictValue& state, bool spaces, bool favorites) const;
  // What the last Apply or Adopt changed here, each "+…", "-…" or "~…".
  const std::vector<std::string>& changes() const { return changes_; }

  // SpacesService::Observer:
  void OnSpacesChanged() override;
  void OnFavoritesChanged(int32_t profile_id) override;

 private:
  struct Item {
    std::string key;
    char type = 0;  // 's'pace, 'f'older, 'p'in, 'v' favourite
    base::DictValue data;
    std::string hash;
    // Where it is here, to change or remove it.
    int32_t space_id = 0;
    int32_t folder_id = 0;
    int32_t pin_id = 0;
    int32_t profile_id = 0;
  };
  std::vector<Item> Collect() const;
  void Note(char sign, const Item& item);
  // The ledger brought up to date with what is here now.
  void Refresh();
  SpacesService* spaces() const;
  int32_t ProfileByName(const std::string& name, bool create);
  int32_t SpaceByName(const std::string& name) const;
  int32_t FolderByPath(int32_t space_id,
                       const std::vector<std::string>& path,
                       bool create);

  raw_ptr<Profile> profile_;
  raw_ptr<PrefService> prefs_;
  bool started_ = false;
  bool applying_ = false;
  std::vector<std::string> changes_;
  base::RepeatingClosure on_change_;
  base::ScopedObservation<SpacesService, SpacesService::Observer> observation_{
      this};
};

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_MODEL_H_
