// Loafer's history page (LOAF-283): the profile's pages by day -- runs of
// one site folded -- or by site, searched, removed one, several or a site
// at a time. A page once a day, as Chromium's history lists it.

import {getFaviconForPageURL} from '//resources/js/icon.js';

import type {Entry, Look} from './loafer_history.mojom-webui.js';
import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './loafer_history.mojom-webui.js';
import {fillLucide, lucideIcon} from './lucide_icons.js';
import {setOwnThemes, spaceVars, wearTheme} from '//resources/js/loafer_space_colors.js';

const callbackRouter = new PageCallbackRouter();
const handler = new PageHandlerRemote();
PageHandlerFactory.getRemote().createPageHandler(
    callbackRouter.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver());

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const listEl = $('#list');
const noteEl = $('#note');
const moreEl = $('#more');
const searchEl = $<HTMLInputElement>('#q');
const viewsEl = $('#views');
const rangesEl = $('#ranges');
const selBar = $('#selbar');
const selCount = $('#sel-count');

type View = 'day'|'site';
type Range = 'today'|'week'|'month'|'all';

const PAGE = 150;      // a day view's step, loaded as it's scrolled to
const SITE_MAX = 10000;  // the most a site view reads
const SEARCH_MS = 200;
const FOLD_MIN = 3;    // this many in a row from one site fold into one row

let view: View = 'day';
let range: Range = 'week';
let query = new URLSearchParams(location.search).get('q') || '';
let entries: Entry[] = [];   // the day view's, newest first
let reached = false;         // nothing older left
let loading = false;
let generation = 0;          // bumped by each fresh load: older answers drop
const expanded = new Set<string>();  // folds opened, by key
const selected = new Map<string, Entry>();
let lastPicked = '';         // for a Shift-picked range
let asking = '';             // the site whose removal is being asked about
let isPrivate = false;

// --- the colours -----------------------------------------------------------
let lastLook: Look|null = null;
function applyLook(look: Look) {
  lastLook = look;
  const root = document.documentElement.style;
  for (const [name, value] of spaceVars(look.color, look.text, look.color2)) {
    root.setProperty(name, value);
  }
  root.setProperty('--loafer-ui-font', look.font);  // LOAF-326
  wearTheme(document.documentElement, look.text);
  document.documentElement.classList.add('ready');
}
callbackRouter.onLook.addListener(applyLook);
// A theme of the person's own changed (LOAF-592), maybe this one.
callbackRouter.onThemes.addListener((themes: string) => {
  setOwnThemes(themes);
  if (lastLook) {
    applyLook(lastLook);
  }
});
// A window with no space (or none yet): shown anyway, after a moment.
setTimeout(() => document.documentElement.classList.add('ready'), 400);

// --- small helpers ---------------------------------------------------------
// Its line icons, Lucide's (lucide_icons.ts, generated -- CONTRIBUTING.md,
// "Icons are Lucide's, first"): a name here, and the Lucide icon it is
// (LOAF-294).
const ICON_NAMES: Record<string, string> = {
  x: 'x',
  open: 'external-link',
  search: 'search',
  down: 'chevron-down',
  up: 'chevron-up',
  right: 'chevron-right',
  check: 'check',
};

function icon(name: string): SVGSVGElement {
  return lucideIcon(ICON_NAMES[name]!);
}

// The icons history.html names (<svg data-lucide>).
fillLucide(document);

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

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function siteName(host: string): string {
  return host.replace(/^www\./, '');
}

function keyOf(e: Entry): string {
  return `${e.url}|${e.time}`;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

const TILES = ['#5b8def', '#e0a458', '#4caf7d', '#9b6fd6'];

// The page's icon, or a letter tile without one.
// A web page always gets an icon -- its own, or Chromium's globe -- so the
// letter is only for the rest. (Set inline on every tile, the letter and its
// colour showed through every icon, LOAF-283.)
function favicon(url: string, label: string): HTMLElement {
  const fi = el('span', 'fi');
  if (/^https?:/.test(url)) {
    fi.classList.add('has-icon');
    fi.style.backgroundImage = getFaviconForPageURL(url, false);
    return fi;
  }
  fi.textContent = (label || hostOf(url) || '?').slice(0, 1).toUpperCase();
  let hash = 0;
  for (const c of hostOf(url) || label) {
    hash = (hash * 31 + c.charCodeAt(0)) | 0;
  }
  fi.style.backgroundColor = TILES[Math.abs(hash) % TILES.length]!;
  fi.style.color = '#fff';
  return fi;
}

function timeOf(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
}

// "Today", "Yesterday", or the day; with the day's date beside the first two.
function dayHead(t: number): [string, string] {
  const when = new Date(t), now = new Date();
  const days = Math.round((startOfDay(now.getTime()) - startOfDay(t)) / 86_400_000);
  const date = when.toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
    ...(when.getFullYear() !== now.getFullYear() ? {year: 'numeric'} : {}),
  });
  if (days <= 0) {
    return ['Today', date];
  }
  if (days === 1) {
    return ['Yesterday', date];
  }
  return [date, ''];
}

