// Loafer's own Settings (LOAF-92, LOAF-190): the page that is the Settings
// window. A column of groups, one shown at a time; a search across all of
// them; the window's own buttons; and the colours of the space the window
// was opened from, following it.
//
// Each group is its own module (groups/), built the first time it's shown.
// Adding one is adding it to GROUPS -- how the page grows, and how it would
// take over Chromium's page group by group (LOAF-92).
// The motion timings and switches (LOAF-331): the toggles' slide follows
// them, and the page is html.no-motion under --loafer-no-animations.
import '//resources/js/loafer_motion.js';
import {loadTimeData} from '//resources/js/load_time_data.js';
import {callbackRouter, handler} from './browser_proxy.js';
import type {Look} from './loafer_settings.mojom-webui.js';
import {fillLucide} from './lucide_icons.js';
import {watchPrefs} from './loafer_prefs.js';
import {icon, lucideName} from './rows.js';
import {setOwnThemes, spaceVars, wearTheme} from '//resources/js/loafer_space_colors.js';
import {buildAbout} from './groups/about.js';
import {buildAutofill} from './groups/autofill.js';
import {openClearDataDialog} from './groups/clear_data.js';
import {buildData} from './groups/data.js';
import {buildDownloads} from './groups/downloads.js';
import {buildExtensions} from './groups/extensions.js';
import {openImportDialog} from './groups/import_browser.js';
import {buildLanguages} from './groups/languages.js';
import {buildLook} from './groups/look.js';
import {buildPerformance} from './groups/performance.js';
import {buildPrivacy} from './groups/privacy.js';
import {buildProfiles} from './groups/profiles.js';
import {buildSearch} from './groups/search.js';
import {buildShortcuts} from './groups/shortcuts.js';
import {buildSiteSettings} from './groups/site_settings.js';
import {buildStartup} from './groups/startup.js';
import {leaveCreator, openCreator} from './groups/themes.js';

// The icons settings.html names (<svg data-lucide>), Lucide's (LOAF-294).
fillLucide(document);

interface Group {
  id: string;
  label: string;
  icon: string;
  build: () => HTMLElement | Promise<HTMLElement>;
  // A place inside the group, the rest of the route after its id:
  // "extensions/<id>" (LOAF-193). '' is the group's own page.
  route?: (sub: string) => void;
}

// Set once the Extensions group is built (its first showing, which comes
// before its first route).
let extensionsRoute: ((sub: string) => void)|null = null;
// And Site settings' (LOAF-271): a category's page is a route of its own.
let siteSettingsRoute: ((sub: string) => void)|null = null;

// Routes that open a dialog over their group (LOAF-273).
const DIALOGS = new Set(['privacy/clear', 'data/import', 'look/make-theme']);

