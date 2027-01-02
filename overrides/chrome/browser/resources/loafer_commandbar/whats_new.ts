// What's new (LOAF-279): the release notes, as pages in the quick start's
// card -- one page for each new feature, its icon drawn large, then "And
// also": what got better, what was fixed, and what changed in Chromium. The
// notes come from the browser (ui/loafer/whats_new/whats_new.cc): this run's
// update when the sidebar's card opened it, everything since the last update
// from ⋯ > What's new and Settings > About.
//
// After skipped updates (LOAF-558) the notes come from more than one
// Release: each feature's page names its own ("New in 0.8.66"), an overview
// of the features by Release comes first, and "And also" tags each line with
// its version. The menu's opening ends on "Earlier Releases": one list of
// every Release's features under its heading, a feature opening its page.
//
// What can be set is set here (LOAF-670): a note may name the setting it
// brought. A new feature's page has its switch or its choices; the others'
// are together on "Yours to choose", before "And also". The switches are
// Settings' own, set as they are there; one this system hasn't, or an
// administrator locked, isn't shown. Nothing has to be answered: closed, the
// card leaves all of them as they were.
import type {PageHandlerRemote, WhatsNewNote, WhatsNewSetting} from './loafer_commandbar.mojom-webui.js';
import {LUCIDE} from './lucide_icons.js';
import {SPACE_ICONS} from './space_icons.js';

interface Page {
  // An overview of the features by Release, a new feature, the smaller
  // changes that can be set, or the closing page with the rest.
  overview?: boolean;
  note?: WhatsNewNote;
  choices?: WhatsNewNote[];
  rest?: WhatsNewNote[];
}

// What the card shows: pages to walk through, or the list of Releases.
interface View {
  pages: Page[];
  at: number;
  // The list of every Release.
  list?: boolean;
  // A Release opened from the list: its pages, Back to the list.
  release?: string;
  // The list's scroll, kept while a Release is open.
  scroll?: number;
}

let handler: PageHandlerRemote;
let card: HTMLElement;
let version = '';
let from = '';
let chromium = '';
let notes: WhatsNewNote[] = [];
let all: WhatsNewNote[] = [];
let view: View = {pages: [], at: 0};
let stack: View[] = [];
// The notes' settings that can be changed here, by key, as they are now, and
// what draws the shown ones' controls again.
let settings = new Map<string, WhatsNewSetting>();
let drawn = new Map<string, () => void>();
// Asked and not answered yet: Settings' page, loaded hidden, answers, which
// takes a moment. The pages are made as if every one can be changed, so the
// card needn't wait -- unless its first page has one: then this long, at most.
let pending = false;
let openings = 0;
const SETTINGS_WAIT = 1000;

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

// A space's icon or one of the command bar's own Lucide icons -- the updater's
// note names circle-arrow-up, which no space has -- else the sparkles.
function iconSvg(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'wn-icon');
  svg.setAttribute('aria-hidden', 'true');
  const shapes = SPACE_ICONS.find(([n]) => n === name)?.[1] || LUCIDE[name] ||
                 SPACE_ICONS.find(([n]) => n === 'sparkles')?.[1] || [];
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v);
    }
    svg.appendChild(shape);
  }
  return svg;
}

const GROUPS: Array<[string, string]> = [['new', 'New'], ['better', 'Better'], ['fixed', 'Fixed']];
const WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

// The Release a note came in; an unreleased one is this build's.
const releaseOf = (n: WhatsNewNote) => n.release || version;
// The Releases among |list|, newest first, as the notes are.
const releasesIn = (list: WhatsNewNote[]) => [...new Set(list.map(releaseOf))];
// Whether this opening's notes came in more than one Release.
const spans = () => releasesIn(notes).length > 1;
const since = () => spans() && from ? `Since Loafer ${from}` : `What's new in Loafer ${version}`;

// The smaller changes that can be set, a setting once.
function choicesIn(list: WhatsNewNote[]): WhatsNewNote[] {
  const seen = new Set<string>();
  return list.filter(n => {
    if (n.kind === 'new' || !n.setting || !(pending || settings.has(n.setting)) || seen.has(n.setting)) {
      return false;
    }
    seen.add(n.setting);
    return true;
  });
}

const hasSetting = (page: Page) => !!page.choices || !!page.note?.setting;

// The pages of this opening: the overview when the features came in more
// than one Release, a page per feature, what can be set, then the rest.
function updatePages(): Page[] {
  const fresh = notes.filter(n => n.kind === 'new');
  const rest = notes.filter(n => n.kind !== 'new');
  const pages: Page[] = fresh.map(note => ({note}));
  const choices = choicesIn(rest);
  if (choices.length) {
    pages.push({choices});
  }
  if (rest.length || chromium || !pages.length) {
    pages.push({rest});
  }
  if (releasesIn(fresh).length > 1) {
    pages.unshift({overview: true});
  }
  return pages;
}

