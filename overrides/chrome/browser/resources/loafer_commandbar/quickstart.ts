// The quick start (LOAF-181): a card with thirteen steps over a new profile's
// first window, drawn in the command bar's popup and colours. Its first step
// picks the theme, the whole window wearing it at once (LOAF-597); the second
// makes the first space with the user -- its name, colour and icon, or which
// of the theme's looks, the window taking them as they're chosen -- and the
// third, "Moving in" (LOAF-527), makes Loafer the default browser and brings things over from
// the one the user had. Every other step is a short line
// with the keys as chips, read live from Settings > Shortcuts, and rings the
// part of the sidebar it's about. Skip or Esc ends it for good, as does the
// last step, whose "Start browsing" turns the card into the command bar.
//
// Keep it current (the standing rule on LOAF-181): a feature that changes
// what a step says changes the step here, and verify-quick-start.mjs's STEPS.
import type {PageHandlerRemote, QuickStartEngine, QuickStartImportState, QuickStartSource} from './loafer_commandbar.mojom-webui.js';
import {LUCIDE} from './lucide_icons.js';
import {SPACE_ICONS} from './space_icons.js';
import {dressSample, isOwnTheme, shownThemeLook, themeById, themeDots, themePicture, THEMES} from '//resources/js/loafer_space_colors.js';

// Part of a step's text: words, or the chip of a command's key by name.
type Bit = string|{key: string}|{keys: string[], sep: string};

interface Step {
  title: string;
  lines: Bit[][];
  // The sidebar's part to ring ("" none).
  part: string;
  // A button of its own beside Next: its label and what it does.
  extra?: {label: string, run: () => void};
  // Its own controls in place of a picture: the themes, the first space, the
  // search.
  custom?: () => HTMLElement;
}

// The palette new spaces take (SpacesService's kPalette), in its order.
const PALETTE = ['#5b8def', '#e0a458', '#4fb286', '#a06cd5', '#e06c75',
                 '#56b6c2', '#c678dd', '#98c379'];
// The first icons of the sidebar's picker.
const ICONS = SPACE_ICONS.slice(0, 12);

let handler: PageHandlerRemote;
let toBar: () => void;
let at = 0;
let keys: {[name: string]: string} = {};
let space = {name: '', color: PALETTE[0]!, icon: 'icon:house'};
// The theme the window's space shows, and which of its looks ("" the first).
let theme = 'loafer';
let look = '';
// After how long unused tabs archive themselves, every space's (0: never) --
// the space editor's choices.
const ARCHIVE_CHOICES: Array<[number, string]> = [
  [0, 'Never'], [6, '6 hours'], [12, '12 hours'], [24, 'A day'], [72, '3 days'],
];
let archiveHours = 0;
let engines: QuickStartEngine[] = [];
let suggest = false;
// A search engine of the user's own (Other…): what it is, and whether its
// form is open.
let custom = {name: '', url: ''};
let customOpen = false;
let saveTimer = 0;
// Whether the guide is on screen: the browser's import news only redraws it
// then.
let active = false;

// "Moving in" (LOAF-527). Whether Loafer opens the system's links ('' until
// the browser says): "default", "not-default", "asked", "policy" or
// "unavailable"; asked, the step looks again every two seconds.
let defaultState = '';
let pollTimer = 0;
// The other browsers' profiles found, and the card chosen: an index in
// |sources|, or FILE for a bookmarks file.
let sources: QuickStartSource[] = [];
let sourcesFound = false;
const FILE = -2;
let picked = -1;
// The pills on: "bookmarks", "history", "search", "autofill", "passwords".
let items = new Set<string>();
// How bringing things over goes, from the browser (OnImport); |brought|,
// once Bring over (or a file) was pressed, when what came replaces the
// picker -- a passwords file picked beside it leaves the picker be;
// |another|, the picker again after it's done.
let importing: QuickStartImportState|null = null;
let brought = false;
let another = false;

const card = document.querySelector<HTMLElement>('#guide')!;

