#include "chrome/browser/ui/loafer/sync/sync_service.h"

#include <algorithm>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/rand_util.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/time/time.h"
#include "base/barrier_callback.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/favicon/favicon_service_factory.h"
#include "chrome/browser/ui/loafer/data/loafer_profile_transfer.h"
#include "components/favicon/core/favicon_service.h"
#include "components/favicon_base/favicon_types.h"
#include "components/keyed_service/core/service_access_type.h"
#include "ui/gfx/image/image.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/sync/sync_model.h"
#include "chrome/browser/ui/loafer/sync/sync_parts.h"
#include "chrome/browser/ui/loafer/whats_new/whats_new.h"
#include "chrome/browser/ui/loafer/sync/sync_service_factory.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "crypto/random.h"
#include "crypto/sha2.h"
#include "net/base/network_interfaces.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace loafer::sync {

const char kServerPref[] = "loafer.sync.server";
const char kPasswordPref[] = "loafer.sync.password";
const char kEnabledPref[] = "loafer.sync.enabled";
const char kPartsPref[] = "loafer.sync.parts";
const char kKeyPref[] = "loafer.sync.key";
const char kNamePref[] = "loafer.sync.name";
const char kPeersPref[] = "loafer.sync.peers";
const char kLanPref[] = "loafer.sync.lan";
// The paired devices' open tabs: {key: {"name", "t", "tabs": [...]}}.
const char kRemoteTabsPref[] = "loafer.sync.remote_tabs";
// This device's spaces, favourites and settings from before it took another
// device's setup (LOAF-433): {"t", "device", "data"}, for Undo, a day.
const char kUndoPref[] = "loafer.sync.undo";

namespace {

constexpr char kHostUrl[] = "chrome://loafer-sync/";
constexpr size_t kMaxState = 8 * 1024 * 1024;
constexpr base::TimeDelta kPairingLife = base::Minutes(5);
// A change here reaches the paired devices this long after the last edit
// of a run of them.
constexpr base::TimeDelta kChangeDelay = base::Milliseconds(1500);
// History is sent from this long before the devices last synced, for
// clocks that differ a little.
constexpr double kHistoryOverlapMs = 10 * 60 * 1000;
constexpr base::TimeDelta kUndoLife = base::Days(1);
// Icons travel with pins and favourites (LOAF-435): this many, this small.
constexpr size_t kMaxIcons = 400;
constexpr size_t kMaxIconBytes = 8 * 1024;

// Pairing codes: two words and two digits ("maple-river-42"), easy to
// read out and type. The room is the code's hash; the six digits to
// compare come from both keys, both devices' numbers and the code
// (PairPeer).
constexpr const char* kWords[] = {
    "acorn",  "amber",  "anchor", "apple",  "aspen",  "badger", "basil",
    "beacon", "birch",  "bison",  "bramble", "brook", "cactus", "candle",
    "canyon", "cedar",  "cherry", "cloud",  "clover", "cobalt", "comet",
    "copper", "coral",  "cotton", "crane",  "cricket", "daisy", "delta",
    "dune",   "eagle",  "ember",  "fern",   "fig",    "finch",  "fjord",
    "flint",  "fox",    "garnet", "ginger", "glacier", "grove", "harbor",
    "hazel",  "heron",  "honey",  "indigo", "iris",   "ivy",    "jade",
    "juniper", "kelp",  "kite",   "lagoon", "lark",   "laurel", "lemon",
    "lilac",  "linen",  "lotus",  "lynx",   "maple",  "marble", "meadow",
    "mint",   "moss",   "nectar", "nutmeg", "oak",    "ocean",  "olive",
    "onyx",   "orchid", "otter",  "pebble", "pepper", "pine",   "plum",
    "poppy",  "quartz", "quill",  "raven",  "reed",   "ridge",  "river",
    "robin",  "rose",   "saffron", "sage",  "sand",   "sapphire", "sequoia",
    "shell",  "sierra", "silver", "sky",    "slate",  "sparrow", "spruce",
    "stone",  "storm",  "summit", "swan",   "tango",  "teal",   "thistle",
    "thunder", "tide",  "timber", "topaz",  "tulip",  "tundra", "umber",
    "valley", "velvet", "violet", "walnut", "willow", "wind",   "wren",
    "yarrow", "zephyr", "zinnia", "harvest", "lantern", "orbit", "prairie",
    "quiver", "rapids",
};

std::string Hex(const std::string& bytes) {
  return base::ToLowerASCII(base::HexEncode(bytes));
}

std::string RoomFor(const std::string& code) {
  return Hex(crypto::SHA256HashString(code));
}

std::string Label(const char* label) {
  return std::string(label) + '\0';
}

// What a device shows when the other's part of the lock-in is wrong.
constexpr char kUnproven[] = "The other device couldn't prove its key.";

// The seal of a device's number (LOAF-639): bound to both keys and the room,
// so it is no use from another device or in another pairing.
std::string PairSeal(const std::string& from,
                     const std::string& to,
                     const std::string& room,
                     const std::string& nonce) {
  return crypto::SHA256HashString(Label("loafer-commit-v1") + from + to +
                                  '\0' + room + '\0' + nonce);
}

std::string Decode(const std::string& b64, size_t want) {
  std::string out;
  if (!base::Base64Decode(b64, &out) || out.size() != want) {
    return std::string();
  }
  return out;
}

double Now() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

// The meeting point as the person gave it, to the page's URL and the name
// it signs for. "sync.example.com" means wss://sync.example.com/v1/ws; a
// plain ws:// only on this computer (the checks' local server).
bool ParseServer(const std::string& input, GURL* url, std::string* host) {
  std::string s(base::TrimWhitespaceASCII(input, base::TRIM_ALL));
  if (s.empty()) {
    return false;
  }
  if (s.find("://") == std::string::npos) {
    s = "wss://" + s;
  }
  GURL u(s);
  if (!u.is_valid() || !u.has_host() || u.has_username() || u.has_password()) {
    return false;
  }
  const bool local = u.host() == "127.0.0.1" || u.host() == "localhost" ||
                     u.host() == "[::1]";
  if (u.scheme() != url::kWssScheme &&
      !(u.scheme() == url::kWsScheme && local)) {
    return false;
  }
  if (u.path().empty() || u.path() == "/") {
    GURL::Replacements r;
    r.SetPathStr("/v1/ws");
    u = u.ReplaceComponents(r);
  }
  *url = u;
  *host = base::StrCat({u.host(), u.has_port() ? ":" : "", u.port()});
  return true;
}

}  // namespace

SyncService::SyncService(Profile* profile)
    : profile_(profile),
      model_(std::make_unique<SpacesModel>(profile)),
      settings_(std::make_unique<SettingsPart>(profile)),
      sites_(std::make_unique<SitesPart>(profile)),
      history_(std::make_unique<HistoryPart>(profile)),
      mirror_(std::make_unique<MirrorPart>(profile)),
      lan_(std::make_unique<LanTransport>(profile, this)) {
  const auto changed = base::BindRepeating(&SyncService::OnLocalChange,
                                           weak_factory_.GetWeakPtr());
  model_->set_on_change(changed);
  settings_->set_on_change(changed);
  sites_->set_on_change(changed);
  prefs_.Init(profile->GetPrefs());
  g_browser_process->os_crypt_async()->GetInstance(
      base::BindOnce(&SyncService::OnEncryptor, weak_factory_.GetWeakPtr()));
}

SyncService::~SyncService() = default;

