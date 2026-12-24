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
import type {PageHandlerRemote, WhatsNewNote} from './loafer_commandbar.mojom-webui.js';
import {LUCIDE} from './lucide_icons.js';
import {SPACE_ICONS} from './space_icons.js';

interface Page {
  // An overview of the features by Release, a new feature, or the closing
  // page with the rest.
  overview?: boolean;
  note?: WhatsNewNote;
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

// The pages of this opening: the overview when the features came in more
// than one Release, a page per feature, then the rest.
function updatePages(): Page[] {
  const fresh = notes.filter(n => n.kind === 'new');
  const rest = notes.filter(n => n.kind !== 'new');
  const pages: Page[] = fresh.map(note => ({note}));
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

function renderRest(body: HTMLElement, page: Page) {
  const release = view.release;
  const features = view.pages.some(p => p.note);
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
  card.dataset['whatsNew'] =
      view.list ? 'list' : page.overview ? 'overview' : page.note ? 'feature' : 'also';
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
  document.removeEventListener('keydown', onKey, true);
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

// Shows What's new at its first page.
export async function startWhatsNew(h: PageHandlerRemote) {
  handler = h;
  card = document.getElementById('guide')!;
  card.setAttribute('aria-label', 'What\'s new');
  const update = await handler.whatsNew();
  version = update.version;
  from = update.from;
  chromium = update.chromiumLine;
  notes = update.notes;
  all = update.all;
  view = {pages: updatePages(), at: 0};
  stack = [];
  document.removeEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  render();
}