// A site card's "Today", "Yesterday", a weekday this week, or a date.
function shortWhen(t: number): string {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / 86_400_000);
  if (days <= 0) {
    return timeOf(t);
  }
  if (days === 1) {
    return 'Yesterday';
  }
  if (days < 7) {
    return new Date(t).toLocaleDateString(undefined, {weekday: 'short'});
  }
  return new Date(t).toLocaleDateString(undefined, {day: 'numeric', month: 'short'});
}

function xButton(name: string, label: string, fn: () => void): HTMLButtonElement {
  const b = el('button', 'x');
  b.title = label;
  b.setAttribute('aria-label', label);
  b.appendChild(icon(name));
  b.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  });
  return b;
}

// --- loading ---------------------------------------------------------------
function rangeBegin(): number {
  const today = startOfDay(Date.now());
  switch (range) {
    case 'today': return today;
    case 'week': return today - 6 * 86_400_000;
    case 'month': return today - 29 * 86_400_000;
    default: return 0;
  }
}

// The day view from the top again -- as deep as it was, so a change made
// elsewhere doesn't scroll it back -- or the site view.
async function reload() {
  const gen = ++generation;
  loading = true;
  if (view === 'site') {
    const {entries: got} = await handler.query(query, rangeBegin(), 0, SITE_MAX);
    if (gen !== generation) {
      return;
    }
    loading = false;
    renderSites(got);
    return;
  }
  const want = Math.max(PAGE, entries.length);
  const {entries: got, reachedBeginning} = await handler.query(query, 0, 0, want);
  if (gen !== generation) {
    return;
  }
  loading = false;
  entries = got;
  reached = reachedBeginning || got.length < want;
  renderDays();
  loadMoreIfShort();
}

// Older ones, once the end of the list comes into sight.
async function loadMore() {
  if (view !== 'day' || loading || reached || !entries.length) {
    return;
  }
  const gen = generation;
  loading = true;
  const oldest = entries[entries.length - 1]!.time;
  const {entries: got, reachedBeginning} = await handler.query(query, 0, oldest, PAGE);
  if (gen !== generation) {
    return;
  }
  loading = false;
  // The step's edge can list a page the last step had on the same day.
  const have = new Set(entries.map(e => `${e.url}|${startOfDay(e.time)}`));
  entries.push(...got.filter(e => !have.has(`${e.url}|${startOfDay(e.time)}`)));
  reached = reachedBeginning || got.length < PAGE;
  renderDays();
  loadMoreIfShort();
}

function loadMoreIfShort() {
  if (moreEl.getBoundingClientRect().top < window.innerHeight + 400) {
    loadMore();
  }
}

new IntersectionObserver(seen => {
  if (seen.some(s => s.isIntersecting)) {
    loadMore();
  }
}, {rootMargin: '400px'}).observe(moreEl);

// --- by day ----------------------------------------------------------------
interface Run {
  entries: Entry[];
  key: string;
}

// A day's entries, runs of one site cut out: three or more in a row fold.
function runsOf(day: Entry[]): Run[] {
  const runs: Run[] = [];
  for (const e of day) {
    const last = runs[runs.length - 1];
    if (last && hostOf(last.entries[0]!.url) === hostOf(e.url) &&
        hostOf(e.url)) {
      last.entries.push(e);
    } else {
      runs.push({entries: [e], key: ''});
    }
  }
  for (const r of runs) {
    r.key = `${startOfDay(r.entries[0]!.time)}|${hostOf(r.entries[0]!.url)}|${r.entries[0]!.time}`;
  }
  return runs;
}