// static
void SyncService::RegisterProfilePrefs(PrefRegistrySimple* registry) {
  registry->RegisterStringPref(kServerPref, std::string());
  registry->RegisterStringPref(kPasswordPref, std::string());
  registry->RegisterBooleanPref(kEnabledPref, true);
  registry->RegisterDictionaryPref(kPartsPref);
  registry->RegisterStringPref(kKeyPref, std::string());
  registry->RegisterStringPref(kNamePref, std::string());
  registry->RegisterListPref(kPeersPref);
  registry->RegisterBooleanPref(kLanPref, false);
  registry->RegisterDictionaryPref(kRemoteTabsPref);
  registry->RegisterDictionaryPref(kUndoPref);
  SpacesModel::RegisterProfilePrefs(registry);
  SettingsPart::RegisterProfilePrefs(registry);
  SitesPart::RegisterProfilePrefs(registry);
  HistoryPart::RegisterProfilePrefs(registry);
  MirrorPart::RegisterProfilePrefs(registry);
  RegisterExtensionPrefs(registry);
}

// static
SyncService* SyncService::Get(Profile* profile) {
  return SyncServiceFactory::GetForProfile(profile);
}

void SyncService::Shutdown() {
  lan_.reset();
  host_.reset();
  page_ = nullptr;
  model_->Stop();
  settings_->Stop();
  sites_->Stop();
  history_->Stop();
}

void SyncService::OnEncryptor(
    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  encryptor_ = std::move(encryptor);
  PrefService* prefs = profile_->GetPrefs();
  std::string seed = Open(prefs->GetString(kKeyPref));
  if (seed.size() != 32) {
    // The first time, or a keyring that no longer opens the old key: a new
    // key, and with it the old pairings go -- their devices knew the old.
    seed.resize(32);
    crypto::RandBytes(base::as_writable_byte_span(seed));
    prefs->SetString(kKeyPref, Seal(seed));
    if (!prefs->GetList(kPeersPref).empty()) {
      prefs->ClearPref(kPeersPref);
    }
  }
  seed_ = seed;
  uint8_t pub[32], priv[64];
  ED25519_keypair_from_seed(pub, priv,
                            reinterpret_cast<const uint8_t*>(seed_.data()));
  public_key_ = base::Base64Encode(base::as_byte_span(pub));
  for (base::OnceClosure& cb : std::exchange(when_ready_, {})) {
    std::move(cb).Run();
  }
  RestorePairingStage();
  UpdateHost();
  Notify();
}

void SyncService::WhenReady(base::OnceClosure cb) {
  if (encryptor_) {
    std::move(cb).Run();
  } else {
    when_ready_.push_back(std::move(cb));
  }
}

std::string SyncService::Seal(const std::string& plain) const {
  std::string sealed;
  if (!encryptor_ || plain.empty() || !encryptor_->EncryptString(plain, &sealed)) {
    return std::string();
  }
  return base::Base64Encode(sealed);
}

std::string SyncService::Open(const std::string& b64) const {
  std::string sealed, plain;
  if (!encryptor_ || b64.empty() || !base::Base64Decode(b64, &sealed) ||
      !encryptor_->DecryptString(sealed, &plain)) {
    return std::string();
  }
  return plain;
}

std::string SyncService::Sign(const std::string& message) const {
  if (seed_.size() != 32) {
    return std::string();
  }
  uint8_t pub[32], priv[64], sig[64];
  ED25519_keypair_from_seed(pub, priv,
                            reinterpret_cast<const uint8_t*>(seed_.data()));
  ED25519_sign(sig, reinterpret_cast<const uint8_t*>(message.data()),
               message.size(), priv);
  return base::Base64Encode(base::as_byte_span(sig));
}

std::string SyncService::PublicKey() const {
  return public_key_;
}

// --- settings -------------------------------------------------------------------

std::string SyncService::server() const {
  return profile_->GetPrefs()->GetString(kServerPref);
}

bool SyncService::enabled() const {
  return profile_->GetPrefs()->GetBoolean(kEnabledPref);
}

bool SyncService::lan() const {
  return profile_->GetPrefs()->GetBoolean(kLanPref);
}

std::string SyncService::device_name() const {
  std::string name = profile_->GetPrefs()->GetString(kNamePref);
  if (name.empty()) {
    name = net::GetHostName();
  }
  return name.empty() ? std::string("Loafer") : name;
}

std::map<std::string, bool> SyncService::parts() const {
  const base::DictValue& set = profile_->GetPrefs()->GetDict(kPartsPref);
  std::map<std::string, bool> out;
  for (const PartDefault& p : kParts) {
    out[p.name] = set.FindBool(p.name).value_or(p.on);
  }
  return out;
}

std::vector<SyncService::Device> SyncService::devices() const {
  std::vector<Device> out;
  for (const base::Value& v : profile_->GetPrefs()->GetList(kPeersPref)) {
    const base::DictValue* d = v.GetIfDict();
    const std::string* key = d ? d->FindString("key") : nullptr;
    if (!key) {
      continue;
    }
    Device dev;
    dev.key = *key;
    dev.name = d->FindString("name") ? *d->FindString("name") : "";
    dev.paired = d->FindDouble("paired").value_or(0);
    dev.last_sync = d->FindDouble("last").value_or(0);
    dev.online = online_.contains(*key);
    if (const base::DictValue* got = d->FindDict("got")) {
      dev.got_time = got->FindDouble("t").value_or(0);
      if (const base::ListValue* list = got->FindList("list")) {
        for (const base::Value& v : *list) {
          if (v.is_string()) {
            dev.got.push_back(v.GetString());
          }
        }
      }
    }
    out.push_back(std::move(dev));
  }
  return out;
}

bool SyncService::IsPeer(const std::string& key) const {
  for (const Device& d : devices()) {
    if (d.key == key) {
      return true;
    }
  }
  return false;
}

std::string SyncService::SetServer(const std::string& server,
                                   const std::string& password) {
  PrefService* prefs = profile_->GetPrefs();
  if (base::TrimWhitespaceASCII(server, base::TRIM_ALL).empty()) {
    prefs->ClearPref(kServerPref);
    prefs->ClearPref(kPasswordPref);
    UpdateHost();
    Notify();
    return std::string();
  }
  GURL url;
  std::string host;
  if (!ParseServer(server, &url, &host)) {
    return "That isn't a meeting point's address: a name like "
           "sync.example.com.";
  }
  if (password.size() < 16) {
    return "The meeting point's password is at least 16 characters.";
  }
  if (!encryptor_) {
    return "Your system's keyring isn't open yet. Try again in a moment.";
  }
  const std::string sealed = Seal(password);
  if (sealed.empty()) {
    return "The password couldn't be stored in your system's keyring.";
  }
  prefs->SetString(kServerPref, url.spec());
  prefs->SetString(kPasswordPref, sealed);
  error_.clear();
  if (page_) {
    page_->ConfigChanged();
  }
  UpdateHost();
  Notify();
  return std::string();
}

void SyncService::SetEnabled(bool on) {
  profile_->GetPrefs()->SetBoolean(kEnabledPref, on);
  UpdateHost();
  Notify();
}

void SyncService::SetPart(const std::string& part, bool on) {
  for (const PartDefault& p : kParts) {
    if (part == p.name) {
      ScopedDictPrefUpdate(profile_->GetPrefs(), kPartsPref)->Set(part, on);
      if (part == "tabs" && !on) {
        profile_->GetPrefs()->ClearPref(kRemoteTabsPref);
      }
      // The same tabs everywhere rides on open tabs: off, its ledger goes.
      if ((part == "tabs" || part == "sametabs") && !on) {
        mirror_->Forget();
      }
      // Switched on: the peers send theirs back, so what they have arrives
      // now, not with their next change.
      if (on && page_) {
        page_->SyncNow();
      }
      Notify();
      return;
    }
  }
}

