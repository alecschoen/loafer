#!/usr/bin/env node
// Split view, part 1 (LOAF-112): starting a split, and how it sits in the
// window.
//   - Alt+Shift+N opens the command bar, "Open in split view…", empty, and
//     nothing else changes; Esc leaves one page. A URL chosen there opens
//     beside the page, the two as one split, the new one on the right and
//     active. An open tab chosen from the results joins instead, no tab
//     added. Over the empty window it is New Tab: nothing to split with.
//   - A tab dragged from the sidebar onto the page's right edge shows
//     Chromium's drop target there, dressed as the sidebar's own drop slot
//     (a dashed outline), and, let go, joins on the right; on the
//     left edge, on the left; on the bottom edge, below -- a stacked split.
//     A closed pin dropped there opens as its tab, bound to it.
//   - The framing (Alec, 2026-09-28): each half its own card, as the single
//     page is -- the margin on the outside, a gap of the margin's width
//     between them, the page's corners on each, square in fullscreen; no
//     outline or mini toolbar on either; the gap the space's colour in the
//     window as painted, not Chromium's theme colour.
//   - The two halves' rows sit together in the sidebar, the new one after.
//
// Then (LOAF-113 to LOAF-115):
//   - a split is one row in the sidebar, its halves side by side, both lit
//     while it shows, in the pin's place when a pin's tab is in it, and so
//     in the picture of a space sliding in; dragged, it moves whole;
//   - its menu swaps, stacks and separates; the divider's ratio holds; a tab
//     dropped on a half replaces it;
//   - it stays whole through another window and back, a tear-out, Clear, a
//     restart and a crash; Move to space on a half, or closing the pin's
//     half, lets that half go;
//   - the divider held 150 px past a half's minimum dims that half; let go
//     there, the split ends, both tabs kept (LOAF-187). The divider's events
//     are placed relative to where it is now, and it moves with the drag:
//     steps add up.
//
//   node scripts/verify-split.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the pages) and <port>+2 (UI DevTools).
// Its own browser, on a throwaway profile with one space and a pin; the
// sidebar's drags are its page's own, headless having no desktop drag.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const MARGIN = 14, RADIUS = 10, SPACE = '#5b8def';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-split-'));
const PROFILE = path.join(TMP, 'profile');
const DUMP = path.join(TMP, 'dump');
fs.mkdirSync(DUMP);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// Pages, each titled by its path.
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${req.url.slice(1) || 'root'}</title><p>${req.url}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: SPACE, folders: [],
            pins: [{id: 10, url: `${SITE}/pinned`, title: '', name: 'Pinned', folder: 0, pos: 0}]},
           {id: 2, name: 'Work', emoji: '', color: '#e06c75', folders: [], pins: []}]}}}));

// --- The browser -------------------------------------------------------------
// Launched again for the restart and the crash (LOAF-115), on the same
// profile; each launch's log is its own.
let child = null, exited = true, LOG = '', br = null, sb = null, ui = null;
let launches = 0;
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
async function launch() {
  LOG = path.join(TMP, `chrome-${++launches}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`, `--ozone-dump-file=${DUMP}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    // A screen to go fullscreen on: without one, headless makes it 1x1.
    '--ozone-override-screen-size=1920,1200',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log('  FAIL the browser never came up'); process.exit(1); }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  if (!sidebarT) { check(false, 'the sidebar'); process.exit(1); }
  sb = await attach(sidebarT);
  ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  try { await ui.ready; } catch { check(false, `UI DevTools on port ${UI_PORT}`); process.exit(1); }
  await ui.send('DOM.enable'); await ui.send('CSS.enable');
  await sleep(1500);
}
await launch();

// A page opened as a new tab, shown: what the tests split.
async function open(name) {
  await br.send('Target.createTarget', {url: `${SITE}/${name}`});
  return until(async () => {
    const t = (await targets()).find(t => t.url === `${SITE}/${name}` && t.title === name);
    return t && (await rows()).includes(name) ? t : null;
  });
}
async function pageOf(name) {
  const t = (await targets()).find(t => t.url === `${SITE}/${name}`);
  return t ? attach(t) : null;
}
// The sidebar's Today rows, in order, and the active one.
const rows = () => sb.eval(`[...document.querySelectorAll('.today-list .tab:not(.drop-slot) .t')].map(e => e.textContent.trim())`);
const activeRow = () => sb.eval(`document.querySelector('.today-list .tab.active .t')?.textContent.trim() ?? null`);
const tabCount = async () => (await targets()).filter(t => t.type === 'page' && t.url.startsWith(SITE)).length;

// --- The views: the page's card and its halves (UI DevTools) -------------------
const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
async function props(n) {
  const r = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result || {};
  const view = {}, layer = {};
  for (const m of (r.matchedCSSRules || [])) {
    const into = m.rule?.selectorList?.selectors?.[0]?.text === 'Layer' ? layer : view;
    for (const p of (m.rule?.style?.cssProperties || [])) into[p.name] = p.value;
  }
  return {x: +view.X, y: +view.Y, w: +view.Width, h: +view.Height,
          visible: view.Visible === 'true', radii: layer.rounded_corner_radii};
}
// Everything with its bounds in the BrowserView's coordinates, and whether
// it and every parent are visible.
async function views() {
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let bv = null;
  const find = n => { if (!bv && cls(n) === 'BrowserView') bv = n; for (const c of (n.children || [])) find(c); };
  find(doc);
  if (!bv) return null;
  const out = {bv: await props(bv), all: []};
  const walk = async (n, ox, oy, shown) => {
    const p = await props(n);
    const v = {cls: cls(n), x: ox + p.x, y: oy + p.y, w: p.w, h: p.h, radii: p.radii,
               visible: shown && p.visible && p.w > 0 && p.h > 0};
    out.all.push(v);
    for (const ch of (n.children || [])) await walk(ch, v.x, v.y, v.visible);
  };
  for (const ch of (bv.children || [])) await walk(ch, 0, 0, true);
  const of = c => out.all.filter(v => v.cls === c);
  out.card = of('MultiContentsView')[0];
  out.halves = of('ContentsContainerView').filter(v => v.visible);
  out.pages = of('ContentsWebView').filter(v => v.visible);
  out.sidebar = of('LoaferSidebarWebView')[0];
  out.of = of;
  return out;
}
const visibleOf = (v, c) => v.of(c).filter(x => x.visible);

// --- Keys and the command bar ---------------------------------------------------
async function key(page, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
const altShiftN = page => key(page, 'N', 'KeyN', 78, 1 | 8);
let bar = null;
async function barOpen() {
  if (!bar) {
    const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
    if (!t) return null;
    bar = await attach(t);
  }
  if (!await until(() => bar.eval(`document.visibilityState === 'visible'`))) return null;
  await sleep(700);  // Opening()'s reply
  return bar.eval(`(() => { const i = document.getElementById('input');
      return {value: i.value, placeholder: i.placeholder}; })()`);
}
const barClosed = () => until(async () => !(await bar.eval(`document.visibilityState === 'visible'`)));
async function barKey(k) {
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: ${JSON.stringify(k)}, bubbles: true})), 1`);
}
async function barType(text) {
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
}

