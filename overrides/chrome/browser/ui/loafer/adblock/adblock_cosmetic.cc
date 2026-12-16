#include "chrome/browser/ui/loafer/adblock/adblock_cosmetic.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/render_frame_host.h"
#include "url/gurl.h"

namespace loafer::adblock {

namespace {

// Names past this many in one ask are dropped: a page sends what it has in
// batches, and nothing honest has thousands of new class names at once.
constexpr size_t kMaxNames = 4000;

}  // namespace

void BindCosmetic(
    content::RenderFrameHost* frame,
    mojo::PendingReceiver<blink::mojom::LoaferAdblockCosmetic> receiver) {
  // Owns itself, as DocumentServices do: gone with the document.
  base::MakeSelfDeleting<CosmeticHost>(*frame, std::move(receiver));
}

CosmeticHost::CosmeticHost(
    content::RenderFrameHost& frame,
    mojo::PendingReceiver<blink::mojom::LoaferAdblockCosmetic> receiver,
    base::SelfDeletingPassKey key)
    : DocumentService(frame, std::move(receiver), key) {}

CosmeticHost::~CosmeticHost() = default;

namespace {

// The original profile's prefs, so a private window follows the normal one.
PrefService* PrefsOf(content::RenderFrameHost& frame) {
  return Profile::FromBrowserContext(frame.GetBrowserContext())
      ->GetOriginalProfile()
      ->GetPrefs();
}

}  // namespace

bool CosmeticHost::Hiding() {
  const GURL top =
      render_frame_host().GetOutermostMainFrame()->GetLastCommittedURL();
  if (!top.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  return LevelFor(PrefsOf(render_frame_host()), top.host()) ==
         SiteLevel::kBlockBoth;
}

bool CosmeticHost::SiteLeavesOwnBoxes() {
  // The top site's, as its level is: a frame's ads follow the page's choice.
  const GURL top =
      render_frame_host().GetOutermostMainFrame()->GetLastCommittedURL();
  return LeavesOwnBoxes(PrefsOf(render_frame_host()), top.host());
}

void CosmeticHost::GetPageRules(GetPageRulesCallback callback) {
  asked_ = true;
  const GURL url = render_frame_host().GetLastCommittedURL();
  if (!url.SchemeIsHTTPOrHTTPS() || !Hiding()) {
    generic_ = false;
    std::move(callback).Run(std::string(), false, false, {});
    return;
  }
  Service::PageCosmetic page = Service::Get().Cosmetic(url.spec());
  exceptions_ = std::move(page.exceptions);
  generic_ = page.generic;
  const bool leave = SiteLeavesOwnBoxes();
  if (!leave) {
    // Hide: with the site's own rules, no questions asked.
    for (const std::string& selector : page.generic_selectors) {
      page.css += selector + "{display:none!important}\n";
    }
    page.generic_selectors.clear();
  }
  std::move(callback).Run(std::move(page.css), generic_, leave,
                          std::move(page.generic_selectors));
}

void CosmeticHost::GetGenericRules(const std::vector<std::string>& classes,
                                   const std::vector<std::string>& ids,
                                   GetGenericRulesCallback callback) {
  // Only after the page's own rules said generic hiding applies, and still
  // does (the site's choice may have changed since).
  if (!asked_ || !generic_ || !Hiding() ||
      classes.size() + ids.size() > kMaxNames) {
    std::move(callback).Run({});
    return;
  }
  std::move(callback).Run(
      Service::Get().GenericSelectors(classes, ids, exceptions_));
}

void CosmeticHost::GetScriptlets(GetScriptletsCallback callback) {
  const GURL url = render_frame_host().GetLastCommittedURL();
  if (!url.SchemeIsHTTPOrHTTPS() || !Hiding()) {
    std::move(callback).Run(std::string());
    return;
  }
  std::string script = Service::Get().Cosmetic(url.spec()).script;
  if (!script.empty()) {
    // As uBO injects them (scriptlet-filtering-core.js): in a private
    // namespace, with the scriptletGlobals its helpers share -- safeSelf()
    // reads it, and without it the first scriptlet to run threw -- and
    // nothing of theirs left in the page's global scope.
    script = "(function() {\nconst scriptletGlobals = {};\n" + script +
             "\n})();\n";
  }
  std::move(callback).Run(std::move(script));
}

}  // namespace loafer::adblock
