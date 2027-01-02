// Loafer command bar. Real autocomplete over Mojo; keyboard first.
//
// Site searches (LOAF-16): a site's name or keyword offers that site at the
// top, one row (LOAF-200): Enter opens it -- "youtube" + Enter goes to
// YouTube -- and Tab puts it in the bar as a pill, so what's typed then
// searches that site. The @ shortcuts do the same for open tabs, history and
// spaces. Backspace on an empty field takes the pill away. Ctrl+H opens the
// bar in @history (LOAF-312), the newest pages first, "All history" last.
// @settings (LOAF-315) finds a setting and opens the Settings window on it;
// Space flips a switch arrowed onto, in place.
import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './loafer_commandbar.mojom-webui.js';
import type {Match, ScopeItem, SiteSearch} from './loafer_commandbar.mojom-webui.js';
// The motion timings and switches (LOAF-331); on import it marks the page
// html.no-motion under --loafer-no-animations.
import {motion, MOTION_FAST, motionMs, motionOn, reducedMotion} from '//resources/js/loafer_motion.js';
import {accentShades, onPixel, setOwnThemes, spacePattern, wearTheme} from '//resources/js/loafer_space_colors.js';

import {LUCIDE} from './lucide_icons.js';
import {quickStartImportChanged, startQuickStart} from './quickstart.js';
import {startWhatsNew} from './whats_new.js';

const factory = PageHandlerFactory.getRemote();
const callbackRouter = new PageCallbackRouter();
const handler = new PageHandlerRemote();
factory.createPageHandler(
    callbackRouter.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver());

const input = document.querySelector<HTMLInputElement>('#input')!;
const ghost = document.querySelector<HTMLElement>('#ghost')!;
const results = document.querySelector<HTMLElement>('#results')!;
const pill = document.querySelector<HTMLElement>('#pill')!;
const pillIcon = document.querySelector<HTMLElement>('#pill-ic')!;
const pillName = document.querySelector<HTMLElement>('#pill-name')!;

const MAX_ROWS = 8;

let matches: Match[] = [];
let selected = -1;          // -1 = nothing selected: Enter opens the typed text
let inlineCompletion = '';
let shown = false;
// This opening is for a split (Alt+Shift+N, LOAF-112).
let forSplit = false;
// This opening is Ctrl+H's (LOAF-312): Escape closes the bar, as it shut the
// history sheet, rather than leaving @history for the plain bar.
let forHistory = false;
// The Settings page that answers @settings (LOAF-315) is asked to load once
// an opening offers it, so it's ready by the time Tab is pressed.
let settingsPrepared = false;
// Escape was pressed and the bar is fading out (LOAF-339): keys do nothing
// more until it's gone.
let closing = false;

// --- the entrance (LOAF-339) ------------------------------------------------
// The card fades in from 0.97 natively, as its bubble shows
// (LoaferCommandBarHost::FadeIn); the quick start's and What's new's card
// too. An opening's first rows then drop in, 4 px and fading, one after
// another. Anything later -- typing, arrowing -- draws at once, so typing
// stays instant. Rows drawn again mid-way (a second batch of results, the
// pointer moving over them) carry on where theirs were, on the same clock.
// Under reduced motion they fade in together; under --loafer-no-animations
// not at all. The page is cached and reused: each opening starts it again.
const ROWS_DELAY = 60;    // ms before the first row, as the card settles
const ROWS_STAGGER = 30;  // ms from one row to the next
let rowsEntering = true;
let rowsFrom = 0;  // performance.now() when this opening's rows began

function dropIn(els: HTMLElement[]) {
  if (!rowsEntering || !els.length) {
    return;
  }
  if (!motionOn()) {
    rowsEntering = false;
    return;
  }
  const now = performance.now();
  if (!rowsFrom) {
    rowsFrom = now;
  }
  // Time in the unscaled ms the delays are given in.
  const elapsed = (now - rowsFrom) / motionMs(1);
  const reduced = reducedMotion();
  const end = reduced ? MOTION_FAST : ROWS_DELAY + (els.length - 1) * ROWS_STAGGER + MOTION_FAST;
  if (elapsed >= end) {
    rowsEntering = false;
    return;
  }
  els.forEach((el, i) => {
    motion(el, [{opacity: 0, transform: 'translateY(-4px)'}, {opacity: 1, transform: 'none'}], MOTION_FAST, {
      delay: (reduced ? 0 : ROWS_DELAY + i * ROWS_STAGGER) - elapsed,
      fill: 'backwards',
    });
  });
}

// Escape (LOAF-339): the browser fades the bar out, then closes it -- at once
// under --loafer-no-animations, with nothing waited for here.
function dismiss() {
  closing = true;
  rowsEntering = false;
  handler.dismiss();
}