// --- The window as painted --------------------------------------------------------
async function frame() {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(DUMP).filter(f => f.endsWith('.png'))
          .map(f => ({f, size: fs.statSync(`${DUMP}/${f}`).size})).sort((a, b) => b.size - a.size);
      const img = decodePng(fs.readFileSync(`${DUMP}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(250);
  }
  return null;
}
async function drawn() {
  await sb.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
  await sleep(300);
  await sb.eval(`document.body.style.backgroundColor = ''; true`);
  await sleep(1200);
}

// A split on screen: two halves in the card, side by side or stacked.
async function split(stacked = false) {
  return until(async () => {
    const v = await views();
    if (!v || v.halves.length !== 2 || v.pages.length !== 2) return null;
    const [a, b] = [...v.halves].sort((p, q) => stacked ? p.y - q.y : p.x - q.x);
    const ok = stacked ? a.x === b.x && b.y > a.y : a.y === b.y && b.x > a.x;
    return ok ? {v, a, b} : null;
  });
}
const single = () => until(async () => { const v = await views(); return v && v.halves.length === 1 && v.pages.length === 1 ? v : null; });

// ---------------------------------------------------------------------------
// 1. Over the empty window, Alt+Shift+N is New Tab.
console.log('Alt+Shift+N over the empty window');
{
  // The window starts on the empty window: its placeholder page.
  const any = (await targets()).find(t => t.type === 'page' && !t.url.startsWith('chrome://loafer-'));
  const pc = any ? await attach(any) : null;
  check(!!pc, 'the empty window has a page to take keys');
  if (pc) {
    await altShiftN(pc);
    const f = await barOpen();
    check(f && f.placeholder === 'Search or enter address' && f.value === '',
          `the command bar opens as for a new tab (${JSON.stringify(f)})`);
    await barKey('Escape');
    await barClosed();
    pc.close();
  }
}

// 2. Alt+Shift+N: the command bar first, then the split.
console.log('Alt+Shift+N on a page');
await open('a');
const pa = await pageOf('a');
check(!!await single(), 'one page on screen before');
await altShiftN(pa);
let f = await barOpen();
check(f?.placeholder === 'Open in split view…' && f?.value === '',
      `the command bar opens, empty, "Open in split view…" (${JSON.stringify(f)})`);
check((await views()).pages.length === 1 && await tabCount() === 1, 'nothing else changes while it is open');
await barKey('Escape');
await barClosed();
check(!!await single() && await tabCount() === 1, 'Esc leaves the one page and no new tab');

await altShiftN(pa);
await barOpen();
await barType(`${SITE}/b`);
await barKey('Enter');
let s = await split();
check(!!s, 'a URL chosen there: two pages on screen, side by side');
check(await until(async () => JSON.stringify(await rows()) === '["a","b"]'),
      `the new tab's row right after the page's (${JSON.stringify(await rows())})`);
check(await until(async () => await activeRow() === 'b'), `the new one is active (${await activeRow()})`);

// 3. The framing: two cards in the margin.
console.log('framing');
if (s) {
  const {v, a, b} = s;
  const c = v.card;
  const sidebarRight = v.sidebar ? v.sidebar.x + v.sidebar.w : null;
  check(c.y === MARGIN && v.bv.w - (c.x + c.w) === MARGIN && v.bv.h - (c.y + c.h) === MARGIN,
        `the card keeps the ${MARGIN}px margin (top ${c.y}, right ${v.bv.w - (c.x + c.w)}, bottom ${v.bv.h - (c.y + c.h)})`);
  check(a.x === c.x && b.x + b.w === c.x + c.w && a.y === c.y && a.h === c.h && b.h === c.h,
        `the halves fill the card to its edges, no inset (${a.x},${a.y} ${a.w}x${a.h} | ${b.x} ${b.w}x${b.h} in ${c.x},${c.y} ${c.w}x${c.h})`);
  check(b.x - (a.x + a.w) === MARGIN, `a ${MARGIN}px gap between them (${b.x - (a.x + a.w)})`);
  const resize = visibleOf(v, 'MultiContentsResizeArea')[0];
  check(resize && resize.x === a.x + a.w && resize.w === MARGIN,
        `the divider fills the gap (${resize ? `${resize.x} ${resize.w}px` : 'none'})`);
  const want = Array(4).fill(RADIUS.toFixed(6)).join(',');
  check(v.pages.every(p => p.radii === want), `each half rounded to ${RADIUS}px (${v.pages.map(p => p.radii).join(' | ')})`);
  check(visibleOf(v, 'MultiContentsViewMiniToolbar').length === 0, 'no mini toolbar on either half');
  check(visibleOf(v, 'ContentsContainerOutline').length === 0, 'no outline on either half');
  check(visibleOf(v, 'MultiContentsBackgroundView').length === 0, 'no themed background behind them');
  void sidebarRight;

  // The gap and the margin, as painted: the space's colour, both.
  await drawn();
  const img = await frame();
  if (img) {
    const gx = a.x + a.w + Math.floor(MARGIN / 2), gy = c.y + Math.floor(c.h / 2);
    const mx = v.bv.w - Math.floor(MARGIN / 2);
    const gap = img.px(gx, gy), margin = img.px(mx, gy);
    check(diff(gap, margin) <= 12, `the gap painted as the margin is (${hex(gap)} vs ${hex(margin)})`);
  } else {
    check(false, 'a window dump to read');
  }

  // Fullscreen: square corners on both.
  const windowId = (await br.send('Browser.getWindowForTarget', {targetId: (await targets()).find(t => t.url === `${SITE}/a`).id})).result?.windowId;
  await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'fullscreen'}});
  await sleep(2000);
  const state = (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds?.windowState;
  if (state === 'fullscreen') {
    const square = v => v && v.pages.length === 2 &&
        v.pages.every(p => !p.radii || p.radii.split(',').every(r => +r === 0));
    let fv = null;
    const ok = await until(async () => square(fv = await views()));
    check(!!ok, `in fullscreen both halves are square (${fv?.pages.length} pages: ${fv?.pages.map(p => p.radii).join(' | ')})`);
    await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'normal'}});
    await sleep(2000);
    const nv = await views();
    check(nv.pages.length === 2 && nv.pages.every(p => p.radii === want), 'and rounded again after it');
  } else {
    console.log(`  skip fullscreen (window state stayed "${state}")`);
  }
}

// 4. An open tab chosen from the results joins the page.
console.log('Alt+Shift+N choosing an open tab');
await open('c');
await open('d');
const pd = await pageOf('d');
const before = await tabCount();
await altShiftN(pd);
await barOpen();
await barType(`${SITE}/c`);
const openMatch = await until(() => bar.eval(`(() => { const r = document.querySelector('.row, .match, [data-index]'); return !!r; })()`), 4000);
await barKey('ArrowDown');
await sleep(200);
await barKey('Enter');
s = await split();
check(!!s && await tabCount() === before, `the open tab joins, no tab added (${await tabCount()} tabs, ${before} before)`);
check(await until(async () => { const r = await rows(); return r.indexOf('c') === r.indexOf('d') + 1; }),
      `its row moves right after the page's (${JSON.stringify(await rows())})`);
void openMatch;

// 5. Dragging from the sidebar onto the page's edges.
// Press on a row, move past the sidebar to |to| (the browser view's
// coordinates), hold, and let go. Returns what |hold| saw.
async function dragRow(selector, to, hold) {
  const v = await views();
  const from = await sb.eval(`(() => { const r = (${selector})?.getBoundingClientRect(); return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)} : null; })()`);
  if (!from || !v.sidebar) return null;
  const at = {x: to.x - v.sidebar.x, y: to.y - v.sidebar.y};
  const mouse = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  await mouse('mouseMoved', from.x, from.y);
  await mouse('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  await sleep(150);
  for (let i = 1; i <= 16; i++) {
    await mouse('mouseMoved', Math.round(from.x + (at.x - from.x) * i / 16), Math.round(from.y + (at.y - from.y) * i / 16),
                {button: 'left', buttons: 1});
    await sleep(40);
  }
  await sleep(500);
  const seen = hold ? await hold() : null;
  await mouse('mouseReleased', at.x, at.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(1000);
  return seen;
}
const rowOf = name => `[...document.querySelectorAll('.today-list .tab:not(.split-pill)')].find(r => r.querySelector('.t')?.textContent.trim() === ${JSON.stringify(name)})`;
const dropTarget = async () => { const v = await views(); return visibleOf(v, 'MultiContentsDropTargetView')[0] || null; };

console.log('dragging a tab onto the right edge');
await open('e');
await open('f');
let card = (await views()).card;
let look = null;
let seen = await dragRow(rowOf('e'), {x: card.x + card.w - 30, y: card.y + 300}, async () => {
  // Once it has slid in: it grows from the edge.
  const t = await until(async () => { const d = await dropTarget(); return d && d.x + d.w === card.x + card.w ? d : null; }, 4000);
  if (t) {
    await drawn();
    const raw = await frame();
    // The dump has the window's frame around the browser view: find where
    // the page (white) starts in it, and read at view coordinates.
    const mid = card.y + 200;
    let ox = 0;
    for (let dx = -8; dx <= 8 && raw; dx++) {
      if (hex(raw.px(card.x + dx, mid)) === '#ffffff') { ox = dx; break; }
    }
    let oy = 0;
    for (let dy = -8; dy <= 8 && raw; dy++) {
      if (hex(raw.px(card.x + 40 + ox, card.y + dy)) === '#ffffff') { oy = dy; break; }
    }
    const img = raw && {px: (x, y) => raw.px(x + ox, y + oy)};
    const y = t.y + Math.round(t.h / 2);
    look = img && {gap: img.px(t.x + Math.floor(MARGIN / 2), y), card: img.px(t.x + MARGIN + 20, y),
                   margin: img.px(card.x + card.w + Math.floor(MARGIN / 2), y),
                   edge: img.px(t.x + t.w - 1, y)};
    // The dashed outline, just inside the card's edge: along its right
    // side, the column where dashes of the text colour alternate with the
    // fill between them.
    if (look) {
      look.dash = 0; look.dashGap = 0;
      for (let dx = 1; dx <= 12; dx++) {
        let dash = 0, gapPx = 0;
        for (let dy = -40; dy < 40; dy++) {
          const d = diff(img.px(t.x + t.w - dx, y + dy), look.card);
          if (d > 40) dash++; else if (d <= 12) gapPx++;
        }
        if (Math.min(dash, gapPx) > Math.min(look.dash, look.dashGap)) {
          look.dash = dash; look.dashGap = gapPx;
        }
      }
    }
  }
  return t;
});
check(!!seen && seen.x + seen.w === card.x + card.w, `Chromium's drop target shows at the right edge (${seen ? `${seen.x} ${seen.w}px` : 'none'})`);
// As a card of the page's kind: the margin's gap of space colour to the
// page, then its own card to the margin -- no Chromium grey, no inset.
check(!!look && diff(look.gap, look.margin) <= 12 && diff(look.card, look.margin) > 12 &&
      diff(look.edge, look.card) <= 12,
      `it's a card a gap from the page, flush with the margin, in the space's shades (${look ? `gap ${hex(look.gap)}, card ${hex(look.card)} to ${hex(look.edge)}, margin ${hex(look.margin)}` : 'no dump'})`);
// Dressed as the sidebar's own drop slot (Alec's ask): a dashed outline.
check(!!look && look.dash >= 10 && look.dashGap >= 10,
      `with the sidebar's dashed outline (${look ? `${look.dash}px of dash, ${look.dashGap}px between` : 'no dump'})`);
s = await split();
check(!!s, 'let go there: a split');
check(await until(async () => { const r = await rows(); return r.indexOf('e') === r.indexOf('f') + 1; }),
      `the dropped tab after the page, as on the right (${JSON.stringify(await rows())})`);

console.log('dragging a tab onto the left edge');
await open('g');
await open('h');
card = (await views()).card;
seen = await dragRow(rowOf('g'), {x: card.x + 30, y: card.y + 300}, dropTarget);
check(!!seen && seen.x === card.x, `the drop target at the left edge (${seen ? `${seen.x} ${seen.w}px` : 'none'})`);
check(!!await split(), 'let go there: a split');
check(await until(async () => { const r = await rows(); return r.indexOf('g') === r.indexOf('h') - 1; }),
      `the dropped tab before the page, as on the left (${JSON.stringify(await rows())})`);

console.log('dragging a tab onto the bottom edge');
await open('i');
await open('j');
card = (await views()).card;
seen = await dragRow(rowOf('i'), {x: card.x + Math.round(card.w / 2), y: card.y + card.h - 30}, dropTarget);
check(!!seen && seen.y + seen.h === card.y + card.h, `the drop target at the bottom edge (${seen ? `${seen.y} ${seen.h}px` : 'none'})`);
s = await split(true);
check(!!s, 'let go there: a stacked split, one page above the other');
if (s) check(s.b.y - (s.a.y + s.a.h) === MARGIN, `a ${MARGIN}px gap between them (${s.b.y - (s.a.y + s.a.h)})`);

console.log('dragging to the middle of the page');
await open('k');
card = (await views()).card;
seen = await dragRow(rowOf('e'), {x: card.x + Math.round(card.w / 2), y: card.y + 200}, dropTarget);
check(!seen, 'no drop target away from the edges');
check(!!await single(), 'and no split let go there');

console.log('dragging a closed pin onto the right edge');
await open('l');
card = (await views()).card;
const pinRow = `document.querySelector('.pinned-list .pin-slot')`;
seen = await dragRow(pinRow, {x: card.x + card.w - 30, y: card.y + 300}, dropTarget);
check(!!seen, 'the drop target shows for a closed pin');
check(!!await split(), 'let go there: a split');
check(await until(async () => (await targets()).some(t => t.url === `${SITE}/pinned`)), "the pin's page opened as the other half");
check(await until(() => sb.eval(`${pinRow}?.classList.contains('live') ?? false`)),
      "and the pin's row shows it open: the tab is its");

// ---------------------------------------------------------------------------
// ===========================================================================
// Part 2 (LOAF-113): a split is one pill in the sidebar.
// ===========================================================================
const PILL = `.split-pill`;
const pillWith = name => `[...document.querySelectorAll(${JSON.stringify(PILL)})].find(p => [...p.querySelectorAll(':scope > .tab .t')].some(t => t.textContent.trim() === ${JSON.stringify(name)}))`;
const pillRows = name => sb.eval(`(() => { const p = ${pillWith(name)}; return p ? [...p.querySelectorAll(':scope > .tab .t')].map(t => t.textContent.trim()) : null; })()`);
const plainRow = name => sb.eval(`[...document.querySelectorAll('.today-list > .tab:not(.split-pill) .t')].some(t => t.textContent.trim() === ${JSON.stringify(name)})`);
const lineOf = name => `[...document.querySelectorAll('.split-pill > .tab')].find(r => r.querySelector('.t')?.textContent.trim() === ${JSON.stringify(name)})`;
const at = async sel => sb.eval(`(() => { const r = (${sel})?.getBoundingClientRect(); return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2), top: Math.round(r.top), bottom: Math.round(r.bottom)} : null; })()`);
async function sbClick(sel, button = 'left') {
  const p = await at(sel);
  if (!p) return false;
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: p.x, y: p.y});
  await sb.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: p.x, y: p.y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1});
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: 1});
  await sleep(600);
  return true;
}
// A press on |sel|, carried within the sidebar to |to| (its coordinates).
async function dragInSidebar(sel, to) {
  const from = await at(sel);
  if (!from) return false;
  const m = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  await m('mouseMoved', from.x, from.y);
  await m('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  await sleep(150);
  for (let i = 1; i <= 12; i++) {
    await m('mouseMoved', Math.round(from.x + (to.x - from.x) * i / 12), Math.round(from.y + (to.y - from.y) * i / 12), {button: 'left', buttons: 1});
    await sleep(40);
  }
  await sleep(300);
  await m('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(1000);
  return true;
}
// A line's right-click menu, and a click on its item |label|.
async function menu(sel, label) {
  await sbClick(sel, 'right');
  // A space's item carries its icon before the name: matched by its end.
  const items = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent.trim())`);
  if (label) {
    await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.trim().endsWith(${JSON.stringify(label)}))?.click(), 1`);
    await sleep(900);
  }
  return items || [];
}

