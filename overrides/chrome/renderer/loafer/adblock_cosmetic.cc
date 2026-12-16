#include "chrome/renderer/loafer/adblock_cosmetic.h"

#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "content/public/renderer/render_frame.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_element.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_node.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "url/gurl.h"

namespace loafer {

namespace {

// After DOMContentLoaded: again at these delays, for ads a page adds late.
constexpr base::TimeDelta kRescans[] = {base::Seconds(1), base::Seconds(4),
                                        base::Seconds(10)};
// At most this many new names in one ask; the rest wait for the next scan.
constexpr size_t kMaxNames = 2000;

// Leave (LOAF-396): how long a generic rule hides before its elements are
// looked at -- Brave's maxTimeMSBeforeStart -- so an ad's frame has time to
// arrive in its box; then the words that make a box more than an ad's label
// (Brave's minAdTextWords).
constexpr base::TimeDelta kCheckDelay = base::Milliseconds(2500);
constexpr size_t kMinWords = 5;
// At most this many of a rule's elements looked at, and of each one's nodes.
constexpr size_t kMaxElements = 50;
constexpr size_t kMaxNodes = 2000;

// Ad slots that are always an ad network's, whatever is in them (Brave's).
constexpr std::string_view kAdIds[] = {"google_ads_iframe_", "div-gpt-ad",
                                       "adfox_"};

std::string HideCss(const std::string& selector) {
  return selector + "{display:none!important}\n";
}

// Whether a generic rule's element isn't an ad's, as Brave's Standard
// decides (content_cosmetic.ts, isSubTreeFirstParty and
// showsSignificantText): its subtree is first-party -- a src on `page`'s
// own site, or nothing remote at all -- and not a known ad slot, or it
// shows five words or more. A script's, style's or template's text isn't
// shown, so it isn't counted.
bool NotAnAd(const blink::WebElement& root,
             const blink::WebDocument& document,
             const GURL& page) {
  const blink::WebString kSrc = blink::WebString::FromAscii("src");
  const blink::WebString kStyle = blink::WebString::FromAscii("style");
  const blink::WebString kSrcdoc = blink::WebString::FromAscii("srcdoc");
  bool own = false, remote = false, ad_slot = false;
  size_t words = 0, nodes = 0;
  blink::WebNode node = root;
  while (!node.IsNull() && nodes++ < kMaxNodes) {
    bool descend = true;
    if (node.IsTextNode()) {
      words += base::SplitStringPiece(node.NodeValue().Utf8(),
                                      base::kWhitespaceASCII,
                                      base::TRIM_WHITESPACE,
                                      base::SPLIT_WANT_NONEMPTY)
                   .size();
      if (words >= kMinWords) {
        return true;
      }
    } else if (node.IsElementNode()) {
      const blink::WebElement element = node.To<blink::WebElement>();
      const std::string id = element.GetIdAttribute().Utf8();
      for (const std::string_view prefix : kAdIds) {
        ad_slot = ad_slot || id.starts_with(prefix);
      }
      if (element.HasAttribute(kSrc)) {
        const GURL url(document.CompleteURL(element.GetAttribute(kSrc)));
        // Brave's "relative URL": what isn't http(s) is the page's own.
        if (!url.SchemeIsHTTPOrHTTPS() ||
            net::registry_controlled_domains::SameDomainOrHost(
                url, page,
                net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES)) {
          own = true;
        } else {
          remote = true;
        }
      }
      const std::string style = element.GetAttribute(kStyle).Utf8();
      if (style.find("url(") != std::string::npos ||
          style.find("//") != std::string::npos) {
        remote = true;
      }
      if (element.HasAttribute(kSrcdoc) &&
          base::TrimWhitespaceASCII(element.GetAttribute(kSrcdoc).Utf8(),
                                    base::TRIM_ALL)
              .empty()) {
        remote = true;
      }
      for (const char* tag : {"script", "style", "noscript", "template"}) {
        descend = descend &&
                  !element.HasHTMLTagName(blink::WebString::FromAscii(tag));
      }
    }
    // The next node in the subtree, in document order.
    if (descend && !node.FirstChild().IsNull()) {
      node = node.FirstChild();
      continue;
    }
    while (!node.Equals(root) && node.NextSibling().IsNull()) {
      node = node.ParentNode();
    }
    if (node.Equals(root)) {
      break;
    }
    node = node.NextSibling();
  }
  return !ad_slot && (own || !remote);
}

}  // namespace

AdblockCosmetic::AdblockCosmetic(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame),
      content::RenderFrameObserverTracker<AdblockCosmetic>(frame) {}

// static
void AdblockCosmetic::RunScriptlets(content::RenderFrame* frame) {
  AdblockCosmetic* self = Get(frame);
  if (!self || !self->remote_.is_bound()) {
    return;
  }
  std::string script;
  if (!self->remote_->GetScriptlets(&script) || script.empty()) {
    return;
  }
  frame->GetWebFrame()->ExecuteScript(
      blink::WebScriptSource(blink::WebString::FromUtf8(script)));
}

AdblockCosmetic::~AdblockCosmetic() = default;

void AdblockCosmetic::OnDestruct() {
  delete this;
}

void AdblockCosmetic::DidCreateDocumentElement() {
  // A new document: nothing of the last one's carries over.
  weak_factory_.InvalidateWeakPtrs();
  remote_.reset();
  rescan_.Stop();
  rescans_ = 0;
  generic_ = false;
  dom_ready_ = false;
  sent_classes_.clear();
  sent_ids_.clear();
  leave_own_boxes_ = false;
  check_.Stop();
  generic_hidden_.clear();
  generic_shown_.clear();
  generic_sheet_.clear();  // went with the last document
  const GURL url = render_frame()->GetWebFrame()->GetDocument().Url();
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return;
  }
  render_frame()->GetBrowserInterfaceBroker().GetInterface(
      remote_.BindNewPipeAndPassReceiver());
  remote_->GetPageRules(base::BindOnce(&AdblockCosmetic::OnPageRules,
                                       weak_factory_.GetWeakPtr()));
}

