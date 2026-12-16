// The ad blocker's hiding rules in a frame (LOAF-383): the renderer's half
// of blink.mojom.LoaferAdblockCosmetic. As each document's element is
// created, the frame asks the browser for the document's own rules and
// inserts them as a user stylesheet, which beats the page's own !important;
// then, after DOMContentLoaded, at load and a few times after for what pages
// add later, it sends the class and id names it hasn't sent yet and inserts
// the generic rules they call for. What to hide is the browser's decision
// (chrome/browser/ui/loafer/adblock/adblock_cosmetic.h); nothing here knows
// the switch, the site's choice or the lists.
//
// Sites' own ad boxes left in place (LOAF-396), as Brave's Standard does it:
// the generic rules are hidden first, in a stylesheet of their own; a while
// later each one's elements are looked at, and a rule that caught one that's
// first-party -- a src on the page's own site, or nothing remote at all --
// or that shows five words or more is taken out again, for the whole page,
// for good. The site's own rules always hide.

#ifndef CHROME_RENDERER_LOAFER_ADBLOCK_COSMETIC_H_
#define CHROME_RENDERER_LOAFER_ADBLOCK_COSMETIC_H_

#include <set>
#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/timer/timer.h"
#include "content/public/renderer/render_frame_observer.h"
#include "content/public/renderer/render_frame_observer_tracker.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "third_party/blink/public/mojom/loafer/loafer_adblock.mojom.h"

namespace loafer {

class AdblockCosmetic
    : public content::RenderFrameObserver,
      public content::RenderFrameObserverTracker<AdblockCosmetic> {
 public:
  // LOAF-384: from ChromeContentRendererClient::RunScriptsAtDocumentStart,
  // before the page's first script: the document's scriptlets, asked for
  // synchronously and run in the page's own world.
  static void RunScriptlets(content::RenderFrame* frame);

  // Owns itself: deleted with its frame (OnDestruct).
  explicit AdblockCosmetic(content::RenderFrame* frame);
  AdblockCosmetic(const AdblockCosmetic&) = delete;
  AdblockCosmetic& operator=(const AdblockCosmetic&) = delete;

  // content::RenderFrameObserver:
  void DidCreateDocumentElement() override;
  void DidDispatchDOMContentLoadedEvent() override;
  void DidFinishLoad() override;
  void OnDestruct() override;

 private:
  ~AdblockCosmetic() override;

  void OnPageRules(const std::string& css,
                   bool generic,
                   bool leave_own_boxes,
                   const std::vector<std::string>& generic_selectors);
  // The class and id names not sent yet, sent; then the next rescan.
  void Scan();
  void OnGenericRules(const std::vector<std::string>& selectors);
  void Insert(const std::string& css);

  // Leave (LOAF-396): `selectors` hidden for now, and looked at soon.
  void HideGeneric(const std::vector<std::string>& selectors);
  // Each generic rule still hidden whose elements say it isn't an ad's, shown
  // again.
  void CheckGeneric();
  // The generic rules' stylesheet, made again from `generic_hidden_`.
  void UpdateGenericSheet();

  mojo::Remote<blink::mojom::LoaferAdblockCosmetic> remote_;
  // The document's own rules came back, saying generic hiding applies.
  bool generic_ = false;
  bool dom_ready_ = false;
  // Leave (LOAF-396): the generic rules hidden for now, those shown again
  // (never hidden twice), their stylesheet's key, and the next look at them.
  bool leave_own_boxes_ = false;
  std::set<std::string> generic_hidden_;
  std::set<std::string> generic_shown_;
  std::string generic_sheet_;
  base::OneShotTimer check_;
  std::set<std::string> sent_classes_;
  std::set<std::string> sent_ids_;
  // Rescans after DOMContentLoaded, for what pages add later.
  base::OneShotTimer rescan_;
  size_t rescans_ = 0;
  base::WeakPtrFactory<AdblockCosmetic> weak_factory_{this};
};

}  // namespace loafer

#endif  // CHROME_RENDERER_LOAFER_ADBLOCK_COSMETIC_H_