console.log('the pill (LOAF-113)');
check(JSON.stringify(await pillRows('a')) === '["a","b"]' && !(await plainRow('a')) && !(await plainRow('b')),
      `a split is one pill with both tabs, in its order, and no rows of their own (${JSON.stringify(await pillRows('a'))})`);
{
  // Side by side, as Arc has it (Alec, 2026-09-28): one row high, the first
  // half on the left, both within the pill.
  const lay = await sb.eval(`(() => { const p = ${pillWith('a')}; const [x, y] = [...p.querySelectorAll(':scope > .tab')].map(r => r.getBoundingClientRect()); const b = p.getBoundingClientRect();
      return {top: [Math.round(x.top), Math.round(y.top)], left: [Math.round(x.left), Math.round(y.left)], right: Math.round(y.right), pill: [Math.round(b.left), Math.round(b.right), Math.round(b.height)]}; })()`);
  check(!!lay && lay.top[0] === lay.top[1] && lay.left[0] < lay.left[1] && lay.right <= lay.pill[1] && lay.pill[2] <= 40,
        `side by side in one row, the first half on the left (${JSON.stringify(lay)})`);
  // Two plain rows, a little room between, no card or outline (Alec's
  // second look).
  const look = await sb.eval(`(() => { const p = ${pillWith('a')}; const [x, y] = [...p.querySelectorAll(':scope > .tab')];
      const cs = getComputedStyle(p);
      return {bg: cs.backgroundColor, shadow: cs.boxShadow, gap: Math.round(y.getBoundingClientRect().left - x.getBoundingClientRect().right)}; })()`);
  check(!!look && look.bg === 'rgba(0, 0, 0, 0)' && look.shadow === 'none' && look.gap >= 3 && look.gap <= 8,
        `no card of its own, a small gap between the halves (${JSON.stringify(look)})`);
}
await sbClick(lineOf('a'));
check(await until(async () => await activeRow() === 'a') && !!await split(), 'a click on its first line shows the split, that half active');
await sbClick(lineOf('b'));
check(await until(async () => await activeRow() === 'b'), 'a click on the second makes that one active');
check(await sb.eval(`${pillWith('a')}?.classList.contains('has-active')`), 'the pill shows it holds the active tab');
{
  // Both halves lit together while the split is on screen.
  const bgs = () => sb.eval(`[...(${pillWith('a')}).querySelectorAll(':scope > .tab')].map(r => getComputedStyle(r).backgroundColor)`);
  const lit = await bgs();
  check(!!lit && lit[0] === lit[1] && lit[0] !== 'rgba(0, 0, 0, 0)', `both halves lit as selected rows (${JSON.stringify(lit)})`);
  await sbClick(rowOf('c'));
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
  await sleep(400);
  const unlit = await bgs();
  check(!!unlit && unlit.every(b => b === 'rgba(0, 0, 0, 0)'), `and neither once another tab shows (${JSON.stringify(unlit)})`);
  await sbClick(lineOf('a'));
}
{
  const pin = await sb.eval(`(() => { const p = document.querySelector('.pinned-list > .split-pill'); return p ? [...p.querySelectorAll(':scope > .tab .t')].map(t => t.textContent.trim()) : null; })()`);
  check(!!pin && pin.includes('l') && pin.some(t => /Pinned|pinned/.test(t)) && !(await plainRow('l')),
        `a split with a pin in it: the pill in the pin's place, its tab not in Today too (${JSON.stringify(pin)})`);
}
// Dragged to the top of Today, the split goes whole.
{
  const top = await at(`document.querySelector('.today-list .tab:not(.newtab), .today-list > .tab')`);
  const newTab = await sb.eval(`(() => { const r = document.querySelector('.today-list').firstElementChild.getBoundingClientRect(); return Math.round(r.bottom + 4); })()`);
  await dragInSidebar(pillWith('a'), {x: top.x, y: newTab});
  const r = await rows();
  check(r[0] === 'a' && r[1] === 'b' && JSON.stringify(await pillRows('a')) === '["a","b"]',
        `the pill dragged to the top moves both, still one pill (${JSON.stringify(r.slice(0, 4))})`);
  await sbClick(lineOf('a'));
  check(!!await split(), 'and still a split on screen');
}
// A tab let go over the middle of a pill lands beside it, never between.
{
  const mid = await at(pillWith('a'));
  await dragInSidebar(rowOf('k'), {x: mid.x, y: mid.y});
  const r = await rows();
  check(JSON.stringify(await pillRows('a')) === '["a","b"]' && (r.indexOf('k') === r.indexOf('a') - 1 || r.indexOf('k') === r.indexOf('b') + 1),
        `a tab dropped on a pill's middle lands beside it, the split whole (${JSON.stringify(r.slice(0, 5))})`);
}

