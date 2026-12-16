// The ad blocker's hiding rules for a frame's document (LOAF-383): the
// browser's half of blink.mojom.LoaferAdblockCosmetic, one per document
// (a DocumentService, gone with it). What it answers is decided here, from
// the document's committed URL and its top site's choice, never from
// anything the page says; the renderer (chrome/renderer/loafer/
// adblock_cosmetic.h) only inserts it.

#ifndef CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_COSMETIC_H_
#define CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_COSMETIC_H_

#include <set>
#include <string>
#include <vector>

#include "base/memory/self_deleting.h"
#include "content/public/browser/document_service.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/loafer/loafer_adblock.mojom.h"

namespace content {
class RenderFrameHost;
}

namespace loafer::adblock {

// For chrome_browser_interface_binders.cc: every frame may ask.
void BindCosmetic(
    content::RenderFrameHost* frame,
    mojo::PendingReceiver<blink::mojom::LoaferAdblockCosmetic> receiver);

class CosmeticHost
    : public content::DocumentService<blink::mojom::LoaferAdblockCosmetic> {
 public:
  // Made only through base::MakeSelfDeleting (BindCosmetic): the pass key
  // keeps anyone else from constructing one (M158's DocumentService).
  CosmeticHost(
      content::RenderFrameHost& frame,
      mojo::PendingReceiver<blink::mojom::LoaferAdblockCosmetic> receiver,
      base::SelfDeletingPassKey key);
  CosmeticHost(const CosmeticHost&) = delete;
  CosmeticHost& operator=(const CosmeticHost&) = delete;

  // blink::mojom::LoaferAdblockCosmetic:
  void GetPageRules(GetPageRulesCallback callback) override;
  void GetGenericRules(const std::vector<std::string>& classes,
                       const std::vector<std::string>& ids,
                       GetGenericRulesCallback callback) override;
  void GetScriptlets(GetScriptletsCallback callback) override;

 private:
  ~CosmeticHost() override;

  // Whether this document's top site hides ads at all: Settings' switch on
  // and the site left at "Block both".
  bool Hiding();
  // Whether that site leaves its own ad boxes (LOAF-396).
  bool SiteLeavesOwnBoxes();

  // From GetPageRules: the generic rules the page excepts, and whether
  // generic hiding applies to it at all.
  std::vector<std::string> exceptions_;
  bool generic_ = false;
  bool asked_ = false;
};

}  // namespace loafer::adblock

#endif  // CHROME_BROWSER_UI_LOAFER_ADBLOCK_ADBLOCK_COSMETIC_H_
