#!/usr/bin/env node
// Menus that don't fit the sidebar reach over the page (LOAF-142). At the
// narrowest sidebar, 150px, a menu keeps its own size and reaches past the
// sidebar's right edge: the sidebar's view grows over the page by as much
// as the menu needs, the page doesn't move, the sidebar page itself stays
// 150px, and the menu's own colour is drawn over the page in a window dump.
// Closing it takes the view back; a press in the overhang beside the menu
// closes it. At the standard width, a menu that fits gets no overhang.
//
//   node scripts/verify-menu-overhang.mjs <devtools-port> <ui-devtools-port> <dump-dir> <origin>
// Run by verify-sidebar.sh against a launch seeded with a 150px sidebar
// (vertical_tabs.uncollapsed_width), with UI DevTools and window dumps.
import fs from 'node:fs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';

const [port, uiPort, dumpDir, origin] = process.argv.slice(2);
if (!port || !uiPort || !dumpDir || !origin) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const sidebarTarget = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sidebarTarget) { check(false, 'the sidebar is up'); process.exit(1); }
const sidebar = cdp(sidebarTarget.webSocketDebuggerUrl); await sidebar.ready;
const pageTarget = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith(origin)), 10000);
if (!pageTarget) { check(false, 'the page is up'); process.exit(1); }
const page = cdp(pageTarget.webSocketDebuggerUrl); await page.ready;
await sleep(1500);

// The region (the sidebar's view and what it covers) and the page, over UI
// DevTools, in screen coordinates; and the window, for the dump's origin.
async function views() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    const c = attr(n, 'class');
    if (c === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (c === 'ContentsWebView') found.pages.push(n);
    if (c === 'LoaferResizeHandle' && !found.handle) found.handle = n;
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const bounds = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {region: await bounds(found.region), handle: found.handle && await bounds(found.handle)};
  for (const p of found.pages) { const b = await bounds(p); if (b.width) out.page = b; }
  if (found.win) out.win = await bounds(found.win);
  ui.close();
  return out;
}
// The window's latest frame, after the sidebar has drawn one: headless
// doesn't always repaint the window until something in it draws (LOAF-130).
async function frame() {
  await sidebar.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
  await sleep(300);
  await sidebar.eval(`document.body.style.backgroundColor = ''; true`);
  await sleep(500);
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
          .map(f => ({f, t: fs.statSync(`${dumpDir}/${f}`).mtimeMs, s: fs.statSync(`${dumpDir}/${f}`).size}))
          .filter(x => x.s > 20000).sort((a, b) => b.t - a.t);
      const img = decodePng(fs.readFileSync(`${dumpDir}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(250);
  }
  throw new Error(`no window dump in ${dumpDir}`);
}

const state = () => sidebar.eval(`(() => {
  const m = document.querySelector('.ctx');
  const r = m && m.getBoundingClientRect();
  return {view: innerWidth, html: Math.round(document.documentElement.getBoundingClientRect().width),
          menu: r && {left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top),
                      bottom: Math.round(r.bottom), width: Math.round(r.width),
                      shown: getComputedStyle(m).visibility === 'visible',
                      bg: getComputedStyle(m).backgroundColor}};
})()`);
const toRgb = css => (css.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);

// The sidebar at 150 and at its standard 240, and the 14 more it has up to
// the page (LOAF-597).
const W = 164, STANDARD = 254;
const before = await views();
const pageWidth0 = await page.eval('innerWidth');
const s0 = await state();
check(s0.view === W && before.region.width === W, `the sidebar is 150px wide, ${W} up to the page (view ${s0.view}, region ${before.region.width})`);

// ⋯: its menu, 180px at least, doesn't fit in that.
await sidebar.eval(`document.getElementById('menu').click(), 1`);
const open = await until(async () => { const s = await state(); return s.menu && s.menu.shown && s.view > W && s; });
const s1 = open || await state();
check(!!s1.menu && s1.menu.width >= 180, `the ⋯ menu keeps its own size (${s1.menu?.width}px)`);
check(!!s1.menu && s1.menu.right > W && s1.view >= s1.menu.right + 12,
      `it reaches past the sidebar's edge, the view grown to hold it (menu ${s1.menu?.left}..${s1.menu?.right}, view ${s1.view})`);
check(s1.html === W, `the sidebar page stays as wide as it was (${s1.html})`);
const during = await views();
check(during.region.width === s1.view && during.region.x === before.region.x,
      `the sidebar's region grows over the page by as much (${before.region.width} -> ${during.region.width})`);
check(JSON.stringify(during.page) === JSON.stringify(before.page) && await page.eval('innerWidth') === pageWidth0,
      `the page doesn't move (${JSON.stringify(before.page)} -> ${JSON.stringify(during.page)})`);
check(!!during.handle && JSON.stringify(during.handle) === JSON.stringify(before.handle) &&
      during.handle.x + during.handle.width === before.region.x + W,
      `the resize handle stays on the sidebar's last pixels before the page (${JSON.stringify(before.handle)} -> ${JSON.stringify(during.handle)})`);

// Drawn over the page: the menu's colour right of the sidebar's edge.
const img = await frame();
const ox = during.win ? during.win.x : 0, oy = during.win ? during.win.y : 0;
const x = before.region.x - ox + Math.round((W + s1.menu.right) / 2);
const y = before.region.y - oy + Math.round((s1.menu.top + s1.menu.bottom) / 2);
const got = img.px(x, y), want = toRgb(s1.menu.bg);
const pageSample = img.px(before.page.x - ox + 300, y);
check(diff(got, want) <= 24 && diff(got, pageSample) > 24,
      `a window dump shows the menu over the page at x=${x} (${hex(got)}, the menu ${hex(want)}, the page ${hex(pageSample)})`);

// Closed: the view back to the sidebar's width.
await sidebar.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
const closed = await until(async () => { const s = await state(); return !s.menu && s.view === W && s; });
check(!!closed, `closed, the view is back to ${W} (${JSON.stringify(await state())})`);
const after = await views();
check(after.region.width === W, `and so is the region (${after.region.width})`);
await sleep(600);
check(await sidebar.eval(`!document.documentElement.style.getPropertyValue('--sidebar-w')`), 'and the page is no longer held at a width');

// A press in the overhang beside the menu closes it.
const tab = await sidebar.eval(`(() => { const r = document.querySelector('.today-list .tab')?.getBoundingClientRect();
    return r && {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)}; })()`);
if (tab) {
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: tab.x, y: tab.y, button: 'right', buttons: 2, clickCount: 1});
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: tab.x, y: tab.y, button: 'right', buttons: 0, clickCount: 1});
  const m = await until(async () => { const s = await state(); return s.menu && s.view > W && s; });
  check(!!m && m.menu.width >= 180, `a tab's menu reaches over the page too (${m && JSON.stringify(m.menu)}, view ${m?.view})`);
  if (m) {
    const px = Math.min(m.view - 4, m.menu.right + 6), py = m.menu.top + 10;
    await sidebar.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: px, y: py, button: 'left', buttons: 1, clickCount: 1});
    await sidebar.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: px, y: py, button: 'left', buttons: 0, clickCount: 1});
    const gone = await until(async () => { const s = await state(); return !s.menu && s.view === W; });
    check(!!gone, `a press in the overhang beside it (x=${px}) closes it, and the view goes back`);
  }
} else {
  check(false, 'a tab row to open a menu on');
}