// The commands the bar offers by name (LOAF-390): a row for what's typed
// that begins one of its words, its key on the right. Run by the browser,
// on the page the bar is over.
interface Command {
  name: string;
  title: string;
  hint: string;
  icon: string;
  words: string[];
  // Only over a web page: not Loafer's own, New tab or the empty window.
  pageOnly?: boolean;
  // Only while it would unload something (LOAF-401): its count's name.
  unloads?: 'otherTabs'|'space';
  // Loafer's own updates (LOAF-498): only where offered, as the browser says.
  update?: 'check'|'restart';
}
const COMMANDS: Command[] = [
  {name: 'pip', title: 'Picture in picture', hint: 'The video on screen, out or back',
   icon: 'picture-in-picture-2', words: ['picture in picture', 'pip', 'pop out', 'video']},
  // LOAF-600: on any web page: the search bar's book is there only when it is
  // sure, and a page it wasn't sure of can still be tried.
  {name: 'reader', title: 'Reader view', hint: 'Just the article, or back to the page',
   icon: 'book-open', words: ['reader view', 'reading mode', 'article'], pageOnly: true},
  // LOAF-395: saved to Downloads and copied (copied only in a private
  // window), a toast saying which.
  {name: 'screenshot', title: 'Screenshot', hint: 'The page as you see it',
   icon: 'scan', words: ['screenshot', 'ss', 'capture'], pageOnly: true},
  {name: 'screenshotFull', title: 'Full page screenshot', hint: 'The whole page, top to bottom',
   icon: 'scan-text', words: ['full page screenshot', 'screenshot', 'ss', 'capture'], pageOnly: true},
  // LOAF-401: as Memory Saver unloads them, now; never the tab on screen,
  // nor one playing or holding typed input. Settings' Performance icon.
  {name: 'unloadOthers', title: 'Unload other tabs', hint: 'Every tab but the one on screen, until opened',
   icon: 'gauge', words: ['unload other tabs', 'unload', 'memory', 'sleep'], unloads: 'otherTabs'},
  {name: 'unloadSpace', title: 'Unload this space', hint: 'This space\'s tabs but the one on screen',
   icon: 'gauge', words: ['unload this space', 'unload', 'memory', 'sleep'], unloads: 'space'},
  // LOAF-504: the small window links from other apps open in, empty.
  {name: 'newLinkWindow', title: 'New small window', hint: 'A page of its own, to send to a space after',
   icon: 'app-window', words: ['new small window', 'small window', 'little', 'popup', 'window']},
  // LOAF-498: Loafer's releases on GitHub, as Settings > About checks; and
  // once one is installed, the restart that finishes it.
  {name: 'checkUpdates', title: 'Check for updates', hint: 'Asks GitHub for a newer Loafer',
   icon: 'circle-arrow-up', words: ['check for updates', 'updates', 'upgrade', 'new version'],
   update: 'check'},
  {name: 'restartUpdate', title: 'Restart to update', hint: 'Your windows and tabs stay open',
   icon: 'circle-arrow-up', words: ['restart to update', 'updates', 'upgrade', 'new version', 'relaunch'],
   update: 'restart'},
  // LOAF-518: as Settings > About's.
  {name: 'reportProblem', title: 'Report a problem', hint: 'Opens GitHub\'s form, filled in',
   icon: 'message-square-warning', words: ['report a problem', 'problem', 'bug', 'issue', 'feedback']},
];
// Which update command is offered now, and the version ready.
let updates = {check: false, restart: false, version: ''};
// How many tabs each "Unload" command would unload, asked as the bar shows.
let unloadable = {otherTabs: 0, space: 0};
let commandKeys: {[name: string]: string} = {};
// The page the bar opened over, as its field starts: "" for New tab and the
// empty window.
let pageUrl = '';

// The keys that open the bar -- New tab's and the command bar's own, as the
// user has them in Settings > Shortcuts -- close it again, as Escape does
// (2026-10-20). Read here, not left to the window's shortcuts: a key
// the page doesn't take reaches them only after the bar has lost its focus
// and begun to close, so New tab would open it again.
// Until the browser has answered (a bar opened in the background before it
// was ever shown can be waiting on it), the default keys.
let toggleKeys: Array<{mods: string, key: string}> =
    [{mods: 'ctrl', key: 't'}, {mods: 'ctrl', key: 'l'}];
function parseShortcut(text: string): {mods: string, key: string}|null {
  const parts = text.split('+');
  // "Ctrl++": the key itself is the plus.
  const key = parts.pop() || (parts.pop() === '' ? '+' : '');
  if (!key) {
    return null;
  }
  const mods = parts.map(p => p.trim().toLowerCase())
                   .map(p => p === 'control' ? 'ctrl' : p === 'super' || p === 'search' ? 'meta' : p)
                   .sort().join('+');
  return {mods, key: key.trim().toLowerCase()};
}
function loadToggleKeys() {
  handler.quickStartKeys(['commandBar', 'newTab']).then(({keys}) => {
    toggleKeys = Object.values(keys)
                     .map(parseShortcut)
                     .filter((k): k is {mods: string, key: string} => !!k);
  });
  // The commands' keys as bound, for their rows.
  handler.quickStartKeys(COMMANDS.map(c => c.name)).then(({keys}) => {
    commandKeys = keys;
  });
  handler.unloadableCounts().then(counts => {
    unloadable = counts;
  });
  handler.updateCommands().then(u => {
    updates = u;
  });
}
loadToggleKeys();
// On the whole page, before the field's own keys: wherever the focus is.
document.addEventListener('keydown', e => {
  if (document.visibilityState === 'visible' && !closing && isToggleKey(e)) {
    e.preventDefault();
    e.stopPropagation();
    dismiss();
  }
}, true);

function isToggleKey(e: KeyboardEvent): boolean {
  const mods = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'meta']
                   .filter(Boolean).sort().join('+');
  if (!mods) {
    return false;  // a bare key is typing
  }
  const names = [e.key.toLowerCase(), e.code.replace(/^(Key|Digit)/, '').toLowerCase()];
  return toggleKeys.some(k => k.mods === mods && names.includes(k.key));
}