void SyncService::SetDeviceName(const std::string& name) {
  std::string n(base::TrimWhitespaceASCII(name, base::TRIM_ALL));
  if (n.size() > 64) {
    n.resize(64);
  }
  profile_->GetPrefs()->SetString(kNamePref, n);
  if (page_) {
    page_->ConfigChanged();
  }
  Notify();
}

void SyncService::SetLan(bool on) {
  profile_->GetPrefs()->SetBoolean(kLanPref, on);
  UpdateHost();
  Notify();
}

void SyncService::RemoveDevice(const std::string& key) {
  ScopedListPrefUpdate peers(profile_->GetPrefs(), kPeersPref);
  peers->EraseIf([&](const base::Value& v) {
    const base::DictValue* d = v.GetIfDict();
    return d && d->FindString("key") && *d->FindString("key") == key;
  });
  online_.erase(key);
  held_.erase(key);
  ScopedDictPrefUpdate(profile_->GetPrefs(), kRemoteTabsPref)->Remove(key);
  if (page_) {
    page_->ConfigChanged();
  }
  Notify();
}

void SyncService::SyncNow() {
  if (page_) {
    page_->SyncNow();
  }
}

// --- pairing ----------------------------------------------------------------------

void SyncService::StartPairing() {
  if (!page_ || !(connected_ || lan_running_)) {
    FailPairing("Loafer isn't connected to the meeting point.");
    return;
  }
  const size_t n = std::size(kWords);
  pairing_ = {};
  pairing_joined_ = false;
  pairing_.stage = "code";
  pairing_.code = base::StringPrintf(
      "%s-%s-%02d", kWords[base::RandIntInclusive(0, static_cast<int>(n) - 1)],
      kWords[base::RandIntInclusive(0, static_cast<int>(n) - 1)], base::RandIntInclusive(0, 99));
  pairing_room_ = RoomFor(pairing_.code);
  pairing_peer_.clear();
  exchange_ = {};
  local_confirmed_ = remote_confirmed_ = false;
  page_->OpenPairing(pairing_room_);
  pairing_timer_.Start(FROM_HERE, kPairingLife,
                       base::BindOnce(&SyncService::FailPairing,
                                      base::Unretained(this),
                                      std::string("The code expired.")));
  Notify();
}

void SyncService::EnterPairingCode(const std::string& input) {
  if (!page_ || !(connected_ || lan_running_)) {
    FailPairing("Loafer isn't connected to the meeting point.");
    return;
  }
  std::string code = base::ToLowerASCII(
      base::TrimWhitespaceASCII(input, base::TRIM_ALL));
  std::replace(code.begin(), code.end(), ' ', '-');
  if (code.size() < 5 || code.size() > 40) {
    FailPairing("That isn't a pairing code.");
    return;
  }
  pairing_ = {};
  pairing_joined_ = true;
  pairing_.stage = "joining";
  pairing_.code = code;
  pairing_room_ = RoomFor(code);
  pairing_peer_.clear();
  exchange_ = {};
  local_confirmed_ = remote_confirmed_ = false;
  page_->JoinPairing(pairing_room_);
  pairing_timer_.Start(FROM_HERE, kPairingLife,
                       base::BindOnce(&SyncService::FailPairing,
                                      base::Unretained(this),
                                      std::string("Pairing took too long.")));
  Notify();
}

std::string SyncService::PairCommit(const std::string& peer_key,
                                    const std::string& room) {
  if ((pairing_.stage != "code" && pairing_.stage != "joining") ||
      room != pairing_room_) {
    return std::string();
  }
  const std::string peer = Decode(peer_key, 32);
  const std::string mine = Decode(PublicKey(), 32);
  if (peer.empty() || mine.empty() || peer == mine ||
      !exchange_.peer.empty()) {
    FailPairing(kUnproven);
    return std::string();
  }
  exchange_.peer = peer_key;
  exchange_.nonce.assign(32, '\0');
  crypto::RandBytes(base::as_writable_byte_span(exchange_.nonce));
  exchange_.commit = PairSeal(mine, peer, room, exchange_.nonce);
  return base::Base64Encode(exchange_.commit);
}

void SyncService::PairReveal(const std::string& peer_key,
                             const std::string& room,
                             const std::string& peer_commit_b64,
                             std::string* nonce_b64,
                             std::string* sig_b64) {
  if ((pairing_.stage != "code" && pairing_.stage != "joining") ||
      room != pairing_room_) {
    return;
  }
  const std::string commit = Decode(peer_commit_b64, 32);
  if (commit.empty() || exchange_.peer.empty() || exchange_.peer != peer_key ||
      !exchange_.peer_commit.empty()) {
    FailPairing(kUnproven);
    return;
  }
  exchange_.peer_commit = commit;
  *nonce_b64 = base::Base64Encode(exchange_.nonce);
  *sig_b64 = Sign(Label("loafer-pair-v2") + Decode(PublicKey(), 32) +
                  Decode(peer_key, 32) + '\0' + room + '\0' +
                  exchange_.commit + exchange_.peer_commit);
}

bool SyncService::PairPeer(const std::string& peer_key,
                           const std::string& peer_name,
                           const std::string& room,
                           const std::string& nonce_b64,
                           const std::string& sig_b64) {
  if ((pairing_.stage != "code" && pairing_.stage != "joining") ||
      room != pairing_room_ || peer_key == PublicKey()) {
    return false;
  }
  if (nonce_b64.empty() && exchange_.peer_commit.empty()) {
    // Before the lock-in, a device said hello with neither.
    FailPairing("Your other device has an older Loafer. Update it, then pair "
                "again.");
    return false;
  }
  const std::string peer = Decode(peer_key, 32);
  const std::string mine = Decode(PublicKey(), 32);
  const std::string nonce = Decode(nonce_b64, 32);
  const std::string sig = Decode(sig_b64, 64);
  // The number fits the seal sent before this device's own was opened, and
  // the device holds the key it was introduced with.
  const std::string message = Label("loafer-pair-v2") + peer + mine + '\0' +
                              room + '\0' + exchange_.peer_commit +
                              exchange_.commit;
  if (peer.empty() || mine.empty() || nonce.empty() || sig.empty() ||
      exchange_.peer != peer_key || exchange_.peer_commit.empty() ||
      PairSeal(peer, mine, room, nonce) != exchange_.peer_commit ||
      !ED25519_verify(reinterpret_cast<const uint8_t*>(message.data()),
                      message.size(),
                      reinterpret_cast<const uint8_t*>(sig.data()),
                      reinterpret_cast<const uint8_t*>(peer.data()))) {
    FailPairing(kUnproven);
    return false;
  }
  // The six digits, from both keys, both numbers and the code. Neither side
  // could choose its number knowing the other's, so if someone else's key was
  // introduced the screens differ, but for one chance in a million.
  const std::string one = peer + nonce, two = mine + exchange_.nonce;
  const std::string digest = crypto::SHA256HashString(
      Label("loafer-sas-v2") + std::min(one, two) + std::max(one, two) + '\0' +
      pairing_.code);
  uint32_t n = 0;
  for (int i = 0; i < 4; ++i) {
    n = (n << 8) | static_cast<uint8_t>(digest[i]);
  }
  n %= 1000000;
  pairing_.digits = base::StringPrintf("%03u · %03u", n / 1000, n % 1000);
  std::string name(base::TrimWhitespaceASCII(peer_name, base::TRIM_ALL));
  if (name.size() > 64) {
    name.resize(64);
  }
  pairing_.peer_name = name.empty() ? std::string("another device") : name;
  pairing_.stage = "compare";
  pairing_peer_ = peer_key;
  Notify();
  return true;
}