function steps(): Step[] {
  return [
    {title: 'Welcome to Loafer', part: '', lines: [], custom: themePicker},
    {title: 'Make your first space', part: 'spaces', lines: [], custom: spaceMaker},
    {title: 'Moving in', part: '', lines: [], custom: movingIn},
    {title: 'Pick your search', part: 'address', lines: [], custom: searchPicker},
    {title: 'Spaces keep things apart', part: 'spaces', lines: [
      ['Make another with + at the bottom of the sidebar. Switch with the icons there, a sideways swipe, or ',
       {keys: ['previousSpace', 'nextSpace'], sep: ' '}, '. Alt+1…9 picks one by its place.'],
      ['Click a space\'s name to change its name, icon and colour, or give it a profile of its own: separate logins, so Work can be signed in to other accounts than Home.'],
    ]},
    {title: 'A command bar, not an address bar', part: 'address', lines: [
      [{key: 'commandBar'}, ' opens it on the page you\'re on, ', {key: 'newTab'}, ' opens it empty. Type to search your history or the web.'],
      ['Type a site\'s name, like "you", and press Tab to search that site. @tabs, @history, @settings and @spaces search just those.'],
      [{key: 'screenshot'}, ' takes a screenshot of the page, saved and copied. Type "screenshot" for the whole page, top to bottom.'],
    ]},
    {title: 'Keep what you come back to', part: 'pins', lines: [
      [{key: 'pin'}, ' pins the tab you\'re on. A pin stays in its space and opens where you left off; put pins in folders.'],
      ['Tabs below the line stay until you clear them, or archive themselves if you chose a time. ', {key: 'clearSpace'}, ' clears them now.'],
      ['Right-click a tab to unload it, or every other one, and free its memory until you open it again. A space\'s icon unloads the whole space.'],
    ]},
    {title: 'Two pages at once', part: '', lines: [
      [{key: 'split'}, ' and choose the second page, or drag a tab onto the page\'s edge. In the sidebar the pair is one row.'],
      [{key: 'separate'}, ' separates them, keeping both tabs.'],
    ]},
    {title: 'What\'s playing', part: 'player', lines: [
      ['Music or a video in another tab shows at the bottom of the sidebar: hover it for its controls, click it to go back to its tab.'],
      ['Switch away from a playing video and it pops out into a small window.'],
      [{key: 'pip'}, ' pops the video you\'re watching out on purpose and brings it back in. The button in a video\'s top right corner pops it out too.'],
    ]},
    {title: 'Out of the way', part: 'sidebar', lines: [
      [{key: 'sidebar'}, ' hides the sidebar, and the page gets the whole window.'],
      ['Touch the window\'s left edge with the pointer and the sidebar slides out at once; it goes when you move away.'],
    ]},
    {title: 'Downloads and history', part: 'downloads', lines: [
      [{key: 'downloads'}, ', the button at the bottom left, or a swipe past your first space. A card above your spaces shows how far a download is. Drag a finished one onto a folder to put it there.'],
      [{key: 'history'}, ' searches your history in the command bar, your latest pages first. All history, at the bottom, shows the whole page.'],
    ]},
    {title: 'Nothing goes to Google until you say', part: 'sitecontrols', lines: [
      ['The Chrome Web Store and Widevine (what Netflix and Spotify need) stay off until you want them. Ads and trackers are blocked from the start. The button beside the address shows what a site may do, and what it had blocked.'],
      [{key: 'private'}, ' opens a private window, and nothing of it is kept.'],
    ], extra: {label: 'Open Privacy settings', run: () => handler.quickStartOpenSettings('privacy')}},
    {title: 'Make it yours', part: 'menu', lines: [
      [{key: 'settings'}, ' opens Settings: the theme or your own, the top buttons, the space around the page, the font, Memory Saver, and every shortcut.'],
      ['Something wrong, or an idea? Type "report" in the command bar.'],
      ['This guide is in ⋯ > Help > Quick start whenever you want it again.'],
    ]},
  ];
}

// --- Drawing ----------------------------------------------------------------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''):
    HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) {
    e.className = cls;
  }
  if (text) {
    e.textContent = text;
  }
  return e;
}

function iconSvg(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'qs-icon');
  const shapes = SPACE_ICONS.find(([n]) => n === name)?.[1] || [];
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v);
    }
    svg.appendChild(shape);
  }
  return svg;
}

// One of the command bar's Lucide icons (lucide_icons.ts).
function lucideSvg(name: string, cls = 'qs-icon'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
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

function chip(name: string): HTMLElement {
  // Chromium spells some keys out: Ctrl+Comma reads as Ctrl+,.
  const key = keys[name]?.replace(/\bComma\b/, ',').replace(/\bPeriod\b/, '.');
  return el('span', key ? 'qs-key' : 'qs-key off', key || 'not set');
}

function line(bits: Bit[]): HTMLElement {
  const p = el('p', 'qs-line');
  for (const bit of bits) {
    if (typeof bit === 'string') {
      p.append(bit);
    } else if ('key' in bit) {
      p.append(chip(bit.key));
    } else {
      bit.keys.forEach((k, i) => {
        if (i) {
          p.append(bit.sep);
        }
        p.append(chip(k));
      });
    }
  }
  return p;
}

// A small drawing of the window: the sidebar, its parts, the page. The
// step's part is drawn in the text colour, the rest faint.
function picture(part: string): HTMLElement {
  const box = el('div', 'qs-pic');
  const side = el('div', 'qs-pic-side');
  const rows: Array<[string, string]> = [
    ['address', 'qs-pic-row qs-pic-address'], ['', 'qs-pic-row'],
    ['pins', 'qs-pic-row qs-pic-pin'], ['pins', 'qs-pic-row qs-pic-pin'],
    ['', 'qs-pic-row short'], ['', 'qs-pic-row short'],
  ];
  for (const [p, cls] of rows) {
    side.appendChild(el('div', cls + (p && p === part ? ' on' : '')));
  }
  const grow = el('div', 'qs-pic-grow');
  side.appendChild(grow);
  side.appendChild(el('div', 'qs-pic-row qs-pic-player' + (part === 'player' ? ' on' : '')));
  const foot = el('div', 'qs-pic-foot');
  foot.append(el('span', part === 'downloads' ? 'qs-dot on' : 'qs-dot'),
              el('span', part === 'spaces' ? 'qs-dots on' : 'qs-dots'),
              el('span', 'qs-dot'));
  side.appendChild(foot);
  const page = el('div', 'qs-pic-page');
  if (part === '') {
    page.classList.add('split');
    page.append(el('div', 'qs-pic-half'), el('div', 'qs-pic-half'));
  }
  box.append(side, page);
  if (part === 'sidebar') {
    box.classList.add('hidden-side');
  }
  return box;
}

// The first step: the themes Loafer comes with, the window's lit. One made in
// Settings is worn as any other, but has no card here.
function themePicker(): HTMLElement {
  const wrap = el('div', 'qs-look');
  wrap.appendChild(el('p', 'qs-line', 'Pick how it looks. You can change it any time, or make your own in Settings.'));
  const grid = el('div', 'qs-themes');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-label', 'Theme');
  for (const t of THEMES.filter(t => !isOwnTheme(t))) {
    const b = el('button', 'qs-theme' + (t.id === theme ? ' on' : ''));
    b.id = `qs-theme-${t.id}`;
    b.dataset['theme'] = t.id;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(t.id === theme));
    const pic = themePicture();
    dressSample(pic, t);
    const caption = el('span', 'qs-theme-caption');
    caption.append(el('span', 'qs-theme-name', t.name), themeDots(t));
    b.append(pic, caption);
    b.addEventListener('click', () => {
      theme = t.id;
      look = '';
      handler.quickStartSetTheme(t.id);
      render();
    });
    grid.appendChild(b);
  }
  wrap.appendChild(grid);
  return wrap;
}