// --- site searches and the @ shortcuts (LOAF-16) ---------------------------
interface Scope {
  scope: string;
  name: string;
  trigger: string;
  hint: string;
}
const SCOPES: Scope[] = [
  {scope: 'tabs', name: 'Tabs', trigger: '@tabs', hint: 'Search your open tabs'},
  {scope: 'history', name: 'History', trigger: '@history', hint: 'Search your history'},
  {scope: 'settings', name: 'Settings', trigger: '@settings', hint: 'Search settings'},
  {scope: 'spaces', name: 'Spaces', trigger: '@spaces', hint: 'Go to a space'},
];

type Mode = {kind: 'site', site: SiteSearch}|{kind: 'scope', scope: Scope}|null;
let mode: Mode = null;
let sites: SiteSearch[] = [];
// What was typed, apart from what arrowing fills into the field (LOAF-200):
// the offers follow the typing only, or they vanished under the selection
// and the list jumped.
let typed = '';
let scopeItems: ScopeItem[] = [];

// A row of the list: a site or shortcut to search, one of autocomplete's
// matches, one of a shortcut's items, or @history's way to the whole page.
type Row = {kind: 'site', site: SiteSearch}|{kind: 'scope', scope: Scope}|
    {kind: 'match', index: number}|{kind: 'item', item: ScopeItem}|
    {kind: 'all-history'}|{kind: 'all-settings'}|{kind: 'command', command: Command};

