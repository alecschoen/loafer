#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_PAGE_HANDLER_H_

#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"
#include "chrome/browser/ui/webui/loafer_sync/loafer_sync.mojom.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"

namespace content {
class WebContents;
}

// The sync page's handler: the go-between for the hidden page and
// loafer::sync::SyncService, for that page only (|service_| null otherwise).
class LoaferSyncPageHandler : public loafer_sync::mojom::PageHandler,
                              public loafer::sync::PageDelegate {
 public:
  LoaferSyncPageHandler(
      mojo::PendingReceiver<loafer_sync::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_sync::mojom::Page> page,
      content::WebContents* contents);
  LoaferSyncPageHandler(const LoaferSyncPageHandler&) = delete;
  LoaferSyncPageHandler& operator=(const LoaferSyncPageHandler&) = delete;
  ~LoaferSyncPageHandler() override;

  // loafer_sync::mojom::PageHandler:
  void GetConfig(GetConfigCallback callback) override;
  void SignAuth(const std::string& host,
                const std::string& nonce,
                SignAuthCallback callback) override;
  void SignDtls(const std::string& peer,
                const std::string& local_fp,
                const std::string& remote_fp,
                SignDtlsCallback callback) override;
  void VerifyDtls(const std::string& peer,
                  const std::string& local_fp,
                  const std::string& remote_fp,
                  const std::string& sig,
                  VerifyDtlsCallback callback) override;
  void PairCommit(const std::string& peer,
                  const std::string& room,
                  PairCommitCallback callback) override;
  void PairReveal(const std::string& peer,
                  const std::string& room,
                  const std::string& peer_commit,
                  PairRevealCallback callback) override;
  void PairPeer(const std::string& peer,
                const std::string& name,
                const std::string& room,
                const std::string& nonce,
                const std::string& sig,
                PairPeerCallback callback) override;
  void PairConfirmedByPeer(bool match) override;
  void PairClosed(const std::string& reason) override;
  void BuildState(const std::string& peer,
                  BuildStateCallback callback) override;
  void ApplyState(const std::string& peer,
                  const std::string& json,
                  ApplyStateCallback callback) override;
  void SetStatus(bool connected, const std::string& error) override;
  void PeerOnline(const std::string& peer, bool online) override;
  void LanSend(const std::string& json) override;
  void SetupFromPeer(const std::string& peer, const std::string& mode) override;

  // loafer::sync::PageDelegate:
  void ConfigChanged() override;
  void SyncNow() override;
  void LocalChanged() override;
  void OpenPairing(const std::string& room) override;
  void JoinPairing(const std::string& room) override;
  void SendPairConfirm(bool match) override;
  void ClosePairing() override;
  void LanMessage(const std::string& json) override;
  void SendSetup(const std::string& peer, const std::string& mode) override;

 private:
  mojo::Receiver<loafer_sync::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_sync::mojom::Page> page_;
  raw_ptr<loafer::sync::SyncService> service_ = nullptr;
  base::WeakPtrFactory<LoaferSyncPageHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SYNC_LOAFER_SYNC_PAGE_HANDLER_H_
