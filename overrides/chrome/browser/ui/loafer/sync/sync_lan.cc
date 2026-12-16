#include "chrome/browser/ui/loafer/sync/sync_lan.h"

#include <algorithm>
#include <set>

#include "build/build_config.h"

#if BUILDFLAG(IS_POSIX)
#include <net/if.h>
#endif
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/storage_partition.h"
#include "crypto/random.h"
#include "crypto/sha2.h"
#include "net/base/ip_address.h"
#include "net/base/net_errors.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"

namespace loafer::sync {

namespace {

constexpr uint16_t kDefaultPort = 47671;
constexpr uint8_t kGroup[] = {239, 255, 70, 83};
constexpr char kLabel[] = "loafer-lan-v1";
// Under a datagram's limit with room to spare: WebRTC's offers are a few KB.
constexpr size_t kMaxDatagram = 32 * 1024;
constexpr base::TimeDelta kBeaconEvery = base::Seconds(4);
// A paired device not heard from for this long is gone.
constexpr base::TimeDelta kGone = base::Seconds(13);
constexpr base::TimeDelta kRoomLife = base::Seconds(12);
constexpr base::TimeDelta kJoinWait = base::Seconds(9);
// A message's time this far from ours is dropped.
constexpr double kSkewMs = 120 * 1000;

constexpr net::NetworkTrafficAnnotationTag kAnnotation =
    net::DefineNetworkTrafficAnnotation("loafer_sync_lan", R"(
      semantics {
        sender: "Loafer sync on the home network"
        description:
          "Small signed messages to a multicast group on the local network, "
          "one hop, so the user's own paired Loafers find each other and set "
          "up their direct connection without a meeting point."
        trigger: "While 'On your home network' is on in Settings > Sync."
        data:
          "This device's public key, the time, and WebRTC's connection offers "
          "for the user's paired devices. No browsing data: that goes over the "
          "encrypted connection itself."
        destination: LOCAL
      }
      policy {
        cookies_allowed: NO
        setting: "Settings > Your data > Sync: On your home network, off by default."
        policy_exception_justification: "Not implemented."
      })");

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

uint16_t Port() {
  // The checks run their browsers on a port of their own.
  unsigned port = 0;
  const std::string s = base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
      "loafer-sync-lan-port");
  if (!s.empty() && base::StringToUint(s, &port) && port > 1024 && port < 65536) {
    return static_cast<uint16_t>(port);
  }
  return kDefaultPort;
}

// The checks keep the group on this computer's loopback interface, which a
// firewall trusts, and off the real network.
uint32_t Interface() {
#if BUILDFLAG(IS_POSIX)
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
          "loafer-sync-lan-loopback")) {
    return if_nametoindex("lo");
  }
#elif BUILDFLAG(IS_WIN)
  // Windows' loopback, "Loopback Pseudo-Interface 1", is always index 1
  // (LOAF-477); its firewall doesn't filter loopback, so the checks ask
  // nothing of it.
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
          "loafer-sync-lan-loopback")) {
    return 1;
  }
#endif
  return 0;  // the system's own choice
}

bool Verify(const std::string& key_b64,
            const std::string& sig_b64,
            const std::string& body) {
  std::string key, sig;
  if (!base::Base64Decode(key_b64, &key) || key.size() != 32 ||
      !base::Base64Decode(sig_b64, &sig) || sig.size() != 64) {
    return false;
  }
  const std::string message = std::string(kLabel) + '\0' + body;
  return ED25519_verify(reinterpret_cast<const uint8_t*>(message.data()),
                        message.size(),
                        reinterpret_cast<const uint8_t*>(sig.data()),
                        reinterpret_cast<const uint8_t*>(key.data())) == 1;
}

// A paired device's tag on a message: who sent it and whom it's for, as
// only the two can tell.
std::string Tag(const std::string& from_b64,
                const std::string& to_b64,
                const std::string& nonce) {
  std::string from, to;
  if (!base::Base64Decode(from_b64, &from) || from.size() != 32 ||
      !base::Base64Decode(to_b64, &to) || to.size() != 32) {
    return std::string();
  }
  const std::string digest = crypto::SHA256HashString(
      std::string("loafer-lan-tag-v1") + '\0' + from + to + nonce);
  return base::Base64Encode(base::as_byte_span(digest).first(12u));
}

bool IsRoom(const std::string& room) {
  return room.size() == 64 &&
         std::all_of(room.begin(), room.end(), [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
         });
}

}  // namespace

LanTransport::LanTransport(Profile* profile, Delegate* delegate)
    : profile_(profile),
      delegate_(delegate),
      group_(net::IPAddress(kGroup), Port()) {}

