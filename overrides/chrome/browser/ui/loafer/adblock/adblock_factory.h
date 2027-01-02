// Loafer's ad and tracker blocker (LOAF-381): the proxy in front of a page's
// own requests. Installed by ChromeContentBrowserClient::
// WillCreateURLLoaderFactory beside webRequest's (gen-shell.py), so each
// subresource request of a page -- images, scripts, styles, fetches, from
// the page and the frames in it -- passes here first. A blocked one is
// answered ERR_BLOCKED_BY_CLIENT and never leaves; the rest go on unchanged.
// Navigations don't pass here: what a frame opens is checked by a throttle
// (adblock_frames.h, LOAF-647), the tab's own by the tracker warning's
// (tracker_warning.h, LOAF-421). Nor do the files a 103 answer names, which
// the browser fetches itself, before the page is there: content/ asks about
// each (loafer_connect_ahead.h, LOAF-702).
//
// Before the lists are first loaded (about a third of a second after the
// browser starts), a request is held, not let through: the page the browser
// opens with is blocked too (Chromium 159 started it soon enough to beat
// them). Held at most kHoldLimit, then let through, should loading fail.

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FACTORY_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FACTORY_H_

#include <optional>
#include <string_view>
#include <vector>

#include "base/callback_list.h"
#include "base/timer/timer.h"

#include "content/public/browser/frame_tree_node_id.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "url/origin.h"

class GURL;

namespace content {
class BrowserContext;
class RenderFrameHost;
}

namespace net {
class IsolationInfo;
}

namespace network {
class URLLoaderFactoryBuilder;
}

namespace loafer::adblock {

// Whether a file named in the 103 answer of a page at |page| may be fetched
// before that page is there: checked as the page's own request for it would
// be. No while the lists are still loading; the page then asks for it itself.
// Set beside the tracker warning's (WatchConnectionsAhead).
bool MayFetchHintedFile(content::BrowserContext* context,
                        const url::Origin& page,
                        const GURL& url,
                        network::mojom::RequestDestination destination);

class URLLoaderFactory : public network::mojom::URLLoaderFactory {
 public:
  URLLoaderFactory(const URLLoaderFactory&) = delete;
  URLLoaderFactory& operator=(const URLLoaderFactory&) = delete;

  // For a frame's subresource factory; nothing for navigations, or without
  // a frame (a worker's, the browser's own).
  static void MaybeProxyRequest(content::RenderFrameHost* frame,
                                bool is_navigation,
                                const net::IsolationInfo& isolation_info,
                                network::URLLoaderFactoryBuilder& factory_builder);

  // The engine's name for a request of `destination`.
  static std::string_view TypeFor(network::mojom::RequestDestination destination);

  // network::mojom::URLLoaderFactory:
  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override;
  void Clone(mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver)
      override;

 private:
  URLLoaderFactory(content::FrameTreeNodeId frame_tree_node_id,
                   std::optional<url::Origin> top_frame_origin,
                   network::URLLoaderFactoryBuilder& factory_builder);
  ~URLLoaderFactory() override;

  // A request held until the lists are loaded.
  struct Held {
    Held();
    Held(Held&&);
    Held& operator=(Held&&);
    ~Held();
    mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver;
    int32_t request_id = 0;
    uint32_t options = 0;
    network::ResourceRequest request;
    mojo::PendingRemote<network::mojom::URLLoaderClient> client;
    net::MutableNetworkTrafficAnnotationTag traffic_annotation;
  };
  // Lets the held requests go on, now checked (or not, past kHoldLimit).
  void ReleaseHeld();
  void OnHoldLimit();

  void OnTargetFactoryError();
  void OnProxyBindingError();
  // Deletes `this` once no one holds a pipe to it.
  void MaybeDestroySelf();

  // The frame's tab, found again for each request: the tab may have gone.
  const content::FrameTreeNodeId frame_tree_node_id_;
  // The page's site: the source every request is checked from.
  const std::optional<url::Origin> top_frame_origin_;
  mojo::ReceiverSet<network::mojom::URLLoaderFactory> proxy_receivers_;
  mojo::Remote<network::mojom::URLLoaderFactory> target_factory_;

  std::vector<Held> held_;
  base::CallbackListSubscription lists_loaded_;
  base::OneShotTimer hold_limit_;
  bool hold_expired_ = false;
};

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_FACTORY_H_
