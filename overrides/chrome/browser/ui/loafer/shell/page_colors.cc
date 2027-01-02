#include "chrome/browser/ui/loafer/shell/page_colors.h"

#include <algorithm>
#include <cmath>
#include <string_view>

#include "base/containers/fixed_flat_set.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/string_escape.h"
#include "base/numerics/safe_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/devtools/devtools_window.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/shell/ui_font.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/prefs/pref_service.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "content/public/common/url_constants.h"
#include "extensions/common/constants.h"
#include "url/origin.h"
#include "net/base/url_util.h"
#include "third_party/blink/public/mojom/css/preferred_color_scheme.mojom-shared.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "ui/base/base_window.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/color/color_provider_key.h"
#include "ui/color/color_provider_utils.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/views/background.h"
#include "ui/views/view.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

namespace loafer::shell {

namespace {

// A widget's colour key, protected in Widget (and in ColorProviderSource).
// The member pointer is named in a subclass's scope, which may name it, and
// called on any widget, dispatching to the browser widget's override. A
// public accessor in widget.h would rebuild thousands of files.
struct WidgetKey : views::Widget {
  static ui::ColorProviderKey Of(const views::Widget& widget) {
    return (widget.*(&WidgetKey::GetColorProviderKey))();
  }
};

// The key of the window the tab is in, when it's in one.
std::optional<ui::ColorProviderKey> WindowKey(content::WebContents* contents) {
  if (!contents) {
    return std::nullopt;
  }
  const views::Widget* widget = nullptr;
  if (gfx::NativeWindow window = contents->GetTopLevelNativeWindow()) {
    widget = views::Widget::GetWidgetForNativeWindow(window);
  }
  // A tab not on screen isn't in its window's views -- its page's top window
  // is its own, no widget -- yet the page can still ask for colors.css: its
  // colours change with the window's while it waits in another space, and
  // switching to that space can colour the window before the tab is back in
  // it. Without a window it got Chromium's own theme (LOAF-303). Its window
  // is its tab's.
  if (!widget) {
    if (tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents)) {
      if (BrowserWindowInterface* browser = tab->GetBrowserWindowInterface()) {
        if (ui::BaseWindow* base = browser->GetWindow()) {
          widget = views::Widget::GetWidgetForNativeWindow(base->GetNativeWindow());
        }
      }
    }
  }
  if (!widget) {
    return std::nullopt;
  }
  return WidgetKey::Of(*widget);
}

// The PDF viewer's dock and thumbnails rail (LOAF-261), from a page colour:
// tinted glass -- the colour lightened as the sidebar's fields are, 72%
// opaque -- and the accent for what's pressed or chosen on it: the colour
// deepened on a light space, a light tint of it on a dark one, whose text is
// then the colour itself, darker. As the maintainer chose them in the
// playground. The dock's own pressed button and number boxes take the accent at
// 28%: set apart from the glass, not a hard colour on it (2026-10-15).
SkColor Glass(SkColor c, bool light) {
  return SkColorSetA(color_utils::AlphaBlend(SK_ColorWHITE, c, light ? 0.55f : 0.16f),
                     0xB8);
}
SkColor Accent(SkColor c, bool light) {
  if (!light) {
    return color_utils::AlphaBlend(SK_ColorWHITE, c, 0.72f);
  }
  const float lum = (0.2126f * SkColorGetR(c) + 0.7152f * SkColorGetG(c) +
                     0.0722f * SkColorGetB(c)) / 255.f;
  return color_utils::AlphaBlend(SK_ColorBLACK, c,
                                 0.14f + std::max(0.f, lum - 0.55f) * 0.7f);
}
SkColor OnAccent(SkColor c, bool light, SkColor on) {
  return light ? on : color_utils::AlphaBlend(SK_ColorBLACK, c, 0.25f);
}
std::string Hex(SkColor c) {
  std::string out;
  ui::FastAppendCssHexColor(c, out);
  return out;
}
// The viewer's variables for a page whose top-left end is |from| and
// bottom-right |to| (the same colour on a solid space).
std::string ViewerVars(SkColor from, SkColor to, bool light, SkColor on) {
  return base::StrCat({"--loafer-page-from:", Hex(from), ";--loafer-page-to:", Hex(to),
                       ";--loafer-glass-from:", Hex(Glass(from, light)),
                       ";--loafer-glass-to:", Hex(Glass(to, light)),
                       ";--loafer-accent-from:", Hex(Accent(from, light)),
                       ";--loafer-accent-to:", Hex(Accent(to, light)),
                       ";--loafer-soft-from:", Hex(SkColorSetA(Accent(from, light), 0x47)),
                       ";--loafer-soft-to:", Hex(SkColorSetA(Accent(to, light), 0x47)),
                       ";--loafer-on-accent:", Hex(OnAccent(from, light, on)), ";"});
}

// Swaps the PDF viewer's colors.css for a fresh copy, as Chromium's
// ColorChangeUpdater does for a WebUI page: the new link with a version
// added, the old one dropped once the new one has loaded, so nothing flickers.
// Run in an isolated world, which shares the page's DOM.
constexpr char16_t kRefreshColorsCss[] =
    u"(() => {"
    u"  const old = document.querySelector(\"link[href*='//theme/colors.css']\");"
    u"  if (!old) return;"
    u"  const url = new URL(old.href);"
    u"  url.searchParams.set('version', String(Date.now()));"
    u"  const fresh = old.cloneNode();"
    u"  fresh.href = url.href;"
    u"  fresh.onload = () => old.remove();"
    u"  old.after(fresh);"
    u"})();";

class PageColorsWatcher
    : public content::WebContentsObserver,
      public content::WebContentsUserData<PageColorsWatcher> {
 public:
  ~PageColorsWatcher() override = default;

  void OnColorProviderChanged() override {
    web_contents()->ForEachRenderFrameHost([](content::RenderFrameHost* rfh) {
      const url::Origin& origin = rfh->GetLastCommittedOrigin();
      // The pages LOAF-303 gave colors.css: they have no colour-change
      // listener either (LOAF-307). Chromium's own pages that load it update
      // themselves, and aren't fetched twice.
      static constexpr auto kNoListener = base::MakeFixedFlatSet<std::string_view>(
          {"flags", "version", "system", "apps", "inspect", "policy",
           "linux-proxy-config"});
      const bool pdf = origin.scheme() == "chrome-extension" &&
                       origin.host() == extension_misc::kPdfExtensionId;
      const bool listenerless = origin.scheme() == content::kChromeUIScheme &&
                                kNoListener.contains(origin.host());
      if (pdf || listenerless) {
        rfh->ExecuteJavaScriptInIsolatedWorld(kRefreshColorsCss,
                                              base::NullCallback(),
                                              ISOLATED_WORLD_ID_CHROME_INTERNAL);
      }
    });
  }

 private:
  friend class content::WebContentsUserData<PageColorsWatcher>;
  explicit PageColorsWatcher(content::WebContents* contents)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<PageColorsWatcher>(*contents) {}

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(PageColorsWatcher);

// Every frame of a page that loads colors.css fetches it again when the
// interface font changes (LOAF-326), as for a colour change: the stylesheet
// carries --loafer-ui-font. The script does nothing in a frame without it.
class UiFontWatcher : public content::WebContentsUserData<UiFontWatcher> {
 public:
  ~UiFontWatcher() override = default;

 private:
  friend class content::WebContentsUserData<UiFontWatcher>;
  explicit UiFontWatcher(content::WebContents* contents)
      : content::WebContentsUserData<UiFontWatcher>(*contents) {
    if (PrefService* local_state = g_browser_process->local_state()) {
      registrar_.Init(local_state);
      for (const char* pref : {kUiFontPref, kThemePref}) {
        registrar_.Add(pref, base::BindRepeating(&UiFontWatcher::Refresh,
                                                 base::Unretained(this)));
      }
    }
    own_themes_ = OnOwnThemes(base::BindRepeating(
        [](UiFontWatcher* self, bool ui_font) {
          if (ui_font) {
            self->Refresh();
          }
        },
        // The subscription is ours and goes with us.
        base::Unretained(this)));
  }

  void Refresh() {
    GetWebContents().ForEachRenderFrameHost([](content::RenderFrameHost* rfh) {
      if (rfh->IsRenderFrameLive()) {
        rfh->ExecuteJavaScriptInIsolatedWorld(kRefreshColorsCss,
                                              base::NullCallback(),
                                              ISOLATED_WORLD_ID_CHROME_INTERNAL);
      }
    });
  }

  PrefChangeRegistrar registrar_;
  base::CallbackListSubscription own_themes_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(UiFontWatcher);

}  // namespace

std::string UiFontCss(content::WebContents* contents) {
  std::string css = base::StrCat({":root{--loafer-ui-font:", UiFontStack(), "}"});
  // DevTools (LOAF-330): its page's CSP lets fonts come from data: (its
  // default-src), not chrome://resources; its interface text reads
  // --default-font-family, its code --monospace-font-family and
  // --source-code-font-family, left alone. Above its :root.platform-linux.
  if (contents &&
      contents->GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
    if (std::string faces = UiFontFaceCss(); !faces.empty()) {
      base::StrAppend(&css, {faces, "html:not(#z):not(#loafer-devtools){--default-font-family:",
                             UiFontStack(), "}"});
    }
  }
  return css;
}

void WatchUiFont(content::WebContents* contents) {
  if (contents) {
    UiFontWatcher::CreateForWebContents(contents);
  }
}

void WatchPageColors(content::WebContents* contents) {
  if (contents) {
    PageColorsWatcher::CreateForWebContents(contents);
  }
}

const ui::ColorProvider* PageColorProvider(content::WebContents* contents) {
  const std::optional<ui::ColorProviderKey> key = WindowKey(contents);
  // A tab's page is a shade deeper than the margin around it; a page that is
  // a window of its own -- the certificate viewer, print preview -- is the
  // space's colour itself.
  return key ? LoaferPageColorProvider(
                   *key, !tabs::TabInterface::MaybeGetFromContents(contents))
             : nullptr;
}

std::optional<bool> PageDarkScheme(content::WebContents* contents) {
  const std::optional<ui::ColorProviderKey> key = WindowKey(contents);
  if (!key) {
    return std::nullopt;
  }
  const std::optional<bool> dark_text = LoaferSpaceDarkText(*key);
  if (!dark_text) {
    return std::nullopt;
  }
  return !*dark_text;
}

std::string PageFallbackCss(const ui::ColorProvider& page,
                            content::WebContents* contents,
                            const GURL& url) {
  const bool dark = PageDarkScheme(contents).value_or(false);
  const SkColor on = page.GetColor(ui::kColorSysOnSurface);
  const SkColor bg = page.GetColor(ui::kColorSysSurface);
  const SkColor field = page.GetColor(ui::kColorSysBase);
  const SkColor pill = page.GetColor(ui::kColorSysTonalContainer);
  const SkColor line = page.GetColor(ui::kColorSysDivider);
  auto text = [&](float alpha) { return color_utils::AlphaBlend(on, bg, alpha); };
  // Google's greys as each scheme uses them: in a dark one the light greys
  // are text and icons and the dark ones surfaces, in a light one the other
  // way round.
  const std::pair<const char*, SkColor> greys[] = {
      {"50", dark ? on : bg},          {"100", dark ? text(.92f) : field},
      {"200", dark ? text(.85f) : field}, {"300", dark ? text(.78f) : line},
      {"400", text(.70f)},              {"500", text(.66f)},
      {"600", text(.62f)},              {"700", dark ? pill : text(.72f)},
      {"800", dark ? field : text(.85f)}, {"900", dark ? bg : on},
  };
  std::string vars;
  auto add = [&](const std::string& name, SkColor color) {
    base::StringAppendF(&vars, "--%s:#%02x%02x%02x;--%s-rgb:%d,%d,%d;",
                        name.c_str(), SkColorGetR(color), SkColorGetG(color),
                        SkColorGetB(color), name.c_str(), SkColorGetR(color),
                        SkColorGetG(color), SkColorGetB(color));
  };
  for (const auto& [step, color] : greys) {
    add(std::string("google-grey-") + step, color);
  }
  // The blues are accents: the text colour, as the page's main buttons are.
  for (const char* step : {"50", "100", "200", "300", "400", "500", "600", "700", "800", "900"}) {
    add(std::string("google-blue-") + step, on);
  }
  add("google-grey-900-white-4-percent", field);
  vars += ViewerVars(bg, bg, !dark, on);
  std::string shadow_host;
  const bool host = net::GetValueForKeyInQuery(url, "shadow_host", &shadow_host) &&
                    base::EqualsCaseInsensitiveASCII(shadow_host, "true");
  return (host ? ":host{" : "html:not(#z){") + vars + "}";
}

std::string DevToolsCss(const ui::ColorProvider& page,
                        content::WebContents* contents) {
  if (!contents ||
      !contents->GetLastCommittedURL().SchemeIs(content::kChromeDevToolsScheme)) {
    return std::string();
  }
  const bool dark = PageDarkScheme(contents).value_or(false);
  // DevTools' light or dark is settled when its page is made, before it is
  // docked in the window, so it took the desktop's; by the time it asks for
  // these colours it's in the window, and the space's is known. Asked again
  // only when it differs, so this doesn't go round.
  const auto want = dark ? blink::mojom::PreferredColorScheme::kDark
                         : blink::mojom::PreferredColorScheme::kLight;
  if (contents->GetOrCreateWebPreferences().preferred_color_scheme != want) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(
                       [](base::WeakPtr<content::WebContents> contents) {
                         if (contents) {
                           contents->OnWebPreferencesChanged();
                         }
                       },
                       contents->GetWeakPtr()));
  }
  const SkColor on = page.GetColor(ui::kColorSysOnSurface);
  // The page's shade of the space, and lighter ones of it: the cards as
  // the history page's and Settings' (white over a light space, a little
  // over a dark one), the bars between them a step less, fields a step more.
  const SkColor shade = page.GetColor(ui::kColorSysSurface);
  auto lighter = [&](float light, float dim) {
    return color_utils::AlphaBlend(SK_ColorWHITE, shade, dark ? dim : light);
  };
  const SkColor card = lighter(0.72f, 0.10f);
  const SkColor bar = lighter(0.55f, 0.05f);
  const SkColor field = lighter(0.86f, 0.16f);
  auto ink = [&](SkColor over, float alpha) {
    return Hex(color_utils::AlphaBlend(on, over, alpha));
  };
  std::string vars = base::StrCat({
      "--sys-color-cdt-base-container:", Hex(card), ";",
      "--sys-color-base-container:", Hex(card), ";",
      "--sys-color-cdt-base:", Hex(bar), ";",
      "--sys-color-base:", Hex(bar), ";",
      "--sys-color-surface:", Hex(card), ";",
      "--sys-color-surface1:", ink(card, 0.03f), ";",
      "--sys-color-surface2:", ink(card, 0.05f), ";",
      "--sys-color-surface3:", ink(card, 0.07f), ";",
      "--sys-color-surface4:", ink(card, 0.09f), ";",
      "--sys-color-surface5:", ink(card, 0.11f), ";",
      "--sys-color-surface-variant:", Hex(field), ";",
      "--sys-color-header-container:", Hex(bar), ";",
      "--sys-color-on-surface:", Hex(on), ";",
      "--sys-color-on-surface-subtle:", ink(card, 0.72f), ";",
      "--sys-color-on-surface-secondary:", ink(card, 0.72f), ";",
      "--sys-color-divider:", ink(card, 0.14f), ";",
      "--sys-color-divider-on-tonal-container:", ink(card, 0.14f), ";",
  });
  // Docked in this window, DevTools sits on it, as the sidebar does: its
  // surfaces behind everything and its bar clear, its panels cards a gap
  // under the bar, its main panels' tabs one chip (gen-devtools.py reads
  // these; without them DevTools keeps its own look, as undocked).
  if (DevToolsWindow* window = DevToolsWindow::AsDevToolsWindow(contents);
      window && window->IsDocked()) {
    vars += base::StrCat({
        "--loafer-dt-root:transparent;",
        "--loafer-dt-bar:transparent;",
        "--loafer-dt-bar-line:transparent;",
        "--loafer-dt-split-line:transparent;",
        "--loafer-dt-gap:10px;",
        "--loafer-dt-radius:10px;",
        "--loafer-dt-chip:1;",
        "--loafer-dt-chip-bg:", dark ? "rgb(255 255 255 / 16%)" : "rgb(255 255 255 / 72%)", ";",
        // The chip's menu is the space itself, as the sidebar's menus are; a
        // hovered row and the counters a lighter pill.
        "--loafer-dt-menu:", Hex(shade), ";",
        "--loafer-dt-pill:", dark ? "rgb(255 255 255 / 10%)" : "rgb(255 255 255 / 34%)", ";",
        // The margin between the page and DevTools, its handle (splitWidget.css).
        "--loafer-dt-margin:", base::NumberToString(ContentMargin()), "px;",
    });
  }
  // Above colors.css's own rule and DevTools' baseline ones (a class on
  // :root), whatever order they load in.
  return "html:not(#z):not(#loafer-devtools){" + vars + "}";
}