function renderDays() {
  noteEl.hidden = true;
  if (isPrivate) {
    return;
  }
  const nodes: HTMLElement[] = [];
  let i = 0;
  while (i < entries.length) {
    const day = startOfDay(entries[i]!.time);
    const inDay: Entry[] = [];
    while (i < entries.length && startOfDay(entries[i]!.time) === day) {
      inDay.push(entries[i++]!);
    }
    const [label, sub] = dayHead(inDay[0]!.time);
    const head = el('h2', 'day-head', label);
    if (sub) {
      head.append(' ', el('span', 'sub', `· ${sub}`));
    }
    const card = el('div', 'card');
    for (const run of runsOf(inDay)) {
      if (run.entries.length < FOLD_MIN) {
        for (const e of run.entries) {
          card.appendChild(entryRow(e, [e]));
        }
        continue;
      }
      const open = expanded.has(run.key);
      card.appendChild(foldRow(run, open));
      if (open) {
        for (const e of run.entries) {
          card.appendChild(entryRow(e, [e], true));
        }
      }
    }
    nodes.push(head, card);
  }
  listEl.replaceChildren(...nodes);
  if (!entries.length) {
    noteEl.hidden = false;
    noteEl.textContent = query ? `Nothing in your history matches “${query}”.` :
                                 'No history yet.';
  }
  updateSelection();
}

// A row: its icon (pressed, it picks the row), the page as a link -- a
// click opens it here, a middle or Ctrl click in a new tab, as any link --
// its site, and its time, or on hover its buttons.
function entryRow(e: Entry, all: Entry[], sub = false): HTMLElement {
  const row = el('div', sub ? 'row sub' : 'row');
  row.dataset['key'] = keyOf(e);
  const tile = el('button', 'tile');
  tile.title = 'Select';
  tile.setAttribute('aria-label', `Select ${e.title || e.url}`);
  const check = el('span', 'check');
  check.appendChild(icon('check'));
  tile.append(favicon(e.url, e.title), check);
  tile.addEventListener('click', ev => pick(all, ev.shiftKey));

  const link = el('a', 'link');
  link.href = e.url;
  link.title = e.url;
  link.append(el('span', 't', e.title || e.url), el('span', 'host', siteName(hostOf(e.url))));

  const acts = el('span', 'acts');
  acts.append(
      xButton('open', 'Open in a new tab', () => handler.openInNewTab(e.url)),
      xButton('search', 'More from this site', () => searchFor(siteName(hostOf(e.url)))),
      xButton('x', 'Remove from history', () => remove(all)));
  row.append(tile, link, el('span', 'when', timeOf(e.time)), acts);
  return row;
}

// A run of one site: its newest page, "+N pages" to open it, its times.
function foldRow(run: Run, open: boolean): HTMLElement {
  const first = run.entries[0]!, last = run.entries[run.entries.length - 1]!;
  const row = entryRow(first, run.entries);
  row.dataset['key'] = run.key;
  row.classList.add('folded');
  const fold = el('button', 'fold', open ? 'Hide' : `+${run.entries.length - 1} pages`);
  fold.title = open ? 'Fold these pages' : `Show all ${run.entries.length} pages`;
  fold.setAttribute('aria-expanded', String(open));
  fold.appendChild(icon(open ? 'up' : 'down'));
  fold.addEventListener('click', () => {
    if (expanded.has(run.key)) {
      expanded.delete(run.key);
    } else {
      expanded.add(run.key);
    }
    renderDays();
  });
  row.querySelector('.link')!.after(fold);
  row.querySelector('.when')!.textContent = `${timeOf(last.time)} – ${timeOf(first.time)}`;
  return row;
}

// --- picking several -------------------------------------------------------
function rowEntries(): Array<{key: string, all: Entry[]}> {
  // Every row as drawn, with what it stands for.
  const out: Array<{key: string, all: Entry[]}> = [];
  let i = 0;
  while (i < entries.length) {
    const day = startOfDay(entries[i]!.time);
    const inDay: Entry[] = [];
    while (i < entries.length && startOfDay(entries[i]!.time) === day) {
      inDay.push(entries[i++]!);
    }
    for (const run of runsOf(inDay)) {
      if (run.entries.length < FOLD_MIN) {
        out.push(...run.entries.map(e => ({key: keyOf(e), all: [e]})));
        continue;
      }
      out.push({key: run.key, all: run.entries});
      if (expanded.has(run.key)) {
        out.push(...run.entries.map(e => ({key: keyOf(e), all: [e]})));
      }
    }
  }
  return out;
}

