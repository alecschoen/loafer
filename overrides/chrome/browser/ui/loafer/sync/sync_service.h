// Loafer: sync between a person's own Loafers (LOAF-209). Directly between
// devices, end-to-end encrypted: a meeting point the person runs
// (server/sync/, LOAF-427) only introduces them. Loafer ships with none set,
// and while none is set nothing connects or listens.
//
// This service is the browser's side: the device's key (Ed25519, its
// private half sealed by the system keyring through OSCrypt), the meeting
// point and its password (sealed the same way), the paired devices, the
// parts to sync, pairing, and the data -- what is sent, and merging what
// arrives (SpacesModel). The network is the hidden chrome://loafer-sync
// page this service keeps loaded while sync is on: the meeting point's
// WebSocket and WebRTC's data channels, each checked against the paired key
// before anything is exchanged (LOAF-428). The page asks; this service
// signs, verifies and decides.
#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_H_

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/observer_list.h"
#include "base/task/cancelable_task_tracker.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/ui/loafer/sync/sync_lan.h"
#include "components/keyed_service/core/keyed_service.h"
#include "components/prefs/pref_change_registrar.h"

class PrefRegistrySimple;
class Profile;

namespace content {
class WebContents;
}
namespace os_crypt_async {
class Encryptor;
}

namespace loafer::sync {

class HistoryPart;
class MirrorPart;
class SettingsPart;
class SitesPart;
class SpacesModel;

extern const char kServerPref[];
extern const char kPasswordPref[];
extern const char kEnabledPref[];
extern const char kPartsPref[];
extern const char kKeyPref[];
extern const char kNamePref[];
extern const char kPeersPref[];
extern const char kLanPref[];

// The parts, in Settings' order, and whether each starts on.
struct PartDefault {
  const char* name;
  bool on;
};
inline constexpr PartDefault kParts[] = {
    {"spaces", true},   {"favorites", true}, {"settings", true},
    {"sites", true},    {"tabs", true},      {"sametabs", false},
    {"extensions", true}, {"history", false},
};

// What the page needs to connect.
struct PageConfig {
  std::string url;       // wss://host/v1/ws, or "" for none
  std::string host;      // what the device signs for
  std::string password;
  std::string key;       // this device's public key, base64
  std::string name;      // this device's name
  std::vector<std::string> peers;
  bool relay_only = false;  // --loafer-sync-relay-only, for the checks
  bool lan = false;         // on the home network too (LOAF-431)
};

// What the page is asked to do.
class PageDelegate {
 public:
  virtual ~PageDelegate() = default;
  virtual void ConfigChanged() = 0;
  virtual void SyncNow() = 0;
  virtual void LocalChanged() = 0;
  virtual void OpenPairing(const std::string& room) = 0;
  virtual void JoinPairing(const std::string& room) = 0;
  virtual void SendPairConfirm(bool match) = 0;
  virtual void ClosePairing() = 0;
  // A message from the home network, in the meeting point's words.
  virtual void LanMessage(const std::string& json) = 0;
  // Pairing's setup choice (LOAF-433), for |peer| over its link: "theirs"
  // (this device took the peer's), "mine" (the peer is to take this one's),
  // "both", or "done" (this device has taken the peer's, as asked).
  virtual void SendSetup(const std::string& peer, const std::string& mode) = 0;
};

class SyncService : public KeyedService, public LanTransport::Delegate {
 public:
  struct Device {
    std::string key;
    std::string name;
    double paired = 0;     // JavaScript time
    double last_sync = 0;  // JavaScript time; 0 never
    bool online = false;
    // What the last sync from it changed here (LOAF-436): each "+…", "-…"
    // or "~…", and when; empty with a time: nothing new.
    std::vector<std::string> got;
    double got_time = 0;
  };
  // Pairing's last step (LOAF-433): which device's setup to keep.
  struct SetupItem {
    char sign = '+';  // '+' arrives, '-' goes, '~' changes, '=' stays
    std::string text;
  };
  struct SetupGroup {
    std::string title;
    std::vector<SetupItem> items;
  };
  struct SetupChoice {
    std::string id;  // "theirs", "mine", "both"
    std::string title;
    std::string sub;
    std::vector<SetupGroup> groups;  // what changes on this device, or
                                     // for "mine" on the other
  };
  // A paired device's open tabs, as it last sent them (LOAF-430).
  struct RemoteTab {
    std::string title;
    std::string url;
    std::string space;
  };
  struct RemoteTabs {
    std::string key;
    std::string device;
    double time = 0;  // JavaScript time it sent them
    std::vector<RemoteTab> tabs;
  };
  struct Pairing {
    // "" none, "code" showing a code, "joining", "compare", "waiting" (this
    // side said they match), "setup" (choosing whose setup to keep),
    // "setup-wait" (the other device is choosing), "done", "failed".
    std::string stage;
    std::string code;
    std::string digits;
    std::string peer_name;
    std::string error;
  };
  class Observer : public base::CheckedObserver {
   public:
    virtual void OnSyncStateChanged() = 0;
  };

