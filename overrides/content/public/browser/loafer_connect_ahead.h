// Loafer (LOAF-694): whether the browser may open a connection to an address,
// look its name up or fetch it before anyone goes there, as "Preload pages"
// does. The ad blocker answers (loafer/adblock/tracker_warning.h): not for a
// site that would get its warning first. content/ asks in every place that
// connects ahead (scripts/lib/gen-blocked-pages.py lists them); the opening
// of a page itself doesn't come here.
//
// And whether a file a site's 103 answer names may be fetched ahead of its
// page (LOAF-702): the blocker answers as for the page's own requests, which
// these aren't, so its proxy never sees them.
#ifndef CONTENT_PUBLIC_BROWSER_LOAFER_CONNECT_AHEAD_H_
#define CONTENT_PUBLIC_BROWSER_LOAFER_CONNECT_AHEAD_H_

#include "content/common/content_export.h"
#include "services/network/public/mojom/fetch_api.mojom-forward.h"

class GURL;

namespace url {
class Origin;
}

namespace content {

class BrowserContext;

// All on the UI thread. Without a check set, everything may.
using ConnectAheadCheck = bool (*)(BrowserContext* context, const GURL& url);
CONTENT_EXPORT void SetConnectAheadCheck(ConnectAheadCheck check);

bool MayConnectAhead(BrowserContext* context, const GURL& url);

// |page| is the origin of the page being opened.
using HintedFileCheck = bool (*)(BrowserContext* context,
                                 const url::Origin& page,
                                 const GURL& url,
                                 network::mojom::RequestDestination destination);
CONTENT_EXPORT void SetHintedFileCheck(HintedFileCheck check);

bool MayFetchHintedFile(BrowserContext* context,
                        const url::Origin& page,
                        const GURL& url,
                        network::mojom::RequestDestination destination);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_LOAFER_CONNECT_AHEAD_H_