function pick(all: Entry[], extend: boolean) {
  const keys = all.map(keyOf);
  const on = !keys.every(k => selected.has(k));
  const rows = rowEntries();
  const here = rows.findIndex(r => r.all.length === all.length && keyOf(r.all[0]!) === keys[0]);
  const from = rows.findIndex(r => r.key === lastPicked);
  const span = extend && from >= 0 && here >= 0 ?
      rows.slice(Math.min(from, here), Math.max(from, here) + 1) : [{key: '', all}];
  for (const r of span) {
    for (const e of r.all) {
      if (on) {
        selected.set(keyOf(e), e);
      } else {
        selected.delete(keyOf(e));
      }
    }
  }
  if (here >= 0) {
    lastPicked = rows[here]!.key;
  }
  updateSelection();
}

function updateSelection() {
  for (const row of listEl.querySelectorAll<HTMLElement>('.row')) {
    const key = row.dataset['key'] || '';
    const own = row.classList.contains('folded') ?
        rowEntries().find(r => r.key === key)?.all ?? [] : [];
    const on = own.length ? own.every(e => selected.has(keyOf(e))) : selected.has(key);
    row.classList.toggle('selected', on);
  }
  selBar.hidden = selected.size === 0;
  selCount.textContent = selected.size === 1 ? '1 page selected' : `${selected.size} pages selected`;
}

function clearSelection() {
  selected.clear();
  lastPicked = '';
  updateSelection();
}

$('#sel-cancel').addEventListener('click', clearSelection);
$('#sel-remove').addEventListener('click', () => {
  remove(Array.from(selected.values()));
  clearSelection();
});

// Gone from the list at once; the browser's word that history changed
// brings the list back as it really is.
function remove(gone: Entry[]) {
  if (!gone.length) {
    return;
  }
  const keys = new Set(gone.map(keyOf));
  entries = entries.filter(e => !keys.has(keyOf(e)));
  for (const k of keys) {
    selected.delete(k);
  }
  handler.remove(gone);
  renderDays();
}

// --- by site ---------------------------------------------------------------
interface Site {
  host: string;
  visits: number;   // its pages, once a day each
  pages: Entry[];   // newest first, each page once
}

function renderSites(got: Entry[]) {
  noteEl.hidden = true;
  if (isPrivate) {
    return;
  }
  const byHost = new Map<string, Site>();
  for (const e of got) {
    const host = hostOf(e.url);
    if (!host) {
      continue;
    }
    let s = byHost.get(host);
    if (!s) {
      s = {host, visits: 0, pages: []};
      byHost.set(host, s);
    }
    s.visits++;
    if (!s.pages.some(p => p.url === e.url)) {
      s.pages.push(e);
    }
  }
  const sites = [...byHost.values()].sort((a, b) =>
      b.visits - a.visits || b.pages[0]!.time - a.pages[0]!.time);
  const grid = el('div', 'sites');
  for (const s of sites) {
    grid.appendChild(siteCard(s));
  }
  listEl.replaceChildren(grid);
  if (!sites.length) {
    noteEl.hidden = false;
    noteEl.textContent = query ? `Nothing in your history matches “${query}”.` :
                                 'Nothing visited in this time.';
  }
}

function siteCard(s: Site): HTMLElement {
  const card = el('section', 'site');
  card.dataset['host'] = s.host;
  const head = el('div', 'site-head');
  const name = el('div', 'site-name');
  const count = s.pages.length;
  name.append(el('b', '', siteName(s.host)),
              el('span', '', `${count} ${count === 1 ? 'page' : 'pages'} · ${shortWhen(s.pages[0]!.time)}`));
  head.append(favicon(s.pages[0]!.url, siteName(s.host)), name,
              xButton('x', 'Remove this site from history', () => {
                asking = s.host;
                card.replaceWith(siteCard(s));
              }));
  const pages = el('div', 'site-pages');
  for (const p of s.pages.slice(0, 3)) {
    const a = el('a', 'site-page');
    a.href = p.url;
    a.title = p.url;
    a.append(el('span', 't', p.title || p.url), el('span', 'when', shortWhen(p.time)));
    pages.appendChild(a);
  }
  card.append(head, pages);
  if (asking === s.host) {
    const ask = el('div', 'site-ask');
    const what = range === 'all' ? 'all of its history' :
        range === 'today' ? 'today’s visits' : `its visits ${range === 'week' ? 'this week' : 'this month'}`;
    const yes = el('button', 'btn strong', 'Remove');
    yes.addEventListener('click', () => {
      asking = '';
      handler.removeSite(s.host, rangeBegin(), 0);
      card.remove();
    });
    const no = el('button', 'btn', 'Cancel');
    no.addEventListener('click', () => {
      asking = '';
      card.replaceWith(siteCard(s));
    });
    ask.append(el('span', 'gap', `Remove ${what}?`), no, yes);
    card.appendChild(ask);
    queueMicrotask(() => no.focus());
  } else {
    const all = el('button', 'site-all', `Show all ${count}`);
    all.appendChild(icon('right'));
    all.addEventListener('click', () => {
      setView('day');
      searchFor(siteName(s.host));
    });
    card.appendChild(all);
  }
  return card;
}

