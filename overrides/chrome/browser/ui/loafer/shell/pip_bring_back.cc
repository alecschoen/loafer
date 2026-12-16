#include "chrome/browser/ui/loafer/shell/pip_bring_back.h"

#include <string>

#include "base/functional/callback_helpers.h"
#include "base/json/json_writer.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/values.h"
#include "chrome/browser/ui/loafer/shell/lucide_icons.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "ui/gfx/color_utils.h"

namespace loafer {

namespace {

std::string Hex(SkColor c) {
  return base::StringPrintf("#%02x%02x%02x", SkColorGetR(c), SkColorGetG(c),
                            SkColorGetB(c));
}

// Run in Loafer's isolated world, in every frame: |C| is the pill's colours
// and Lucide's picture-in-picture paths. The world's globals are its own, so
// |__loaferPipBack| -- the pill this frame has up -- is out of the page's
// reach, as the closed shadow root keeps its insides.
constexpr char kShow[] = R"JS((() => {
  const C = $COLOURS;
  const out = document.pictureInPictureElement;
  const up = window.__loaferPipBack;
  if (up && up.target === out) { up.paint(C); return; }
  if (up) up.remove();
  if (!out) return;
  const host = document.createElement('loafer-pip-back');
  const set = (k, v) => host.style.setProperty(k, v, 'important');
  for (const [k, v] of [['all', 'initial'], ['z-index', '2147483647'],
      ['display', 'flex'], ['align-items', 'center'],
      ['justify-content', 'center'], ['pointer-events', 'none'],
      ['margin', '0'], ['padding', '0'], ['border', '0'],
      ['overflow', 'hidden']]) set(k, v);
  const root = host.attachShadow({mode: 'closed'});
  const sheet = new CSSStyleSheet();
  root.adoptedStyleSheets = [sheet];
  const b = document.createElement('button');
  b.type = 'button';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of C.paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  const label = document.createElement('span');
  label.textContent = 'Bring it back';
  b.append(svg, label);
  root.append(b);
  const paint = c => sheet.replaceSync(`
    button { all: initial; pointer-events: auto; box-sizing: border-box;
      display: flex; align-items: center; gap: 8px; height: 36px;
      padding: 0 16px; border-radius: 18px; cursor: pointer;
      background: ${c.background}; color: ${c.text};
      font: 600 14px system-ui, sans-serif; white-space: nowrap;
      box-shadow: 0 2px 10px rgb(0 0 0 / .3); }
    button:hover { background: ${c.hover}; }
    button:focus-visible { outline: 2px solid ${c.text}; outline-offset: 2px; }
    svg { width: 16px; height: 16px; flex: none; fill: none;
      stroke: currentColor; stroke-width: 2; stroke-linecap: round;
      stroke-linejoin: round; }`);
  paint(C);
  // The page never hears of it: not a click on the player beneath.
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup',
      'click', 'dblclick', 'contextmenu']) {
    b.addEventListener(t, e => e.stopPropagation());
  }
  b.addEventListener('click', () => {
    document.exitPictureInPicture().catch(() => {});
  });
  // Anchored to the video's box (CSS anchor positioning): the browser
  // keeps it there itself, scrolling on the compositor included, so it moves
  // with the page in the same frame. Placed by script it trailed a frame or
  // more behind every scroll. The name goes on the video, as it was put back
  // when the pill goes.
  const NAME = '--loafer-pip-back';
  const was = [out.style.getPropertyValue('anchor-name'),
               out.style.getPropertyPriority('anchor-name')];
  const name = () => {
    if (out.style.getPropertyValue('anchor-name') !== NAME) {
      out.style.setProperty('anchor-name', NAME, 'important');
    }
  };
  const anchored = () => {
    for (const [k, v] of [['position', 'absolute'], ['position-anchor', NAME],
        ['left', 'anchor(left)'], ['top', 'anchor(top)'],
        ['width', 'anchor-size(width)'], ['height', 'anchor-size(height)'],
        ['position-visibility', 'anchors-visible']]) set(k, v);
  };
  // Where a page's layout makes the video no anchor for it -- CSS allows one
  // only through some containing blocks; Chromium took every player layout
  // tried, absolute and fixed boxes included -- it is placed by script
  // instead, fixed to the window and moved each frame: never misplaced, only
  // behind.
  let frame = 0, following = false;
  const follow = () => {
    const r = out.getBoundingClientRect();
    set('left', `${r.left}px`);
    set('top', `${r.top}px`);
    set('width', `${r.width}px`);
    set('height', `${r.height}px`);
    set('visibility', r.width >= 1 && r.height >= 1 ? 'visible' : 'hidden');
    frame = requestAnimationFrame(follow);
  };
  const off = (a, b) => Math.abs(a.left - b.left) > 2 ||
      Math.abs(a.top - b.top) > 2 || Math.abs(a.width - b.width) > 2 ||
      Math.abs(a.height - b.height) > 2;
  const watcher = new MutationObserver(name);
  let check = 0;
  const remove = () => {
    cancelAnimationFrame(frame);
    clearInterval(check);
    watcher.disconnect();
    out.removeEventListener('leavepictureinpicture', remove);
    host.remove();
    if (was[0]) out.style.setProperty('anchor-name', was[0], was[1]);
    else out.style.removeProperty('anchor-name');
    if (window.__loaferPipBack === self) delete window.__loaferPipBack;
  };
  const self = {target: out, paint, remove};
  window.__loaferPipBack = self;
  out.addEventListener('leavepictureinpicture', remove);
  // Still out, and still on the box: a page that rewrites the video's style
  // gets the name back; an anchor CSS won't take moves it to the script.
  const verify = () => {
    if (document.pictureInPictureElement !== out) { remove(); return; }
    if (!following && host.isConnected &&
        off(host.getBoundingClientRect(), out.getBoundingClientRect())) {
      following = true;
      set('position', 'fixed');
      host.style.removeProperty('position-anchor');
      host.style.removeProperty('position-visibility');
      follow();
    }
  };
  name();
  anchored();
  watcher.observe(out, {attributes: true, attributeFilter: ['style']});
  (document.body || document.documentElement).append(host);
  verify();
  check = setInterval(verify, 500);
})())JS";