LanTransport::~LanTransport() = default;

void LanTransport::Start() {
  if (socket_.is_bound()) {
    return;
  }
  network::mojom::NetworkContext* context =
      profile_->GetDefaultStoragePartition()->GetNetworkContext();
  context->CreateUDPSocket(socket_.BindNewPipeAndPassReceiver(),
                           listener_.BindNewPipeAndPassRemote());
  socket_.set_disconnect_handler(base::BindOnce(
      [](base::WeakPtr<LanTransport> self) {
        if (self) {
          self->Stop();
          self->delegate_->LanRunning(false, "The network service stopped.");
        }
      },
      weak_factory_.GetWeakPtr()));
  auto options = network::mojom::UDPSocketOptions::New();
  options->allow_address_reuse = true;
  options->allow_address_sharing_for_multicast = true;
  options->multicast_loopback_mode = true;
  options->multicast_time_to_live = 1;
  options->multicast_interface = Interface();
  socket_->Bind(net::IPEndPoint(net::IPAddress::IPv4AllZeros(), Port()),
                std::move(options),
                base::BindOnce(&LanTransport::OnBound,
                               weak_factory_.GetWeakPtr()));
}

void LanTransport::OnBound(int32_t result,
                           const std::optional<net::IPEndPoint>& addr) {
  if (result != net::OK) {
    Stop();
    delegate_->LanRunning(false, "Couldn't listen on the home network: " +
                                     net::ErrorToShortString(result));
    return;
  }
  socket_->JoinGroup(group_.address(), std::nullopt,
                     base::BindOnce(&LanTransport::OnJoined,
                                    weak_factory_.GetWeakPtr()));
}

void LanTransport::OnJoined(int32_t result) {
  if (result != net::OK) {
    Stop();
    delegate_->LanRunning(false, "Couldn't join the home network's group: " +
                                     net::ErrorToShortString(result));
    return;
  }
  running_ = true;
  socket_->ReceiveMore(32);
  beacon_timer_.Start(FROM_HERE, kBeaconEvery,
                      base::BindRepeating(&LanTransport::Beacon,
                                          base::Unretained(this)));
  Beacon();
  delegate_->LanRunning(true, std::string());
}

void LanTransport::Stop() {
  const bool was = running_;
  running_ = false;
  beacon_timer_.Stop();
  join_timer_.Stop();
  socket_.reset();
  listener_.reset();
  weak_factory_.InvalidateWeakPtrs();
  for (const auto& [key, when] : present_) {
    base::DictValue m;
    m.Set("t", "presence");
    m.Set("key", key);
    m.Set("online", false);
    delegate_->LanDeliver(std::move(m));
  }
  present_.clear();
  rooms_.clear();
  last_seen_ts_.clear();
  ResetPairing();
  if (was) {
    delegate_->LanRunning(false, std::string());
  }
}

void LanTransport::ResetPairing() {
  room_.clear();
  partner_.clear();
  opened_ = joining_ = false;
  join_timer_.Stop();
}

void LanTransport::Send(const std::string& type,
                        const std::vector<std::string>& tag_for,
                        base::DictValue body) {
  if (!running_) {
    return;
  }
  std::string nonce(16, '\0');
  crypto::RandBytes(base::as_writable_byte_span(nonce));
  const std::string mine = delegate_->LanKey();
  base::ListValue tags;
  for (const std::string& peer : tag_for) {
    const std::string tag = Tag(mine, peer, nonce);
    if (!tag.empty()) {
      tags.Append(tag);
    }
  }
  body.Set("v", 1);
  body.Set("t", type);
  body.Set("n", base::Base64Encode(base::as_byte_span(nonce)));
  if (!tag_for.empty()) {
    body.Set("k", std::move(tags));
  }
  // Strictly newer than the last, whatever the clock does.
  last_sent_ = std::max(NowMs(), last_sent_ + 1);
  body.Set("s", last_sent_);
  std::string json;
  base::JSONWriter::Write(body, &json);
  const std::string sig = delegate_->LanSign(std::string(kLabel) + '\0' + json);
  if (sig.empty()) {
    return;
  }
  const std::string datagram = sig + "\n" + json;
  if (datagram.size() > kMaxDatagram) {
    return;
  }
  socket_->SendTo(group_, base::as_byte_span(datagram),
                  net::MutableNetworkTrafficAnnotationTag(kAnnotation),
                  base::BindOnce(&LanTransport::OnSent,
                                 weak_factory_.GetWeakPtr()));
}

