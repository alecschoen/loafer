// Loafer's sidebar, one page per window. The browser sends what there is to
// show over Mojo, whole lists each time -- tabs, spaces with their pins and
// folders, favourites, downloads, what is playing -- and this draws it and
// sends back what the person does (loafer_sidebar_page_handler.cc). Rows are
// kept and updated in place, not drawn anew (LOAF-37).
import {Connection, DownloadAction, DownloadState, FooterCommand, PageCallbackRouter, PageHandlerFactory, PageHandlerRemote, UnloadScope} from './loafer_sidebar.mojom-webui.js';
import type {Download, Favorite, Folder, MediaPlayer, PatternBlend, Pin, PinnedExtension, Space, SpaceProfile, Tab} from './loafer_sidebar.mojom-webui.js';
import {getFaviconForPageURL} from '//resources/js/icon.js';
import {loadTimeData} from '//resources/js/load_time_data.js';
// The motion timings and switches (LOAF-331); on import it marks the page
// html.no-motion under --loafer-no-animations. Every animation here goes
// through motion(), so the switches and reduced motion reach them all.
import {MOTION, MOTION_FAST, MOTION_REDUCED, MOTION_TRAVEL, motion, motionMs, motionOn, reducedMotion} from '//resources/js/loafer_motion.js';
// A space's colour turned into its shades, one rule for every page (LOAF-588).
import {contrast, darkText, dressSample, mixHex, mixHexAt, onPixel, ownColorsText, profileShades, setOwnThemes, shownThemeLook, spacePattern, spaceShades, takesDarkText, TEXT_DARK, TEXT_LIGHT, themeById, themeOf, THEMES, wears, wearTheme} from '//resources/js/loafer_space_colors.js';
import type {SpaceVars, Theme} from '//resources/js/loafer_space_colors.js';

import {fillLucide, lucideIcon} from './lucide_icons.js';
import {SPACE_ICONS, UI_ICONS} from './space_icons.js';
import type {IconShape} from './space_icons.js';

// The frame draws the window's buttons (Windows', LOAF-471): no dots here,
// the menu row first.
if (loadTimeData.valueExists('loaferFrameButtons') &&
    loadTimeData.getBoolean('loaferFrameButtons')) {
  document.documentElement.classList.add('frame-buttons');
}
// The menu row on one line with those, for every space alike (LOAF-597).
document.documentElement.classList.toggle(
    'top-one', loadTimeData.valueExists('loaferTopOneLine') && loadTimeData.getBoolean('loaferTopOneLine'));

const factory = PageHandlerFactory.getRemote();
const callbackRouter = new PageCallbackRouter();
const handler = new PageHandlerRemote();
factory.createPageHandler(
    callbackRouter.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver());

const todayList = document.querySelector<HTMLElement>('.today-list')!;
const pinnedList = document.querySelector<HTMLElement>('.pinned-list')!;
// The one scroller the pins, the divider and Today are in (LOAF-355).
const listsEl = document.querySelector<HTMLElement>('#lists')!;
const newTabButton = document.querySelector<HTMLElement>('.newtab')!;
const urlHost = document.querySelector<HTMLElement>('.urlchip .host bdi')!;
const urlLock = document.querySelector<HTMLElement>('.urlchip .lock')!;
const urlChip = document.querySelector<HTMLElement>('.urlchip')!;
const urlSec = document.querySelector<HTMLElement>('#urlsec')!;
const siteControlsButton = document.querySelector<HTMLButtonElement>('#site-controls')!;
const spacesBar = document.querySelector<HTMLElement>('#spaces')!;
const newSpaceButton = document.querySelector<HTMLElement>('#newspace')!;
const spaceHead = document.querySelector<HTMLElement>('#space-head')!;
const spaceName = spaceHead.querySelector<HTMLElement>('.space-name')!;
const spaceCount = spaceHead.querySelector<HTMLElement>('.space-count')!;
const favsEl = document.querySelector<HTMLElement>('#favs')!;
const spaceProfileChip = document.querySelector<HTMLElement>('#space-profile')!;

// Line icons for rows built here, Lucide's (lucide_icons.ts, generated --
// CONTRIBUTING.md, "Icons are Lucide's, first"). The static ones are named
// in sidebar.html and drawn by fillLucide() below. A row's name for its icon,
// and the Lucide icon it is (LOAF-294).
const ICON_NAMES: Record<string, string> = {
  x: 'x',
  minus: 'minus',
  plus: 'plus',
  pin: 'pin',
  search: 'search',
  lock: 'lock',
  alert: 'triangle-alert',
  sliders: 'sliders-horizontal',
  // An extension's pin, as the site-controls panel draws it (LOAF-87).
  xtpin: 'pin',
  // The downloads sheet's (LOAF-83).
  pause: 'pause',
  play: 'play',
  retry: 'rotate-ccw',
  folder: 'folder',
  file: 'file',
  // A tab's sound (LOAF-212).
  volume: 'volume-2',
  'volume-off': 'volume-x',
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function icon(name: string): SVGSVGElement {
  return lucideIcon(ICON_NAMES[name]!);
}

// The icons sidebar.html names (<svg data-lucide>), its templates' too.
fillLucide(document);

// ---------------------------------------------------------------------------
// A space's glyph (LOAF-74). It lives in the space's `emoji` field, which the
// browser stores as an opaque string: "icon:<name>" is one of the line icons
// in space_icons.ts (Lucide), any other text is an emoji, and empty is no
// glyph -- drawn as a dot. An icon name the set no longer has is a dot too.
// ---------------------------------------------------------------------------
const ICON_PREFIX = 'icon:';
const ICON_SHAPES = new Map<string, IconShape[]>(SPACE_ICONS);
const UI_SHAPES = new Map<string, IconShape[]>(UI_ICONS);

function shapesIcon(shapes: IconShape[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

function glyph(value: string): HTMLElement {
  const g = document.createElement('span');
  g.className = 'glyph';
  const name = value.startsWith(ICON_PREFIX) ? value.slice(ICON_PREFIX.length) : '';
  // The sidebar's own icons too: a private window's space wears a mask
  // that the picker doesn't offer (LOAF-140).
  const shapes = name ? (ICON_SHAPES.get(name) ?? UI_SHAPES.get(name)) : undefined;
  if (shapes) {
    g.classList.add('is-icon');
    g.dataset['icon'] = name;
    g.appendChild(shapesIcon(shapes));
  } else if (value && !name) {
    g.classList.add('is-emoji');
    g.textContent = value;
  } else {
    g.classList.add('is-dot');
  }
  return g;
}

// Window controls: the frame draws none, so these are the only way to
// minimise, maximise or close the window.
document.querySelector<HTMLElement>('#wc-close')!.addEventListener(
    'click', () => handler.runCommand(FooterCommand.kCloseWindow));
document.querySelector<HTMLElement>('#wc-min')!.addEventListener(
    'click', () => handler.runCommand(FooterCommand.kMinimizeWindow));
document.querySelector<HTMLElement>('#wc-max')!.addEventListener(
    'click', () => handler.runCommand(FooterCommand.kToggleMaximizeWindow));
const archiveButton = document.querySelector<HTMLElement>('#archive-hours')!;
let favorites: Favorite[] = [];

// Spaces are a view-layer filter. The browser pushes every tab with
// its space id; the sidebar renders the active space's tabs only.
let spaces: Space[] = [];
// Profiles spaces can be given (LOAF-301): the default first, id 0, its
// name and colour the maintainer's to change too.
let spaceProfiles: SpaceProfile[] = [];
const profileName = (id: number) => spaceProfiles.find(p => p.id === id)?.name || 'Default';
// Settings > Profiles: a space's name with its profile beside it.
let showProfile = true;
let activeSpaceId = 0;
// This window's own one space (LOAF-124): a dragged-out window's "New
// window", which it cannot leave, edit or add to.
let windowSpace = false;
// A private window (LOAF-140): only its tabs, under its masked "Private"
// head -- no pins, folders or favourite edits, which the browser refuses
// anyway.
let privateWindow = false;
let lastTabs: Tab[] = [];

const sheet = document.querySelector<HTMLElement>('#space-sheet')!;
const sheetTitle = document.querySelector<HTMLElement>('#sheet-title')!;
const sheetName = document.querySelector<HTMLInputElement>('#sheet-name')!;
const iconPicker = document.querySelector<HTMLElement>('#icon-picker')!;
const cfield = document.querySelector<HTMLElement>('#cfield')!;
const cdot = document.querySelector<HTMLElement>('#cdot')!;
const cdot2 = document.querySelector<HTMLElement>('#cdot2')!;
const lslider = document.querySelector<HTMLElement>('#lslider')!;
const lknob = document.querySelector<HTMLElement>('#lknob')!;
const fillModeEl = document.querySelector<HTMLElement>('#fill-mode')!;
const endsEl = document.querySelector<HTMLElement>('#ends')!;
const swatchesEl = document.querySelector<HTMLElement>('#swatches')!;
const textModeEl = document.querySelector<HTMLElement>('#text-mode')!;
const sheetAll = document.querySelector<HTMLElement>('#sheet-all')!;
const sheetWindowNote = document.querySelector<HTMLElement>('#sheet-window-note')!;
const sheetProfile = document.querySelector<HTMLElement>('#sheet-profile')!;
const profileList = document.querySelector<HTMLElement>('#profile-list')!;
const profileAsk = document.querySelector<HTMLElement>('#profile-ask')!;
const sheetDelete = document.querySelector<HTMLElement>('#sheet-delete')!;
const sheetSave = document.querySelector<HTMLElement>('#sheet-save')!;

const SWATCHES = ['#5b8def', '#e0a458', '#4fb286', '#a06cd5', '#e06c75', '#56b6c2',
                  '#c678dd', '#98c379', '#f28fad', '#8fbcbb', '#d19a66', '#61afef',
                  '#7f8c9a', '#b8c0cc', '#3d5a80', '#ee9b00'];

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function activeSpace(): Space|undefined {
  return spaces.find(s => s.id === activeSpaceId) || spaces[0];
}

// A pin's live tab: an open tab of the space on the same site (origin). The
// exact page may differ after navigating around; "reset" brings it back.
function pinKey(u: string): string {
  try {
    return new URL(u).origin;
  } catch {
    return u;
  }
}

function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return a === b;
  }
}

const TILE_CLASSES = ['f-blue', 'f-amber', 'f-green', 'f-purple'];

function tileClass(title: string): string {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  return TILE_CLASSES[Math.abs(hash) % TILE_CLASSES.length]!;
}

// ---------------------------------------------------------------------------
// Drag and drop. Pointer events, not HTML5 DnD.
//
// HTML5 DnD gave a 2px "drop before" line, no way to drop at the end of a
// list, and a pinned section whose only drop area was whatever the rows did
// not cover. With pointer events the sidebar owns the whole gesture: a ghost
// follows the pointer, a full-height slot shows exactly where the tab will
// land (in either section), and the drop is one DropTab(id, section, index)
// call that the browser applies atomically.
// ---------------------------------------------------------------------------
const DRAG_THRESHOLD_PX = 5;

interface DragState {
  tab: Tab;
  row: HTMLElement;
  ghost: HTMLElement;
  slot: HTMLElement;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;   // threshold crossed
  // Over the pinned area: where the tab would be pinned (LOAF-82).
  pinTarget: PinnedTarget|null;
  // Where in the row the pointer took it.
  grabX: number;
  grabY: number;
  // Out of the window the drag goes to the desktop (LOAF-125): '' until
  // then, 'asked' while asking, 'handed' once it has (this drag is over
  // here), 'own' where there is no desktop drag (headless) and this one
  // goes on, tearing out on a release outside.
  out: ''|'asked'|'handed'|'own';
  outsideWindow: boolean;
  // Past the sidebar with split view's drop target showing at the page's
  // edge (LOAF-112): a release splits. Only where this drag goes on
  // ('own'); the desktop's drag the browser follows itself.
  overSplit: boolean;
  // The row pressed, which holds the pointer: |row| itself, or one of a
  // split's pill's two (LOAF-113), so its click still reaches it.
  pressed: HTMLElement;
  // The pointer's last place, for the page's drop target once the drag is
  // this page's own (headless).
  lastX: number;
  lastY: number;
}
let drag: DragState|null = null;
let suppressClick = false;
let pendingTabs: Tab[]|null = null;  // renders queued while a drag is live

// The dragged row's ghost under the pointer (LOAF-337): lifted as the drag
// starts -- a little larger over its shadow. Its place is the `translate`
// property, so the lift grows it about its own middle. Once the row's
// picture is taken, the browser's ghost over the window (LOAF-122) and the
// desktop drag's picture take over, lifted the same way (LoaferGhostMotion,
// LOAF-351). A tilt by sideways speed went in with the lift and came out
// again: "a bit tacky" (2026-10-20).
function liftGhost(ghost: HTMLElement) {
  if (animates() && !reducedMotion()) {
    motion(ghost, [{scale: '1'}, {scale: '1.04'}], MOTION_FAST, {fill: 'forwards'});
  }
}

function placeGhost(ghost: HTMLElement, x: number, y: number) {
  ghost.style.translate = `${x - 18}px ${y - 16}px`;
}

// ---------------------------------------------------------------------------
// Where a drop over the pinned area lands (LOAF-82): a place among a folder's
// pins and folders -- or the pinned area's own, folder 0 -- by the row under
// the pointer. Over the middle of a folder row: into it, at its end. Over the
// top half of a row: before it; the bottom half: after it, at its level --
// except an open folder's bottom quarter, which is its first place, since
// that is what shows right below it. Below every row: the end of the pinned
// area. Rows are marked, not moved: moving them mid-drag would move the row
// under the pointer.
// ---------------------------------------------------------------------------
interface PinnedTarget {
  parent: number;
  index: number;          // -1: the end
  mark: HTMLElement|null;  // the row to draw the line or outline on
  how: 'before'|'after'|'into';
}

function pinnedTarget(y: number): PinnedTarget {
  const items = Array.from(pinnedList.querySelectorAll<HTMLElement>(
      ':scope > .pin-slot, :scope > .folder:not(.editing), :scope > .split-pill[data-parent]'))
      .filter(r => !r.classList.contains('reordering'));
  for (const r of items) {
    const box = gapFreeBox(r, pinnedGap);
    const b = {top: box.top, height: box.height, bottom: box.top + box.height};
    if (y > b.bottom) {
      continue;
    }
    const parent = Number(r.dataset['parent'] || 0);
    const pos = Number(r.dataset['pos'] || 0);
    const rel = (y - b.top) / b.height;
    if (r.classList.contains('folder')) {
      const folder = Number(r.dataset['folder']);
      if (rel >= .25 && rel <= .75) {
        return {parent: folder, index: -1, mark: r, how: 'into'};
      }
      if (rel > .75 && !r.classList.contains('collapsed')) {
        return {parent: folder, index: 0, mark: r, how: 'after'};
      }
    }
    return rel < .5 ? {parent, index: pos, mark: r, how: 'before'}
                    : {parent, index: pos + 1, mark: r, how: 'after'};
  }
  return {parent: 0, index: -1, mark: items[items.length - 1] || null, how: 'after'};
}

// The pinned area's drop place (LOAF-354): what Today shows, a small gap
// with a line in it, at the depth it lands at -- between rows, as a
// folder's first row, or after a folder's rows when dropped into it, the
// folder lit. The rows keep their drop-* marks, which say where.
const pinnedGap = document.createElement('div');
pinnedGap.className = 'drop-gap';
pinnedGap.setAttribute('aria-hidden', 'true');

function clearPinnedMarks() {
  pinnedList.querySelectorAll('.drop-before, .drop-after, .drop-into')
      .forEach(el => el.classList.remove('drop-before', 'drop-after', 'drop-into'));
  pinnedGap.remove();
}

function rowDepth(row: HTMLElement): number {
  return Number(row.style.getPropertyValue('--depth') || 0);
}

function markPinned(t: PinnedTarget|null) {
  pinnedList.querySelectorAll('.drop-before, .drop-after, .drop-into')
      .forEach(el => el.classList.remove('drop-before', 'drop-after', 'drop-into'));
  const mark = t?.mark;
  if (!t || !mark) {
    pinnedGap.remove();
    return;
  }
  mark.classList.add(`drop-${t.how}`);
  const depth = rowDepth(mark);
  let before: Element|null;
  let gapDepth = depth;
  if (t.how === 'before') {
    before = mark;
  } else if (t.how === 'into') {
    // After the folder's own rows: the next row no deeper than it.
    gapDepth = depth + 1;
    before = mark.nextElementSibling;
    while (before && (before === pinnedGap ||
                      (!mark.classList.contains('collapsed') && rowDepth(before as HTMLElement) > depth))) {
      before = before.nextElementSibling;
    }
  } else {
    // After a row; after an open folder's row, as its first.
    if (mark.classList.contains('folder') && !mark.classList.contains('collapsed') &&
        t.parent === Number(mark.dataset['folder'])) {
      gapDepth = depth + 1;
    }
    before = mark.nextElementSibling === pinnedGap ? pinnedGap.nextElementSibling
                                                    : mark.nextElementSibling;
  }
  pinnedGap.style.setProperty('--depth', String(gapDepth));
  if (pinnedGap.nextElementSibling !== before || pinnedGap.parentElement !== pinnedList) {
    pinnedList.insertBefore(pinnedGap, before);
  }
}

// Placing the drop gap (LOAF-354), the rows' boxes as placement has always
// seen them. The gap is smaller than a row, so the rows below move up as it
// shows, and placing it against where they are now moved it under a pointer
// that hadn't: a tab dragged out sideways, a little downhill, was let go one
// place down. In Today, where the slot was a full row (the dragged tab's own
// room, held open), the rows below count as |asTall| lower; in the pinned
// area, which had no gap, as if the gap weren't there.
function gapFreeBox(r: HTMLElement, gap: HTMLElement|null, asTall = 0): {top: number, height: number} {
  const b = r.getBoundingClientRect();
  if (gap && gap.isConnected && gap.parentElement === r.parentElement &&
      (gap.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    const h = gap.getBoundingClientRect().height;
    const rowGap = parseFloat(getComputedStyle(r.parentElement!).rowGap) || 0;
    return {top: b.top + (asTall ? asTall - h : -(h + rowGap)), height: b.height};
  }
  return {top: b.top, height: b.height};
}

// A row's height, which Today's slot used to have.
const rowPx = () => wears(document.documentElement, 'spacing-tight') ? 30 :
    wears(document.documentElement, 'spacing-roomy') ? 45 : 38;

function sectionRows(list: HTMLElement): HTMLElement[] {
  // A split's pill is one row; its two tabs inside it are not (LOAF-113).
  return Array.from(list.querySelectorAll<HTMLElement>(
      ':scope > .tab:not(.dragging):not(.pin-slot)'));
}

// Which section is under the pointer. An empty pinned list keeps a thin strip
// (sidebar.css), so it is still a target.
// An element's box as laid out, left to right without the transforms of a
// space sliding in or out (LOAF-228); top to bottom as on screen, scrolling
// included -- a hop slides sideways only.
function layoutRect(el: HTMLElement): {left: number, right: number, top: number, bottom: number} {
  const r = el.getBoundingClientRect();
  let left = 0;
  for (let e: HTMLElement|null = el; e; e = e.offsetParent as HTMLElement|null) {
    left += e.offsetLeft;
  }
  return {left, right: left + el.offsetWidth, top: r.top, bottom: r.bottom};
}

// A list's box cut to what the scroller shows of it (LOAF-355): rows
// scrolled out of sight, under the footer or above the top, are no place to
// drop. A list scrolled wholly out of sight comes back with its bottom above
// its top, which no point is inside.
function shownRect(r: {left: number, right: number, top: number, bottom: number}):
    {left: number, right: number, top: number, bottom: number} {
  const l = listsEl.getBoundingClientRect();
  return {left: r.left, right: r.right, top: Math.max(r.top, l.top), bottom: Math.min(r.bottom, l.bottom)};
}

// --- the scroller's edges ---------------------------------------------------
// Scrolled past the pins, the divider and New Tab stick at the top
// (LOAF-355); and where there is more to see, the rows fade out at that
// edge. Again on every scroll, render and resize.
function updateListEdges() {
  const shown = getComputedStyle(dividerEl).display !== 'none';
  listsEl.style.setProperty('--newtab-top', `${shown ? dividerEl.offsetHeight + 8 : 0}px`);
  const top = listsEl.scrollTop;
  const stuck = top > 0 && (shown ? dividerEl : newTabButton).getBoundingClientRect().top -
                               listsEl.getBoundingClientRect().top < 1;
  listsEl.classList.toggle('stuck', stuck);
  listsEl.classList.toggle('fade-top', top > 2 && !stuck);
  listsEl.classList.toggle('fade-bottom', top + listsEl.clientHeight < listsEl.scrollHeight - 2);
  markScrolls(listsEl);
  reportScrollbar();
}

// A list longer than its room has a scrollbar beside its rows.
function markScrolls(lists: HTMLElement) {
  lists.classList.toggle('scrolls', lists.scrollHeight > lists.clientHeight);
}

// The browser's resize handle lies over this page's last 12px, by the page,
// and over 6 of them while there may be a scrollbar beside it (LOAF-597):
// the list's, the space sheet's or the downloads'.
let scrollbarReported: boolean|null = null;
function reportScrollbar() {
  const shown = listsEl.classList.contains('scrolls') ||
      document.body.classList.contains('sheet-open') || document.body.classList.contains('dl-open');
  if (shown !== scrollbarReported) {
    scrollbarReported = shown;
    handler.setScrollbarShown(shown);
  }
}
listsEl.addEventListener('scroll', updateListEdges, {passive: true});
new ResizeObserver(updateListEdges).observe(listsEl);

// How much of the scroller's top the stuck divider and New Tab cover.
function stuckHeight(): number {
  return newTabButton.getBoundingClientRect().bottom - listsEl.getBoundingClientRect().top;
}

// Dragging near the scroller's top or bottom scrolls it (LOAF-355), faster
// the nearer the edge -- at the top, the edge under the stuck divider and New
// Tab. |again| places the drag anew where the pointer is, as the rows move
// under it; a desktop drag's dragover comes again on its own.
const EDGE_ZONE_PX = 32;
const EDGE_STEP_PX = 14;
let edgeY = -1;
let edgeAgain: (() => void)|null = null;
let edgeFrame = 0;
function edgeScroll(y: number, again: (() => void)|null) {
  edgeY = y;
  edgeAgain = again;
  if (!edgeFrame) {
    edgeFrame = requestAnimationFrame(edgeStep);
  }
}
function edgeStep() {
  edgeFrame = 0;
  const l = listsEl.getBoundingClientRect();
  if (edgeY < 0 || edgeY < l.top || edgeY > l.bottom) {
    return;
  }
  const top = l.top + (listsEl.classList.contains('stuck') ? stuckHeight() : 0);
  let dy = 0;
  if (edgeY < top + EDGE_ZONE_PX) {
    dy = -Math.ceil(EDGE_STEP_PX * Math.min(1, (top + EDGE_ZONE_PX - edgeY) / EDGE_ZONE_PX));
  } else if (edgeY > l.bottom - EDGE_ZONE_PX) {
    dy = Math.ceil(EDGE_STEP_PX * (edgeY - (l.bottom - EDGE_ZONE_PX)) / EDGE_ZONE_PX);
  }
  const before = listsEl.scrollTop;
  listsEl.scrollTop += dy;
  if (listsEl.scrollTop !== before) {
    edgeAgain?.();
    edgeFrame = requestAnimationFrame(edgeStep);
  }
}
function stopEdgeScroll() {
  edgeY = -1;
  edgeAgain = null;
  cancelAnimationFrame(edgeFrame);
  edgeFrame = 0;
}

// The tab on screen, brought into sight when it changes (LOAF-355): a tab
// opened, or switched to from the keyboard or the command bar, at the far
// end of a long list. A Today row clear of the stuck divider and New Tab.
// Rows are kept from render to render (reconcile), so the row is the tab.
let revealedRow: HTMLElement|null = null;
function revealActive() {
  const row = document.querySelector<HTMLElement>('.lists .tab.active:not(.drop-slot)');
  if (!row || row === revealedRow || !row.offsetParent) {
    return;
  }
  revealedRow = row;
  const box = (row.closest<HTMLElement>('.split-pill') ?? row).getBoundingClientRect();
  const l = listsEl.getBoundingClientRect();
  const sticky = todayList.contains(row) ?
      (getComputedStyle(dividerEl).display !== 'none' ? dividerEl.offsetHeight + 8 : 0) +
          newTabButton.offsetHeight + 2 :
      0;
  // Clear of the fade at the bottom too.
  let dy = 0;
  if (box.top < l.top + sticky) {
    dy = box.top - (l.top + sticky);
  } else if (box.bottom > l.bottom - 12) {
    dy = box.bottom - (l.bottom - 12);
  }
  if (dy) {
    listsEl.scrollBy({top: dy, behavior: animates() && !reducedMotion() ? 'smooth' : 'auto'});
  }
}

function sectionAt(x: number, y: number): HTMLElement|null {
  // Past the sidebar's edge, over the page, neither: the divider's band below
  // took any height for a list, and a tab let go over the page there was
  // pinned.
  if (offSidebar(x, y)) {
    return null;
  }
  for (const list of [pinnedList, todayList]) {
    const r = shownRect(list.getBoundingClientRect());
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return list;
    }
  }
  // Between the two lists (the divider): whichever edge is nearer.
  const p = shownRect(pinnedList.getBoundingClientRect());
  const t = shownRect(todayList.getBoundingClientRect());
  if (y > p.bottom && y < t.top) {
    return (y - p.bottom < t.top - y) ? pinnedList : todayList;
  }
  return null;
}

function placeSlot(list: HTMLElement, y: number) {
  const d = drag!;
  const rows = sectionRows(list).filter(r => r !== d.slot);
  let before: HTMLElement|null = null;
  for (const r of rows) {
    // The dragged row's own height (a split's pill is taller), from its
    // ghost: the row itself is hidden.
    const rect = gapFreeBox(r, d.slot, d.ghost.offsetHeight || rowPx());
    if (y < rect.top + rect.height / 2) {
      before = r;
      break;
    }
  }
  if (before) {
    list.insertBefore(d.slot, before);
  } else {
    list.appendChild(d.slot);  // "New Tab" heads the list, so the end is free
  }
  const crossing = (list === pinnedList) !== d.tab.pinned;
  pinnedList.classList.toggle('drop-target', crossing && list === pinnedList);
  todayList.classList.toggle('drop-target', crossing && list === todayList);
}

function endDrag(commit: boolean) {
  const d = drag;
  if (!d) {
    return;
  }
  drag = null;
  stopEdgeScroll();
  // Any updates that arrived during the gesture are applied below, after the
  // drop has been acted on.
  document.body.classList.remove('dragging');
  pinnedList.classList.remove('drop-target');
  todayList.classList.remove('drop-target');
  d.ghost.remove();
  endGhost();
  clearPinnedMarks();
  let kept = false;
  // Where a drop lands, for its settle (LOAF-337).
  let landing: ''|'today'|'pinned' = '';
  if (d.active) {
    suppressClick = true;
    setTimeout(() => suppressClick = false, 0);
    // Dropped in another space than its own, after a switch on the way
    // (LOAF-139): it moves there first, and shows if it was showing.
    const intoSpace = () => {
      if (activeSpaceId && d.tab.spaceId !== activeSpaceId) {
        // A pill carries its split whole (LOAF-115).
        handler.moveTabToSpace(d.tab.id, activeSpaceId,
                               d.row.classList.contains('split-pill'));
        if (d.tab.active) {
          handler.activateTab(d.tab.id);
        }
      }
    };
    if (d.out === 'handed') {
      // The desktop's drag has it.
    } else if (commit && d.overSplit) {
      // On split view's drop target: it joins the page on screen.
      kept = true;
      handler.dropOnPage();
    } else if (commit && d.outsideWindow) {
      kept = true;
      handler.tearOutTab(d.tab.id);
    } else if (commit && d.pinTarget) {
      // Arc semantics: dropping on Pinned creates a URL slot -- here, or in
      // the folder it was dropped on -- and the tab stays open as the pin's
      // tab. It used to go to the end, wherever it was dropped.
      if (activeSpaceId) {
        kept = true;
        intoSpace();
        handler.pinTab(activeSpaceId, d.tab.id, d.pinTarget.parent, d.pinTarget.index);
        landing = 'pinned';
      }
    } else if (commit && d.slot.parentElement === todayList) {
      kept = true;
      intoSpace();
      // Final position = number of other tabs above the slot in Today.
      let pos = 0;
      for (const el of Array.from(todayList.children)) {
        if (el === d.slot) {
          break;
        }
        if (el.classList.contains('tab') && !el.classList.contains('dragging')) {
          pos += Number((el as HTMLElement).dataset['tabs'] || 1);  // a split's pill is two
        }
      }
      handler.dropTab(d.tab.id, false, pos);
      landing = 'today';
    }
  }
  if (d.out === 'own' || d.out === 'asked') {
    handler.endTabDrag();
  }
  hopEnd(kept);
  const settled = settleDrop(d, landing);
  d.slot.remove();
  d.row.classList.remove('dragging');
  if (pendingTabs) {
    const tabs = pendingTabs;
    pendingTabs = null;
    // Settled in its new place already: the updates held during the drag
    // come with the drop's own, which this render would undo for a moment
    // (settleDrop's own render follows anyway).
    if (!settled) {
      render(tabs);
    }
  }
}

// How long a drop's settle waits for the render it brings.
const SETTLE_CHECK_MS = 1000;

// A drop glides from where it was let go (LOAF-337). In Today the row goes
// into the slot at once, from the ghost's place -- the browser's order
// follows, and a render a second on puts it right should it not. Onto the
// pinned area the row hides until its pin's row is drawn, which settles
// from there (animateRows). True when the row was moved here.
function settleDrop(d: DragState, landing: ''|'today'|'pinned'): boolean {
  if (!landing || !animates()) {
    return false;
  }
  const from = {left: d.lastX - 18, top: d.lastY - 16};
  if (landing === 'pinned') {
    if (d.row.isConnected) {
      settle = {row: d.row, tabId: d.tab.id, ...from, until: performance.now() + SETTLE_CHECK_MS};
      d.row.classList.add('row-dropped');
      setTimeout(() => d.row.classList.remove('row-dropped'), SETTLE_CHECK_MS);
    }
    return false;
  }
  if (d.row.parentElement !== todayList || d.slot.parentElement !== todayList) {
    return false;
  }
  todayList.insertBefore(d.row, d.slot);
  d.row.classList.remove('dragging');
  const r = d.row.getBoundingClientRect();
  glideRow(d.row, from.left - r.left, from.top - r.top, true);
  setTimeout(() => render(lastTabs), SETTLE_CHECK_MS);
  return true;
}

// ---------------------------------------------------------------------------
// The dragged row over the whole window (LOAF-122). This page stops at the
// sidebar's edge, so its own ghost vanished behind the page's margin and the
// page. The browser draws it instead, above everything in the window: the
// row as this page drew it, captured on the press -- before a drag hides it
// -- on the ghost's card. Once that is ready the in-page ghost hides, so
// there is one ghost everywhere. The capture also brings the window's bounds
// here, which tell a drop outside it (LOAF-123).
// ---------------------------------------------------------------------------
interface GhostLink {
  ready: boolean;
  window: {x: number, y: number, w: number, h: number}|null;
  inPage: HTMLElement|null;
  // The last move, sent once per frame.
  pending: [number, number, boolean]|null;
  frame: number;
}
let ghostLink: GhostLink|null = null;

// The ghost's card, resolved: the colour .drag-ghost paints. --navy-2 is a
// color-mix(), which computed style gives as color(srgb 0.2 0.8 ...), not
// rgb(): painted into a pixel and read back instead, whatever the syntax.
function ghostCard(): number {
  const probe = document.createElement('div');
  probe.style.color = 'var(--navy-2)';
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return ((0xff << 24) | (r! << 16) | (g! << 8) | b!) >>> 0;
}

function beginGhost(row: HTMLElement) {
  const r = row.getBoundingClientRect();
  const link: GhostLink = {ready: false, window: null, inPage: null, pending: null, frame: 0};
  ghostLink = link;
  const radius = Math.round(parseFloat(getComputedStyle(row).borderTopLeftRadius) || 0);
  handler.captureDragRow(Math.round(r.left), Math.round(r.top), Math.round(r.width),
                         Math.round(r.height), ghostCard(), radius)
      .then(({ok, windowX, windowY, windowWidth, windowHeight}) => {
        if (ghostLink !== link) {
          return;  // that drag is over
        }
        link.window = {x: windowX, y: windowY, w: windowWidth, h: windowHeight};
        link.ready = ok;
        if (ok && link.inPage) {
          link.inPage.style.visibility = 'hidden';
          flushGhost(link);
        }
      });
}

// Where the ghost is: the in-page one's top left, and the pointer.
function moveGhost(inPage: HTMLElement, pointerX: number, pointerY: number) {
  const link = ghostLink;
  if (!link) {
    return;
  }
  link.inPage = inPage;
  link.pending = [pointerX - 18, pointerY - 16, !outsideWindow(pointerX, pointerY)];
  if (!link.ready) {
    return;  // the in-page ghost shows until the capture is in
  }
  inPage.style.visibility = 'hidden';
  if (!link.frame) {
    link.frame = requestAnimationFrame(() => {
      link.frame = 0;
      flushGhost(link);
    });
  }
}

function flushGhost(link: GhostLink) {
  if (ghostLink === link && link.pending) {
    handler.dragGhostMoved(...link.pending);
    link.pending = null;
  }
}

function endGhost() {
  if (ghostLink) {
    cancelAnimationFrame(ghostLink.frame);
    ghostLink = null;
    handler.dragGhostEnded();
  }
}

// Whether a point of this page is past the sidebar's own edges.
function offSidebar(x: number, y: number): boolean {
  return x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;
}

// Whether a point of this page is outside the window altogether.
function outsideWindow(x: number, y: number): boolean {
  const w = ghostLink?.window;
  return !!w && (x < w.x || y < w.y || x >= w.x + w.w || y >= w.y + w.h);
}

// ---------------------------------------------------------------------------
// Dropping a tab from another window, or from this one by way of the
// desktop's drag (LOAF-126). While a Loafer tab drag is on -- the browser
// says so -- this sidebar takes it: a slot in Today where it would land, or
// over the pinned area the mark a drag inside the window shows there
// (LOAF-128), and the drop moves it here. Other drags (files, links) are left
// alone.
// ---------------------------------------------------------------------------
let tabDragOn = false;
let dropSlot: HTMLElement|null = null;
// Where in the pinned area it would be pinned, while over it.
let dropPin: PinnedTarget|null = null;

function placeDropSlot(y: number) {
  if (!dropSlot) {
    dropSlot = document.createElement('div');
    dropSlot.className = 'tab drop-slot';
  }
  let before: HTMLElement|null = null;
  for (const r of todayList.querySelectorAll<HTMLElement>(':scope > .tab:not(.drop-slot)')) {
    const rect = gapFreeBox(r, dropSlot, rowPx());
    if (y < rect.top + rect.height / 2) {
      before = r;
      break;
    }
  }
  if (before) {
    if (before.previousElementSibling !== dropSlot) {
      todayList.insertBefore(dropSlot, before);
    }
  } else if (todayList.lastElementChild !== dropSlot) {
    todayList.appendChild(dropSlot);
  }
}

function clearDropSlot() {
  dropSlot?.remove();
  dropPin = null;
  clearPinnedMarks();
  pinnedList.classList.remove('drop-target');
}

// Where the slot is, among Today's tabs.
function dropSlotIndex(): number {
  let i = 0;
  for (const el of todayList.children) {
    if (el === dropSlot) {
      break;
    }
    if (el.classList.contains('tab')) {
      i++;
    }
  }
  return i;
}

callbackRouter.onTabDragChanged.addListener((active: boolean) => {
  tabDragOn = active;
  if (!active) {
    // Over, and not dropped here: back to the space it found this one in.
    if (!drag) {
      endHtmlDrag();
    }
    clearDropSlot();
  }
});

// A link dragged from a page (LOAF-139): the sidebar takes it as it takes a
// tab, a tab where it lands in Today or a pin in the pinned area. Only web
// links; anything else is left alone.
function linkOf(e: DragEvent): {url: string, title: string}|null {
  const dt = e.dataTransfer;
  if (!dt || !Array.from(dt.types).includes('text/uri-list')) {
    return null;
  }
  // Its URL can only be read on the drop; until then, that there is one.
  const url = (dt.getData('text/uri-list') || '').split(/\r?\n/)
      .find(l => l && !l.startsWith('#')) || '';
  // The link's text, from the page's markup. Not parsed as HTML: this
  // page's Trusted Types refuse a string there, and it isn't trusted.
  const a = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(dt.getData('text/html') || '');
  const entities: {[k: string]: string} = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '};
  const title = a ? a[1]!.replace(/<[^>]*>/g, '')
                         .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => entities[e]!)
                         .replace(/\s+/g, ' ').trim()
                  : '';
  return {url, title: title || url};
}
// A link drag that leaves the sidebar has no end this page hears of: once
// it has stayed away a while, it's over.
let linkAwayTimer = 0;
const LINK_AWAY_MS = 1500;
// A drag from outside this page (a tab from elsewhere, a link) is being
// shown here: its slot or mark, and its hold.
let htmlDragOn = false;

// That drag is over without a drop here: its slot and marks go, and a
// switch it made is undone. After a switch mid-drag the drop, or the leave,
// didn't always come (2026-09-25: a link let go on a space's icon left
// its slot until the next switch); every sign that it's over ends it.
function endHtmlDrag() {
  if (!htmlDragOn) {
    return;
  }
  htmlDragOn = false;
  clearTimeout(linkAwayTimer);
  clearDropSlot();
  stopEdgeScroll();
  hopEnd(false);
}
// No pointer events reach the page during a desktop drag: one that does
// means it's over.
document.addEventListener('pointermove', e => {
  if (htmlDragOn && !drag && e.buttons === 0) {
    endHtmlDrag();
  }
});

document.addEventListener('dragover', e => {
  if (drag || (!tabDragOn && !linkOf(e))) {
    return;
  }
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = tabDragOn ? 'move' : 'copy';
  }
  clearTimeout(linkAwayTimer);
  htmlDragOn = true;
  if (!hop) {
    hopBegin();
  }
  hopMove(e.clientX, e.clientY);
  edgeScroll(e.clientY, null);
  // Over the pinned area: pinned there, or into the folder under the
  // pointer, marked as a drag inside the window marks it.
  if (sectionAt(e.clientX, e.clientY) === pinnedList) {
    dropSlot?.remove();
    dropPin = pinnedTarget(e.clientY);
    markPinned(dropPin);
    pinnedList.classList.toggle('drop-target', !pinnedList.querySelector(':scope > .pin-slot, :scope > .folder'));
    return;
  }
  dropPin = null;
  clearPinnedMarks();
  pinnedList.classList.remove('drop-target');
  placeDropSlot(e.clientY);
});
document.addEventListener('dragleave', e => {
  if (drag || e.relatedTarget || !hop) {
    return;
  }
  clearDropSlot();  // off the sidebar
  stopEdgeScroll();
  hopMove(-1, -1);
  if (!tabDragOn) {
    clearTimeout(linkAwayTimer);
    linkAwayTimer = setTimeout(endHtmlDrag, LINK_AWAY_MS);
  }
});
document.addEventListener('drop', e => {
  const link = tabDragOn ? null : linkOf(e);
  if (drag || (!tabDragOn && !link)) {
    return;
  }
  e.preventDefault();
  clearTimeout(linkAwayTimer);
  htmlDragOn = false;
  const pin = dropPin;
  const index = dropSlotIndex();
  clearDropSlot();
  if (link) {
    if (link.url) {
      handler.dropLink(link.url, link.title, !!pin, pin ? pin.parent : 0,
                       pin ? pin.index : index);
    }
    hopEnd(!!link.url);
    return;
  }
  hopEnd(true);
  if (pin) {
    handler.acceptDraggedTabAsPin(pin.parent, pin.index);
  } else {
    handler.acceptDraggedTab(index);
  }
});

