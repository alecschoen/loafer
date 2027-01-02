#include "chrome/browser/ui/loafer/stand_in.h"

#include "base/command_line.h"
#include "net/base/url_util.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/gurl.h"

namespace loafer {

namespace {

bool IsThisComputer(const GURL& url) {
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() &&
         (url.host() == "localhost" ||
          (url.HostIsIPAddress() && net::IsLocalhost(url)));
}

}  // namespace

std::string StandInAddress(const char* name) {
  const GURL url(
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(name));
  if (!IsThisComputer(url)) {
    return std::string();
  }
  // As parsed: "http://localhost" with a file's name after it would be another
  // host.
  return url.spec().ends_with('/') ? url.spec() : url.spec() + '/';
}

bool MayUseAnswer(const char* name, const network::SimpleURLLoader* loader) {
  if (StandInAddress(name).empty()) {
    return true;
  }
  const network::mojom::URLResponseHead* head =
      loader ? loader->ResponseInfo() : nullptr;
  // Where it really came from too: --host-resolver-rules and --proxy-server
  // send this computer's names elsewhere.
  return head && IsThisComputer(loader->GetFinalURL()) &&
         head->remote_endpoint.address().IsLoopback();
}

}  // namespace loafer