void LanTransport::OnSent(int32_t result) {
  // The first failure says why in Settings; a send that works clears it.
  if (result < 0 && !send_failed_) {
    send_failed_ = true;
    LOG(WARNING) << "Loafer sync: home network send failed: "
                 << net::ErrorToShortString(result);
    delegate_->LanRunning(true, "Couldn't send on the home network: " +
                                    net::ErrorToShortString(result));
  } else if (result >= 0 && send_failed_) {
    send_failed_ = false;
    delegate_->LanRunning(true, std::string());
  }
}

void LanTransport::Beacon() {
  base::DictValue body;
  if (opened_ && !room_.empty() && partner_.empty()) {
    body.Set("r", room_);
  }
  // A beacon for no paired device and no room says nothing: none is sent.
  const std::vector<std::string> peers = delegate_->LanPeers();
  if (!peers.empty() || body.FindString("r")) {
    Send("beacon", peers, std::move(body));
  }
  // Joining: asked again until the device showing the code answers.
  if (joining_ && rooms_.contains(room_)) {
    TryJoin();
  }
  Sweep();
}

void LanTransport::Sweep() {
  const base::TimeTicks now = base::TimeTicks::Now();
  for (auto it = present_.begin(); it != present_.end();) {
    if (now - it->second > kGone || !delegate_->LanIsPeer(it->first)) {
      base::DictValue m;
      m.Set("t", "presence");
      m.Set("key", it->first);
      m.Set("online", false);
      it = present_.erase(it);
      delegate_->LanDeliver(std::move(m));
    } else {
      ++it;
    }
  }
  std::erase_if(rooms_, [now](const auto& r) {
    return now - r.second > kRoomLife;
  });
}

void LanTransport::OnReceived(int32_t result,
                              const std::optional<net::IPEndPoint>& src_addr,
                              std::optional<base::span<const uint8_t>> data) {
  if (socket_.is_bound()) {
    socket_->ReceiveMore(1);
  }
  if (result != net::OK || !data || data->size() > kMaxDatagram) {
    return;
  }
  const std::string datagram(data->begin(), data->end());
  const size_t nl = datagram.find('\n');
  if (nl == std::string::npos) {
    return;
  }
  const std::string sig = datagram.substr(0, nl);
  const std::string json = datagram.substr(nl + 1);
  std::optional<base::DictValue> body =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  if (!body || body->FindInt("v").value_or(0) != 1) {
    return;
  }
  const std::string* type = body->FindString("t");
  const std::string* nonce_b64 = body->FindString("n");
  const std::optional<double> ts = body->FindDouble("s");
  std::string nonce;
  if (!type || !nonce_b64 || !ts || !base::Base64Decode(*nonce_b64, &nonce) ||
      nonce.size() != 16 || std::abs(*ts - NowMs()) > kSkewMs) {
    return;
  }
  const std::string mine = delegate_->LanKey();
  std::string from;
  if (type->starts_with("pair-")) {
    // Pairing names its keys: the devices aren't paired yet.
    const std::string* f = body->FindString("f");
    if (!f || *f == mine || !Verify(*f, sig, json)) {
      return;
    }
    from = *f;
  } else {
    // Anything else names no one: which paired device sent it is the one
    // whose tag for this device it carries.
    const base::ListValue* tags = body->FindList("k");
    if (tags && tags->size() > 256) {
      return;
    }
    std::set<std::string> carried;
    if (tags) {
      for (const base::Value& t : *tags) {
        if (t.is_string()) {
          carried.insert(t.GetString());
        }
      }
    }
    for (const std::string& peer :
         carried.empty() ? std::vector<std::string>() : delegate_->LanPeers()) {
      if (carried.contains(Tag(peer, mine, nonce)) && Verify(peer, sig, json)) {
        from = peer;
        break;
      }
    }
    if (from.empty()) {
      // A room being shown, from a device not paired yet.
      const std::string* room = body->FindString("r");
      if (*type == "beacon" && room && IsRoom(*room)) {
        rooms_[*room] = base::TimeTicks::Now();
        if (joining_ && *room == room_) {
          TryJoin();
        }
      }
      return;
    }
  }
  // Each sender's times only go up: a message sent again is dropped.
  double& last = last_seen_ts_[from];
  if (*ts <= last) {
    return;
  }
  last = *ts;
  if (type->starts_with("pair-")) {
    HandlePairing(from, *body);
  } else {
    Handle(from, *body);
  }
}