// A Release's own pages, opened from the list: its features, then the rest.
function releasePages(release: string): Page[] {
  const mine = all.filter(n => releaseOf(n) === release);
  const pages: Page[] = mine.filter(n => n.kind === 'new').map(note => ({note}));
  const rest = mine.filter(n => n.kind !== 'new');
  if (rest.length || !pages.length) {
    pages.push({rest});
  }
  return pages;
}

function counts(list: WhatsNewNote[]): string {
  return GROUPS.map(([kind]) => [kind, list.filter(n => n.kind === kind).length] as const)
      .filter(([, c]) => c).map(([kind, c]) => `${c} ${kind}`).join(' · ');
}

// A row that opens a page: a feature's icon and title, a chevron.
function featureRow(n: WhatsNewNote, open: () => void): HTMLElement {
  const row = el('button', 'wn-row');
  row.append(iconSvg(n.icon), el('span', '', n.title), iconSvg('chevron-right'));
  row.addEventListener('click', open);
  return row;
}

function moreRow(text: string, open: () => void): HTMLElement {
  const more = el('button', 'wn-more', text);
  more.addEventListener('click', open);
  return more;
}

const smaller = (n: number, after: boolean) =>
    `${after ? 'And ' : ''}${n} ${after ? 'smaller ' : ''}change${n > 1 ? 's' : ''}`;

function renderOverview(body: HTMLElement) {
  const fresh = notes.filter(n => n.kind === 'new');
  const rest = notes.filter(n => n.kind !== 'new');
  const n = releasesIn(notes).length;
  body.appendChild(el('div', 'wn-kicker', since()));
  body.appendChild(el('h1', 'qs-title', `${WORDS[n] || n} updates' worth of new things`));
  const list = el('div', 'wn-list');
  for (const release of releasesIn(fresh)) {
    list.appendChild(el('div', 'wn-group', `New in ${release}`));
    for (const note of fresh.filter(f => releaseOf(f) === release)) {
      list.appendChild(featureRow(note, () => go(view.pages.findIndex(p => p.note === note))));
    }
  }
  if (rest.length) {
    list.appendChild(moreRow(smaller(rest.length, true), () => go(view.pages.length - 1)));
  }
  body.appendChild(list);
}

// A setting's control: a switch as the quick start's, or its choices.
function control(setting: WhatsNewSetting): {el: HTMLElement, flip?: () => void} {
  const set = async (value: number) => {
    const before = setting.value;
    setting.value = value;
    draw();
    const {ok, value: now} = await handler.whatsNewSet(setting.key, value);
    setting.value = ok ? now : before;
    draw();
  };
  let draw = () => {};
  if (!setting.options.length) {
    const sw = el('button', 'qs-switch');
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-label', setting.label);
    sw.appendChild(el('span', 'qs-knob'));
    draw = () => {
      sw.classList.toggle('on', setting.value === 1);
      sw.setAttribute('aria-checked', String(setting.value === 1));
    };
    const flip = () => void set(setting.value === 1 ? 0 : 1);
    sw.addEventListener('click', e => {
      e.stopPropagation();
      flip();
    });
    draw();
    drawn.set(setting.key, draw);
    return {el: sw, flip};
  }
  const box = el('div', 'qs-choices');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', setting.label);
  const buttons = setting.options.map((label, i) => {
    const b = el('button', 'qs-choice', label);
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => void set(i));
    return b;
  });
  box.append(...buttons);
  draw = () => buttons.forEach((b, i) => {
    b.classList.toggle('on', i === setting.value);
    b.setAttribute('aria-checked', String(i === setting.value));
  });
  draw();
  drawn.set(setting.key, draw);
  return {el: box};
}

// A setting's row: its name in Settings, a line under it, its control.
function settingRow(setting: WhatsNewSetting, line: string): HTMLElement {
  const row = el('div', 'qs-toggle wn-setting');
  row.dataset['setting'] = setting.key;
  const text = el('div', 'qs-toggle-text');
  text.appendChild(el('span', 'qs-toggle-label', setting.label));
  if (line) {
    text.appendChild(el('span', 'qs-toggle-note', line));
  }
  const {el: made, flip} = control(setting);
  row.append(text, made);
  if (flip) {
    row.addEventListener('click', flip);
  } else {
    row.classList.add('few');
  }
  return row;
}