void PageGradientCss(const ui::ColorProvider& page,
                     content::WebContents* contents,
                     const GURL& url,
                     std::string& css) {
  if (!contents || !contents->GetTopLevelNativeWindow()) {
    return;
  }
  BrowserView* view =
      BrowserView::GetBrowserViewForNativeWindow(contents->GetTopLevelNativeWindow());
  if (!view || !view->browser()) {
    return;
  }
  SpacesService* spaces =
      SpacesServiceFactory::GetForProfile(view->browser()->GetProfile());
  const auto colors =
      spaces ? spaces->WindowColors(view->browser()->GetSessionID().id())
             : std::nullopt;
  if (!colors || !colors->second) {
    return;  // a solid space: its one colour is right
  }
  // A tab's page a shade deeper than the window around it; a page that is a
  // window of its own (print preview) the window's colours themselves.
  const bool own_window = !tabs::TabInterface::MaybeGetFromContents(contents);
  auto shade = [&](SkColor c) {
    return own_window ? c : color_utils::AlphaBlend(SK_ColorBLACK, c, 0.07f);
  };
  const bool light = !PageDarkScheme(contents).value_or(false);
  auto hex = Hex;
  const SkColor solid = page.GetColor(ui::kColorSysSurface);
  // The page's own colours, as the mixer made them over the midpoint, and
  // what each becomes over a gradient: Loafer Settings' overlays. In a theme's
  // look, its text's colour thinly, as PaletteOf() has them on one colour.
  const std::optional<ui::ColorProviderKey> key = WindowKey(contents);
  const ThemeLook* look = key ? LoaferThemeLookOf(*key) : nullptr;
  if (look && look->own_colors) {
    look = nullptr;
  }
  auto over = [&](float theirs, U8CPU glow) {
    return look ? SkColorSetA(look->on, base::ClampRound(theirs * 255))
                : SkColorSetA(SK_ColorWHITE, glow);
  };
  const std::pair<SkColor, SkColor> swaps[] = {
      {solid, SK_ColorTRANSPARENT},
      {page.GetColor(ui::kColorSysBase),
       over(0.06f, light ? 0x57 : 0x14)},  // field, .34 / .08
      {page.GetColor(ui::kColorSysTonalContainer),
       over(0.16f, light ? 0xB8 : 0x29)},  // pill, .72 / .16
      {page.GetColor(ui::kColorSysStateHeaderHover),
       over(0.09f, light ? 0x42 : 0x12)},  // hover, .26 / .07
      {page.GetColor(ui::kColorSysDivider),
       look    ? look->line
       : light ? SkColorSetA(SK_ColorBLACK, 0x24)          // line, .14
               : SkColorSetA(SK_ColorWHITE, 0x24)},
  };
  // By value, so every colour id the mixer resolved to these shades goes --
  // but not a text or icon colour that happens to be the page's shade (a
  // main button's label is): that would vanish.
  auto is_ink = [](std::string_view name) {
    // "-text-", not "text": --color-textfield-filled-background is a fill.
    for (const char* word : {"foreground", "-on-", "-text-"}) {
      if (name.find(word) != std::string_view::npos) {
        return true;
      }
    }
    return name.ends_with("-text") || name.ends_with("-icon");
  };
  for (const auto& [from, to] : swaps) {
    const std::string old_value = ":" + hex(from) + ";";
    const std::string new_value = ":" + hex(to) + ";";
    for (size_t at = css.find(old_value); at != std::string::npos;
         at = css.find(old_value, at + new_value.size())) {
      const size_t name_start = css.rfind("--", at);
      if (name_start != std::string::npos &&
          is_ink(std::string_view(css).substr(name_start, at - name_start))) {
        at += old_value.size() - new_value.size();
        continue;
      }
      css.replace(at, old_value.size(), new_value);
    }
  }
  // What floats over the page stays solid: the midpoint's shade, as the
  // window's own menus and bubbles over a gradient are. Only those: a text
  // field's fill and the raised containers (settings' colour swatches) sit
  // on the page, and pinned they showed as grey boxes (LOAF-265).
  std::string pinned;
  for (const char* name :
       {"--color-webui-dialog-background", "--color-dialog-background",
        "--color-menu-background", "--color-bubble-background"}) {
    base::StrAppend(&pinned, {name, ":", hex(solid), ";"});
  }
  // What lies on the page's panels in the panel's own colour -- invisible on
  // a solid space -- is transparent: an overlay on an overlay doubled up, and
  // settings' colour swatches showed tiles, its text fields boxes (LOAF-265).
  for (const char* name :
       {"--color-textfield-filled-background",
        "--color-theme-color-picker-option-background"}) {
    base::StrAppend(&pinned, {name, ":#00000000;"});
  }
  const std::string gradient =
      base::StringPrintf("linear-gradient(165deg,%s,%s)",
                         hex(shade(colors->first)).c_str(),
                         hex(shade(*colors->second)).c_str());
  // The midpoint's solid shade, for what must be one colour; and the PDF
  // viewer's glass and accents, end to end (LOAF-261).
  base::StrAppend(&pinned, {"--loafer-page-mid:", hex(solid), ";"});
  pinned += ViewerVars(shade(colors->first), shade(*colors->second), light,
                       page.GetColor(ui::kColorSysOnSurface));
  std::string shadow_host;
  const bool host = net::GetValueForKeyInQuery(url, "shadow_host", &shadow_host) &&
                    base::EqualsCaseInsensitiveASCII(shadow_host, "true");
  if (host) {
    base::StrAppend(&css, {":host{", pinned, "--loafer-page-gradient:", gradient, ";}"});
    return;
  }
  // The gradient on the document itself, fixed to the viewport so a long
  // page scrolls over it, as the window's does.
  base::StrAppend(&css, {"html:not(#z){", pinned, "--loafer-page-gradient:", gradient,
                         ";background:", gradient, " fixed !important;min-height:100%;}"});
}