void SyncService::ConfirmPairing(bool match) {
  if (pairing_.stage != "compare") {
    return;
  }
  if (page_) {
    page_->SendPairConfirm(match);
  }
  if (!match) {
    FailPairing("Pairing stopped: the numbers didn't match.");
    return;
  }
  local_confirmed_ = true;
  pairing_.stage = "waiting";
  if (remote_confirmed_) {
    FinishPairing();
  } else {
    Notify();
  }
}

void SyncService::PairConfirmedByPeer(bool match) {
  if (pairing_.stage != "compare" && pairing_.stage != "waiting") {
    return;
  }
  if (!match) {
    FailPairing("The other device said the numbers don't match.");
    return;
  }
  remote_confirmed_ = true;
  if (local_confirmed_) {
    FinishPairing();
  }
}

void SyncService::FinishPairing() {
  pairing_timer_.Stop();
  exchange_ = {};
  {
    ScopedListPrefUpdate peers(profile_->GetPrefs(), kPeersPref);
    peers->EraseIf([&](const base::Value& v) {
      const base::DictValue* d = v.GetIfDict();
      return d && d->FindString("key") && *d->FindString("key") == pairing_peer_;
    });
    base::DictValue d;
    d.Set("key", pairing_peer_);
    d.Set("name", pairing_.peer_name);
    d.Set("paired", Now());
    d.Set("last", 0.0);
    // Nothing merges until the device that typed the code has chosen whose
    // setup to keep (LOAF-433).
    d.Set("setup", pairing_joined_ ? "choose" : "wait");
    peers->Append(std::move(d));
  }
  pairing_.stage = pairing_joined_ ? "setup" : "setup-wait";
  if (pairing_joined_) {
    AskForSetup();
  }
  if (page_) {
    page_->ClosePairing();
    page_->ConfigChanged();
  }
  Notify();
}

void SyncService::FailPairing(const std::string& error) {
  const bool active = pairing_.stage == "code" || pairing_.stage == "joining" ||
                      pairing_.stage == "compare" || pairing_.stage == "waiting";
  pairing_timer_.Stop();
  if (active && page_) {
    page_->ClosePairing();
  }
  pairing_ = {};
  pairing_.stage = "failed";
  pairing_.error = error;
  pairing_room_.clear();
  pairing_peer_.clear();
  exchange_ = {};
  Notify();
}

void SyncService::CancelPairing() {
  const bool active = pairing_.stage == "code" || pairing_.stage == "joining" ||
                      pairing_.stage == "compare" || pairing_.stage == "waiting";
  pairing_timer_.Stop();
  if (active && page_) {
    if (pairing_.stage == "compare") {
      page_->SendPairConfirm(false);
    }
    page_->ClosePairing();
  }
  pairing_ = {};
  pairing_room_.clear();
  pairing_peer_.clear();
  exchange_ = {};
  Notify();
}

void SyncService::PairClosed(const std::string& reason) {
  if (pairing_.stage != "code" && pairing_.stage != "joining" &&
      pairing_.stage != "compare" && pairing_.stage != "waiting") {
    return;
  }
  if (reason == "no-room") {
    FailPairing("No device is showing that code. Check it, or make a new one.");
  } else if (reason == "room-full" || reason == "room-taken") {
    FailPairing("That code is already being used. Make a new one.");
  } else {
    FailPairing("Pairing was stopped on the other device.");
  }
}

// --- the page ------------------------------------------------------------------------

bool SyncService::IsHost(content::WebContents* contents) const {
  return contents && contents == host_.get();
}

void SyncService::AttachPage(PageDelegate* page) {
  page_ = page;
}

void SyncService::DetachPage(PageDelegate* page) {
  if (page_ == page) {
    page_ = nullptr;
    connected_ = false;
    online_.clear();
  }
}

std::optional<PageConfig> SyncService::GetPageConfig() const {
  if (!encryptor_) {
    return std::nullopt;
  }
  PageConfig c;
  GURL url;
  std::string host;
  if (enabled() && ParseServer(server(), &url, &host)) {
    c.url = url.spec();
    c.host = host;
    c.password = Open(profile_->GetPrefs()->GetString(kPasswordPref));
  }
  c.key = PublicKey();
  c.name = device_name();
  for (const Device& d : devices()) {
    c.peers.push_back(d.key);
  }
  c.relay_only = base::CommandLine::ForCurrentProcess()->HasSwitch(
      "loafer-sync-relay-only");
  c.lan = lan_running_;
  return c;
}

std::string SyncService::SignAuth(const std::string& host,
                                  const std::string& nonce_b64) {
  GURL url;
  std::string mine;
  const std::string nonce = Decode(nonce_b64, 32);
  // Only for the meeting point set here, under its own name.
  if (nonce.empty() || !ParseServer(server(), &url, &mine) || host != mine) {
    return std::string();
  }
  return Sign(Label("loafer-sync-v1") + host + '\0' + nonce);
}

std::string SyncService::SignDtls(const std::string& peer_key,
                                  const std::string& local_fp,
                                  const std::string& remote_fp) {
  const std::string peer = Decode(peer_key, 32);
  const std::string mine = Decode(PublicKey(), 32);
  if (!IsPeer(peer_key) || peer.empty() || mine.empty() || local_fp.empty() ||
      remote_fp.empty() || local_fp.size() > 200 || remote_fp.size() > 200) {
    return std::string();
  }
  return Sign(Label("loafer-dtls-v1") + mine + peer + '\0' + local_fp + '\0' +
              remote_fp);
}

bool SyncService::VerifyDtls(const std::string& peer_key,
                             const std::string& local_fp,
                             const std::string& remote_fp,
                             const std::string& sig_b64) {
  const std::string peer = Decode(peer_key, 32);
  const std::string mine = Decode(PublicKey(), 32);
  const std::string sig = Decode(sig_b64, 64);
  if (!IsPeer(peer_key) || peer.empty() || mine.empty() || sig.empty()) {
    return false;
  }
  // It signed its own certificate's fingerprint (our remote) and ours (our
  // local): a meeting point in the middle has its own certificate on each
  // side, and one of the two doesn't match.
  const std::string message = Label("loafer-dtls-v1") + peer + mine + '\0' +
                              remote_fp + '\0' + local_fp;
  return ED25519_verify(reinterpret_cast<const uint8_t*>(message.data()),
                        message.size(),
                        reinterpret_cast<const uint8_t*>(sig.data()),
                        reinterpret_cast<const uint8_t*>(peer.data())) == 1;
}