const GROUPS: Group[] = [
  // What's new's "Make a theme" (LOAF-670): with the theme maker open.
  {id: 'look', label: 'Look and feel', icon: 'look', build: buildLook,
   route: sub => {
     if (sub === 'make-theme' && !document.getElementById('theme-creator')) {
       void openCreator();
     }
   }},
  {id: 'search', label: 'Search', icon: 'search', build: buildSearch},
  {id: 'languages', label: 'Languages', icon: 'languages', build: buildLanguages},
  // Ctrl+Shift+Del and Chromium's other ways to "Clear browsing data"
  // (LOAF-273): Privacy, with the dialog open.
  {id: 'privacy', label: 'Privacy', icon: 'privacy', build: buildPrivacy,
   route: sub => {
     if (sub === 'clear' && !document.getElementById('cbd-dialog')) {
       void openClearDataDialog();
     }
   }},
  // Profiles for spaces (LOAF-301).
  {id: 'profiles', label: 'Profiles', icon: 'profiles', build: buildProfiles},
  {id: 'site-settings', label: 'Site settings', icon: 'sites',
   build: () => {
     const g = buildSiteSettings();
     siteSettingsRoute = g.route;
     return g.page;
   },
   route: sub => siteSettingsRoute?.(sub)},
  {id: 'autofill', label: 'Autofill', icon: 'autofill', build: buildAutofill},
  {id: 'performance', label: 'Performance', icon: 'performance', build: buildPerformance},
  {id: 'downloads', label: 'Downloads', icon: 'downloads', build: buildDownloads},
  {id: 'shortcuts', label: 'Shortcuts', icon: 'shortcuts', build: buildShortcuts},
  {id: 'startup', label: 'On startup', icon: 'startup', build: buildStartup},
  {id: 'extensions', label: 'Extensions', icon: 'extensions',
   build: () => {
     const g = buildExtensions();
     extensionsRoute = g.route;
     return g.page;
   },
   route: sub => extensionsRoute?.(sub)},
  // And Chromium's "Import bookmarks and settings": Your data, with
  // Import from another browser open.
  {id: 'data', label: 'Your data', icon: 'data', build: buildData,
   route: sub => {
     if (sub === 'import' && !document.getElementById('import-dialog')) {
       void openImportDialog();
     }
   }},
  {id: 'about', label: 'About Loafer', icon: 'about', build: buildAbout},
];

const groupsEl = document.querySelector<HTMLElement>('#groups')!;
const pagesEl = document.querySelector<HTMLElement>('#pages')!;
const titleEl = document.querySelector<HTMLElement>('#group-title')!;
const searchEl = document.querySelector<HTMLInputElement>('#search')!;
const noMatch = document.querySelector<HTMLElement>('#no-match')!;
const scrollEl = document.querySelector<HTMLElement>('#scroll')!;

// Each group's page once built, kept: its controls keep their state.
const pages = new Map<string, HTMLElement>();
let current = '';

async function pageOf(g: Group): Promise<HTMLElement> {
  let page = pages.get(g.id);
  if (!page) {
    page = await g.build();
    page.classList.add('group-page');
    page.dataset['group'] = g.id;
    page.dataset['title'] = g.label;  // its heading while searching
    page.hidden = true;
    pagesEl.appendChild(page);
    pages.set(g.id, page);
  }
  return page;
}

// A route: a group's id, and a place in it after a slash.
async function show(route: string) {
  const [id, ...rest] = route.split('/');
  const sub = rest.join('/');
  const g = GROUPS.find(x => x.id === id) || GROUPS[0]!;
  current = g.id;
  for (const b of groupsEl.querySelectorAll<HTMLElement>('.group')) {
    const on = b.dataset['group'] === g.id;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    if (on) {
      b.scrollIntoView({block: 'nearest'});  // the list scrolls in a low window
    }
  }
  const page = await pageOf(g);
  if (current !== g.id) {
    return;  // another was chosen meanwhile
  }
  for (const p of pages.values()) {
    p.hidden = p !== page;
  }
  titleEl.textContent = g.label;
  titleEl.hidden = false;
  scrollEl.scrollTop = 0;
  g.route?.(sub);
  // A dialog opened by a route isn't a place to come back to.
  const keep = sub && !DIALOGS.has(`${g.id}/${sub}`);
  const hash = keep ? `#${g.id}/${sub}` : `#${g.id}`;
  if (location.hash !== hash) {
    history.replaceState(null, '', hash);
  }
}

for (const g of GROUPS) {
  const b = document.createElement('button');
  b.className = 'group';
  b.dataset['group'] = g.id;
  b.setAttribute('role', 'tab');
  b.append(icon(g.icon), document.createTextNode(g.label));
  b.addEventListener('click', () => {
    searchEl.value = '';
    search();
    show(g.id);
  });
  groupsEl.appendChild(b);
}

