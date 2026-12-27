#include "chrome/browser/ui/webui/loafer_sync/loafer_sync_page_handler.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/web_contents.h"

LoaferSyncPageHandler::LoaferSyncPageHandler(
    mojo::PendingReceiver<loafer_sync::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_sync::mojom::Page> page,
    content::WebContents* contents)
    : receiver_(this, std::move(receiver)), page_(std::move(page)) {
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  loafer::sync::SyncService* service = loafer::sync::SyncService::Get(profile);
  if (service && service->IsHost(contents)) {
    service_ = service;
    service_->AttachPage(this);
  }
}

LoaferSyncPageHandler::~LoaferSyncPageHandler() {
  if (service_) {
    service_->DetachPage(this);
  }
}

void LoaferSyncPageHandler::GetConfig(GetConfigCallback callback) {
  if (!service_) {
    std::move(callback).Run(loafer_sync::mojom::Config::New());
    return;
  }
  service_->WhenReady(base::BindOnce(
      [](base::WeakPtr<LoaferSyncPageHandler> self,
         GetConfigCallback callback) {
        auto out = loafer_sync::mojom::Config::New();
        std::optional<loafer::sync::PageConfig> c;
        if (self && self->service_) {
          c = self->service_->GetPageConfig();
        }
        if (c) {
          out->url = c->url;
          out->host = c->host;
          out->password = c->password;
          out->key = c->key;
          out->name = c->name;
          out->peers = c->peers;
          out->relay_only = c->relay_only;
          out->lan = c->lan;
        }
        std::move(callback).Run(std::move(out));
      },
      weak_factory_.GetWeakPtr(), std::move(callback)));
}

void LoaferSyncPageHandler::SignAuth(const std::string& host,
                                     const std::string& nonce,
                                     SignAuthCallback callback) {
  std::move(callback).Run(service_ ? service_->SignAuth(host, nonce)
                                   : std::string());
}

void LoaferSyncPageHandler::SignDtls(const std::string& peer,
                                     const std::string& local_fp,
                                     const std::string& remote_fp,
                                     SignDtlsCallback callback) {
  std::move(callback).Run(
      service_ ? service_->SignDtls(peer, local_fp, remote_fp) : std::string());
}

void LoaferSyncPageHandler::VerifyDtls(const std::string& peer,
                                       const std::string& local_fp,
                                       const std::string& remote_fp,
                                       const std::string& sig,
                                       VerifyDtlsCallback callback) {
  std::move(callback).Run(service_ &&
                          service_->VerifyDtls(peer, local_fp, remote_fp, sig));
}

void LoaferSyncPageHandler::PairCommit(const std::string& peer,
                                       const std::string& room,
                                       PairCommitCallback callback) {
  std::move(callback).Run(service_ ? service_->PairCommit(peer, room)
                                   : std::string());
}

void LoaferSyncPageHandler::PairReveal(const std::string& peer,
                                       const std::string& room,
                                       const std::string& peer_commit,
                                       PairRevealCallback callback) {
  std::string nonce, sig;
  if (service_) {
    service_->PairReveal(peer, room, peer_commit, &nonce, &sig);
  }
  std::move(callback).Run(nonce, sig);
}

void LoaferSyncPageHandler::PairPeer(const std::string& peer,
                                     const std::string& name,
                                     const std::string& room,
                                     const std::string& nonce,
                                     const std::string& sig,
                                     PairPeerCallback callback) {
  std::move(callback).Run(service_ &&
                          service_->PairPeer(peer, name, room, nonce, sig));
}

void LoaferSyncPageHandler::PairConfirmedByPeer(bool match) {
  if (service_) {
    service_->PairConfirmedByPeer(match);
  }
}

void LoaferSyncPageHandler::PairClosed(const std::string& reason) {
  if (service_) {
    service_->PairClosed(reason);
  }
}

void LoaferSyncPageHandler::BuildState(const std::string& peer,
                                       BuildStateCallback callback) {
  if (!service_) {
    std::move(callback).Run(std::string());
    return;
  }
  service_->BuildState(peer, std::move(callback));
}

void LoaferSyncPageHandler::ApplyState(const std::string& peer,
                                       const std::string& json,
                                       ApplyStateCallback callback) {
  std::move(callback).Run(service_ && service_->ApplyState(peer, json));
}

void LoaferSyncPageHandler::SetStatus(bool connected,
                                      const std::string& error) {
  if (service_) {
    service_->SetStatus(connected, error);
  }
}

void LoaferSyncPageHandler::PeerOnline(const std::string& peer, bool online) {
  if (service_) {
    service_->PeerOnline(peer, online);
  }
}

void LoaferSyncPageHandler::LanSend(const std::string& json) {
  if (service_) {
    service_->LanSend(json);
  }
}

void LoaferSyncPageHandler::LanMessage(const std::string& json) {
  page_->LanMessage(json);
}

void LoaferSyncPageHandler::SetupFromPeer(const std::string& peer,
                                          const std::string& mode) {
  if (service_) {
    service_->SetupFromPeer(peer, mode);
  }
}

void LoaferSyncPageHandler::SendSetup(const std::string& peer,
                                      const std::string& mode) {
  page_->SendSetup(peer, mode);
}

void LoaferSyncPageHandler::ConfigChanged() {
  page_->ConfigChanged();
}

void LoaferSyncPageHandler::SyncNow() {
  page_->SyncNow();
}

void LoaferSyncPageHandler::LocalChanged() {
  page_->LocalChanged();
}

void LoaferSyncPageHandler::OpenPairing(const std::string& room) {
  page_->OpenPairing(room);
}

void LoaferSyncPageHandler::JoinPairing(const std::string& room) {
  page_->JoinPairing(room);
}

void LoaferSyncPageHandler::SendPairConfirm(bool match) {
  page_->SendPairConfirm(match);
}

void LoaferSyncPageHandler::ClosePairing() {
  page_->ClosePairing();
}