// ---------------------------------------------------------------------------
// Switching space mid-drag (LOAF-139). Holding a dragged tab or pin in a band
// just inside the sidebar's left or right edge switches to the previous or
// next space, in the switcher's order and not past the ends; holding it over
// a space's icon in the bottom bar switches to that one. Only after a hold,
// since a drag passes edges all the time; a band's indicator fills as it
// runs, and staying on goes on space by space. The drag carries on in the
// new space and drops there by the usual rules. Cancelled -- Esc, or let go
// on nothing -- the window goes back to the space the drag started in.
//
// Tabs and pins dragged here, and drags from outside that this sidebar takes
// (a tab from another window, LOAF-126; a link from a page) all hold the
// same way.
//
// During the hold the space it goes to peeks in from its side; after it,
// the switch slides as a swipe does (LOAF-72): the space's picture comes the
// rest of the way in, and then it is the space on screen. Held on, it goes
// on to the next after another hold. (2026-09-25: a glow with an
// arrow was tried, and a countdown bar before it; and holds of 350ms, 700
// for each further switch, before 600 for every one.)
// ---------------------------------------------------------------------------
const HOP_BAND_PX = 24;
const HOP_HOLD_MS = 600;
const HOP_PEEK_PX = 40;

interface Hop {
  from: number;       // the space the drag started in
  zone: string;       // '', 'prev', 'next', or 'space:<id>'
  timer: number;
  // Held on after a switch: the zone to arm again once it is in.
  pendingZone: string;
}
let hop: Hop|null = null;
// The space whose list is on screen; a drag holds other renders back, not a
// switch it made itself.
let renderedSpace = 0;

function hopBegin() {
  hopStop();
  hop = {from: activeSpaceId, zone: '', timer: 0, pendingZone: ''};
}

// Where a switch from |zone| goes, or null: the ends, or already there.
function hopTarget(zone: string): number|null {
  if (zone.startsWith('space:')) {
    const id = Number(zone.slice(6));
    return id !== activeSpaceId && spaces.some(s => s.id === id) ? id : null;
  }
  const i = spaces.findIndex(s => s.id === activeSpaceId);
  const j = zone === 'next' ? i + 1 : zone === 'prev' ? i - 1 : -1;
  return i >= 0 && j >= 0 && j < spaces.length ? spaces[j]!.id : null;
}

function hopZoneAt(x: number, y: number): string {
  if (windowSpace || spaces.length < 2 || y < 0 || y >= innerHeight) {
    return '';
  }
  for (const b of spacesBar.querySelectorAll<HTMLElement>('.sp[data-space]')) {
    const r = b.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) {
      return `space:${b.dataset['space']}`;
    }
  }
  if (x >= 0 && x < HOP_BAND_PX) {
    return 'prev';
  }
  if (x >= innerWidth - HOP_BAND_PX && x < innerWidth) {
    return 'next';
  }
  return '';
}

function hopShow(zone: string) {
  spacesBar.querySelectorAll('.sp.hop').forEach(b => b.classList.remove('hop'));
  const to = zone ? hopTarget(zone) : null;
  hopPeek(to);
  if (to !== null && zone.startsWith('space:')) {
    spacesBar.querySelector(`.sp[data-space="${zone.slice(6)}"]`)?.classList.add('hop');
  }
}

// Which side |id| comes in from: +1 the right (later in the switcher's
// order), -1 the left.
function hopSide(id: number): number {
  const i = spaces.findIndex(s => s.id === activeSpaceId);
  return spaces.findIndex(s => s.id === id) > i ? 1 : -1;
}

// The swipe's picture of |target|, from its side, |dx| in.
function hopSwipeTo(target: Space, dx: number, done: () => void = () => {}) {
  closeDownloadsNow();  // a space's picture, not the downloads sheet's (LOAF-83)
  if (!swipe) {
    beginSwipe();
  }
  if (!swipe || swipe.target) {
    return;
  }
  const side = hopSide(target.id);
  if (swipe.to?.id !== target.id || swipe.side !== side) {
    swipe.ghost?.remove();
    swipe.ghost = stillSpace(target);
    document.body.appendChild(swipe.ghost);
    markScrolls(swipe.ghost.querySelector('.lists')!);
    fitNames();
    swipe.side = side;
    swipe.to = target;
  }
  settleSwipe(dx, done);
}

// The space it's going to peeks in; with none, back out. Waits for a slide
// still landing -- the last switch's.
let hopPeekFrame = 0;
function hopPeek(to: number|null) {
  cancelAnimationFrame(hopPeekFrame);
  const target = to === null ? null : spaces.find(s => s.id === to);
  if (swipe?.target) {
    if (target) {
      hopPeekFrame = requestAnimationFrame(() => hopPeek(to));
    }
    return;
  }
  if (target) {
    hopSwipeTo(target, -hopSide(target.id) * HOP_PEEK_PX);
  } else if (swipe) {
    const s = swipe;
    settleSwipe(0, () => {
      if (swipe === s) {
        endSwipe();
      }
    });
  }
}

// The switch: the space slides the rest of the way in, then it's on screen
// (commitSwipe, as a swipe's).
function hopSlide(id: number) {
  const target = spaces.find(s => s.id === id);
  if (!target || swipe?.target) {
    return;
  }
  hopSwipeTo(target, swipe ? swipe.dx : 0);
  if (swipe) {
    commitSwipe(target);
  } else {
    handler.switchSpace(id);
  }
}

// The pointer, during a drag.
function hopMove(x: number, y: number) {
  if (!hop) {
    return;
  }
  const zone = hopZoneAt(x, y);
  if (zone === hop.zone) {
    return;  // still held there, a switch landing or not
  }
  clearTimeout(hop.timer);
  hop.zone = zone;
  hop.pendingZone = '';
  hopArm();
}

function hopArm() {
  const h = hop!;
  hopShow(h.zone);
  if (!h.zone || hopTarget(h.zone) === null) {
    return;
  }
  h.timer = setTimeout(() => {
    const to = hop === h ? hopTarget(h.zone) : null;
    if (to === null) {
      return;
    }
    // Armed again once the switch is in (onSpacesChanged), if still held.
    h.pendingZone = h.zone;
    hopSlide(to);
  }, HOP_HOLD_MS);
}

function hopStop() {
  if (hop) {
    clearTimeout(hop.timer);
  }
  hopShow('');
}

// The drag is over: |kept| if it was dropped here, in the space on screen.
// Otherwise the window goes back to where the drag started.
function hopEnd(kept: boolean) {
  const h = hop;
  hopStop();
  hop = null;
  if (h && !kept && h.from && activeSpaceId !== h.from &&
      spaces.some(s => s.id === h.from)) {
    handler.switchSpace(h.from);
  }
}

// A switch mid-drag replaces the list, and the dragged row with it, which
// takes the pointer's capture along: the moves past the sidebar stop coming.
// The body holds it instead.
function keepCapture(row: HTMLElement, pointerId: number) {
  if (!row.isConnected && !document.body.hasPointerCapture(pointerId)) {
    try {
      document.body.setPointerCapture(pointerId);
    } catch {
      // Released meanwhile: the drag is ending.
    }
  }
}

function startDragTracking(row: HTMLElement, tab: Tab, e: PointerEvent,
                           pressed: HTMLElement = row) {
  const ghost = row.cloneNode(true) as HTMLElement;
  const pill = row.classList.contains('split-pill');
  ghost.className = 'tab drag-ghost' + (pill ? ' split-pill' : '');
  // Where it lands: a small gap with a line in it, as everywhere a row can
  // be dropped (LOAF-354) -- a split's pill too.
  const slot = document.createElement('div');
  slot.className = 'tab drop-slot';
  const r = row.getBoundingClientRect();
  drag = {tab, row, ghost, slot, startX: e.clientX, startY: e.clientY,
          pointerId: e.pointerId, active: false, pinTarget: null,
          grabX: e.clientX - r.left, grabY: e.clientY - r.top, out: '',
          outsideWindow: false, overSplit: false, pressed,
          lastX: e.clientX, lastY: e.clientY};
  pressed.setPointerCapture(e.pointerId);
  beginGhost(row);
}

function onPointerMove(e: PointerEvent) {
  const d = drag;
  if (!d || e.pointerId !== d.pointerId) {
    return;
  }
  if (!d.active) {
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD_PX) {
      return;
    }
    d.active = true;
    document.body.classList.add('dragging');
    const r = d.row.getBoundingClientRect();
    d.ghost.style.width = r.width + 'px';
    const parent = d.row.parentElement;
    if (!parent) {
      // The row left the DOM before the drag got going -- its tab was closed,
      // or the list was rebuilt. Nothing to drag.
      endDrag(false);
      return;
    }
    document.body.appendChild(d.ghost);
    liftGhost(d.ghost);
    parent.insertBefore(d.slot, d.row);
    d.row.classList.add('dragging');
    hopBegin();
  }
  keepCapture(d.pressed, d.pointerId);
  d.lastX = e.clientX;
  d.lastY = e.clientY;
  placeGhost(d.ghost, e.clientX, e.clientY);
  moveGhost(d.ghost, e.clientX, e.clientY);
  edgeScroll(e.clientY, () => onPointerMove(e));
  // Out of the window nothing here is the target. The first time, the drag
  // goes to the desktop: the row's image follows the pointer anywhere, every
  // Loafer sidebar can take it, and a release outside them all opens a new
  // window (LOAF-125, 126).
  // Past the sidebar's edge the drag goes to the desktop's: it knows which
  // window is on top, so a window lying over this one can take the tab --
  // this one can't tell it's there, and kept it (seen in a test).
  if (!d.out && offSidebar(e.clientX, e.clientY)) {
    d.out = 'asked';
    handler.startTabDrag(d.tab.id, Math.round(d.grabX), Math.round(d.grabY))
        .then(({osDrag}) => {
          if (drag !== d) {
            return;
          }
          if (osDrag) {
            d.out = 'handed';
            endDrag(false);
          } else {
            d.out = 'own';
            // Where the pointer is now: it may have stopped while asking,
            // over the page's edge (LOAF-112).
            if (offSidebar(d.lastX, d.lastY) && !d.outsideWindow) {
              handler.dragOverPage(Math.round(d.lastX), Math.round(d.lastY))
                  .then(({split}) => {
                    if (drag === d) {
                      d.overSplit = split;
                    }
                  });
            }
          }
        });
  }
  d.outsideWindow = outsideWindow(e.clientX, e.clientY);
  hopMove(e.clientX, e.clientY);
  if (d.out === 'own' &&
      ((offSidebar(e.clientX, e.clientY) && !d.outsideWindow) || d.overSplit)) {
    handler.dragOverPage(Math.round(e.clientX), Math.round(e.clientY))
        .then(({split}) => {
          if (drag === d) {
            d.overSplit = split;
          }
        });
  }
  if (d.outsideWindow) {
    d.slot.remove();
    d.pinTarget = null;
    clearPinnedMarks();
    pinnedList.classList.remove('drop-target');
    todayList.classList.remove('drop-target');
    return;
  }
  const list = sectionAt(e.clientX, e.clientY);
  // Over the pinned area: pin it there, or into the folder under the
  // pointer. The slot only ever shows in Today.
  if (list === pinnedList) {
    d.slot.remove();
    d.pinTarget = pinnedTarget(e.clientY);
    markPinned(d.pinTarget);
    pinnedList.classList.toggle('drop-target', !pinnedList.querySelector(':scope > .pin-slot, :scope > .folder'));
    todayList.classList.remove('drop-target');
    return;
  }
  d.pinTarget = null;
  clearPinnedMarks();
  if (list) {
    placeSlot(list, e.clientY);
  }
}

document.addEventListener('pointermove', onPointerMove);
document.addEventListener('pointerup', e => {
  if (drag && e.pointerId === drag.pointerId) {
    endDrag(true);
  }
});
document.addEventListener('pointercancel', () => endDrag(false));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && drag) {
    endDrag(false);
  }
});

// ---------------------------------------------------------------------------
// Rows are kept, not rebuilt (LOAF-37). Every row has a key -- its tab, pin or
// folder -- and lives in `rows` for as long as that thing is on screen. An
// update changes the row in place and moves it only if its place changed, so
// a row being typed into, dragged or hovered keeps its node, its focus and its
// listeners. render() used to empty both lists and build every row again on
// each tab update (a title, a favicon, a new tab anywhere), which wiped a
// half-typed folder name, orphaned a pressed row mid-drag and made favicons
// flicker; each of those had its own rescue until then.
//
// A row's listeners read the row's current data from its state object, never
// from what was true when the row was made.
// ---------------------------------------------------------------------------
const rows = new Map<string, HTMLElement>();
const rowState = new WeakMap<HTMLElement, unknown>();

function keyedRow<S>(key: string, make: (state: S) => HTMLElement,
                     state: S, update: (row: HTMLElement, state: S) => void): HTMLElement {
  let row = rows.get(key);
  let st = row ? rowState.get(row) as S : undefined;
  if (!row || !st) {
    st = state;
    row = make(st);
    row.dataset['key'] = key;
    rowState.set(row, st);
    rows.set(key, row);
  } else {
    Object.assign(st as object, state);
  }
  update(row, st);
  return row;
}

// Put `wanted` into `list` in that order, moving only the rows that are out of
// place. Unkeyed children -- the drop slot, a folder being named -- are left
// where they are; keyed rows no longer wanted are removed.
function reconcile(list: HTMLElement, wanted: HTMLElement[]) {
  const keep = new Set(wanted);
  for (const child of Array.from(list.children) as HTMLElement[]) {
    if (child.dataset['key'] && !keep.has(child)) {
      child.remove();
    }
  }
  let ref = list.firstElementChild as HTMLElement|null;
  for (const el of wanted) {
    while (ref && !ref.dataset['key']) {
      ref = ref.nextElementSibling as HTMLElement|null;
    }
    if (ref === el) {
      ref = el.nextElementSibling as HTMLElement|null;
      continue;
    }
    list.insertBefore(el, ref);
  }
}

// The favicon (or the letter tile when there is none). Only touched when the
// URL or title changed: setting the same background again is what flickered.
// |key| is the page's icon as its tab has it (Tab.faviconKey, LOAF-491): a
// new one asks chrome://favicon2 again -- the icon has arrived and been
// saved since -- carried in the address so Blink's image cache, which kept
// the globe, doesn't answer. "" keeps the last one: a pin's tab closing
// doesn't make its icon ask again.
function setFavicon(el: HTMLElement, url: string, label: string, key = '') {
  key = key || el.dataset['iconKey'] || '';
  if (el.dataset['url'] === url && el.dataset['label'] === label &&
      (el.dataset['iconKey'] || '') === key) {
    return;
  }
  el.dataset['url'] = url;
  el.dataset['label'] = label;
  el.dataset['iconKey'] = key;
  el.className = 'fi ' + tileClass(label);
  el.textContent = (label || '?').slice(0, 2);
  el.dataset['letter'] = firstLetter(label);
  el.style.backgroundImage = '';
  if (/^https?:/.test(url)) {
    el.classList.add('has-icon');
    const image = getFaviconForPageURL(url, false);
    // favicon2 ignores a parameter it doesn't know.
    el.style.backgroundImage = key ?
        image.replaceAll('pageUrl=', `icon=${encodeURIComponent(key)}&pageUrl=`) : image;
  }
}

// What stands for a site where a theme has letters (LOAF-589): its name's first letter, past
// any quote or bracket.
function firstLetter(label: string): string {
  return label.match(/[\p{L}\p{N}]/u)?.[0] ?? '?';
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) {
    el.textContent = text;
  }
}

interface TabRowState {
  tab: Tab;
  index: number;
  depth: number;
}

function makeTabRow(st: TabRowState): HTMLElement {
  const row = document.createElement('div');
  row.className = 'tab';
  row.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.x, .closed-note')) {
      return;
    }
    // Half of a split: the pill moves, the split whole (2026-09-28,
    // LOAF-113). In the pinned area the pin carries it; its tab stays put.
    const pill = row.parentElement?.classList.contains('split-pill') ?
        row.parentElement : null;
    if (pill && pill.parentElement === pinnedList) {
      return;
    }
    startDragTracking(pill ?? row, st.tab, e, row);
  });
  const fav = document.createElement('span');
  fav.className = 'fi';
  const title = document.createElement('span');
  title.className = 't';
  const pin = document.createElement('span');
  pin.className = 'x pin';
  pin.title = 'Pin to this space';
  pin.appendChild(icon('pin'));
  pin.addEventListener('click', e => {
    e.stopPropagation();
    if (activeSpaceId) {
      handler.pinTab(activeSpaceId, st.tab.id, 0, -1);
    }
  });
  const close = document.createElement('span');
  close.className = 'x';
  close.title = 'Close';
  close.appendChild(icon('x'));
  close.addEventListener('click', e => {
    e.stopPropagation();
    handler.closeTab(st.tab.id);
  });
  row.addEventListener('click', () => {
    if (!suppressClick) {
      handler.activateTab(st.tab.id);
    }
  });
  onMiddleClick(row, () => handler.closeTab(st.tab.id));
  row.addEventListener('contextmenu', e => {
    e.preventDefault();
    openTabMenu(st.tab, e.clientX, e.clientY);
  });
  row.addEventListener('dblclick', e => {
    if ((e.target as HTMLElement).closest('.x')) {
      return;
    }
    renameTab(row, st.tab);
  });
  // The sound and the buttons float over the title's end (LOAF-227): the
  // title has the row's whole width, fading out beneath what shows.
  const acts = document.createElement('span');
  acts.className = 'acts';
  acts.append(makeSound(() => st.tab), pin, close);
  // The same tabs everywhere (LOAF-437): the device an arrived tab came
  // from, until it's opened here; and, for the tab on screen that device
  // closed, the choice -- it closes here once it's left.
  const from = document.createElement('span');
  from.className = 'from';
  from.hidden = true;
  const note = document.createElement('div');
  note.className = 'closed-note';
  note.setAttribute('role', 'status');
  note.hidden = true;
  const noteText = document.createElement('div');
  noteText.className = 'closed-text';
  const keep = document.createElement('button');
  keep.className = 'keep';
  keep.textContent = 'Keep it open';
  keep.addEventListener('click', () => handler.answerClosedTab(st.tab.id, true));
  const closeNow = document.createElement('button');
  closeNow.textContent = 'Close now';
  closeNow.addEventListener('click', () => handler.answerClosedTab(st.tab.id, false));
  const buttons = document.createElement('div');
  buttons.className = 'closed-buttons';
  buttons.append(keep, closeNow);
  note.append(noteText, buttons);
  note.addEventListener('click', e => e.stopPropagation());
  note.addEventListener('dblclick', e => e.stopPropagation());
  row.append(fav, title, from, acts, note);
  return row;
}

function updateTabRow(row: HTMLElement, st: TabRowState) {
  const {tab} = st;
  row.classList.toggle('active', tab.active);
  // In another window (LOAF-129): drawn as any other row (2026-09-25);
  // a click brings it here.
  row.classList.toggle('elsewhere', tab.elsewhere);
  row.dataset['index'] = String(st.index);
  if (st.depth) {
    row.dataset['depth'] = String(st.depth);
    row.style.setProperty('--depth', String(st.depth));
  } else {
    delete row.dataset['depth'];
    row.style.removeProperty('--depth');
  }
  setFavicon(row.querySelector<HTMLElement>('.fi')!, tab.url, tab.title, tab.faviconKey);
  setText(row.querySelector<HTMLElement>('.t')!, tab.name || tab.title || tab.url);
  const from = row.querySelector<HTMLElement>('.from')!;
  from.hidden = !tab.mirroredFrom;
  setText(from, tab.mirroredFrom);
  const note = row.querySelector<HTMLElement>('.closed-note')!;
  note.hidden = !tab.closedOn;
  row.classList.toggle('closed-there', !!tab.closedOn);
  setText(note.querySelector<HTMLElement>('.closed-text')!,
          `Closed on ${tab.closedOn}. It closes here when you leave it.`);
  updateSound(row, tab);
}

// A tab's sound (LOAF-212, the maintainer's pick C1 of six mockups): the media
// player's bars while it plays; on the row's hover, the speaker, which mutes
// and unmutes it as the tab strip's does; the slashed speaker for as long as
// it is muted, playing or not. |tabOf| reads the row's state object, which
// outlives any one tab value (LOAF-37).
function makeSound(tabOf: () => Tab|undefined): HTMLElement {
  const slot = document.createElement('span');
  slot.className = 'snd';
  const bars = document.createElement('span');
  bars.className = 'snd-eq';
  bars.setAttribute('aria-hidden', 'true');
  bars.append(document.createElement('span'), document.createElement('span'),
              document.createElement('span'));
  const speaker = document.createElement('span');
  speaker.className = 'x au';
  const on = icon('volume');
  on.classList.add('au-on');
  const off = icon('volume-off');
  off.classList.add('au-off');
  speaker.append(on, off);
  speaker.addEventListener('click', e => {
    e.stopPropagation();
    const tab = tabOf();
    if (tab) {
      handler.setTabMuted(tab.id, !tab.muted);
    }
  });
  slot.append(bars, speaker);
  return slot;
}

function updateSound(row: HTMLElement, tab: Tab|undefined) {
  // Unloaded (LOAF-233): dimmed until opened. Here because every row's
  // state passes through it.
  row.classList.toggle('unloaded', !!tab && tab.unloaded && !tab.active);
  row.classList.toggle('snd-on', !!tab && (tab.audible || tab.muted));
  row.classList.toggle('snd-muted', !!tab && tab.muted);
  row.querySelector<HTMLElement>('.au')!.title = tab?.muted ? 'Unmute tab' : 'Mute tab';
}

// The menu's item for it, while the tab plays or is muted.
function soundMenuItem(tab: Tab): MenuItem|null {
  if (!tab.audible && !tab.muted) {
    return null;
  }
  return {label: tab.muted ? 'Unmute tab' : 'Mute tab',
          fn: () => handler.setTabMuted(tab.id, !tab.muted)};
}

// The menu's "keep loaded" item (LOAF-248): only while something unloads
// tabs (Memory Saver or idle spaces), and its opposite once the site is on
// the list.
function keepLoadedMenuItem(tab: Tab): MenuItem|null {
  if (!tab.keepLoaded) {
    return null;
  }
  const listed = tab.keepLoaded === 'listed';
  return {label: listed ? 'Stop keeping this site loaded' : 'Keep this site loaded',
          fn: () => handler.setKeepLoaded(tab.id, !listed)};
}

// Unloading on demand (LOAF-401): "Unload tab" and "Unload other tabs",
// each only when it would unload something -- never the tab on screen, one
// playing or holding typed input (the browser's |unloadable|).
function unloadMenuItems(tab: Tab): MenuItem[] {
  const items: MenuItem[] = [];
  if (tab.unloadable) {
    items.push({label: 'Unload tab', fn: () => handler.unload(UnloadScope.kTab, tab.id, 0)});
  }
  if (lastTabs.some(t => t.unloadable && t.id !== tab.id)) {
    items.push({label: 'Unload other tabs', fn: () => handler.unload(UnloadScope.kOtherTabs, tab.id, 0)});
  }
  return items;
}

// A space's menu (LOAF-401), on its footer icon or, for the space on
// screen, its name at the top: "Unload this space" while any of its tabs
// would unload. The name's menu has New folder first, as the empty space
// above the divider does (LOAF-417: Unload had taken its place there).
// With nothing in it, the right-click does what it did before.
function openSpaceMenu(e: MouseEvent, spaceId: number, first: MenuItem[] = []) {
  const items = [...first];
  if (lastTabs.some(t => t.unloadable && t.spaceId === spaceId)) {
    items.push({label: 'Unload this space', fn: () => handler.unload(UnloadScope.kSpace, 0, spaceId)});
  }
  if (!items.length) {
    return;
  }
  e.preventDefault();
  openMenu(items, e.clientX, e.clientY);
}

function tabRow(tab: Tab, index: number, depth = 0): HTMLElement {
  return keyedRow<TabRowState>(`tab:${tab.id}`, makeTabRow, {tab, index, depth}, updateTabRow);
}

// ---------------------------------------------------------------------------
// A split's two tabs as one pill (LOAF-113, 2026-09-28): the two rows,
// one above the other in the split's order -- left or top first -- inside a
// card of their own. Each row is still its tab's own (LOAF-37): its click,
// its ✕, its menu -- with the split's items first -- and its rename. The pill
// is one row of its section: dragged, it takes the split whole. In the
// pinned area (a pin's tab in the split) it stands in the pin's place.
// ---------------------------------------------------------------------------
interface SplitPillState {
  rows: HTMLElement[];
  stacked: boolean;
  // In the pinned area: the pin's parent folder and place, as its row had.
  parent?: string;
  pos?: string;
}

function makeSplitPill(_st: SplitPillState): HTMLElement {
  const pill = document.createElement('div');
  pill.className = 'tab split-pill';
  pill.dataset['tabs'] = '2';
  return pill;
}

function updateSplitPill(pill: HTMLElement, st: SplitPillState) {
  pill.classList.toggle('stacked', st.stacked);
  pill.classList.toggle('has-active', st.rows.some(r => r.classList.contains('active')));
  if (st.parent !== undefined && st.pos !== undefined) {
    pill.dataset['parent'] = st.parent;
    pill.dataset['pos'] = st.pos;
  } else {
    delete pill.dataset['parent'];
    delete pill.dataset['pos'];
  }
  reconcile(pill, st.rows);
}

function splitPill(id: string, rows: HTMLElement[], stacked: boolean,
                   pinnedAt?: HTMLElement): HTMLElement {
  return keyedRow<SplitPillState>(
      `split:${id}`, makeSplitPill,
      {rows, stacked, parent: pinnedAt?.dataset['parent'], pos: pinnedAt?.dataset['pos']},
      updateSplitPill);
}

// ---------------------------------------------------------------------------
// Tab context menu: move to another space, pin, close.
// ---------------------------------------------------------------------------
let menuEl: HTMLElement|null = null;
// The peek's state (LOAF-78, below), here so the menu code above it can
// report to it from the start.
let pointerInside = false;
let lastPeekState = '';
let peekColors: [string, string, string] = ['', '', ''];  // and the text choice
let peekTop = 0;  // how far the card is below the window's top

function closeTabMenu() {
  closeSideMenu();
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
  setOverhang(0);
  favsEl.querySelector('.fav-more')?.classList.remove('open');
  // The "+N" chip shows its menu is open (LOAF-87).
  document.querySelector('#bar-more')?.classList.remove('on');
  reportPeekState();
}

interface MenuItem {
  label: string;
  fn: () => void;
  cls?: string;
  head?: boolean;
  // Shown dimmed, and does nothing (Back or Forward with nowhere to go,
  // LOAF-185).
  disabled?: boolean;
  // A row of colours to pick from instead of a button (a folder's colour,
  // LOAF-82). '' in |colors| is "no colour of its own".
  swatches?: {colors: string[], current: string, pick: (color: string) => void};
  // The ⋯ menu's (LOAF-316): a Lucide icon before the label, the key it's
  // on after it; a side menu, opened by hover or →; a line between groups;
  // a strip of big buttons (each an item with an icon and a |short| label);
  // and the zoom row.
  icon?: string;
  key?: string;
  // A theme to pick (LOAF-594): "Aa" in it before the label, and a word at the
  // row's end.
  sample?: Theme;
  note?: string;
  sub?: MenuItem[];
  sep?: boolean;
  strip?: MenuItem[];
  short?: string;
  zoom?: boolean;
}

// Menus keep MENU_MARGIN from the sidebar's edges, the room their shadow in
// .ctx is sized for -- where they fit. One that doesn't (the sidebar goes
// down to 150px, LOAF-86) keeps its size and reaches past the right edge,
// over the page (LOAF-142), as Zen's do: the browser widens this page's view
// by the overhang while the menu is open, over the page and not moving it.
// The page itself stays the sidebar's width (--sidebar-w freezes it), the
// rest of the view see-through; a press there closes the menu, as outside a
// native one.
const MENU_MARGIN = 12;

// The overhang asked for, and the sidebar's width while there is one.
let overhang = 0;
let frozenWidth = 0;
let unfreezeTimer = 0;
function freezeWidth() {
  clearTimeout(unfreezeTimer);
  if (!frozenWidth) {
    frozenWidth = window.innerWidth;
    document.documentElement.style.setProperty('--sidebar-w', `${frozenWidth}px`);
  }
}
function unfreezeWidth() {
  clearTimeout(unfreezeTimer);
  frozenWidth = 0;
  document.documentElement.style.removeProperty('--sidebar-w');
}
// Where the open menus are (LOAF-359): the hidden sidebar's shadow is the
// browser's, drawn over this page, and the menus' shapes are cut out of it
// so they lie on top. Every menu change passes setOverhang(); sent once a
// frame, after the menus have been placed.
let menuShapesFrame = 0;
let menuShapesSent = '';
function queueMenuShapes() {
  if (menuShapesFrame) {
    return;
  }
  menuShapesFrame = requestAnimationFrame(() => {
    menuShapesFrame = 0;
    const menus = Array.from(document.querySelectorAll<HTMLElement>('.ctx'));
    const rects: number[] = [];
    for (const m of menus) {
      const r = m.getBoundingClientRect();
      rects.push(Math.floor(r.left), Math.floor(r.top), Math.ceil(r.width), Math.ceil(r.height));
    }
    const radius = menus[0] ? Math.round(parseFloat(getComputedStyle(menus[0]).borderTopLeftRadius) || 0) : 0;
    const key = `${rects.join(',')}/${radius}`;
    if (key !== menuShapesSent) {
      menuShapesSent = key;
      handler.setMenuShapes(rects, radius);
    }
  });
}

function setOverhang(px: number) {
  queueMenuShapes();
  if (px === overhang) {
    if (!px && frozenWidth && window.innerWidth <= frozenWidth) {
      unfreezeWidth();  // frozen for a menu that turned out to fit
    }
    return;
  }
  overhang = px;
  handler.setMenuOverhang(px);
  if (!px) {
    // Stays frozen until the view is back to the sidebar's width, so the
    // page doesn't spread over the overhang for a frame on the way.
    unfreezeTimer = setTimeout(unfreezeWidth, 500);
  }
}
window.addEventListener('resize', () => {
  if (!overhang && frozenWidth && window.innerWidth <= frozenWidth) {
    unfreezeWidth();
  }
  if (overhang && menuEl && window.innerWidth > frozenWidth) {
    menuEl.style.visibility = '';
  }
});

// Tab stays in the sidebar, going round from its last control to its first
// and back (LOAF-174). Past the end the browser would move the focus on to
// the page by keyboard traversal, which the page takes as a Tab pressed into
// it: its "Skip to content" link focused and shown. F6 is the way between
// the sidebar and the page, as between Chromium's panes.
function tabStops(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(
             'a[href], button, input, select, textarea, [tabindex]')]
      .filter(el => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled &&
                    el.getClientRects().length > 0 &&
                    getComputedStyle(el).visibility !== 'hidden');
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) {
    return;
  }
  const stops = tabStops();
  if (!stops.length) {
    e.preventDefault();
    return;
  }
  const at = stops.indexOf(document.activeElement as HTMLElement);
  if (e.shiftKey ? at <= 0 : at === stops.length - 1) {
    e.preventDefault();
    stops[e.shiftKey ? stops.length - 1 : 0]!.focus();
  }
});

// Whether the last input was the keyboard: a menu opened from it takes the
// focus to its first item, and gives it back on Escape (LOAF-79).
let lastInputKeyboard = false;
let menuOpener: HTMLElement|null = null;
document.addEventListener('keydown', () => { lastInputKeyboard = true; }, true);
document.addEventListener('pointerdown', () => { lastInputKeyboard = false; }, true);
const menuItems = () => {
  // In a side menu (LOAF-316) its own items; otherwise the menu's.
  const box = sideEl?.contains(document.activeElement) ? sideEl : menuEl;
  return box ? [...box.querySelectorAll<HTMLElement>(
      '.ctx-item:not(:disabled), .ctx-swatch, .ctx-sbtn, .ctx-zbtn:not(:disabled)')] : [];
};

function placeMenu(m: HTMLElement, x: number, y: number) {
  const opener = document.activeElement;
  menuOpener = opener instanceof HTMLElement && opener !== document.body ? opener : null;
  // Measured at the sidebar's width, whatever the view is now.
  freezeWidth();
  const sidebarWidth = frozenWidth;
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  const clamp = (v: number, size: number, room: number) =>
      Math.max(MENU_MARGIN, Math.min(v, room - size - MENU_MARGIN));
  // Inside the sidebar where it fits; where it doesn't, as little past its
  // edge as it can.
  const left = clamp(x, r.width, Math.max(sidebarWidth, r.width + 2 * MENU_MARGIN));
  m.style.left = `${left}px`;
  m.style.top = `${clamp(y, r.height, window.innerHeight)}px`;
  menuEl = m;
  const need = Math.max(0, Math.ceil(left + r.width + MENU_MARGIN - sidebarWidth));
  // Opened from the keyboard, its first item takes the focus -- once it
  // shows: a hidden one takes none.
  const enter = () => {
    if (lastInputKeyboard && menuEl === m) {
      menuItems()[0]?.focus();
    }
  };
  if (need && window.innerWidth < sidebarWidth + need) {
    // Out of sight until the view has grown, rather than cut off at the
    // edge for a frame; shown anyway if the browser can't give the room.
    m.style.visibility = 'hidden';
    setTimeout(() => { m.style.visibility = ''; enter(); }, 150);
  } else {
    enter();
  }
  setOverhang(need);
  reportPeekState();
}

function openMenu(items: MenuItem[], x: number, y: number) {
  closeTabMenu();
  menuPointerMoved = false;
  const m = document.createElement('div');
  m.className = 'ctx';
  for (const it of items) {
    if (it.head) {
      const h = document.createElement('div');
      h.className = 'ctx-head';
      h.textContent = it.label;
      m.appendChild(h);
      continue;
    }
    if (it.swatches) {
      const {colors, current, pick} = it.swatches;
      const row = document.createElement('div');
      row.className = 'ctx-swatches';
      for (const c of colors) {
        const b = document.createElement('button');
        b.className = 'ctx-swatch' + (c ? '' : ' none') +
            (c.toLowerCase() === current.toLowerCase() ? ' on' : '');
        b.title = c || 'No colour: the text colour';
        b.setAttribute('aria-label', b.title);
        if (c) {
          b.style.background = c;
        }
        b.addEventListener('click', () => { closeTabMenu(); pick(c); });
        row.appendChild(b);
      }
      m.appendChild(row);
      continue;
    }
    if (it.sep) {
      const line = document.createElement('div');
      line.className = 'ctx-sep';
      m.appendChild(line);
      continue;
    }
    if (it.strip) {
      m.appendChild(menuStrip(it.strip));
      continue;
    }
    if (it.zoom) {
      m.appendChild(menuZoomRow());
      continue;
    }
    m.appendChild(menuRow(it, 0));
  }
  placeMenu(m, x, y);
}

// A row of a menu: its icon, label, and key or the arrow of a side menu.
function menuRow(it: MenuItem, depth: number): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'ctx-item ' + (it.cls || '');
  b.disabled = !!it.disabled;
  if (it.icon || it.key || it.sub || it.sample) {
    b.classList.add('ctx-rich');
    if (it.sample) {
      const aa = document.createElement('span');
      aa.className = 'ctx-aa';
      dressSample(aa, it.sample);
      b.appendChild(aa);
    }
    if (it.icon) {
      const svg = lucideIcon(it.icon);
      svg.classList.add('ctx-ic');
      b.appendChild(svg);
    }
    const label = document.createElement('span');
    label.className = 'ctx-label';
    label.textContent = it.label;
    b.appendChild(label);
    if (it.note) {
      const note = document.createElement('span');
      note.className = 'ctx-also';
      note.textContent = it.note;
      b.appendChild(note);
    }
    if (it.sub) {
      const chev = lucideIcon('chevron-right');
      chev.classList.add('ctx-chev');
      b.appendChild(chev);
      b.setAttribute('aria-haspopup', 'menu');
    } else if (it.key) {
      // Drawn from the attribute, so the row's text stays its label.
      b.dataset['key'] = it.key;
    }
  } else {
    b.textContent = it.label;
  }
  if (it.sub) {
    const sub = it.sub;
    // Only a pointer really moving over it: a menu opened under a resting
    // one (from the keyboard) gets a mouseenter with no move at all.
    b.addEventListener('mouseenter', () => { if (menuPointerMoved) openSideMenu(b, sub); });
    b.addEventListener('click', () => openSideMenu(b, sub, true));
  } else {
    b.addEventListener('click', () => { closeTabMenu(); it.fn(); });
    if (!depth) {
      // A row of the menu itself, hovered, puts any side menu away.
      b.addEventListener('mouseenter', closeSideMenuOnHover);
    }
  }
  return b;
}

// The ⋯ menu's strip (LOAF-316): its most used commands as big buttons.
function menuStrip(items: MenuItem[]): HTMLElement {
  const row = document.createElement('div');
  row.className = 'ctx-strip';
  for (const it of items) {
    const b = document.createElement('button');
    b.className = 'ctx-sbtn';
    b.title = it.key ? `${it.label} (${it.key})` : it.label;
    b.setAttribute('aria-label', it.label);
    b.append(lucideIcon(it.icon || ''), document.createTextNode(it.short || it.label));
    b.addEventListener('click', () => { closeTabMenu(); it.fn(); });
    b.addEventListener('mouseenter', closeSideMenuOnHover);
    row.appendChild(b);
  }
  return row;
}

// The zoom row: the page on screen's zoom, − and + changing it without
// closing the menu, and full screen.
function menuZoomRow(): HTMLElement {
  const row = document.createElement('div');
  row.className = 'ctx-zoom';
  const label = document.createElement('span');
  label.className = 'ctx-zoom-label';
  const ic = lucideIcon('zoom-in');
  ic.classList.add('ctx-ic');
  label.append(ic, document.createTextNode('Zoom'));
  const value = document.createElement('span');
  value.className = 'ctx-zoom-value';
  const button = (name: string, title: string, fn: () => void) => {
    const b = document.createElement('button');
    b.className = 'ctx-zbtn';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.appendChild(lucideIcon(name));
    b.addEventListener('click', fn);
    return b;
  };
  const show = (percent: number) => {
    value.textContent = percent ? `${percent}%` : '—';
    out.disabled = inBtn.disabled = !percent;
  };
  const step = (n: number) => handler.zoom(n).then(({percent}) => show(percent));
  const out = button('minus', 'Zoom out', () => void step(-1));
  const inBtn = button('plus', 'Zoom in', () => void step(1));
  const full = button('maximize', menuKeys['fullscreen'] ? `Full screen (${menuKeys['fullscreen']})` : 'Full screen',
                      () => { closeTabMenu(); handler.runCommand(FooterCommand.kFullscreen); });
  row.append(label, out, value, inBtn, full);
  row.addEventListener('mouseenter', closeSideMenuOnHover);
  void step(0);
  return row;
}