constexpr char kColours[] = "$COLOURS";

constexpr char kHide[] = "window.__loaferPipBack?.remove()";

void RunInFrames(content::WebContents* contents, const std::string& script) {
  if (!contents) {
    return;
  }
  const std::u16string js = base::UTF8ToUTF16(script);
  contents->ForEachRenderFrameHost([&js](content::RenderFrameHost* rfh) {
    if (rfh->IsRenderFrameLive() && rfh->IsActive()) {
      rfh->ExecuteJavaScriptInIsolatedWorld(js, base::NullCallback(),
                                            ISOLATED_WORLD_ID_CHROME_INTERNAL);
    }
  });
}

}  // namespace

void ShowPipBringBack(content::WebContents* contents,
                      SkColor background,
                      SkColor text) {
  base::DictValue c;
  c.Set("background", Hex(background));
  c.Set("text", Hex(text));
  // A touch towards the text under the pointer.
  c.Set("hover", Hex(color_utils::AlphaBlend(text, background, 0.14f)));
  base::ListValue paths;
  for (const char* d : lucide::kPictureInPicture) {
    paths.Append(d);
  }
  c.Set("paths", std::move(paths));
  std::string script(kShow);
  script.replace(script.find(kColours), sizeof(kColours) - 1,
                 base::WriteJson(c).value_or("{}"));
  RunInFrames(contents, script);
}

void HidePipBringBack(content::WebContents* contents) {
  RunInFrames(contents, kHide);
}

}  // namespace loafer
