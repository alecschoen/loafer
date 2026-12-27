#include "chrome/browser/ui/loafer/tint/error_page_tint.h"

#include <set>
#include <string>
#include <utility>

#include "base/functional/callback_helpers.h"
#include "base/json/string_escape.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "build/build_config.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "content/public/common/url_constants.h"
#include "ui/gfx/color_utils.h"
#include "url/gurl.h"

static_assert(BUILDFLAG(IS_ANDROID), "desktop's is loafer::shell::TintErrorPage");

namespace loafer::tint {

namespace {

// --- The colours, as desktop makes them -------------------------------------
// Desktop's page mixer (AddLoaferPageMixer and GlowShades in
// loafer_space_color_mixer.cc) and TintFrame (page_colors.cc), which turn a
// space's colour into a tab page's. Kept to the same numbers, so a space's
// error page looks the same on both.

constexpr SkColor kTextLight = SK_ColorWHITE;
constexpr SkColor kTextDark = SkColorSetRGB(0x0E, 0x16, 0x21);

SkColor Over(SkColor top, float alpha, SkColor under) {
  return color_utils::AlphaBlend(top, under, alpha);
}

bool NearWhite(SkColor c) {
  return SkColorGetR(c) >= 240 && SkColorGetG(c) >= 240 && SkColorGetB(c) >= 240;
}

// "#rrggbb", or "#rrggbbaa" for a see-through colour.
std::string Hex(SkColor c) {
  if (SkColorGetA(c) == SK_AlphaOPAQUE) {
    return base::StringPrintf("#%02x%02x%02x", SkColorGetR(c), SkColorGetG(c),
                              SkColorGetB(c));
  }
  return base::StringPrintf("#%02x%02x%02x%02x", SkColorGetR(c), SkColorGetG(c),
                            SkColorGetB(c), SkColorGetA(c));
}

// The --loafer-* properties for a tab's page in |look|'s space, in the class
// gen-error-page.py's rules key on.
std::string PageCss(const SpaceLook& look) {
  const bool light = look.dark_text;  // a light space takes dark text
  const SkColor on = light ? kTextDark : kTextLight;
  // A tab's page: the space a shade deeper, so it reads apart from the bar.
  auto shade = [](SkColor c) { return Over(SK_ColorBLACK, 0.07f, c); };
  const SkColor page = shade(look.middle);
  const SkColor dim = Over(on, 0.85f, page);
  SkColor field, pill;
  if (NearWhite(page)) {
    field = Over(kTextDark, 0.06f, page);
    pill = Over(kTextDark, 0.09f, page);
  } else {
    field = Over(SK_ColorWHITE, light ? 0.34f : 0.08f, page);
    pill = Over(SK_ColorWHITE, light ? 0.72f : 0.16f, page);
  }
  SkColor line = light ? Over(SK_ColorBLACK, 0.14f, page)
                       : Over(SK_ColorWHITE, 0.14f, page);
  // On a gradient space (desktop's PageGradientCss) the page is see-through
  // over the gradient, its fields, pills and lines the overlays Loafer's
  // Settings draws; the inks -- the text, and the main button's label in the
  // page's own shade -- stay solid.
  SkColor page_fill = page;
  if (look.gradient) {
    page_fill = SK_ColorTRANSPARENT;
    field = SkColorSetA(SK_ColorWHITE, light ? 0x57 : 0x14);  // .34 / .08
    pill = SkColorSetA(SK_ColorWHITE, light ? 0xB8 : 0x29);   // .72 / .16
    line = SkColorSetA(light ? SK_ColorBLACK : SK_ColorWHITE, 0x24);  // .14
  }
  std::string css = base::StrCat(
      {"html.loafer-space{--loafer-page:", Hex(page_fill),
       ";--loafer-text:", Hex(on), ";--loafer-dim-text:", Hex(dim),
       ";--loafer-button-text:", Hex(page), ";--loafer-field:", Hex(field),
       ";--loafer-pill:", Hex(pill), ";--loafer-line:", Hex(line),
       // A warning's red, readable on the space: light on a dark one.
       ";--loafer-warn-text:", light ? "#b3261e" : "#ffb4ab", ";}"});
  if (look.gradient) {
    // Desktop's 165 degrees, each end a tab page's shade; fixed to the
    // viewport, so a long page scrolls over it.
    const std::string gradient =
        base::StringPrintf("linear-gradient(165deg,%s,%s)",
                           Hex(shade(look.top)).c_str(),
                           Hex(shade(look.bottom)).c_str());
    base::StrAppend(&css, {"html:not(#z){--loafer-page-mid:", Hex(page),
                           ";--loafer-page-gradient:", gradient,
                           ";background:", gradient,
                           " fixed !important;min-height:100%;}"});
  }
  return css;
}

// --- The page ----------------------------------------------------------------

LookSource& Source() {
  static base::NoDestructor<LookSource> source;
  return *source;
}

// The pages tinted, as desktop's IsTintedErrorPage(): a committed error page
// (the error page and every warning), and the WebUI pages that share their
// stylesheet -- the connection help pages and the warnings' previews.
bool IsTintedPage(content::RenderFrameHost* rfh, const GURL& url) {
  if (rfh && rfh->IsErrorDocument()) {
    return true;
  }
  return url.SchemeIs(content::kChromeUIScheme) &&
         (url.host() == "connection-help" ||
          url.host() == "connection-monitoring-detected" ||
          url.host() == "interstitials");
}

// The offline game's sprites recoloured, as desktop's kRecolourSprites
// (page_colors.cc, LOAF-307): every pixel in the dim text colour, its
// lightness turned into transparency, the original kept for the next tint;
// once the page has loaded, as there (LOAF-636).
constexpr char kRecolourSprites[] =
    " const sprites = (dim) => {"
    " for (const img of document.querySelectorAll('#offline-resources img')) {"
    " const src = img.dataset.loaferOriginal || img.src;"
    " img.dataset.loaferOriginal = src;"
    " const im = new Image();"
    " im.onload = () => {"
    " const c = document.createElement('canvas');"
    " c.width = im.naturalWidth; c.height = im.naturalHeight;"
    " const g = c.getContext('2d'); g.drawImage(im, 0, 0);"
    " const d = g.getImageData(0, 0, c.width, c.height), p = d.data;"
    " for (let i = 0; i < p.length; i += 4) {"
    " if (!p[i + 3]) continue;"
    " const t = Math.min(1, Math.max(0, ((p[i] + p[i + 1] + p[i + 2]) / 3 - 83) / 164));"
    " for (let k = 0; k < 3; k++) p[i + k] = dim[k];"
    " p[i + 3] = p[i + 3] * (1 - t); }"
    " g.putImageData(d, 0, 0);"
    " img.addEventListener('load', () => window.dispatchEvent(new Event('resize')),"
    " {once: true}); img.src = c.toDataURL(); };"
    " im.src = src; } };";

// Puts |css| on the frame's document, in Chrome's isolated world as desktop
// does, and recolours the game's sprites in |dim|.
void Apply(content::RenderFrameHost* rfh, const std::string& css, SkColor dim) {
  const std::string script = base::StrCat(
      {"(() => { const css = ", base::GetQuotedJSONString(css), ";",
       kRecolourSprites,
       " const apply = () => { const d = document.documentElement;"
       " if (!d || !document.body) return false;"
       " let s = document.getElementById('loafer-space-colors');"
       " if (!s) { s = document.createElement('style');"
       " s.id = 'loafer-space-colors'; (document.head || d).appendChild(s); }"
       " s.textContent = css; d.classList.add('loafer-space');"
       " return true; };"
       " const game = () => sprites(",
       base::StringPrintf("[%d,%d,%d]", SkColorGetR(dim), SkColorGetG(dim),
                          SkColorGetB(dim)),
       ");"
       " if (document.readyState === 'complete') game();"
       " else window.addEventListener('load', game, {once: true});"
       " if (!apply()) document.addEventListener('DOMContentLoaded', apply,"
       " {once: true}); })();"});
  rfh->ExecuteJavaScriptInIsolatedWorld(base::UTF8ToUTF16(script),
                                        base::NullCallback(),
                                        ISOLATED_WORLD_ID_CHROME_INTERNAL);
}

// A tab that has shown one of these pages: tints it again when the tab is
// shown (it may have moved to another space meanwhile), and on Retint().
class PageTint : public content::WebContentsObserver,
                 public content::WebContentsUserData<PageTint> {
 public:
  ~PageTint() override { All().erase(this); }

  static std::set<PageTint*>& All() {
    static base::NoDestructor<std::set<PageTint*>> all;
    return *all;
  }

  // A new page: tint it even if the colours are the ones the last had.
  void Forget() {
    tinted_frame_ = content::GlobalRenderFrameHostId();
    tinted_css_.clear();
  }

  void Tint() {
    content::RenderFrameHost* rfh = web_contents()->GetPrimaryMainFrame();
    if (!rfh || !rfh->IsRenderFrameLive() ||
        !IsTintedPage(rfh, rfh->GetLastCommittedURL()) || !Source()) {
      return;
    }
    const std::optional<SpaceLook> look = Source().Run(web_contents());
    if (!look) {
      return;
    }
    std::string css = PageCss(*look);
    if (rfh->GetGlobalId() == tinted_frame_ && css == tinted_css_) {
      return;  // already in these colours
    }
    const bool light = look->dark_text;
    const SkColor on = light ? kTextDark : kTextLight;
    const SkColor dim = Over(on, 0.85f, Over(SK_ColorBLACK, 0.07f, look->middle));
    Apply(rfh, css, dim);
    tinted_frame_ = rfh->GetGlobalId();
    tinted_css_ = std::move(css);
  }

  // content::WebContentsObserver:
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility == content::Visibility::VISIBLE) {
      Tint();
    }
  }