void SyncService::BuildState(
    const std::string& peer_key,
    base::OnceCallback<void(const std::string&)> done) {
  if (!IsPeer(peer_key)) {
    std::move(done).Run(std::string());
    return;
  }
  const std::map<std::string, bool> on = parts();
  base::DictValue state;
  state.Set("v", 1);
  state.Set("device", device_name());
  state.Set("version", whats_new::ShortVersion());
  state.Set("spaces", model_->Build(on.at("spaces"), on.at("favorites")));
  if (on.at("settings")) {
    state.Set("settings", settings_->Build());
  }
  if (on.at("sites")) {
    state.Set("sites", sites_->Build());
    state.Set("kept", CollectKept(profile_));
  }
  if (on.at("tabs")) {
    state.Set("tabs", CollectTabs(profile_));
  }
  if (on.at("tabs") && on.at("sametabs")) {
    mirror_->Refresh();
    state.Set("mirror", mirror_->Build());
  }
  if (on.at("extensions")) {
    state.Set("extensions", CollectExtensions(profile_));
  }
  // The pins' and favourites' icons (LOAF-435), then the history.
  std::vector<GURL> pages;
  if (const base::DictValue* sp = state.FindDict("spaces")) {
    if (const base::ListValue* items = sp->FindList("items")) {
      std::set<std::string> seen;
      for (const base::Value& v : *items) {
        const base::DictValue* item = v.GetIfDict();
        const std::string* t = item ? item->FindString("t") : nullptr;
        const base::DictValue* d = item ? item->FindDict("d") : nullptr;
        const std::string* url = d ? d->FindString("url") : nullptr;
        if (t && url && (*t == "p" || *t == "v") && seen.insert(*url).second &&
            pages.size() < kMaxIcons) {
          pages.emplace_back(*url);
        }
      }
    }
  }
  double since = 0;
  for (const Device& d : devices()) {
    if (d.key == peer_key && d.last_sync > 0) {
      since = std::max(1.0, d.last_sync - kHistoryOverlapMs);
    }
  }
  auto finish = base::BindOnce(
      [](base::WeakPtr<SyncService> self, bool history_on, double since,
         base::OnceCallback<void(const std::string&)> done,
         base::DictValue state) {
        auto write = base::BindOnce(
            [](base::DictValue state,
               base::OnceCallback<void(const std::string&)> done,
               std::optional<base::DictValue> history) {
              if (history) {
                state.Set("history", std::move(*history));
              }
              std::string json;
              base::JSONWriter::Write(state, &json);
              std::move(done).Run(json.size() <= kMaxState ? json
                                                           : std::string());
            },
            std::move(state), std::move(done));
        if (!self || !history_on) {
          std::move(write).Run(std::nullopt);
          return;
        }
        self->history_->Build(
            since, base::BindOnce(
                       [](base::OnceCallback<void(std::optional<base::DictValue>)>
                              write,
                          base::DictValue history) {
                         std::move(write).Run(std::move(history));
                       },
                       std::move(write)));
      },
      weak_factory_.GetWeakPtr(), on.at("history"), since, std::move(done));
  favicon::FaviconService* icons = FaviconServiceFactory::GetForProfile(
      profile_, ServiceAccessType::EXPLICIT_ACCESS);
  if (pages.empty() || !icons) {
    std::move(finish).Run(std::move(state));
    return;
  }
  using Icon = std::pair<GURL, favicon_base::FaviconRawBitmapResult>;
  auto gather = base::BarrierCallback<Icon>(
      pages.size(),
      base::BindOnce(
          [](base::DictValue state,
             base::OnceCallback<void(base::DictValue)> finish,
             std::vector<Icon> found) {
            base::DictValue out;
            for (const auto& [page, r] : found) {
              if (!r.is_valid() || !r.bitmap_data ||
                  r.bitmap_data->size() > kMaxIconBytes) {
                continue;
              }
              base::DictValue icon;
              icon.Set("i", r.icon_url.spec());
              icon.Set("b", base::Base64Encode(*r.bitmap_data));
              out.Set(page.spec(), std::move(icon));
            }
            state.Set("icons", std::move(out));
            std::move(finish).Run(std::move(state));
          },
          std::move(state), std::move(finish)));
  for (const GURL& page : pages) {
    icons->GetRawFaviconForPageURL(
        page, {favicon_base::IconType::kFavicon}, 32,
        /*fallback_to_host=*/false,
        base::BindOnce(
            [](GURL page, base::OnceCallback<void(Icon)> gather,
               const favicon_base::FaviconRawBitmapResult& r) {
              std::move(gather).Run(Icon(std::move(page), r));
            },
            page, gather),
        &icon_tracker_);
  }
}

bool SyncService::ApplyState(const std::string& peer_key,
                             const std::string& json) {
  if (!IsPeer(peer_key) || json.size() > kMaxState) {
    return false;
  }
  std::optional<base::DictValue> state =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  if (!state || state->FindInt("v").value_or(0) != 1) {
    return false;
  }
  // Pairing's last step (LOAF-433): nothing merges until it's settled.
  const std::string setup = SetupOf(peer_key);
  if (setup == "choose") {
    held_[peer_key] = std::move(*state);  // for the preview, and the choice
    Notify();
    return true;
  }
  if (setup == "wait" || setup == "mine-wait") {
    return true;
  }
  if (setup == "adopt-next") {
    // Asked to take the other device's setup: this device's kept for Undo
    // first.
    std::string name;
    if (const std::string* n = state->FindString("device")) {
      name = *n;
    }
    SetSetup(peer_key, "adopting");
    SnapshotThen(name, base::BindOnce(&SyncService::AdoptHeld,
                                      weak_factory_.GetWeakPtr(), peer_key,
                                      std::move(*state)));
    return true;
  }
  if (setup == "adopting") {
    return true;
  }
  ApplyParsed(peer_key, *state, /*adopt=*/false);
  return true;
}