// What the typed text offers to search: a site whose keyword it is, or
// whose name it begins (from two letters), and the @ shortcuts it begins.
// A site's own address, as its row shows it: youtube.com.
function siteHost(site: SiteSearch): string {
  try {
    return new URL(site.site).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function commands(): Row[] {
  const q = typed.trim().toLowerCase().replace(/\s+/g, ' ');
  if (q.length < 2 || q.startsWith('@')) {
    return [];
  }
  const onPage = /^(https?|file):/.test(pageUrl);
  return COMMANDS.filter(c => (onPage || !c.pageOnly) && (!c.unloads || unloadable[c.unloads] > 0) &&
                              (!c.update || updates[c.update]) &&
                              c.words.some(w => w.startsWith(q)))
             .map(command => ({kind: 'command', command}) as Row);
}

function candidates(): Row[] {
  const q = typed.trim().toLowerCase();
  if (!q || /\s/.test(q)) {
    return commands();
  }
  if (q.startsWith('@')) {
    return SCOPES.filter(s => s.trigger.startsWith(q)).map(scope => ({kind: 'scope', scope}));
  }
  const exact = sites.filter(s => s.keyword.toLowerCase() === q);
  const named = q.length < 2 ? [] :
      sites.filter(s => !exact.includes(s) && s.name.toLowerCase().startsWith(q));
  // One row a site (LOAF-222): after a visit Chromium adds a site's own
  // search engine (keyword "github.com") beside Loafer's ready-made one
  // ("gh"), and "git" offered GitHub twice. A keyword typed exactly keeps
  // its entry; otherwise the ready-made or the user's own wins.
  const bySite = new Map<string, SiteSearch>();
  for (const s of [...exact, ...named]) {
    const key = siteHost(s) || s.keyword.toLowerCase();
    const had = bySite.get(key);
    if (!had || (!exact.includes(had) && had.autoAdded && !s.autoAdded)) {
      bySite.set(key, s);
    }
  }
  return [...bySite.values()].slice(0, 2).map(site => ({kind: 'site', site}) as Row)
      .concat(commands());
}

// @tabs (LOAF-430): every device gets room. This one's tabs first, the one
// on screen leading, then each paired device's under its name; typing
// searches them all.
const OWN_TABS = 5;
const DEVICE_TABS = 4;
function tabRows(): ScopeItem[] {
  const own = scopeItems.filter(i => !i.device);
  const byDevice = new Map<string, ScopeItem[]>();
  for (const i of scopeItems) {
    if (i.device) {
      byDevice.set(i.device, [...(byDevice.get(i.device) || []), i]);
    }
  }
  const out = own.slice(0, byDevice.size ? OWN_TABS : MAX_ROWS);
  for (const items of byDevice.values()) {
    out.push(...items.slice(0, DEVICE_TABS));
  }
  return out;
}

// How many of a device's tabs aren't shown: its heading says so.
function hiddenTabs(device: string): number {
  return Math.max(0, scopeItems.filter(i => i.device === device).length - DEVICE_TABS);
}

function rows(): Row[] {
  if (mode?.kind === 'scope') {
    // @history ends with Loafer's history page, searching what's typed
    // (LOAF-312): by day, by site, and removing pages.
    // @settings ends with the window's own search for what's typed
    // (LOAF-315); with nothing typed it lists the groups alone.
    const all: Row[] = mode.scope.scope === 'history' ? [{kind: 'all-history'}] :
        mode.scope.scope === 'settings' && typed.trim() ? [{kind: 'all-settings'}] : [];
    if (mode.scope.scope === 'tabs') {
      return tabRows().map(item => ({kind: 'item', item}) as Row);
    }
    return [...scopeItems.slice(0, MAX_ROWS - all.length)
                .map(item => ({kind: 'item', item}) as Row), ...all];
  }
  const top = mode ? [] : candidates();
  // A site offered on top is that site (LOAF-200): autocomplete's own match
  // for it would list it twice.
  const offered = new Set(top.flatMap(r => r.kind === 'site' ? [siteHost(r.site)] : []));
  const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const rest = matches.map((m, index) => ({m, index}))
                   .filter(({m}) => m.isSearch || !offered.has(hostOf(m.destinationUrl)))
                   .slice(0, MAX_ROWS - top.length)
                   .map(({index}) => ({kind: 'match', index}) as Row);
  return [...top, ...rest];
}

function kindLabel(m: Match): string {
  if (m.isSearch) {
    return 'search';
  }
  if (m.isOpenTab) {
    // Opened for a split, an open tab joins the page instead (LOAF-112).
    return forSplit ? 'split with tab' : 'switch to tab';
  }
  switch (m.type) {
    case 'history-url':
    case 'history-title':
    case 'history-body':
    case 'history-keyword':
      return 'history';
    case 'bookmark-title':
      return 'bookmark';
    case 'open-tab':
      return 'open tab';
    case 'url-what-you-typed':
      return 'go';
    default:
      return '';
  }
}

// Icons Loafer ships (LOAF-573), by host, "www." dropped: the quick start's
// engines and the ready-made site searches (sites/README.md). A profile only
// has the favicons of sites it has visited, and Google's favicon server is
// off, so a new profile showed a globe for every one of them.
const BUNDLED_ICONS: {[host: string]: string} = {
  'duckduckgo.com': 'engines/duckduckgo.png',
  'search.brave.com': 'engines/brave.png',
  'startpage.com': 'engines/startpage.png',
  'qwant.com': 'engines/qwant.png',
  'ecosia.org': 'engines/ecosia.png',
  'mojeek.com': 'engines/mojeek.png',
  'kagi.com': 'engines/kagi.png',
  'google.com': 'engines/google.png',
  'youtube.com': 'sites/youtube.png',
  'en.wikipedia.org': 'sites/wikipedia.png',
  'en.wiktionary.org': 'sites/wiktionary.png',
  'github.com': 'sites/github.png',
  'reddit.com': 'sites/reddit.png',
  'stackoverflow.com': 'sites/stackoverflow.png',
  'developer.mozilla.org': 'sites/mdn.png',
  'wiki.archlinux.org': 'sites/archwiki.png',
  'aur.archlinux.org': 'sites/aur.png',
  'archlinux.org': 'sites/archpackages.png',
  'openstreetmap.org': 'sites/openstreetmap.png',
  'imdb.com': 'sites/imdb.png',
  'amazon.com': 'sites/amazon.png',
  'ebay.com': 'sites/ebay.png',
  'open.spotify.com': 'sites/spotify.png',
  'twitch.tv': 'sites/twitch.png',
  'deepl.com': 'sites/deepl.png',
  'wolframalpha.com': 'sites/wolframalpha.png',
  'archive.org': 'sites/archive.png',
  'hn.algolia.com': 'sites/hackernews.png',
  'commons.wikimedia.org': 'sites/commons.png',
  'npmjs.com': 'sites/npm.png',
  'pypi.org': 'sites/pypi.png',
  'crates.io': 'sites/crates.png',
  'hub.docker.com': 'sites/dockerhub.png',
  'genius.com': 'sites/genius.png',
  'discogs.com': 'sites/discogs.png',
  'letterboxd.com': 'sites/letterboxd.png',
  'goodreads.com': 'sites/goodreads.png',
  'store.steampowered.com': 'sites/steam.png',
};

// The bar's openings, counted: each asks chrome://favicon2 again
// (LOAF-573). The page is cached and reused, and its image cache with it,
// so an icon asked for once -- a globe, before the site's first visit --
// was shown until the browser restarted. favicon2 ignores the extra key.
let openings = 0;

function faviconOf(url: string): string {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
  const bundled = BUNDLED_ICONS[host];
  if (bundled) {
    return `url("${bundled}")`;
  }
  const icon = new URL('chrome://favicon2/');
  icon.searchParams.set('size', '16');
  icon.searchParams.set('pageUrl', url);
  icon.searchParams.set('allowGoogleServerFallback', '0');
  icon.searchParams.set('opening', String(openings));
  const at = (scale: number) => {
    icon.searchParams.set('scaleFactor', `${scale}x`);
    return `url("${icon.href}") ${scale}x`;
  };
  return `image-set(${at(1)}, ${at(2)})`;
}

function iconOf(el: HTMLElement, url: string, letter: string) {
  el.textContent = letter;
  el.classList.remove('has-icon');
  el.style.backgroundImage = '';
  const image = /^https?:/.test(url) ? faviconOf(url) : '';
  if (image) {
    el.classList.add('has-icon');
    el.style.backgroundImage = image;
  }
}

// A Lucide icon (lucide_icons.ts), built element by element: the page is
// under Trusted Types, so no markup goes through innerHTML.
function lucide(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of LUCIDE[name] || []) {
    const shape = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v);
    }
    svg.appendChild(shape);
  }
  return svg;
}