namespace {

// The pages TintErrorPage() colours: a committed error page (the error page
// and every warning), and the WebUI pages that share their stylesheet --
// the connection help pages, and loafer://interstitials' previews of every
// warning (an internal debugging page).
bool IsTintedErrorPage(content::RenderFrameHost* rfh, const GURL& url) {
  if (rfh && rfh->IsErrorDocument()) {
    return true;
  }
  return url.SchemeIs(content::kChromeUIScheme) &&
         (url.host() == "connection-help" ||
          url.host() == "connection-monitoring-detected" ||
          url.host() == "interstitials");
}

// The game's sprite sheet (the offline page's dinosaur, its cacti, clouds and
// score) recoloured: every pixel in the dim text colour, its lightness turned
// into transparency -- the darkest grey solid, lighter greys (the clouds, the
// moon, the ground's specks) fainter, white (the dinosaur's eye, its outline)
// clear -- so what shows through is the page right behind it, the spot of a
// gradient as much as a solid colour (LOAF-307). The game draws from these <img>
// elements every frame, so it changes even while it runs; the original is
// kept, for a recolouring after a space switch. Only once the page has loaded
// (LOAF-636): the colours can arrive before the sheet is in the page, and then
// nothing was recoloured; nor does the game listen for the resize until then.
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
    // The game drew its waiting frame once, before this: a resize makes it
    // redraw, from the recoloured sheet.
    " img.addEventListener('load', () => window.dispatchEvent(new Event('resize')),"
    " {once: true}); img.src = c.toDataURL(); };"
    " im.src = src; } };";

void TintFrame(content::WebContents* contents, content::RenderFrameHost* rfh,
               const GURL& url) {
  const ui::ColorProvider* page = PageColorProvider(contents);
  if (!page || !rfh) {
    return;
  }
  const bool dark = PageDarkScheme(contents).value_or(false);
  const SkColor bg = page->GetColor(ui::kColorSysSurface);
  const SkColor on = page->GetColor(ui::kColorSysOnSurface);
  const SkColor dim = color_utils::AlphaBlend(on, bg, 0.85f);
  // Names ending in "-text" are inks: PageGradientCss() keeps them solid on a
  // gradient, where the page's own shade and its fields, pills and lines
  // become see-through.
  std::string css = base::StrCat(
      {"html.loafer-space{--loafer-page:", Hex(bg), ";--loafer-text:", Hex(on),
       ";--loafer-dim-text:", Hex(dim), ";--loafer-button-text:", Hex(bg),
       ";--loafer-field:", Hex(page->GetColor(ui::kColorSysBase)),
       ";--loafer-pill:", Hex(page->GetColor(ui::kColorSysTonalContainer)),
       ";--loafer-line:", Hex(page->GetColor(ui::kColorSysDivider)),
       // A warning's red, readable on the space: light on a dark one.
       ";--loafer-warn-text:", dark ? "#ffb4ab" : "#b3261e", ";}"});
  PageGradientCss(*page, contents, url, css);
  auto rgb = [](SkColor c) {
    return base::StringPrintf("[%d,%d,%d]", SkColorGetR(c), SkColorGetG(c),
                              SkColorGetB(c));
  };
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
       " const game = () => sprites(", rgb(dim), ");"
       " if (document.readyState === 'complete') game();"
       " else window.addEventListener('load', game, {once: true});"
       " if (!apply()) document.addEventListener('DOMContentLoaded', apply,"
       " {once: true}); })();"});
  rfh->ExecuteJavaScriptInIsolatedWorld(base::UTF8ToUTF16(script),
                                        base::NullCallback(),
                                        ISOLATED_WORLD_ID_CHROME_INTERNAL);
}