void LanTransport::Handle(const std::string& from, const base::DictValue& body) {
  const std::string* type = body.FindString("t");
  if (const std::string* room = body.FindString("r"); room && IsRoom(*room)) {
    rooms_[*room] = base::TimeTicks::Now();
    if (joining_ && *room == room_) {
      TryJoin();
    }
  }
  if (*type == "beacon") {
    const bool known = present_.contains(from);
    present_[from] = base::TimeTicks::Now();
    if (!known) {
      base::DictValue m;
      m.Set("t", "presence");
      m.Set("key", from);
      m.Set("online", true);
      delegate_->LanDeliver(std::move(m));
    }
  } else if (*type == "signal") {
    if (const base::DictValue* d = body.FindDict("d")) {
      base::DictValue m;
      m.Set("t", "signal");
      m.Set("from", from);
      m.Set("data", d->Clone());
      delegate_->LanDeliver(std::move(m));
    }
  }
}

void LanTransport::HandlePairing(const std::string& from,
                                 const base::DictValue& body) {
  const std::string* type = body.FindString("t");
  const std::string* room = body.FindString("r");
  const std::string* to = body.FindString("o");
  // Only within the room this device is in.
  if (!room || room_.empty() || *room != room_) {
    return;
  }
  if (*type == "pair-join") {
    // The device typing the code. Asked again, answered again.
    if (opened_ && (partner_.empty() || partner_ == from)) {
      const bool first = partner_.empty();
      partner_ = from;
      base::DictValue ack;
      ack.Set("r", room_);
      ack.Set("f", delegate_->LanKey());
      ack.Set("o", from);
      Send("pair-ack", {}, std::move(ack));
      if (first) {
        base::DictValue m;
        m.Set("t", "pair-peer");
        m.Set("key", from);
        delegate_->LanDeliver(std::move(m));
      }
    }
    return;
  }
  if (!to || *to != delegate_->LanKey()) {
    return;
  }
  if (*type == "pair-ack") {
    if (joining_) {
      joining_ = false;
      join_timer_.Stop();
      partner_ = from;
      base::DictValue m;
      m.Set("t", "pair-peer");
      m.Set("key", from);
      delegate_->LanDeliver(std::move(m));
    }
  } else if (*type == "pair-msg") {
    const base::DictValue* d = body.FindDict("d");
    if (d && from == partner_) {
      base::DictValue m;
      m.Set("t", "pair-msg");
      m.Set("data", d->Clone());
      delegate_->LanDeliver(std::move(m));
    }
  } else if (*type == "pair-close") {
    if (from == partner_) {
      ResetPairing();
      base::DictValue m;
      m.Set("t", "pair-closed");
      delegate_->LanDeliver(std::move(m));
    }
  }
}

void LanTransport::TryJoin() {
  // Broadcast, naming the room: the device showing it answers with its key.
  if (!joining_ || !rooms_.contains(room_)) {
    return;
  }
  base::DictValue join;
  join.Set("r", room_);
  join.Set("f", delegate_->LanKey());
  Send("pair-join", {}, std::move(join));
}

void LanTransport::JoinFailed() {
  if (!joining_) {
    return;
  }
  ResetPairing();
  base::DictValue m;
  m.Set("t", "error");
  m.Set("code", "no-room");
  delegate_->LanDeliver(std::move(m));
}

void LanTransport::FromPage(const base::DictValue& message) {
  const std::string* type = message.FindString("t");
  if (!type || !running_) {
    return;
  }
  if (*type == "signal") {
    const std::string* to = message.FindString("to");
    const base::DictValue* data = message.FindDict("data");
    if (to && data && delegate_->LanIsPeer(*to)) {
      base::DictValue body;
      body.Set("d", data->Clone());
      Send("signal", {*to}, std::move(body));
    }
    return;
  }
  const std::string* room = message.FindString("room");
  if (*type == "pair-open" && room && IsRoom(*room)) {
    ResetPairing();
    room_ = *room;
    opened_ = true;
    Beacon();
  } else if (*type == "pair-join" && room && IsRoom(*room)) {
    ResetPairing();
    room_ = *room;
    joining_ = true;
    join_timer_.Start(FROM_HERE, kJoinWait,
                      base::BindOnce(&LanTransport::JoinFailed,
                                     base::Unretained(this)));
    TryJoin();
  } else if (*type == "pair-msg") {
    const base::DictValue* data = message.FindDict("data");
    if (data && !partner_.empty()) {
      base::DictValue body;
      body.Set("r", room_);
      body.Set("f", delegate_->LanKey());
      body.Set("o", partner_);
      body.Set("d", data->Clone());
      Send("pair-msg", {}, std::move(body));
    }
  } else if (*type == "pair-close") {
    if (!partner_.empty()) {
      base::DictValue body;
      body.Set("r", room_);
      body.Set("f", delegate_->LanKey());
      body.Set("o", partner_);
      Send("pair-close", {}, std::move(body));
    }
    ResetPairing();
  }
}

}  // namespace loafer::sync