// The second: the first space, made with the user. In a theme with looks of
// its own those are the choice, not a colour; and an icon only where the theme
// shows one, else the name's first letter.
function spaceMaker(): HTMLElement {
  const worn = themeById(theme);
  const looks = worn?.looks || [];
  const hasIcons = !worn || worn.values.icon || worn.parts['spaces'] === 'icons';
  const wrap = el('div', 'qs-space');
  const preview = el('div', 'qs-space-preview');
  const letter = () => [...(space.name.trim() || 'Home')][0]!.toUpperCase();
  if (looks.length) {
    preview.classList.add('themed');
  } else {
    preview.style.background = space.color;
  }
  if (hasIcons) {
    const iconName = space.icon.startsWith('icon:') ? space.icon.slice(5) : 'house';
    preview.appendChild(iconSvg(iconName));
  } else {
    preview.textContent = letter();
  }
  const right = el('div', 'qs-space-right');
  right.appendChild(el('p', 'qs-line', 'Spaces keep your tabs apart: one for work, one for home, one for anything. Start with your first.'));
  const name = el('input', 'qs-name');
  name.id = 'qs-name';
  name.value = space.name;
  name.placeholder = 'Home';
  name.maxLength = 40;
  name.setAttribute('aria-label', 'Name of your first space');
  name.addEventListener('input', () => {
    space.name = name.value;
    if (!hasIcons) {
      preview.textContent = letter();
    }
    save();
  });
  const colours = el('div', 'qs-swatches');
  for (const c of PALETTE) {
    const b = el('button', 'qs-swatch' + (c === space.color ? ' on' : ''));
    b.style.background = c;
    b.setAttribute('aria-label', `Colour ${c}`);
    b.dataset['color'] = c;
    b.addEventListener('click', () => {
      space.color = c;
      save();
      render();
    });
    colours.appendChild(b);
  }
  const shown = shownThemeLook(theme, look);
  const pills = el('div', 'qs-choices qs-looks');
  for (const l of looks) {
    const b = el('button', 'qs-choice qs-look-pill' + (l === shown ? ' on' : ''));
    b.id = `qs-look-${l.id}`;
    b.dataset['look'] = l.id;
    b.setAttribute('aria-pressed', String(l === shown));
    const dot = el('span', 'qs-look-dot');
    dot.style.background = `linear-gradient(135deg, ${l.bg} 50%, ${l.accent} 50%)`;
    b.append(dot, l.name);
    b.addEventListener('click', () => {
      look = l.id;
      handler.quickStartSetLook(l.id);
      render();
    });
    pills.appendChild(b);
  }
  const icons = el('div', 'qs-icons');
  for (const [n] of ICONS) {
    const b = el('button', 'qs-icon-btn' + (space.icon === `icon:${n}` ? ' on' : ''));
    b.setAttribute('aria-label', n);
    b.dataset['icon'] = n;
    b.appendChild(iconSvg(n));
    b.addEventListener('click', () => {
      space.icon = `icon:${n}`;
      save();
      render();
    });
    icons.appendChild(b);
  }
  // Tabs below the line: kept, or archived after a while
  // (2026-10-15). For every space, as in the space editor.
  const archive = el('div', 'qs-archive');
  archive.appendChild(el('span', 'qs-archive-label', 'Close unused tabs after'));
  const choices = el('div', 'qs-choices');
  for (const [hours, label] of ARCHIVE_CHOICES) {
    const b = el('button', 'qs-choice' + (hours === archiveHours ? ' on' : ''), label);
    b.dataset['hours'] = String(hours);
    b.addEventListener('click', () => {
      archiveHours = hours;
      handler.quickStartSetArchive(hours);
      render();
    });
    choices.appendChild(b);
  }
  archive.appendChild(choices);
  right.append(name, looks.length ? pills : colours, ...(hasIcons ? [icons] : []), archive);
  wrap.append(preview, right);
  return wrap;
}

