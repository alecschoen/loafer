#include "content/public/browser/loafer_connect_ahead.h"

#include "content/public/browser/browser_thread.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"

namespace content {

namespace {
ConnectAheadCheck g_check = nullptr;
HintedFileCheck g_hinted_check = nullptr;
}  // namespace

void SetConnectAheadCheck(ConnectAheadCheck check) {
  DCHECK_CURRENTLY_ON(BrowserThread::UI);
  g_check = check;
}

bool MayConnectAhead(BrowserContext* context, const GURL& url) {
  DCHECK_CURRENTLY_ON(BrowserThread::UI);
  return !g_check || g_check(context, url);
}

void SetHintedFileCheck(HintedFileCheck check) {
  DCHECK_CURRENTLY_ON(BrowserThread::UI);
  g_hinted_check = check;
}

bool MayFetchHintedFile(BrowserContext* context,
                        const url::Origin& page,
                        const GURL& url,
                        network::mojom::RequestDestination destination) {
  DCHECK_CURRENTLY_ON(BrowserThread::UI);
  return !g_hinted_check || g_hinted_check(context, page, url, destination);
}

}  // namespace content