function renderChoices(body: HTMLElement, choices: WhatsNewNote[]) {
  body.appendChild(el('div', 'wn-kicker', since()));
  body.appendChild(el('h1', 'qs-title', 'Yours to choose'));
  body.appendChild(el('p', 'qs-line', 'This is how they are set now. Change what you like, or leave it.'));
  const list = el('div', 'wn-list');
  for (const n of choices) {
    const setting = settings.get(n.setting);
    if (setting) {
      list.appendChild(settingRow(setting, n.settingText));
    }
  }
  body.appendChild(list);
}

function renderRest(body: HTMLElement, page: Page) {
  const release = view.release;
  const features = view.pages.some(p => p.note || p.choices);
  // Each line's version when the notes came in more than one Release.
  const tagged = !release && spans();
  body.appendChild(el('div', 'wn-kicker', release ? `Loafer ${release}` : since()));
  body.appendChild(el('h1', 'qs-title', features ? 'And also' : 'What\'s new'));
  const list = el('div', 'wn-list');
  if (chromium && !release) {
    const line = el('div', 'wn-chromium');
    line.id = 'wn-chromium';
    line.append(iconSvg('shield'), el('span', '', chromium));
    list.appendChild(line);
  }
  for (const [kind, label] of GROUPS) {
    const items = (page.rest || []).filter(n => n.kind === kind);
    if (!items.length) {
      continue;
    }
    list.appendChild(el('div', 'wn-group', label));
    for (const n of items) {
      const item = el('div', 'wn-item');
      item.dataset['kind'] = n.kind;
      const head = el('div', 'wn-item-head');
      head.appendChild(el('div', 'wn-item-title', n.title));
      if (tagged) {
        head.appendChild(el('span', 'wn-version', releaseOf(n)));
      }
      item.append(head, el('div', 'wn-item-text', n.text));
      list.appendChild(item);
    }
  }
  if (!list.children.length) {
    list.appendChild(el('p', 'qs-line', 'Nothing new to tell this time.'));
  }
  body.appendChild(list);
}

// "Earlier Releases": every Release's features under its heading, newest
// first; a feature opens its page, the smaller changes their list.
function renderList(body: HTMLElement) {
  body.appendChild(el('div', 'wn-kicker', 'What\'s new'));
  body.appendChild(el('h1', 'qs-title', 'All Releases'));
  const list = el('div', 'wn-list wn-releases');
  const shown = new Set(releasesIn(notes));
  for (const release of releasesIn(all)) {
    const mine = all.filter(n => releaseOf(n) === release);
    const fresh = mine.filter(n => n.kind === 'new');
    const rest = mine.length - fresh.length;
    const head = el('div', 'wn-release');
    head.dataset['release'] = release;
    head.append(el('b', '', `Loafer ${release}`), el('span', 'wn-counts', counts(mine)));
    if (shown.has(release)) {
      head.appendChild(el('span', 'wn-yours', 'In your update'));
    }
    list.appendChild(head);
    fresh.forEach((note, i) => list.appendChild(featureRow(note, () => openRelease(release, i))));
    if (rest) {
      list.appendChild(moreRow(smaller(rest, fresh.length > 0), () => openRelease(release, fresh.length)));
    }
  }
  body.appendChild(list);
}

function render() {
  const page = view.pages[view.at]!;
  card.textContent = '';
  drawn = new Map();
  card.dataset['whatsNew'] =
      view.list ? 'list' : page.overview ? 'overview' : page.note ? 'feature' : page.choices ? 'choices' : 'also';
  if (page.note) {
    const hero = el('div', 'qs-pic wn-hero');
    hero.appendChild(iconSvg(page.note.icon));
    card.appendChild(hero);
  }
  const body = el('div', 'qs-body');
  if (view.list) {
    renderList(body);
  } else if (page.overview) {
    renderOverview(body);
  } else if (page.note) {
    body.appendChild(el('div', 'wn-kicker', `New in ${releaseOf(page.note)}`));
    body.appendChild(el('h1', 'qs-title', page.note.title));
    body.appendChild(el('p', 'qs-line', page.note.text));
    const setting = settings.get(page.note.setting);
    if (setting) {
      body.appendChild(settingRow(setting, page.note.settingText));
    }
    const {button, route} = page.note;
    if (button) {
      const open = el('button', 'qs-btn wn-open', button);
      open.addEventListener('click', () => handler.quickStartOpenSettings(route));
      body.appendChild(open);
    }
  } else if (page.choices) {
    renderChoices(body, page.choices);
  } else {
    renderRest(body, page);
  }
  card.appendChild(body);

  const foot = el('div', 'qs-foot');
  const last = view.at === view.pages.length - 1;
  if (!view.list && !view.release && last && all.length) {
    // The menu's opening ends on the way to every Release.
    const earlier = el('button', 'qs-link wn-earlier', 'Earlier Releases');
    earlier.id = 'wn-earlier';
    earlier.addEventListener('click', openList);
    const left = el('div', 'qs-progress');
    left.appendChild(earlier);
    foot.appendChild(left);
  } else {
    const dots = el('div', 'qs-progress');
    if (!view.list) {
      view.pages.forEach((_, i) => {
        const d = el('button', i === view.at ? 'qs-step on' : 'qs-step');
        d.setAttribute('aria-label', `Page ${i + 1}`);
        d.addEventListener('click', () => go(i));
        dots.appendChild(d);
      });
    }
    foot.appendChild(dots);
  }
  const close = el('button', 'qs-skip', 'Close');
  close.id = 'wn-close';
  close.addEventListener('click', finish);
  foot.appendChild(close);
  let back: HTMLElement|null = null;
  if ((view.at > 0 && !view.release) || stack.length) {
    back = el('button', 'qs-btn', 'Back');
    back.id = 'wn-back';
    back.addEventListener('click', goBack);
    foot.appendChild(back);
  }
  let next: HTMLElement|null = null;
  if (!view.list) {
    next = el('button', 'qs-btn main', last ? 'Got it' : 'Next');
    next.id = 'wn-next';
    next.addEventListener('click', () => last ? finish() : go(view.at + 1));
    foot.appendChild(next);
  }
  card.appendChild(foot);
  if (view.list && view.scroll) {
    card.querySelector('.wn-list')!.scrollTop = view.scroll;
  }
  (next || back || close).focus();
}