// The page's text in Settings' interface font (LOAF-330): the face inline, as
// the page can't load chrome://resources, in a style of its own, emptied for
// the system font. Above the error page's inline font-family on its body;
// controls don't inherit a font, so they're named too. What sets a font of
// its own -- the warnings' monospace details -- keeps it.
void FontFrame(content::RenderFrameHost* rfh) {
  if (!rfh) {
    return;
  }
  std::string css = UiFontFaceCss();
  if (!css.empty()) {
    base::StrAppend(
        &css, {"html:not(#z) body,html:not(#z) button,html:not(#z) input,"
               "html:not(#z) select,html:not(#z) textarea{font-family:",
               UiFontStack(), " !important}"});
  }
  const std::string script = base::StrCat(
      {"(() => { const css = ", base::GetQuotedJSONString(css), ";"
       " const apply = () => { const d = document.documentElement;"
       " if (!d) return false;"
       " let s = document.getElementById('loafer-ui-font');"
       " if (!s) { s = document.createElement('style');"
       " s.id = 'loafer-ui-font'; (document.head || d).appendChild(s); }"
       " s.textContent = css; return true; };"
       " if (!apply()) document.addEventListener('DOMContentLoaded', apply,"
       " {once: true}); })();"});
  rfh->ExecuteJavaScriptInIsolatedWorld(base::UTF8ToUTF16(script),
                                        base::NullCallback(),
                                        ISOLATED_WORLD_ID_CHROME_INTERNAL);
}