// Whether the pointer has moved since the menu opened (LOAF-316), and since
// a side menu opened (LOAF-329). Only a move to somewhere new counts: when
// what's under a resting pointer changes -- a side menu widening the view --
// Chromium sends a made-up move to the same spot, an ordinary pointermove,
// and the row or strip button under it then took it for the pointer
// arriving and put the side menu away as it opened.
let menuPointerMoved = false;
let sidePointerMoved = false;
let lastPointerAt = '';
document.addEventListener('pointermove', e => {
  const at = `${e.screenX},${e.screenY}`;
  if (at === lastPointerAt) {
    return;
  }
  lastPointerAt = at;
  menuPointerMoved = true;
  sidePointerMoved = true;
}, true);

// The menu's own rows, hovered, put a side menu away -- once the pointer has
// really moved since it opened.
function closeSideMenuOnHover() {
  if (sidePointerMoved) {
    closeSideMenu();
  }
}

// A side menu (LOAF-316): beside its row, in the menu's colours; it reaches
// over the page where the sidebar is narrow, as a menu does (LOAF-142).
let sideEl: HTMLElement|null = null;
let sideRow: HTMLElement|null = null;
function openSideMenu(row: HTMLElement, items: MenuItem[], focus = false) {
  if (sideRow === row && sideEl) {
    if (focus) {
      sideEl.querySelector<HTMLElement>('.ctx-item')?.focus();
    }
    return;
  }
  closeSideMenu();
  if (!menuEl) {
    return;
  }
  // The sidebar keeps its width while the view grows for the side menu;
  // the menu itself may have fitted and let it go.
  freezeWidth();
  const m = document.createElement('div');
  m.className = 'ctx ctx-side';
  m.setAttribute('role', 'menu');
  for (const it of items) {
    m.appendChild(it.sep ? Object.assign(document.createElement('div'), {className: 'ctx-sep'}) : menuRow(it, 1));
  }
  document.body.appendChild(m);
  const parent = menuEl.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const size = m.getBoundingClientRect();
  m.style.left = `${parent.right + 4}px`;
  m.style.top = `${Math.max(MENU_MARGIN, Math.min(r.top - 6, window.innerHeight - size.height - MENU_MARGIN))}px`;
  sideEl = m;
  sideRow = row;
  sidePointerMoved = false;
  row.classList.add('ctx-open');
  const need = Math.ceil(parent.right + 4 + size.width + MENU_MARGIN - frozenWidth);
  // Into it from the keyboard -- once it shows: a hidden one takes no focus.
  const enter = () => {
    if ((focus || lastInputKeyboard) && sideEl === m) {
      m.querySelector<HTMLElement>('.ctx-item')?.focus();
    }
  };
  if (need > overhang && window.innerWidth < frozenWidth + need) {
    // Out of sight until the view has grown, as a menu is (placeMenu).
    m.style.visibility = 'hidden';
    setTimeout(() => { m.style.visibility = ''; enter(); }, 150);
  } else {
    enter();
  }
  setOverhang(Math.max(overhang, need));
}

function closeSideMenu() {
  if (!sideEl) {
    return;
  }
  sideEl.remove();
  sideEl = null;
  sideRow?.classList.remove('ctx-open');
  sideRow = null;
  // Back to what the menu itself needs.
  if (menuEl) {
    const sidebarWidth = frozenWidth || window.innerWidth;
    setOverhang(Math.max(0, Math.ceil(menuEl.getBoundingClientRect().right + MENU_MARGIN - sidebarWidth)));
  }
}

// A split's own menu items (LOAF-114), first in either half's menu.
function splitMenuItems(tab: Tab): MenuItem[] {
  if (!tab.splitId) {
    return [];
  }
  return [
    {label: 'Split view', fn: () => {}, head: true},
    {label: 'Swap sides', fn: () => handler.reverseSplit(tab.id)},
    tab.splitStacked
        ? {label: 'Side by side', fn: () => handler.setSplitLayout(tab.id, false)}
        : {label: 'Stacked', fn: () => handler.setSplitLayout(tab.id, true)},
    {label: 'Separate tabs', fn: () => handler.unsplit(tab.id)},
  ];
}

function openTabMenu(tab: Tab, x: number, y: number) {
  closeTabMenu();
  const m = document.createElement('div');
  m.className = 'ctx';
  const item = (label: string, fn: () => void, cls = '') => {
    const b = document.createElement('button');
    b.className = 'ctx-item ' + cls;
    b.textContent = label;
    b.addEventListener('click', () => { closeTabMenu(); fn(); });
    m.appendChild(b);
  };
  for (const it of splitMenuItems(tab)) {
    if (it.head) {
      const h = document.createElement('div');
      h.className = 'ctx-head';
      h.textContent = it.label;
      m.appendChild(h);
    } else {
      item(it.label, it.fn, 'ctx-split');
    }
  }

  const others = spaces.filter(s => s.id !== tab.spaceId);
  if (others.length) {
    const h = document.createElement('div');
    h.className = 'ctx-head';
    h.textContent = 'Move to space';
    m.appendChild(h);
    const from = spaces.find(s => s.id === tab.spaceId);
    for (const s of others) {
      // One half of a split leaves it and goes alone (LOAF-115).
      item(s.name, () => handler.moveTabToSpace(tab.id, s.id, false), 'ctx-space');
      m.lastElementChild!.prepend(glyph(s.emoji));
      // On another profile it reopens there (LOAF-301): said up front.
      if (from && s.profileId !== from.profileId) {
        const note = document.createElement('span');
        note.className = 'ctx-note';
        note.textContent = `reopens as ${profileName(s.profileId)}`;
        m.lastElementChild!.append(note);
      }
    }
  }
  const sound = soundMenuItem(tab);
  if (sound) {
    item(sound.label, sound.fn);
  }
  const keep = keepLoadedMenuItem(tab);
  if (keep) {
    item(keep.label, keep.fn);
  }
  for (const it of unloadMenuItems(tab)) {
    item(it.label, it.fn);
  }
  item('Rename', () => {
    const row = rows.get(`tab:${tab.id}`);
    if (row) {
      renameTab(row, tab);
    }
  });
  if (tab.name) {
    item('Reset name', () => handler.renameTab(tab.id, ''));
  }
  if (!privateWindow) {
    item('Pin to this space', () => { if (activeSpaceId) handler.pinTab(activeSpaceId, tab.id, 0, -1); });
    item('Add to favorites', () => handler.addFavorite(tab.url, tab.title));
  }
  item('Duplicate', () => handler.duplicateTab(tab.id));
  item('Close tab', () => handler.closeTab(tab.id), 'ctx-danger');
  placeMenu(m, x, y);
}
// A click anywhere else closes a menu -- but a click on the page, or in
// another app, never reaches this document; it takes the focus away from it
// instead (LOAF-95). The space sheet is not a menu: it holds a draft, and
// stays until Save or Cancel.
window.addEventListener('blur', () => closeTabMenu());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    closeTabMenu();
  }
});
document.addEventListener('pointerdown', e => {
  // The "+N" chip toggles its own menu: its click does the closing.
  if (menuEl && !menuEl.contains(e.target as Node) && !sideEl?.contains(e.target as Node) &&
      !(menuEl.id === 'more-exts' && (e.target as Element).closest?.('#bar-more'))) {
    closeTabMenu();
  }
});
document.addEventListener('keydown', e => {
  // A side menu (LOAF-316): Escape or ← back to its row, → into it.
  if (sideEl && (e.key === 'Escape' || e.key === 'ArrowLeft') &&
      sideEl.contains(document.activeElement)) {
    e.preventDefault();
    const row = sideRow;
    closeSideMenu();
    row?.focus();
    return;
  }
  if (menuEl && e.key === 'ArrowRight' && document.activeElement instanceof HTMLElement &&
      document.activeElement.getAttribute('aria-haspopup') === 'menu' &&
      menuEl.contains(document.activeElement)) {
    e.preventDefault();
    document.activeElement.click();
    return;
  }
  if (e.key === 'Escape' && menuEl) {
    closeTabMenu();
    e.preventDefault();  // the Escape was for the menu, not the sheet under it
    // Back to whatever opened it (LOAF-79).
    if (menuOpener?.isConnected) {
      menuOpener.focus();
    }
    menuOpener = null;
    return;
  }
  // ↑ and ↓ move through an open menu's items; Enter on one is its click.
  if (menuEl && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const items = menuItems();
    if (!items.length) {
      return;
    }
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next = at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length;
    items[next]!.focus();
  }
});

// The URL chip: internal pages are the product's own, not "secure" or
// "insecure" sites, so they get the mark instead of a padlock.
// The address chip follows the active tab. With no listed tab active -- an
// empty window shows the hidden placeholder -- it is a hint rather than an
// address (LOAF-71): it used to keep the phase-A mock's made-up address,
// with a padlock in front of it. Since the search bar
// (LOAF-76) it is Zen's plain "Search…", after the bar's search icon.
const URL_HINT = 'Search…';
// The mark at the start of the search bar: a padlock on a secure page, a
// warning on one that is not, the search glass otherwise (LOAF-13) -- an
// error page's too, as nothing came over any connection.
function setSecurity(security: 'none'|'secure'|'insecure'|'internal') {
  if (urlChip.dataset['security'] === security) {
    return;
  }
  urlChip.dataset['security'] = security;
  urlSec.replaceChildren(
      icon(security === 'secure' ? 'lock' : security === 'insecure' ? 'alert' : 'search'));
}

function showUrlHint() {
  urlChip.classList.add('empty');
  urlChip.classList.remove('site');
  urlHost.textContent = URL_HINT;
  urlLock.textContent = '';
  setSecurity('none');
}

function updateUrlChip(url: string, connection: Connection) {
  urlChip.classList.remove('empty');
  let host = url;
  // A padlock for a secure page and a warning for one that is not, drawn as
  // line icons, as the site-controls mockup has them (LOAF-13); an internal
  // page keeps the search glass and its mark.
  let lock = '';
  // Whether an https page is secure is Chromium's to say (LOAF-678): one
  // with a wrong certificate, gone past, has an https address too.
  let security: 'none'|'secure'|'insecure'|'internal' =
      connection === Connection.kSecure ? 'secure' :
      connection === Connection.kNotSecure ? 'insecure' : 'none';
  // A site's name too long for the bar loses its start (LOAF-646). Nothing
  // else does: about:blank#... can end in any name a page likes.
  let site = false;
  try {
    const u = new URL(url);
    host = u.host || url;
    site = u.protocol === 'https:' || u.protocol === 'http:';
    if (u.protocol === 'loafer:' || u.protocol === 'chrome:') {
      lock = '✦';  // internal page
      host = u.host;
      security = 'internal';
    } else if (u.protocol !== 'https:') {
      security = 'insecure';
    }
  } catch {
  }
  urlHost.textContent = host;
  urlChip.classList.toggle('site', site);
  urlLock.textContent = lock;
  setSecurity(security);
}

// ---------------------------------------------------------------------------
// The space sheet (LOAF-73): "+" opens it to create a space, the space's name
// or icon to edit one. It holds a draft; nothing is saved until Create or
// Save, and meanwhile the whole window previews the draft -- the sidebar here,
// the frame and an empty window's tint through PreviewSpaceColor. Cancel and
// Escape put the space's own look back. It replaced a small popover that
// saved each change as it was made, and the inline rename.
// ---------------------------------------------------------------------------
interface Hsl {
  h: number;  // 0..360
  s: number;  // 0..1
  l: number;  // 0..1
}

interface Draft {
  mode: 'new'|'edit';
  spaceId: number;  // edit mode
  // Its profile (LOAF-301), and for a space with tabs open given another,
  // whether they reopen now (true), as each is next shown (false), or not
  // asked yet (null).
  profile: number;
  reopenNow: boolean|null;
  emoji: string;    // the glyph: "icon:<name>", an emoji, or ''
  color: string;
  text: string;     // 'auto' | 'light' | 'dark'
  // Its theme (LOAF-589) by id, '' the same as everywhere; and the look it
  // takes in a theme that has some, '' the first.
  theme: string;
  look: string;
  // A gradient's second colour (LOAF-73), '' for a solid space.
  color2: string;
  // Each end as hue, saturation and lightness: where its dot sits on the
  // field and the slider. Kept beside the hex, not read back from it: black
  // and white have no hue, and hue 360 (the field's right edge) reads back
  // as 0 -- the dot jumped to the left end when it was placed from the hex.
  hsl: Hsl;
  hsl2: Hsl|null;
  // The end the field, the slider and the presets change: 1 or 2, chosen
  // with the chips or by pressing near its dot.
  stop: 1|2;
}
let draft: Draft|null = null;

// A space icon is picked, not typed: asking for an emoji in a text field means
// hunting for the system picker first (2026-09-22).
const EMOJI = [
  '🏠', '💼', '🎓', '🛠️', '🎨', '🎮', '📚', '🎵',
  '🎬', '✈️', '🛒', '💰', '⚽', '🍳', '🌱', '🔬',
  '💡', '📈', '🧪', '🐱', '🐶', '🌍', '⭐', '❤️',
  '🔥', '⚡', '🌙', '☀️', '🌊', '🍀', '🎯', '🧩',
  '📷', '🧠', '📝', '🗂️', '🔒', '🧭', '🚀', '🛰️',
  '🪴', '🍎', '☕', '🍕', '🏔️', '🏝️', '🎧', '📺',
  '🧳', '🎁', '✅', '🔖', '🗞️', '🧮', '🖌️', '🪄',
];

// The picker: line icons on the first tab, emoji on the second (LOAF-74).
// None is on the tab row, so it is there on both.
let pickerTab: 'icons'|'emoji' = 'icons';

function buildPicker() {
  if (!draft) {
    return;
  }
  const d = draft;
  iconPicker.textContent = '';
  const tabs = document.createElement('div');
  tabs.className = 'picker-tabs';
  for (const [id, label] of [['icons', 'Icons'], ['emoji', 'Emoji']] as const) {
    const t = document.createElement('button');
    t.textContent = label;
    t.dataset['tab'] = id;
    t.classList.toggle('on', pickerTab === id);
    t.addEventListener('click', () => {
      pickerTab = id;
      buildPicker();
    });
    tabs.appendChild(t);
  }
  const none = document.createElement('button');
  none.className = 'none' + (d.emoji ? '' : ' on');
  none.textContent = 'None';
  none.title = 'No icon: the space shows a dot';
  none.addEventListener('click', () => choose(''));
  tabs.appendChild(none);
  iconPicker.appendChild(tabs);
  const values = pickerTab === 'icons' ? SPACE_ICONS.map(([name]) => ICON_PREFIX + name) : EMOJI;
  for (const value of values) {
    const b = document.createElement('button');
    b.className = 'pick' + (value === d.emoji ? ' on' : '');
    b.title = value.startsWith(ICON_PREFIX) ? value.slice(ICON_PREFIX.length).replace(/-/g, ' ') : value;
    b.appendChild(glyph(value));
    b.addEventListener('click', () => choose(value));
    iconPicker.appendChild(b);
  }
}

function choose(value: string) {
  if (draft) {
    draft.emoji = value;
    buildPicker();
  }
}

// Below this contrast the sheet warns: worse than solid Auto ever gives
// (light text on a colour at the 0.45 line is 2.1:1). Fix aims higher.
const HINT_CONTRAST = 2.1;
const FIX_CONTRAST = 3;

// A space's text as it shows once settled: "dark" or "light", Auto worked out
// on the space's own colours. A blend between two spaces passes this, never
// "auto": Auto judged on the colours part-way picked white between two spaces
// that both show dark text, a flash of it on every switch (LOAF-483).
// A theme's look stays named: its shades are its own.
function settledText(color: string, text: string, color2: string): string {
  if (themeOf(text)) {
    return text;
  }
  return darkText(color, text, color2) ? 'dark' : 'light';
}

// The chosen colour IS the panel (2026-09-22): the surfaces above it are
// the same colour pushed towards the contrast end, so a bright space stays
// bright instead of turning into another shade of navy.
// |text| is the space's sidebar text (LOAF-73): "light" or "dark" forces it,
// "auto" picks whichever reads on the colour. |color2| is a gradient's other
// end: the sidebar itself is see-through and the window paints the gradient
// behind it, so here it only moves the colour that stands for the space --
// the midpoint -- which the contrast and the menus' surfaces are made from.
let accentArgs: [string, string, string]|null = null;
// The floating surfaces' gradient is sized to the window (LOAF-216): again
// when the window's size changes.
window.addEventListener('resize', () => {
  if (accentArgs && accentArgs[2]) {
    setAccent(...accentArgs);
  }
});
function setAccent(color: string, text = 'auto', color2 = '') {
  accentArgs = [color, text, color2];
  peekColors = [color, color2, text];
  const root = document.documentElement.style;
  for (const [name, value] of accentVars(color, text, color2)) {
    root.setProperty(name, value);
  }
  wear(text);
  // In colours being tried in the editor as well.
  const active = activeSpace();
  if (active) {
    showSpaceProfile(spaceProfileChip, {...active, color, text, color2});
  }
  // Peeking, the card paints its own background, and a gradient's is written
  // out colour by colour: set when the peek opened, it kept those while the
  // space was edited -- previewed, or saved (LOAF-136). A solid space's
  // follows --navy on its own.
  if (document.documentElement.classList.contains('peek')) {
    root.setProperty('--peek-bg', peekBackground());
  }
  // The command bar opens in these colours (LOAF-88); after this task, so a
  // run of changes -- a preview being dragged -- sends the last one.
  queueMicrotask(reportLook);
}

// The page in the theme |text| names (wearTheme). Another theme's shapes are
// other sizes, so what is placed by them is placed again.
function wear(text: string) {
  const root = document.documentElement;
  const was = root.getAttribute('data-parts');
  const looked = root.className;
  wearTheme(root, text);
  if (root.getAttribute('data-parts') !== was || root.className !== looked) {
    fitNames();
  }
  if (root.getAttribute('data-parts') !== was) {
    showAddressKey();
    window.dispatchEvent(new Event('resize'));
  }
}

// A floating surface's background (LOAF-216): a solid space's colour, or a
// gradient space's gradient laid over the window as the window paints it
// (as the peek card's --peek-bg is) and pinned there -- `fixed`, so an
// element shows the part of it under it. |lift| lays a tint over it.
function surfaceBackground(color: string, color2: string, lift: string): string {
  const tint = lift ? `linear-gradient(${lift}, ${lift}), ` : '';
  if (!color2) {
    return lift ? `${tint}${color}` : color;
  }
  return `${tint}linear-gradient(165deg, ${color}, ${color2}) 0 0 / ` +
         `${window.outerWidth}px ${window.outerHeight}px no-repeat fixed`;
}

// The colour variables a space's look sets, for the page (setAccent) or for
// one element: the neighbour sliding in during a swipe wears its own space's
// (LOAF-72). The shades are every page's (loafer_space_colors.js); the rest is
// the sidebar's own, for what floats over it.
function accentVars(color: string, text = 'auto', color2 = ''): SpaceVars {
  const base = color2 ? mixHex(color, color2) : color;
  const on = darkText(color, text, color2) ? TEXT_DARK : TEXT_LIGHT;
  return [
    ...spaceShades(color, text, color2),
    // For the popups, which take their shapes from it too.
    ['--theme', themeOf(text) ? text : ''],
    ['--navy-2', `color-mix(in srgb, ${on} 10%, ${base})`],
    ['--navy-3', `color-mix(in srgb, ${on} 20%, ${base})`],
    // The surfaces that float over the sidebar -- menus, the Undo bar, a
    // dragged row (LOAF-216): on a gradient space, the window's gradient as
    // the window paints it behind the see-through sidebar, pinned to the
    // window, so each one shows the slice it lies over wherever it opens. Its
    // midpoint alone, as before, was a block of one colour on the other end.
    ['--surface', surfaceBackground(color, color2, '')],
    // Its two ends, for the popups that paint their own slice of it.
    ['--grad1', color2 ? color : ''],
    ['--grad2', color2],
    ['--surface-2', surfaceBackground(color, color2, `color-mix(in srgb, ${on} 10%, transparent)`)],
  ];
}

function restoreAccent() {
  const s = activeSpace();
  if (s) {
    setAccent(s.color, s.text, s.color2);
  }
}

// --- the colour field and the lightness slider -------------------------------
// Hue across, saturation down -- vivid at the top, grey at the bottom -- and
// lightness on the slider under it, dark to light through the colour. Every
// colour has a place: greys and navies low on the field, black and white at
// the slider's ends. The first field was hue by lightness at one fixed
// saturation, so black, the greys and the navies among the presets had no
// place on it, and picking one hid the dot (2026-09-23). The field is
// drawn at middle lightness, from the same function a pick uses.
function fieldColor(fx: number, fy: number): string {
  return hslToHex(fx * 360, 1 - fy, 0.5);
}

function hexToHsl(hex: string): Hsl {
  const c = [0, 1, 2].map(i => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255);
  const [r, g, b] = c as [number, number, number];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return {h, s, l};
}

let fieldCanvas: HTMLCanvasElement|null = null;

function drawField() {
  const w = cfield.clientWidth, h = cfield.clientHeight;
  if (!w || !h) {
    return;
  }
  if (!fieldCanvas) {
    fieldCanvas = document.createElement('canvas');
    cfield.prepend(fieldCanvas);
  }
  const scale = window.devicePixelRatio || 1;
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  if (fieldCanvas.width === cw && fieldCanvas.height === ch) {
    return;
  }
  fieldCanvas.width = cw;
  fieldCanvas.height = ch;
  const ctx = fieldCanvas.getContext('2d')!;
  const img = ctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const hex = fieldColor(x / (cw - 1), y / (ch - 1));
      const i = (y * cw + x) * 4;
      img.data[i] = parseInt(hex.slice(1, 3), 16);
      img.data[i + 1] = parseInt(hex.slice(3, 5), 16);
      img.data[i + 2] = parseInt(hex.slice(5, 7), 16);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function placeDot(dot: HTMLElement, c: Hsl|null, hex: string) {
  dot.hidden = !c;
  if (c) {
    dot.style.left = `${(c.h / 360) * 100}%`;
    dot.style.setProperty('--at', `${c.h / 360}`);
    dot.style.top = `${(1 - c.s) * 100}%`;
    dot.style.background = hex;
  }
}

// The end being changed, and a change to it.
function activeEnd(): Hsl {
  return draft!.stop === 2 && draft!.hsl2 ? draft!.hsl2 : draft!.hsl;
}

function setEnd(c: Hsl, hex = hslToHex(c.h, c.s, c.l)) {
  const d = draft!;
  if (d.stop === 2 && d.hsl2) {
    d.hsl2 = c;
    d.color2 = hex;
  } else {
    d.hsl = c;
    d.color = hex;
  }
  showDraft();
}

function pickAt(e: PointerEvent) {
  const r = cfield.getBoundingClientRect();
  const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  // At black or white a pick on the field would change nothing you can see:
  // it starts from the middle of the slider instead.
  const l = activeEnd().l;
  setEnd({h: fx * 360, s: 1 - fy, l: l < 0.08 || l > 0.92 ? 0.5 : l});
}

cfield.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !draft) {
    return;
  }
  // With two dots, the press takes whichever is nearer and drags that one.
  if (draft.hsl2) {
    const near = (dot: HTMLElement) => {
      const r = dot.getBoundingClientRect();
      return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
    };
    draft.stop = near(cdot2) < near(cdot) ? 2 : 1;
  }
  cfield.setPointerCapture(e.pointerId);
  pickAt(e);
});
cfield.addEventListener('pointermove', e => {
  if (cfield.hasPointerCapture(e.pointerId)) {
    pickAt(e);
  }
});

function slideAt(e: PointerEvent) {
  const r = lslider.getBoundingClientRect();
  setEnd({...activeEnd(), l: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))});
}
lslider.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !draft) {
    return;
  }
  lslider.setPointerCapture(e.pointerId);
  slideAt(e);
});
lslider.addEventListener('pointermove', e => {
  if (lslider.hasPointerCapture(e.pointerId)) {
    slideAt(e);
  }
});

// --- presets, in pages -------------------------------------------------------
// Today's swatches, then the neutrals and navies, for quick picks.
const PRESET_PAGES = [
  SWATCHES.slice(0, 8),
  SWATCHES.slice(8, 16),
  ['#D7DEE8', '#9AA7B8', '#6B7789', '#445061', '#232E3E', '#1C314E', '#2B2F36', '#14171C'],
];
let presetPage = 0;

function renderPresets() {
  swatchesEl.textContent = '';
  for (const c of PRESET_PAGES[presetPage]!) {
    const b = document.createElement('button');
    const current = draft ? (draft.stop === 2 ? draft.color2 : draft.color) : '';
    b.className = 'swatch' + (c.toLowerCase() === current.toLowerCase() ? ' on' : '');
    b.style.background = c;
    b.title = c;
    b.addEventListener('click', () => {
      if (draft) {
        setEnd(hexToHsl(c), c);
      }
    });
    swatchesEl.appendChild(b);
  }
}

function flipPresets(by: number) {
  presetPage = (presetPage + by + PRESET_PAGES.length) % PRESET_PAGES.length;
  renderPresets();
}
document.querySelector<HTMLElement>('#preset-prev')!.addEventListener('click', () => flipPresets(-1));
document.querySelector<HTMLElement>('#preset-next')!.addEventListener('click', () => flipPresets(1));

// --- text mode ----------------------------------------------------------------
for (const b of textModeEl.querySelectorAll<HTMLElement>('button')) {
  b.addEventListener('click', () => {
    if (draft) {
      draft.text = b.dataset['mode']!;
      showDraft();
    }
  });
}

// --- solid or gradient (LOAF-73) ------------------------------------------------
// A gradient starts from the solid colour and a second one 40 degrees round
// the hue, a little darker. The chips choose which end the field, the slider
// and the presets change; switching to Gradient chooses the new end, 2.
for (const b of fillModeEl.querySelectorAll<HTMLElement>('button')) {
  b.addEventListener('click', () => {
    if (!draft) {
      return;
    }
    if (b.dataset['fill'] === 'gradient' && !draft.hsl2) {
      const {h, s, l} = draft.hsl;
      draft.hsl2 = {h: (h + 40) % 360, s: Math.max(s, 0.45), l: Math.min(0.8, Math.max(0.2, l - 0.1))};
      draft.color2 = hslToHex(draft.hsl2.h, draft.hsl2.s, draft.hsl2.l);
      draft.stop = 2;
    } else if (b.dataset['fill'] === 'solid') {
      draft.hsl2 = null;
      draft.color2 = '';
      draft.stop = 1;
    }
    showDraft();
  });
}
for (const b of endsEl.querySelectorAll<HTMLElement>('button')) {
  b.addEventListener('click', () => {
    if (draft) {
      draft.stop = b.dataset['stop'] === '2' ? 2 : 1;
      showDraft();
    }
  });
}

// --- the readability hint (LOAF-73) ----------------------------------------------
// A gradient whose text cannot read at one end says so, and Fix moves that
// end's lightness -- nothing else -- just far enough.
const hintEl = document.querySelector<HTMLElement>('#contrast-hint')!;

function draftTextColour(d: Draft): string {
  return darkText(d.color, d.text, d.color2) ? TEXT_DARK : TEXT_LIGHT;
}

// The end (1 or 2) where the text reads worst, and how well.
function worstEnd(d: Draft): {end: 1|2, contrast: number} {
  const text = draftTextColour(d);
  const one = contrast(text, d.color), two = contrast(text, d.color2);
  const mid = contrast(text, mixHex(d.color, d.color2));
  const end = one <= two ? 1 : 2;
  return {end, contrast: Math.min(one, two, mid)};
}

function showContrastHint() {
  const d = draft;
  const weak = d && d.hsl2 ? worstEnd(d) : null;
  hintEl.hidden = !weak || weak.contrast >= HINT_CONTRAST;
  if (weak && !hintEl.hidden) {
    hintEl.querySelector('.msg')!.textContent =
        `Text will be hard to read at the ${weak.end === 1 ? 'top' : 'bottom'}.`;
  }
}

document.querySelector<HTMLElement>('#contrast-fix')!.addEventListener('click', () => {
  const d = draft;
  if (!d || !d.hsl2) {
    return;
  }
  const {end} = worstEnd(d);
  const text = draftTextColour(d);
  const c = end === 2 ? d.hsl2 : d.hsl;
  // Light text needs the end darker, dark text lighter: the least change in
  // lightness that reaches FIX_CONTRAST, found by halving.
  const readable = (l: number) => contrast(text, hslToHex(c.h, c.s, l)) >= FIX_CONTRAST;
  let lo = c.l, hi = text === TEXT_LIGHT ? 0 : 1;
  if (!readable(hi)) {
    return;
  }
  for (let i = 0; i < 20; i++) {
    const m = (lo + hi) / 2;
    if (readable(m)) {
      hi = m;
    } else {
      lo = m;
    }
  }
  d.stop = end;
  setEnd({...c, l: hi});
});

// --- the draft on screen ---------------------------------------------------
// The browser side of the preview is sent at most once a frame: a drag
// across the field produces far more pointer moves than that.
let previewQueued = false;

// What the space being edited would show: its own colours, or a theme's look.
function draftLook(d: Draft): Colours {
  const id = d.theme || everywhereTheme, look = shownThemeLook(id, d.look);
  if (look) {
    return [look.bg, look.id, look.bg2 || ''];
  }
  const own = id !== 'loafer' && themeById(id)?.looks.length === 0;
  return [d.color, own ? ownColorsText(id, d.color, d.color2, d.text) : d.text, d.color2];
}

function showDraft() {
  if (!draft) {
    return;
  }
  setAccent(...draftLook(draft));
  showDraftTheme(draft);
  placeDot(cdot, draft.hsl, draft.color);
  placeDot(cdot2, draft.hsl2, draft.color2);
  cdot.classList.toggle('active', !!draft.hsl2 && draft.stop === 1);
  cdot2.classList.toggle('active', !!draft.hsl2 && draft.stop === 2);
  // The slider runs dark to light through the end being changed.
  const end = activeEnd();
  lslider.style.background =
      `linear-gradient(to right, #000, ${hslToHex(end.h, end.s, 0.5)}, #fff)`;
  lknob.style.left = `${end.l * 100}%`;
  lknob.style.setProperty('--at', `${end.l}`);
  lknob.style.background = draft.stop === 2 && draft.hsl2 ? draft.color2 : draft.color;
  endsEl.hidden = !draft.hsl2;
  showContrastHint();
  for (const b of endsEl.querySelectorAll<HTMLElement>('button')) {
    const two = b.dataset['stop'] === '2';
    const hex = two ? draft.color2 : draft.color;
    b.style.background = hex;
    b.style.color = hex && takesDarkText(hex) ? TEXT_DARK : TEXT_LIGHT;
    b.classList.toggle('on', (draft.stop === 2) === two);
  }
  renderPresets();
  for (const b of textModeEl.querySelectorAll<HTMLElement>('button')) {
    b.classList.toggle('on', b.dataset['mode'] === draft.text);
  }
  for (const b of fillModeEl.querySelectorAll<HTMLElement>('button')) {
    b.classList.toggle('on', (b.dataset['fill'] === 'gradient') === !!draft.color2);
  }
  if (!previewQueued) {
    previewQueued = true;
    requestAnimationFrame(() => {
      previewQueued = false;
      if (draft) {
        const [color, text, color2] = draftLook(draft);
        handler.previewSpaceColor(color, color2, themeOf(text) ? text : '', null);
      }
    });
  }
}

// --- the theme (LOAF-589) ---------------------------------------------------
// The one for everywhere is Settings' choice; a space takes that or its own.
// In a theme with looks, as Oxford, it picks one of them instead of an icon
// and colours, which it keeps for when it goes back.
let everywhereTheme = 'loafer';
// One this Loafer doesn't have shows as Loafer's look, and is said to.
const themeName = (id: string) => (themeById(id) || themeById('loafer'))?.name || 'Loafer';
const themeButton = document.querySelector<HTMLElement>('#sheet-theme')!;
const looksEl = document.querySelector<HTMLElement>('#sheet-looks')!;
const sheetThemeAway = document.querySelector<HTMLElement>('#sheet-theme-away')!;

// The looks of |theme| to pick from, each its names' face on its colour.
let looksShown = '';
function buildLooks(theme: Theme|undefined) {
  if (!theme?.looks.length || theme.id === looksShown) {
    return;
  }
  looksShown = theme.id;
  looksEl.replaceChildren(...theme.looks.map(look => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset['look'] = look.id;
    const sample = document.createElement('span');
    sample.className = 'aa';
    sample.textContent = 'Aa';
    dressSample(sample, theme, look);
    b.append(sample, look.name);
    b.addEventListener('click', () => {
      if (draft) {
        draft.look = look.id;
        showDraft();
      }
    });
    return b;
  }));
}
buildLooks(THEMES.find(t => t.looks.length));

// The person's own themes changed (LOAF-592): what is drawn from them is drawn
// again. The spaces come after, if any of them changed with it.
callbackRouter.onThemes.addListener((themes: string) => {
  setOwnThemes(themes);
  looksShown = '';
  if (draft) {
    showDraft();
  } else {
    restoreAccent();
  }
});

function showDraftTheme(d: Draft) {
  // One made on another device (LOAF-592) stays the space's: it's back once
  // sync or its file brings it.
  const away = !!d.theme && !themeById(d.theme);
  sheetThemeAway.hidden = !away;
  themeButton.querySelector('.val')!.textContent =
      away ? 'Not on this device' : d.theme ? themeName(d.theme) : 'Same as everywhere';
  themeButton.querySelector('.now')!.textContent = d.theme ? '' : themeName(everywhereTheme);
  const theme = d.theme || everywhereTheme;
  buildLooks(themeById(theme));
  sheet.classList.toggle('themed', !!themeById(theme)?.looks.length);
  const shown = shownThemeLook(theme, d.look)?.id;
  for (const b of looksEl.querySelectorAll<HTMLElement>('button')) {
    const on = b.dataset['look'] === shown;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  }
}

themeButton.addEventListener('click', () => {
  if (menuEl) {
    closeTabMenu();
    return;
  }
  const r = themeButton.getBoundingClientRect();
  openMenu(['', ...THEMES.map(t => t.id)].map(theme => ({
    label: theme ? themeName(theme) : 'Same as everywhere',
    note: theme ? '' : themeName(everywhereTheme),
    sample: themeById(theme || everywhereTheme) || THEMES[0]!,
    cls: draft?.theme === theme ? 'ctx-on' : '',
    fn: () => {
      if (draft) {
        draft.theme = theme;
        showDraft();
      }
    },
  })), r.left, r.bottom + 4);
});
// As the archive button's: a press doesn't close its open menu first.
themeButton.addEventListener('pointerdown', e => {
  if (menuEl) {
    e.stopPropagation();
  }
});

// --- open, save, cancel, delete ------------------------------------------------
function openSheet(mode: 'new'|'edit') {
  closeTabMenu();
  closeDownloadsNow();
  const s = mode === 'edit' ? activeSpace() : undefined;
  if (mode === 'edit' && !s) {
    return;
  }
  draft = {
    mode,
    spaceId: s ? s.id : 0,
    emoji: s ? s.emoji : '',
    // A new space starts on the next swatch, as the browser would pick.
    color: s ? s.ownColor : SWATCHES[spaces.length % SWATCHES.length]!,
    color2: s ? (s.ownColor2 || '') : '',
    hsl: {h: 0, s: 0, l: 0},
    hsl2: null,
    stop: 1,
    text: s ? (s.ownText || 'auto') : 'auto',
    theme: s ? s.theme : '',
    look: s ? s.look : '',
    profile: s ? s.profileId : 0,
    reopenNow: null,
  };
  draft.hsl = hexToHsl(draft.color);
  draft.hsl2 = draft.color2 ? hexToHsl(draft.color2) : null;
  sheetTitle.textContent = mode === 'new' ? 'New space' : windowSpace ? 'Edit window' : 'Edit space';
  sheetSave.textContent = mode === 'new' ? 'Create' : 'Save';
  // A breakout window's own space (LOAF-127): not deleted, and the settings
  // for all spaces belong to the main window's. Its look becomes the next
  // breakout windows'; the note says so.
  sheetDelete.hidden = mode === 'new' || windowSpace;
  // Creating a space too (2026-10-15): it's where a new space's tabs
  // will be archived, or not.
  sheetAll.hidden = windowSpace;
  sheetWindowNote.hidden = mode === 'new' || !windowSpace;
  sheetProfile.hidden = windowSpace || privateWindow;
  profileNaming = false;
  renderProfiles();
  disarmDelete();
  sheetName.value = s ? s.name : '';
  pickerTab = draft.emoji && !draft.emoji.startsWith(ICON_PREFIX) ? 'emoji' : 'icons';
  presetPage = Math.max(0, PRESET_PAGES.findIndex(
      page => page.some(c => c.toLowerCase() === draft!.color.toLowerCase())));
  document.body.classList.add('sheet-open');
  reportScrollbar();
  sheet.hidden = false;
  sheet.querySelector('.sheet-body')!.scrollTop = 0;
  buildPicker();
  drawField();
  showDraft();
  // preventScroll: focusing a field the browser thinks is off-screen scrolls
  // the sidebar document sideways, and overflow: hidden never scrolls it back.
  sheetName.focus({preventScroll: true});
}

// |restore|: put the space's own colour back in the sidebar at once. After a
// save the browser's update does that, with the new colour.
function closeSheet(restore = true) {
  if (!draft) {
    return;
  }
  draft = null;
  sheet.hidden = true;
  document.body.classList.remove('sheet-open');
  reportScrollbar();
  disarmDelete();
  handler.endSpacePreview();
  if (restore) {
    restoreAccent();
  }
  document.scrollingElement!.scrollLeft = 0;
}

// ---------------------------------------------------------------------------
// The space's profile (LOAF-301), in its editor, as chips (the maintainer's
// E2): the default and each profile, its colour and initial; "＋ New" turns into
// a chip to type the name into, and Enter makes it and picks it. Renaming,
// colours and deleting are in Settings > Profiles, linked under them. Giving
// a space with tabs open another profile asks whether they reopen now or as
// each is next shown; nothing is forced, and nothing is saved until Save.
// ---------------------------------------------------------------------------
let profileNaming = false;
let newSpaceProfile: {profile: number, known: Set<number>}|null = null;

function spaceTabCount(spaceId: number) {
  return lastTabs.filter(t => t.spaceId === spaceId && !t.pinned).length;
}

function profileAvatar(name: string, color: string): HTMLElement {
  const a = document.createElement('span');
  a.className = 'pav';
  a.textContent = (name[0] || '?').toUpperCase();
  if (color) {
    a.style.background = color;
  }
  return a;
}