// What each engine does with a search, shown on its card (the maintainer chose
// cards that say so, 2026-10-15). Checked against the engines' own pages that
// day: Ecosia anonymises IP addresses after up to 7 days and keeps no profiles;
// Kagi doesn't tie searches to the account, but needs a sign-in; Qwant's
// results come partly from Staan, the index it builds with Ecosia. Recheck
// when an engine's policy changes; the reasons are on LOAF-181.
type Privacy = 'good'|'mid'|'bad';
const ENGINE_INFO: Record<string, {label: string, privacy: Privacy, line: string, facts: string[]}> = {
  duckduckgo: {label: 'No tracking', privacy: 'good', facts: ['Free', 'US'],
               line: 'Doesn\'t keep your searches or build a profile. Results mostly from Bing.'},
  brave: {label: 'No tracking', privacy: 'good', facts: ['Free', 'Own index', 'US'],
          line: 'Its own index of the web, so it doesn\'t lean on Google or Bing.'},
  startpage: {label: 'No tracking', privacy: 'good', facts: ['Free', 'EU'],
              line: 'Google\'s results, fetched for you, so Google never sees who asked.'},
  qwant: {label: 'No tracking', privacy: 'good', facts: ['Free', 'EU'],
          line: 'European, no ad profiling. Results from Bing and its own European index.'},
  ecosia: {label: 'Kept 7 days', privacy: 'mid', facts: ['Free', 'EU'],
           line: 'Plants trees with its income. No profile; your IP address is kept up to a week.'},
  mojeek: {label: 'No tracking', privacy: 'good', facts: ['Free', 'Own index', 'UK'],
           line: 'A small independent index of its own. No suggestions as you type.'},
  kagi: {label: 'No ads', privacy: 'good', facts: ['Paid', 'US'],
         line: 'Paid, no ads. Doesn\'t tie searches to you, but you sign in to search.'},
  google: {label: 'Tracks you', privacy: 'bad', facts: ['Free', 'US'],
           line: 'The biggest index. Your searches feed Google\'s profile of you for ads.'},
};

// The search step (2026-10-15): a new profile searches with nothing
// until an engine is chosen, so the guide offers the common ones -- the
// private ones first, Google last -- as cards with their own icons, built in,
// and what each does with a search; an engine of the user's own; and the
// engine's suggestions, off unless switched on, saying what that sends.
function searchPicker(): HTMLElement {
  const wrap = el('div', 'qs-search');
  wrap.appendChild(el('p', 'qs-line', 'What the command bar searches with. Each says what it does with your searches; you can change it in Settings.'));
  const list = el('div', 'qs-engines');
  for (const e of engines) {
    const b = el('button', 'qs-engine' + (e.current && !customOpen ? ' on' : ''));
    b.dataset['engine'] = e.key;
    const icon = el('img', 'qs-engine-ic');
    icon.src = `engines/${e.key}.png`;
    icon.alt = '';
    const body = el('div', 'qs-engine-body');
    const head = el('div', 'qs-engine-head');
    head.appendChild(el('span', 'qs-engine-name', e.name));
    const info = ENGINE_INFO[e.key];
    if (info) {
      head.appendChild(el('span', `qs-privacy ${info.privacy}`, info.label));
      const facts = el('div', 'qs-engine-facts');
      for (const f of info.facts) {
        facts.appendChild(el('span', '', f));
      }
      body.append(head, el('div', 'qs-engine-desc', info.line), facts);
    } else {
      body.appendChild(head);
    }
    b.append(icon, body);
    b.addEventListener('click', () => {
      customOpen = false;
      for (const x of engines) {
        x.current = x.key === e.key;
      }
      handler.quickStartSetSearch(e.key);
      render();
    });
    list.appendChild(b);
  }
  const usingCustom = !engines.some(e => e.current) && !!custom.url;
  const other = el('button', 'qs-engine qs-engine-other' + (customOpen || usingCustom ? ' on' : ''));
  other.dataset['engine'] = 'other';
  other.append(el('span', 'qs-engine-name', usingCustom && !customOpen ? custom.name || 'Your own' : 'Other…'),
               el('span', 'qs-engine-desc', usingCustom && !customOpen ? custom.url : 'An engine of your own, like your SearXNG'));
  other.addEventListener('click', () => {
    customOpen = true;
    render();
    card.querySelector<HTMLInputElement>('#qs-custom-url')?.focus();
  });
  list.appendChild(other);
  wrap.appendChild(list);

  if (customOpen) {
    const form = el('div', 'qs-custom');
    const name = el('input', 'qs-field');
    name.id = 'qs-custom-name';
    name.placeholder = 'Name, like SearXNG';
    name.value = custom.name;
    const url = el('input', 'qs-field');
    url.id = 'qs-custom-url';
    url.placeholder = 'https://example.com/search?q=%s';
    url.value = custom.url;
    const use = el('button', 'qs-btn main', 'Use');
    use.id = 'qs-custom-use';
    const error = el('p', 'qs-error');
    error.id = 'qs-custom-error';
    use.addEventListener('click', async () => {
      const {error: why} = await handler.quickStartSetCustomSearch(name.value, url.value);
      if (why) {
        error.textContent = why;
        return;
      }
      custom = {name: name.value.trim() || new URL(url.value.trim().replace('%s', 'x')).host,
                url: url.value.trim()};
      for (const x of engines) {
        x.current = false;
      }
      customOpen = false;
      render();
    });
    const row = el('div', 'qs-custom-row');
    row.append(url, use);
    form.append(name, row, error,
                el('p', 'qs-hint', 'Put %s where your search words go.'));
    wrap.appendChild(form);
  }

  // A switch, as in Loafer's Settings.
  const sw = el('button', 'qs-switch' + (suggest ? ' on' : ''));
  sw.id = 'qs-suggest';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', String(suggest));
  sw.appendChild(el('span', 'qs-knob'));
  const toggle = el('div', 'qs-toggle');
  const text = el('div', 'qs-toggle-text');
  text.append(el('span', 'qs-toggle-label', 'Search suggestions as you type'),
              el('span', 'qs-toggle-note',
                 'Your search engine then gets everything you type in the command bar, as you type it, ' +
                 'before you press Enter. Off, nothing leaves Loafer until you do.'));
  toggle.append(text, sw);
  const flip = () => {
    suggest = !suggest;
    handler.quickStartSetSuggest(suggest);
    sw.classList.toggle('on', suggest);
    sw.setAttribute('aria-checked', String(suggest));
  };
  sw.addEventListener('click', e => {
    e.stopPropagation();
    flip();
  });
  toggle.addEventListener('click', flip);
  wrap.appendChild(toggle);
  return wrap;
}