// Keeps such a page in its tab's colours: when they change -- the tab moved to
// another space, the space recoloured -- and the tab still shows one, it's
// coloured again in place (LOAF-307). And in Settings' font as it changes
// (LOAF-330).
class ErrorPageColorsWatcher
    : public content::WebContentsObserver,
      public content::WebContentsUserData<ErrorPageColorsWatcher> {
 public:
  ~ErrorPageColorsWatcher() override = default;

  void OnColorProviderChanged() override {
    content::RenderFrameHost* rfh = web_contents()->GetPrimaryMainFrame();
    const GURL& url = rfh->GetLastCommittedURL();
    if (IsTintedErrorPage(rfh, url)) {
      TintFrame(web_contents(), rfh, url);
    }
  }

 private:
  friend class content::WebContentsUserData<ErrorPageColorsWatcher>;
  explicit ErrorPageColorsWatcher(content::WebContents* contents)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<ErrorPageColorsWatcher>(*contents) {
    if (PrefService* local_state = g_browser_process->local_state()) {
      font_prefs_.Init(local_state);
      for (const char* pref : {kUiFontPref, kThemePref}) {
        font_prefs_.Add(pref,
                        base::BindRepeating(&ErrorPageColorsWatcher::OnUiFont,
                                            base::Unretained(this)));
      }
    }
    own_themes_ = OnOwnThemes(base::BindRepeating(
        [](ErrorPageColorsWatcher* self, bool ui_font) {
          if (ui_font) {
            self->OnUiFont();
          }
        },
        // The subscription is ours and goes with us.
        base::Unretained(this)));
  }

  void OnUiFont() {
    content::RenderFrameHost* rfh = web_contents()->GetPrimaryMainFrame();
    if (rfh->IsRenderFrameLive() &&
        IsTintedErrorPage(rfh, rfh->GetLastCommittedURL())) {
      FontFrame(rfh);
    }
  }

  PrefChangeRegistrar font_prefs_;
  base::CallbackListSubscription own_themes_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(ErrorPageColorsWatcher);

}  // namespace