function profileChip(id: number, name: string, color: string): HTMLElement {
  const on = draft?.profile === id;
  const c = document.createElement('button');
  c.type = 'button';
  c.className = 'pchip' + (on ? ' on' : '');
  c.setAttribute('role', 'radio');
  c.setAttribute('aria-checked', String(on));
  c.append(profileAvatar(name, color), document.createTextNode(name));
  c.addEventListener('click', () => pickProfile(id));
  return c;
}

function renderProfiles() {
  if (!draft) {
    return;
  }
  const def = spaceProfiles.find(p => p.id === 0);
  const others = spaceProfiles.filter(p => p.id !== 0);
  const out: HTMLElement[] = [profileChip(0, def?.name || 'Default', def?.color || ''),
                              ...others.map(p => profileChip(p.id, p.name, p.color))];
  if (profileNaming) {
    // The new one, its colour the next along, named in place.
    const box = document.createElement('span');
    box.className = 'pchip naming';
    const input = document.createElement('input');
    input.placeholder = 'Name it';
    input.setAttribute('aria-label', 'New profile name');
    box.append(profileAvatar('?', NEXT_PROFILE_COLORS[others.length % NEXT_PROFILE_COLORS.length]!), input);
    input.addEventListener('input', () => {
      box.querySelector('.pav')!.textContent = (input.value.trim()[0] || '?').toUpperCase();
    });
    input.addEventListener('keydown', async e => {
      if (e.key === 'Enter' && input.value.trim()) {
        profileNaming = false;
        const {profileId} = await handler.createSpaceProfile(input.value.trim());
        if (profileId) {
          pickProfile(profileId);
        }
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        profileNaming = false;
        renderProfiles();
      }
    });
    input.addEventListener('blur', () => {
      if (profileNaming && !input.value.trim()) {
        profileNaming = false;
        renderProfiles();
      }
    });
    out.push(box);
    setTimeout(() => input.focus({preventScroll: true}), 0);
  } else {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'pchip add';
    add.append(lucideIcon('plus'), document.createTextNode('New'));
    add.addEventListener('click', () => {
      profileNaming = true;
      renderProfiles();
    });
    out.push(add);
  }
  profileList.replaceChildren(...out);
  renderProfileAsk();
}

// The colours the browser gives new profiles, in order (spaces_service.cc's
// kProfileColors): the naming chip shows the one it will get.
const NEXT_PROFILE_COLORS = ['#e8935a', '#4ea6dc', '#4fbf86', '#e2789e', '#9b84e0', '#d9a93b'];

function pickProfile(id: number) {
  if (!draft) {
    return;
  }
  draft.profile = id;
  draft.reopenNow = null;
  renderProfiles();
}

// A question in the editor: |parts| (strings, or [bold] ones), and its buttons.
function askInSheet(parts: Array<string|[string]>, buttons: Array<[string, string, () => void]>) {
  const p = document.createElement('div');
  for (const part of parts) {
    if (typeof part === 'string') {
      p.append(document.createTextNode(part));
    } else {
      const b = document.createElement('b');
      b.textContent = part[0];
      p.append(b);
    }
  }
  const btns = document.createElement('div');
  btns.className = 'btns';
  for (const [label, cls, fn] of buttons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.className = cls;
    b.addEventListener('click', fn);
    btns.append(b);
  }
  profileAsk.replaceChildren(p, btns);
  profileAsk.hidden = false;
}

function renderProfileAsk() {
  const d = draft;
  if (!d) {
    return;
  }
  const s = spaces.find(x => x.id === d.spaceId);
  const open = s ? spaceTabCount(s.id) : 0;
  if (d.mode === 'edit' && s && d.profile !== s.profileId && open) {
    const them = open === 1 ? 'it' : 'them';
    askInSheet([[`This space has ${open} ${open === 1 ? 'tab' : 'tabs'} open`],
                `, signed in as ${profileName(s.profileId)}. Switch ${them} to ${profileName(d.profile)} when you save?`], [
      [`Reopen ${them} now`, d.reopenNow === true ? 'on' : '', () => {
        d.reopenNow = true;
        renderProfileAsk();
      }],
      ['As I open them', d.reopenNow === false ? 'on' : '', () => {
        d.reopenNow = false;
        renderProfileAsk();
      }],
    ]);
    return;
  }
  profileAsk.hidden = true;
}

document.getElementById('profile-manage')!.addEventListener('click', () => handler.openSettings('profiles'));

function saveSheet() {
  const d = draft;
  if (!d) {
    return;
  }
  const name = sheetName.value.trim() || 'New space';
  if (d.mode === 'new') {
    // Its profile once it's there: the browser switches to it, and the
    // spaces' update names it (onSpacesChanged).
    newSpaceProfile = d.profile ? {profile: d.profile, known: new Set(spaces.map(x => x.id))} : null;
    handler.createSpace(name, d.emoji, d.color, d.color2, d.text,
                        d.theme, d.look);  // and switches to it
  } else {
    const s = spaces.find(x => x.id === d.spaceId);
    if (s) {
      if (name !== s.name) {
        handler.renameSpace(s.id, name);
      }
      if (d.emoji !== s.emoji) {
        handler.setSpaceEmoji(s.id, d.emoji);
      }
      if (d.color.toLowerCase() !== s.ownColor.toLowerCase() ||
          d.color2.toLowerCase() !== (s.ownColor2 || '').toLowerCase()) {
        handler.setSpaceColor(s.id, d.color, d.color2);
      }
      if (d.text !== (s.ownText || 'auto')) {
        handler.setSpaceText(s.id, d.text);
      }
      if (d.theme !== s.theme || d.look !== s.look) {
        handler.setSpaceTheme(s.id, d.theme, d.look);
      }
      if (d.profile !== s.profileId) {
        handler.setSpaceProfile(s.id, d.profile, d.reopenNow === true);
      }
    }
  }
  closeSheet(false);
}

newSpaceButton.addEventListener('click', () => openSheet('new'));
// Right-clicked (LOAF-171): something new of another kind -- a space as its
// click makes, a private window, a window.
newSpaceButton.addEventListener('contextmenu', async e => {
  e.preventDefault();
  const keys = readableKeys((await handler.getMenuKeys()).keys);
  const r = newSpaceButton.getBoundingClientRect();
  openMenu([
    ...(windowSpace || privateWindow ? [] : [{label: 'New space', icon: 'plus', fn: () => openSheet('new')}]),
    {label: 'New private window', icon: 'venetian-mask', key: keys['private'] || undefined,
     fn: () => handler.runCommand(FooterCommand.kIncognitoWindow)},
    {label: 'New window', icon: 'app-window', key: keys['newWindow'] || undefined,
     fn: () => handler.runCommand(FooterCommand.kNewWindow)},
  ], r.right - 220, r.top - 120);
});
spaceHead.addEventListener('click', () => {
  // A breakout window's space is edited too, its look then the next ones'
  // (LOAF-127); a private window's is fixed (LOAF-140).
  if (!privateWindow) {
    openSheet('edit');
  }
});
spaceHead.addEventListener('contextmenu', e => {
  if (activeSpaceId) {
    openSpaceMenu(e, activeSpaceId,
                  privateWindow ? [] : [{label: 'New folder', fn: newFolder}]);
  }
});
sheetSave.addEventListener('click', saveSheet);
document.querySelector<HTMLElement>('#sheet-cancel')!.addEventListener('click', () => closeSheet());
sheetName.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    saveSheet();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && draft && !e.defaultPrevented) {
    closeSheet();
  }
});

// Delete takes two clicks: the first says what will happen.
let deleteArmed = 0;

function disarmDelete() {
  clearTimeout(deleteArmed);
  sheetDelete.classList.remove('armed');
  sheetDelete.textContent = 'Delete';
}

sheetDelete.addEventListener('click', () => {
  const s = draft && spaces.find(x => x.id === draft!.spaceId);
  if (!s || spaces.length <= 1) {
    sheetDelete.textContent = 'Last space';
    return;
  }
  if (!sheetDelete.classList.contains('armed')) {
    sheetDelete.classList.add('armed');
    const to = spaces.find(x => x.id !== s.id)!;
    sheetDelete.textContent = `Delete "${s.name}"? Tabs move to "${to.name}"`;
    deleteArmed = window.setTimeout(disarmDelete, 4000);
    return;
  }
  closeSheet(false);
  handler.deleteSpace(s.id);
});

// ---------------------------------------------------------------------------
// Pinned URL slots (Arc semantics): a pin holds a URL; it shows as
// live when an open tab of this space is on it. Clicking adopts or opens.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Reorder by drag for pin slots (vertical) and space dots (horizontal). Kept
// separate from the tab drag: these never change sections, only order.
// ---------------------------------------------------------------------------
// onDragOut, when given, fires instead of onDrop if the item is released
// outside its own list -- dragging a pin off the pinned section is how you
// unpin it, which otherwise needed the right-click menu (2026-09-22).
// |live|: the item moves among the others as it is dragged, where it will
// land, and they make room (LOAF-144, the space icons); Esc puts it back.
// Otherwise a line marks the place.
function makeReorderable(item: HTMLElement, selector: string, horizontal: boolean,
                         onDrop: (from: number, to: number) => void,
                         onDragOut?: () => void, live = false) {
  item.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.x')) {
      return;
    }
    const parent = item.parentElement!;
    const startX = e.clientX, startY = e.clientY;
    let active = false;
    let outside = false;
    // The same ghost a tab drag gets: without it, dragging a pin moved
    // nothing on screen and the gesture felt dead (2026-09-22).
    let ghost: HTMLElement|null = null;
    const siblings = () => Array.from(parent.querySelectorAll<HTMLElement>(selector));
    const from = siblings().indexOf(item);
    let to = from;
    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        active = true;
        item.classList.add('reordering');
        document.body.classList.add('dragging');
        // Not a drag onto the pinned area: none of its drop marks.
        document.body.classList.toggle('space-reorder', live);
        ghost = item.cloneNode(true) as HTMLElement;
        ghost.className = item.className.replace('reordering', '') + ' drag-ghost';
        ghost.style.width = item.getBoundingClientRect().width + 'px';
        document.body.appendChild(ghost);
      }
      if (ghost) {
        ghost.style.transform =
            `translate(${ev.clientX - 18}px, ${ev.clientY - 16}px)`;
      }
      if (onDragOut) {
        // A little slack so a shaky pointer on the edge does not unpin.
        const r = parent.getBoundingClientRect();
        outside = ev.clientY < r.top - 6 || ev.clientY > r.bottom + 6 ||
            ev.clientX < r.left - 24 || ev.clientX > r.right + 24;
        item.classList.toggle('drag-out', outside);
        if (outside) {
          siblings().forEach(el => el.classList.remove('drop-before', 'drop-after'));
          return;
        }
      }
      if (live) {
        moveLive(ev);
        return;
      }
      const list = siblings();
      to = list.length;
      for (let i = 0; i < list.length; i++) {
        const r = list[i]!.getBoundingClientRect();
        const mid = horizontal ? r.left + r.width / 2 : r.top + r.height / 2;
        if ((horizontal ? ev.clientX : ev.clientY) < mid) {
          to = i;
          break;
        }
      }
      list.forEach(el => el.classList.remove('drop-before', 'drop-after'));
      if (to < list.length) {
        list[to]!.classList.add('drop-before');
      } else if (list.length) {
        list[list.length - 1]!.classList.add('drop-after');
      }
    };
    // Live: the item goes before the first other one whose middle is past
    // the pointer; the others slide from where they were to where they are.
    const moveLive = (ev: PointerEvent) => {
      const others = siblings().filter(el => el !== item);
      const at = horizontal ? ev.clientX : ev.clientY;
      const before = others.find(el => {
        const r = el.getBoundingClientRect();
        return at < (horizontal ? r.left + r.width / 2 : r.top + r.height / 2);
      }) || null;
      const next = before ?? (others.length ? others[others.length - 1]!.nextSibling : null);
      if (item.nextSibling === next || (before && item.nextElementSibling === before)) {
        return;
      }
      const was = new Map(others.map(el => [el, el.getBoundingClientRect()]));
      parent.insertBefore(item, next);
      for (const el of others) {
        const a = was.get(el)!, b = el.getBoundingClientRect();
        const d = horizontal ? a.left - b.left : a.top - b.top;
        if (!d) {
          continue;
        }
        motion(el, [{transform: `translate${horizontal ? 'X' : 'Y'}(${d}px)`}, {transform: 'none'}],
               MOTION_FAST);
      }
    };
    const home = item.nextSibling;
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && active) {
        cancelled = true;
        up();
      }
    };
    let cancelled = false;
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.removeEventListener('keydown', key);
      siblings().forEach(el => el.classList.remove('drop-before', 'drop-after', 'reordering'));
      item.classList.remove('drag-out');
      ghost?.remove();
      ghost = null;
      document.body.classList.remove('dragging', 'space-reorder');
      if (live && active) {
        if (cancelled) {
          // Back where it was.
          if (item.parentElement === parent) {
            parent.insertBefore(item, home && home.parentNode === parent ? home : null);
          }
        } else {
          to = siblings().indexOf(item);
          // The browser counts the final place; |to| below counts before
          // removal.
          if (to > from) {
            to++;
          }
        }
      }
      if (active && cancelled) {
        suppressClick = true;
        setTimeout(() => suppressClick = false, 0);
        return;
      }
      if (active) {
        suppressClick = true;
        setTimeout(() => suppressClick = false, 0);
        if (outside && onDragOut) {
          onDragOut();
          return;
        }
        // `to` counts positions before removal; convert to the final index.
        const final = to > from ? to - 1 : to;
        if (final !== from) {
          onDrop(from, final);
        }
      }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    document.addEventListener('keydown', key);
  });
}

interface PinRowState {
  s: Space;
  index: number;
  live: Tab|undefined;
  depth: number;
}

// Pins and folders drag within the pinned area -- between rows, into a
// folder, out of one (LOAF-82). A folder takes everything in it along: those
// rows are dimmed with it and are no target, so it cannot go into itself.
// Dragged clear of the area, a pin is unpinned, its tab left open in Today
// (2026-09-22); a folder goes nowhere -- a drag never deletes one.
// Rows stay where they are until the drop; the target is marked, as for a
// tab dragged in from Today.
interface TreeDrag {
  // Where the item is now: its folder, and its place there.
  item: () => {parent: number, position: number};
  // The rows that move with it: itself, and for a folder what is in it.
  block: () => HTMLElement[];
  drop: (parent: number, index: number) => void;
  // Released clear of the pinned area. Without it that does nothing. Over
  // Today it shows the drop slot there (LOAF-352), and |todayIndex| is that
  // place among Today's tabs; -1 elsewhere.
  out?: (todayIndex: number) => void;
  // Dragged out of the window (LOAF-125): hands it to the desktop's drag,
  // with where in the row it is held; resolves whether it did. Without it,
  // out there nothing happens.
  startOut?: (grabX: number, grabY: number) => Promise<boolean>;
  // Let go outside the window with no desktop drag (headless, LOAF-123).
  tearOut?: () => void;
  // Dropped in another space, switched to on the way (LOAF-139): into
  // |parent| there at |index|, or with |toToday| into its Today. Without it
  // (a folder) the drag doesn't switch spaces.
  moveToSpace?: (space: number, parent: number, index: number, toToday: boolean) => void;
}

function makeTreeDraggable(row: HTMLElement, how: TreeDrag) {
  row.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.x, input')) {
      return;
    }
    const startX = e.clientX, startY = e.clientY;
    const pointerId = e.pointerId;
    let active = false;
    let outside = false;
    let outsideWin = false;
    // As the tab drag's: '' / 'asked' / 'handed' / 'own'.
    let out = '';
    // As the tab drag's overSplit (LOAF-112), and the pointer's last place.
    let overSplit = false;
    let lastX = e.clientX, lastY = e.clientY;
    const grab = row.getBoundingClientRect();
    const grabX = e.clientX - grab.left, grabY = e.clientY - grab.top;
    let target: PinnedTarget|null = null;
    beginGhost(row);
    let ghost: HTMLElement|null = null;
    let moving: HTMLElement[] = [];
    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        active = true;
        moving = how.block();
        moving.forEach(r => r.classList.add('reordering'));
        document.body.classList.add('dragging');
        ghost = row.cloneNode(true) as HTMLElement;
        ghost.className = row.className.replace('reordering', '') + ' drag-ghost';
        ghost.style.width = row.getBoundingClientRect().width + 'px';
        document.body.appendChild(ghost);
        liftGhost(ghost);
        // Every move, even out past the window: the tab drag has this too.
        row.setPointerCapture(pointerId);
        if (how.moveToSpace) {
          hopBegin();
        }
      }
      keepCapture(row, pointerId);
      lastX = ev.clientX;
      lastY = ev.clientY;
      placeGhost(ghost!, ev.clientX, ev.clientY);
      moveGhost(ghost!, ev.clientX, ev.clientY);
      // Past the sidebar's edge it goes to the desktop's drag, as a tab's
      // does.
      if (how.startOut && !out && offSidebar(ev.clientX, ev.clientY)) {
        out = 'asked';
        how.startOut(Math.round(grabX), Math.round(grabY)).then(handed => {
          if (out !== 'asked') {
            return;  // the drag is over
          }
          out = handed ? 'handed' : 'own';
          if (handed) {
            stop(false);  // the desktop's drag has it
          } else if (offSidebar(lastX, lastY) && !outsideWin) {
            // Where the pointer is now, for the page's drop target.
            handler.dragOverPage(Math.round(lastX), Math.round(lastY))
                .then(({split}) => {
                  if (out === 'own') {
                    overSplit = split;
                  }
                });
          }
        });
      }
      outsideWin = outsideWindow(ev.clientX, ev.clientY);
      if (how.moveToSpace) {
        hopMove(ev.clientX, ev.clientY);
      }
      if (out === 'own' &&
          ((offSidebar(ev.clientX, ev.clientY) && !outsideWin) || overSplit)) {
        handler.dragOverPage(Math.round(ev.clientX), Math.round(ev.clientY))
            .then(({split}) => {
              if (out === 'own') {
                overSplit = split;
              }
            });
      }
      if (outsideWin) {
        outside = false;
        target = null;
        row.classList.remove('drag-out');
        markPinned(null);
        return;
      }
      locate(ev.clientX, ev.clientY);
      edgeScroll(ev.clientY, () => locate(lastX, lastY));
    };
    // Over the pinned area, or clear of it (released there, the pin goes).
    // A little slack so a shaky pointer on the edge does not unpin. Its box
    // as laid out: while a space slides in or out (a hop), the lists slide
    // with it, and their box on screen left the pointer "outside" -- a pin
    // dropped then was removed (LOAF-228).
    const locate = (x: number, y: number) => {
      const r = shownRect(layoutRect(pinnedList));
      outside = y < r.top - 6 || y > r.bottom + 6 || x < r.left - 24 || x > r.right + 24;
      row.classList.toggle('drag-out', outside && !!how.out);
      target = outside ? null : pinnedTarget(y);
      markPinned(target);
      // A pin over Today: where its tab will land, as a dragged tab shows it
      // (LOAF-352). Below Today's rows, the end of it.
      const t = shownRect(layoutRect(todayList));
      if (outside && how.out && y >= t.top && x >= t.left - 24 && x <= t.right + 24) {
        placeDropSlot(y);
      } else {
        dropSlot?.remove();
      }
    };
    const stop = (commit: boolean) => {
      // Where in Today a pin let go there goes (LOAF-352), before the slot
      // goes.
      const todayIndex = dropSlot?.parentElement === todayList ? dropSlotIndex() : -1;
      dropSlot?.remove();
      stopEdgeScroll();
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', key);
      clearPinnedMarks();
      moving.forEach(r => r.classList.remove('reordering'));
      row.classList.remove('drag-out');
      ghost?.remove();
      endGhost();
      document.body.classList.remove('dragging');
      // In another space than it started in: where it goes from here.
      const from = hop ? hop.from : activeSpaceId;
      const across = !!how.moveToSpace && activeSpaceId !== from;
      if (!active) {
        hopEnd(false);
        return;
      }
      suppressClick = true;
      setTimeout(() => suppressClick = false, 0);
      if (!commit) {
        hopEnd(false);
        return;
      }
      if (overSplit && out === 'own') {
        // On split view's drop target: it joins the page on screen.
        out = 'done';
        hopEnd(true);
        handler.dropOnPage();
        handler.endTabDrag();
        return;
      }
      const had = out;
      out = 'done';
      hopEnd(had === 'handed' || outsideWin || (!!target && !outside) ||
             (outside && !!how.out));
      if (across && had !== 'handed' && !outsideWin) {
        if (outside && how.out) {
          how.moveToSpace!(activeSpaceId, 0, -1, true);
          showUndo('Pin removed');
        } else if (target && !outside) {
          how.moveToSpace!(activeSpaceId, target.parent, target.index, false);
        }
        if (had === 'own' || had === 'asked') {
          handler.endTabDrag();
        }
        return;
      }
      // Torn out before the drag ends, as a tab is: the browser skips it if
      // another window's sidebar took the drop meanwhile (LOAF-128).
      if (outsideWin && had === 'own') {
        how.tearOut?.();
      }
      if (had === 'own' || had === 'asked') {
        handler.endTabDrag();
      }
      if (had === 'handed' || outsideWin) {
        return;
      }
      // The row glides from where it was let go to where the render this
      // brings puts it (LOAF-337): its new place, or its tab's in Today.
      const settleHere = () => {
        if (animates()) {
          settle = {row, tabId: 0, left: lastX - 18, top: lastY - 16,
                    until: performance.now() + SETTLE_CHECK_MS};
        }
      };
      if (outside) {
        if (how.out) {
          settleHere();
          how.out(todayIndex);
        }
        return;
      }
      if (!target) {
        return;
      }
      // The target counts the item itself where it stands now; the browser
      // counts without it.
      const {parent, position} = how.item();
      let at = target.index;
      if (target.parent === parent && at > position) {
        at--;
      }
      settleHere();
      how.drop(target.parent, at);
    };
    // Let go while a hop's switch is still sliding in: the drop is for the
    // space arriving, so it waits for that space to be on screen and looks
    // again where the pointer is. What the last move saw was the space
    // sliding away, its rows and its pinned area (LOAF-228). A second at
    // most, in case the switch never lands.
    const up = () => {
      document.removeEventListener('pointerup', up);
      const until = performance.now() + 1000;
      const settle = () => {
        if (active && swipe?.target && performance.now() < until) {
          requestAnimationFrame(settle);
          return;
        }
        if (active && !outsideWin && out !== 'handed') {
          locate(lastX, lastY);
        }
        stop(true);
      };
      settle();
    };
    const cancel = () => stop(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && active) {
        stop(false);
      }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', key);
  });
}

// A pin whose tab has left the pin's page, as Zen draws one (LOAF-484): the
// page's own icon, a slanted bar, the page's title. The icon box holds the
// pin's icon behind the page's; hovered, it shows, the title moves up and
// the hint below says what a click does -- back to the pinned page, or with
// Ctrl, the page kept in a tab of its own first. Fragments and queries don't
// count as leaving (samePage), as the menu's "Back to the pinned page".
function pinWandered(st: PinRowState): boolean {
  const pin = st.s.pins[st.index];
  return !!st.live && !!pin && !samePage(st.live.url, pin.url);
}

// Ctrl held over a wandered pin's icon changes its hint (LOAF-484). Read from
// the pointer's own events too, as the keys only reach a focused sidebar.
function setCtrlHeld(held: boolean) {
  document.documentElement.classList.toggle('ctrl-held', held);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Control') {
    setCtrlHeld(true);
  }
});
document.addEventListener('keyup', e => {
  if (e.key === 'Control') {
    setCtrlHeld(false);
  }
});
window.addEventListener('blur', () => setCtrlHeld(false));

function makePinRow(st: PinRowState): HTMLElement {
  const row = document.createElement('div');
  row.className = 'tab pin-slot';
  const fav = document.createElement('span');
  fav.className = 'fi';
  // The pin's own icon, behind the page's while the tab is away (LOAF-484).
  const home = document.createElement('span');
  home.className = 'fi home';
  const box = document.createElement('span');
  box.className = 'ib';
  // Where a theme has letters, both are the pin's letter: the way back, then,
  // is an arrow (LOAF-648).
  const arrow = lucideIcon('undo-2');
  arrow.classList.add('ox');
  box.append(fav, home, arrow);
  box.addEventListener('pointermove', e => setCtrlHeld(e.ctrlKey));
  box.addEventListener('click', e => {
    if (suppressClick || !pinWandered(st)) {
      return;  // the row's own click: open the pin
    }
    e.stopPropagation();
    if (e.ctrlKey) {
      handler.separatePin(st.s.id, st.index);
    } else {
      handler.resetPin(st.s.id, st.index);
    }
  });
  const bar = document.createElement('span');
  bar.className = 'zbar';
  const title = document.createElement('span');
  title.className = 't';
  // Under the title, never in it: setText() owns the title's text.
  const back = document.createElement('span');
  back.className = 'back';
  const go = document.createElement('span');
  go.className = 'go';
  go.textContent = 'Back to the pinned page';
  const keep = document.createElement('span');
  keep.className = 'keep';
  keep.textContent = 'Keep this page in a new tab';
  back.append(go, keep);
  // Zen/Arc (2026-09-23): one button slot. While the pin's tab is open
  // it is a line, which closes the tab and keeps the pin, so the next click
  // opens the pinned page fresh -- that is the reset. Once closed it is a
  // cross, which removes the pin. (Unpinning an open pin: right-click, or
  // drag it out; the tab then stays open, in Today.)
  const unload = document.createElement('span');
  unload.className = 'x unload';
  unload.title = 'Close (keeps the pin)';
  unload.appendChild(icon('minus'));
  unload.addEventListener('click', e => {
    e.stopPropagation();
    if (st.live) {
      handler.closeTab(st.live.id);
    }
  });
  const remove = document.createElement('span');
  remove.className = 'x remove';
  remove.title = 'Remove from pinned';
  remove.appendChild(icon('x'));
  remove.addEventListener('click', e => {
    e.stopPropagation();
    unpin(st.s, st.index);
  });
  row.addEventListener('click', () => {
    if (!suppressClick) {
      handler.openPin(st.s.id, st.index);
    }
  });
  // As its button: an open pin's tab closes, the pin stays; a pin with no
  // tab goes, with Undo.
  onMiddleClick(row, () => {
    if (st.live) {
      handler.closeTab(st.live.id);
    } else {
      unpin(st.s, st.index);
    }
  });
  row.addEventListener('contextmenu', e => {
    e.preventDefault();
    const {s, index, live} = st;
    const pin = s.pins[index]!;
    const items: MenuItem[] = live ? splitMenuItems(live) : [];
    const sound = live ? soundMenuItem(live) : null;
    if (sound) {
      items.push(sound);
    }
    const keep = live ? keepLoadedMenuItem(live) : null;
    if (keep) {
      items.push(keep);
    }
    if (live) {
      items.push(...unloadMenuItems(live));
    }
    if (live && !samePage(live.url, pin.url)) {
      items.push({label: 'Back to the pinned page', fn: () => handler.resetPin(s.id, index)});
      // The page the tab is on now becomes the pin's URL (LOAF-100).
      items.push({label: 'Pin this page', fn: async () => {
        const {ok} = await handler.pinCurrentPage(s.id, pin.id);
        if (!ok) {
          flashRefused(row);
        }
      }});
    }
    items.push({label: 'Duplicate', fn: () => handler.duplicatePin(s.id, index)});
    if (live) {
      items.push({label: 'Close (keep pin)', fn: () => handler.closeTab(live.id)});
    }
    items.push({label: 'Rename', fn: () => renamePin(row, st)});
    if (pin.name) {
      items.push({label: 'Reset name', fn: () => handler.renamePin(s.id, pin.id, '')});
    }
    items.push({label: 'Edit URL…', fn: () => editPinUrl(row, st)});
    items.push({label: 'Add to favorites', fn: () => handler.addFavorite(pin.url, pin.title)});
    // A folder right below this pin, at its level (2026-09-24): with
    // pins filling the pinned area, there was nothing else to right-click.
    items.push({label: 'New folder', fn: () => startFolderCreate(s, pin.folderId, row, st.depth, pin.position + 1)});
    items.push({label: 'Unpin', cls: 'ctx-danger', fn: () => unpin(s, index)});
    openMenu(items, e.clientX, e.clientY);
  });
  row.addEventListener('dblclick', e => {
    if ((e.target as HTMLElement).closest('.x') ||
        ((e.target as HTMLElement).closest('.ib') && row.classList.contains('wandered'))) {
      return;
    }
    renamePin(row, st);
  });
  makeTreeDraggable(row, {
    item: () => {
      const pin = st.s.pins[st.index]!;
      return {parent: pin.folderId, position: pin.position};
    },
    block: () => [row],
    drop: (parent, index) => handler.movePin(st.s.id, st.s.pins[st.index]!.id, parent, index),
    // Dragged into Today: a tab there, never just gone (LOAF-121).
    out: todayIndex => {
      handler.unpinToToday(st.s.id, st.index, todayIndex);
      showUndo('Pin removed');
    },
    // Out of the window: its tab, or its page, in a new window (LOAF-123).
    startOut: async (x, y) => (await handler.startPinDrag(st.s.id, st.index, x, y)).osDrag,
    tearOut: () => handler.tearOutPin(st.s.id, st.index),
    moveToSpace: (space, parent, index, toToday) =>
        handler.movePinToSpace(st.s.id, st.s.pins[st.index]!.id, space, parent, index, toToday),
  });
  const acts = document.createElement('span');
  acts.className = 'acts';  // over the title's end, as a tab row's (LOAF-227)
  acts.append(makeSound(() => st.live), unload, remove);
  row.append(box, bar, title, back, acts);
  return row;
}

function updatePinRow(row: HTMLElement, st: PinRowState) {
  const {live} = st;
  const pin = st.s.pins[st.index]!;
  const label = pin.title || pinKey(pin.url);
  row.classList.toggle('live', !!live);
  row.classList.toggle('active', !!live && live.active);
  row.classList.toggle('elsewhere', !!live && live.elsewhere);
  row.dataset['pin'] = String(st.index);
  row.dataset['parent'] = String(pin.folderId);
  row.dataset['pos'] = String(pin.position);
  row.dataset['depth'] = String(st.depth);
  row.style.setProperty('--depth', String(st.depth));
  const wandered = pinWandered(st);
  row.classList.toggle('wandered', wandered);
  // The box's first icon is the one at rest; setFavicon() sets the classes,
  // so the pin's own is found by its place and marked again.
  const box = row.querySelector<HTMLElement>('.ib')!;
  // A pin's tab brings its icon's arrival (LOAF-491): pinned while it
  // loaded, the pin's own icon was the globe until then.
  setFavicon(box.firstElementChild as HTMLElement, wandered ? live!.url : pin.url,
             wandered ? (live!.title || label) : label, live?.faviconKey);
  const home = box.children[1] as HTMLElement;
  setFavicon(home, pin.url, label, wandered ? '' : live?.faviconKey);
  home.classList.add('home');
  // Its letter is the pin's, wherever its tab is (LOAF-648): of the name it
  // was given, if it has one (LOAF-649).
  const letter = firstLetter(pin.name || label);
  (box.firstElementChild as HTMLElement).dataset['letter'] = home.dataset['letter'] = letter;
  setText(row.querySelector<HTMLElement>('.t')!,
          pin.name || (live ? (live.title || label) : label));
  row.querySelector<HTMLElement>('.x.unload')!.hidden = !live;
  row.querySelector<HTMLElement>('.x.remove')!.hidden = !!live;
  updateSound(row, live);
}

function pinRow(s: Space, index: number, live: Tab|undefined, depth: number): HTMLElement {
  return keyedRow<PinRowState>(`pin:${s.id}:${s.pins[index]!.id}`, makePinRow,
                               {s, index, live, depth}, updatePinRow);
}

// ---------------------------------------------------------------------------
// Folders. Our own nested tree per space (Chromium tab groups do
// not nest). They are in the pinned area and hold pins (LOAF-82); Today has
// none. A folder row opens and closes on a click; a pin or a Today tab dropped
// on it goes into it. Pins and folders share one order in each folder.
// ---------------------------------------------------------------------------

interface FolderRowState {
  s: Space;
  f: Folder;
  depth: number;
}

// A folder's pictogram: closed or open, in the folder's own colour (LOAF-82).
// It replaced a twist arrow and a small coloured square.
function folderIcon(open: boolean): HTMLElement {
  const i = document.createElement('span');
  i.className = 'ficon';
  i.dataset['open'] = String(open);
  i.appendChild(shapesIcon(UI_SHAPES.get(open ? 'folder-open' : 'folder')!));
  // A theme's, for letters (LOAF-589).
  const chevron = lucideIcon(open ? 'chevron-down' : 'chevron-right');
  chevron.classList.add('ox');
  i.appendChild(chevron);
  return i;
}

// The colours a folder can take: none of its own (the text colour), then the
// sheet's first presets.
const FOLDER_COLORS = ['', ...SWATCHES.slice(0, 8)];

// Edits a row's text in place (LOAF-100, LOAF-101), as naming a folder does:
// the text stays in the row, hidden, so updates keep landing on it. Enter
// saves, Esc cancels; clicking away saves if |blurSaves|, else cancels.
// |save| answers false to refuse: the field stays open, outlined red.
function editInRow(row: HTMLElement, value: string, blurSaves: boolean,
                   save: (text: string) => boolean|Promise<boolean>) {
  const text = row.querySelector<HTMLElement>('.t')!;
  if (row.querySelector('input.row-edit')) {
    return;
  }
  const input = document.createElement('input');
  input.className = 'row-edit';
  input.value = value;
  input.spellcheck = false;
  text.hidden = true;
  text.after(input);
  row.classList.add('editing');
  input.focus();
  input.select();
  let saving = false;
  // Closes once. Removing the focused field fires its blur, synchronously,
  // while it is still connected; without this that blur closed it a second
  // time -- which threw -- and saved what Escape meant to throw away
  // (LOAF-106).
  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    input.remove();
    text.hidden = false;
    row.classList.remove('editing');
    reportPeekState();
  };
  const done = async (commit: boolean) => {
    if (closed || saving) {
      return;
    }
    if (!commit) {
      close();
      return;
    }
    saving = true;
    const ok = await save(input.value.trim());
    saving = false;
    if (closed) {
      return;
    }
    if (ok) {
      close();
    } else {
      input.classList.add('invalid');
      input.focus();
    }
  };
  // The row's own click, double-click and drag are not the field's.
  for (const type of ['click', 'dblclick', 'pointerdown', 'contextmenu']) {
    input.addEventListener(type, ev => ev.stopPropagation());
  }
  input.addEventListener('input', () => input.classList.remove('invalid'));
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      done(true);
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      done(false);
    }
  });
  input.addEventListener('blur', () => {
    // A refused value that loses the focus is dropped, not retried.
    if (input.classList.contains('invalid') || !blurSaves) {
      done(false);
    } else {
      done(true);
    }
  });
}

// A tab's name (LOAF-101): empty goes back to the page's own title.
function renameTab(row: HTMLElement, tab: Tab) {
  editInRow(row, tab.name || tab.title, true, text => {
    if (text !== (tab.name || tab.title)) {
      handler.renameTab(tab.id, text === tab.title ? '' : text);
    }
    return true;
  });
}

function renamePin(row: HTMLElement, st: PinRowState) {
  const pin = st.s.pins[st.index]!;
  const shown = row.querySelector<HTMLElement>('.t')!.textContent || '';
  editInRow(row, shown, true, text => {
    if (text !== shown) {
      const own = st.live?.title || pin.title;
      handler.renamePin(st.s.id, pin.id, text === own ? '' : text);
    }
    return true;
  });
}

// The pin's URL (LOAF-100), shown as the user sees internal pages.
function editPinUrl(row: HTMLElement, st: PinRowState) {
  const pin = st.s.pins[st.index]!;
  editInRow(row, pin.url.replace(/^chrome:\/\//, 'loafer://'), false, async text => {
    if (!text) {
      return false;
    }
    return (await handler.setPinUrl(st.s.id, pin.id, text)).ok;
  });
}

// A refused one-click change: the row flashes red.
function flashRefused(row: HTMLElement) {
  row.classList.remove('refused');
  void row.offsetWidth;  // restart the animation
  row.classList.add('refused');
  row.addEventListener('animationend', () => row.classList.remove('refused'), {once: true});
}

function startFolderRename(row: HTMLElement, st: FolderRowState) {
  const name = row.querySelector<HTMLElement>('.fname')!;
  if (row.querySelector('input')) {
    return;
  }
  // The name stays in the row, hidden, so updates keep landing on it.
  const input = document.createElement('input');
  input.value = st.f.name;
  name.hidden = true;
  name.after(input);
  input.focus();
  input.select();
  // Once only: removing the field fires its blur, which would save what
  // Escape just threw away (LOAF-106, as in editInRow).
  let closed = false;
  const done = (commit: boolean) => {
    if (closed) {
      return;
    }
    closed = true;
    if (commit && input.value.trim() && input.value.trim() !== st.f.name) {
      handler.renameFolder(st.s.id, st.f.id, input.value.trim());
    }
    input.remove();
    name.hidden = false;
  };
  input.addEventListener('click', ev => ev.stopPropagation());
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') done(true);
    if (ev.key === 'Escape') done(false);
  });
  input.addEventListener('blur', () => done(true));
}

function makeFolderRow(st: FolderRowState): HTMLElement {
  const row = document.createElement('div');
  row.className = 'folder';
  const ficon = folderIcon(false);
  const name = document.createElement('span');
  name.className = 'fname';
  const sub = document.createElement('span');
  sub.className = 'x';
  sub.title = 'New subfolder';
  sub.appendChild(icon('plus'));
  sub.addEventListener('click', e => {
    e.stopPropagation();
    if (st.f.collapsed) {
      handler.setFolderCollapsed(st.s.id, st.f.id, false);
    }
    startFolderCreate(st.s, st.f.id, row, st.depth + 1);
  });
  const x = document.createElement('span');
  x.className = 'x del';
  x.title = 'Delete folder';
  x.appendChild(icon('x'));
  // Deleting a folder deletes its pins too (2026-09-24), so a folder
  // with anything in it asks for a second click, as the space sheet's Delete
  // does. An empty one goes at once.
  let disarm = 0;
  x.addEventListener('click', e => {
    e.stopPropagation();
    const {s, f} = st;
    if (!childrenOf(s, f.id).length || row.classList.contains('armed')) {
      removeFolder(s, f.id);
      return;
    }
    row.classList.add('armed');
    x.title = 'Click again to delete the folder and everything in it';
    clearTimeout(disarm);
    disarm = setTimeout(() => {
      row.classList.remove('armed');
      x.title = 'Delete folder';
    }, 3000);
  });
  row.addEventListener('click', () => {
    if (!suppressClick) {
      handler.setFolderCollapsed(st.s.id, st.f.id, !st.f.collapsed);
    }
  });
  // Dragged as one block with what is in it (LOAF-82): the rows after it
  // that are deeper than it, up to the next one that is not.
  makeTreeDraggable(row, {
    item: () => ({parent: st.f.parentId, position: st.f.position}),
    block: () => {
      const out: HTMLElement[] = [row];
      for (let r = row.nextElementSibling as HTMLElement|null; r; r = r.nextElementSibling as HTMLElement|null) {
        if (Number(r.dataset['depth'] || 0) <= st.depth) {
          break;
        }
        out.push(r);
      }
      return out;
    },
    drop: (parent, index) => handler.moveFolder(st.s.id, st.f.id, parent, index),
  });
  row.addEventListener('dblclick', e => {
    e.stopPropagation();
    startFolderRename(row, st);
  });
  row.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    const {s, f} = st;
    openMenu([
      {label: 'Rename', fn: () => startFolderRename(row, st)},
      {label: 'New subfolder', fn: () => {
        if (f.collapsed) {
          handler.setFolderCollapsed(s.id, f.id, false);
        }
        startFolderCreate(s, f.id, row, st.depth + 1);
      }},
      {label: 'Colour', fn: () => {}, head: true},
      {label: 'Colour', fn: () => {},
       swatches: {colors: FOLDER_COLORS, current: f.color || '',
                  pick: c => handler.setFolderColor(s.id, f.id, c)}},
      {label: childrenOf(s, f.id).length ? 'Delete folder and its pins' : 'Delete folder',
       cls: 'ctx-danger', fn: () => removeFolder(s, f.id)},
    ], e.clientX, e.clientY);
  });
  // At once, with everything in it: Undo stands in for the ✕'s second click.
  onMiddleClick(row, () => removeFolder(st.s, st.f.id));
  const acts = document.createElement('span');
  acts.className = 'acts';  // over the name's end, as a tab row's (LOAF-501)
  acts.append(sub, x);
  row.append(ficon, name, acts);
  return row;
}