function makeRow(r: Row, i: number): HTMLElement {
  const row = document.createElement('div');
  row.className = 'match' + (i === selected ? ' on' : '');
  row.setAttribute('role', 'option');
  const ic = document.createElement('span');
  ic.className = 'ic';
  const main = document.createElement('span');
  main.className = 'main';
  const desc = document.createElement('span');
  desc.className = 'desc';
  const kind = document.createElement('span');
  kind.className = 'kind';
  if (r.kind === 'site') {
    // One row per site (LOAF-200): Enter or a click opens it, Tab -- or its
    // chip -- searches it.
    iconOf(ic, r.site.site, r.site.name.slice(0, 1).toUpperCase());
    main.textContent = r.site.name;
    desc.textContent = siteHost(r.site);
    kind.textContent = 'Tab to search';
    kind.classList.add('key');
    kind.title = `Search ${r.site.name}`;
    const site = r.site;
    kind.addEventListener('click', e => {
      e.stopPropagation();
      enterMode({kind: 'site', site});
    });
    row.classList.add('offer');
  } else if (r.kind === 'scope') {
    ic.textContent = '@';
    main.textContent = r.scope.trigger;
    desc.textContent = r.scope.hint;
    kind.textContent = 'tab';
    kind.classList.add('key');
    row.classList.add('offer');
  } else if (r.kind === 'item' && mode?.kind === 'scope' && mode.scope.scope === 'settings') {
    // A group or a setting (LOAF-315): its group's icon, where it lives,
    // and what it's set to -- a switch the bar flips with Space.
    ic.classList.add('lucide');
    ic.appendChild(lucide(r.item.glyph.replace(/^icon:/, '')));
    main.textContent = r.item.title;
    desc.textContent = r.item.subtitle;
    if (r.item.toggle >= 0) {
      const sw = document.createElement('span');
      sw.className = 'sw' + (r.item.toggle === 1 ? ' on' : '');
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(r.item.toggle === 1));
      sw.title = 'Space to switch';
      kind.appendChild(sw);
    } else if (r.item.value && r.item.value !== 'group') {
      kind.textContent = r.item.value;
      kind.classList.add('val');
    } else {
      kind.textContent = r.item.value === 'group' ? 'group' : 'setting';
    }
  } else if (r.kind === 'item') {
    const glyph = r.item.glyph && !r.item.glyph.startsWith('icon:') ? r.item.glyph : '';
    iconOf(ic, r.item.url, glyph || r.item.title.slice(0, 1).toUpperCase() || '·');
    main.textContent = r.item.title;
    desc.textContent = r.item.subtitle;
    const scope = mode?.kind === 'scope' ? mode.scope.scope : '';
    kind.textContent = r.item.current ? (scope === 'spaces' ? 'current' : 'on screen') :
        r.item.device ? 'open here' :
        scope === 'tabs' ? 'switch to tab' : scope === 'spaces' ? 'space' : 'history';
  } else if (r.kind === 'command') {
    ic.classList.add('lucide');
    ic.appendChild(lucide(r.command.icon));
    main.textContent = r.command.title;
    desc.textContent = r.command.hint;
    kind.textContent = commandKeys[r.command.name] ||
        (r.command.update === 'restart' ? `Loafer ${updates.version}` : 'command');
    if (commandKeys[r.command.name]) {
      kind.classList.add('key');
    }
  } else if (r.kind === 'all-settings') {
    row.classList.add('all-history');
    ic.appendChild(lucide('external-link'));
    main.textContent = 'All settings';
    desc.textContent = `“${input.value.trim()}” in the Settings window`;
    kind.textContent = 'settings';
  } else if (r.kind === 'all-history') {
    row.classList.add('all-history');
    ic.appendChild(lucide('external-link'));
    main.textContent = 'All history';
    const text = input.value.trim();
    desc.textContent = text ? `“${text}” on the history page` : 'By day and by site';
    kind.textContent = 'history page';
  } else {
    const m = matches[r.index]!;
    if (m.isSearch) {
      row.classList.add('search');
      ic.textContent = '⌕';
    } else {
      iconOf(ic, m.destinationUrl, m.contents.replace(/^[a-z]+:\/\//, '').slice(0, 1).toUpperCase() || '·');
    }
    main.textContent = m.contents;
    desc.textContent = m.description;
    kind.textContent = kindLabel(m);
  }
  row.append(ic, main, desc, kind);
  row.addEventListener('mousemove', () => {
    if (selected !== i) {
      selected = i;
      render();
    }
  });
  row.addEventListener('click', e => choose(r, e.ctrlKey || e.metaKey));
  return row;
}

function render() {
  results.textContent = '';
  const list = rows();
  // @settings offered, or entered: its Settings page starts loading now.
  if (!settingsPrepared && (mode?.kind === 'scope' && mode.scope.scope === 'settings' ||
                            list.some(r => r.kind === 'scope' && r.scope.scope === 'settings'))) {
    settingsPrepared = true;
    handler.prepareSettings();
  }
  if (selected >= list.length) {
    selected = -1;
  }
  const made: HTMLElement[] = [];
  // @tabs: a paired device's tabs under its name (LOAF-430). The heading
  // isn't a row: the keys and the pointer pass it by.
  let device = '';
  list.forEach((r, i) => {
    const d = r.kind === 'item' ? r.item.device : '';
    if (d && d !== device) {
      const head = document.createElement('div');
      head.className = 'device-head';
      const more = hiddenTabs(d);
      head.textContent = more ? `On ${d} · ${more} more, type to find them` : `On ${d}`;
      made.push(head);
    }
    device = d;
    made.push(makeRow(r, i));
  });
  results.append(...made);
  results.classList.toggle('has', list.length > 0);
  // Inline completion ghost text after what was typed -- not while a site
  // or shortcut is being offered, where Tab takes it instead -- and only
  // while the field still holds what was typed: arrowing onto a match fills
  // its address in, and the old completion drawn after it read as
  // "app.plex.tv/desktop/#!/.tv/desktop/#!/" (LOAF-249).
  ghost.textContent = '';
  const offering = !mode && list[0] && (list[0].kind === 'site' || list[0].kind === 'scope');
  if (!mode && !offering && inlineCompletion && selected <= 0 &&
      input.value === typed && input.selectionStart === input.value.length) {
    const shown = document.createElement('span');
    shown.className = 'typed';
    shown.textContent = input.value;
    ghost.append(shown, document.createTextNode(inlineCompletion));
  }
  if (!shown && ready) {
    shown = true;
    handler.show();
  }
  // Rows drawn before the bubble shows wait for the render that shows it.
  if (shown) {
    dropIn(made);
  }
}

// A row picked: a site or shortcut enters its search; a match or an item
// opens.
function choose(r: Row, newTab: boolean) {
  if (r.kind === 'site') {
    handler.openText(r.site.site, newTab);  // the site itself (LOAF-200)
  } else if (r.kind === 'scope') {
    enterMode({kind: 'scope', scope: r.scope});
  } else if (r.kind === 'item' && mode?.kind === 'scope') {
    handler.openScopeItem(mode.scope.scope, r.item.id, newTab);
  } else if (r.kind === 'all-history') {
    handler.openHistoryPage(input.value.trim());
  } else if (r.kind === 'command') {
    handler.runCommand(r.command.name);
  } else if (r.kind === 'all-settings') {
    handler.openScopeItem('settings', `search:${input.value.trim()}`, false);
  } else if (r.kind === 'match') {
    handler.openMatch(r.index, newTab);
  }
}

function query() {
  const text = input.value;
  const cursor = input.selectionStart ?? text.length;
  if (mode?.kind === 'site') {
    handler.queryKeyword(mode.site.keyword, text, cursor);
  } else if (mode?.kind === 'scope') {
    const scope = mode.scope;
    handler.queryScope(scope.scope, text).then(({items}) => {
      if (mode?.kind === 'scope' && mode.scope === scope) {
        scopeItems = items;
        render();
      }
    });
  } else {
    handler.query(text, cursor);
  }
}

function enterMode(m: Mode) {
  mode = m;
  matches = [];
  scopeItems = [];
  inlineCompletion = '';
  selected = -1;
  input.value = '';
  typed = '';
  if (m?.kind === 'site') {
    pillName.textContent = m.site.name;
    iconOf(pillIcon, m.site.site, m.site.name.slice(0, 1).toUpperCase());
    input.placeholder = `Search ${m.site.name}`;
  } else if (m?.kind === 'scope') {
    pillName.textContent = m.scope.name;
    pillIcon.textContent = '@';
    pillIcon.classList.remove('has-icon');
    pillIcon.style.backgroundImage = '';
    input.placeholder = m.scope.hint;
  }
  pill.hidden = false;
  render();
  query();
}

function exitMode() {
  mode = null;
  pill.hidden = true;
  scopeItems = [];
  selected = -1;
  input.placeholder = forSplit ? 'Open in split view…' : 'Search or enter address';
  query();
}

// The sidebar's colours, as its menus use them (LOAF-88), onto this page's
// own variables. Text-coloured chips carry the background's colour as their
// letter, the same inversion the default navy look has.
const LOOK_MAP: Array<[string, string]> = [
  ['--navy', '--navy'], ['--line', '--line'], ['--hover', '--hover'],
  ['--pill', '--pill'], ['--text', '--text'], ['--text-dim', '--text-dim'],
  ['--accent', '--text'], ['--ink', '--navy'],
  // The interface font (LOAF-326), as the sidebar draws in it.
  ['--loafer-ui-font', '--loafer-ui-font'],
];
let lastLook: {[key: string]: string}|null = null;
function applyLook(look: {[key: string]: string}) {
  lastLook = look;
  const root = document.documentElement.style;
  for (const [mine, theirs] of LOOK_MAP) {
    const value = look[theirs];
    if (value) {
      root.setProperty(mine, value);
    } else {
      root.removeProperty(mine);  // back to the first-paint default
    }
  }
  for (const [name, value] of accentShades(look['--theme-accent'] || '')) {
    root.setProperty(name, value);
  }
  wearTheme(document.documentElement, look['--theme'] || '');
  // A gradient space (LOAF-216): the slice of the window's gradient behind
  // the bar, from where it hangs in the window -- centred on --pop-cx.
  const g1 = look['--grad1'], g2 = look['--grad2'];
  const w = Number(look['--win-w']), h = Number(look['--win-h']);
  // A theme's pattern (LOAF-594) is laid over it in the same way.
  const x = Number(look['--pop-cx']) - document.body.offsetWidth / 2;
  const at = `${-onPixel(x)}px ${-onPixel(Number(look['--pop-y']))}px`, size = `${w}px ${h}px`;
  const text = look['--theme'] || '', pattern = spacePattern(text, text, 0, at, size);
  if (((g1 && g2) || pattern) && w && h) {
    root.setProperty('--pop-bg', [
      pattern,
      g1 && g2 ? `linear-gradient(165deg, ${g1}, ${g2}) ${at} / ${size} no-repeat` : 'var(--navy)',
    ].filter(Boolean).join(', '));
  } else {
    root.removeProperty('--pop-bg');
  }
}

// What the bar opens with (LOAF-107): the page's own address, selected, so
// typing replaces it and an arrow key keeps it to edit -- or nothing, for a
// new tab or the empty window. The look comes with it, applied before the
// bubble shows, so no navy frame flashes first.
let ready = false;
async function open() {
  ready = false;
  openings++;
  const opening = await handler.opening();
  const {startText: text, look} = opening;
  pageUrl = opening.quickStart || opening.whatsNew ? '' : text;
  forSplit = opening.forSplit;
  forHistory = opening.scope === 'history';
  applyLook(look);
  // The quick start (LOAF-181): this opening is its card, not the bar. Its
  // last step turns the page back into the bar, focused.
  document.body.classList.toggle('guide', opening.quickStart || opening.whatsNew);
  // What's new (LOAF-279): its pages, in the same card.
  if (opening.whatsNew) {
    await startWhatsNew(handler);
    if (!shown) {
      shown = true;
      handler.show();
    }
    return;
  }
  if (opening.quickStart) {
    // The card may have been What's new's last time: the page is reused.
    const guide = document.getElementById('guide')!;
    guide.setAttribute('aria-label', 'Quick start');
    delete guide.dataset['whatsNew'];
    await startQuickStart(handler, () => {
      document.body.classList.remove('guide');
      input.focus();
      handler.query('', 0);
      ready = true;
      render();
    });
    if (!shown) {
      shown = true;
      handler.show();
    }
    return;
  }
  // Alt+Shift+N (LOAF-112): what is chosen opens beside the page. Set on
  // every opening -- the page is cached and reused.
  input.placeholder =
      forSplit ? 'Open in split view…' : 'Search or enter address';
  if (text && !input.value) {
    input.value = text;
    typed = text;
    input.select();
  }
  // Ctrl+H (LOAF-312): straight into @history, the newest pages listed.
  const scope = SCOPES.find(s => s.scope === opening.scope);
  if (scope) {
    enterMode({kind: 'scope', scope});
  }
  // The sites to offer, as they are now (Manage search engines may have
  // changed them).
  sites = (await handler.siteSearches()).sites;
  ready = true;
  render();
}

// "javascript:" at the start of something pasted or dropped, taken off as
// Chromium's own address bar does (StripJavascriptSchemas): entered over a
// page, it would run in that page, with its logins (LOAF-682). Typed by hand
// it still works. An address drops the line ends and tabs inside it, so the
// word can hold them too.
const SCRIPT_START = new RegExp(
    '^(?:[\\s\\x00-\\x1f]*' +
        [...'javascript:'].join('[\\t\\r\\n]*') + ')+[\\s\\x00-\\x1f]*',
    'i');

input.addEventListener('beforeinput', e => {
  if (e.inputType !== 'insertFromPaste' && e.inputType !== 'insertFromDrop') {
    return;
  }
  const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
  if (!SCRIPT_START.test(text)) {
    return;
  }
  e.preventDefault();
  input.setRangeText(
      text.replace(SCRIPT_START, ''), input.selectionStart ?? 0,
      input.selectionEnd ?? input.value.length, 'end');
  input.dispatchEvent(new Event('input', {bubbles: true}));
});

input.addEventListener('input', () => {
  rowsEntering = false;  // typing draws at once (LOAF-339)
  typed = input.value;
  selected = -1;
  query();
  if (!mode) {
    render();  // the site offers follow the typing at once
  }
});

input.addEventListener('keydown', e => {
  // Fading out (LOAF-339): nothing more is typed or chosen.
  if (closing) {
    e.preventDefault();
    return;
  }
  // A key pressed: what it changes draws at once (LOAF-339).
  rowsEntering = false;
  const list = rows();
  const n = list.length;
  // The bar is its own widget with its own focus manager, so the browser's
  // Ctrl+L accelerator never reaches BrowserView while the bar has focus.
  // Handle the toggle here or a second Ctrl+L does nothing.
  if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) {
    e.preventDefault();
    dismiss();
    return;
  }
  // Space on a switch arrowed onto, in @settings (LOAF-315): flipped in
  // place, as its click in the Settings window would. Typing a space stays
  // typing while nothing is arrowed onto.
  if (e.key === ' ' && mode?.kind === 'scope' && mode.scope.scope === 'settings' && selected >= 0) {
    const r = list[selected];
    if (r?.kind === 'item' && r.item.toggle >= 0) {
      e.preventDefault();
      const item = r.item;
      handler.flipSetting(item.id).then(({ok, on}) => {
        if (ok) {
          item.toggle = on ? 1 : 0;
          render();
        }
      });
      return;
    }
  }
  // Ctrl+H the same: it opened the bar on @history and shuts it again.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'h' || e.key === 'H')) {
    e.preventDefault();
    dismiss();
    return;
  }
  // → or End with the caret at the end of what's typed takes the grey
  // completion, as Chrome's address bar does (LOAF-402) -- only while it
  // shows; anywhere else they move the caret as ever.
  if ((e.key === 'ArrowRight' || e.key === 'End') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey &&
      ghost.textContent && inlineCompletion && input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length) {
    e.preventDefault();
    input.value += inlineCompletion;
    input.setSelectionRange(input.value.length, input.value.length);
    typed = input.value;
    inlineCompletion = '';
    query();
    render();
    return;
  }
  const fill = () => {
    const r = selected >= 0 ? list[selected] : undefined;
    if (r?.kind === 'match') {
      input.value = matches[r.index]!.fillIntoEdit;
    }
  };
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selected = n ? (selected + 1) % n : -1;
    fill();
    render();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selected = n ? (selected - 1 + n) % n : -1;
    fill();
    render();
  } else if (e.key === 'Tab') {
    // A site or shortcut offered (or chosen with the arrows) is entered;
    // otherwise Tab takes the inline completion, as before.
    const r = selected >= 0 ? list[selected] : list[0];
    if (!mode && r && r.kind === 'site') {
      e.preventDefault();
      enterMode({kind: 'site', site: r.site});
    } else if (!mode && r && r.kind === 'scope') {
      e.preventDefault();
      choose(r, false);
    } else if (!mode && inlineCompletion) {
      e.preventDefault();
      input.value += inlineCompletion;
      typed = input.value;
      inlineCompletion = '';
      query();
    } else {
      e.preventDefault();
    }
  } else if (e.key === 'Backspace' && mode && !input.value) {
    e.preventDefault();
    exitMode();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const newTab = e.ctrlKey || e.metaKey || e.shiftKey;
    const r = selected >= 0 ? list[selected] : undefined;
    const first = list[0];
    if (r) {
      choose(r, newTab);
    } else if (mode?.kind === 'site') {
      if (input.value.trim()) {
        handler.openKeyword(mode.site.keyword, input.value.trim(), newTab);
      }
    } else if (mode?.kind === 'scope') {
      // The first item -- or, with none, @history's whole page.
      const first = list.find(x => x.kind === 'item') ??
          list.find(x => x.kind === 'all-history' || x.kind === 'all-settings');
      if (first) {
        choose(first, newTab);
      }
    } else if (!mode && first?.kind === 'command' &&
               [first.command.name, first.command.title.toLowerCase()].includes(
                   typed.trim().toLowerCase().replace(/\s+/g, ' '))) {
      // "pip" or the command's whole name + Enter runs it (LOAF-390);
      // anything less, a search, as typed.
      choose(first, newTab);
    } else if (!mode && list[0]?.kind === 'site' && typed.trim().length >= 2) {
      // "youtube" + Enter goes to YouTube (LOAF-200); a one-letter keyword
      // ("w") still searches.
      choose(list[0], newTab);
    } else if (inlineCompletion && matches.length) {
      handler.openMatch(0, newTab);  // the default match
    } else if (input.value.trim()) {
      handler.openText(input.value.trim(), newTab);
    }
  } else if (e.key === 'Escape') {
    e.preventDefault();
    // Out of a site's search first; then the bar fades out and closes.
    // Opened by Ctrl+H, it closes rather than leaving @history first.
    if (mode && !forHistory) {
      exitMode();
    } else {
      dismiss();
    }
  }
});