// --- search: every group's rows, those that match, under their group -----
async function search() {
  const q = searchEl.value.trim().toLowerCase();
  document.body.classList.toggle('searching', !!q);
  // Search hides with its own class, never with |hidden|: a group hides
  // rows itself -- a relaunch offer, an administrator's note -- and
  // clearing the search used to show them all (LOAF-269).
  if (!q) {
    for (const r of pagesEl.querySelectorAll<HTMLElement>('.search-miss')) {
      r.classList.remove('search-miss');
    }
    noMatch.hidden = true;
    for (const b of groupsEl.querySelectorAll<HTMLElement>('.group')) {
      b.classList.remove('dim');
    }
    show(current || GROUPS[0]!.id);
    return;
  }
  // Every group is built, so all of them are searched.
  await Promise.all(GROUPS.map(pageOf));
  if (searchEl.value.trim().toLowerCase() !== q) {
    return;
  }
  let any = false;
  for (const g of GROUPS) {
    const page = pages.get(g.id)!;
    let found = false;
    // A row its group keeps hidden isn't a match either.
    for (const r of page.querySelectorAll<HTMLElement>('.row')) {
      const hit = !r.hidden && (r.dataset['search'] || '').includes(q);
      r.classList.toggle('search-miss', !hit);
      found = found || hit;
    }
    // A card with nothing left in it goes, and so do headings and notes.
    for (const c of page.querySelectorAll<HTMLElement>('.card')) {
      c.classList.toggle('search-miss', ![...c.querySelectorAll<HTMLElement>('.row')].some(
          r => !r.hidden && !r.classList.contains('search-miss')));
    }
    for (const h of page.querySelectorAll<HTMLElement>('.sub-heading, .note')) {
      h.classList.add('search-miss');
    }
    page.hidden = !found;
    groupsEl.querySelector(`.group[data-group="${g.id}"]`)?.classList.toggle('dim', !found);
    any = any || found;
  }
  titleEl.hidden = true;
  noMatch.hidden = any;
}
searchEl.addEventListener('input', () => search());
searchEl.addEventListener('keydown', e => {
  if (e.key === 'Escape' && searchEl.value) {
    searchEl.value = '';
    search();
    e.stopPropagation();
  }
});

// --- the command bar's @settings (LOAF-315) ---------------------------------
// The bar asks a copy of this page loaded hidden for it (?index): every row
// a group shows, as it is now, and a switch flipped. The window takes the
// bar's choice as a route: "row/<key>" there, ringed; "search/<text>".
const INDEX_MODE = new URLSearchParams(location.search).has('index');
// Never shown, so never hidden while it waits for colours (settings.css).
document.documentElement.classList.toggle('index', INDEX_MODE);