// --- middle-click and Undo (LOAF-120) ----------------------------------------
// A middle-click closes what the row is, as in any tab strip. The press
// itself must not start autoscroll (LOAF-103): that is Blink-wide, so it runs
// in this page too, and the Today list scrolls.
function onMiddleClick(row: HTMLElement, fn: () => void) {
  row.addEventListener('mousedown', e => {
    if (e.button === 1) {
      e.preventDefault();
    }
  });
  row.addEventListener('auxclick', e => {
    if (e.button !== 1 || row.classList.contains('editing')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    fn();
  });
}

// How long the bar offers Undo; the browser keeps what was removed a little
// longer (SpacesService::kUndoWindow).
const UNDO_MS = 5000;
const undoBar = document.getElementById('undo') as HTMLElement;
let undoTimer = 0;

// It slides up 10 px as it fades in, and fades out when its time is up or
// Undo is pressed, instead of coming and going at once (LOAF-338). Fading
// out it takes no more clicks.
let undoLeaving = 0;  // the fade-out under way, by turn
let undoTurn = 0;

// What Undo undoes: something removed, or a tab reopened in a space on
// another profile (LOAF-301).
let undoKind: 'remove'|'reopen' = 'remove';

function showUndo(what: string, kind: 'remove'|'reopen' = 'remove') {
  undoKind = kind;
  hideMoveAsk();
  undoBar.querySelector('.undo-what')!.textContent = what;
  const coming = undoBar.hidden || !!undoLeaving;
  if (undoLeaving) {
    undoLeaving = 0;
    undoBar.inert = false;
    undoBar.getAnimations().forEach(a => a.cancel());
  }
  undoBar.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, UNDO_MS);
  reportPeekState();
  if (coming && animates()) {
    motion(undoBar, [{opacity: 0, transform: 'translateY(10px)'}, {opacity: 1, transform: 'none'}],
           MOTION);
  }
}

function hideUndo() {
  clearTimeout(undoTimer);
  if (undoBar.hidden || !animates()) {
    undoBar.hidden = true;
    reportPeekState();
    return;
  }
  if (undoLeaving) {
    return;
  }
  const turn = undoLeaving = ++undoTurn;
  undoBar.inert = true;
  motion(undoBar, [{opacity: 1}, {opacity: 0}], MOTION_FAST, {fill: 'forwards'}).then(() => {
    if (undoLeaving !== turn) {
      return;  // shown again meanwhile
    }
    undoLeaving = 0;
    undoBar.inert = false;
    undoBar.hidden = true;
    undoBar.getAnimations().forEach(a => a.cancel());
    reportPeekState();
  });
}

// Every removal of a pin or folder goes through these, whichever way it was
// asked for, so each one offers Undo.
function unpin(s: Space, index: number) {
  handler.removePin(s.id, index);
  showUndo('Pin removed');
}

function removeFolder(s: Space, folderId: number) {
  handler.deleteFolder(s.id, folderId);
  showUndo('Folder removed');
}

document.getElementById('undo-btn')!.addEventListener('click', async () => {
  hideUndo();
  if (undoKind === 'reopen') {
    handler.undoReopen();
  } else {
    await handler.undoRemove();
  }
});

// ---------------------------------------------------------------------------
// Moving a tab to a space on another profile (LOAF-301): it reopens there,
// and the undo bar puts the original back while it shows. When reopening
// would lose something -- unsaved changes, something playing -- the browser
// asks first, here, where the undo bar goes.
// ---------------------------------------------------------------------------
const moveAsk = document.getElementById('move-ask') as HTMLElement;
// Kept by reference: setFavicon() sets its classes as a favicon's.
const moveAskIcon = moveAsk.querySelector<HTMLElement>('.ma-fi')!;
let moveAsking: {tab: number, space: number, wholeSplit: boolean}|null = null;

function hideMoveAsk() {
  moveAsking = null;
  if (!moveAsk.hidden) {
    moveAsk.hidden = true;
    reportPeekState();
  }
}

// Asked only for something live -- playing, a call, a screen share -- and
// only while Settings > Profiles says to; the browser decides. |_live| is
// always so now: a page's "Leave site?" handler isn't asked after.
callbackRouter.onMoveAsks.addListener((tabId: number, spaceId: number, wholeSplit: boolean, _live: boolean) => {
  const tab = lastTabs.find(t => t.id === tabId);
  const space = spaces.find(s => s.id === spaceId);
  if (!tab || !space) {
    return;
  }
  hideUndo();
  // The maintainer's M1: the question, then one plain sentence.
  setFavicon(moveAskIcon, tab.url, tab.title);
  moveAsk.querySelector('.ma-q')!.textContent = `Move it to ${space.name}?`;
  const title = document.createElement('b');
  title.textContent = tab.name || tab.title || 'This tab';
  const as = document.createElement('b');
  as.textContent = profileName(space.profileId);
  moveAsk.querySelector('.ma-text')!.replaceChildren(
      title, document.createTextNode(' is playing. It reopens signed in as '), as,
      document.createTextNode(' and starts again.'));
  moveAsking = {tab: tabId, space: spaceId, wholeSplit};
  moveAsk.hidden = false;
  reportPeekState();
  if (animates()) {
    motion(moveAsk, [{opacity: 0, transform: 'translateY(10px)'}, {opacity: 1, transform: 'none'}], MOTION);
  }
});

document.getElementById('move-go')!.addEventListener('click', () => {
  const m = moveAsking;
  hideMoveAsk();
  if (m) {
    handler.moveTabToSpaceAnyway(m.tab, m.space, m.wholeSplit);
  }
});
document.getElementById('move-no')!.addEventListener('click', hideMoveAsk);

callbackRouter.onTabReopened.addListener((_tabId: number, spaceId: number) => {
  const space = spaces.find(s => s.id === spaceId);
  if (space) {
    showUndo(`Reopened in ${space.name}, signed in as ${profileName(space.profileId)}.`, 'reopen');
  }
});


function updateFolderRow(row: HTMLElement, st: FolderRowState) {
  const {f} = st;
  row.classList.toggle('collapsed', f.collapsed);
  row.dataset['folder'] = String(f.id);
  row.dataset['parent'] = String(f.parentId);
  row.dataset['pos'] = String(f.position);
  row.dataset['depth'] = String(st.depth);
  row.style.setProperty('--depth', String(st.depth));
  if (f.color) {
    row.style.setProperty('--folder-color', f.color);
  } else {
    row.style.removeProperty('--folder-color');
  }
  setText(row.querySelector<HTMLElement>('.fname')!, f.name);
  // Closed or open: swapped only when that changes.
  const current = row.querySelector<HTMLElement>('.ficon')!;
  if (current.dataset['open'] !== String(!f.collapsed)) {
    const next = folderIcon(!f.collapsed);
    current.replaceWith(next);
    // Opened or shut by hand (LOAF-334): the picture turns over into the
    // new one while the rows slide, as the old arrow turned.
    if (row.isConnected && animates()) {
      motion(next, [{opacity: 0, transform: `rotate(${f.collapsed ? 30 : -30}deg) scale(.7)`},
                    {opacity: 1, transform: 'none'}], MOTION);
    }
  }
}

// What is in folder |parent| (0: the pinned area itself), pins and folders
// alike, in their order.
type Child = {kind: 'folder', f: Folder}|{kind: 'pin', index: number};

function childrenOf(s: Space, parent: number): Child[] {
  const out: Array<[number, Child]> = [];
  for (const f of s.folders) {
    if (f.parentId === parent) {
      out.push([f.position, {kind: 'folder', f}]);
    }
  }
  s.pins.forEach((p, index) => {
    if (p.folderId === parent) {
      out.push([p.position, {kind: 'pin', index}]);
    }
  });
  return out.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

// The open pins within folder |folderId|, in its subfolders too, in display
// order: what a closed folder still shows (LOAF-503).
function openPinsWithin(s: Space, folderId: number,
                        liveOf: (pin: Pin) => Tab|undefined,
                        out: Array<{index: number, live: Tab}> = []) {
  for (const c of childrenOf(s, folderId)) {
    if (c.kind === 'pin') {
      const live = liveOf(s.pins[c.index]!);
      if (live) {
        out.push({index: c.index, live});
      }
    } else {
      openPinsWithin(s, c.f.id, liveOf, out);
    }
  }
  return out;
}

// The rows of folder |parent|'s contents, and of theirs, in display order. A
// closed folder hides its closed pins and keeps its open ones showing, one
// level in, subfolders' too (2026-12-03, LOAF-503, as Zen does): what
// is still open never disappears from the sidebar. Before, only the pin on
// screen stayed (2026-09-24, as Arc).
function pinnedRows(s: Space, parent: number, depth: number,
                    liveOf: (pin: Pin) => Tab|undefined, out: HTMLElement[],
                    pinnedPill?: (row: HTMLElement, live: Tab) => HTMLElement|null) {
  for (const c of childrenOf(s, parent)) {
    if (c.kind === 'pin') {
      const live = liveOf(s.pins[c.index]!);
      const row = pinRow(s, c.index, live, depth);
      if (live?.splitId && pinnedPill) {
        // Its split's pill stands here (LOAF-113); once, if both halves
        // are pins.
        const pill = pinnedPill(row, live);
        if (pill) {
          out.push(pill);
        }
        continue;
      }
      out.push(row);
      continue;
    }
    const f = c.f;
    out.push(keyedRow<FolderRowState>(`folder:${s.id}:${f.id}`, makeFolderRow,
                                      {s, f, depth}, updateFolderRow));
    if (!f.collapsed) {
      pinnedRows(s, f.id, depth + 1, liveOf, out, pinnedPill);
      continue;
    }
    for (const {index, live} of openPinsWithin(s, f.id, liveOf)) {
      const row = pinRow(s, index, live, depth + 1);
      if (live.splitId && pinnedPill) {
        const pill = pinnedPill(row, live);
        if (pill) {
          out.push(pill);
        }
        continue;
      }
      out.push(row);
    }
  }
}

// An editing row appears where the folder will be; Enter creates, Esc cancels.
// It is unkeyed, so render() leaves it where it is (reconcile), and typing
// survives any number of tab updates (LOAF-37).
// |index|: where among |parentId|'s pins and folders the folder goes; -1,
// the end.
function startFolderCreate(s: Space, parentId: number, after: HTMLElement|null, depth: number,
                           index = -1) {
  if (pinnedList.querySelector('.folder.editing')) {
    return;
  }
  const row = document.createElement('div');
  row.className = 'folder editing';
  row.style.setProperty('--depth', String(depth));
  const input = document.createElement('input');
  input.placeholder = 'Folder name';
  row.append(folderIcon(true), input);
  if (after && after.parentElement === pinnedList) {
    after.insertAdjacentElement('afterend', row);
  } else {
    pinnedList.appendChild(row);
  }
  input.focus();
  let finished = false;
  const done = (commit: boolean) => {
    if (finished) {
      return;
    }
    finished = true;
    const name = input.value.trim();
    row.remove();
    if (commit && name) {
      handler.createFolder(s.id, name, parentId, index);
    }
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') done(true);
    if (e.key === 'Escape') done(false);
  });
  input.addEventListener('blur', () => done(input.value.trim().length > 0));
}

function newFolder() {
  const s = activeSpace();
  if (s) {
    startFolderCreate(s, 0, null, 0);
  }
}

// A right-click on empty space anywhere above the divider makes a folder, at
// the end of the pinned area (2026-09-24): once pins fill the pinned
// area there is no empty space in it, so it cannot be the only place. What
// has a menu or a job of its own keeps it -- rows, favorites, buttons, the
// search bar, fields -- and so does the space sheet. (The top bar is the
// window's drag handle, so its right-clicks go to the window, not here.)
// Folders are made here, from a pin's or folder's menu, or from ⋯; Today
// has none (LOAF-82).
const dividerEl = document.querySelector<HTMLElement>('.divider')!;
document.addEventListener('contextmenu', e => {
  const t = e.target as HTMLElement;
  if (e.defaultPrevented || privateWindow || document.body.classList.contains('sheet-open') ||
      t.closest('.tab, .folder, .fav, button, input, .urlchip, .ctx, .sheet') ||
      e.clientY >= dividerEl.getBoundingClientRect().top) {
    return;
  }
  e.preventDefault();
  openMenu([{label: 'New folder', fn: newFolder}], e.clientX, e.clientY);
});

// ---------------------------------------------------------------------------
// Favorites (phase F): the global grid at the top. Click opens/adopts,
// right-click removes. A tab or pin is added from its own right-click menu
// (Add to favorites); dropping a tab on the row did it too, until the maintainer
// preferred the menu alone (LOAF-85).
// ---------------------------------------------------------------------------
// The favourites (LOAF-357): at most two rows, each filling the sidebar's
// width -- one, two or three across in one row, then two rows, the top never
// shorter than the bottom (4 is 2 + 2, 5 is 3 + 2 ... 8 is 4 + 4). More than
// eight: seven, and a "+N" tile that opens the rest in a card drawn as the
// sidebar's menus are. Before, every favourite showed, four to a row, and
// fourteen took four rows from the list below (the maintainer's picks of the
// mockups).
const FAVS_SHOWN = 8;
function favRowCounts(n: number): number[] {
  // None: no row at all, so #favs is :empty and takes no room (LOAF-399).
  return n === 0 ? [] : n <= 3 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
}

// A favourite being dragged into another place: the order as it stands, the
// dragged one's place in it shown as an empty tile, the others making room.
interface FavDrag {
  index: number;      // in |favorites|
  order: number[];    // indices of |favorites|, as laid out now
  ghost: HTMLElement;
  dx: number;
  dy: number;
}
let favDrag: FavDrag|null = null;

function favTile(i: number, held = false): HTMLElement {
  const f = favorites[i]!;
  const b = document.createElement('button');
  const label = f.title || pinKey(f.url);
  b.className = 'fav ' + tileClass(label) + (held ? ' held' : '');
  b.dataset['index'] = String(i);
  b.dataset['key'] = f.url;
  b.title = label;
  b.textContent = label.slice(0, 1).toUpperCase();
  b.dataset['letter'] = firstLetter(label).toUpperCase();
  if (/^https?:/.test(f.url)) {
    b.style.backgroundImage = getFaviconForPageURL(f.url, false, '', 32);
  }
  b.addEventListener('click', () => {
    if (suppressClick) {
      return;
    }
    closeTabMenu();
    handler.openFavorite(i);
  });
  b.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (privateWindow) {
      return;  // favourites are opened here, not changed (LOAF-140)
    }
    openMenu([{label: `Remove "${label}"`, cls: 'ctx-danger', fn: () => handler.removeFavorite(i)}], e.clientX, e.clientY);
  });
  b.addEventListener('pointerdown', e => favPress(b, i, e));
  return b;
}

function renderFavorites() {
  const order = favDrag ? favDrag.order : favorites.map((_, i) => i);
  // Where each tile was, to glide from (LOAF-334's row motion).
  const before = new Map<string, DOMRect>();
  if (favDrag && animates()) {
    for (const t of favsEl.querySelectorAll<HTMLElement>('.fav[data-key]')) {
      before.set(t.dataset['key']!, t.getBoundingClientRect());
    }
  }
  favsEl.textContent = '';
  const n = order.length;
  const shown = n > FAVS_SHOWN ? FAVS_SHOWN - 1 : n;
  let k = 0;
  for (const count of favRowCounts(Math.min(n, FAVS_SHOWN))) {
    const row = document.createElement('div');
    row.className = 'fav-row';
    for (let j = 0; j < count; j++, k++) {
      if (k < shown) {
        row.appendChild(favTile(order[k]!, !!favDrag && order[k] === favDrag.index));
      } else {
        const more = document.createElement('button');
        more.className = 'fav fav-more';
        more.textContent = `+${n - shown}`;
        more.title = `${n - shown} more favourites`;
        more.setAttribute('aria-haspopup', 'menu');
        more.addEventListener('click', () => openFavCard(more));
        row.appendChild(more);
      }
    }
    favsEl.appendChild(row);
  }
  for (const t of favsEl.querySelectorAll<HTMLElement>('.fav[data-key]')) {
    const was = before.get(t.dataset['key']!);
    if (!was || t.classList.contains('held')) {
      continue;
    }
    const now = t.getBoundingClientRect();
    if (was.left !== now.left || was.top !== now.top) {
      motion(t, [{transform: `translate(${was.left - now.left}px, ${was.top - now.top}px)`}, {transform: 'none'}],
             MOTION_FAST);
    }
  }
}

// "+N": the rest, four to a row, in a card as the menus are -- placed and
// closed as they are.
function openFavCard(more: HTMLElement) {
  if (menuEl?.classList.contains('fav-card')) {
    closeTabMenu();
    return;
  }
  closeTabMenu();
  const m = document.createElement('div');
  m.className = 'ctx fav-card';
  m.setAttribute('role', 'menu');
  const grid = document.createElement('div');
  grid.className = 'fav-grid';
  favorites.forEach((_, i) => {
    if (i >= FAVS_SHOWN - 1) {
      grid.appendChild(favTile(i));
    }
  });
  m.appendChild(grid);
  more.classList.add('open');
  const r = more.getBoundingClientRect();
  placeMenu(m, favsEl.getBoundingClientRect().left - 4, r.bottom + 6);
}

// Dragging a favourite into another place (LOAF-357): it lifts as a dragged
// tab does, the others make room as it moves -- rows still filling the
// width -- and its own place shows as an empty tile in the tiles' shade until
// it lands there. From the "+N" card too. Esc puts it back.
function favPress(tile: HTMLElement, index: number, e: PointerEvent) {
  if (e.button !== 0 || privateWindow || favDrag) {
    return;
  }
  const startX = e.clientX, startY = e.clientY;
  const move = (ev: PointerEvent) => {
    if (!favDrag) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
        return;
      }
      const r = tile.getBoundingClientRect();
      const ghost = tile.cloneNode(true) as HTMLElement;
      ghost.classList.add('drag-ghost');
      ghost.style.width = `${r.width}px`;
      ghost.style.height = `${r.height}px`;
      closeTabMenu();  // the "+N" card, if it came from there
      document.body.appendChild(ghost);
      liftGhost(ghost);
      favDrag = {index, order: favorites.map((_, i) => i), ghost, dx: startX - r.left, dy: startY - r.top};
      document.body.classList.add('fav-dragging');
      renderFavorites();
    }
    favDrag.ghost.style.translate = `${ev.clientX - favDrag.dx}px ${ev.clientY - favDrag.dy}px`;
    // The tile under the pointer, by where the tiles are laid out -- not by
    // where they're drawn: one making room glides from its old place, under
    // the pointer still, and taken for the place pointed at it was swapped
    // straight back, over and over, ten times a second (2026-10-27).
    const favs = favsEl.getBoundingClientRect();
    const over = [...favsEl.querySelectorAll<HTMLElement>('.fav[data-index]')].find(t => {
      const x = favs.left + t.offsetLeft, y = favs.top + t.offsetTop;
      return ev.clientX >= x && ev.clientX < x + t.offsetWidth && ev.clientY >= y && ev.clientY < y + t.offsetHeight;
    });
    if (over) {
      const to = favDrag.order.indexOf(Number(over.dataset['index']));
      const from = favDrag.order.indexOf(favDrag.index);
      if (to >= 0 && to !== from) {
        favDrag.order.splice(from, 1);
        favDrag.order.splice(to, 0, favDrag.index);
        renderFavorites();
      }
    }
  };
  const finish = (commit: boolean) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', key, true);
    const d = favDrag;
    if (!d) {
      return;
    }
    favDrag = null;
    document.body.classList.remove('fav-dragging');
    suppressClick = true;
    setTimeout(() => suppressClick = false, 0);
    const to = d.order.indexOf(d.index);
    if (commit && to !== d.index) {
      // Here at once, before the browser's word on it.
      const moved = favorites.splice(d.index, 1)[0]!;
      favorites.splice(to, 0, moved);
      handler.moveFavorite(d.index, to);
    }
    renderFavorites();
    // Settles into its place.
    const home = favsEl.querySelector<HTMLElement>(`.fav[data-index="${commit ? to : d.index}"]`);
    if (home && animates() && !reducedMotion()) {
      const r = home.getBoundingClientRect();
      const from = d.ghost.style.translate;
      home.style.visibility = 'hidden';
      motion(d.ghost, [{translate: from, scale: '1.04'}, {translate: `${r.left}px ${r.top}px`, scale: '1'}], MOTION_FAST)
          .then(() => { d.ghost.remove(); home.style.visibility = ''; });
    } else {
      d.ghost.remove();
    }
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && favDrag) {
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    }
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', key, true);
}

// Auto-archive (all spaces), in the edit sheet: the sidebar's own menu, the
// current choice marked. It was a native <select>, whose popup is Chromium's
// white list -- white on white under a space's white text.
const ARCHIVE_CHOICES: Array<[number, string]> = [
  [0, 'never'], [6, '6 hours'], [12, '12 hours'], [24, 'a day'], [72, '3 days'],
];
// Never by default (2026-10-15): tabs stay until they're cleared.
let archiveHours = 0;

function showArchiveHours(hours: number) {
  archiveHours = ARCHIVE_CHOICES.some(([h]) => h === hours) ? hours : 0;
  archiveButton.querySelector('.val')!.textContent =
      ARCHIVE_CHOICES.find(([h]) => h === archiveHours)![1];
}

archiveButton.addEventListener('click', () => {
  if (menuEl) {
    closeTabMenu();
    return;
  }
  const r = archiveButton.getBoundingClientRect();
  openMenu(ARCHIVE_CHOICES.map(([hours, label]) => ({
    label,
    cls: hours === archiveHours ? 'ctx-on' : '',
    fn: () => {
      showArchiveHours(hours);
      handler.setArchiveHours(hours);
    },
  })), r.left, r.bottom + 4);
});
// As with ⋯: a press on the button while its menu is open must not close
// the menu first and let the click reopen it.
archiveButton.addEventListener('pointerdown', e => {
  if (menuEl) {
    e.stopPropagation();
  }
});

// ---------------------------------------------------------------------------
// Rows coming and going (LOAF-176). render() keeps rows by key (LOAF-37), so
// what one render changed is known: a row new to a list grows into place
// (LOAF-332), and one gone from it folds away -- a stand-in of it does, the
// row itself is gone -- so the rows below close up instead of jumping. A
// folder's rows do the same as it opens and shuts (LOAF-334). A tab moving
// between Today and the pinned area -- Pin, Ctrl+D, a drag, Unpin -- flies
// from its old place to its new one, lifted on the way, while its new place
// opens and its old one closes (LOAF-333). A row whose place changed
// otherwise glides there (FLIP), and a dropped one from where it was let go
// (LOAF-337). None of it on the first render, a space switch (the whole list
// is another), during a swipe, or for a burst of rows at once (a restore, a
// Clear). Under reduced motion each is a short fade; under
// --loafer-no-animations nothing moves, as before.
// ---------------------------------------------------------------------------

// Whether the sidebar animates now: not under --loafer-no-animations, nor
// parked out of sight while hidden (LOAF-207), where nothing may ask for
// frames.
function animates(): boolean {
  return motionOn() && !document.documentElement.classList.contains('parked');
}

// More rows than this coming or going at once are drawn at once.
const ROWS_AT_ONCE = 12;
// A row that came in this recently is still growing: a tab leaving the
// other list now went there. The browser tells of a new pin and of its tab
// one after the other, so the two halves of a pin can be two renders.
const ENTERED_RECENTLY_MS = 400;
const enteredAt = new WeakMap<HTMLElement, number>();
const fullHeight = new WeakMap<HTMLElement, number>();
// Set by the first render with tabs in it: until then rows only arrive.
let rowsDrawn = false;
// The flight's lift: the row's shadow at the top of its arc, and none.
const LIFTED = 'var(--loafer-shadow-flight)';
const FLAT = '0 0 0 rgba(0, 0, 0, 0)';

// The tab a row shows: a Today row's own, or an open pin's.
function tabIdOf(row: HTMLElement): number {
  const st = rowState.get(row) as {tab?: Tab, live?: Tab}|undefined;
  return st?.tab?.id ?? st?.live?.id ?? 0;
}

function keyedChildren(list: HTMLElement): HTMLElement[] {
  return (Array.from(list.children) as HTMLElement[]).filter(el => el.dataset['key']);
}

interface RowSnapshot {
  rects: Map<HTMLElement, DOMRect>;
  // Each list's keyed rows, in order.
  order: Array<[HTMLElement, HTMLElement[]]>;
}

// Before a render changes anything: where every row is. Null when this
// render doesn't animate.
function snapshotRows(): RowSnapshot|null {
  if (!rowsDrawn || !animates() || activeSpaceId !== renderedSpace || swipe || dlOpen ||
      document.body.classList.contains('sheet-open')) {
    return null;
  }
  const rects = new Map<HTMLElement, DOMRect>();
  const order: Array<[HTMLElement, HTMLElement[]]> = [];
  for (const list of [pinnedList, todayList]) {
    const kids = keyedChildren(list);
    order.push([list, kids]);
    for (const el of kids) {
      rects.set(el, el.getBoundingClientRect());
    }
  }
  return {rects, order};
}

// A drop glides into its place from where it was let go (LOAF-337): the
// ghost's place, and the row -- or the tab -- dropped, for the render the
// drop brings. Taken by that render, or forgotten after a second.
interface Settle {
  row: HTMLElement;
  tabId: number;
  left: number;
  top: number;
  until: number;
}
let settle: Settle|null = null;

function settleFor(row: HTMLElement, tabId: number): Settle|null {
  const s = settle;
  if (!s || performance.now() > s.until) {
    settle = null;
    return null;
  }
  if (s.row !== row && !(tabId && s.tabId === tabId)) {
    return null;
  }
  settle = null;
  return s;
}

// A new row: from nothing to its height, fading in with a little drop. The
// list's 2 px gap is taken back too, so nothing below it jumps.
function growRow(row: HTMLElement, height: number, ms: number) {
  enteredAt.set(row, performance.now());
  fullHeight.set(row, height);
  row.classList.add('row-entering');
  motion(row, [
    {height: '0px', marginBottom: '-2px', opacity: 0, transform: 'translateY(-4px)'},
    {height: `${height}px`, marginBottom: '0px', opacity: 1, transform: 'none'},
  ], ms).then(() => row.classList.remove('row-entering'));
}

// A row gone: a stand-in where it was -- a copy of it, or nothing when its
// tab flies elsewhere -- folds to nothing and goes. Unkeyed and inert, so
// reconcile() leaves it be, and no click, drop or Tab stop finds it.
function leaveRow(row: HTMLElement, list: HTMLElement, before: HTMLElement|null,
                  height: number, empty: boolean) {
  const stand = document.createElement('div');
  stand.className = 'row-leaving';
  stand.inert = true;
  stand.setAttribute('aria-hidden', 'true');
  if (!empty) {
    const copy = row.cloneNode(true) as HTMLElement;
    delete copy.dataset['key'];
    copy.classList.remove('row-entering', 'row-flight', 'dragging', 'reordering',
                          'drop-before', 'drop-after', 'drop-into');
    stand.appendChild(copy);
  }
  stand.style.height = `${height}px`;
  list.insertBefore(stand, before && before.parentElement === list ? before : null);
  motion(stand, [
    {height: `${height}px`, marginBottom: '0px', opacity: 1},
    {height: '0px', marginBottom: '-2px', opacity: 0},
  ], MOTION, {fill: 'forwards'}).then(() => stand.remove());
}

// A tab between the two lists: a copy of its new row flies from |from| to
// where the row lands, lifted at the top of its arc, the row itself hidden
// until it is there. From a drop it only settles, already lifted. Under
// reduced motion there is no flight: the row fades in where it lands.
function flyRow(row: HTMLElement, from: {left: number, top: number},
                land: {left: number, top: number, width: number, height: number},
                dropped: boolean) {
  if (reducedMotion()) {
    return;
  }
  const copy = row.cloneNode(true) as HTMLElement;
  delete copy.dataset['key'];
  copy.classList.remove('row-entering', 'row-flight');
  copy.classList.add('row-flying');
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.style.left = `${land.left}px`;
  copy.style.top = `${land.top}px`;
  copy.style.width = `${land.width}px`;
  copy.style.height = `${land.height}px`;
  document.body.appendChild(copy);
  row.classList.add('row-flight');
  const dx = from.left - land.left, dy = from.top - land.top;
  const frames = dropped ?
      [{transform: `translate(${dx}px, ${dy}px) scale(1.04)`, boxShadow: LIFTED},
       {transform: 'none', boxShadow: FLAT}] :
      [{transform: `translate(${dx}px, ${dy}px)`, boxShadow: FLAT},
       {transform: `translate(${dx / 2}px, ${dy / 2}px) scale(1.06)`, boxShadow: LIFTED, offset: .45},
       {transform: 'none', boxShadow: FLAT}];
  motion(copy, frames, dropped ? MOTION : MOTION_TRAVEL).then(() => {
    copy.remove();
    row.classList.remove('row-flight');
  });
}

// A row from |dx|, |dy| off to its place; |lifted|, from a drop. Each glide
// keeps the place it goes to, as laid out (offsets, which no transform
// moves): a render that leaves the row there lets it go on; one that moves
// it again starts a new glide from where the row is on screen.
const glides = new WeakMap<HTMLElement, {animation: Animation|null, left: number, top: number}>();
function glideRow(row: HTMLElement, dx: number, dy: number, lifted: boolean) {
  const glide = {animation: null as Animation|null, left: row.offsetLeft, top: row.offsetTop};
  glides.set(row, glide);
  motion(row, [{transform: `translate(${dx}px, ${dy}px)${lifted ? ' scale(1.04)' : ''}`},
               {transform: 'none'}], MOTION, {onStart: a => {
                 glide.animation = a;
               }})
      .then(() => {
        if (glides.get(row) === glide) {
          glides.delete(row);
        }
      });
}

// After render() has put the rows in place: what came, what went, what
// moved, each animated from |snap|.
function animateRows(snap: RowSnapshot) {
  const now = performance.now();
  const listOf = new Map<HTMLElement, HTMLElement>();
  for (const list of [pinnedList, todayList]) {
    for (const el of keyedChildren(list)) {
      listOf.set(el, list);
    }
  }
  const fresh = [...listOf.keys()].filter(el => !snap.rects.has(el));
  const gone: Array<{row: HTMLElement, list: HTMLElement, before: HTMLElement|null}> = [];
  for (const [list, kids] of snap.order) {
    kids.forEach((el, i) => {
      // Still in the page -- moved, or into a split's pill -- isn't gone.
      if (el.isConnected) {
        return;
      }
      // Before the next row of that list that is still in it.
      const before = kids.slice(i + 1).find(k => listOf.get(k) === list) ?? null;
      gone.push({row: el, list, before});
    });
  }
  // A burst, or two rows becoming one split's pill (LOAF-113): at once.
  const nested = snap.order.some(([, kids]) => kids.some(el => el.isConnected && !listOf.has(el)));
  if (fresh.length > ROWS_AT_ONCE || gone.length > ROWS_AT_ONCE || nested) {
    return;
  }
  // A tab gone from one list and in the other now, or come in a moment ago:
  // it flies.
  const flights: Array<{row: HTMLElement, from: {left: number, top: number}, dropped: boolean}> = [];
  const carried = new Set<HTMLElement>();
  for (const g of gone) {
    const id = tabIdOf(g.row);
    if (!id) {
      continue;
    }
    const other = g.list === pinnedList ? todayList : pinnedList;
    let to: HTMLElement|null = null;
    for (const [el, list] of listOf) {
      if (list === other && tabIdOf(el) === id &&
          (fresh.includes(el) || now - (enteredAt.get(el) ?? -Infinity) < ENTERED_RECENTLY_MS)) {
        to = el;
        break;
      }
    }
    if (!to) {
      continue;
    }
    carried.add(g.row);
    const s = settleFor(g.row, id);
    flights.push({row: to, from: s ?? snap.rects.get(g.row)!, dropped: !!s});
  }
  // Measured before anything moves: the rows' full heights, and where the
  // flights land.
  const heights = new Map(fresh.map(el => [el, el.offsetHeight]));
  const landings = flights.map(f => {
    const r = f.row.getBoundingClientRect();
    return {left: r.left, top: r.top, width: r.width,
            height: fullHeight.get(f.row) ?? r.height};
  });
  const flying = new Set(flights.map(f => f.row));
  for (const g of gone) {
    leaveRow(g.row, g.list, g.before, snap.rects.get(g.row)!.height, carried.has(g.row));
  }
  for (const el of fresh) {
    growRow(el, heights.get(el)!, flying.has(el) ? MOTION_TRAVEL : MOTION);
  }
  flights.forEach((f, i) => flyRow(f.row, f.from, landings[i]!, f.dropped));
  // The rows that stayed: those whose place changed glide there. Measured
  // with the new rows at nothing and the stand-ins still full, so a row
  // only pushed along by those stays put and moves with them.
  for (const el of listOf.keys()) {
    const was = snap.rects.get(el);
    if (!was || !was.height) {
      continue;
    }
    const s = settleFor(el, 0);
    const glide = glides.get(el);
    if (glide) {
      if (!s && glide.left === el.offsetLeft && glide.top === el.offsetTop) {
        continue;  // still going where it was
      }
      glide.animation?.cancel();
      glides.delete(el);
    }
    const r = el.getBoundingClientRect();
    const dx = (s ? s.left : was.left) - r.left, dy = (s ? s.top : was.top) - r.top;
    if (!s && Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      continue;
    }
    glideRow(el, dx, dy, !!s);
  }
}

function render(tabs: Tab[]) {
  lastTabs = tabs;
  if (drag && activeSpaceId === renderedSpace) {
    // Held for the whole gesture, from pointerdown: the drag moves the slot
    // and hides the row itself, and a reorder under it would put the slot in
    // the wrong place. Applied in endDrag.
    pendingTabs = tabs;
    return;
  }
  // Where the rows are before this render moves any (LOAF-176).
  const before = snapshotRows();
  const s = activeSpace();
  const inSpace = tabs.filter(t => !activeSpaceId || t.spaceId === activeSpaceId);
  const pinned = new Set<number>();
  const pinRows: HTMLElement[] = [];
  // A split's two tabs, in the split's order (the list's: the browser keeps
  // the halves' places in it in the split's order) (LOAF-113).
  const halvesOf = new Map<string, Tab[]>();
  for (const t of inSpace) {
    if (t.splitId) {
      halvesOf.set(t.splitId, [...(halvesOf.get(t.splitId) || []), t]);
    }
  }
  const pills = new Set<string>();
  // The rows inside pills, for the forgetting below.
  const nested: HTMLElement[] = [];
  if (s) {
    // The browser binds a pin's tab and keeps the binding wherever the tab
    // navigates; matching by URL here would drop the tab into Today as soon
    // as it left the pinned site, and claim unrelated tabs on that site.
    const liveOf = (pin: Pin) => inSpace.find(t => t.pinId === pin.id);
    for (const pin of s.pins) {
      const live = liveOf(pin);
      if (live) {
        pinned.add(live.id);
      }
    }
    // A pin's tab in a split: the pill stands in the pin's place, the other
    // half in it rather than in Today (2026-09-28).
    const pinOfTab = new Map<number, number>();
    s.pins.forEach((pin, index) => {
      const live = liveOf(pin);
      if (live) {
        pinOfTab.set(live.id, index);
      }
    });
    const pinnedPill = (pinRowEl: HTMLElement, live: Tab): HTMLElement|null => {
      const halves = halvesOf.get(live.splitId);
      if (!halves || halves.length !== 2) {
        return pinRowEl;
      }
      if (pills.has(live.splitId)) {
        return null;
      }
      pills.add(live.splitId);
      const rowsIn = halves.map((t, i) => {
        pinned.add(t.id);
        const pinIndex = pinOfTab.get(t.id);
        return pinIndex !== undefined
            ? pinRow(s, pinIndex, t, Number(pinRowEl.dataset['depth'] || 0))
            : tabRow(t, i);
      });
      nested.push(...rowsIn);
      return splitPill(live.splitId, rowsIn, halves[0]!.splitStacked, pinRowEl);
    };
    pinnedRows(s, 0, 0, liveOf, pinRows, pinnedPill);
  }
  const indexed: Array<[Tab, number]> = [];
  let activeListed = false;
  tabs.forEach((tab, i) => {
    if (tab.active) {
      updateUrlChip(tab.url, tab.connection);  // the chip follows the real active tab
      activeListed = true;
    }
    if (!activeSpaceId || tab.spaceId === activeSpaceId) {
      indexed.push([tab, i]);
    }
  });
  if (!activeListed) {
    showUrlHint();
  }
  // "New Tab" heads the list (Zen); then the tabs. No folders: they are in
  // the pinned area (LOAF-82).
  const todayRows: HTMLElement[] = [newTabButton];
  for (const [tab, i] of indexed) {
    if (pinned.has(tab.id)) {
      continue;
    }
    const halves = tab.splitId ? halvesOf.get(tab.splitId) : undefined;
    if (halves && halves.length === 2) {
      if (!pills.has(tab.splitId)) {
        pills.add(tab.splitId);
        const rowsIn = halves.map(t => tabRow(t, tabs.indexOf(t)));
        nested.push(...rowsIn);
        todayRows.push(splitPill(tab.splitId, rowsIn, tab.splitStacked));
      }
      continue;
    }
    todayRows.push(tabRow(tab, i));
  }
  reconcile(pinnedList, pinRows);
  reconcile(todayList, todayRows);
  if (before) {
    animateRows(before);
  }
  if (tabs.length) {
    rowsDrawn = true;
  }
  // Each space's list from its top (LOAF-355), then the tab on screen.
  if (renderedSpace !== activeSpaceId) {
    listsEl.scrollTop = 0;
    revealedRow = null;
  }
  renderedSpace = activeSpaceId;
  updateListEdges();
  revealActive();
  // Forget rows that are gone -- closed, or in another space. A space switch
  // builds its rows afresh; it is the one update that replaces the list.
  const live = new Set([...pinRows, ...todayRows, ...nested]);
  for (const [key, row] of rows) {
    if (!live.has(row)) {
      rows.delete(key);
    }
  }
}