// Esc's release too (LOAF-347): Esc is the page's now -- the bar, the quick
// start and What's new each act on its press -- and a release the page
// didn't take went on to the bubble, which closed on it, a pill or a scope
// just stepped out of or not.
document.addEventListener('keyup', e => {
  if (e.key === 'Escape') {
    e.preventDefault();
  }
}, true);

// The window's colours changed while open (LOAF-181).
callbackRouter.onLook.addListener((look: {[key: string]: string}) => applyLook(look));
// A theme of the person's own changed (LOAF-592), maybe this one.
callbackRouter.onThemes.addListener((themes: string) => {
  setOwnThemes(themes);
  if (lastLook) {
    applyLook(lastLook);
  }
});
// The quick start's "Moving in": how bringing things over goes (LOAF-527).
callbackRouter.onImport.addListener(quickStartImportChanged);

callbackRouter.onResults.addListener((list: Match[], completion: string, _currentUrl: string) => {
  if (mode?.kind === 'scope') {
    return;  // a shortcut's items come from QueryScope
  }
  matches = list;
  inlineCompletion = completion;
  render();
});

// The bubble caches this page and reuses it, so this module runs ONCE no
// matter how many times the bar is opened. That matters because
// WebUIContentsWrapper::ShowUI() clears is_ready_to_show_, so every reopen
// after the first waits for the page to ask to be shown -- and a page that
// only asked at load time is never shown again. Hence: reset on hide, ask
// again on show. Without this the bar opens exactly once per window.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    shown = false;
    closing = false;
    return;
  }
  loadToggleKeys();  // changed in Settings since it last showed, perhaps
  // A fresh session: an old query left on screen would be confusing, and the
  // suggestions belong to whatever tab was active last time.
  input.value = '';
  typed = '';
  selected = -1;
  inlineCompletion = '';
  matches = [];
  mode = null;
  forHistory = false;
  settingsPrepared = false;
  pill.hidden = true;
  scopeItems = [];
  shown = false;
  closing = false;
  // This opening's first rows drop in again (LOAF-339).
  rowsEntering = true;
  rowsFrom = 0;
  input.focus();
  handler.query('', 0);
  open();
});

// Zero-suggest on open, and focus the field.
input.focus();
handler.query('', 0);
open();