  explicit SyncService(Profile* profile);
  SyncService(const SyncService&) = delete;
  SyncService& operator=(const SyncService&) = delete;
  ~SyncService() override;

  static void RegisterProfilePrefs(PrefRegistrySimple* registry);
  static SyncService* Get(Profile* profile);

  void AddObserver(Observer* o) { observers_.AddObserver(o); }
  void RemoveObserver(Observer* o) { observers_.RemoveObserver(o); }

  // --- for Settings -----------------------------------------------------------
  std::string server() const;
  bool configured() const { return !server().empty(); }
  bool enabled() const;
  bool connected() const { return connected_; }
  const std::string& error() const { return error_; }
  std::string device_name() const;
  std::vector<Device> devices() const;
  std::map<std::string, bool> parts() const;
  const Pairing& pairing() const { return pairing_; }
  bool lan() const;
  bool lan_running() const { return lan_running_; }
  const std::string& lan_error() const { return lan_error_; }
  // The paired devices' open tabs, while Open tabs syncs; the device seen
  // most recently first.
  std::vector<RemoteTabs> remote_tabs() const;
  // The tab on screen that another device closed (LOAF-437): kept open,
  // and open again there, or closed now.
  void AnswerClosedTab(content::WebContents* contents, bool keep);

  // Sets the meeting point ("sync.example.com", "wss://...", or a ws://
  // address on this computer) and its password; empty clears both and
  // stops. Returns an error for Settings, or "".
  std::string SetServer(const std::string& server, const std::string& password);
  void SetEnabled(bool on);
  void SetPart(const std::string& part, bool on);
  void SetDeviceName(const std::string& name);
  void SetLan(bool on);
  void StartPairing();
  void EnterPairingCode(const std::string& code);
  void ConfirmPairing(bool match);
  void CancelPairing();
  void RemoveDevice(const std::string& key);
  void SyncNow();
  // Pairing's last step (LOAF-433): the choices with what each changes,
  // once the other device's state is here; empty until then.
  std::vector<SetupChoice> SetupPreview() const;
  void ChooseSetup(const std::string& choice);
  // Undo for a setup taken from another device, within a day of it.
  bool undo_available() const;
  std::string undo_device() const;
  void UndoSetup();

  // --- for the page -------------------------------------------------------------
  // Only the page this service hosts may act for it.
  bool IsHost(content::WebContents* contents) const;
  void AttachPage(PageDelegate* page);
  void DetachPage(PageDelegate* page);
  // Null until the keyring has answered.
  std::optional<PageConfig> GetPageConfig() const;
  bool ready() const { return encryptor_ != nullptr; }
  void WhenReady(base::OnceClosure cb);
  std::string SignAuth(const std::string& host, const std::string& nonce_b64);
  std::string SignDtls(const std::string& peer_key,
                       const std::string& local_fp,
                       const std::string& remote_fp);
  bool VerifyDtls(const std::string& peer_key,
                  const std::string& local_fp,
                  const std::string& remote_fp,
                  const std::string& sig_b64);
  // Pairing's lock-in (LOAF-639), in this order. The seal of this device's
  // number for |peer_key|, or "" when refused.
  std::string PairCommit(const std::string& peer_key, const std::string& room);
  // The number itself and the signature, given only once the other device's
  // seal is in. Both are left empty when refused.
  void PairReveal(const std::string& peer_key,
                  const std::string& room,
                  const std::string& peer_commit_b64,
                  std::string* nonce_b64,
                  std::string* sig_b64);
  // The other device's number, which must fit the seal it sent.
  bool PairPeer(const std::string& peer_key,
                const std::string& peer_name,
                const std::string& room,
                const std::string& nonce_b64,
                const std::string& sig_b64);
  void PairConfirmedByPeer(bool match);
  void PairClosed(const std::string& reason);
  // Asynchronous: history is read from the history service.
  void BuildState(const std::string& peer_key,
                  base::OnceCallback<void(const std::string&)> done);
  bool ApplyState(const std::string& peer_key, const std::string& json);
  void SetStatus(bool connected, const std::string& error);
  void PeerOnline(const std::string& peer_key, bool online);
  void SetupFromPeer(const std::string& peer_key, const std::string& mode);
  // A message for the home network, as the page would send the meeting
  // point.
  void LanSend(const std::string& json);