// ===========================================================================
// Part 3 (LOAF-114): rearrange, resize, separate, replace.
// ===========================================================================
console.log('rearranging (LOAF-114)');
{
  await sbClick(lineOf('a'));
  const items = await menu(lineOf('a'));
  check(['Swap sides', 'Stacked', 'Separate tabs'].every(i => items.includes(i)),
        `a line's menu has the split's items (${JSON.stringify(items.slice(0, 4))})`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  await sleep(300);
  await menu(lineOf('a'), 'Swap sides');
  check(await until(async () => JSON.stringify(await pillRows('a')) === '["b","a"]'),
        `Swap sides turns the split round, the pill's lines too (${JSON.stringify(await pillRows('a'))})`);
  await menu(lineOf('a'), 'Stacked');
  check(!!await split(true), 'Stacked: one page above the other');
  const back = await menu(lineOf('a'), 'Side by side');
  check(back.includes('Side by side') && !!await split(), 'and Side by side again, offered in its place');
  // The divider dragged: the ratio changes and holds.
  const s0 = await split();
  const area = await (async () => {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let found = null;
    const walk = n => { if (!found && cls(n) === 'MultiContentsResizeArea') found = n; (n.children || []).forEach(walk); };
    walk(doc);
    return found;
  })();
  if (area && s0) {
    const um = (type, x, y) => ui.send('DOM.dispatchMouseEvent', {nodeId: area.nodeId,
        event: {type, x: Math.round(x), y: Math.round(y), button: type === 'mouseMoved' ? 'none' : 'left', wheelDirection: 'none'}});
    // The divider moves with the drag, and the events are placed relative to
    // it where it is now: each step 20 px on from there, 200 px in all.
    await um('mousePressed', 7, 300);
    for (let i = 1; i <= 10; i++) { await um('mouseDragged', 7 - 20, 300); await sleep(40); }
    await um('mouseReleased', 7, 300);
    await sleep(800);
    const s1 = await split();
    const changed = s1 && s1.a.w < s0.a.w - 100;
    check(!!changed, `dragging the divider changes the ratio (${s0.a.w} -> ${s1 ? s1.a.w : 'no split'})`);
    await sbClick(rowOf('k'));
    await sbClick(lineOf('a'));
    const s2 = await split();
    check(!!s2 && !!s1 && Math.abs(s2.a.w - s1.a.w) <= 2, `and it holds after showing another tab and back (${s2 ? s2.a.w : 'no split'})`);
  } else {
    check(false, 'the divider found (MultiContentsResizeArea)');
  }
  await menu(lineOf('a'), 'Separate tabs');
  check(await until(async () => !(await pillRows('a')) && await plainRow('a') && await plainRow('b')) && !!await single(),
        'Separate tabs: two plain rows and one page on screen');
}
// A tab dropped on one half takes its place; the one it replaces is a plain
// row again.
{
  await sbClick(lineOf('d'));
  const s0 = await split();
  if (s0) {
    const right = {x: s0.b.x + Math.round(s0.b.w / 2), y: s0.b.y + Math.round(s0.b.h / 2)};
    await dragRow(rowOf('k'), right);
    const r = await pillRows('d');
    check(JSON.stringify(r) === '["d","k"]' && await plainRow('c') && !!await split(),
          `a tab dropped on the right half takes its place, the replaced one a plain row (${JSON.stringify(r)})`);
  } else {
    check(false, 'the d|c split on screen to drop onto');
  }
}

// The divider dragged past the edge (LOAF-187): held there, the half about
// to go is dimmed (its scrim); dragged back, it isn't and the split stays;
// let go there, the split ends, both tabs kept, the half that took the space
// on screen.
console.log('the divider dragged to the edge (LOAF-187)');
{
  await sbClick(lineOf('d'));
  const s0 = await split();
  const area = await (async () => {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let found = null;
    const walk = n => { if (!found && cls(n) === 'MultiContentsResizeArea') found = n; (n.children || []).forEach(walk); };
    walk(doc);
    return found;
  })();
  // The halves as they are now, left first, and the scrims shown over each.
  const now = async () => { const v = await views(); const [a, b] = [...(v?.halves || [])].sort((p, q) => p.x - q.x); return {v, a, b}; };
  const scrimsIn = (v, half) => half ? visibleOf(v, 'ScrimView').filter(sc =>
      sc.x >= half.x - 1 && sc.x + sc.w <= half.x + half.w + 1 && sc.w >= half.w - 2) : [];
  if (area && s0) {
    // Events placed relative to the divider where it is now: steps of 40 px
    // take it to the left half's minimum, where it stops; from there the
    // pointer is placed |beyond| px further, past it.
    const um = (type, x) => ui.send('DOM.dispatchMouseEvent', {nodeId: area.nodeId,
        event: {type, x: Math.round(x), y: 300, button: type === 'mouseMoved' ? 'none' : 'left', wheelDirection: 'none'}});
    const toMinimum = async () => {
      await um('mousePressed', 7);
      for (let i = 0; i < Math.ceil(s0.a.w / 40) + 3; i++) { await um('mouseDragged', 7 - 40); await sleep(30); }
    };
    await toMinimum();
    await um('mouseDragged', 7 - 150);  // 150 px past the minimum
    await sleep(300);
    let c = await now();
    check(c.v && scrimsIn(c.v, c.a).length === 1 && scrimsIn(c.v, c.b).length === 0,
          `held 150 px past the left half's minimum (${c.a?.w} px), it is dimmed, the right one not`);
    await um('mouseDragged', 7 - 20);  // back to 20 px past: short of the release
    await sleep(300);
    c = await now();
    check(c.v && scrimsIn(c.v, c.a).length === 0, 'dragged back to 20 px past the minimum, it is not');
    await um('mouseReleased', 7 - 20);
    await sleep(800);
    check(!!await split() && JSON.stringify(await pillRows('d')) === '["d","k"]',
          'let go there: still one split, at its minimum');
    await toMinimum();
    await um('mouseDragged', 7 - 150);
    await um('mouseReleased', 7 - 150);
    check(await until(async () => !(await pillRows('d')) && await plainRow('d') && await plainRow('k')) &&
          !!await single() && await until(async () => await activeRow() === 'k'),
          `let go past it: the split ends, d and k plain rows, k -- the half that took the space -- on screen (${await activeRow()})`);
    c = await now();
    check(c.v && visibleOf(c.v, 'ScrimView').length === 0, 'and no scrim left behind');
  } else {
    check(false, 'the d|k split and its divider to drag');
  }
}

// ===========================================================================
// Part 4 (LOAF-115): a split kept whole elsewhere.
// ===========================================================================
console.log('kept whole (LOAF-115)');
// A picture of the i/j split in some window: its halves' pages coloured
// first -- i red, j blue -- then, in a dump drawn after |nudge|'s page
// repaints, the two at 55% (the dimming) with the space colour between.
async function paintHalves() {  // i red, j blue
  for (const [name, color] of [['i', '#ff0000'], ['j', '#0000ff']]) {
    const pc = await pageOf(name);
    await pc?.eval(`document.documentElement.style.background = '${color}'; document.body.textContent = ''; 1`);
    pc?.close();
  }
  await sleep(1500);
}
async function splitPicture(nudge, what) {
  const t1 = Date.now();
  await nudge.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .02)', 1`);
  await sleep(400);
  await nudge.eval(`document.body.style.backgroundColor = '', 1`);
  await sleep(1500);
  const seen = [];
  let ok = false;
  for (const f of fs.readdirSync(DUMP).filter(n => n.endsWith('.png')).map(n => `${DUMP}/${n}`)) {
    if (fs.statSync(f).mtimeMs < t1 || fs.statSync(f).size < 20000) continue;
    const img = decodePng(fs.readFileSync(f));
    // Clear of the label, which sits on the card's middle.
    const x = Math.round(img.width * 0.9);
    // j above, i below (stacked); the gap, the space colour, between.
    let blue = -1, red = -1;
    for (let y = 30; y < img.height - 30; y += 4) {
      const c = img.px(x, y);
      if (blue < 0 && c[2] >= 0x80 && c[2] <= 0x98 && c[0] <= 12 && c[1] <= 12) blue = y;
      if (c[0] >= 0x80 && c[0] <= 0x98 && c[1] <= 12 && c[2] <= 12) red = y;
    }
    let gapOk = false;
    if (blue >= 0 && red > blue) {
      for (let y = blue; y < red; y++) {
        if (diff(img.px(x, y), rgb(SPACE)) <= 16) { gapOk = true; break; }
      }
    }
    seen.push(`${blue}/${red}/${gapOk}`);
    if (process.env.SPLIT_DEBUG_DIR) fs.copyFileSync(f, `${process.env.SPLIT_DEBUG_DIR}/${what.slice(0, 12).replace(/\W/g, '_')}-${path.basename(f)}`);
    ok ||= blue >= 0 && red > blue && gapOk;
  }
  check(ok, `${what} (${seen.join(' ') || 'no dump'})`);
}
const windowOf = async name => {
  const t = (await targets()).find(t => t.url === `${SITE}/${name}`);
  return t ? (await br.send('Browser.getWindowForTarget', {targetId: t.id})).result?.windowId : null;
};
const mainWindow = await windowOf('d');
// Shared windows: a half clicked in another window's sidebar brings the
// split whole; the window closed, it comes back whole.
{
  // The i/j split on screen here first: a picture is left only of what was.
  await paintHalves();
  await sbClick(lineOf('i'));
  const known = new Set((await targets()).map(t => t.id));
  await br.send('Target.createTarget', {url: `${SITE}/w2`, newWindow: true});
  const t2 = await until(async () => (await targets()).find(t => !known.has(t.id) && (t.url || '').startsWith('chrome://loafer-sidebar')));
  const sb2 = t2 ? await attach(t2) : null;
  await sleep(1500);
  if (sb2) {
    const line = `[...document.querySelectorAll('.split-pill > .tab')].find(r => r.querySelector('.t')?.textContent.trim() === 'i')`;
    const p = await sb2.eval(`(() => { const r = (${line})?.getBoundingClientRect(); return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)} : null; })()`);
    if (p) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await sb2.send('Input.dispatchMouseEvent', {type, ...p, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
      }
    }
    const w2 = await windowOf('w2');
    check(await until(async () => await windowOf('i') === w2 && await windowOf('j') === w2),
          'a split half clicked in another window brings the whole split there');
    // The picture it leaves is the split (Alec, 2026-09-28): both halves,
    // dimmed, each a card of its own, the space colour between them. The
    // halves painted red (i, below) and blue (j, above) to tell them apart.
    await splitPicture(sb, 'the window it left shows a picture of the split, both halves, the space between');
    // The split's row clicked back here, not its picture: back, and the
    // window it left keeps a picture too, not an empty page.
    await sbClick(lineOf('i'));
    check(await until(async () => await windowOf('i') === mainWindow && await windowOf('j') === mainWindow),
          "the split's row clicked in the first window brings the split back");
    await splitPicture(sb2, 'and the second window keeps a picture of it, not an empty page');
    const pw = (await targets()).find(t => t.url === `${SITE}/w2`);
    const pc = await attach(pw);
    await key(pc, 'W', 'KeyW', 87, 2 | 8);  // Ctrl+Shift+W: that window closes
    pc.close();
    check(await until(async () => await windowOf('i') === mainWindow && await windowOf('j') === mainWindow, 10000),
          'the window closed, the split comes back whole');
    // j on top: i was dropped on j's bottom edge.
    check(JSON.stringify(await pillRows('i')) === '["j","i"]', `still one pill (${JSON.stringify(await pillRows('i'))})`);
  } else {
    check(false, "the second window's sidebar");
  }
}
// Torn out: the pill dragged out of the window makes a new window, with the
// split in it -- both halves (headless: the page's own drag, let go outside).
{
  await dragRow(pillWith('i'), {x: 3000, y: 400});
  check(await until(async () => { const wi = await windowOf('i'); return wi && wi !== mainWindow && wi === await windowOf('j'); }, 10000),
        'the pill torn out: a new window with both halves');
}
// "Move to space" on one line: that half goes alone.
{
  const items = await menu(lineOf('e'), 'Work');
  check(items.some(i => i.endsWith('Work')) && await until(async () => !(await rows()).includes('e') && await plainRow('f')),
        'Move to space on one half: it leaves the split and goes, the other a plain row');
}
// A space switched to shows its splits already side by side while it slides
// in -- its still picture's pills, a pin's too -- not rows that jump once it
// lands (Alec, 2026-09-28).
{
  await sb.eval(`(() => { window.__ghosts = []; new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) {
      if (n.classList?.contains('swipe-ghost')) window.__ghosts.push({
        today: [...n.querySelectorAll('.today-list > .split-pill')].map(p => [...p.querySelectorAll(':scope > .tab .t')].map(t => t.textContent.trim())),
        pinned: [...n.querySelectorAll('.pinned-list > .split-pill')].length,
        plain: [...n.querySelectorAll('.today-list > .tab:not(.split-pill) .t')].map(t => t.textContent.trim())}); } })
      .observe(document.body, {childList: true}); return 1; })()`);
  // A swipe to Work and back: the picture of the space coming in is shown
  // only for a swipe (and a dragged tab's hold), not a click on its icon.
  const W = await sb.eval('innerWidth');
  const swipeFrom = await sb.eval(`(() => { const l = document.querySelector('body > .lists > .today-list').getBoundingClientRect();
      return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 20)}; })()`);
  const swipeBy = async dx => {
    const m = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
    await m('mouseMoved', swipeFrom.x, swipeFrom.y);
    await m('mousePressed', swipeFrom.x, swipeFrom.y, {button: 'left', buttons: 1, clickCount: 1});
    for (let i = 1; i <= 16; i++) {
      await m('mouseMoved', Math.round(swipeFrom.x + dx * i / 16), swipeFrom.y, {button: 'left', buttons: 1});
      await sleep(40);
    }
    await m('mouseReleased', swipeFrom.x + dx, swipeFrom.y, {button: 'left', buttons: 0, clickCount: 1});
    await until(async () => !(await sb.eval(`document.body.classList.contains('swiping')`)), 3000);
    await sleep(600);
  };
  await swipeBy(-Math.round(W * 0.5));
  await swipeBy(Math.round(W * 0.5));
  const ghosts = await sb.eval(`window.__ghosts`);
  const home = (ghosts || []).find(g => g.today.length || g.pinned);
  const splitNames = (home?.today || []).flat();
  check(!!home && home.today.some(p => p.length === 2) && home.pinned === 1 &&
        !home.plain.some(t => splitNames.includes(t) || t === 'l'),
        `switching back, the space slides in with its splits as pills, the pin's in the pinned area (${JSON.stringify(home)})`);
}
// The pin's half closed (Close, keeps the pin): the other half back in Today.
{
  const unload = `document.querySelector('.pinned-list > .split-pill .pin-slot .x.unload')`;
  await sb.eval(`${unload}?.click(), 1`);
  check(await until(async () => await plainRow('l') && !(await sb.eval(`!!document.querySelector('.pinned-list > .split-pill')`))),
        "the pin's half closed: the pin stays, the other tab a plain row in Today");
}
// Clear keeps the split on screen whole.
{
  await sbClick(lineOf('g'));
  await menu(lineOf('g'), 'Stacked');
  await split(true);
  await sb.eval(`document.querySelector('.divider .clear').click(), 1`);
  await sleep(1500);
  const r = await rows();
  check(JSON.stringify(await pillRows('g')) === '["g","h"]' && !!await split(true),
        `Clear keeps both halves of the split on screen (${JSON.stringify(r)})`);
}

// Restart and crash: the split back, its layout kept.
{
  const b = br;
  await quitCleanly(child, LOG, check, 'split, before the restart', () => b.send('Browser.close'));
  await launch();
  check(await until(async () => JSON.stringify(await pillRows('g')) === '["g","h"]', 10000),
        `after a restart, the pill is back (${JSON.stringify(await pillRows('g'))})`);
  await sbClick(lineOf('g'));
  check(!!await split(true), 'and the split, still stacked');
  child.kill('SIGKILL');  // the deliberate crash: exempt from the clean exit
  await until(() => exited, 10000);
  await launch();
  check(await until(async () => JSON.stringify(await pillRows('g')) === '["g","h"]', 10000),
        'after a crash, the pill is back too');
}

// ---------------------------------------------------------------------------
{
  const b = br;
  await quitCleanly(child, LOG, check, 'split', () => b.send('Browser.close'));
}
console.log(failures ? `\n${failures} split check(s) failed` : '\nall split checks passed');
process.exit(failures ? 1 : 0);