// --- Moving in (LOAF-527) ---------------------------------------------------
// The mockup the maintainer picked, 2026-12-14: Loafer as the default
// browser in a row of its own; under it a card per browser profile found,
// the system's default browser first and chosen, and "A file"; pills for
// what to bring, bookmarks and history on; Bring over, a progress bar, and
// what came. Passwords from Chrome's family come as the file it exports.

// A card's tile when the browser's own icon isn't found: its letter, in a
// colour near the browser's own.
const TILE_COLOURS: Record<string, string> = {
  chrome: '#1a73e8', edge: '#0c7cd5', brave: '#fb542b', vivaldi: '#ef3939',
  chromium: '#4c8bf5', firefox: '#ff7139',
};

const ITEM_NAMES: Array<[string, string]> = [
  ['bookmarks', 'Bookmarks'], ['history', 'History'], ['search', 'Search engines'],
  ['autofill', 'Autofill'], ['passwords', 'Passwords'],
];

function source(): QuickStartSource|undefined {
  return picked >= 0 ? sources[picked] : undefined;
}

function supports(s: QuickStartSource, item: string): boolean {
  return !!(s as unknown as Record<string, boolean>)[item];
}

// A card chosen: bookmarks and history on, the rest off.
function pick(i: number) {
  picked = i;
  items = new Set();
  const s = source();
  for (const item of ['bookmarks', 'history']) {
    if (s && supports(s, item)) {
      items.add(item);
    }
  }
}

function defaultRow(): HTMLElement {
  const row = el('div', 'qs-row qs-default');
  row.id = 'qs-mi-default-row';
  row.dataset['state'] = defaultState;
  const done = defaultState === 'default';
  const ic = el('span', 'qs-row-ic' + (done ? ' done' : ''));
  ic.appendChild(lucideSvg(done ? 'check' : 'link'));
  const text = el('div', 'qs-row-text');
  let title = 'Open links in Loafer';
  let note = 'Links from email and other apps open here.';
  let button = '';
  switch (defaultState) {
    case 'not-default':
      button = 'Make default';
      break;
    case 'asked':
      title = 'Pick Loafer in Windows\' settings';
      note = 'Under Default apps › Loafer, press "Set default". This card updates once it\'s done.';
      button = 'Open again';
      break;
    case 'default':
      title = 'Loafer opens your links';
      note = 'Change it any time in Settings › Startup.';
      break;
    case 'policy':
      note = 'Your administrator decides which browser opens links on this computer.';
      break;
    case 'unavailable':
      note = 'Loafer can\'t set this here: choose it in your system\'s settings.';
      break;
  }
  text.append(el('span', 'qs-row-title', title), el('span', 'qs-row-note', note));
  row.append(ic, text);
  if (button) {
    const b = el('button', 'qs-btn' + (defaultState === 'not-default' ? ' main' : ''), button);
    b.id = 'qs-mi-default';
    b.addEventListener('click', async () => {
      b.disabled = true;
      const {state} = await handler.quickStartMakeDefault();
      setDefault(state);
    });
    row.appendChild(b);
  }
  return row;
}

function setDefault(state: string) {
  if (state === defaultState) {
    return;
  }
  defaultState = state;
  if (active && steps()[at]?.custom === movingIn) {
    render();
  }
}

// A source's card: the browser's own icon or its letter, its name, and the
// profile's name only when that browser has more than one
// (2026-12-14): a lone profile's is mostly Chromium's own "Profile 1".
function sourceCard(s: QuickStartSource, i: number): HTMLElement {
  const b = el('button', 'qs-engine qs-source' + (i === picked ? ' on' : ''));
  b.dataset['source'] = s.key;
  b.dataset['index'] = String(i);
  if (s.icon) {
    const icon = el('img', 'qs-engine-ic');
    icon.src = s.icon;
    icon.alt = '';
    b.appendChild(icon);
  } else {
    const tile = el('span', 'qs-tile', (s.name[0] || '?').toUpperCase());
    tile.style.background = TILE_COLOURS[s.key] || PALETTE[i % PALETTE.length]!;
    b.appendChild(tile);
  }
  const body = el('div', 'qs-engine-body');
  const head = el('div', 'qs-engine-head');
  head.appendChild(el('span', 'qs-engine-name', s.name));
  if (s.isDefault) {
    head.appendChild(el('span', 'qs-privacy good', 'Your default'));
  }
  body.appendChild(head);
  if (s.profile && sources.filter(t => t.key === s.key).length > 1) {
    body.appendChild(el('div', 'qs-engine-desc', s.profile));
  }
  b.appendChild(body);
  b.addEventListener('click', () => {
    pick(i);
    render();
  });
  return b;
}