// "1 of 3", beside its name in a theme that shows it (LOAF-589); a window's only space has
// no place.
function spacePlace(s: Space): string {
  return windowSpace || spaces.length < 2 ? '' : `${spaces.indexOf(s) + 1} of ${spaces.length}`;
}

// |chip| as |s|'s profile, unless it's the default (LOAF-301): its first letter
// (LOAF-597), in the shape and colour of |s|'s theme (LOAF-608).
function showSpaceProfile(chip: HTMLElement, s: Space) {
  const p = s.profileId && showProfile ? spaceProfiles.find(x => x.id === s.profileId) : undefined;
  chip.hidden = !p;
  chip.textContent = p ? [...p.name][0] || '' : '';
  if (p) {
    const shades = new Map(spaceShades(s.color, s.text, s.color2));
    for (const [name, value] of profileShades(
             p.color, (themeOf(s.text) || THEMES[0]!).parts, [s.color, s.color2].filter(Boolean),
             shade => shades.get(shade) || '')) {
      chip.style.setProperty(name, value);
    }
  }
  chip.title = p ? `Signed in as ${p.name}` : '';
}

// A name too long for its place is drawn smaller, down to this much of its
// size, and only then cut short with "…" (LOAF-597): the space's, the one
// sliding in, and Downloads'.
const NAME_LEAST = .6;
const NAME_STEP = .5;  // px
function fitNames() {
  for (const e of document.querySelectorAll<HTMLElement>(':is(.space-head, .dl-head) > .space-name')) {
    e.style.fontSize = '';
    if (!e.clientWidth) {
      continue;  // not shown: again when it is
    }
    const text = document.createRange();
    text.selectNodeContents(e);
    // To the fraction (layout's own is 1/64): half a pixel too long is a "…".
    const tooLong = () => text.getBoundingClientRect().width >
        e.getBoundingClientRect().width - parseFloat(getComputedStyle(e).paddingRight) + .02;
    const full = parseFloat(getComputedStyle(e).fontSize);
    for (let size = full - NAME_STEP; size >= full * NAME_LEAST && tooLong(); size -= NAME_STEP) {
      e.style.fontSize = `${size}px`;
    }
  }
}
// The sidebar's width, the sheet opening, a font arriving.
{
  const heads = new ResizeObserver(fitNames);
  heads.observe(spaceHead);
  heads.observe(document.querySelector('.dl-head')!);
  document.fonts.addEventListener('loadingdone', fitNames);
}

function renderSpaces() {
  // The row is made again: where it shows stays (LOAF-576).
  const shown = footRowShown();
  footRowGlides = [];
  spacesBar.textContent = '';
  const active = spaces.find(s => s.id === activeSpaceId) || spaces[0];
  for (const s of spaces) {
    const b = document.createElement('button');
    b.className = 'sp' + (active && s.id === active.id ? ' on' : '');
    b.dataset['space'] = String(s.id);
    b.title = s.name;
    b.style.setProperty('--space-color', s.color);
    b.appendChild(glyph(s.emoji));
    const label = document.createElement('span');
    label.className = 'sp-name ox';  // where spaces go by name
    label.textContent = s.name;
    b.appendChild(label);
    b.addEventListener('click', () => {
      if (suppressClick) {
        return;
      }
      // The space the downloads sheet came from: back to it, as the sheet's
      // own back button does -- switching to the space on screen changes
      // nothing, so the sheet would stay (2026-10-20).
      if (dlOpen && s.id === activeSpaceId) {
        toggleDownloads();
        return;
      }
      handler.switchSpace(s.id);
    });
    b.addEventListener('contextmenu', e => openSpaceMenu(e, s.id));
    makeReorderable(b, '.sp[data-space]', true, (_from, to) => handler.reorderSpace(s.id, to),
                    undefined, /*live=*/true);
    spacesBar.appendChild(b);
  }
  spacesBar.scrollLeft = shown;
  footNamesSized.disconnect();
  for (const b of spacesBar.children) {
    footNamesSized.observe(b);
  }
  footNames = footNamesWidth();
  if (active) {
    // The glyph sits in the header's dot, which still opens the editor; the
    // name is just the name. While a switch's colour spreads, the colours
    // wait for it (endSpread).
    spaceHead.querySelector<HTMLElement>('.space-dot')!.replaceChildren(glyph(active.emoji));
    spaceName.textContent = active.name;
    spaceCount.textContent = spacePlace(active);
    showSpaceProfile(spaceProfileChip, active);
    if (!draft && !spread) {
      setAccent(active.color, active.text, active.color2);
    }
    fitNames();
  }
  moveFootLit();
}

// ---------------------------------------------------------------------------
// Another space by a click on its icon, or by a key (LOAF-335, LOAF-349):
// the sidebar's colours merge into the new space's, as a swipe blends them,
// while the window around the page -- under the see-through sidebar too --
// cross-fades over the same 200 ms on the same curve (LOAF-341), so the whole
// window changes as one. The maintainer's pick: a circle spreading from the
// icon, over the sidebar alone and then over the whole window, was too busy and
// flashed. A swipe and a drag's hop keep their own blend (LOAF-72, LOAF-139).
// Under reduced motion the blend is 120 ms; under --loafer-no-animations, none.
// ---------------------------------------------------------------------------
type Colours = [string, string, string];  // setAccent's: colour, text, second colour
interface Spread {
  from: Colours;
  to: Colours;
  frame: number;
}
let spread: Spread|null = null;

// Whether a switch from |from| to |to| blends: a click or a key, with
// nothing else moving the sidebar's colours.
function spreads(from: number, to: number): boolean {
  return !!from && from !== to && animates() && !!accentArgs && !swipe && !drag && !hop &&
      !draft && !windowSpace && !privateWindow;
}

// Before the footer is drawn for the new space: the colours on screen stay
// -- the last switch's, part-way, if one is still blending.
function holdSpread() {
  const from = spread ? spread.to : accentArgs!;
  endSpread(false);
  const to = activeSpace();
  if (to) {
    wear(to.text);  // its shapes with its rows; the colours follow
  }
  spread = to ? {from, to: [to.color, to.text, to.color2], frame: 0} : null;
}

// While two spaces blend the page wears one's theme, and keeps that one's
// accent: half-way to a space without any, a banner went blank.
function wornAccents(color: string, text: string, color2: string): SpaceVars {
  return themeOf(text) ? spaceShades(color, text, color2).filter(([name]) => /^--theme-(on-)?accent/.test(name)) : [];
}

// Once the footer shows the new space: the blend, frame by frame -- the
// colour and a gradient's second colour each, the text turning half-way,
// and the peek's card with them.
function runSpread() {
  const s = spread;
  if (!s) {
    return;
  }
  const length = motionMs(reducedMotion() ? MOTION_REDUCED : MOTION);
  if (!length) {
    endSpread();
    return;
  }
  const [c1, set1, g1] = s.from;
  const [c2, set2, g2] = s.to;
  // Each end's text from its own colours, so the text turns once, half-way,
  // and only when the two spaces' text differs (LOAF-483).
  const text1 = settledText(c1, set1, g1);
  const text2 = settledText(c2, set2, g2);
  const gradient = !!(g1 || g2);
  const accents = wornAccents(c2, set2, g2);
  const root = document.documentElement.style;
  const t0 = performance.now();
  const step = (now: number) => {
    if (spread !== s) {
      return;
    }
    const k = Math.min(1, (now - t0) / length);
    const e = 1 - Math.pow(1 - k, 3);  // ease-out cubic, the window's own
    const colour = mixHexAt(c1, c2, e);
    const second = gradient ? mixHexAt(g1 || c1, g2 || c2, e) : '';
    for (const [name, value] of [...accentVars(colour, e < 0.5 ? text1 : text2, second), ...accents]) {
      root.setProperty(name, value);
    }
    if (document.documentElement.classList.contains('peek')) {
      root.setProperty('--peek-bg', windowPaint(colour, second, windowPattern(set1, set2, e)));
    }
    if (k < 1) {
      s.frame = requestAnimationFrame(step);
    } else {
      endSpread();
    }
  };
  s.frame = requestAnimationFrame(step);
}

// Over: the sidebar takes the space's colours -- unless something else has
// them now (the space sheet's preview, a swipe).
function endSpread(restore = true) {
  const s = spread;
  if (!s) {
    return;
  }
  spread = null;
  cancelAnimationFrame(s.frame);
  if (restore && !draft && !swipe) {
    restoreAccent();
    if (document.documentElement.classList.contains('peek')) {
      document.documentElement.style.setProperty('--peek-bg', peekBackground());
    }
  }
}

// ---------------------------------------------------------------------------
// The footer's highlight (LOAF-336, the maintainer's "little drop that moves
// over"): the lit pill -- the space on screen, or Downloads while its sheet is
// open (LOAF-311) -- flows to the new button when that changes, stretching
// towards it, a little thinner, then pulling in behind. At rest the pill is
// the button's own; the drop is one element behind the buttons that carries
// it only while it moves, their own pills hidden meanwhile. It lies behind
// everything -- and isn't in the footer, whose children are its buttons. A swipe's switch lights the new button once it lands, as before,
// and the drop goes from there. Under reduced motion it fades in on the new
// button.
// ---------------------------------------------------------------------------
const footerEl = document.querySelector<HTMLElement>('footer')!;
const footDrop = document.createElement('span');
footDrop.className = 'foot-drop';
footDrop.setAttribute('aria-hidden', 'true');
document.body.appendChild(footDrop);
const DROP_MS = 340;
const DROP_EASE = 'cubic-bezier(.5, 0, .3, 1)';
let footLit = '';
let footDropTurn = 0;
// Where the drop under way started, and when: a second change in the same
// moment -- the sheet giving way to the space clicked -- flows from there.
let footDropFrom = '';
let footDropAt = -Infinity;
const DROP_SAME_MOMENT_MS = 50;

function footLitKey(): string {
  if (document.body.classList.contains('dl-open')) {
    return 'dl';
  }
  return activeSpaceId && !windowSpace ? `space:${activeSpaceId}` : '';
}

function footLitButton(key: string): HTMLElement|null {
  return key === 'dl' ? dlButton :
      key ? spacesBar.querySelector<HTMLElement>(`.sp[data-space="${key.slice(6)}"]`) : null;
}

// The row follows the lit space (LOAF-576, the maintainer's pick B): with more
// spaces than fit, it scrolls so the lit icon is in the middle, as far as the
// row's ends allow -- on a click, a key, a swipe, a space added or a wider or
// narrower sidebar. It scrolled for nothing before, so from the fifth space
// on at 240 px the lit icon was cut off beside the +, or out of view. The
// scroll is set at once and the icons glide there from where they were (a
// translate, the drop's length and easing), so the drop, placed by where the
// icons end up, lands on its icon in the same step. Under reduced motion or
// --loafer-no-animations they're there at once.
let footRowGlides: Animation[] = [];

// Where the row shows now: its scroll, less what a glide under way still
// holds back.
function footRowShown(): number {
  const b = spacesBar.querySelector<HTMLElement>('.sp');
  const held = b && footRowGlides.length ? parseFloat(getComputedStyle(b).translate) || 0 : 0;
  return spacesBar.scrollLeft - held;
}

// Scrolls the row to put |btn| in its middle. Returns what starts the glide,
// to call once the icons' new places have been read.
function footRowTo(btn: HTMLElement|null, glide: boolean): () => void {
  if (!btn || btn.parentElement !== spacesBar) {
    return () => {};
  }
  const shown = footRowShown();
  footRowGlides.forEach(a => a.cancel());
  footRowGlides = [];
  const max = spacesBar.scrollWidth - spacesBar.clientWidth;
  const bar = spacesBar.getBoundingClientRect();
  const r = btn.getBoundingClientRect();
  const want = spacesBar.scrollLeft + r.left + r.width / 2 - (bar.left + spacesBar.clientWidth / 2);
  spacesBar.scrollLeft = Math.round(Math.max(0, Math.min(max, want)));
  const dx = spacesBar.scrollLeft - shown;
  if (!glide || Math.abs(dx) < 1 || !animates() || reducedMotion()) {
    return () => {};
  }
  return () => {
    for (const b of spacesBar.querySelectorAll<HTMLElement>('.sp')) {
      motion(b, [{translate: `${dx}px 0`}, {translate: '0 0'}], DROP_MS,
             {easing: DROP_EASE, reduced: [], onStart: a => footRowGlides.push(a)});
    }
  };
}

new ResizeObserver(() => footRowTo(footLitButton(footLit), false)()).observe(spacesBar);

// Names get their width with their theme's font, which can come after the
// switch that centred them, and the row's own size stays the same (LOAF-597).
let footNames = 0;
const footNamesWidth = () => [...spacesBar.children].reduce((sum, b) => sum + b.getBoundingClientRect().width, 0);
const footNamesSized = new ResizeObserver(() => {
  const now = footNamesWidth();
  if (Math.abs(now - footNames) > .1) {
    footNames = now;
    footRowTo(footLitButton(footLit), true)();
  }
});

function moveFootLit() {
  let was = footLit;
  footLit = footLitKey();
  const drops = was !== footLit && !!was && !!footLit && animates();
  // A swipe carried the drop here already (LOAF-350): the button takes it.
  const swiped = drops && swipeDropAt === footLit;
  if (swiped) {
    clearSwipeDrop();
  }
  if (!drops || swiped) {
    footRowTo(footLitButton(footLit), swiped)();
    return;
  }
  const now = performance.now();
  if (now - footDropAt < DROP_SAME_MOMENT_MS && footDropFrom !== footLit) {
    was = footDropFrom;
  }
  footDropFrom = was;
  footDropAt = now;
  const from = footLitButton(was)?.getBoundingClientRect();
  const glide = footRowTo(footLitButton(footLit), true);
  const to = footLitButton(footLit)?.getBoundingClientRect();
  glide();
  if (!from || !to || !from.width || !to.width) {
    return;
  }
  const px = (v: number) => `${v}px`;
  const turn = ++footDropTurn;
  footDrop.getAnimations().forEach(x => x.cancel());
  footDrop.style.left = px(to.left);
  footDrop.style.top = px(to.top);
  footDrop.style.width = px(to.width);
  footDrop.style.height = px(to.height);
  footDrop.classList.toggle('flat', footLit === 'dl');
  footDrop.classList.add('on');
  footerEl.classList.add('drop-moving');
  motion(footDrop, [
    {left: px(from.left), top: px(from.top), width: px(from.width), height: px(from.height)},
    // Halfway, near enough: from the near edge of one to the far edge of the
    // other, 6 px thinner.
    {left: px(Math.min(from.left, to.left)), top: px(from.top + 3),
     width: px(Math.max(from.left + from.width, to.left + to.width) - Math.min(from.left, to.left)),
     height: px(from.height - 6), offset: .45},
    {left: px(to.left), top: px(to.top), width: px(to.width), height: px(to.height)},
  ], DROP_MS, {easing: DROP_EASE, reduced: [{opacity: 0}, {opacity: 1}]}).then(() => {
    if (turn === footDropTurn) {
      footDrop.classList.remove('on');
      footerEl.classList.remove('drop-moving');
    }
  });
}

// During a swipe the drop moves with it (LOAF-350; the maintainer's pick of the
// mockups, "leans, then pours over"): up to the third where the swipe would
// switch, its front edge leans towards the next button -- 45 % of the way by
// then, a little thinner -- while its back stays; past the third it pours
// across, the front on to the next button and the back after it. A swipe
// given up brings it back the way it came; one that lands leaves it on the
// new button, which then takes it. Under reduced motion it stays, and the
// landing fades it over as a click does.
let swipeDropAt = '';         // the button the drop rests on, at either end
let swipeDropTurn = -1;
function swipeDrop(fromKey: string, toKey: string, t: number) {
  if (!animates() || reducedMotion() || !fromKey || !toKey || fromKey === toKey) {
    clearSwipeDrop();
    return;
  }
  const a = footLitButton(fromKey)?.getBoundingClientRect();
  const b = footLitButton(toKey)?.getBoundingClientRect();
  if (!a || !b || !a.width || !b.width) {
    clearSwipeDrop();
    return;
  }
  t = Math.min(1, Math.max(0, t));
  const mix = (p: number, q: number, k: number) => p + (q - p) * k;
  const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
  const ac = a.left + a.width / 2, bc = b.left + b.width / 2;
  let lead: number, trail: number, thin: number;
  if (t < 1 / 3) {
    const k = t * 3;
    lead = mix(ac, bc, 0.45 * easeOut(k));
    trail = ac;
    thin = k * 4;
  } else {
    const k = Math.min(1, (t - 1 / 3) * 1.5);
    lead = mix(mix(ac, bc, 0.45), bc, easeOut(k));
    trail = mix(ac, bc, k * k);
    thin = (1 - k) * 4;
  }
  const half = a.width / 2;
  const left = Math.min(lead, trail) - half;
  const px = (v: number) => `${v}px`;
  // A click's drop under way gives way to the swipe's.
  if (swipeDropTurn !== footDropTurn) {
    footDrop.getAnimations().forEach(x => x.cancel());
    swipeDropTurn = ++footDropTurn;
  }
  footDrop.style.left = px(left);
  footDrop.style.top = px(a.top + thin / 2);
  footDrop.style.width = px(Math.max(lead, trail) + half - left);
  footDrop.style.height = px(a.height - thin);
  footDrop.classList.toggle('flat', (t < 0.5 ? fromKey : toKey) === 'dl');
  footDrop.classList.add('on');
  footerEl.classList.add('drop-moving');
  swipeDropAt = t >= 0.999 ? toKey : t <= 0.001 ? fromKey : '';
}

function clearSwipeDrop() {
  if (swipeDropTurn === footDropTurn) {
    footDrop.classList.remove('on');
    footerEl.classList.remove('drop-moving');
  }
  swipeDropTurn = -1;
  swipeDropAt = '';
}

newTabButton.addEventListener('click', () => handler.newTab());
// The ⋯ menu (LOAF-76, LOAF-316): Loafer's own, with nothing left behind
// Chromium's "More…". The four things done most as big buttons -- a window,
// a private window (LOAF-171), Find, Print -- then zoom, and the rest in
// groups that open to the side. Keys are read live, so they follow a
// rebinding (Settings > Shortcuts).
let menuKeys: {[name: string]: string} = {};
// Chromium spells some keys out -- Ctrl+Comma -- which reads as Ctrl+, as
// the quick start's chips show it.
function readableKeys(keys: {[name: string]: string}): {[name: string]: string} {
  return Object.fromEntries(Object.entries(keys).map(([name, key]) =>
      [name, key.replace(/\bComma\b/, ',').replace(/\bPeriod\b/, '.')]));
}
const menuButton = document.querySelector<HTMLElement>('#menu')!;
menuButton.addEventListener('click', async () => {
  if (menuEl) {
    closeTabMenu();
    return;
  }
  const r = menuButton.getBoundingClientRect();
  // Too narrow for them, the top row leaves ← → ↻ out (LOAF-86): here they
  // are, as Zen's toolbar sends its buttons to its overflow menu.
  const folded = getComputedStyle(backButton).display === 'none';
  // Safety check took permissions back from unused sites (LOAF-290): said
  // here, first, until the list is cleared in Settings.
  const [revoked, keys] = await Promise.all([
    privateWindow ? Promise.resolve({count: 0}) : handler.getRevokedPermissionSites(),
    handler.getMenuKeys(),
  ]);
  menuKeys = readableKeys(keys.keys);
  const k = (name: string) => menuKeys[name] || undefined;
  const run = (command: FooterCommand) => () => handler.runCommand(command);
  openMenu([
    ...(revoked.count ? [{label: revoked.count === 1 ? 'Loafer took back permissions from a site' :
                                     `Loafer took back permissions from ${revoked.count} sites`,
                          fn: () => handler.openSettings('site-settings/revoked')}, {label: '', fn: () => {}, sep: true}] : []),
    ...(folded ? [
      {label: 'Back', fn: () => handler.goBack(), disabled: !navState.back},
      {label: 'Forward', fn: () => handler.goForward(),
       disabled: !navState.forward},
      navState.loading ? {label: 'Stop', fn: () => handler.stop()}
                       : {label: 'Reload', fn: () => handler.reload()},
      {label: '', fn: () => {}, sep: true},
    ] : []),
    {label: '', fn: () => {}, strip: [
      {label: 'New window', short: 'Window', icon: 'app-window', key: k('newWindow'), fn: run(FooterCommand.kNewWindow)},
      {label: 'New private window', short: 'Private', icon: 'venetian-mask', key: k('private'),
       fn: run(FooterCommand.kIncognitoWindow)},
      {label: 'Find', short: 'Find', icon: 'search', key: k('find'), fn: run(FooterCommand.kFind)},
      {label: 'Print', short: 'Print', icon: 'printer', key: k('print'), fn: run(FooterCommand.kPrint)},
    ]},
    {label: '', fn: () => {}, sep: true},
    {label: 'Zoom', fn: () => {}, zoom: true},
    ...(privateWindow ? [] : [{label: 'New folder', icon: 'folder-plus', fn: newFolder}]),
    {label: 'This page', icon: 'file', fn: () => {}, sub: [
      {label: 'Save page as…', icon: 'file-down', key: k('savePage'), fn: run(FooterCommand.kSavePage)},
      {label: 'Copy link', icon: 'link', key: k('copyLink'), fn: run(FooterCommand.kCopyLink)},
    ]},
    {label: 'Your data', icon: 'database', fn: () => {}, sub: [
      // Loafer's history page (LOAF-283); Ctrl+H searches it in the command
      // bar (LOAF-312). A private window keeps none.
      ...(privateWindow ? [] : [{label: 'History', icon: 'history', key: k('history'), fn: () => handler.openHistoryPage('')}]),
      {label: 'Bookmarks', icon: 'bookmark', key: k('bookmarks'), fn: run(FooterCommand.kBookmarks)},
      {label: 'Passwords', icon: 'key-round', fn: run(FooterCommand.kPasswords)},
      {label: 'Clear browsing data…', icon: 'trash-2', key: k('clearData'), fn: run(FooterCommand.kClearBrowsingData)},
    ]},
    {label: 'Tools', icon: 'wrench', fn: () => {}, sub: [
      {label: 'Task manager', icon: 'activity', key: k('taskManager'), fn: run(FooterCommand.kTaskManager)},
      {label: 'Developer tools', icon: 'code', key: k('devTools'), fn: run(FooterCommand.kDevTools)},
    ]},
    {label: '', fn: () => {}, sep: true},
    {label: 'Settings', icon: 'settings', key: k('settings'), fn: run(FooterCommand.kSettings)},
    {label: 'Help', icon: 'info', fn: () => {}, sub: [
      ...(privateWindow ? [] : [
        {label: 'Quick start', icon: 'sparkles', fn: run(FooterCommand.kQuickStart)},
        {label: 'What\'s new', icon: 'sparkles', fn: () => handler.openWhatsNew(false)},
      ]),
      {label: 'About Loafer', icon: 'info', fn: () => handler.openSettings('about')},
    ]},
    {label: 'Quit Loafer', icon: 'log-out', key: k('quit'), fn: run(FooterCommand.kQuit)},
  ], r.left, r.bottom + 4);
});
// The menu closes on any pointerdown outside it -- including on ⋯ itself,
// which would then reopen it. Stop that press before the document sees it.
menuButton.addEventListener('pointerdown', e => {
  if (menuEl) {
    e.stopPropagation();
  }
});
document.querySelector<HTMLElement>('#toggle-sidebar')!.addEventListener(
    'click', () => handler.runCommand(FooterCommand.kToggleSidebar));
document.querySelector<HTMLElement>('#downloads')!.addEventListener(
    'click', () => toggleDownloads());
const backButton = document.querySelector<HTMLButtonElement>('#back')!;
backButton.addEventListener('click', () => handler.goBack());
const forwardButton = document.querySelector<HTMLButtonElement>('#fwd')!;
forwardButton.addEventListener('click', () => handler.goForward());

// Back and forward as the tab on screen allows (LOAF-185): full colour when
// they go somewhere, dimmed and disabled when they don't -- they used to be
// fixed, forward dimmed and back not, whatever the page. Back also counts
// closing a tab opened from a link to show the tab it came from (LOAF-184),
// and says so. No tab on screen (the empty window): both dimmed.
let navState = {back: false, forward: false, backTo: '', loading: false};
function setArrow(b: HTMLButtonElement, on: boolean, label: string) {
  b.disabled = !on;
  b.classList.toggle('dim', !on);
  b.title = label;
  b.setAttribute('aria-label', label);
}
function updateArrows(tabs: Tab[]) {
  const t = tabs.find(t => t.active && !t.elsewhere);
  navState = {back: !!t?.canGoBack, forward: !!t?.canGoForward,
              backTo: t?.backTo || '', loading: !!t?.loading};
  setArrow(backButton, navState.back,
           navState.backTo ? `Close and go back to ${navState.backTo}` : 'Back');
  setArrow(forwardButton, navState.forward, 'Forward');
  // ↻ is Stop while the page loads, as in any browser (LOAF-225).
  const label = navState.loading ? 'Stop loading' : 'Reload';
  reloadButton.classList.toggle('loading', navState.loading);
  reloadButton.title = label;
  reloadButton.setAttribute('aria-label', label);
}
const reloadButton = document.querySelector<HTMLButtonElement>('#reload')!;
reloadButton.addEventListener('click', () => {
  if (navState.loading) {
    handler.stop();
  } else {
    handler.reload();
  }
});
document.querySelector<HTMLElement>('.divider .clear')!.addEventListener('click', () => {
  const s = activeSpace();
  if (s) {
    handler.clearSpaceTabs(s.id);
  }
});
document.querySelector<HTMLElement>('#urlopen')!
    .addEventListener('click', () => handler.focusOmnibox());

// The site-controls panel (LOAF-13) opens over the page, below the search
// bar, in the sidebar's own look: the colours setAccent resolved, handed
// over as they are, so the panel always matches the menus -- a space sheet
// preview included.
// With a gradient's ends (LOAF-216): the popups paint the slice of the
// window's gradient they lie over, from where their host says they are.
const LOOK_VARS = ['--theme', '--theme-accent', '--navy', '--text', '--text-dim', '--field', '--pill', '--hover', '--line', '--warn',
                   '--grad1', '--grad2', '--loafer-ui-font'];
function currentLook(): {[key: string]: string} {
  const style = document.documentElement.style;
  const look: {[key: string]: string} = {};
  for (const name of LOOK_VARS) {
    look[name] = style.getPropertyValue(name).trim();
  }
  return look;
}
// The interface font (LOAF-326): drawn in here, and handed on with the look.
callbackRouter.onUiFont.addListener((stack: string) => {
  document.documentElement.style.setProperty('--loafer-ui-font', stack);
  reportLook();
});
callbackRouter.onTopOneLine.addListener((oneLine: boolean) => {
  document.documentElement.classList.toggle('top-one', oneLine);
});
// The command bar is opened by Ctrl+L and Ctrl+T, not from here, so the
// browser keeps the look ahead of time (LOAF-88): sent whenever it changes.
let lastLook = '';
function reportLook() {
  const look = currentLook();
  const key = JSON.stringify(look);
  if (key !== lastLook) {
    lastLook = key;
    handler.setLook(look);
  }
}
// The key that opens the command bar, at the address's end where that is a
// line (LOAF-589), until it's pointed at: the user's own (Settings > Shortcuts),
// read again as the pointer comes in, in case it was changed.
const addressKey = document.querySelector<HTMLElement>('#address-key')!;
async function showAddressKey() {
  if (wears(document.documentElement, 'fields-lined')) {
    addressKey.textContent = (readableKeys((await handler.getMenuKeys()).keys)['address'] || '').replaceAll('+', ' ');
  }
}
document.documentElement.addEventListener('pointerenter', showAddressKey);

// More spaces than fit in the footer, before or after what's shown: their
// names fade out there (themes.css).
{
  const strip = document.querySelector<HTMLElement>('footer .spaces')!;
  // By where the names are laid out, not the scroll's own length: a glide
  // (footRowTo()) moves them past it, and the last one stayed faded with
  // nothing after it (LOAF-597).
  const mark = () => {
    const first = strip.firstElementChild as HTMLElement | null;
    const last = strip.lastElementChild as HTMLElement | null;
    const length = first && last ? last.offsetLeft + last.offsetWidth - first.offsetLeft : 0;
    strip.classList.toggle('more-before', strip.scrollLeft > 1);
    strip.classList.toggle('more-after', strip.scrollLeft < length - strip.clientWidth - 1);
  };
  strip.addEventListener('scroll', mark, {passive: true});
  new ResizeObserver(mark).observe(strip);
  new MutationObserver(mark).observe(strip, {childList: true});
}
siteControlsButton.appendChild(icon('sliders'));
siteControlsButton.addEventListener('click', () => {
  const r = urlChip.getBoundingClientRect();
  handler.toggleSiteControls(Math.round(r.left), Math.round(r.top),
                             Math.round(r.width), Math.round(r.height), currentLook());
});
// The reader view's book (LOAF-600), beside it: there while the page on screen
// has an article, lit while it is being read.
const readerButton = document.querySelector<HTMLButtonElement>('#reader')!;
readerButton.addEventListener('click', () => handler.toggleReader());
callbackRouter.onReader.addListener((offered: boolean, shown: boolean, key: string) => {
  readerButton.hidden = !offered && !shown;
  readerButton.classList.toggle('on', shown);
  readerButton.setAttribute('aria-pressed', String(shown));
  readerButton.setAttribute('aria-label', 'Reader view');
  readerButton.title = (shown ? 'Back to the page' : 'Reader view') + (key ? ` (${key})` : '');
});
// ---------------------------------------------------------------------------
// Pinned extensions on the search bar (LOAF-87): up to three, then a "+N"
// chip whose menu lists the rest. A click runs one, its popup below the
// icon; a right-click offers Unpin and Manage.
// ---------------------------------------------------------------------------
const barExts = document.querySelector<HTMLElement>('#bar-exts')!;
// Past this many, the rest go behind "+N" (the mockup's decision: three fit
// the search bar at the sidebar's width).
const BAR_EXTENSIONS = 3;
let pinnedExtensions: PinnedExtension[] = [];

function runExtension(id: string, from: Element) {
  const r = from.getBoundingClientRect();
  handler.runExtension(id, Math.round(r.left), Math.round(r.top),
                       Math.round(r.width), Math.round(r.height));
}

function extensionImage(ext: PinnedExtension): HTMLImageElement {
  const img = document.createElement('img');
  img.alt = '';
  if (ext.icon) {
    img.src = ext.icon;
  }
  return img;
}

function openExtensionMenu(ext: PinnedExtension, x: number, y: number) {
  openMenu([
    {label: ext.name, fn: () => {}, head: true},
    {label: 'Unpin', fn: () => handler.setExtensionPinned(ext.id, false)},
    // Only with an options page, as in Chrome's own extension menu (LOAF-96).
    ...(ext.hasOptions ?
            [{label: 'Options', fn: () => handler.openExtensionOptions(ext.id)}] :
            []),
    {label: 'Manage extension', fn: () => handler.manageExtension(ext.id)},
  ], x, y);
}

// "Also pinned": the ones past three, each to run or unpin, below the chip.
function openMoreMenu(chip: HTMLElement) {
  closeTabMenu();
  const m = document.createElement('div');
  m.className = 'ctx';
  m.id = 'more-exts';
  const head = document.createElement('div');
  head.className = 'ctx-head';
  head.textContent = 'Also pinned';
  m.appendChild(head);
  for (const ext of pinnedExtensions.slice(BAR_EXTENSIONS)) {
    const row = document.createElement('div');
    row.className = 'ctx-xt';
    row.dataset['id'] = ext.id;
    const run = document.createElement('button');
    run.className = 'ctx-item' + (ext.enabled ? '' : ' off');
    run.disabled = !ext.enabled;
    run.title = ext.enabled ? ext.name : `${ext.name} can't run on this page`;
    const name = document.createElement('span');
    name.textContent = ext.name;
    run.append(extensionImage(ext), name);
    run.addEventListener('click', () => { closeTabMenu(); runExtension(ext.id, chip); });
    const pin = document.createElement('button');
    pin.className = 'ctx-pin';
    pin.title = 'Unpin from the search bar';
    pin.setAttribute('aria-label', `Unpin ${ext.name} from the search bar`);
    pin.appendChild(icon('xtpin'));
    pin.addEventListener('click', () => { closeTabMenu(); handler.setExtensionPinned(ext.id, false); });
    row.append(run, pin);
    m.appendChild(row);
  }
  const r = chip.getBoundingClientRect();
  placeMenu(m, r.left, r.bottom + 6);
  chip.classList.add('on');
}

function renderBarExtensions() {
  const shown = pinnedExtensions.slice(0, BAR_EXTENSIONS);
  const buttons: HTMLElement[] = shown.map(ext => {
    const b = document.createElement('button');
    b.className = 'bar-xt' + (ext.enabled ? '' : ' off');
    b.dataset['id'] = ext.id;
    b.title = ext.enabled ? ext.name : `${ext.name} can't run on this page`;
    b.setAttribute('aria-label', ext.name);
    b.appendChild(extensionImage(ext));
    b.addEventListener('click', () => {
      if (ext.enabled) {
        runExtension(ext.id, b);
      }
    });
    b.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      openExtensionMenu(ext, e.clientX, e.clientY);
    });
    return b;
  });
  const extra = pinnedExtensions.length - shown.length;
  if (extra > 0) {
    const chip = document.createElement('button');
    chip.className = 'bar-more';
    chip.id = 'bar-more';
    chip.textContent = `+${extra}`;
    const label = extra === 1 ? '1 more pinned extension' : `${extra} more pinned extensions`;
    chip.title = label;
    chip.setAttribute('aria-label', label);
    chip.addEventListener('click', () => {
      if (menuEl?.id === 'more-exts') {
        closeTabMenu();
      } else {
        openMoreMenu(chip);
      }
    });
    buttons.push(chip);
  }
  barExts.replaceChildren(...buttons);
  // An open "Also pinned" menu follows: rebuilt, or gone with its chip.
  if (menuEl?.id === 'more-exts') {
    const chip = document.querySelector<HTMLElement>('#bar-more');
    closeTabMenu();
    if (chip) {
      openMoreMenu(chip);
    }
  }
}

callbackRouter.onPinnedExtensions.addListener((list: PinnedExtension[], wants: boolean) => {
  pinnedExtensions = list;
  renderBarExtensions();
  // An extension wants this page (LOAF-94): a dot on the site-controls button.
  document.querySelector('#site-controls')?.classList.toggle('wants', wants);
});