void AdblockCosmetic::OnPageRules(
    const std::string& css,
    bool generic,
    bool leave_own_boxes,
    const std::vector<std::string>& generic_selectors) {
  Insert(css);
  generic_ = generic;
  leave_own_boxes_ = leave_own_boxes;
  if (leave_own_boxes_ && generic_) {
    HideGeneric(generic_selectors);
  }
  if (generic_ && dom_ready_) {
    Scan();
  }
}

void AdblockCosmetic::DidDispatchDOMContentLoadedEvent() {
  dom_ready_ = true;
  if (generic_) {
    Scan();
  }
}

void AdblockCosmetic::DidFinishLoad() {
  if (generic_ && dom_ready_) {
    Scan();
  }
}

void AdblockCosmetic::Scan() {
  if (!remote_.is_bound() || !generic_) {
    return;
  }
  blink::WebDocument document = render_frame()->GetWebFrame()->GetDocument();
  const blink::WebString kId = blink::WebString::FromAscii("id");
  const blink::WebString kClass = blink::WebString::FromAscii("class");
  std::vector<std::string> classes, ids;
  for (const blink::WebElement& element : document.QuerySelectorAll(
           blink::WebString::FromAscii("[class],[id]"))) {
    if (classes.size() + ids.size() >= kMaxNames) {
      break;
    }
    const std::string id = element.GetAttribute(kId).Utf8();
    if (!id.empty() && sent_ids_.insert(id).second) {
      ids.push_back(id);
    }
    for (const std::string& name :
         base::SplitString(element.GetAttribute(kClass).Utf8(), " \t\n\r\f",
                           base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
      if (sent_classes_.insert(name).second) {
        classes.push_back(name);
      }
    }
  }
  if (!classes.empty() || !ids.empty()) {
    remote_->GetGenericRules(classes, ids,
                             base::BindOnce(&AdblockCosmetic::OnGenericRules,
                                            weak_factory_.GetWeakPtr()));
  }
  // Leave: what's still hidden looked at again after each scan, for
  // boxes that changed.
  if (leave_own_boxes_ && !generic_hidden_.empty() && !check_.IsRunning()) {
    check_.Start(FROM_HERE, kCheckDelay,
                 base::BindOnce(&AdblockCosmetic::CheckGeneric,
                                weak_factory_.GetWeakPtr()));
  }
  if (rescans_ < std::size(kRescans) && !rescan_.IsRunning()) {
    rescan_.Start(FROM_HERE, kRescans[rescans_++],
                  base::BindOnce(&AdblockCosmetic::Scan,
                                 weak_factory_.GetWeakPtr()));
  }
}

void AdblockCosmetic::OnGenericRules(
    const std::vector<std::string>& selectors) {
  if (leave_own_boxes_) {
    HideGeneric(selectors);
    return;
  }
  std::string css;
  for (const std::string& selector : selectors) {
    css += HideCss(selector);
  }
  Insert(css);
}

void AdblockCosmetic::HideGeneric(const std::vector<std::string>& selectors) {
  bool added = false;
  for (const std::string& selector : selectors) {
    if (!generic_shown_.contains(selector) &&
        generic_hidden_.insert(selector).second) {
      added = true;
    }
  }
  if (!added) {
    return;
  }
  UpdateGenericSheet();
  if (!check_.IsRunning()) {
    check_.Start(FROM_HERE, kCheckDelay,
                 base::BindOnce(&AdblockCosmetic::CheckGeneric,
                                weak_factory_.GetWeakPtr()));
  }
}

void AdblockCosmetic::CheckGeneric() {
  blink::WebDocument document = render_frame()->GetWebFrame()->GetDocument();
  const GURL page(document.Url());
  std::vector<std::string> shown;
  for (const std::string& selector : generic_hidden_) {
    size_t looked = 0;
    for (const blink::WebElement& element :
         document.QuerySelectorAll(blink::WebString::FromUtf8(selector))) {
      if (looked++ >= kMaxElements) {
        break;
      }
      if (NotAnAd(element, document, page)) {
        shown.push_back(selector);
        break;
      }
    }
  }
  if (shown.empty()) {
    return;
  }
  for (const std::string& selector : shown) {
    generic_hidden_.erase(selector);
    generic_shown_.insert(selector);
  }
  UpdateGenericSheet();
}

void AdblockCosmetic::UpdateGenericSheet() {
  blink::WebDocument document = render_frame()->GetWebFrame()->GetDocument();
  // The new sheet in before the old one goes, both in this task: nothing
  // still hidden shows in between.
  std::string css;
  for (const std::string& selector : generic_hidden_) {
    css += HideCss(selector);
  }
  const std::string old = std::move(generic_sheet_);
  generic_sheet_.clear();
  if (!css.empty()) {
    generic_sheet_ = document
                         .InsertStyleSheet(blink::WebString::FromUtf8(css),
                                           nullptr, blink::WebCssOrigin::kUser)
                         .Utf8();
  }
  if (!old.empty()) {
    document.RemoveInsertedStyleSheet(blink::WebString::FromUtf8(old),
                                      blink::WebCssOrigin::kUser);
  }
}

void AdblockCosmetic::Insert(const std::string& css) {
  if (css.empty()) {
    return;
  }
  // A user stylesheet: its !important beats the page's own.
  render_frame()->GetWebFrame()->GetDocument().InsertStyleSheet(
      blink::WebString::FromUtf8(css), nullptr, blink::WebCssOrigin::kUser);
}

}  // namespace loafer