function fileCard(): HTMLElement {
  const b = el('button', 'qs-engine qs-source' + (picked === FILE ? ' on' : ''));
  b.dataset['source'] = 'file';
  const tile = el('span', 'qs-tile file');
  tile.appendChild(lucideSvg('file'));
  const body = el('div', 'qs-engine-body');
  body.append(el('span', 'qs-engine-name', 'A file'),
              el('div', 'qs-engine-desc', 'Bookmarks exported as HTML'));
  b.append(tile, body);
  b.addEventListener('click', () => {
    pick(FILE);
    render();
  });
  return b;
}

// Where each of Chrome's family exports its passwords.
function exportSteps(s: QuickStartSource): string {
  switch (s.key) {
    case 'chrome':
    case 'chromium':
      return `In ${s.name}, open Settings › Passwords › Settings, and press `;
    case 'edge':
      return 'In Edge, open Settings › Passwords, then ⋯ beside Saved passwords, and press ';
    case 'brave':
      return 'In Brave, open Settings › Autofill and passwords › Password Manager › Settings, and press ';
    default:
      return `In ${s.name}, open its passwords in Settings, and press `;
  }
}

function passwordsBlock(s: QuickStartSource): HTMLElement {
  const box = el('div', 'qs-passwords');
  box.id = 'qs-mi-passwords';
  box.appendChild(el('p', 'qs-line',
      `${s.name} keeps your passwords locked to itself, so they come over as a file:`));
  const ol = el('ol', 'qs-steps');
  const first = el('li');
  first.append(exportSteps(s), el('b', '', 'Export passwords'), '.');
  ol.append(first, el('li', '', 'Pick the file it saved here.'),
            el('li', '', 'Delete the file afterwards: anyone with it can read your passwords.'));
  const choose = el('button', 'qs-btn', 'Choose file…');
  choose.id = 'qs-mi-passwords-file';
  choose.addEventListener('click', () => handler.quickStartImportFile('passwords', s.index));
  box.append(ol, choose);
  if (importing && importing.from === s.name && importing.passwords) {
    const done = el('p', 'qs-hint', `${count(importing.passwords, 'password', 'passwords')} brought over.`);
    done.id = 'qs-mi-passwords-done';
    box.appendChild(done);
  }
  return box;
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

// What came, as a sentence: "214 bookmarks, 3,412 pages of history and 58
// passwords".
function cameOver(s: QuickStartImportState): string {
  const parts: string[] = [];
  if (s.bookmarks) {
    parts.push(count(s.bookmarks, 'bookmark', 'bookmarks'));
  }
  if (s.history) {
    parts.push(count(s.history, 'page of history', 'pages of history'));
  }
  if (s.search) {
    parts.push(count(s.search, 'search engine', 'search engines'));
  }
  if (s.autofill) {
    parts.push(count(s.autofill, 'autofill entry', 'autofill entries'));
  }
  if (s.passwords) {
    parts.push(count(s.passwords, 'password', 'passwords'));
  }
  if (parts.length < 2) {
    return parts[0] || 'nothing';
  }
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

function progress(s: QuickStartImportState): HTMLElement {
  const box = el('div', 'qs-import');
  box.id = 'qs-mi-progress';
  // The bar fills by the items asked for, the one being read half done.
  const order = ITEM_NAMES.map(([k]) => k).filter(k => items.has(k) || k === s.item);
  const now = Math.max(0, order.indexOf(s.item));
  const bar = el('div', 'qs-bar');
  const fill = el('div', 'qs-bar-fill');
  fill.style.width = `${Math.round(((now + 0.5) / Math.max(1, order.length)) * 100)}%`;
  bar.appendChild(fill);
  const label = el('div', 'qs-section', `Bringing things over from ${s.from}`);
  const name = ITEM_NAMES.find(([k]) => k === s.item)?.[1] || 'Starting';
  box.append(label, bar, el('p', 'qs-line', `${name}… You can go on with the guide meanwhile.`));
  return box;
}

function doneBlock(s: QuickStartImportState): HTMLElement {
  const box = el('div', 'qs-row qs-imported');
  box.id = 'qs-mi-done';
  const ic = el('span', 'qs-row-ic done');
  ic.appendChild(lucideSvg('check'));
  const text = el('div', 'qs-row-text');
  const p = el('p', 'qs-line');
  p.append(`Brought over from ${s.from}: ${cameOver(s)}.`);
  if (s.bookmarks) {
    p.append(' Type a bookmark\'s name in the command bar to open it.');
  }
  if (s.folder && s.space) {
    p.append(` Your bookmarks bar is pinned in ${s.space} as "${s.folder}".`);
  }
  const more = el('button', 'qs-link', 'Bring things from another browser too');
  more.id = 'qs-mi-another';
  more.addEventListener('click', () => {
    another = true;
    brought = false;
    render();
  });
  text.append(p, more);
  box.append(ic, text);
  return box;
}

// No browser found: the files any browser exports.
function filesOnly(): HTMLElement {
  const box = el('div', 'qs-files');
  box.id = 'qs-mi-none';
  box.appendChild(el('p', 'qs-line',
      'No other browser was found on this computer. Your old browser can export them as files:'));
  const rows: Array<[string, string, string]> = [
    ['bookmarks', 'Bookmarks', 'An HTML file from any browser\'s bookmark export'],
    ['passwords', 'Passwords', 'A CSV file from its password export'],
  ];
  for (const [kind, title, note] of rows) {
    const row = el('div', 'qs-row');
    const ic = el('span', 'qs-row-ic');
    ic.appendChild(lucideSvg(kind === 'passwords' ? 'lock' : 'file'));
    const text = el('div', 'qs-row-text');
    text.append(el('span', 'qs-row-title', title), el('span', 'qs-row-note', note));
    const b = el('button', 'qs-btn', 'Choose file…');
    b.id = `qs-mi-file-${kind}`;
    b.addEventListener('click', () => {
      brought = true;
      handler.quickStartImportFile(kind, -1);
    });
    row.append(ic, text, b);
    box.appendChild(row);
  }
  return box;
}

function picker(): HTMLElement {
  const box = el('div', 'qs-picker');
  const list = el('div', 'qs-engines qs-sources');
  list.id = 'qs-mi-sources';
  sources.forEach((s, i) => list.appendChild(sourceCard(s, i)));
  list.appendChild(fileCard());
  box.appendChild(list);

  const s = source();
  if (picked === FILE) {
    const row = el('div', 'qs-bring');
    const b = el('button', 'qs-btn main', 'Choose file…');
    b.id = 'qs-mi-bring';
    b.addEventListener('click', () => {
      brought = true;
      handler.quickStartImportFile('bookmarks', -1);
    });
    row.append(el('span', 'qs-hint', 'An HTML file from any browser\'s bookmark export.'), b);
    box.appendChild(row);
    return box;
  }
  if (!s) {
    return box;
  }
  const pills = el('div', 'qs-choices qs-items');
  pills.id = 'qs-mi-items';
  for (const [item, label] of ITEM_NAMES) {
    if (!supports(s, item)) {
      continue;
    }
    const on = items.has(item);
    const b = el('button', 'qs-choice' + (on ? ' on' : ''));
    b.dataset['item'] = item;
    b.setAttribute('aria-pressed', String(on));
    if (item === 'passwords') {
      b.appendChild(lucideSvg('lock', 'qs-choice-ic'));
    }
    b.append(on ? `${label} ✓` : label);
    b.addEventListener('click', () => {
      if (items.has(item)) {
        items.delete(item);
      } else {
        items.add(item);
      }
      render();
    });
    pills.appendChild(b);
  }
  box.appendChild(pills);
  if (items.has('passwords') && s.passwordsAsFile) {
    box.appendChild(passwordsBlock(s));
  }
  // Chrome's family's passwords go by their own button, above.
  const asked = [...items].filter(i => !(i === 'passwords' && s.passwordsAsFile));
  const row = el('div', 'qs-bring');
  const bring = el('button', 'qs-btn main', 'Bring over');
  bring.id = 'qs-mi-bring';
  bring.disabled = !asked.length;
  bring.addEventListener('click', () => {
    another = false;
    brought = true;
    handler.quickStartImport(s.index, asked);
  });
  row.appendChild(bring);
  box.appendChild(row);
  return box;
}

function movingIn(): HTMLElement {
  const wrap = el('div', 'qs-moving');
  wrap.appendChild(el('p', 'qs-line',
      'Let Loafer open your links, and bring over what you had in your old browser. You can do either later in Settings.'));
  wrap.appendChild(defaultRow());
  wrap.appendChild(el('div', 'qs-section', 'Bring things over from'));
  if (importing?.running) {
    wrap.appendChild(progress(importing));
  } else if (importing && brought && !another && !importing.error) {
    wrap.appendChild(doneBlock(importing));
  } else if (!sourcesFound) {
    wrap.appendChild(el('p', 'qs-hint', 'Looking for other browsers…'));
  } else if (!sources.length) {
    wrap.appendChild(filesOnly());
  } else {
    wrap.appendChild(picker());
  }
  if (importing?.error) {
    const error = el('p', 'qs-error', importing.error);
    error.id = 'qs-mi-error';
    wrap.appendChild(error);
  }
  const link = el('button', 'qs-link', 'Moving from another computer? Import your Loafer');
  link.id = 'qs-mi-loafer';
  link.addEventListener('click', () => handler.quickStartOpenSettings('data'));
  wrap.appendChild(link);
  return wrap;
}

// The browser's news of bringing things over (commandbar.ts, OnImport).
export function quickStartImportChanged(state: QuickStartImportState) {
  importing = state;
  if (active && steps()[at]?.custom === movingIn) {
    render();
  }
}

async function loadMovingIn() {
  const [{state}, {sources: found}] = await Promise.all([
    handler.quickStartDefaultBrowser(), handler.quickStartSources(),
  ]);
  defaultState = state;
  sources = found;
  sourcesFound = true;
  const first = sources.findIndex(s => s.isDefault);
  pick(sources.length ? Math.max(0, first) : -1);
  if (active && steps()[at]?.custom === movingIn) {
    render();
  }
}

// Asked, Windows' Settings is open: look again until it's done.
async function poll() {
  if (!active || defaultState !== 'asked' || steps()[at]?.custom !== movingIn) {
    return;
  }
  const {state} = await handler.quickStartDefaultBrowser();
  setDefault(state);
}

// The space as chosen, a moment after the last change. The window's colours
// follow by themselves: the browser sends them once the sidebar has
// repainted (commandbar.ts, onLook).
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    handler.quickStartSetSpace(space.name, space.color, space.icon);
  }, 120);
}

