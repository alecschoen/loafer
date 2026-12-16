// Loafer: sync on the home network, without a meeting point (LOAF-431).
// Off to start; Settings > Your data > Sync's "On your home network".
//
// The devices find each other by small signed messages to a multicast
// group on this network (239.255.70.83, port 47671), never leaving it (one
// hop). This stands in for the meeting point towards the sync page: a
// paired device's message every few seconds is its presence, WebRTC's
// offers and answers go the same way, and so does pairing -- a code shown
// here is announced as its room, and the device typing it finds it. The
// data itself goes over WebRTC as it does through a meeting point, each
// connection proved with the paired keys before anything is exchanged.
//
// Nothing sent names the device or carries anything that stays the same:
// each message has a fresh random nonce, and in place of the sender's key a
// tag for each paired device, a hash of both devices' keys and the nonce --
// only a device that knows both keys can tell who sent it, and no two
// messages look alike to anyone else (LOAF-431: "a random, rotating id").
// Only pairing, while a code is being typed, sends the device's key itself:
// the other device needs it to pair.
//
// Every message is signed with the sender's device key and carries the
// time; one older than the sender's last, or two minutes away from now, is
// dropped. Presence and signals count only from paired devices.
#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_LAN_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_LAN_H_

#include <map>
#include <optional>
#include <string>
#include <vector>

#include "base/containers/span.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/ip_endpoint.h"
#include "services/network/public/mojom/udp_socket.mojom.h"

class Profile;

namespace loafer::sync {

class LanTransport : public network::mojom::UDPSocketListener {
 public:
  class Delegate {
   public:
    virtual ~Delegate() = default;
    virtual std::string LanKey() = 0;  // this device's public key, base64
    virtual std::string LanSign(const std::string& message) = 0;
    virtual bool LanIsPeer(const std::string& key) = 0;
    virtual std::vector<std::string> LanPeers() = 0;
    // A message for the sync page, in the meeting point's words
    // (server/sync/PROTOCOL.md): presence, signal, pair-peer, pair-msg,
    // pair-closed, error.
    virtual void LanDeliver(base::DictValue message) = 0;
    virtual void LanRunning(bool running, const std::string& error) = 0;
  };

  LanTransport(Profile* profile, Delegate* delegate);
  LanTransport(const LanTransport&) = delete;
  LanTransport& operator=(const LanTransport&) = delete;
  ~LanTransport() override;

  void Start();
  void Stop();
  bool running() const { return running_; }

  // A message from the sync page, as it would send the meeting point:
  // signal, pair-open, pair-join, pair-msg, pair-close.
  void FromPage(const base::DictValue& message);

  // network::mojom::UDPSocketListener:
  void OnReceived(int32_t result,
                  const std::optional<net::IPEndPoint>& src_addr,
                  std::optional<base::span<const uint8_t>> data) override;

 private:
  void OnBound(int32_t result, const std::optional<net::IPEndPoint>& addr);
  void OnJoined(int32_t result);
  // |tag_for|: the paired devices it is for, by key -- each gets a tag;
  // pairing's messages carry keys instead and pass none.
  void Send(const std::string& type,
            const std::vector<std::string>& tag_for,
            base::DictValue body);
  void OnSent(int32_t result);
  void Beacon();
  void Sweep();
  void Handle(const std::string& from, const base::DictValue& body);
  void HandlePairing(const std::string& from, const base::DictValue& body);
  void TryJoin();
  void JoinFailed();
  void ResetPairing();

  raw_ptr<Profile> profile_;
  raw_ptr<Delegate> delegate_;
  bool running_ = false;
  mojo::Remote<network::mojom::UDPSocket> socket_;
  mojo::Receiver<network::mojom::UDPSocketListener> listener_{this};
  net::IPEndPoint group_;
  base::RepeatingTimer beacon_timer_;
  double last_sent_ = 0;
  bool send_failed_ = false;
  // The newest time seen from each sender.
  std::map<std::string, double> last_seen_ts_;
  // Paired devices heard from, and when.
  std::map<std::string, base::TimeTicks> present_;
  // Rooms announced on the network, and when.
  std::map<std::string, base::TimeTicks> rooms_;
  // Pairing: the room shown here, or joined; the device in it with us.
  std::string room_;
  bool opened_ = false;  // shown here (pair-open), not joining
  bool joining_ = false;
  std::string partner_;
  base::OneShotTimer join_timer_;
  base::WeakPtrFactory<LanTransport> weak_factory_{this};
};

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_LAN_H_
