// Loafer: a link copied by a command leaves out the parts of its query that
// only say where someone got it, such as utm_source and fbclid (LOAF-601).
// The page's own address never changes, and neither does text a person
// selected and copied. See copy_link.cc for the names.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_COPY_LINK_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_COPY_LINK_H_

#include "url/gurl.h"

class PrefRegistrySimple;
struct ToastParams;
namespace content {
class BrowserContext;
}

namespace loafer::shell {

// "loafer.copy_clean_links", a profile's, on by default: Settings > Privacy.
extern const char kCopyCleanLinksPref[];
void RegisterCopyLinkPrefs(PrefRegistrySimple* registry);

struct LinkToCopy {
  GURL url;
  // Something was left out.
  bool cleaned = false;
};

// |url| as a command copies it in |context|: as it is with the setting off.
LinkToCopy GetLinkToCopy(content::BrowserContext* context, const GURL& url);

// "Link copied", or "Link copied without tracking".
ToastParams LinkCopiedToast(bool cleaned);

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_COPY_LINK_H_