// A row's key: its id, or its group and label -- the same in the window and
// in the hidden page, both built by this code.
function rowKey(groupId: string, r: HTMLElement): string {
  if (r.id) {
    return r.id;
  }
  const label = r.querySelector('.row-label')?.textContent || '';
  return `${groupId}:${label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

// The rows a group's page shows: not those it keeps hidden, nor those in a
// view inside it that isn't open (an extension's details, a site's page).
function shownRows(page: HTMLElement): HTMLElement[] {
  return [...page.querySelectorAll<HTMLElement>('.row')].filter(r => {
    const hidden = r.closest<HTMLElement>('[hidden]');
    return !hidden || hidden === page;
  });
}

// A row's few choices side by side, when they may be changed from outside the
// window: not ones that ask first, nor locked (LOAF-670).
function choicesOf(r: HTMLElement): HTMLButtonElement[] {
  if (r.dataset['noBarFlip'] || r.closest('.card.locked')) {
    return [];
  }
  const all = [...r.querySelectorAll<HTMLButtonElement>(':scope > .seg > button')];
  return all.some(b => b.disabled) ? [] : all;
}

async function settingsIndex() {
  await Promise.all(GROUPS.map(pageOf));
  const groups = GROUPS.map(g => ({id: g.id, label: g.label, icon: lucideName(g.icon)}));
  const rows = [];
  for (const g of GROUPS) {
    const page = pages.get(g.id)!;
    let heading = '';
    const shown = new Set(shownRows(page));
    for (const e of page.querySelectorAll<HTMLElement>('.sub-heading, .row')) {
      if (e.classList.contains('sub-heading')) {
        heading = e.textContent || '';
        continue;
      }
      if (!shown.has(e)) {
        continue;
      }
      const sw = e.querySelector<HTMLButtonElement>('.toggle');
      const radio = e.classList.contains('radio-row');
      const locked = !!e.closest('.card.locked') || !!sw?.disabled;
      rows.push({
        key: rowKey(g.id, e),
        label: e.querySelector('.row-label')?.textContent || '',
        sub: e.querySelector('.row-sub')?.textContent || '',
        search: e.dataset['search'] || '',
        group: g.id,
        heading,
        kind: sw ? 'toggle' : radio ? 'choice' : e.classList.contains('link') ? 'link' : 'row',
        on: sw ? sw.classList.contains('on') : radio ? !!e.querySelector('.radio.on') : false,
        flip: !!sw && !e.dataset['noBarFlip'] && !locked,
        options: choicesOf(e).map(b => b.textContent || ''),
        option: choicesOf(e).findIndex(b => b.classList.contains('on')),
      });
    }
  }
  return {groups, rows};
}

function findRow(key: string): {g: Group, row: HTMLElement}|null {
  for (const g of GROUPS) {
    const page = pages.get(g.id);
    const row = page && shownRows(page).find(r => rowKey(g.id, r) === key);
    if (row) {
      return {g, row};
    }
  }
  return null;
}

callbackRouter.getIndex.addListener(() => settingsIndex());
callbackRouter.flipRow.addListener(async (key: string) => {
  await Promise.all(GROUPS.map(pageOf));
  const found = findRow(key);
  const sw = found?.row.querySelector<HTMLButtonElement>('.toggle');
  if (!found || !sw || found.row.dataset['noBarFlip'] || sw.disabled ||
      found.row.closest('.card.locked')) {
    return {ok: false, on: false};
  }
  sw.click();
  return {ok: true, on: sw.classList.contains('on')};
});

// What's new's (LOAF-670): set, not flipped, so a change made in the window
// meanwhile isn't turned round.
callbackRouter.setRow.addListener(async (key: string, value: number) => {
  await Promise.all(GROUPS.map(pageOf));
  const row = findRow(key)?.row;
  const sw = row?.querySelector<HTMLButtonElement>('.toggle');
  if (!row || (sw && (row.dataset['noBarFlip'] || sw.disabled || row.closest('.card.locked')))) {
    return {ok: false, value: 0};
  }
  if (sw) {
    if (sw.classList.contains('on') !== (value === 1)) {
      sw.click();
    }
    return {ok: true, value: sw.classList.contains('on') ? 1 : 0};
  }
  const choices = choicesOf(row);
  if (!choices[value]) {
    return {ok: false, value: 0};
  }
  if (!choices[value].classList.contains('on')) {
    choices[value].click();
  }
  return {ok: true, value: choices.findIndex(b => b.classList.contains('on'))};
});

// The window, sent to a row: its group, the row scrolled to and ringed until
// the next click.
async function showRow(key: string) {
  await Promise.all(GROUPS.map(pageOf));
  const found = findRow(key);
  if (!found) {
    show(key.split(':')[0] || '');
    return;
  }
  await show(found.g.id);
  for (const r of pagesEl.querySelectorAll('.row.found')) {
    r.classList.remove('found');
  }
  found.row.classList.add('found');
  found.row.scrollIntoView({block: 'center'});
  document.addEventListener('pointerdown', () => found.row.classList.remove('found'),
                            {once: true, capture: true});
}

// A route from outside: a group ("privacy", "extensions/<id>"), or one of the
// bar's: "row/<key>", "search/<text>".
function route(r: string) {
  if (r.startsWith('row/')) {
    searchEl.value = '';
    search();
    void showRow(r.slice(4));
    return;
  }
  if (r.startsWith('search/')) {
    searchEl.value = r.slice(7);
    search();
    return;
  }
  searchEl.value = '';
  search();
  show(r);
}

// --- the window ------------------------------------------------------------
// Windows draws the window's buttons over the top right (LOAF-481): no dots
// here, and the page keeps clear of them.
const frameButtons = loadTimeData.valueExists('loaferFrameButtons') &&
    loadTimeData.getBoolean('loaferFrameButtons');
document.documentElement.classList.toggle('frame-buttons', frameButtons);
document.querySelector('#wc-close')!.addEventListener('click', () => handler.close());
document.querySelector('#wc-min')!.addEventListener('click', () => handler.minimize());
document.querySelector('#wc-max')!.addEventListener('click', () => handler.toggleMaximize());
document.addEventListener('keydown', e => {
  // Ctrl+W closes the window, as it would a tab; Ctrl+F finds a setting.
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w') {
    e.preventDefault();
    void leaveCreator().then(left => left && handler.close());
  } else if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' &&
             !document.documentElement.classList.contains('creating')) {
    e.preventDefault();
    searchEl.focus();
    searchEl.select();
  }
});

// The interface font (LOAF-326), Look and feel's choice: the whole window
// follows it as it changes.
watchPrefs(prefs => {
  document.documentElement.style.setProperty('--loafer-ui-font', prefs.uiFontStack);
});

let lastLook: Look|null = null;
function applyLook(look: Look) {
  lastLook = look;
  const root = document.documentElement.style;
  for (const [name, value] of spaceVars(look.color, look.text, look.color2)) {
    root.setProperty(name, value);
    // Windows' buttons in the page's text colour, as its own were.
    if (frameButtons && name === '--on') {
      handler.setButtonsColor(value);
    }
  }
  wearTheme(document.documentElement, look.text);
  // Drawn in the space's colours from here on: the window, held back until
  // now, shows (LOAF-407).
  if (!document.documentElement.classList.contains('ready')) {
    document.documentElement.classList.add('ready');
    handler.showUI();
  }
}
callbackRouter.onLook.addListener(applyLook);
// The person's own themes changed (LOAF-592), here or on another device: the
// window may be in one, and Look and feel lists them.
callbackRouter.onThemes.addListener((themes: string) => {
  setOwnThemes(themes);
  if (lastLook) {
    applyLook(lastLook);
  }
  window.dispatchEvent(new Event('loafer-themes'));
});
// Opened for somewhere: the menu's Extensions, an extension's Manage, the
// command bar's @settings.
// A theme being made is in the way: it's asked about first, if it isn't saved.
callbackRouter.onRoute.addListener(async (r: string) => {
  if (await leaveCreator()) {
    route(r);
  }
});
// A link from one group to another (site_settings.ts' goTo).
window.addEventListener('loafer-settings-route', e => {
  searchEl.value = '';
  search();
  show((e as CustomEvent<string>).detail);
});
callbackRouter.onFrame.addListener((maximized: boolean, shadow: number) => {
  document.documentElement.classList.toggle('maximized', maximized);
  // The card, |shadow| in from the window's edges, its shadow round it
  // (LOAF-204).
  document.documentElement.style.setProperty('--shadow-room', `${shadow}px`);
  document.documentElement.classList.toggle('flat', shadow === 0);
});

// At load: the route the window was opened for, in the fragment. The page
// loaded hidden for the command bar (LOAF-315) builds every group at once,
// to answer it.
let first = '';
try {
  first = decodeURIComponent(location.hash.slice(1));
} catch {
  first = location.hash.slice(1);
}
if (INDEX_MODE) {
  void Promise.all(GROUPS.map(pageOf));
} else if (first.startsWith('row/') || first.startsWith('search/')) {
  route(first);
} else {
  show(first || GROUPS[0]!.id);
}