// --- the controls ----------------------------------------------------------
function setView(v: View) {
  if (v === view) {
    return;
  }
  view = v;
  for (const b of viewsEl.querySelectorAll<HTMLElement>('button')) {
    const on = b.dataset['view'] === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  rangesEl.hidden = v !== 'site';
  clearSelection();
  listEl.replaceChildren();
  reload();
}

viewsEl.addEventListener('click', e => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset['view'];
  if (v === 'day' || v === 'site') {
    setView(v);
  }
});

rangesEl.addEventListener('click', e => {
  const r = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset['range'];
  if (!r || r === range) {
    return;
  }
  range = r as Range;
  for (const b of rangesEl.querySelectorAll<HTMLElement>('button')) {
    b.classList.toggle('on', b.dataset['range'] === r);
  }
  reload();
});

function searchFor(text: string) {
  searchEl.value = text;
  setQuery(text);
  window.scrollTo({top: 0});
}

function setQuery(text: string) {
  if (text === query) {
    return;
  }
  query = text;
  // The search in the address too, so a reload or Back keeps it.
  const url = new URL(location.href);
  if (text) {
    url.searchParams.set('q', text);
  } else {
    url.searchParams.delete('q');
  }
  history.replaceState(null, '', url);
  clearSelection();
  entries = [];
  reload();
}

let searchTimer = 0;
searchEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => setQuery(searchEl.value.trim()), SEARCH_MS);
});

$('#clear-data').addEventListener('click', () => handler.clearBrowsingData());

// Ctrl+F the search; Escape lets go of a pick, then the search; arrows walk
// the rows; Delete removes the row in focus.
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchEl.focus();
    searchEl.select();
    return;
  }
  if (e.key === 'Escape') {
    if (selected.size) {
      clearSelection();
    } else if (document.activeElement === searchEl && searchEl.value) {
      searchFor('');
    }
    return;
  }
  const rowEl = (document.activeElement as HTMLElement|null)?.closest<HTMLElement>('.row');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const links = Array.from(listEl.querySelectorAll<HTMLElement>('.row .link, .site-page'));
    if (!links.length) {
      return;
    }
    const at = links.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : links.length - 1) :
        Math.max(0, Math.min(links.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
    if (document.activeElement === searchEl && e.key === 'ArrowUp') {
      return;
    }
    e.preventDefault();
    links[next]!.focus();
    return;
  }
  if (e.key === 'Delete' && rowEl && view === 'day') {
    e.preventDefault();
    const key = rowEl.dataset['key'] || '';
    const row = rowEntries().find(r => r.key === key);
    const links = Array.from(listEl.querySelectorAll<HTMLElement>('.row .link'));
    const at = links.indexOf(rowEl.querySelector<HTMLElement>('.link')!);
    if (row) {
      remove(row.all);
      const after = Array.from(listEl.querySelectorAll<HTMLElement>('.row .link'));
      after[Math.min(at, after.length - 1)]?.focus();
    }
  }
});

// --- the browser's word ----------------------------------------------------
callbackRouter.onHistoryChanged.addListener(() => reload());

callbackRouter.onPrivate.addListener(() => {
  isPrivate = true;
  $('#body').hidden = true;
  $('#clear-data').hidden = true;
  noteEl.hidden = false;
  noteEl.textContent = 'History isn’t kept in private windows.';
  $('#body').after(noteEl);
});

searchEl.value = query;
reload();