void SyncService::ApplyParsed(const std::string& peer_key,
                              const base::DictValue& state_in,
                              bool adopt) {
  const base::DictValue* state = &state_in;
  int site_blocks_got = 0;
  const std::map<std::string, bool> on = parts();
  if (const base::DictValue* spaces = state->FindDict("spaces")) {
    if (adopt) {
      model_->Adopt(*spaces, on.at("spaces"), on.at("favorites"));
    } else {
      model_->Apply(*spaces, on.at("spaces"), on.at("favorites"));
    }
  }
  const std::string* version = state->FindString("version");
  if (const base::DictValue* settings = state->FindDict("settings");
      settings && on.at("settings")) {
    settings_->Apply(*settings, version ? *version : std::string(), adopt);
  }
  if (const base::ListValue* sites = state->FindList("sites");
      sites && on.at("sites")) {
    if (const int n = sites_->Apply(*sites); n > 0) {
      site_blocks_got = n;
    }
    if (const base::ListValue* kept = state->FindList("kept")) {
      SuggestKept(profile_, *kept,
                  state->FindString("device") ? *state->FindString("device")
                                              : std::string());
    }
  }
  if (const base::DictValue* history = state->FindDict("history");
      history && on.at("history")) {
    history_->Apply(*history);
  }
  if (const base::ListValue* extensions = state->FindList("extensions");
      extensions && on.at("extensions")) {
    SuggestExtensions(profile_, *extensions);
  }
  if (on.at("tabs")) {
    ScopedDictPrefUpdate remote(profile_->GetPrefs(), kRemoteTabsPref);
    const base::ListValue* tabs = state->FindList("tabs");
    if (!tabs) {
      remote->Remove(peer_key);
    } else {
      base::ListValue kept;
      for (const base::Value& v : *tabs) {
        const base::DictValue* t = v.GetIfDict();
        const std::string* url = t ? t->FindString("url") : nullptr;
        const GURL u(url ? *url : "");
        if (!u.is_valid() || !u.SchemeIsHTTPOrHTTPS() || kept.size() >= 500) {
          continue;
        }
        const std::string* title = t->FindString("title");
        const std::string* space = t->FindString("space");
        base::DictValue tab;
        tab.Set("title", title ? title->substr(0, 300) : std::string());
        tab.Set("url", u.spec());
        tab.Set("space", space ? space->substr(0, 100) : std::string());
        kept.Append(std::move(tab));
      }
      base::DictValue entry;
      const std::string* name = state->FindString("device");
      entry.Set("name", name ? name->substr(0, 64) : std::string());
      entry.Set("t", Now());
      entry.Set("tabs", std::move(kept));
      remote->Set(peer_key, std::move(entry));
    }
  }
  // After the spaces: a tab goes into its space by name.
  if (const base::DictValue* mirror = state->FindDict("mirror");
      mirror && on.at("tabs") && on.at("sametabs")) {
    const std::string* name = state->FindString("device");
    if (mirror_->Apply(*mirror, name ? name->substr(0, 64) : std::string())) {
      OnLocalChange();
    }
  }
  // What arrived, for Settings' device row (LOAF-436).
  std::vector<std::string> got = model_->changes();
  if (on.at("settings")) {
    got.insert(got.end(), settings_->changes().begin(),
               settings_->changes().end());
  }
  if (site_blocks_got) {
    got.push_back(base::StringPrintf("+%d blocked site%s", site_blocks_got,
                                     site_blocks_got == 1 ? "" : "s"));
  }
  if (on.at("spaces") || on.at("favorites")) {
    ApplyIcons(*state);
  }
  {
    ScopedListPrefUpdate peers(profile_->GetPrefs(), kPeersPref);
    for (base::Value& v : *peers) {
      base::DictValue* d = v.GetIfDict();
      if (!d || !d->FindString("key") || *d->FindString("key") != peer_key) {
        continue;
      }
      d->Set("last", Now());
      if (const std::string* name = state->FindString("device");
          name && !name->empty() && name->size() <= 64) {
        d->Set("name", *name);
      }
      // A sync that changed nothing keeps the last one's list.
      if (!got.empty() || !d->FindDict("got")) {
        base::DictValue g;
        g.Set("t", Now());
        base::ListValue list;
        for (size_t i = 0; i < got.size() && i < 40; ++i) {
          list.Append(got[i]);
        }
        g.Set("list", std::move(list));
        d->Set("got", std::move(g));
      }
    }
  }
  Notify();
}

std::vector<SyncService::RemoteTabs> SyncService::remote_tabs() const {
  std::vector<RemoteTabs> out;
  if (!parts().at("tabs")) {
    return out;
  }
  const base::DictValue& remote = profile_->GetPrefs()->GetDict(kRemoteTabsPref);
  for (const Device& d : devices()) {
    const base::DictValue* entry = remote.FindDict(d.key);
    const base::ListValue* tabs = entry ? entry->FindList("tabs") : nullptr;
    if (!tabs) {
      continue;
    }
    RemoteTabs r;
    r.key = d.key;
    r.device = d.name.empty() ? std::string("another device") : d.name;
    r.time = entry->FindDouble("t").value_or(0);
    for (const base::Value& v : *tabs) {
      const base::DictValue* t = v.GetIfDict();
      if (!t || !t->FindString("url")) {
        continue;
      }
      RemoteTab tab;
      tab.url = *t->FindString("url");
      tab.title = t->FindString("title") ? *t->FindString("title") : tab.url;
      tab.space = t->FindString("space") ? *t->FindString("space") : "";
      r.tabs.push_back(std::move(tab));
    }
    out.push_back(std::move(r));
  }
  std::sort(out.begin(), out.end(), [](const RemoteTabs& a, const RemoteTabs& b) {
    return a.time > b.time;
  });
  return out;
}

void SyncService::AnswerClosedTab(content::WebContents* contents, bool keep) {
  if (!contents) {
    return;
  }
  if (keep) {
    mirror_->KeepOpen(contents);
    OnLocalChange();
  } else {
    mirror_->CloseNow(contents);
  }
}

// --- pairing's last step: whose setup (LOAF-433) ------------------------------------

std::string SyncService::SetupOf(const std::string& peer_key) const {
  for (const base::Value& v : profile_->GetPrefs()->GetList(kPeersPref)) {
    const base::DictValue* d = v.GetIfDict();
    if (d && d->FindString("key") && *d->FindString("key") == peer_key) {
      const std::string* setup = d->FindString("setup");
      return setup ? *setup : std::string();
    }
  }
  return std::string();
}

void SyncService::SetSetup(const std::string& peer_key,
                           const std::string& mode) {
  ScopedListPrefUpdate peers(profile_->GetPrefs(), kPeersPref);
  for (base::Value& v : *peers) {
    base::DictValue* d = v.GetIfDict();
    if (d && d->FindString("key") && *d->FindString("key") == peer_key) {
      if (mode.empty()) {
        d->Remove("setup");
      } else {
        d->Set("setup", mode);
      }
    }
  }
}

void SyncService::RestorePairingStage() {
  // A restart in the middle of the last step: it's asked again.
  for (const Device& d : devices()) {
    const std::string setup = SetupOf(d.key);
    if (setup == "choose" || setup == "wait" || setup == "mine-wait") {
      pairing_ = {};
      pairing_.stage = setup == "choose" ? "setup" : "setup-wait";
      pairing_.peer_name = d.name;
      pairing_peer_ = d.key;
      pairing_joined_ = setup == "choose";
      if (pairing_joined_) {
        AskForSetup();
      }
      return;
    }
    if (setup == "adopting") {
      SetSetup(d.key, "adopt-next");  // its state comes again
    }
  }
}

void SyncService::CheckTabs() {
  const std::map<std::string, bool> on = parts();
  if (!on.at("tabs")) {
    return;
  }
  // Closes are noted when they happen, connected or not.
  const bool mirrored = on.at("sametabs") && mirror_->Refresh();
  if (online_.empty()) {
    return;
  }
  if (mirrored) {
    OnLocalChange();
    return;
  }
  std::string json;
  base::JSONWriter::Write(CollectTabs(profile_), &json);
  if (json == tabs_seen_) {
    return;
  }
  const bool first = tabs_seen_.empty();
  tabs_seen_ = std::move(json);
  if (!first) {
    OnLocalChange();
  }
}

void SyncService::AskForSetup() {
  setup_ask_timer_.Start(
      FROM_HERE, base::Seconds(5),
      base::BindRepeating(
          [](SyncService* self) {
            if (self->pairing_.stage != "setup" ||
                self->held_.contains(self->pairing_peer_)) {
              self->setup_ask_timer_.Stop();
              return;
            }
            if (self->page_) {
              self->page_->SyncNow();  // the other answers with its state
            }
          },
          base::Unretained(this)));
}