  // LanTransport::Delegate:
  std::string LanKey() override;
  std::string LanSign(const std::string& message) override;
  bool LanIsPeer(const std::string& key) override;
  std::vector<std::string> LanPeers() override;
  void LanDeliver(base::DictValue message) override;
  void LanRunning(bool running, const std::string& error) override;

  // KeyedService:
  void Shutdown() override;

 private:
  void OnEncryptor(scoped_refptr<os_crypt_async::Encryptor> encryptor);
  // Loads, or stops, the hidden page: on while a meeting point is set and
  // sync is on, or home-network sync is.
  void UpdateHost();
  void Notify();
  void OnLocalChange();
  bool IsPeer(const std::string& key) const;
  void FinishPairing();
  // Pairing's last step: "choose" (this device chooses), "wait" (the other
  // chooses), "mine-wait" (the other is taking this one's), "adopt-next"
  // (this one takes the other's next state), "" settled.
  std::string SetupOf(const std::string& peer_key) const;
  void SetSetup(const std::string& peer_key, const std::string& mode);
  void ApplyParsed(const std::string& peer_key,
                   const base::DictValue& state,
                   bool adopt);
  // Keeps this device's spaces, favourites and settings for Undo, then runs
  // |then|.
  void SnapshotThen(const std::string& from_device, base::OnceClosure then);
  void AdoptHeld(const std::string& peer_key, base::DictValue state);
  void ApplyIcons(const base::DictValue& state);
  void RestorePairingStage();
  // While the setup step waits for the other device's state, asks again
  // every few seconds: a link that came up late, or a state lost.
  void AskForSetup();
  void CheckTabs();
  void FailPairing(const std::string& error);
  std::string Seal(const std::string& plain) const;
  std::string Open(const std::string& sealed) const;
  std::string Sign(const std::string& message) const;
  std::string PublicKey() const;  // base64

  raw_ptr<Profile> profile_;
  std::unique_ptr<SpacesModel> model_;
  std::unique_ptr<SettingsPart> settings_;
  std::unique_ptr<SitesPart> sites_;
  std::unique_ptr<HistoryPart> history_;
  std::unique_ptr<MirrorPart> mirror_;
  std::unique_ptr<LanTransport> lan_;
  // States held while pairing's setup is chosen, by peer.
  std::map<std::string, base::DictValue> held_;
  bool pairing_joined_ = false;  // this device typed the code
  base::CancelableTaskTracker icon_tracker_;
  base::RepeatingTimer setup_ask_timer_;
  // Open tabs, looked at every few seconds while a paired device is online:
  // a change sends them (LOAF-430).
  base::RepeatingTimer tabs_timer_;
  std::string tabs_seen_;
  bool lan_running_ = false;
  std::string lan_error_;
  scoped_refptr<os_crypt_async::Encryptor> encryptor_;
  std::vector<base::OnceClosure> when_ready_;
  std::string seed_;  // the private key's seed, in memory once opened
  std::string public_key_;
  std::unique_ptr<content::WebContents> host_;
  raw_ptr<PageDelegate> page_ = nullptr;
  bool connected_ = false;
  std::string error_;
  std::set<std::string> online_;
  Pairing pairing_;
  std::string pairing_room_;
  std::string pairing_peer_;
  // One pairing's lock-in (LOAF-639): one device, one number and one seal
  // each way. A second of any ends the pairing: starting over takes a new
  // code.
  struct Exchange {
    std::string peer;         // its key, base64
    std::string nonce;        // this device's number
    std::string commit;       // and its seal
    std::string peer_commit;  // the other device's seal
  };
  Exchange exchange_;
  bool local_confirmed_ = false;
  bool remote_confirmed_ = false;
  base::OneShotTimer pairing_timer_;
  base::OneShotTimer change_timer_;
  PrefChangeRegistrar prefs_;
  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<SyncService> weak_factory_{this};
};

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_H_
