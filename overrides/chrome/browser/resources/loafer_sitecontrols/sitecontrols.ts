// Loafer site controls (LOAF-13): the active tab's connection, the
// permissions it has used, and its cookies and site data. What is shown and
// what a change does come from Chromium's page info presenter; this page
// only draws it, in the space's own look. Below it, the extensions (LOAF-87),
// in place of the hidden toolbar's: run one, pin it to the search bar.
import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './loafer_sitecontrols.mojom-webui.js';
import type {Adblock, Extension, Permission, SiteInfo} from './loafer_sitecontrols.mojom-webui.js';
import {getFaviconForPageURL} from '//resources/js/icon.js';
// The motion timings and switches (LOAF-331); on import it marks the page
// html.no-motion under --loafer-no-animations.
import {motion, MOTION_FAST, motionOn} from '//resources/js/loafer_motion.js';
import {accentShades, onPixel, setOwnThemes, spacePattern, wearTheme} from '//resources/js/loafer_space_colors.js';
import {lucideIcon} from './lucide_icons.js';

const factory = PageHandlerFactory.getRemote();
const callbackRouter = new PageCallbackRouter();
const handler = new PageHandlerRemote();
factory.createPageHandler(
    callbackRouter.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver());

// ---------------------------------------------------------------------------
// Line icons, Lucide's (lucide_icons.ts, generated -- CONTRIBUTING.md,
// "Icons are Lucide's, first"), drawn like the sidebar's: 24px, the text
// colour. A place's or permission's name for its icon, and the Lucide icon it
// is (LOAF-294); a permission not named here is drawn as `other`.
// ---------------------------------------------------------------------------
const ICON_NAMES: Record<string, string> = {
  lock: 'lock',
  alert: 'triangle-alert',
  chevron: 'chevron-right',
  camera: 'video',
  mic: 'mic',
  location: 'map-pin',
  notifications: 'bell',
  popups: 'app-window',
  sound: 'volume-2',
  other: 'shield',
  cookie: 'cookie',
  external: 'square-arrow-out-up-right',
  pin: 'pin',
  dns: 'circle-alert',
};

function icon(name: string): SVGSVGElement {
  return lucideIcon(ICON_NAMES[name] ?? ICON_NAMES['other']!);
}