// ---------------------------------------------------------------------------
// The hidden sidebar's peek (LOAF-78). The browser slides this page out over
// the web page when the pointer rests on the window's left edge. It can't see
// into this page's own window, so the page says when the pointer is over it,
// and when something here is open that the peek must stay out for.
// ---------------------------------------------------------------------------
function peekHold(): boolean {
  const active = document.activeElement;
  // The Undo bar too: the peek sliding away would take it with it.
  // The downloads sheet as the space sheet: Ctrl+J peeks the sidebar out
  // for it (LOAF-83).
  return !!menuEl || !undoBar.hidden || !moveAsk.hidden ||
      document.body.classList.contains('dragging') ||
      document.body.classList.contains('sheet-open') ||
      document.body.classList.contains('dl-open') ||
      // A download asks, until it's answered (LOAF-671).
      dlAsking() ||
      (!!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'));
}

function reportPeekState() {
  const hold = peekHold();
  const state = `${pointerInside}:${hold}`;
  if (state !== lastPeekState) {
    lastPeekState = state;
    handler.setPeekState(pointerInside, hold);
  }
}
document.documentElement.addEventListener('mouseenter', () => {
  pointerInside = true;
  reportPeekState();
});
document.documentElement.addEventListener('mouseleave', () => {
  pointerInside = false;
  reportPeekState();
});
document.addEventListener('focusin', reportPeekState);
document.addEventListener('focusout', () => setTimeout(reportPeekState));
// Drags and the space sheet mark the body.
new MutationObserver(reportPeekState).observe(document.body, {attributes: true, attributeFilter: ['class']});

// Peeking, the window's colour isn't behind this page: it paints its own --
// a gradient space's as its slice of the window's gradient, at the window's
// size (SpacesService paints it at 165 degrees across the whole window).
function peekBackground(): string {
  const [c1, c2, text] = peekColors;
  return windowPaint(c2 ? c1 : 'var(--navy)', c2, windowPattern(text));
}
// A theme's pattern over it (LOAF-594), from the window's own top, which is
// |peekTop| above the card: in one with the window's beside it.
function windowPattern(text: string, to = text, at = 0): string {
  const top = onPixel(peekTop);
  return spacePattern(text, to, at, `0 ${-top}px`, `100% calc(100% + ${top}px)`);
}
function windowPaint(c1: string, c2: string, pattern: string): string {
  const colour = c2 ?
      `linear-gradient(165deg, ${c1}, ${c2}) 0 0 / ${window.outerWidth}px ${window.outerHeight}px no-repeat` :
      c1;
  return pattern ? `${pattern}, ${colour}` : colour;
}
callbackRouter.onPeek.addListener((peeking: boolean, flush: boolean, parked: boolean, top: number) => {
  peekTop = top;
  const root = document.documentElement;
  root.classList.toggle('peek', peeking);
  // Parked out of sight, still drawn (LOAF-207): nothing moves meanwhile.
  root.classList.toggle('parked', parked);
  if (!parked) {
    drawPlayerTime();
  }
  root.classList.toggle('peek-flush', flush);
  root.style.setProperty('--peek-bg', peeking ? peekBackground() : '');
  dlAskSince = performance.now();  // under the pointer only now
  if (!peeking) {
    // Slid away: the pointer isn't here any more, whatever the last
    // mouseleave said.
    pointerInside = false;
    reportPeekState();
  }
});

// Where the search bar is, for an extension popup that isn't from a click
// here -- the extension's own openPopup(), or its shortcut (LOAF-87).
function reportSearchBar() {
  const r = urlChip.getBoundingClientRect();
  handler.setSearchBarBounds(Math.round(r.left), Math.round(r.top),
                             Math.round(r.width), Math.round(r.height));
}
new ResizeObserver(reportSearchBar).observe(urlChip);
window.addEventListener('resize', reportSearchBar);
callbackRouter.onSiteControlsShown.addListener((shown: boolean) => {
  siteControlsButton.classList.toggle('on', shown);
  siteControlsButton.setAttribute('aria-expanded', String(shown));
});

// The profile the favourites row was last drawn for (LOAF-420): with "Each
// its own" (LOAF-380), a switch to a space on another profile brings that
// profile's list -- after onSpacesChanged, so activeSpaceId is already the
// new space's.
let favsProfile: number|null = null;

callbackRouter.onFavoritesChanged.addListener((list: Favorite[]) => {
  const profile = spaces.find(s => s.id === activeSpaceId)?.profileId ?? 0;
  const swap = favsProfile !== null && profile !== favsProfile && !favDrag && animates() &&
      favorites.map(f => f.url).join() !== list.map(f => f.url).join();
  favsProfile = profile;
  if (!swap) {
    favorites = list;
    renderFavorites();
    return;
  }
  swapFavorites(list);
});

// Another profile's favourites coming in on a space switch (LOAF-420, the
// maintainer's pick of six mockups: "keep what's shared"): a site both lists
// have glides from its old place to its new one; the rest fade, the old out
// quickly, the new in a beat later. Reduced motion keeps only the fades.
let favSwap = 0;
function swapFavorites(list: Favorite[]) {
  const n = ++favSwap;
  const next = new Set(list.map(f => f.url));
  const before = new Map<string, DOMRect>();
  const leaving: HTMLElement[] = [];
  for (const t of favsEl.querySelectorAll<HTMLElement>('.fav[data-key]')) {
    before.set(t.dataset['key']!, t.getBoundingClientRect());
    if (!next.has(t.dataset['key']!)) {
      leaving.push(t);
    }
  }
  Promise.all(leaving.map(t => motion(t, [{opacity: 1}, {opacity: 0}], MOTION_REDUCED, {fill: 'forwards'}))).then(() => {
    if (n !== favSwap) {
      return;  // another switch came first: it draws
    }
    favorites = list;
    renderFavorites();
    for (const t of favsEl.querySelectorAll<HTMLElement>('.fav')) {
      const was = t.dataset['key'] ? before.get(t.dataset['key']) : undefined;
      if (was && next.has(t.dataset['key']!)) {
        const now = t.getBoundingClientRect();
        if (was.left !== now.left || was.top !== now.top) {
          motion(t, [{transform: `translate(${was.left - now.left}px, ${was.top - now.top}px)`}, {transform: 'none'}],
                 MOTION_TRAVEL);
        }
        continue;
      }
      motion(t, [{opacity: 0, transform: 'scale(.9)'}, {opacity: 1, transform: 'none'}], MOTION,
             {delay: 80, fill: 'backwards'});
    }
  });
}

callbackRouter.onSpacesChanged.addListener((list: Space[], active: number, hours: number, own: boolean, priv: boolean,
                                             profiles: SpaceProfile[], theme: string, shown: boolean) => {
  spaces = list;
  everywhereTheme = theme;
  spaceProfiles = profiles;
  showProfile = shown;
  // A space just created with a profile picked (LOAF-301): give it that now.
  if (newSpaceProfile && !newSpaceProfile.known.has(active) && list.some(s => s.id === active)) {
    handler.setSpaceProfile(active, newSpaceProfile.profile, false);
    newSpaceProfile = null;
  }
  if (draft && !sheet.hidden) {
    renderProfiles();
  }
  const was = activeSpaceId;
  // Another space on screen -- a footer dot, a key: the downloads sheet
  // gives way to it (LOAF-83).
  if (dlOpen && active !== activeSpaceId) {
    closeDownloadsNow();
  }
  activeSpaceId = active;
  windowSpace = own;
  privateWindow = priv;
  document.body.classList.toggle('private', priv);
  // No other space to switch to or make, and nothing to edit.
  document.body.classList.toggle('window-space', own);
  spaceHead.title = priv ? '' : own ? 'Edit this window' : 'Edit this space';
  if (priv && draft) {
    closeSheet();
  }
  showArchiveHours(hours);
  // The space being edited is no longer on screen (a switch, or it was
  // deleted elsewhere): the sheet would edit something you cannot see.
  if (draft && draft.mode === 'edit' && active !== draft.spaceId) {
    closeSheet();
  }
  // A click or a key: the new colour spreads from its icon (LOAF-335).
  const spreading = spreads(was, active);
  if (spreading) {
    holdSpread();
  }
  renderSpaces();
  if (spreading) {
    runSpread();
  }
  // Re-filter for the new active space: held while a drag is live, unless
  // it is the drag that switched (LOAF-139).
  if (!(drag && drag.active) || active !== renderedSpace) {
    render(lastTabs);
  }
  swipeSpacesChanged();
  // Switched mid-drag and still held on the edge: on to the next, after
  // another hold. A space icon's hold ends there.
  if (hop && hop.pendingZone && hop.pendingZone === hop.zone &&
      !hop.zone.startsWith('space:')) {
    hop.pendingZone = '';
    hopArm();
  } else if (hop) {
    hop.pendingZone = '';
    hopShow(hop.zone);
  }
});

// ---------------------------------------------------------------------------
// A tab opened behind (LOAF-376, the maintainer's A1): a link opened with a
// middle- or Ctrl+click lands in the list without being shown, so its row
// arrives lit in the pill's shade and fades to what it is over a moment.
// Nothing moves, so reduced motion keeps the same fade; under
// --loafer-no-animations there is none. Parked, the fade waits (html.parked)
// and plays at the next peek. The browser tells of the tab right after the list
// with it in; a row a drag holds back is lit when it arrives.
// ---------------------------------------------------------------------------
const BEHIND_MS = 1800;
const behindPending = new Map<number, number>();  // tab id -> when told

function lightBehind(row: HTMLElement) {
  row.classList.remove('behind');
  void row.offsetWidth;  // a second tab on the same row starts it again
  row.style.setProperty('--behind-ms', `${motionMs(BEHIND_MS)}ms`);
  row.classList.add('behind');
}

function flushBehind() {
  const now = performance.now();
  for (const [id, at] of behindPending) {
    const row = rows.get(`tab:${id}`);
    if (row?.isConnected) {
      lightBehind(row);
      behindPending.delete(id);
    } else if (now - at > BEHIND_MS) {
      behindPending.delete(id);  // never shown here: another space's, or gone
    }
  }
}

callbackRouter.onTabOpenedBehind.addListener((id: number) => {
  if (!motionOn()) {
    return;
  }
  behindPending.set(id, performance.now());
  flushBehind();
});

document.addEventListener('animationend', (e: AnimationEvent) => {
  if (e.animationName === 'behind') {
    (e.target as HTMLElement).classList.remove('behind');
  }
});

callbackRouter.onTabsChanged.addListener((tabs: Tab[]) => {
  updateArrows(tabs);  // not held by a drag: they follow the page on screen
  render(tabs);  // render() itself holds the update while a drag is live
  if (behindPending.size) {
    flushBehind();
  }
  // The player hides on its own tab (LOAF-206).
  const active = tabs.find(t => t.active && !t.elsewhere);
  playerOnTab = active ? active.id : 0;
  renderPlayers();
});

// ---------------------------------------------------------------------------
// Swiping between spaces (LOAF-72): drag the space's empty background
// sideways -- or swipe two fingers along a touchpad -- and the space moves
// with it while the next or previous one slides in beside it, as in Arc: a
// still picture of that space's pins, folders and tabs, in its own colours.
// The window itself shifts from one space's colour to the other as the drag
// goes, frame, margins and corners included -- the browser paints it, through
// the space sheet's live preview -- so nothing is left in the old colour and
// nothing jumps at the end. Past a third of the sidebar, or with a flick, it
// switches; short of that it springs back. At the first and last space it
// gives a little and stays.
// ---------------------------------------------------------------------------
const SWIPE_START_PX = 8;
const SWIPE_FLICK = 0.5;     // px per ms, towards the neighbour
const SWIPE_MS = 200;        // the settle, either way
const SWIPE_RESIST = 0.25;   // how far it gives at the first and last space
const SWIPE_REST_MS = 100;   // still for this long, a drag let go is no flick
const SWIPE_EDGE_PX = 2;     // the pointer at the window's left edge...
const SWIPE_EDGE_OUT = 24;   // ...which the hidden sidebar's card is in from
const WHEEL_IDLE_MS = 160;   // no wheel for this long: the fingers stopped
const WHEEL_LOCK_MS = 300;   // after a switch, until the momentum dies down
const WHEEL_GLIDE_GAP_MS = 1000;  // a glide with no event for this long is over

interface Swipe {
  dx: number;
  side: number;              // +1: the next space (from the right); -1: the previous
  ghost: HTMLElement|null;
  from: Space;               // the space it's at: on screen when it started
  // Spaces gone past in one drag (LOAF-607): |from| is then that many on, and
  // |behind| its picture, the real one being out of sight.
  passed: number;
  behind: HTMLElement|null;
  to: Space|null;            // the neighbour on the current side
  target: number;            // the space switched to, once committed; -1 the
                             // downloads sheet settling open or shut
  // The downloads sheet (LOAF-83) is the neighbour: left of the first space,
  // or the sheet open and the space coming back. |dx| is then where the
  // space's lists are, 0 to the sidebar's width; the sheet is a width left
  // of them.
  sheet: boolean;
  opened: boolean;           // it started with the sheet open
}
let swipe: Swipe|null = null;
let swipeClickGuard = false;
let swipeEnd = 0;
let swipeFrame = 0;          // the settle's animation
let previewFrame = 0;        // the window's colour, once per frame
let pendingPreview: [string, string, string, PatternBlend|null]|null = null;

// The space |offset| away from the active one in the footer's order, or none
// past the ends.
function spaceAt(offset: number): Space|null {
  const i = spaces.findIndex(s => s.id === activeSpaceId);
  const j = i + offset;
  return i < 0 || j < 0 || j >= spaces.length ? null : spaces[j]!;
}

// How many there are that way.
function spacesOn(side: number): number {
  const i = spaces.findIndex(s => s.id === activeSpaceId);
  return i < 0 ? 0 : side > 0 ? spaces.length - 1 - i : i;
}

// Not while something else has the pointer or the page: a menu, a drag, the
// space sheet, a name being typed.
function swipeBlocked(): boolean {
  const active = document.activeElement;
  // One space is enough: the downloads sheet is left of it (LOAF-83).
  return !!menuEl || !!drag || !!draft ||
      document.body.classList.contains('dragging') ||
      document.body.classList.contains('sheet-open') ||
      (!!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'));
}

// Where a swipe can start: the space's own area, but not on its rows, which
// drag to reorder and pin, nor its buttons, nor the space's name (which
// opens the sheet). The top bar moves the window; the footer's space dots
// reorder.
function swipeGrabbable(t: HTMLElement): boolean {
  // A finished download's row drags its file out instead (LOAF-314).
  return !!t.closest('.lists, .dl-sheet') &&
      !t.closest('.tab, .folder, button, input, .x, .dl[draggable="true"]');
}

// A row as it looks, with nothing to click: the same makers as the real
// lists, unkeyed, so the picture is the space as it would be drawn.
function stillRow<S>(make: (st: S) => HTMLElement, update: (row: HTMLElement, st: S) => void,
                     st: S): HTMLElement {
  const row = make(st);
  update(row, st);
  return row;
}

// A still split's pill: its rows side by side, as render()'s (LOAF-113).
function stillPill(rows: HTMLElement[], active: boolean): HTMLElement {
  const pill = document.createElement('div');
  pill.className = 'tab split-pill';
  pill.classList.toggle('has-active', active);
  pill.append(...rows);
  return pill;
}

function stillPinned(s: Space, parent: number, depth: number,
                     liveOf: (pin: Pin) => Tab|undefined, out: HTMLElement[],
                     halvesOf?: Map<string, Tab[]>, pills?: Set<string>) {
  for (const c of childrenOf(s, parent)) {
    if (c.kind === 'pin') {
      const live = liveOf(s.pins[c.index]!);
      const halves = live?.splitId ? halvesOf?.get(live.splitId) : undefined;
      if (live && halves && halves.length === 2 && pills) {
        // A pin's tab in a split: its pill in the pin's place, once.
        if (!pills.has(live.splitId)) {
          pills.add(live.splitId);
          out.push(stillPill(halves.map((t, i) => {
            const pinIndex = s.pins.findIndex(pin => liveOf(pin)?.id === t.id);
            return pinIndex >= 0
                ? stillRow(makePinRow, updatePinRow, {s, index: pinIndex, live: t, depth})
                : stillRow(makeTabRow, updateTabRow, {tab: t, index: i, depth: 0});
          }), halves.some(t => t.active)));
        }
        continue;
      }
      out.push(stillRow(makePinRow, updatePinRow,
                        {s, index: c.index, live, depth}));
      continue;
    }
    out.push(stillRow(makeFolderRow, updateFolderRow, {s, f: c.f, depth}));
    if (!c.f.collapsed) {
      stillPinned(s, c.f.id, depth + 1, liveOf, out, halvesOf, pills);
      continue;
    }
    // Closed: its open pins, as render()'s (LOAF-503). A split's pin as a
    // plain row: the picture is gone in a moment.
    for (const {index, live} of openPinsWithin(s, c.f.id, liveOf)) {
      out.push(stillRow(makePinRow, updatePinRow, {s, index, live, depth: depth + 1}));
    }
  }
}

// The neighbour: over the whole sidebar, under the top bar, favourites and
// footer, which stay; its space name, pins and tabs where this space's are,
// in its own text colours. No background of its own: the window behind is
// shifting towards its colour, rounded corners and all (a background here
// was a square box in the old colour's window -- its corners stuck out past
// the window's, and the window's top edge showed as a line above it).
function stillSpace(s: Space): HTMLElement {
  const ghost = document.createElement('div');
  ghost.className = 'swipe-ghost';
  wearTheme(ghost, s.text);
  // Its own fonts whichever this page is in: a themed page can have its fonts
  // over the chosen one, which a space in Loafer's look would take from it.
  ghost.style.setProperty('--loafer-ui-font',
                          document.documentElement.style.getPropertyValue('--loafer-ui-font'));
  for (const [name, value] of accentVars(s.color, s.text, s.color2)) {
    ghost.style.setProperty(name, value);
  }
  // Under the favourites: this space's name without the room its own theme
  // leaves above it; the sliding one's head brings its own.
  const top = spaceHead.getBoundingClientRect().top - parseFloat(getComputedStyle(spaceHead).marginTop);
  const band = document.createElement('div');
  band.className = 'swipe-band';
  band.style.top = `${top}px`;
  band.style.bottom = `${window.innerHeight - listsEl.getBoundingClientRect().bottom}px`;

  const head = document.createElement('div');
  head.className = 'space-head';
  const dot = document.createElement('span');
  dot.className = 'space-dot';
  dot.appendChild(glyph(s.emoji));
  const name = document.createElement('span');
  name.className = 'space-name';
  name.textContent = s.name;
  const count = document.createElement('span');
  count.className = 'space-count ox';
  count.textContent = spacePlace(s);
  const profile = document.createElement('span');
  profile.className = 'space-profile';
  showSpaceProfile(profile, s);
  head.append(dot, name, profile, count);

  const inSpace = lastTabs.filter(t => t.spaceId === s.id);
  const liveOf = (pin: Pin) => inSpace.find(t => t.pinId === pin.id);
  // Splits as the landed list will have them (LOAF-113): or the rows jumped
  // from one above the other to side by side as the space landed, and a
  // pin's split partner from Today up into the pinned area.
  const halvesOf = new Map<string, Tab[]>();
  for (const t of inSpace) {
    if (t.splitId) {
      halvesOf.set(t.splitId, [...(halvesOf.get(t.splitId) || []), t]);
    }
  }
  const pills = new Set<string>();
  const pinnedRows: HTMLElement[] = [];
  stillPinned(s, 0, 0, liveOf, pinnedRows, halvesOf, pills);
  const pinned = document.createElement('div');
  pinned.className = 'tabs pinned-list';
  pinned.append(...pinnedRows);

  // The real divider, Clear and all: built from the rule alone, it was
  // shorter, and everything under it jumped when the space landed.
  const divider = dividerEl.cloneNode(true) as HTMLElement;

  const today = document.createElement('div');
  today.className = 'tabs today-list';
  today.appendChild(newTabButton.cloneNode(true));
  const bound = new Set(s.pins.map(p => liveOf(p)?.id));
  // A pin's split partner stands in the pin's pill, not in Today.
  for (const id of pills) {
    for (const t of halvesOf.get(id) || []) {
      bound.add(t.id);
    }
  }
  lastTabs.forEach((tab, index) => {
    if (tab.spaceId !== s.id || bound.has(tab.id)) {
      return;
    }
    const halves = tab.splitId ? halvesOf.get(tab.splitId) : undefined;
    if (halves && halves.length === 2) {
      if (!pills.has(tab.splitId)) {
        pills.add(tab.splitId);
        today.appendChild(stillPill(
            halves.map(t => stillRow(makeTabRow, updateTabRow,
                                     {tab: t, index: lastTabs.indexOf(t), depth: 0})),
            halves.some(t => t.active)));
      }
      return;
    }
    today.appendChild(stillRow(makeTabRow, updateTabRow, {tab, index, depth: 0}));
  });
  // In a scroller like the real one (LOAF-355), at its top as a space
  // switched to starts.
  const lists = document.createElement('div');
  lists.className = 'lists';
  lists.append(pinned, divider, today);
  band.append(head, lists);
  ghost.appendChild(band);
  return ghost;
}

function beginSwipe() {
  const from = activeSpace();
  if (!from) {
    return;
  }
  endSpread();  // a click's colour still spreading: done, the swipe has them
  const opened = dlOpen;
  swipe = {dx: opened ? window.innerWidth : 0, side: opened ? -1 : 0, ghost: null,
           from, passed: 0, behind: null, to: null, target: 0, sheet: opened, opened};
  document.body.classList.add('swiping');
}

// The space follows |dx|; the neighbour on that side comes in beside it.
function setSwipe(dx: number) {
  if (!swipe || swipe.target) {
    return;
  }
  const w = window.innerWidth;
  if (swipe.opened) {
    // The sheet going back left, the space coming in from the right; past
    // the sheet's own place it gives a little, as at the last space.
    swipe.dx = dx < 0 ? Math.max(0, w + dx) : w + dx * SWIPE_RESIST;
    placeSwipe(swipe.dx);
    return;
  }
  const side = dx < 0 ? 1 : -1;
  // A drag goes on past the neighbour, a space for each width (LOAF-607). A
  // touchpad's swipe never gets that far: it switches on the way.
  const passed = Math.min(Math.floor(Math.abs(dx) / w), spacesOn(side));
  const neighbour = spaceAt(side * (passed + 1));
  // Left of the first space, the downloads sheet; not for a drag that came
  // from another space.
  const sheet = !neighbour && side === -1 && !passed;
  if (!neighbour && !sheet) {
    dx = -side * (passed * w + (Math.abs(dx) - passed * w) * SWIPE_RESIST);
  }
  if (side !== swipe.side || passed !== swipe.passed) {
    const had = new Map<number, HTMLElement>();
    if (swipe.behind) {
      had.set(swipe.from.id, swipe.behind);
    }
    if (swipe.ghost && swipe.to) {
      had.set(swipe.to.id, swipe.ghost);
    }
    const picture = (s: Space): HTMLElement => {
      let p = had.get(s.id);
      had.delete(s.id);
      if (!p) {
        p = stillSpace(s);
        document.body.appendChild(p);
        markScrolls(p.querySelector('.lists')!);
      }
      return p;
    };
    swipe.from = spaceAt(side * passed) || swipe.from;
    swipe.behind = passed ? picture(swipe.from) : null;
    swipe.ghost = neighbour ? picture(neighbour) : null;
    had.forEach(p => p.remove());
    fitNames();
    swipe.passed = passed;
    if (swipe.sheet && !sheet) {
      hideDownloadsSheet();
    } else if (sheet && !swipe.sheet) {
      showDownloadsSheet();
    }
    swipe.sheet = sheet;
    swipe.side = side;
    swipe.to = neighbour;
  }
  if (sheet) {
    dx = Math.min(dx, w);
  }
  swipe.dx = dx;
  placeSwipe(dx);
}

// Where the lists are, and the colours for how far along it is: the window's
// (a gradient's two ends each blend; a solid space is a gradient from its
// colour to itself), and this page's own -- the top bar, search bar and
// footer -- whose text turns to the incoming space's past halfway.
function placeSwipe(dx: number) {
  if (!swipe) {
    return;
  }
  document.body.style.setProperty('--swipe-x', `${dx}px`);
  const w = window.innerWidth;
  if (swipe.sheet) {
    dlSheet.style.transform = `translateX(${dx - w}px)`;
  }
  // The sheet covers the favourites too: they slide with the space.
  document.body.classList.toggle('sheet-swipe', swipe.sheet);
  if (swipe.ghost) {
    swipe.ghost.style.transform = `translateX(${dx + swipe.side * (swipe.passed + 1) * w}px)`;
  }
  if (swipe.behind) {
    swipe.behind.style.transform = `translateX(${dx + swipe.side * swipe.passed * w}px)`;
  }
  // How far from the space it's at to the next.
  const t = Math.min(1, Math.max(0, Math.abs(dx) / w - swipe.passed));
  // The footer's drop, along with it (LOAF-350): to the next space's icon,
  // to Downloads left of the first space, or back from Downloads.
  const here = windowSpace ? '' : `space:${swipe.from.id}`;
  if (swipe.opened) {
    swipeDrop('dl', here, 1 - dx / w);
  } else if (swipe.sheet) {
    swipeDrop(here, 'dl', dx / w);
  } else if (swipe.to) {
    swipeDrop(here, `space:${swipe.to.id}`, t);
  } else {
    clearSwipeDrop();
  }
  const a = swipe.from, b = swipe.to || (swipe.passed ? a : null);
  if (!b) {
    return;
  }
  // The space the page is still in: its theme's accent stays till the switch.
  const own = activeSpace() || a;
  const gradient = !!(a.color2 || b.color2);
  const c1 = mixHexAt(a.color, b.color, t);
  const c2 = gradient ? mixHexAt(a.color2 || a.color, b.color2 || b.color, t) : '';
  const root = document.documentElement.style;
  // Each end's text from its own colours, as a click's blend (LOAF-483).
  const near = t < 0.5 ? a : b, text = settledText(near.color, near.text, near.color2);
  for (const [name, value] of [...accentVars(c1, text, c2), ...wornAccents(own.color, own.text, own.color2)]) {
    root.setProperty(name, value);
  }
  if (document.documentElement.classList.contains('peek')) {
    root.setProperty('--peek-bg', windowPaint(c1, c2, windowPattern(a.text, b.text, t)));
  }
  // The window's preview is in a theme's look only while the colours are its
  // own: a blend of two is neither's, and has no line round the page.
  const whole = themeOf(text) && near.color === c1 && near.color2 === c2;
  pendingPreview = [c1, c2, whole ? text : '',
                    spacePattern(a.text) || spacePattern(b.text) ? {from: a.text, to: b.text, at: t} : null];
  if (!previewFrame) {
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      if (pendingPreview) {
        handler.previewSpaceColor(...pendingPreview);
        pendingPreview = null;
      }
    });
  }
}

// Moves the lists -- and with them the colours -- to |to| over the settle,
// then |done|.
function settleSwipe(to: number, done: () => void) {
  const s = swipe;
  if (!s) {
    return;
  }
  cancelAnimationFrame(swipeFrame);
  const start = s.dx, t0 = performance.now();
  // Reduce motion (LOAF-328): no slide. There at once, the space's area --
  // or the Downloads sheet -- fading in over the reduced time, as the rest
  // of the reduced motion is a short fade (2026-10-22).
  if (reducedMotion() && motionOn()) {
    s.dx = to;
    placeSwipe(to);
    done();
    if (Math.abs(to - start) > 1) {
      for (const el of document.querySelectorAll<HTMLElement>(
               'body > :is(.space-head, .lists), .dl-sheet:not([hidden])')) {
        void motion(el, [{opacity: 0}, {opacity: 1}], MOTION_REDUCED);
      }
    }
    return;
  }
  const step = (now: number) => {
    if (swipe !== s) {
      return;
    }
    // Not below 0: a frame's time can be from before the event that
    // settled it, and the space jumped back a third of the way (LOAF-500).
    const k = Math.min(1, Math.max(0, now - t0) / SWIPE_MS);
    const eased = 1 - Math.pow(1 - k, 3);
    s.dx = start + (to - start) * eased;
    placeSwipe(s.dx);
    if (k < 1) {
      swipeFrame = requestAnimationFrame(step);
    } else {
      done();
    }
  };
  swipeFrame = requestAnimationFrame(step);
}

// Let go: on to the neighbour, or back. |velocity| in px/ms, + to the right.
function finishSwipe(velocity: number) {
  if (!swipe || swipe.target) {
    return;
  }
  const w = window.innerWidth;
  if (swipe.sheet) {
    // Open past a third of the way, shut past a third back, or a flick.
    const flick = Math.abs(velocity) > SWIPE_FLICK ? Math.sign(velocity) : 0;
    settleDownloads(swipe.opened ? !(swipe.dx < w * 2 / 3 || flick < 0)
                                 : swipe.dx > w / 3 || flick > 0);
    return;
  }
  const {side, passed} = swipe, neighbour = spaceAt(side * (passed + 1));
  const flick = Math.abs(velocity) > SWIPE_FLICK ? Math.sign(velocity) : 0;
  if (passed) {
    // The nearest, or where a flick sends it.
    const on = neighbour && (flick ? flick === -side : Math.abs(swipe.dx) > (passed + .5) * w);
    commitSwipe(on ? neighbour : swipe.from, on ? passed + 1 : passed);
    return;
  }
  if (neighbour && (Math.abs(swipe.dx) > w / 3 || flick === -side)) {
    commitSwipe(neighbour);
    return;
  }
  const s = swipe;
  settleSwipe(0, () => {
    if (swipe === s) {
      endSwipe();
    }
  });
}

// The neighbour, or one |widths| on, slides the rest of the way in -- the
// window is its colour by then -- and then the switch: the picture stays until
// the space it shows is really on screen. The ones gone past are never
// switched to, so nothing in them loads.
function commitSwipe(neighbour: Space, widths = 1) {
  if (!swipe) {
    return;
  }
  swipe.target = neighbour.id;
  const s = swipe;
  settleSwipe(-swipe.side * widths * window.innerWidth, () => {
    handler.switchSpace(neighbour.id);
    // In case the switch never lands (the space went meanwhile).
    swipeEnd = setTimeout(() => {
      if (swipe === s) {
        endSwipe();
      }
    }, 1000);
  });
}

// Over: the window's colour is the space's own again -- the same colour, if
// it switched -- and this page's too.
function endSwipe() {
  clearTimeout(swipeEnd);
  cancelAnimationFrame(swipeFrame);
  cancelAnimationFrame(previewFrame);
  previewFrame = 0;
  pendingPreview = null;
  const blended = !!swipe?.to || !!swipe?.passed;
  swipe?.ghost?.remove();
  swipe?.behind?.remove();
  if (swipe?.sheet) {
    dlSheet.style.transform = '';
    if (!dlOpen) {
      hideDownloadsSheet();
    }
  }
  swipe = null;
  clearSwipeDrop();
  document.body.classList.remove('swiping', 'sheet-swipe');
  document.body.style.removeProperty('--swipe-x');
  if (blended) {
    handler.endSpacePreview();
    restoreAccent();
    if (document.documentElement.classList.contains('peek')) {
      document.documentElement.style.setProperty('--peek-bg', peekBackground());
    }
  }
  if (wheelAhead) {
    requestAnimationFrame(swipeAhead);
  }
}

// From onSpacesChanged: the switch a swipe asked for has landed and render()
// drew that space, so the picture can go -- a frame later, once the window
// behind has its new colour too. Anything else changing mid-swipe (a switch
// from elsewhere) calls it off.
function swipeSpacesChanged() {
  if (!swipe || swipe.target === -1) {
    return;  // the downloads sheet settling: not a switch
  }
  if (!swipe.target) {
    endSwipe();
    return;
  }
  if (activeSpaceId === swipe.target) {
    const s = swipe;
    clearTimeout(swipeEnd);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (swipe === s) {
        endSwipe();
      }
    }));
  }
}

// Captured: a press outside an open menu closes it (below the capture), and
// that same press must not become a swipe.
document.addEventListener('pointerdown', e => {
  const t = e.target as HTMLElement;
  swipeClickGuard = false;
  if (e.button !== 0 || swipe || swipeBlocked() || !swipeGrabbable(t)) {
    return;
  }
  const x0 = e.clientX, y0 = e.clientY;
  let active = false;
  let lastX = x0, lastT = e.timeStamp, velocity = 0;
  // At the window's left edge the pointer can't go on, and the sidebar is only
  // a space wide. Held there it goes on by itself, a space a hold, as a tab
  // dragged there does (LOAF-607): |carried| is how far that took it.
  let atX = x0, carried = 0, holdTimer = 0, holdFrame = 0;
  const holdOn = () => {
    const held = active && !!swipe && !swipe.target && !swipe.opened &&
        swipe.side > 0 && !!swipe.to && atX <= SWIPE_EDGE_PX && atX > -SWIPE_EDGE_OUT;
    if (!held) {
      clearTimeout(holdTimer);
      holdTimer = 0;
    } else if (!holdTimer && !holdFrame) {
      holdTimer = setTimeout(goOn, HOP_HOLD_MS);
    }
  };
  const goOn = () => {
    holdTimer = 0;
    if (!swipe || swipe.target) {
      return;
    }
    const w = window.innerWidth;
    const to = Math.min(Math.round(-swipe.dx / w) + 1, spacesOn(1));
    const start = carried, by = -to * w - (atX - x0) - start, t0 = performance.now();
    const step = (now: number) => {
      const k = reducedMotion() ? 1 : Math.min(1, Math.max(0, now - t0) / SWIPE_MS);
      carried = start + by * (1 - Math.pow(1 - k, 3));
      setSwipe(atX - x0 + carried);
      holdFrame = k < 1 ? requestAnimationFrame(step) : 0;
      if (!holdFrame) {
        holdOn();
      }
    };
    holdFrame = requestAnimationFrame(step);
  };
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!active) {
      if (Math.abs(dy) > SWIPE_START_PX && Math.abs(dy) > Math.abs(dx)) {
        stop();  // up or down: not a swipe
        return;
      }
      if (Math.abs(dx) < SWIPE_START_PX || swipeBlocked()) {
        return;
      }
      active = true;
      swipeClickGuard = true;
      t.setPointerCapture(e.pointerId);
      beginSwipe();
    }
    const dt = ev.timeStamp - lastT;
    if (dt > 0) {
      velocity = 0.7 * ((ev.clientX - lastX) / dt) + 0.3 * velocity;
    }
    lastX = atX = ev.clientX;
    lastT = ev.timeStamp;
    setSwipe(dx + carried);
    holdOn();
  };
  const up = (ev: PointerEvent) => {
    stop();
    if (active) {
      finishSwipe(ev.timeStamp - lastT > SWIPE_REST_MS ? 0 : velocity);
      // The click this release makes isn't one (a download's row opens it).
      setTimeout(() => swipeClickGuard = false);
    }
  };
  const cancel = () => {
    stop();
    if (active) {
      finishSwipe(0);
    }
  };
  const stop = () => {
    clearTimeout(holdTimer);
    cancelAnimationFrame(holdFrame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}, true);

// A touchpad's two-finger swipe arrives as sideways wheel events. It follows
// the fingers until past the threshold, then switches at once; the momentum
// that keeps coming after is swallowed, so one swipe is one space.
//
// Where the events land decides only whether a swipe starts (LOAF-492). The
// pointer stays put while the space slides away under it, and Blink picks a
// new target for each event once one is cancelled: past the lists' edge they
// reach the body. Counted only on the lists, a swipe from near the sidebar's
// right edge stalled there and sprang back, again and again, and the
// momentum after a switch, beside the lists, let the lock lapse and started
// a second swipe -- two spaces, or the downloads sheet.
//
// The lock lasts until the momentum stops, as a wheel event can't say which
// it is -- or until the browser says new fingers came down (LOAF-500), as it
// can tell: Windows' glide goes on for a long time, and a second swipe made
// while it ran was swallowed with it. Fresh, a swipe's events no longer keep
// the lock going; the next switch locks again.
//
// It says when the fingers are lifted into a glide, too. The glide can carry
// a swipe over the threshold for as long as a pause would end it, no longer:
// past the last space it pushed on for two seconds, and the next swipe back
// was spent undoing it. What's left of a glide starts nothing.
let wheelX = 0;
let wheelIdle = 0;
let wheelLockedUntil = 0;
let wheelFresh = false;
let wheelGlide = false;
let wheelLast = 0;
// How far new fingers have gone while the last switch was still landing.
let wheelAhead = 0;
// Short of a switch, or at an end. A glide is over with it: what is left of one
// held the space where it was, off its place (LOAF-605), or was counted as a
// swipe of its own once Downloads had settled, twice over (LOAF-606). Only new
// fingers take hold again.
function endWheelSwipe() {
  if (wheelGlide) {
    wheelFresh = false;
    wheelLockedUntil = performance.now() + WHEEL_LOCK_MS;
  }
  finishSwipe(0);
}
callbackRouter.onFingersDown.addListener(() => {
  wheelLockedUntil = 0;
  if (!swipe?.target) {
    wheelAhead = 0;
  }
  wheelFresh = true;
  wheelGlide = false;
  if (swipe && !swipe.target) {
    // On from where the last one is, on its way back.
    cancelAnimationFrame(swipeFrame);
    clearTimeout(wheelIdle);
    wheelX = swipe.opened ? swipe.dx - window.innerWidth : swipe.dx;
    wheelIdle = setTimeout(endWheelSwipe, WHEEL_IDLE_MS);
  }
});
callbackRouter.onFingersUp.addListener(() => {
  wheelGlide = true;
  wheelLast = performance.now();
  if (swipe && !swipe.target) {
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(endWheelSwipe, WHEEL_IDLE_MS);
  }
});
// Past the threshold a touchpad's swipe switches at once, and locks.
function swipeCrossed(): boolean {
  if (!swipe || swipe.target) {
    return false;
  }
  const w = window.innerWidth;
  // The downloads sheet: open or shut past a third of the way.
  const open = swipe.opened ? swipe.dx > w * 2 / 3 : swipe.dx > w / 3;
  const neighbour = swipe.sheet ? null : spaceAt(swipe.side);
  if (swipe.sheet ? open === swipe.opened : !neighbour || Math.abs(swipe.dx) <= w / 3) {
    return false;
  }
  clearTimeout(wheelIdle);
  wheelFresh = false;
  wheelLockedUntil = performance.now() + WHEEL_LOCK_MS;
  if (neighbour) {
    commitSwipe(neighbour);
  } else {
    settleDownloads(open);
  }
  return true;
}

// A swipe made whole while the last one's switch was landing: its turn now.
function swipeAhead() {
  const most = window.innerWidth / 3 + 1;
  if (Math.abs(wheelAhead) < most || swipe || swipeBlocked()) {
    return;
  }
  wheelX = Math.sign(wheelAhead) * most;
  wheelAhead = 0;
  beginSwipe();
  setSwipe(wheelX);
  if (!swipeCrossed()) {
    endWheelSwipe();
  }
}
document.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) {
    return;  // up and down scroll the list
  }
  const now = performance.now();
  if (now - wheelLast > WHEEL_GLIDE_GAP_MS) {
    wheelGlide = false;
  }
  wheelLast = now;
  if (now < wheelLockedUntil || swipe?.target) {
    e.preventDefault();
    if (!wheelFresh) {
      wheelLockedUntil = now + WHEEL_LOCK_MS;
    } else if (swipe) {
      wheelAhead -= e.deltaX;
    }
    return;
  }
  if (!swipe && !(e.target as HTMLElement).closest('.space-head, .lists, .dl-sheet')) {
    return;  // the footer's dots scroll sideways
  }
  e.preventDefault();
  if (!swipe) {
    if (wheelGlide || swipeBlocked()) {
      return;
    }
    wheelX = 0;
    beginSwipe();
    wheelX = wheelAhead;
    wheelAhead = 0;
  }
  // Fingers moving left scroll right (deltaX > 0): on to the next space.
  // No further than the threshold, where it switches: one event can carry
  // several widths, and the space flew past and came back, the footer's drop
  // there before it (LOAF-500). Past the last space it gives a little.
  const w = window.innerWidth;
  cancelAnimationFrame(swipeFrame);  // still on its way back: the fingers have it
  wheelX -= e.deltaX;
  const gives = !!swipe && (swipe.opened ? wheelX > 0 : wheelX < 0 && !spaceAt(1));
  const most = gives ? w : w / 3 + 1;
  wheelX = Math.max(-most, Math.min(most, wheelX));
  setSwipe(wheelX);
  if (swipeCrossed()) {
    return;
  }
  if (!wheelGlide) {
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(endWheelSwipe, WHEEL_IDLE_MS);
  }
}, {passive: false});

// ---------------------------------------------------------------------------
// Downloads (LOAF-83): a sheet like one more space, left of the first
// (2026-09-29) -- swiped to past the first space, or opened from the footer's
// button from any space, which slides it in the same way. In the colours of
// the space it came from. Every download is listed, newest first, under its
// day. A download starting doesn't open it: a card above the footer says how
// far it is (LOAF-666), and the button has a dot once it's done, until the
// sheet is opened.
// ---------------------------------------------------------------------------
const dlSheet = document.querySelector<HTMLElement>('#dl-sheet')!;
const dlList = document.querySelector<HTMLElement>('#dl-list')!;
const dlEmpty = document.querySelector<HTMLElement>('#dl-empty')!;
const dlButton = document.querySelector<HTMLButtonElement>('#downloads')!;
const dlBack = document.querySelector<HTMLButtonElement>('#dl-back')!;

let dlOpen = false;
let downloads: Download[] = [];  // newest first
// A row per download, kept while it's listed; its listeners read |d|.
const dlRows = new Map<number, {d: Download, row: HTMLElement}>();
// Finished since the sheet was last looked at: the button's dot.
const dlUnseen = new Set<number>();
let dlStale = true;              // changed while the sheet was hidden
let dlOrder = '';                // the list's rows and days, as drawn

function running(d: Download): boolean {
  return d.state === DownloadState.kInProgress || d.state === DownloadState.kPaused;
}

callbackRouter.onDownloadsChanged.addListener((changed: Download[], removed: number[], full: boolean) => {
  const before = new Map(downloads.map(d => [d.id, d]));
  if (full) {
    downloads = changed.slice();
  } else {
    const gone = new Set(removed);
    const now = new Map(changed.map(d => [d.id, d]));
    downloads = downloads.filter(d => !gone.has(d.id)).map(d => now.get(d.id) ?? d);
    downloads.push(...changed.filter(d => !before.has(d.id)));
    downloads.sort((a, b) => b.startTime - a.startTime);
    for (const id of removed) {
      dlUnseen.delete(id);
    }
    // Finished while the sheet was shut: one seen running, or new and just
    // started -- not one from the history, loading.
    if (!dlOpen) {
      for (const d of changed) {
        const was = before.get(d.id);
        if (d.state === DownloadState.kComplete &&
            (was ? was.state !== DownloadState.kComplete :
                   Date.now() - d.startTime < 60_000)) {
          dlUnseen.add(d.id);
        }
      }
    }
  }
  updateDownloadsButton();
  renderDownloads();
});

// What the running downloads have of their size between them.
function dlProgress(live: Download[]) {
  const going = live.filter(d => d.state === DownloadState.kInProgress);
  let received = 0, total = 0;
  for (const d of live) {
    received += d.received;
    total += Math.max(0, d.total);
  }
  const unknown = live.some(d => d.total <= 0);
  return {
    received, total, unknown,
    paused: live.length > 0 && going.length === 0,
    pct: unknown || total <= 0 ? 0 : Math.min(100, 100 * received / total),
    // The last to finish, -1 while one of them can't say.
    left: going.some(d => d.timeLeft < 0) ? -1 : Math.max(-1, ...going.map(d => d.timeLeft)),
  };
}