std::vector<SyncService::SetupChoice> SyncService::SetupPreview() const {
  std::vector<SetupChoice> out;
  auto it = held_.find(pairing_peer_);
  if (pairing_.stage != "setup" || it == held_.end()) {
    return out;
  }
  const base::DictValue& state = it->second;
  const std::map<std::string, bool> on = parts();
  const std::string other =
      pairing_.peer_name.empty() ? std::string("the other device")
                                 : pairing_.peer_name;
  const base::DictValue* spaces = state.FindDict("spaces");
  const base::DictValue* settings = state.FindDict("settings");
  const std::string* version = state.FindString("version");
  const SpacesModel::Preview pv =
      spaces ? model_->Compare(*spaces, on.at("spaces"), on.at("favorites"))
             : SpacesModel::Preview();
  auto pins = [](const SpacesModel::SpaceCount& s) {
    return s.pins ? base::StringPrintf("%s, with %d pin%s", s.name.c_str(),
                                       s.pins, s.pins == 1 ? "" : "s")
                  : s.name;
  };
  auto stays = [] {
    SetupGroup g;
    g.title = "Stays on each device";
    g.items.push_back({'=', "Space around the page, sidebar width, startup, "
                            "downloads, performance, passwords"});
    return g;
  };
  // |theirs_win|: what changes on this device when it takes the other's;
  // otherwise what changes on the other when it takes this one's.
  auto changes = [&](bool theirs_win) {
    std::vector<SetupGroup> groups;
    SetupGroup sp;
    sp.title = "Spaces";
    for (const auto& s : theirs_win ? pv.spaces_added : pv.spaces_removed) {
      sp.items.push_back({'+', pins(s)});
    }
    for (const auto& s : theirs_win ? pv.spaces_removed : pv.spaces_added) {
      sp.items.push_back({'-', pins(s)});
    }
    if (!sp.items.empty()) {
      groups.push_back(std::move(sp));
    }
    SetupGroup fav;
    fav.title = "Favourites, profiles";
    if (!pv.favorites_mode.empty()) {
      fav.items.push_back(
          {'~', "Favourites: " +
                    (theirs_win ? pv.favorites_mode_from : pv.favorites_mode) +
                    " → " +
                    (theirs_win ? pv.favorites_mode : pv.favorites_mode_from)});
    }
    if (theirs_win) {
      for (const std::string& p : pv.profiles_added) {
        fav.items.push_back({'+', "Profile “" + p + "”"});
      }
    }
    const int add = theirs_win ? pv.favorites_added : pv.favorites_removed;
    const int del = theirs_win ? pv.favorites_removed : pv.favorites_added;
    if (add) {
      fav.items.push_back(
          {'+', base::StringPrintf("%d favourite%s", add, add == 1 ? "" : "s")});
    }
    if (del) {
      fav.items.push_back(
          {'-', base::StringPrintf("%d favourite%s", del, del == 1 ? "" : "s")});
    }
    if (!fav.items.empty()) {
      groups.push_back(std::move(fav));
    }
    if (settings && on.at("settings")) {
      SetupGroup set;
      set.title = "Settings";
      SetupGroup kept;
      kept.title = theirs_win ? "Kept stronger here" : "Kept stronger there";
      for (const SettingChange& c : settings_->Diff(
               *settings, version ? *version : std::string(), theirs_win)) {
        if (c.added) {
          set.items.push_back({'+', c.label + ": " + c.to});
        } else if (c.kept) {
          kept.items.push_back(
              {'=', c.label + " stays " + c.from + ": it's " + c.to +
                        (theirs_win ? " on " + other : " here")});
        } else {
          set.items.push_back({'~', c.label + ": " + c.from + " → " + c.to});
        }
      }
      if (!set.items.empty()) {
        groups.push_back(std::move(set));
      }
      if (!kept.items.empty()) {
        groups.push_back(std::move(kept));
      }
    }
    if (groups.empty()) {
      SetupGroup none;
      none.title = "Nothing";
      none.items.push_back({'=', "The two are already set up alike"});
      groups.push_back(std::move(none));
    }
    groups.push_back(stays());
    return groups;
  };

  SetupChoice theirs;
  theirs.id = "theirs";
  theirs.title = "Use " + other + "’s";
  theirs.sub = "This device becomes set up like " + other +
               ": its spaces, favourites, profiles and settings.";
  theirs.groups = changes(true);
  out.push_back(std::move(theirs));

  SetupChoice mine;
  mine.id = "mine";
  mine.title = "Use this device’s";
  mine.sub = other + " becomes set up like this device. Its own spaces this "
                     "one lacks go there; Undo there brings them back.";
  mine.groups = changes(false);
  out.push_back(std::move(mine));

  SetupChoice both;
  both.id = "both";
  both.title = "Combine both";
  both.sub = "Both keep theirs and gain the other’s. Where a setting differs, "
             "each keeps its own until it's changed again.";
  SetupGroup sp;
  sp.title = "Spaces";
  for (const auto& s : pv.spaces_added) {
    sp.items.push_back({'+', pins(s)});
  }
  if (sp.items.empty()) {
    sp.items.push_back({'=', "No new spaces"});
  }
  both.groups.push_back(std::move(sp));
  if (pv.favorites_added) {
    SetupGroup fav;
    fav.title = "Favourites, profiles";
    fav.items.push_back({'+', base::StringPrintf("%d favourite%s",
                                                 pv.favorites_added,
                                                 pv.favorites_added == 1 ? "" : "s")});
    both.groups.push_back(std::move(fav));
  }
  both.groups.push_back(stays());
  out.push_back(std::move(both));
  return out;
}

void SyncService::ChooseSetup(const std::string& choice) {
  const std::string peer = pairing_peer_;
  if (pairing_.stage != "setup" || SetupOf(peer) != "choose" ||
      (choice != "theirs" && choice != "mine" && choice != "both")) {
    return;
  }
  auto held = held_.find(peer);
  if (choice != "mine" && held == held_.end()) {
    return;  // the other device's state isn't here yet
  }
  pairing_.stage = "done";
  if (choice == "mine") {
    // The other takes this one's: it says when it has.
    held_.erase(peer);
    SetSetup(peer, "mine-wait");
    pairing_.stage = "setup-wait";
    if (page_) {
      page_->SendSetup(peer, "mine");
      page_->SyncNow();
    }
    Notify();
    return;
  }
  base::DictValue state = std::move(held->second);
  held_.erase(held);
  if (choice == "both") {
    SetSetup(peer, "");
    ApplyParsed(peer, state, /*adopt=*/false);
    if (page_) {
      page_->SendSetup(peer, "both");
      page_->SyncNow();
    }
    Notify();
    return;
  }
  SetSetup(peer, "adopting");
  SnapshotThen(pairing_.peer_name,
               base::BindOnce(
                   [](base::WeakPtr<SyncService> self, std::string peer,
                      base::DictValue state) {
                     if (!self) {
                       return;
                     }
                     self->SetSetup(peer, "");
                     self->ApplyParsed(peer, state, /*adopt=*/true);
                     if (self->page_) {
                       self->page_->SendSetup(peer, "theirs");
                       self->page_->SyncNow();
                     }
                   },
                   weak_factory_.GetWeakPtr(), peer, std::move(state)));
  Notify();
}

void SyncService::SetupFromPeer(const std::string& peer_key,
                                const std::string& mode) {
  const std::string setup = SetupOf(peer_key);
  if (setup == "wait" && (mode == "theirs" || mode == "both")) {
    // It took this one's, or combined: an ordinary exchange from now.
    SetSetup(peer_key, "");
  } else if (setup == "wait" && mode == "mine") {
    // It chose its own: this device takes its next state.
    SetSetup(peer_key, "adopt-next");
  } else if (setup == "mine-wait" && mode == "done") {
    SetSetup(peer_key, "");
  } else {
    return;
  }
  if (pairing_peer_ == peer_key) {
    pairing_.stage = "done";
  }
  if (page_) {
    page_->SyncNow();
  }
  Notify();
}

void SyncService::AdoptHeld(const std::string& peer_key,
                            base::DictValue state) {
  SetSetup(peer_key, "");
  ApplyParsed(peer_key, state, /*adopt=*/true);
  if (page_) {
    page_->SendSetup(peer_key, "done");
    page_->SyncNow();
  }
  if (pairing_peer_ == peer_key) {
    pairing_.stage = "done";
  }
  Notify();
}