function setIcon(el: HTMLElement, name: string) {
  el.replaceChildren(icon(name));
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const sitePart = $('#site-part');
const fav = $('#fav');
const host = $('#host');
const conn = $<HTMLButtonElement>('#conn');
const connText = $('#conn-text');
const insecureNote = $('#insecure-note');
const reset = $('#reset');
const perms = $('#perms');
const noPerms = $('#no-perms');
const reload = $('#reload');
const cookieCount = $('#cookie-count');
const clear = $('#clear');
const keep = $('#keep');
const thirdParty = $<HTMLButtonElement>('#third-party');
const thirdPartySub = $('#third-party-sub');
const settings = $('#settings');
const adblock = $('#adblock');
const abRow = $<HTMLButtonElement>('#ab-row');
const abBox = $('#ab-box');
const abListHead = $<HTMLButtonElement>('#ab-list-head');
const abLeave = $('#ab-leave');
const abRecognise = $('#ab-recognise');
const abList = $('#ab-list');

setIcon($('#cookie-icon'), 'cookie');
setIcon($('#keep-icon'), 'pin');
setIcon($('#third-party-icon'), 'cookie');
setIcon($('#settings-icon'), 'external');
setIcon($('#ab-icon'), 'other');
setIcon($('#ab-more'), 'chevron');
setIcon($('#ab-list-more'), 'chevron');

const CHOICES: Record<string, string> = {allow: 'Allow', ask: 'Ask', block: 'Block'};
// The permission whose choices are open, by its type; one at a time.
let openType = -1;
let info: SiteInfo|null = null;

// A choice made in a row of choices -- a permission's, an extension's site
// access -- slides its pill from the old choice to the new (LOAF-340), as the
// switches slide their knobs (sitecontrols.css). Each change draws the rows
// again, so the old pill's place is taken before and the slide is played on
// the new rows, by the group's key. The page may be told twice of one change:
// a pill still on its way carries on from where it has got to, and as faded
// in as it was. Under reduced motion the pill fades in where it lands; under
// --loafer-no-animations nothing moves.
interface PillPlace {
  rect: DOMRect;
  opacity: number;
  moving: boolean;  // a pill was on its way
}

function pillPlaces(): Map<string, PillPlace> {
  const places = new Map<string, PillPlace>();
  if (motionOn()) {
    for (const seg of document.querySelectorAll<HTMLElement>('.seg[data-key]')) {
      const moving = seg.querySelector<HTMLElement>(':scope > .seg-pill');
      const at = moving ?? seg.querySelector<HTMLElement>(':scope > button.on');
      // One not on screen (the ad blocker's, folded) has no place to slide
      // from: opened, its pill is simply there.
      if (at && at.getClientRects().length) {
        places.set(seg.dataset['key']!, {
          rect: at.getBoundingClientRect(),
          opacity: moving ? Number(getComputedStyle(moving).opacity) : 1,
          moving: !!moving,
        });
      }
    }
  }
  return places;
}

function slidePills(before: Map<string, PillPlace>) {
  for (const [key, {rect: was, opacity, moving}] of before) {
    const seg = document.querySelector<HTMLElement>(`.seg[data-key="${CSS.escape(key)}"]`);
    const on = seg?.querySelector<HTMLElement>(':scope > button.on');
    if (!seg || !on) {
      continue;
    }
    const now = on.getBoundingClientRect();
    if (Math.abs(now.left - was.left) < 1 && !(moving && opacity < 1)) {
      continue;
    }
    const box = seg.getBoundingClientRect();
    const pill = document.createElement('span');
    pill.className = 'seg-pill';
    pill.style.left = `${now.left - box.left - seg.clientLeft}px`;
    pill.style.top = `${now.top - box.top - seg.clientTop}px`;
    pill.style.width = `${now.width}px`;
    pill.style.height = `${now.height}px`;
    seg.prepend(pill);
    on.classList.add('sliding');
    // A fresh choice fades in from nothing under reduced motion; one carried
    // on, from where its fade had got to.
    const from = moving ? opacity : 0;
    motion(pill, [
      {transform: `translateX(${was.left - now.left}px)`, width: `${was.width}px`, opacity},
      {transform: 'none', width: `${now.width}px`, opacity: 1},
    ], MOTION_FAST, {reduced: [{opacity: from}, {opacity: 1}]}).then(() => {
      pill.remove();
      on.classList.remove('sliding');
    });
  }
}

function permissionRow(perm: Permission): HTMLElement[] {
  const row = document.createElement('button');
  row.className = 'item';
  row.dataset['type'] = String(perm.type);
  const ico = document.createElement('span');
  ico.className = 'ico';
  ico.appendChild(icon(perm.icon));
  const label = document.createElement('span');
  label.className = 'grow';
  label.textContent = perm.label;
  const state = document.createElement('span');
  state.className = 'state';
  state.textContent = perm.state;
  row.append(ico, label, state);
  if (!perm.options.length) {
    // Changed in site settings only (location's own kind of setting, or one
    // set by policy): the row says where it stands and opens nothing.
    row.classList.add('static');
    row.disabled = true;
    return [row];
  }
  const open = openType === perm.type;
  row.setAttribute('aria-expanded', String(open));
  row.addEventListener('click', () => {
    openType = openType === perm.type ? -1 : perm.type;
    render();
  });
  if (!open) {
    return [row];
  }
  const seg = document.createElement('div');
  seg.className = 'seg';
  seg.dataset['key'] = `perm-${perm.type}`;
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', perm.label);
  for (const value of perm.options) {
    const b = document.createElement('button');
    b.textContent = CHOICES[value] || value;
    b.dataset['value'] = value;
    b.classList.toggle('on', perm.current === value);
    b.setAttribute('aria-pressed', String(perm.current === value));
    b.addEventListener('click', () => handler.setPermission(perm.type, value));
    seg.appendChild(b);
  }
  return [row, seg];
}

// --- ads and trackers (LOAF-381, option D) -----------------------------------
// Folded, one row: what's blocked and how many on this page. Open, this
// site's choice and what was blocked, by host. With Settings' switch off, the
// row says so and opens Settings there instead.
let abOpen = false;
let abListOpen = true;
// Hosts shown before "and N more".
const AB_HOSTS = 8;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function onPage(n: number): string {
  return n ? `${n} on this page` : 'None on this page';
}

function renderAdblock(a: Adblock|null|undefined) {
  adblock.hidden = !a;
  if (!a) {
    return;
  }
  adblock.classList.toggle('off', !a.enabled || a.level === 'allow_both');
  const title = $('#ab-title');
  const sub = $('#ab-sub');
  const total = a.ads + a.trackers;
  if (!a.enabled) {
    title.textContent = 'Ads and trackers allowed';
    sub.textContent = 'Blocking is off in Settings';
  } else if (a.level === 'allow_both') {
    title.textContent = 'Ads and trackers allowed';
    sub.textContent = 'Allowed on this site';
  } else if (a.level === 'allow_ads') {
    title.textContent = 'Trackers blocked';
    sub.textContent = `${onPage(a.trackers)} · ads allowed`;
  } else {
    title.textContent = 'Ads and trackers blocked';
    sub.textContent = abOpen && total ?
        `${plural(a.ads, 'ad', 'ads')} · ${plural(a.trackers, 'tracker', 'trackers')} on this page` :
        onPage(total);
  }
  // Switched off, the row is the way to the switch: it opens nothing here.
  abRow.setAttribute('aria-expanded', String(a.enabled && abOpen));
  abBox.hidden = !(a.enabled && abOpen);
  for (const b of $('#ab-seg').querySelectorAll<HTMLButtonElement>('button')) {
    const on = b.dataset['value'] === a.level;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  }
  // LOAF-396: only while the site's ads are blocked is anything hidden.
  abLeave.hidden = a.level !== 'block_both';
  abLeave.setAttribute('aria-checked', String(a.leaveOwnBoxes));
  // LOAF-629. With the blocker off its box stays shut, so the switch goes
  // under the row.
  abRecognise.hidden = !a.recogniseEnabled;
  abRecognise.setAttribute('aria-checked', String(a.recogniseHere));
  const before = a.enabled ? abLeave : abRow;
  if (before.nextElementSibling !== abRecognise) {
    before.after(abRecognise);
  }
  abListHead.hidden = a.hosts.length === 0;
  abListHead.setAttribute('aria-expanded', String(abListOpen));
  abList.hidden = !abListOpen || a.hosts.length === 0;
  const rows = a.hosts.slice(0, AB_HOSTS).map(h => {
    const r = document.createElement('div');
    r.className = 'ab-host';
    const name = document.createElement('span');
    name.className = 'grow';
    name.textContent = h.host;
    name.title = h.host;
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = `${h.kind} · ${h.count}`;
    r.append(name, kind);
    return r;
  });
  if (a.hosts.length > AB_HOSTS) {
    const more = document.createElement('div');
    more.className = 'ab-more';
    more.textContent = `and ${plural(a.hosts.length - AB_HOSTS, 'more site', 'more sites')}`;
    rows.push(more);
  }
  abList.replaceChildren(...rows);
}

abRow.addEventListener('click', () => {
  if (info?.adblock && !info.adblock.enabled) {
    handler.openAdblockSettings();
    return;
  }
  abOpen = !abOpen;
  render();
});
abListHead.addEventListener('click', () => {
  abListOpen = !abListOpen;
  render();
});
for (const b of $('#ab-seg').querySelectorAll<HTMLButtonElement>('button')) {
  b.addEventListener('click', () => {
    if (info?.adblock && b.dataset['value'] !== info.adblock.level) {
      handler.setAdblockLevel(b.dataset['value']!);
    }
  });
}

abLeave.addEventListener('click', () => {
  if (info?.adblock) {
    handler.setLeaveOwnBoxes(!info.adblock.leaveOwnBoxes);
  }
});

abRecognise.addEventListener('click', () => {
  if (info?.adblock) {
    handler.setRecogniseHere(!info.adblock.recogniseHere);
  }
});

// Names secure DNS couldn't find (LOAF-412).
function renderDns(names: string[]) {
  $('#dns').hidden = !names.length;
  setIcon($('#dns-icon'), 'dns');
  $('#dns-names').replaceChildren(...names.map(name => {
    const line = document.createElement('div');
    line.className = 'dns-name';
    line.dataset['name'] = name;
    const n = document.createElement('span');
    n.className = 'grow';
    n.textContent = name;
    const b = document.createElement('button');
    b.className = 'dns-use';
    b.textContent = 'Use normal DNS for it';
    b.addEventListener('click', () => handler.useNormalDns(name));
    line.append(n, b);
    return line;
  }));
}

function render() {
  const i = info;
  if (!i) {
    return;
  }
  // A web page's part; with none (an empty window, a new tab, a Loafer
  // page), only the extensions.
  sitePart.hidden = !i.hasPage;
  host.textContent = i.host;
  host.parentElement!.classList.toggle('site-name', /^https?:/.test(i.pageUrl));
  fav.style.backgroundImage = i.pageUrl ? getFaviconForPageURL(i.pageUrl, false, '', 32) : '';

  conn.classList.toggle('insecure', !i.secure);
  setIcon($('#conn-icon'), i.secure ? 'lock' : 'alert');
  connText.textContent = i.securitySummary;
  $('#conn-more').replaceChildren(...(i.hasCertificate ? [icon('chevron')] : []));
  conn.disabled = !i.hasCertificate;
  conn.classList.toggle('static', !i.hasCertificate);
  insecureNote.hidden = i.secure;

  reset.hidden = !i.canReset;
  renderDns(i.dnsFailed);
  const pills = pillPlaces();
  renderAdblock(i.adblock);
  perms.replaceChildren(...i.permissions.flatMap(permissionRow));
  slidePills(pills);
  noPerms.hidden = i.permissions.length > 0;
  reload.hidden = !i.needsReload;

  cookieCount.textContent = i.cookieSites > 0 ?
      (i.cookieSites === 1 ? 'Used by 1 site' : `Used by ${i.cookieSites} sites`) :
      'None';
  clear.hidden = i.cookieSites <= 0;
  // Only while Loafer clears cookies and site data on quit (LOAF-69).
  keep.hidden = !i.clearOnQuit;
  keep.setAttribute('aria-checked', String(i.kept));
  // Third-party cookies (LOAF-199): on means allowed on this site.
  thirdParty.hidden = !i.thirdParty;
  thirdParty.setAttribute('aria-checked', String(i.thirdParty === 'allowed'));
  const lockedBy: Record<string, string> = {
    policy: 'Set by your administrator', extension: 'Set by an extension', setting: 'Set in site settings',
  };
  const locked = lockedBy[i.thirdPartyLockedBy];
  thirdParty.disabled = !!locked;
  thirdPartySub.textContent = locked ? locked :
      i.thirdParty === 'allowed' ? 'Allowed on this site' :
      i.blockedSites > 0 ? (i.blockedSites === 1 ? 'Blocked: 1 site on this page' : `Blocked: ${i.blockedSites} sites on this page`) :
      'Blocked';
}

// ---------------------------------------------------------------------------
// Extensions (LOAF-87)
// ---------------------------------------------------------------------------
const exts = $('#exts');
const noExts = $('#no-exts');
let extList: Extension[] = [];

// Site access (LOAF-94), in Chrome's words: what it may do on this site.
const ACCESS_STATE: Record<string, string> = {
  none: 'No access needed',
  on_click: 'Ask on every visit',
  on_site: 'Always on this site',
  all_sites: 'Always on all sites',
};
const ACCESS_CHOICE: Record<string, string> = {
  on_click: 'Ask', on_site: 'This site', all_sites: 'All sites',
};
// The extension whose access choices are open; one at a time.
let openExt = '';

function chip(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'chip';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

// Under an extension: its access here, and the choices once clicked.
function accessRows(ext: Extension): HTMLElement[] {
  if (!ext.access) {
    return [];
  }
  const line = document.createElement('button');
  line.className = 'item access-line';
  line.dataset['id'] = ext.id;
  const label = document.createElement('span');
  label.className = 'grow';
  label.textContent = 'Site access';
  const state = document.createElement('span');
  state.className = 'state';
  state.textContent = ACCESS_STATE[ext.access] || ext.access;
  line.append(label, state);
  if (ext.access === 'none' || !ext.accessOptions.length) {
    line.classList.add('static');
    line.disabled = true;
    return [line];
  }
  const open = openExt === ext.id;
  line.setAttribute('aria-expanded', String(open));
  line.addEventListener('click', () => {
    openExt = open ? '' : ext.id;
    renderExtensions();
  });
  if (!open) {
    return [line];
  }
  const seg = document.createElement('div');
  seg.className = 'seg access-seg';
  seg.dataset['key'] = `ext-${ext.id}`;
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', `${ext.name}: site access`);
  for (const value of ['on_click', 'on_site', 'all_sites']) {
    const b = document.createElement('button');
    b.textContent = ACCESS_CHOICE[value]!;
    b.title = ACCESS_STATE[value]!;
    b.dataset['value'] = value;
    b.disabled = !ext.accessOptions.includes(value);
    b.classList.toggle('on', ext.access === value);
    b.setAttribute('aria-pressed', String(ext.access === value));
    b.addEventListener('click', () => handler.setExtensionSiteAccess(ext.id, value));
    seg.appendChild(b);
  }
  const sites = document.createElement('button');
  sites.className = 'link access-sites';
  sites.textContent = 'Its sites in Settings';
  sites.addEventListener('click', () => handler.manageExtension(ext.id));
  const foot = document.createElement('div');
  foot.className = 'access-foot';
  foot.appendChild(sites);
  return [line, seg, foot];
}

// "Wants access": asked for this site, or held back from it.
function wantRow(ext: Extension): HTMLElement {
  const row = document.createElement('div');
  row.className = 'want-row';
  row.dataset['id'] = ext.id;
  const img = document.createElement('img');
  img.className = 'xt';
  img.alt = '';
  if (ext.icon) {
    img.src = ext.icon;
  }
  const text = document.createElement('span');
  text.className = 'grow';
  text.textContent = `${ext.name} wants access to this site`;
  row.append(img, text, chip('Allow', () => handler.allowExtensionAccess(ext.id)));
  if (ext.canDismiss) {
    row.appendChild(chip('Dismiss', () => handler.dismissExtensionRequest(ext.id)));
  }
  return row;
}

function renderExtensions() {
  const wants = extList.filter(e => e.wantsAccess);
  const pills = pillPlaces();
  exts.replaceChildren(...wants.map(wantRow),
                       ...extList.flatMap(e => [extensionRow(e), ...accessRows(e)]));
  slidePills(pills);
  noExts.hidden = extList.length > 0;
}

function extensionRow(ext: Extension): HTMLElement {
  const row = document.createElement('div');
  row.className = 'ext-row';
  row.dataset['id'] = ext.id;
  const run = document.createElement('button');
  run.className = 'item';
  // One that can't run on this page is dimmed and left alone: Chrome would
  // fall back to its menu, on a toolbar button Loafer hides.
  run.disabled = !ext.enabled;
  run.title = ext.enabled ? ext.name : `${ext.name} can't run on this page`;
  const img = document.createElement('img');
  img.className = 'xt';
  img.alt = '';
  if (ext.icon) {
    img.src = ext.icon;
  }
  const name = document.createElement('span');
  name.className = 'grow';
  name.textContent = ext.name;
  run.append(img, name);
  run.addEventListener('click', () => handler.runExtension(ext.id));
  const pin = document.createElement('button');
  pin.className = 'pin';
  const label = ext.pinned ? 'Unpin from the search bar' : 'Pin to the search bar';
  pin.title = label;
  pin.setAttribute('aria-label', `${label}: ${ext.name}`);
  pin.setAttribute('aria-pressed', String(ext.pinned));
  pin.appendChild(icon('pin'));
  pin.addEventListener('click', () => handler.setExtensionPinned(ext.id, !ext.pinned));
  row.append(run, pin);
  return row;
}

callbackRouter.onExtensions.addListener((list: Extension[]) => {
  extList = list;
  if (!list.some(e => e.id === openExt)) {
    openExt = '';
  }
  renderExtensions();
});
$('#manage').addEventListener('click', () => handler.manageExtensions());

callbackRouter.onSiteInfo.addListener((next: SiteInfo) => {
  if (info && next.pageUrl !== info.pageUrl) {
    openType = -1;
    abOpen = false;
  }
  info = next;
  render();
  // Painted: the popup may show (again, for a panel kept from last time).
  requestAnimationFrame(() => handler.show());
});

// The sidebar's resolved colours, so the panel matches its menus. Without a
// warning colour among them, it follows the text: a light amber on light
// text, a dark one on dark.
let lastLook: {[key: string]: string}|null = null;
function applyLook(look: {[key: string]: string}) {
  lastLook = look;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(look)) {
    if (name.startsWith('--') && value) {
      root.style.setProperty(name, value);
    }
  }
  for (const [name, value] of accentShades(look['--theme-accent'] || '')) {
    root.style.setProperty(name, value);
  }
  wearTheme(root, look['--theme'] || '');
  if (!look['--warn']) {
    const text = getComputedStyle(root).getPropertyValue('--text').trim();
    root.style.setProperty('--warn', isLight(text) ? '#ffd8a8' : '#8a4310');
  }
  // A gradient space (LOAF-216): the slice of the window's gradient behind
  // the panel, from where it hangs in the window.
  const g1 = look['--grad1'], g2 = look['--grad2'];
  const w = Number(look['--win-w']), h = Number(look['--win-h']);
  // A theme's pattern (LOAF-594) is laid over it in the same way.
  const at = `${-onPixel(Number(look['--pop-x']))}px ${-onPixel(Number(look['--pop-y']))}px`, size = `${w}px ${h}px`;
  const text = look['--theme'] || '', pattern = spacePattern(text, text, 0, at, size);
  if (((g1 && g2) || pattern) && w && h) {
    root.style.setProperty('--pop-bg', [
      pattern,
      g1 && g2 ? `linear-gradient(165deg, ${g1}, ${g2}) ${at} / ${size} no-repeat` : 'var(--navy)',
    ].filter(Boolean).join(', '));
  } else {
    root.style.removeProperty('--pop-bg');
  }
}
callbackRouter.onLook.addListener(applyLook);
// A theme of the person's own changed (LOAF-592), maybe this one.
callbackRouter.onThemes.addListener((themes: string) => {
  setOwnThemes(themes);
  if (lastLook) {
    applyLook(lastLook);
  }
});

function isLight(color: string): boolean {
  const m = color.match(/^#([0-9a-f]{6})$/i);
  const n = m ? parseInt(m[1]!, 16) : 0xffffff;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
}

conn.addEventListener('click', () => handler.openCertificate());
reset.addEventListener('click', () => handler.resetPermissions());
$('#reload-btn').addEventListener('click', () => handler.reload());
clear.addEventListener('click', () => handler.clearSiteData());
keep.addEventListener('click', () => handler.setKept(keep.getAttribute('aria-checked') !== 'true'));
thirdParty.addEventListener('click', () =>
    handler.setThirdPartyCookiesAllowed(thirdParty.getAttribute('aria-checked') !== 'true'));
settings.addEventListener('click', () => handler.openSiteSettings());
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    handler.close();
  }
});