 private:
  friend class content::WebContentsUserData<PageTint>;
  explicit PageTint(content::WebContents* contents)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<PageTint>(*contents) {
    All().insert(this);
  }

  content::GlobalRenderFrameHostId tinted_frame_;
  std::string tinted_css_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(PageTint);

}  // namespace

void SetLookSource(LookSource source) {
  Source() = std::move(source);
}

void TintErrorPage(content::NavigationHandle* handle) {
  if (!handle || !handle->IsInPrimaryMainFrame() || !handle->HasCommitted() ||
      handle->IsSameDocument()) {
    return;
  }
  content::RenderFrameHost* rfh = handle->GetRenderFrameHost();
  if (!handle->IsErrorPage() && !IsTintedPage(rfh, handle->GetURL())) {
    return;
  }
  content::WebContents* contents = handle->GetWebContents();
  PageTint::CreateForWebContents(contents);
  PageTint* tint = PageTint::FromWebContents(contents);
  tint->Forget();
  tint->Tint();
}

void Retint(content::WebContents* contents) {
  if (PageTint* tint = contents ? PageTint::FromWebContents(contents) : nullptr) {
    tint->Tint();
  }
}

void RetintAll() {
  // A copy: tinting runs no script synchronously, but stay safe if a tab
  // goes while we walk them.
  const std::set<PageTint*> all = PageTint::All();
  for (PageTint* tint : all) {
    if (PageTint::All().contains(tint)) {
      tint->Tint();
    }
  }
}

}  // namespace loafer::tint
