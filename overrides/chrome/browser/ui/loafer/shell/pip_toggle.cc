#include "chrome/browser/ui/loafer/shell/pip_toggle.h"

#include <string>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/values.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/picture_in_picture/picture_in_picture_window_manager.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/lucide_icons.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/prefs/pref_service.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/media_session.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/color_utils.h"
#include "url/url_constants.h"

namespace loafer {

namespace {

std::string Hex(SkColor c) {
  return base::StringPrintf("#%02x%02x%02x", SkColorGetR(c), SkColorGetG(c),
                            SkColorGetB(c));
}

// Run in Loafer's isolated world, in a frame: |C| is the tooltip, the
// space's colours for the hover and Lucide's picture-in-picture-2. Again in
// a frame that has it, it only takes the new |C| -- a key rebound, the tab
// in another space.
constexpr char kToggle[] = R"JS((() => {
  const C = $CONFIG;
  const up = window.__loaferPipToggle;
  if (up) { up.update(C); return; }
  if (!document.pictureInPictureEnabled) return;
  const NAME = '--loafer-pip-toggle';
  const host = document.createElement('loafer-pip-toggle');
  const set = (k, v) => host.style.setProperty(k, v, 'important');
  for (const [k, v] of [['all', 'initial'], ['position', 'absolute'],
      ['z-index', '2147483647'], ['width', '36px'], ['height', '36px'],
      ['margin', '0'], ['padding', '0'], ['border', '0'], ['display', 'none'],
      ['position-anchor', NAME], ['top', 'calc(anchor(top) + 10px)'],
      ['left', 'calc(anchor(right) - 46px)'],
      ['position-visibility', 'anchors-visible']]) set(k, v);
  const root = host.attachShadow({mode: 'closed'});
  const sheet = new CSSStyleSheet();
  root.adoptedStyleSheets = [sheet];
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-label', 'Picture in picture');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of C.paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  b.append(svg);
  root.append(b);
  // Dark glass over the video; the space's colour under the pointer.
  const update = c => {
    b.title = c.label;
    sheet.replaceSync(`
      button { all: initial; box-sizing: border-box; display: grid;
        place-items: center; width: 36px; height: 36px; border-radius: 50%;
        cursor: pointer; color: #fff; background: rgb(28 28 30 / .72);
        backdrop-filter: blur(8px); box-shadow: 0 1px 6px rgb(0 0 0 / .3); }
      button:hover { background: ${c.space}; color: ${c.text}; }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      svg { width: 18px; height: 18px; fill: none; stroke: currentColor;
        stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }`);
  };
  update(C);
  // The page never hears of it: not a click on the player beneath.
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup',
      'click', 'dblclick', 'contextmenu']) {
    b.addEventListener(t, e => e.stopPropagation());
  }
  // The video it's on carries the anchor's name while it shows, as it had
  // before when it goes.
  let on = null, was = null, fixed = false;
  const release = () => {
    if (!on) return;
    if (was[0]) on.style.setProperty('anchor-name', was[0], was[1]);
    else on.style.removeProperty('anchor-name');
    on = null;
  };
  const hide = () => { set('display', 'none'); release(); };
  // Where on the video (LOAF-425): the top right corner, or -- one of the
  // player's own buttons there, as Plex's fullscreen is -- the first spot
  // down the right edge with none. Chosen once, as the pointer comes onto
  // the video, then pinned there: a scroll never moves it (Alec, 2026-11-02:
  // it hopped down the edge as YouTube's top bar slid over the video). What
  // of the page's own lies over the pinned spot hides it instead, as the
  // video beneath is hidden: drawn in its own layer above everything, it
  // showed through that bar. One thing moves it: a button of the player's
  // turning up on the pinned spot later -- players fade theirs in as the
  // pointer arrives, some only taking the pointer once shown.
  const SIZE = 36, INSET = 10, GAP = 6, STEP = 44;
  const ROLES = /^(button|link|slider|menuitem|menuitemcheckbox|menuitemradio|checkbox|switch|tab|combobox|option|spinbutton|textbox|searchbox)$/;
  // The player: the video's highest ancestor not much bigger than it.
  const playerOf = v => {
    const r = v.getBoundingClientRect(), area = r.width * r.height;
    let p = v;
    for (let e = v.parentElement; e && e !== document.body &&
         e !== document.documentElement; e = e.parentElement) {
      const b = e.getBoundingClientRect();
      if (b.width * b.height > area * 1.6) break;
      p = e;
    }
    return p;
  };
  // Something to click: a control, or what the site gives a pointing hand
  // -- where it sets it, not where it's inherited. A layer over half the
  // video or more is the player's own (click to pause, show the controls),
  // not a control.
  const control = (e, player, big) => {
    for (let x = e; x; x = x.parentElement) {
      const b = x.getBoundingClientRect();
      if (b.width * b.height >= big) return false;
      const t = x.tagName;
      if (t === 'BUTTON' || t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' ||
          t === 'SUMMARY' || (t === 'A' && x.hasAttribute('href')) ||
          ROLES.test(x.getAttribute('role') || '')) {
        return true;
      }
      if (getComputedStyle(x).cursor === 'pointer' &&
          (!x.parentElement || getComputedStyle(x.parentElement).cursor !== 'pointer')) {
        return true;
      }
      if (x === player) return false;
    }
    return false;
  };
  // What lies over the video at a spot -- its corners, a little out, and
  // its middle: 'control', one of the player's buttons; 'covered', the
  // page's own over it, or off the window; else 'free'. Down to the video,
  // or to the player's own box: the video itself may take no pointer.
  const at = (v, player, x, y) => {
    const r = v.getBoundingClientRect(), big = r.width * r.height / 2;
    let covered = false;
    for (const [px, py] of [[x - GAP, y - GAP], [x + SIZE + GAP, y - GAP],
        [x - GAP, y + SIZE + GAP], [x + SIZE + GAP, y + SIZE + GAP],
        [x + SIZE / 2, y + SIZE / 2]]) {
      let reached = false;
      for (const e of document.elementsFromPoint(px, py)) {
        if (e === host) continue;
        if (e === v || e.contains(player)) { reached = true; break; }
        if (!player.contains(e)) break;
        if (control(e, player, big)) return 'control';
      }
      if (!reached) covered = true;
    }
    return covered ? 'covered' : 'free';
  };
  // Spot i: i steps down the right edge from the top right corner.
  const offset = i => INSET + i * STEP;
  // The first spot from |from| with none of the player's buttons on it --
  // covered by the page is fine, it shows once uncovered; null if none.
  const pick = (v, player, from) => {
    const r = v.getBoundingClientRect();
    for (let i = from; offset(i) <= r.height - INSET - SIZE; i++) {
      if (at(v, player, r.right - INSET - SIZE, r.top + offset(i)) !== 'control') return i;
    }
    return null;
  };
  // Pinned: the video, its size, and the spot.
  let pinned = null, size = '', spot = null;
  const show = v => {
    const player = playerOf(v);
    let r = v.getBoundingClientRect();
    const sz = `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (v !== pinned || sz !== size) {
      pinned = v; size = sz;
      spot = pick(v, player, 0);
    }
    if (spot === null) { hide(); return; }
    let here = at(v, player, r.right - INSET - SIZE, r.top + offset(spot));
    if (here === 'control') {
      spot = pick(v, player, spot + 1);
      if (spot === null) { hide(); return; }
      here = at(v, player, r.right - INSET - SIZE, r.top + offset(spot));
    }
    if (here !== 'free') { hide(); return; }
    if (on !== v) {
      release();
      on = v;
      was = [v.style.getPropertyValue('anchor-name'),
             v.style.getPropertyPriority('anchor-name')];
      v.style.setProperty('anchor-name', NAME, 'important');
    }
    const off = offset(spot);
    if (!fixed) set('top', `calc(anchor(top) + ${off}px)`);
    set('display', 'block');
    // Where CSS won't anchor to it (LOAF-389's guard): placed on its edge
    // from where it is now, fixed to the window.
    r = v.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (fixed || Math.abs(h.top - (r.top + off)) > 2 ||
        Math.abs(h.right - (r.right - INSET)) > 2) {
      fixed = true;
      set('position', 'fixed');
      set('top', `${r.top + off}px`);
      set('left', `${r.right - INSET - SIZE}px`);
    }
  };
  b.addEventListener('click', () => {
    const v = on;
    hide();
    v?.requestPictureInPicture().catch(() => {});
  });
  // A video under the pointer: at least 200 px wide, with something loaded,
  // not out already, and allowed out by its page.
  const under = (x, y) => {
    let best = null;
    for (const v of document.getElementsByTagName('video')) {
      const r = v.getBoundingClientRect();
      if (r.width < 200 || r.height < 80 || x < r.left || x > r.right ||
          y < r.top || y > r.bottom || v.readyState === 0 ||
          v.disablePictureInPicture || document.pictureInPictureElement === v) {
        continue;
      }
      best = v;  // the last in the page, drawn over the others
    }
    return best;
  };
  let x = -1, y = -1, frame = 0;
  const look = () => {
    frame = 0;
    const v = under(x, y);
    // Off the video: unpinned, chosen afresh when the pointer comes back.
    if (v) show(v); else { hide(); pinned = null; }
  };
  document.addEventListener('pointermove', e => {
    x = e.clientX; y = e.clientY;
    if (!frame) frame = requestAnimationFrame(look);
  }, {capture: true, passive: true});
  // Scrolled under a still pointer: the video moves, a sticky bar may come
  // over it.
  document.addEventListener('scroll', () => {
    if (x >= 0 && !frame) frame = requestAnimationFrame(look);
  }, {capture: true, passive: true});
  document.documentElement.addEventListener('pointerleave', () => { hide(); pinned = null; });
  document.addEventListener('enterpictureinpicture', hide, true);
  window.__loaferPipToggle = {update};
  (document.body || document.documentElement).append(host);
})())JS";

constexpr char kConfig[] = "$CONFIG";

class PipToggleWatcher : public content::WebContentsObserver,
                         public content::WebContentsUserData<PipToggleWatcher> {
 public:
  ~PipToggleWatcher() override = default;

  // content::WebContentsObserver:
  void DOMContentLoaded(content::RenderFrameHost* rfh) override {
    Run(rfh, Script());
  }
  // Shown again: the space's colours and the key as they are now.
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility == content::Visibility::VISIBLE) {
      Refresh();
    }
  }

 private:
  friend class content::WebContentsUserData<PipToggleWatcher>;

  explicit PipToggleWatcher(content::WebContents* contents)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<PipToggleWatcher>(*contents) {
    if (PrefService* local_state = g_browser_process->local_state()) {
      keys_.Init(local_state);
      keys_.Add(shortcuts::kPrefName,
                base::BindRepeating(&PipToggleWatcher::Refresh,
                                    base::Unretained(this)));
    }
  }

  // Frames that already have it take the new tooltip and colours.
  void Refresh() {
    const std::string script = Script();
    web_contents()->ForEachRenderFrameHost(
        [this, &script](content::RenderFrameHost* rfh) { Run(rfh, script); });
  }

  // Pages only: not Loafer's or Chromium's own.
  void Run(content::RenderFrameHost* rfh, const std::string& script) {
    const GURL& url = rfh->GetLastCommittedURL();
    if (!rfh->IsRenderFrameLive() || !rfh->IsActive() ||
        !(url.SchemeIsHTTPOrHTTPS() || url.SchemeIsFile())) {
      return;
    }
    rfh->ExecuteJavaScriptInIsolatedWorld(base::UTF8ToUTF16(script),
                                          base::NullCallback(),
                                          ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  std::string Script() {
    base::DictValue c;
    const std::u16string key =
        shortcuts::ShortcutText(IDC_LOAFER_PICTURE_IN_PICTURE);
    c.Set("label", key.empty() ? std::string("Picture in picture")
                               : "Picture in picture (" +
                                     base::UTF16ToUTF8(key) + ")");
    // The tab's space, or Loafer's navy where it has none.
    SkColor space = SkColorSetRGB(0x1e, 0x2b, 0x4a);
    std::string text_mode = "auto";
    Profile* profile =
        Profile::FromBrowserContext(web_contents()->GetBrowserContext());
    if (SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile)) {
      if (const Space* s = spaces->GetSpace(spaces->GetTabSpace(web_contents()))) {
        int rgb = 0;
        const SpaceLook shown = SpacesService::ShownLook(*s);
        if (shown.color.size() == 7 && shown.color[0] == '#' &&
            base::HexStringToInt(shown.color.substr(1), &rgb)) {
          space = SkColorSetRGB((rgb >> 16) & 0xff, (rgb >> 8) & 0xff,
                                rgb & 0xff);
        }
        text_mode = shown.text;
      }
    }
    const ThemeLook* look = FindThemeLook(text_mode);
    const std::string_view mode = TextMode(text_mode);
    const bool dark_text =
        look && !look->own_colors
            ? look->dark_text
            : mode == "dark" ||
                  (mode == "auto" && !color_utils::IsDark(space));
    c.Set("space", Hex(space));
    c.Set("text", dark_text ? "#1d1d1f" : "#ffffff");
    base::ListValue paths;
    for (const char* d : lucide::kPictureInPicture2) {
      paths.Append(d);
    }
    c.Set("paths", std::move(paths));
    std::string script(kToggle);
    script.replace(script.find(kConfig), sizeof(kConfig) - 1,
                   base::WriteJson(c).value_or("{}"));
    return script;
  }

  PrefChangeRegistrar keys_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(PipToggleWatcher);

}  // namespace

void WatchPipToggle(content::WebContents* contents) {
  if (contents) {
    PipToggleWatcher::CreateForWebContents(contents);
  }
}

void TogglePictureInPicture(BrowserWindowInterface* window) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  tabs::TabInterface* tab = model ? model->GetActiveTab() : nullptr;
  content::WebContents* contents = tab ? tab->GetContents() : nullptr;
  if (!contents) {
    return;
  }
  // Out, and this tab's: back in, as its own "back" does. There is only
  // ever one.
  PictureInPictureWindowManager* manager =
      PictureInPictureWindowManager::GetInstance();
  if (manager->IsInPictureInPicture() &&
      manager->GetWebContents() == contents) {
    manager->ExitPictureInPicture();
    return;
  }
  // Out through its media session, the sidebar player's way (LOAF-206):
  // the video it plays. Not the automatic kind, so showing its tab again
  // leaves it out.
  content::MediaSession::Get(contents)->EnterPictureInPicture();
}

}  // namespace loafer