void SyncService::SnapshotThen(const std::string& from_device,
                               base::OnceClosure then) {
  BuildProfileExport(
      profile_, /*include_history=*/false,
      base::BindOnce(
          [](base::WeakPtr<SyncService> self, std::string device,
             base::OnceClosure then, base::DictValue data) {
            if (!self) {
              return;
            }
            base::DictValue undo;
            undo.Set("t", Now());
            undo.Set("device", device);
            undo.Set("data", std::move(data));
            self->profile_->GetPrefs()->SetDict(kUndoPref, std::move(undo));
            std::move(then).Run();
          },
          weak_factory_.GetWeakPtr(), from_device, std::move(then)));
}

bool SyncService::undo_available() const {
  const base::DictValue& undo = profile_->GetPrefs()->GetDict(kUndoPref);
  const double t = undo.FindDouble("t").value_or(0);
  return undo.FindDict("data") &&
         Now() - t < kUndoLife.InMillisecondsF();
}

std::string SyncService::undo_device() const {
  const std::string* d =
      profile_->GetPrefs()->GetDict(kUndoPref).FindString("device");
  return d ? *d : std::string();
}

void SyncService::UndoSetup() {
  if (!undo_available()) {
    return;
  }
  base::DictValue data =
      profile_->GetPrefs()->GetDict(kUndoPref).FindDict("data")->Clone();
  profile_->GetPrefs()->ClearPref(kUndoPref);
  // As it was: its spaces, favourites and settings, replacing what came.
  // What comes back reaches the other devices as this device's change.
  ApplyProfileImport(profile_, data, {.replace = true, .own = true},
                     base::BindOnce([](const std::string&) {}));
  Notify();
}

void SyncService::ApplyIcons(const base::DictValue& state) {
  const base::DictValue* icons = state.FindDict("icons");
  const base::DictValue* spaces = state.FindDict("spaces");
  const base::ListValue* items = spaces ? spaces->FindList("items") : nullptr;
  favicon::FaviconService* service = FaviconServiceFactory::GetForProfile(
      profile_, ServiceAccessType::EXPLICIT_ACCESS);
  if (!icons || !items || !service) {
    return;
  }
  // Only for the pages it pins or favours.
  std::set<std::string> pages;
  for (const base::Value& v : *items) {
    const base::DictValue* d = v.is_dict() ? v.GetDict().FindDict("d") : nullptr;
    if (const std::string* url = d ? d->FindString("url") : nullptr) {
      pages.insert(*url);
    }
  }
  size_t n = 0;
  for (const auto [page, value] : *icons) {
    if (++n > kMaxIcons || !pages.contains(page) || !value.is_dict()) {
      continue;
    }
    const std::string* icon_url = value.GetDict().FindString("i");
    const std::string* b64 = value.GetDict().FindString("b");
    std::string png;
    const GURL page_url(page);
    const GURL icon(icon_url ? *icon_url : "");
    if (!b64 || !page_url.SchemeIsHTTPOrHTTPS() || !icon.is_valid() ||
        !icon.SchemeIsHTTPOrHTTPS() || !base::Base64Decode(*b64, &png) ||
        png.size() > kMaxIconBytes || png.size() < 8 ||
        png.compare(0, 8, "\x89PNG\r\n\x1a\n") != 0) {
      continue;
    }
    // Stored only where this device has none: a visit's own wins.
    service->SetOnDemandFavicons(
        page_url, icon, favicon_base::IconType::kFavicon,
        gfx::Image::CreateFrom1xPNGBytes(base::as_byte_span(png)),
        base::DoNothing());
  }
}

void SyncService::SetStatus(bool connected, const std::string& error) {
  connected_ = connected;
  error_ = error.size() > 200 ? error.substr(0, 200) : error;
  if (!connected) {
    online_.clear();
  }
  Notify();
}

void SyncService::PeerOnline(const std::string& peer_key, bool online) {
  if (!IsPeer(peer_key)) {
    return;
  }
  if (online) {
    online_.insert(peer_key);
  } else {
    online_.erase(peer_key);
  }
  Notify();
}

void SyncService::OnLocalChange() {
  change_timer_.Start(FROM_HERE, kChangeDelay,
                      base::BindOnce(
                          [](base::WeakPtr<SyncService> self) {
                            if (self && self->page_) {
                              self->page_->LocalChanged();
                            }
                          },
                          weak_factory_.GetWeakPtr()));
}

void SyncService::UpdateHost() {
  const bool active = encryptor_ && enabled() && (configured() || lan());
  // The ledgers are kept while sync is set up, so a change made while the
  // devices aren't connected is still the newer one when they are.
  if (configured() || lan()) {
    model_->Start();
    settings_->Start();
    sites_->Start();
    history_->Start();
  } else {
    model_->Stop();
    settings_->Stop();
    sites_->Stop();
    history_->Stop();
  }
  if (active && !host_) {
    content::WebContents::CreateParams params(profile_);
    host_ = content::WebContents::Create(params);
    // Its own WebRTC policy: direct connections between the devices.
    // Websites keep ungoogled's (no non-proxied UDP), which hides the
    // computer's addresses from pages; this page is Loafer's, talking
    // only to the paired devices and the meeting point.
    host_->GetMutableRendererPrefs()->webrtc_ip_handling_policy =
        blink::mojom::WebRtcIpHandlingPolicy::kDefault;
    host_->SyncRendererPrefs();
    host_->GetController().LoadURL(GURL(kHostUrl), content::Referrer(),
                                   ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                   std::string());
  } else if (!active && host_) {
    page_ = nullptr;
    host_.reset();
    connected_ = false;
    online_.clear();
  }
  // Open tabs go when they change, not only with the next exchange.
  if (active && !tabs_timer_.IsRunning()) {
    tabs_timer_.Start(FROM_HERE, base::Seconds(5),
                      base::BindRepeating(&SyncService::CheckTabs,
                                          base::Unretained(this)));
  } else if (!active) {
    tabs_timer_.Stop();
    tabs_seen_.clear();
  }
  // The home network: while sync is on and its switch is.
  if (lan_) {
    if (active && lan()) {
      lan_->Start();
    } else {
      lan_->Stop();
      lan_error_.clear();
    }
  }
}

void SyncService::LanSend(const std::string& json) {
  if (!lan_ || json.size() > 64 * 1024) {
    return;
  }
  std::optional<base::DictValue> m =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  if (m) {
    lan_->FromPage(*m);
  }
}

std::string SyncService::LanKey() {
  return PublicKey();
}

std::string SyncService::LanSign(const std::string& message) {
  return Sign(message);
}

bool SyncService::LanIsPeer(const std::string& key) {
  return IsPeer(key);
}

std::vector<std::string> SyncService::LanPeers() {
  std::vector<std::string> out;
  for (const Device& d : devices()) {
    out.push_back(d.key);
  }
  return out;
}

void SyncService::LanDeliver(base::DictValue message) {
  if (!page_) {
    return;
  }
  std::string json;
  base::JSONWriter::Write(message, &json);
  page_->LanMessage(json);
}

void SyncService::LanRunning(bool running, const std::string& error) {
  lan_running_ = running;
  lan_error_ = error;
  if (page_) {
    page_->ConfigChanged();
  }
  Notify();
}

void SyncService::Notify() {
  for (Observer& o : observers_) {
    o.OnSyncStateChanged();
  }
}

}  // namespace loafer::sync
