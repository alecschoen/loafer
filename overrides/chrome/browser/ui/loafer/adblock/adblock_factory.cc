#include "chrome/browser/ui/loafer/adblock/adblock_factory.h"

#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/base/isolation_info.h"
#include "net/base/net_errors.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "url/gurl.h"

namespace loafer::adblock {

bool MayFetchHintedFile(content::BrowserContext* context,
                        const url::Origin& page,
                        const GURL& url,
                        network::mojom::RequestDestination destination) {
  if (page.opaque()) {
    return true;
  }
  const GURL source = page.GetURL();
  const SiteLevel level =
      LevelFor(Profile::FromBrowserContext(context)
                   ->GetOriginalProfile()
                   ->GetPrefs(),
               source.host());
  if (level == SiteLevel::kAllowBoth) {
    return true;
  }
  Service& service = Service::Get();
  if (!service.ready()) {
    service.Prewarm();
    return false;
  }
  return service.Check(url, source, URLLoaderFactory::TypeFor(destination),
                       level) == Kind::kNone;
}

URLLoaderFactory::Held::Held() = default;
URLLoaderFactory::Held::Held(Held&&) = default;
URLLoaderFactory::Held& URLLoaderFactory::Held::operator=(Held&&) = default;
URLLoaderFactory::Held::~Held() = default;

// static
void URLLoaderFactory::MaybeProxyRequest(
    content::RenderFrameHost* frame,
    bool is_navigation,
    const net::IsolationInfo& isolation_info,
    network::URLLoaderFactoryBuilder& factory_builder) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (is_navigation || !frame) {
    return;
  }
  Service::Get().Prewarm();
  std::optional<url::Origin> top = isolation_info.top_frame_origin();
  if (!top) {
    top = frame->GetOutermostMainFrame()->GetLastCommittedOrigin();
  }
  // Owns itself: deleted in MaybeDestroySelf().
  new URLLoaderFactory(frame->GetFrameTreeNodeId(), std::move(top),
                       factory_builder);
}

// static
std::string_view URLLoaderFactory::TypeFor(
    network::mojom::RequestDestination destination) {
  using D = network::mojom::RequestDestination;
  switch (destination) {
    case D::kImage:
      return "image";
    case D::kScript:
    case D::kWorker:
    case D::kSharedWorker:
    case D::kServiceWorker:
    case D::kAudioWorklet:
    case D::kPaintWorklet:
      return "script";
    case D::kStyle:
    case D::kXslt:
      return "stylesheet";
    case D::kFont:
      return "font";
    case D::kAudio:
    case D::kVideo:
    case D::kTrack:
      return "media";
    case D::kFrame:
    case D::kIframe:
    case D::kFencedframe:
      return "sub_frame";
    case D::kObject:
    case D::kEmbed:
      return "object";
    case D::kReport:
      return "ping";
    case D::kEmpty:  // fetch() and XMLHttpRequest
      return "xmlhttprequest";
    default:
      return "other";
  }
}

URLLoaderFactory::URLLoaderFactory(
    content::FrameTreeNodeId frame_tree_node_id,
    std::optional<url::Origin> top_frame_origin,
    network::URLLoaderFactoryBuilder& factory_builder)
    : frame_tree_node_id_(frame_tree_node_id),
      top_frame_origin_(std::move(top_frame_origin)) {
  auto [receiver, target] = factory_builder.Append();
  target_factory_.Bind(std::move(target));
  target_factory_.set_disconnect_handler(base::BindOnce(
      &URLLoaderFactory::OnTargetFactoryError, base::Unretained(this)));
  proxy_receivers_.Add(this, std::move(receiver));
  proxy_receivers_.set_disconnect_handler(base::BindRepeating(
      &URLLoaderFactory::OnProxyBindingError, base::Unretained(this)));
}

URLLoaderFactory::~URLLoaderFactory() = default;

void URLLoaderFactory::CreateLoaderAndStart(
    mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  content::WebContents* contents =
      content::WebContents::FromFrameTreeNodeId(frame_tree_node_id_);
  if (contents && top_frame_origin_ && !top_frame_origin_->opaque()) {
    Profile* profile =
        Profile::FromBrowserContext(contents->GetBrowserContext());
    const GURL source = top_frame_origin_->GetURL();
    const SiteLevel level =
        LevelFor(profile->GetOriginalProfile()->GetPrefs(), source.host());
    if (!hold_expired_ && level != SiteLevel::kAllowBoth &&
        !Service::Get().ready() && request.url.SchemeIsHTTPOrHTTPS()) {
      Held h;
      h.loader_receiver = std::move(loader_receiver);
      h.request_id = request_id;
      h.options = options;
      h.request = request;
      h.client = std::move(client);
      h.traffic_annotation = traffic_annotation;
      held_.push_back(std::move(h));
      if (!lists_loaded_) {
        lists_loaded_ = Service::Get().AddListsChangedCallback(
            base::BindRepeating(&URLLoaderFactory::ReleaseHeld,
                                base::Unretained(this)));
        hold_limit_.Start(FROM_HERE, kHoldLimit,
                          base::BindOnce(&URLLoaderFactory::OnHoldLimit,
                                         base::Unretained(this)));
      }
      return;
    }
    const Kind kind = Service::Get().Check(request.url, source,
                                           TypeFor(request.destination), level);
    if (kind != Kind::kNone) {
      mojo::Remote<network::mojom::URLLoaderClient> blocked(std::move(client));
      blocked->OnComplete(
          network::URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));
      TabData::CreateForWebContents(contents);
      TabData::FromWebContents(contents)->Record(kind, request.url.host());
      return;
    }
  }
  if (target_factory_.is_bound()) {
    target_factory_->CreateLoaderAndStart(std::move(loader_receiver),
                                          request_id, options, request,
                                          std::move(client), traffic_annotation);
  }
}

void URLLoaderFactory::OnHoldLimit() {
  hold_expired_ = true;  // the lists didn't come: hold nothing more
  ReleaseHeld();
}

void URLLoaderFactory::ReleaseHeld() {
  hold_limit_.Stop();
  std::vector<Held> held = std::move(held_);
  held_.clear();
  for (Held& h : held) {
    CreateLoaderAndStart(std::move(h.loader_receiver), h.request_id, h.options,
                         h.request, std::move(h.client), h.traffic_annotation);
  }
}

void URLLoaderFactory::Clone(
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver) {
  proxy_receivers_.Add(this, std::move(receiver));
}

void URLLoaderFactory::OnTargetFactoryError() {
  target_factory_.reset();
  proxy_receivers_.Clear();
  MaybeDestroySelf();
}

void URLLoaderFactory::OnProxyBindingError() {
  if (proxy_receivers_.empty()) {
    target_factory_.reset();
  }
  MaybeDestroySelf();
}

void URLLoaderFactory::MaybeDestroySelf() {
  if (target_factory_.is_bound() || !proxy_receivers_.empty()) {
    return;
  }
  delete this;
}

}  // namespace loafer::adblock