void TintErrorPage(content::NavigationHandle* handle) {
  if (!handle || !handle->IsInPrimaryMainFrame() || !handle->HasCommitted() ||
      handle->IsSameDocument()) {
    return;
  }
  content::RenderFrameHost* rfh = handle->GetRenderFrameHost();
  if (!handle->IsErrorPage() && !IsTintedErrorPage(rfh, handle->GetURL())) {
    return;
  }
  content::WebContents* contents = handle->GetWebContents();
  ErrorPageColorsWatcher::CreateForWebContents(contents);
  // In Settings' font in any window (LOAF-330); in the space's colours in a
  // space's (TintFrame leaves a window without one as it is).
  FontFrame(rfh);
  TintFrame(contents, rfh, handle->GetURL());
}

namespace {

// A CSS linear-gradient(165deg, from, to) across the view's bounds, the
// colours read as it paints: the space's two, 7% darker as a tab's page is,
// or, on a solid space, the view's dialog colour -- so it follows a space
// switch, which repaints it (LOAF-307).
class PageGradientBackground : public views::Background {
 public:
  void Paint(gfx::Canvas* canvas, views::View* view) const override {
    const gfx::RectF r(view->GetLocalBounds());
    const std::optional<std::pair<SkColor, SkColor>> ends = Ends(view->GetWidget());
    if (!ends) {
      if (const ui::ColorProvider* provider = view->GetColorProvider()) {
        canvas->DrawColor(provider->GetColor(ui::kColorDialogBackground));
      }
      return;
    }
    constexpr float kAngle = 165.f * 3.14159265f / 180.f;
    // CSS: the gradient line runs along (sin a, -cos a), as long as the box
    // reaches along it.
    const float dx = std::sin(kAngle), dy = -std::cos(kAngle);
    const float half = (std::fabs(r.width() * dx) + std::fabs(r.height() * dy)) / 2;
    const gfx::PointF c = r.CenterPoint();
    const SkPoint points[] = {{c.x() - dx * half, c.y() - dy * half},
                              {c.x() + dx * half, c.y() + dy * half}};
    const SkColor4f colors[] = {SkColor4f::FromColor(ends->first),
                                SkColor4f::FromColor(ends->second)};
    cc::PaintFlags flags;
    flags.setShader(cc::PaintShader::MakeLinearGradient(points, colors, nullptr, 2,
                                                         SkTileMode::kClamp));
    canvas->DrawRect(r, flags);
  }

  void OnViewThemeChanged(views::View* view) override { view->SchedulePaint(); }

 private:
  static std::optional<std::pair<SkColor, SkColor>> Ends(views::Widget* widget) {
    if (!widget || !widget->GetNativeWindow()) {
      return std::nullopt;
    }
    BrowserView* view =
        BrowserView::GetBrowserViewForNativeWindow(widget->GetNativeWindow());
    if (!view || !view->browser()) {
      return std::nullopt;
    }
    SpacesService* spaces =
        SpacesServiceFactory::GetForProfile(view->browser()->GetProfile());
    const auto colors =
        spaces ? spaces->WindowColors(view->browser()->GetSessionID().id()) : std::nullopt;
    if (!colors || !colors->second) {
      return std::nullopt;
    }
    auto shade = [](SkColor c) { return color_utils::AlphaBlend(SK_ColorBLACK, c, 0.07f); };
    return std::make_pair(shade(colors->first), shade(*colors->second));
  }
};

}  // namespace

std::unique_ptr<views::Background> TabPageGradientBackground(views::Widget* widget) {
  return std::make_unique<PageGradientBackground>();
}

}  // namespace loafer::shell