// At the standard width, a menu that fits gets no overhang.
await sidebar.eval(`window.__views = 0; addEventListener('resize', () => window.__views++); 1`);
// A double-click on the resize handle, the sidebar's last pixels, over
// UI DevTools: the default width.
{
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let handle = null;
  const walk = n => { const a = n.attributes || []; const i = a.indexOf('class');
    if (!handle && i >= 0 && a[i + 1] === 'LoaferResizeHandle') handle = n; (n.children || []).forEach(walk); };
  walk(doc);
  for (let i = 0; handle && i < 2; i++) {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await ui.send('DOM.dispatchMouseEvent', {nodeId: handle.nodeId, event: {type, x: 7, y: 300, button: 'left', wheelDirection: 'none'}});
    }
  }
  ui.close();
}
await until(async () => (await state()).view === STANDARD);
await sleep(300);
await sidebar.eval(`window.__views = 0; 1`);
await sidebar.eval(`document.getElementById('menu').click(), 1`);
await sleep(600);
const fit = await state();
// It may be wider than the sidebar (Alec, 2026-10-18, LOAF-316: "its fine
// if its wider than the side bar"): inside, the view stays; past it, the view
// grows to just hold it. Either way no side menu opens under a pointer that
// hasn't moved.
const inside = !!fit.menu && fit.menu.right <= STANDARD - 12;
check(!!fit.menu && (inside ? fit.view === STANDARD && await sidebar.eval('window.__views') === 0
                            : fit.view >= fit.menu.right + 12 && fit.view <= fit.menu.right + 14),
      `at ${STANDARD} the ⋯ menu fits, or the view grows to just hold it (menu ${fit.menu?.left}..${fit.menu?.right}, view ${fit.view})`);
await sidebar.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);

process.exit(failures ? 1 : 0);