function render() {
  const list = steps();
  const step = list[at]!;
  const focused = document.activeElement?.id;
  card.textContent = '';
  card.dataset['step'] = String(at + 1);
  card.appendChild(step.custom ? el('div', 'qs-pic-hidden') : picture(step.part));
  const body = el('div', 'qs-body');
  body.appendChild(el('h1', 'qs-title', step.title));
  if (step.custom) {
    body.appendChild(step.custom());
  }
  for (const l of step.lines) {
    body.appendChild(line(l));
  }
  card.appendChild(body);

  const foot = el('div', 'qs-foot');
  const dots = el('div', 'qs-progress');
  list.forEach((_, i) => {
    const d = el('button', i === at ? 'qs-step on' : 'qs-step');
    d.setAttribute('aria-label', `Step ${i + 1}`);
    d.addEventListener('click', () => go(i));
    dots.appendChild(d);
  });
  const skip = el('button', 'qs-skip', 'Skip');
  skip.id = 'qs-skip';
  skip.addEventListener('click', () => finish(false));
  foot.append(dots, skip);
  if (step.extra) {
    const extra = el('button', 'qs-btn', step.extra.label);
    extra.id = 'qs-extra';
    extra.addEventListener('click', step.extra.run);
    foot.appendChild(extra);
  }
  if (at > 0) {
    const back = el('button', 'qs-btn', 'Back');
    back.id = 'qs-back';
    back.addEventListener('click', () => go(at - 1));
    foot.appendChild(back);
  }
  const last = at === list.length - 1;
  const next = el('button', 'qs-btn main', last ? 'Start browsing' : 'Next');
  next.id = 'qs-next';
  next.addEventListener('click', () => last ? finish(true) : go(at + 1));
  foot.appendChild(next);
  card.appendChild(foot);
  // Typing in the name keeps its place across a redraw, and so do a control
  // of "Moving in", redrawn as news comes, and a theme or a look picked.
  const name = focused === 'qs-name' ? card.querySelector<HTMLInputElement>('#qs-name') : null;
  const kept = /^qs-(mi|theme|look)-/.test(focused || '') ? card.querySelector<HTMLElement>(`#${focused}`) : null;
  if (name) {
    name.focus();
    name.setSelectionRange(name.value.length, name.value.length);
  } else if (kept) {
    kept.focus();
  } else {
    (card.querySelector<HTMLElement>(step.custom === spaceMaker ? '#qs-name' : '#qs-next'))?.focus();
  }
  handler.quickStartHighlight(step.part);
}