function go(i: number) {
  view.at = Math.max(0, Math.min(view.pages.length - 1, i));
  render();
}

// Back: the page before, or -- at a view's first page, or anywhere in a
// Release opened from the list -- where it was opened from.
function goBack() {
  if (view.at > 0 && !view.release) {
    go(view.at - 1);
  } else if (stack.length) {
    view = stack.pop()!;
    render();
  }
}

function openList() {
  stack.push(view);
  view = {pages: [{}], at: 0, list: true};
  render();
}

function openRelease(release: string, at: number) {
  view.scroll = card.querySelector('.wn-list')?.scrollTop || 0;
  stack.push(view);
  view = {pages: releasePages(release), at, release};
  render();
}

function finish() {
  openings++;
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('focus', readSettings);
  handler.whatsNewDone();
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    finish();
  } else if (view.list) {
    return;
  } else if (e.key === 'ArrowRight' && view.at < view.pages.length - 1) {
    go(view.at + 1);
  } else if (e.key === 'ArrowLeft' && view.at > 0) {
    go(view.at - 1);
  }
}

// Asks how the notes' settings are set: as the card opens, and again when it
// has the focus back, as one may have been changed in Settings meanwhile.
async function readSettings() {
  const opening = openings;
  const keys = [...new Set([...notes, ...all].map(n => n.setting).filter(k => k))];
  if (!keys.length) {
    return;
  }
  const {settings: found} = await handler.whatsNewSettings(keys);
  if (opening !== openings) {
    return;  // closed, or opened again, meanwhile
  }
  const same = !pending && found.length === settings.size &&
      found.every(s => settings.get(s.key)?.options.length === s.options.length);
  if (same) {
    // The shown controls stay, and take the values.
    for (const s of found) {
      settings.get(s.key)!.value = s.value;
      drawn.get(s.key)?.();
    }
    return;
  }
  pending = false;
  settings = new Map(found.map(s => [s.key, s]));
  // The pages again, at the one it's on, without what can't be changed.
  const base = stack[0] || view;
  const on = base.pages[base.at]!;
  const before = base.pages.length;
  base.pages = updatePages();
  base.at = Math.max(0, base.pages.findIndex(p => p.note === on.note && !!p.overview === !!on.overview &&
                                                  !!p.choices === !!on.choices));
  if (!view.list && (hasSetting(view.pages[view.at]!) || (view === base && base.pages.length !== before))) {
    render();
  }
}

// Shows What's new at its first page.
export async function startWhatsNew(h: PageHandlerRemote) {
  handler = h;
  card = document.getElementById('guide')!;
  card.setAttribute('aria-label', 'What\'s new');
  const opening = ++openings;
  window.removeEventListener('focus', readSettings);
  settings = new Map();
  stack = [];
  const update = await handler.whatsNew();
  version = update.version;
  from = update.from;
  chromium = update.chromiumLine;
  notes = update.notes;
  all = update.all;
  pending = notes.some(n => n.setting);
  view = {pages: updatePages(), at: 0};
  const answer = readSettings();
  if (hasSetting(view.pages[0]!)) {
    await Promise.race([answer, new Promise(r => setTimeout(r, SETTINGS_WAIT))]);
    if (opening !== openings) {
      return;
    }
  }
  window.addEventListener('focus', readSettings);
  document.removeEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  render();
}