function updateDownloadsButton() {
  const live = downloads.filter(running);
  const {unknown, pct} = dlProgress(live);
  dlButton.classList.toggle('running', live.length > 0);
  dlButton.classList.toggle('unseen', dlUnseen.size > 0);
  dlButton.classList.toggle('open', dlOpen);
  const what = live.length === 1 ? live[0]!.name : `${live.length} files`;
  dlButton.title = !live.length ? 'Downloads' :
      unknown ? `Downloading ${what}` : `Downloading ${what}: ${Math.floor(pct)}%`;
  updateDownloadCard();
}

// The card above the footer (LOAF-666, the mockup of 2026-12-28): what is
// downloading, how much of it and how long still, a line filling along its
// foot; several share it. One over within a second never shows it. What was on
// it says for a few seconds how it ended. Not while the sheet is open, which
// lists it all.
const DL_CARD_AFTER = 1000;
const DL_CARD_STAYS = 6000;
const dlCard = document.querySelector<HTMLElement>('#dl-card')!;
// The downloads it is about: running for long enough, or just over.
let dlCarded = new Set<number>();
let dlCardTimer = 0;   // until the next one has run for long enough
let dlCardEnd = 0;     // until what is over goes
let dlCardKey = '';    // its icon and buttons, as drawn
let dlAskSince = 0;    // since when what it asks has been on screen
// A page can start a download just as one clicks, or bring the hidden sidebar
// out under the pointer: a press this soon after it came isn't an answer.
const DL_ASK_SETTLES = 700;

// Those waiting for Keep or Delete (LOAF-671).
function dlAsks(): Download[] {
  return downloads.filter(d => d.state === DownloadState.kDangerous);
}

// The card is asking now.
function dlAsking(): boolean {
  return !dlCard.hidden && dlCard.classList.contains('ask');
}

// A long name keeps its end, which says what kind of file it is.
function shortName(name: string): string {
  const chars = [...name];
  return chars.length > 44 ? `${chars.slice(0, 22).join('')}…${chars.slice(-20).join('')}` : name;
}

// A program asks before it is kept (LOAF-671, the mockup of 2026-12-29): on
// the same card, until it's answered. Several share it and are looked at in
// the sheet.
function showDownloadAsk(asks: Download[]) {
  clearTimeout(dlCardEnd);
  dlCardEnd = 0;
  const one = asks.length === 1 ? asks[0]! : null;
  const programs = asks.every(d => d.program);
  const sites = [...new Set(asks.map(d => d.site))];
  let title: string, sub: string;
  if (one) {
    title = `Keep ${shortName(one.name)}?`;
    const what = dlStatus(one);
    sub = one.insecure ? `${what}. Someone could have changed it on the way.` :
        one.site ? `${what}. Only keep it if you trust that site.` :
                   `${what}. Only keep it if you trust the page.`;
  } else {
    title = `Keep ${asks.length} ${programs ? 'programs' : 'files'}?`;
    sub = sites.length === 1 && sites[0] ?
        `${asks.length === 2 ? 'Both' : 'All'} from ${sites[0]}. Look at them first.` :
        'Look at them first.';
  }
  setText(dlCard.querySelector<HTMLElement>('.wn-title')!, title);
  setText(dlCard.querySelector<HTMLElement>('.wn-sub')!, sub);
  dlCard.title = one ? one.name : '';
  dlCard.setAttribute('aria-label', `${title} ${sub}`);
  dlCard.classList.remove('done', 'paused', 'unknown');
  const key = `ask:${asks.map(d => d.id).join()}`;
  if (key === dlCardKey) {
    return;
  }
  dlCardKey = key;
  dlAskSince = performance.now();
  dlCard.querySelector('.wn-ic')!.replaceChildren(lucideIcon('triangle-alert'));
  const settled = (fn: () => void) => () => {
    if (performance.now() - dlAskSince >= DL_ASK_SETTLES) {
      fn();
    }
  };
  dlCard.querySelector('.dl-card-acts')!.replaceChildren(...(one ? [
    dlAsk('Keep', settled(() => {
            // On the card a little longer, to be opened from there.
            dlCarded.add(one.id);
            dlRun(one.id, DownloadAction.kKeep);
          })),
    dlAsk('Delete', settled(() => dlRun(one.id, DownloadAction.kRemove))),
  ] : [dlAsk('Show them', () => toggleDownloads())]));
  dlCard.classList.add('ask');
  dlCard.hidden = false;
  dlCard.classList.remove('pl-enter');
  void dlCard.offsetWidth;
  dlCard.classList.add('pl-enter');
  // With the sidebar hidden, out it comes.
  reportPeekState();
  handler.peekOut();
}

function hideDownloadCard() {
  clearTimeout(dlCardEnd);
  dlCardEnd = 0;
  dlCarded.clear();
  dlCardKey = '';
  dlCard.hidden = true;
  dlCard.classList.remove('ask');
  reportPeekState();
}

// Over: a few seconds more, or for as long as the pointer is on it.
function endDownloadCard() {
  clearTimeout(dlCardEnd);
  dlCardEnd = setTimeout(() => {
    if (dlCard.matches(':hover')) {
      endDownloadCard();
    } else {
      hideDownloadCard();
    }
  }, DL_CARD_STAYS);
}

// "42 of 66 MB", the unit once where both have the same.
function fmtOf(received: number, total: number): string {
  const [n, unit] = fmtBytes(received).split(' '), all = fmtBytes(total);
  return `${all.endsWith(` ${unit}`) ? n : `${n} ${unit}`} of ${all}`;
}

function updateDownloadCard() {
  clearTimeout(dlCardTimer);
  if (dlOpen) {
    hideDownloadCard();
    return;
  }
  const asks = dlAsks();
  if (asks.length) {
    showDownloadAsk(asks);
    return;
  }
  if (dlCard.classList.contains('ask')) {
    // Answered: what follows draws it anew, and the sidebar may go again.
    dlCard.classList.remove('ask');
    reportPeekState();
  }
  const now = Date.now();
  const live = downloads.filter(running);
  const ready = live.filter(d => dlCarded.has(d.id) || now - d.startTime >= DL_CARD_AFTER);
  if (ready.length < live.length) {
    const next = Math.min(...live.filter(d => !ready.includes(d))
                              .map(d => DL_CARD_AFTER - (now - d.startTime)));
    dlCardTimer = setTimeout(updateDownloadCard, Math.min(DL_CARD_AFTER, Math.max(50, next)));
  }
  let shown = ready;
  if (ready.length) {
    clearTimeout(dlCardEnd);
    dlCardEnd = 0;
    dlCarded = new Set(ready.map(d => d.id));
  } else {
    // Cancelled or taken off the list, it has nothing left to say.
    shown = downloads.filter(d => dlCarded.has(d.id) && d.state !== DownloadState.kCancelled);
    if (!shown.length) {
      hideDownloadCard();
      return;
    }
    if (!dlCardEnd) {
      endDownloadCard();
    }
  }
  const one = shown.length === 1 ? shown[0]! : null;
  const over = !ready.length;
  const done = over && shown.every(d => d.state === DownloadState.kComplete);
  const {received, total, unknown, paused, pct, left} = dlProgress(shown);
  const title = one ? one.name : `${shown.length} downloads`;
  let sub: string;
  if (done) {
    sub = 'Downloaded';
  } else if (over) {
    sub = one ? dlStatus(one) : 'Not all of them finished';
  } else if (!paused && !received) {
    sub = 'Starting…';
  } else {
    const size = unknown ? fmtBytes(received) : fmtOf(received, total);
    sub = paused ? `Paused · ${size}` : !unknown && left >= 0 ? `${size} · ${fmtLeft(left)} left` : size;
  }
  setText(dlCard.querySelector<HTMLElement>('.wn-title')!, title);
  setText(dlCard.querySelector<HTMLElement>('.wn-sub')!, sub);
  dlCard.title = one ? one.name : '';
  dlCard.setAttribute('aria-label', `${title}. ${sub}`);
  dlCard.classList.toggle('done', done);
  dlCard.classList.toggle('paused', !over && paused);
  dlCard.classList.toggle('unknown', !over && !paused && unknown);
  dlCard.style.setProperty('--dl-p', over ? '0%' : `${pct.toFixed(1)}%`);
  // The buttons change with the state only, so a hovered one stays put.
  const key = `${one?.id ?? ''}:${over}:${done}:${paused}`;
  if (key !== dlCardKey) {
    dlCardKey = key;
    dlCard.querySelector('.wn-ic')!.replaceChildren(
        lucideIcon(done ? 'check' : over ? 'triangle-alert' : 'arrow-down-to-line'));
    const acts: HTMLElement[] = !one ? [] : !over ? dlActions(one) :
        done ? [dlAsk('Open', () => {
                 dlRun(one.id, DownloadAction.kOpen);
                 dlUnseen.delete(one.id);
                 hideDownloadCard();
                 updateDownloadsButton();
               })] : [];
    dlCard.querySelector('.dl-card-acts')!.replaceChildren(...acts);
  }
  if (dlCard.hidden) {
    dlCard.hidden = false;
    dlCard.classList.remove('pl-enter');
    void dlCard.offsetWidth;
    dlCard.classList.add('pl-enter');
  }
}

dlCard.addEventListener('click', e => {
  if (!swipeClickGuard && !(e.target as Element).closest('button')) {
    toggleDownloads();
  }
});
dlCard.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && !(e.target as Element).closest('button')) {
    e.preventDefault();
    toggleDownloads();
  }
});

function fmtBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${i === 0 ? n : n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

function fmtLeft(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 60) {
    return `${s} s`;
  }
  if (s < 3600) {
    return `${Math.round(s / 60)} min`;
  }
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

function dlHost(d: Download): string {
  try {
    return new URL(d.url).hostname;
  } catch {
    return '';
  }
}

// "Today", "Yesterday", or the day itself, the year only when not this one.
function dayLabel(t: number): string {
  const when = new Date(t), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(when)) / 86_400_000);
  if (days <= 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  return when.toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
    ...(when.getFullYear() !== now.getFullYear() ? {year: 'numeric'} : {}),
  });
}

function dlStatus(d: Download): string {
  const size = d.total > 0 ? `${fmtBytes(d.received)} of ${fmtBytes(d.total)}` :
                             fmtBytes(d.received);
  const from = dlHost(d);
  switch (d.state) {
    case DownloadState.kInProgress: {
      if (!d.received && !d.speed) {
        return 'Starting…';
      }
      const parts = [size];
      if (d.speed > 0) {
        parts.push(`${fmtBytes(d.speed)}/s`);
      }
      if (d.timeLeft >= 0) {
        parts.push(`${fmtLeft(d.timeLeft)} left`);
      }
      return parts.join(' · ');
    }
    case DownloadState.kPaused:
      return `Paused · ${size}`;
    case DownloadState.kComplete:
      return [fmtBytes(d.total > 0 ? d.total : d.received), from].filter(Boolean).join(' · ');
    case DownloadState.kFileGone:
      return 'Moved or deleted';
    case DownloadState.kMoved:
      return 'Moved';
    case DownloadState.kCancelled:
      return ['Cancelled', from].filter(Boolean).join(' · ');
    case DownloadState.kInterrupted:
      return d.failure || 'Failed';
    case DownloadState.kDangerous: {
      const what = d.program ? 'A program' : 'A file';
      return [d.site ? `${what} from ${d.site}` : `${what} this page made`,
              d.insecure ? 'sent without encryption' : ''].filter(Boolean).join(', ');
    }
  }
}

function dlButtonEl(name: string, title: string, fn: () => void): HTMLElement {
  const b = document.createElement('button');
  b.className = 'x';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.appendChild(icon(name));
  b.addEventListener('click', e => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function dlAsk(label: string, fn: () => void): HTMLElement {
  const b = document.createElement('button');
  b.className = 'dl-ask';
  b.textContent = label;
  b.addEventListener('click', e => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function dlRun(id: number, action: DownloadAction) {
  handler.runDownloadAction(id, action);
}

// The buttons for a download in |state|.
function dlActions(d: Download): HTMLElement[] {
  const id = d.id;
  const remove = () => dlButtonEl('x', 'Remove from the list', () => dlRun(id, DownloadAction.kRemove));
  switch (d.state) {
    case DownloadState.kInProgress:
      return [dlButtonEl('pause', 'Pause', () => dlRun(id, DownloadAction.kPause)),
              dlButtonEl('x', 'Cancel', () => dlRun(id, DownloadAction.kCancel))];
    case DownloadState.kPaused:
      return [dlButtonEl('play', 'Resume', () => dlRun(id, DownloadAction.kResume)),
              dlButtonEl('x', 'Cancel', () => dlRun(id, DownloadAction.kCancel))];
    case DownloadState.kComplete:
      return [dlButtonEl('folder', 'Show in folder', () => dlRun(id, DownloadAction.kShowInFolder)),
              remove()];
    case DownloadState.kCancelled:
      return [dlButtonEl('retry', 'Retry', () => dlRun(id, DownloadAction.kRetry)), remove()];
    case DownloadState.kInterrupted:
      return [d.resumable ? dlButtonEl('play', 'Resume', () => dlRun(id, DownloadAction.kResume)) :
                            dlButtonEl('retry', 'Retry', () => dlRun(id, DownloadAction.kRetry)),
              remove()];
    case DownloadState.kDangerous:
      return [dlAsk('Keep', () => dlRun(id, DownloadAction.kKeep)),
              dlAsk('Delete', () => dlRun(id, DownloadAction.kRemove))];
    default:
      return [remove()];
  }
}

function dlMenu(d: Download): MenuItem[] {
  const id = d.id;
  const items: MenuItem[] = [];
  if (d.state === DownloadState.kComplete) {
    items.push({label: 'Open', fn: () => dlRun(id, DownloadAction.kOpen)},
               {label: 'Show in folder', fn: () => dlRun(id, DownloadAction.kShowInFolder)});
  } else if (d.state === DownloadState.kInProgress) {
    items.push({label: 'Open when done', fn: () => dlRun(id, DownloadAction.kOpen)},
               {label: 'Pause', fn: () => dlRun(id, DownloadAction.kPause)},
               {label: 'Cancel', fn: () => dlRun(id, DownloadAction.kCancel)});
  } else if (d.state === DownloadState.kPaused) {
    items.push({label: 'Resume', fn: () => dlRun(id, DownloadAction.kResume)},
               {label: 'Cancel', fn: () => dlRun(id, DownloadAction.kCancel)});
  } else if (d.state === DownloadState.kCancelled ||
             d.state === DownloadState.kInterrupted) {
    items.push({label: 'Retry', fn: () => dlRun(id, DownloadAction.kRetry)});
  }
  if (!running(d)) {
    items.push({label: d.state === DownloadState.kDangerous ? 'Delete' : 'Remove from the list',
                fn: () => dlRun(id, DownloadAction.kRemove)});
  }
  return items;
}

function makeDownloadRow(id: number): HTMLElement {
  const row = document.createElement('div');
  row.className = 'dl';
  row.dataset['id'] = String(id);
  const fi = document.createElement('span');
  fi.className = 'fi';
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  // No icon for the file's type: a plain page.
  img.addEventListener('error', () => {
    img.hidden = true;
    if (!fi.querySelector('svg')) {
      fi.appendChild(icon('file'));
    }
  });
  fi.appendChild(img);
  const text = document.createElement('div');
  text.className = 'dl-text';
  const name = document.createElement('span');
  name.className = 'dl-name';
  const status = document.createElement('span');
  status.className = 'dl-status';
  const bar = document.createElement('div');
  bar.className = 'dl-bar';
  bar.appendChild(document.createElement('span'));
  text.append(name, status, bar);
  const acts = document.createElement('div');
  acts.className = 'dl-acts';
  row.append(fi, text, acts);
  const current = () => dlRows.get(id)?.d;
  row.addEventListener('click', e => {
    const d = current();
    if (swipeClickGuard || !d || (e.target as HTMLElement).closest('button')) {
      return;
    }
    if (d.state === DownloadState.kComplete) {
      dlRun(id, DownloadAction.kOpen);
    }
  });
  // Its file dragged out, to a folder, the desktop or a page (LOAF-314): the
  // browser's own drag, the file's, not the page's of the row.
  row.addEventListener('dragstart', e => {
    e.preventDefault();
    if (current()?.state === DownloadState.kComplete) {
      handler.dragDownload(id);
    }
  });
  row.addEventListener('contextmenu', e => {
    e.preventDefault();
    const d = current();
    const items = d ? dlMenu(d) : [];
    if (items.length) {
      openMenu(items, e.clientX, e.clientY);
    }
  });
  return row;
}

function updateDownloadRow(row: HTMLElement, d: Download) {
  const img = row.querySelector<HTMLImageElement>('.fi img')!;
  const asks = d.state === DownloadState.kDangerous;
  if (asks !== row.classList.contains('ask')) {
    row.classList.toggle('ask', asks);
    row.dataset['path'] = '';
  }
  if (asks) {
    img.hidden = true;
    if (!row.querySelector('.fi svg')) {
      row.querySelector('.fi')!.append(lucideIcon('triangle-alert'));
    }
  } else if (row.dataset['path'] !== d.path) {
    row.dataset['path'] = d.path;
    img.hidden = false;
    row.querySelector('.fi svg')?.remove();
    img.src = `chrome://fileicon/?path=${encodeURIComponent(d.path)}&scale=${window.devicePixelRatio}x`;
  }
  row.querySelector('.dl-name')!.textContent = d.name;
  row.querySelector('.dl-name')!.setAttribute('title', d.name);
  row.querySelector('.dl-status')!.textContent = dlStatus(d);
  row.classList.toggle('paused', d.state === DownloadState.kPaused);
  row.classList.toggle('gone', d.state === DownloadState.kFileGone);
  row.classList.toggle('moved', d.state === DownloadState.kMoved);
  row.draggable = d.state === DownloadState.kComplete;
  const bar = row.querySelector<HTMLElement>('.dl-bar')!;
  bar.hidden = !running(d);
  bar.classList.toggle('unknown', running(d) && d.total <= 0);
  bar.style.setProperty('--dl-p', d.total > 0 ? `${Math.min(100, 100 * d.received / d.total)}%` : '0%');
  // The buttons change with the state only, so a hovered one stays put.
  const key = `${d.state}:${d.resumable}`;
  if (row.dataset['state'] !== key) {
    row.dataset['state'] = key;
    row.querySelector('.dl-acts')!.replaceChildren(...dlActions(d));
  }
}

// Draws the list while the sheet shows: rows updated in place, the list
// itself only rebuilt when downloads come, go or change day.
function renderDownloads() {
  if (dlSheet.hidden) {
    dlStale = true;
    return;
  }
  dlStale = false;
  dlEmpty.hidden = downloads.length > 0;
  const listed = new Set(downloads.map(d => d.id));
  for (const [id, r] of dlRows) {
    if (!listed.has(id)) {
      r.row.remove();
      dlRows.delete(id);
    }
  }
  const nodes: HTMLElement[] = [];
  const order: string[] = [];
  let day = '';
  for (const d of downloads) {
    const label = dayLabel(d.startTime);
    if (label !== day) {
      day = label;
      const head = document.createElement('div');
      head.className = 'sec';
      head.textContent = label;
      nodes.push(head);
      order.push(label);
    }
    let r = dlRows.get(d.id);
    if (!r) {
      r = {d, row: makeDownloadRow(d.id)};
      dlRows.set(d.id, r);
    }
    r.d = d;
    updateDownloadRow(r.row, d);
    nodes.push(r.row);
    order.push(String(d.id));
  }
  const drawn = order.join('\n');
  if (drawn !== dlOrder) {
    dlOrder = drawn;
    dlList.replaceChildren(...nodes);
  }
}

// Over the favourites and the space's own area, to the end of Today
// (2026-10-17: the favourites have no place above it).
function placeDownloadsSheet() {
  const favs = favsEl.getBoundingClientRect();
  dlSheet.style.top = `${favs.height > 0 ? favs.top : spaceHead.getBoundingClientRect().top - 6}px`;
  dlSheet.style.bottom = `${window.innerHeight - listsEl.getBoundingClientRect().bottom}px`;
}

function showDownloadsSheet() {
  if (!dlSheet.hidden) {
    return;
  }
  dlSheet.hidden = false;
  placeDownloadsSheet();
  dlBack.title = `Back to ${activeSpace()?.name || 'the space'}`;
  if (dlStale) {
    renderDownloads();
  }
  handler.downloadsShown();
}

function hideDownloadsSheet() {
  dlSheet.hidden = true;
  dlSheet.style.transform = '';
}

function setDownloadsOpen(open: boolean) {
  dlOpen = open;
  document.body.classList.toggle('dl-open', open);
  reportScrollbar();
  if (open) {
    showDownloadsSheet();
    dlUnseen.clear();
  } else {
    hideDownloadsSheet();
  }
  updateDownloadsButton();
  moveFootLit();
}

// The sheet slides the rest of the way open or shut, then stays.
function settleDownloads(open: boolean) {
  const s = swipe;
  if (!s) {
    return;
  }
  s.target = -1;
  settleSwipe(open ? window.innerWidth : 0, () => {
    if (swipe === s) {
      setDownloadsOpen(open);
      endSwipe();
    }
  });
}

// The footer's button, the sheet's ›, Escape, Ctrl+J: open or shut, sliding
// as a swipe would.
function toggleDownloads() {
  if (swipe || document.body.classList.contains('sheet-open')) {
    return;
  }
  closeTabMenu();
  beginSwipe();
  // (beginSwipe set it; TypeScript still has it null from the check above.)
  const s = swipe as Swipe|null;
  if (!s) {
    return;
  }
  if (!s.opened) {
    s.sheet = true;
    s.side = -1;
    showDownloadsSheet();
  }
  placeSwipe(s.dx);
  settleDownloads(!s.opened);
}

// Shut at once: another space came on screen, or the space sheet opened.
function closeDownloadsNow() {
  if (!dlOpen && !swipe?.sheet) {
    return;
  }
  setDownloadsOpen(false);
  if (swipe?.sheet) {
    endSwipe();
  }
}

dlBack.addEventListener('click', () => toggleDownloads());
// Ctrl+J and the menu's Downloads: the sheet instead of Chromium's page,
// which is left reachable by its address only (2026-09-29).
callbackRouter.toggleDownloads.addListener(() => toggleDownloads());

// The quick start's ring (LOAF-181): an outline around the part of the
// sidebar a step is about, drawn over it rather than on it, so nothing clips
// it. The pinned list is one per space panel: the one on screen.
const QUICK_START_PARTS: {[part: string]: string} = {
  spaces: '#spaces', address: '#urlchip', pins: '.pinned-list',
  player: '#players', sidebar: '#toggle-sidebar', downloads: '#downloads',
  sitecontrols: '#site-controls', menu: '#menu',
};
const quickStartRing = document.createElement('div');
quickStartRing.className = 'qs-ring';
quickStartRing.hidden = true;
document.body.appendChild(quickStartRing);
// The player's step shows a sample strip while nothing plays
// (2026-10-15), so there's something to see where the player will be; any
// other step takes it away. It does nothing when clicked.
let quickStartDemo: HTMLElement|null = null;
function showQuickStartDemo(on: boolean) {
  if (!on) {
    quickStartDemo?.remove();
    quickStartDemo = null;
    renderPlayers();
    return;
  }
  if (quickStartDemo || !playersEl.hidden) {
    return;  // already there, or something real is playing
  }
  quickStartDemo = playerTpl.content.firstElementChild!.cloneNode(true) as HTMLElement;
  quickStartDemo.classList.add('qs-demo');
  quickStartDemo.style.pointerEvents = 'none';
  quickStartDemo.querySelector('.pl-title')!.textContent = 'A song in another tab';
  quickStartDemo.querySelector('.pl-sub')!.textContent = 'Music · example.com';
  plMoreRow.after(quickStartDemo);
  playersEl.hidden = false;
}
callbackRouter.highlight.addListener((part: string) => {
  showQuickStartDemo(part === 'player');
  const selector = QUICK_START_PARTS[part];
  const target = selector ?
      Array.from(document.querySelectorAll<HTMLElement>(selector)).find(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth;
      }) :
      undefined;
  quickStartRing.hidden = !target;
  if (!target) {
    return;
  }
  const r = target.getBoundingClientRect();
  const pad = 4;
  Object.assign(quickStartRing.style, {
    left: `${r.left - pad}px`, top: `${r.top - pad}px`,
    width: `${r.width + 2 * pad}px`, height: `${Math.max(r.height, 24) + 2 * pad}px`,
  });
});
document.querySelector<HTMLElement>('#dl-clear')!.addEventListener(
    'click', () => handler.clearDownloads());
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && dlOpen && !e.defaultPrevented && !menuEl && !swipe) {
    e.preventDefault();
    toggleDownloads();
  }
});
// The space's area moves with the favourites above and the window's height.
new ResizeObserver(() => {
  if (!dlSheet.hidden) {
    placeDownloadsSheet();
  }
}).observe(listsEl);
window.addEventListener('resize', () => {
  if (!dlSheet.hidden) {
    placeDownloadsSheet();
  }
});

// ---------------------------------------------------------------------------
// What is playing (LOAF-206, LOAF-223): a strip per tab with a media session
// above the footer, newest at the bottom, each hidden on its own tab. Up to
// three show; older ones wait behind "+N more" above them, shown while it's
// hovered. At rest a strip has its sound bars and title -- a video's
// picture-in-picture button beside it, nothing for music -- and on its own
// hover the site, a scrub bar and the controls (sidebar.css). Its time moves
// on here between updates, by the rate the browser gave; a click on a strip,
// not on one of its buttons, opens its tab (from another space or window, as
// a tab row's click does). Strips are keyed by tab: one changing leaves the
// others as they are, a hovered one included.
// ---------------------------------------------------------------------------
const playersEl = document.querySelector<HTMLElement>('#players')!;
const plMoreRow = document.querySelector<HTMLButtonElement>('#pl-more-row')!;
const playerTpl = document.querySelector<HTMLTemplateElement>('#player-tpl')!;
const PLAYERS_SHOWN = 3;
const plFold = document.querySelector<HTMLButtonElement>('#pl-fold')!;
// Folded when the pins and tabs would be left fewer rows than this to show
// (LOAF-357): a row and its gap.
const PL_FOLD_ROWS = 5;
const LIST_ROW_PX = 40;
const STRIP_PX = 42;      // a strip at rest and its gap
const MORE_ROW_PX = 30;   // "+N more" and its gap
let playerOnTab = 0;      // this window's tab on screen

interface Strip {
  el: HTMLElement;
  p: MediaPlayer;
  since: number;          // performance.now() when |p| arrived
  scrubAt: number|null;   // seconds, while its scrub bar is dragged
  tick: number;
}
const strips = new Map<number, Strip>();  // by tab id
let playersOrder: number[] = [];          // tab ids, newest last

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(r).padStart(2, '0')}`;
}

function stripPart<T extends HTMLElement>(st: Strip, cls: string): T {
  return st.el.querySelector<T>(`.${cls}`)!;
}

function stripNow(st: Strip): number {
  const p = st.p;
  const moved = p.position + p.rate * (performance.now() - st.since) / 1000;
  return p.duration > 0 ? Math.min(p.duration, Math.max(0, moved)) : Math.max(0, moved);
}

function drawStripTime(st: Strip) {
  // Parked out of sight (LOAF-207): no frames for a clock no one sees; the
  // peek draws it again.
  if (!st.p.canSeek || document.documentElement.classList.contains('parked')) {
    return;
  }
  const at = st.scrubAt ?? stripNow(st);
  const pct = `${(100 * at / st.p.duration).toFixed(2)}%`;
  stripPart(st, 'pl-fill').style.width = pct;
  stripPart(st, 'pl-knob').style.left = pct;
  setText(stripPart(st, 'pl-at'), clock(at));
  setText(stripPart(st, 'pl-len'), clock(st.p.duration));
}

function drawPlayerTime() {
  strips.forEach(drawStripTime);
}

function makeStrip(tabId: number): Strip {
  const el = playerTpl.content.firstElementChild!.cloneNode(true) as HTMLElement;
  el.dataset['tab'] = String(tabId);
  el.classList.add('pl-enter');
  el.addEventListener('animationend', () => el.classList.remove('pl-enter'), {once: true});
  const st: Strip = {el, p: null as unknown as MediaPlayer, since: 0, scrubAt: null, tick: 0};
  // A click on the strip itself opens its tab; its buttons and scrub bar do
  // their own thing.
  el.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('button, .pl-bar')) {
      handler.showMediaTab(tabId);
    }
  });
  stripPart(st, 'pl-pip').addEventListener('click', () => handler.mediaAction(tabId, 'pip'));
  stripPart(st, 'pl-prev').addEventListener('click', () => handler.mediaAction(tabId, 'previous'));
  stripPart(st, 'pl-next').addEventListener('click', () => handler.mediaAction(tabId, 'next'));
  stripPart(st, 'pl-play').addEventListener('click', () => handler.mediaAction(tabId, 'playpause'));
  // The scrub bar: pressed or dragged, it follows the pointer; let go, it seeks.
  const bar = stripPart(st, 'pl-bar');
  const scrubTo = (e: PointerEvent) => {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * st.p.duration;
  };
  bar.addEventListener('pointerdown', e => {
    if (!st.p.canSeek || e.button !== 0) {
      return;
    }
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    el.classList.add('scrubbing');
    st.scrubAt = scrubTo(e);
    drawStripTime(st);
  });
  bar.addEventListener('pointermove', e => {
    if (st.scrubAt !== null) {
      st.scrubAt = scrubTo(e);
      drawStripTime(st);
    }
  });
  const endScrub = (e: PointerEvent, seek: boolean) => {
    if (st.scrubAt === null) {
      return;
    }
    const to = scrubTo(e);
    st.scrubAt = null;
    el.classList.remove('scrubbing');
    if (seek) {
      handler.mediaSeekTo(tabId, to);
      // Straight there, before the browser's word on it arrives.
      st.p = {...st.p, position: to};
      st.since = performance.now();
    }
    drawStripTime(st);
  };
  bar.addEventListener('pointerup', e => endScrub(e, true));
  bar.addEventListener('pointercancel', e => endScrub(e, false));
  return st;
}

function drawStrip(st: Strip) {
  const p = st.p;
  st.el.classList.toggle('paused', !p.playing);
  const title = stripPart(st, 'pl-title');
  setText(title, p.title);
  title.title = p.title;
  let host = '';
  try {
    host = new URL(p.url).hostname.replace(/^www\./, '');
  } catch {}
  setText(stripPart(st, 'pl-sub'), [p.artist, p.source || host].filter(Boolean).join(' · '));
  // By its place: setFavicon sets the tile's className, its pl-fav with it.
  setFavicon(st.el.querySelector<HTMLElement>('.pl-src > .fi')!, p.url, p.source || host || p.title);
  const pip = stripPart<HTMLButtonElement>(st, 'pl-pip');
  pip.hidden = !p.canPip;
  pip.classList.toggle('on', p.inPip);
  pip.title = p.inPip ? 'Back from picture in picture' : 'Picture in picture';
  pip.setAttribute('aria-label', pip.title);
  stripPart(st, 'pl-prev').hidden = !p.canPrevious;
  stripPart(st, 'pl-next').hidden = !p.canNext;
  const play = stripPart<HTMLButtonElement>(st, 'pl-play');
  play.hidden = !p.canPlayPause;
  play.title = p.playing ? 'Pause' : 'Play';
  play.setAttribute('aria-label', play.title);
  stripPart(st, 'pl-scrub').hidden = !p.canSeek;
  clearInterval(st.tick);
  drawStripTime(st);
  if (p.canSeek && p.playing) {
    st.tick = setInterval(() => drawStripTime(st), 500);
  }
}

// The stack as it stands: the strips in order, newest last, each hidden on
// its own tab, the newest three shown and the rest behind "+N more".
function renderPlayers() {
  const shown = playersOrder.filter(id => id !== playerOnTab);
  // Short of room, two or more fold into one strip (LOAF-357). By the room
  // the pins and tabs would have with them all at rest: the list and the
  // players together stay the same height as a strip opens on hover, so a
  // hovered strip never folds them away under the pointer.
  const atRest = Math.min(shown.length, PLAYERS_SHOWN) * STRIP_PX +
                 (shown.length > PLAYERS_SHOWN ? MORE_ROW_PX : 0);
  const together = listsEl.clientHeight + (playersEl.hidden ? 0 : playersEl.offsetHeight);
  const folded = shown.length >= 2 && together - atRest < PL_FOLD_ROWS * LIST_ROW_PX;
  playersEl.classList.toggle('folded', folded);
  plFold.hidden = !folded;
  if (folded) {
    const icons = plFold.querySelector<HTMLElement>('.pl-icons')!;
    icons.textContent = '';
    for (const id of shown) {
      const p = strips.get(id)!.p;
      const fi = document.createElement('span');
      let host = '';
      try {
        host = new URL(p.url).hostname.replace(/^www\./, '');
      } catch {}
      setFavicon(fi, p.url, p.source || host || p.title);
      icons.appendChild(fi);
    }
    const playing = shown.some(id => strips.get(id)!.p.playing);
    plFold.classList.toggle('paused', !playing);
    setText(plFold.querySelector<HTMLElement>('.pl-fold-t')!, `${shown.length} ${playing ? 'playing' : 'paused'}`);
    plFold.title = shown.map(id => strips.get(id)!.p.title).join('\n');
  }
  const extra = folded ? 0 : Math.max(0, shown.length - PLAYERS_SHOWN);
  let before: Element = plMoreRow;
  for (const id of playersOrder) {
    const st = strips.get(id)!;
    st.el.hidden = id === playerOnTab;
    st.el.classList.toggle('pl-extra', shown.indexOf(id) >= 0 && shown.indexOf(id) < extra);
    if (before.nextElementSibling !== st.el) {
      before.after(st.el);
    }
    before = st.el;
  }
  plMoreRow.hidden = extra === 0;
  setText(plMoreRow, `+${extra} more`);
  if (!extra && !folded) {
    playersEl.classList.remove('expanded');  // nothing left behind "+N more"
  }
  // The quick start's sample strip keeps it showing (showQuickStartDemo):
  // a tab change redrawing it took the sample away under its step.
  playersEl.hidden = shown.length === 0 && !quickStartDemo;
}

// What's new (LOAF-279): after an update, the card for a few minutes; a
// click opens the notes in the command bar's popup, the x just hides it --
// the browser recorded it as seen already.
const wnCard = document.querySelector<HTMLElement>('#wn-card')!;
let wnTimer = 0;
function hideWhatsNew() {
  wnCard.hidden = true;
  clearTimeout(wnTimer);
}
function openWhatsNew() {
  hideWhatsNew();
  handler.openWhatsNew(true);
}
callbackRouter.showWhatsNew.addListener((title: string, sub: string, seconds: number) => {
  wnCard.querySelector('.wn-title')!.textContent = title;
  wnCard.querySelector('.wn-sub')!.textContent = sub;
  wnCard.setAttribute('aria-label', `${title}. ${sub}`);
  wnCard.style.setProperty('--wn-duration', `${seconds}s`);
  // A fresh time bar: its animation starts as it's added.
  const time = wnCard.querySelector('.wn-time')!;
  time.replaceWith(time.cloneNode());
  wnCard.hidden = false;
  wnCard.classList.remove('pl-enter');
  void wnCard.offsetWidth;
  wnCard.classList.add('pl-enter');
  clearTimeout(wnTimer);
  wnTimer = setTimeout(hideWhatsNew, seconds * 1000);
});
// What its pages need from Settings starts loading (LOAF-670).
for (const near of ['pointerenter', 'focusin']) {
  wnCard.addEventListener(near, () => handler.prepareWhatsNew());
}
wnCard.addEventListener('click', e => {
  if ((e.target as Element).closest('.wn-x')) {
    hideWhatsNew();
    return;
  }
  openWhatsNew();
});
wnCard.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && !(e.target as Element).closest('.wn-x')) {
    e.preventDefault();
    openWhatsNew();
  }
});

// Loafer's own update (LOAF-498): ready, the card until a restart or its x.
// A click restarts into it, windows and tabs kept. |out| (Linux's package,
// LOAF-602): a newer version to fetch, the click opening its page on GitHub.
const upCard = document.querySelector<HTMLElement>('#up-card')!;
// |oldMonths|: this Loafer is so old that part of what it protects with stops
// at |ends| (LOAF-672): the card says that instead, with a button.
callbackRouter.onUpdateReady.addListener((shown: boolean, version: string, out: boolean, oldMonths: number, ends: number) => {
  let title = out ? `Loafer ${version} is out` : 'Update ready';
  let sub = out ? 'Get it from GitHub' : `Restart for Loafer ${version}`;
  if (oldMonths > 0) {
    const day = new Date(ends).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long',
      ...(Date.now() - ends > 180 * 86_400_000 ? {year: 'numeric'} : {}),
    });
    title = `Loafer is ${oldMonths} months old`;
    sub = ends > Date.now() ? `Part of its protection stops on ${day}. Update to keep it.` :
                              `Part of its protection stopped on ${day}. Update to get it back.`;
  }
  if (upCard.classList.contains('ask') !== oldMonths > 0) {
    upCard.classList.toggle('ask', oldMonths > 0);
    // A press on it is one on the card.
    const go = document.createElement('button');
    go.className = 'dl-ask';
    go.textContent = 'Update';
    upCard.querySelector('.dl-card-acts')!.replaceChildren(...(oldMonths > 0 ? [go] : []));
  }
  upCard.querySelector('.wn-title')!.textContent = title;
  upCard.querySelector('.wn-sub')!.textContent = sub;
  upCard.setAttribute('aria-label', `${title}. ${sub}`);
  if (shown && upCard.hidden) {
    upCard.hidden = false;
    upCard.classList.remove('pl-enter');
    void upCard.offsetWidth;
    upCard.classList.add('pl-enter');
  }
  upCard.hidden = !shown;
});
upCard.addEventListener('click', e => {
  if ((e.target as Element).closest('.wn-x')) {
    upCard.hidden = true;
    handler.dismissUpdate();
    return;
  }
  handler.restartToUpdate();
});
upCard.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && !(e.target as Element).closest('button')) {
    e.preventDefault();
    handler.restartToUpdate();
  }
});

callbackRouter.onMediaPlayersChanged.addListener((players: MediaPlayer[]) => {
  const now = performance.now();
  const ids = players.map(p => p.tabId);
  for (const [id, st] of strips) {
    if (!ids.includes(id)) {
      clearInterval(st.tick);
      st.el.remove();
      strips.delete(id);
    }
  }
  for (const p of players) {
    let st = strips.get(p.tabId);
    if (!st) {
      st = makeStrip(p.tabId);
      strips.set(p.tabId, st);
    }
    st.p = p;
    st.since = now;
    drawStrip(st);
  }
  playersOrder = ids;
  renderPlayers();
});

// "+N more": hovered, the older strips show above it; the pointer leaving
// the stack folds them away again. The folded strip the same, for all of
// them (LOAF-357).
plFold.addEventListener('mouseenter', () => playersEl.classList.add('expanded'));
plFold.addEventListener('click', () => playersEl.classList.toggle('expanded'));
// The room changes with the window and the favourites.
new ResizeObserver(() => renderPlayers()).observe(listsEl);
plMoreRow.addEventListener('mouseenter', () => playersEl.classList.add('expanded'));
plMoreRow.addEventListener('click', () => playersEl.classList.add('expanded'));
playersEl.addEventListener('mouseleave', () => playersEl.classList.remove('expanded'));