function go(i: number) {
  at = Math.max(0, Math.min(steps().length - 1, i));
  render();
}

function finish(startBrowsing: boolean) {
  active = false;
  clearInterval(pollTimer);
  document.removeEventListener('keydown', onKey, true);
  handler.quickStartDone(startBrowsing);
  if (startBrowsing) {
    toBar();
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') {
    e.preventDefault();
    // In the custom engine's form, Enter is its Use.
    const inForm = (e.target as HTMLElement).closest('.qs-custom');
    card.querySelector<HTMLElement>(inForm ? '#qs-custom-use' : '#qs-next')?.click();
  }
}

// Shows the guide at its first step. |bar| turns the page back into the
// command bar.
export async function startQuickStart(h: PageHandlerRemote, bar: () => void) {
  handler = h;
  toBar = bar;
  at = 0;
  keys = (await handler.quickStartKeys([
           'commandBar', 'newTab', 'nextSpace', 'previousSpace', 'pin', 'clearSpace',
           'split', 'separate', 'sidebar', 'downloads', 'history', 'private', 'settings',
           'pip', 'screenshot',
         ])).keys;
  const s = await handler.quickStartSpace();
  space = {name: s.name, color: PALETTE.includes(s.color) ? s.color : (s.color || PALETTE[0]!),
           icon: s.icon.startsWith('icon:') ? s.icon : 'icon:house'};
  theme = s.theme;
  look = s.look;
  archiveHours = ARCHIVE_CHOICES.some(([h]) => h === s.archiveHours) ? s.archiveHours : 0;
  const search = await handler.quickStartSearch();
  engines = search.engines;
  suggest = search.suggest;
  custom = {name: search.customName, url: search.customUrl};
  customOpen = false;
  active = true;
  defaultState = '';
  sourcesFound = false;
  another = false;
  if (!importing?.running) {
    importing = null;
    brought = false;
  }
  // Found in the background: the browsers are looked for on disk.
  loadMovingIn();
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 2000);
  document.removeEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  render();
}
