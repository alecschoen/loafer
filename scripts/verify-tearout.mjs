#!/usr/bin/env node
// Dragging out of the sidebar. The dragged row floats over the whole window,
// not cut off at the sidebar's edge (LOAF-122); dropped outside the window,
// a tab moves to a new window -- the same page, not reloaded -- and a pin's
// tab goes with the pin left in place (LOAF-123). The new window is bare: one
// space of its own, "New window" in dark blue, that no other window lists,
// with no switcher or "+" (LOAF-124), its name opening its own editor
// (LOAF-127).
//
// Also: the old window is left on the empty window if the tab was its last;
// dropped on another window's sidebar the tab moves there, to the slot, and
// back again; on its pinned area it becomes a pin, into a folder too; and a
// pin's own drag into a window of its space moves it rather than copying it.
// Headless has no desktop drag, so the picture outside the window and a drop
// between real windows are checked by hand.
//
//   node scripts/verify-tearout.mjs <devtools-port> <ui-devtools-port> <dump-dir> <origin>
// Run by verify-sidebar.sh against a profile seeded with one pin, with window
// dumps and UI DevTools. The pointer is DevTools' mouse on the sidebar's
// page: pressed there, it keeps the pointer wherever it goes, as a real
// press does -- past the page and out of the window.
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';

const [port, uiPort, dumpDir, origin] = process.argv.slice(2);
if (!port || !uiPort || !dumpDir || !origin) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) listeners.forEach(l => l(m));
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(), on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
// Each window's web pages, by window. (A sidebar isn't a tab: DevTools
// can't say which window it is in. A new window's is the sidebar target that
// wasn't there before -- newSidebar().)
async function windows() {
  const out = new Map();
  for (const t of await targets()) {
    if (t.type !== 'page' || !/^(https?:|about:blank)/.test(t.url || '')) continue;
    const w = await windowOf(t.id);
    if (!w) continue;
    if (!out.has(w)) out.set(w, {pages: []});
    out.get(w).pages.push(t);
  }
  return out;
}
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');
const seenSidebars = new Set();
async function newSidebar() {
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !seenSidebars.has(t.id)));
  if (t) seenSidebars.add(t.id);
  return t;
}
const first = await until(async () => { const w = await windows(); return w.size === 1 ? w : null; }, 10000);
const sidebarT = await newSidebar();
if (!first || !sidebarT) { check(false, 'one window with its sidebar'); process.exit(1); }
const [winId] = [...first.entries()][0];
const c = cdp(sidebarT.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const thrown = [];
c.on(m => {
  if (m.method === 'Runtime.exceptionThrown') {
    thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
  }
});
await sleep(1500);

const TODAY = '.today-list .tab:not(.pin-slot)';
const rowText = t => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith(${JSON.stringify(t)}))`;
const pinRow = `document.querySelector('.pinned-list .pin-slot')`;
const centre = expr => c.eval(`(() => { const r = (${expr}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
const mouse = (type, x, y, extra = {}) => c.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
// Press on |from|, move to |to| in steps (both in the sidebar page's
// coordinates, |to| anywhere); |hold| runs there; |back|, if given, is where
// it is released instead. |page|: the sidebar pressed in, this window's by
// default.
async function drag(from, to, hold, back, page = c) {
  const mouse = (type, x, y, extra = {}) => page.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  await mouse('mouseMoved', from.x, from.y);
  // The pointer rests on the row first, as a hand's does: the floating
  // ghost is the row as drawn on the press, its hover tint and all, and a
  // press in the same instant as the move could catch a frame from before
  // the tint (the pin's card without it, #36c881 for #6ad6a2: the 159
  // upgrade's suite, 2 runs in 3). Hovered, then two frames painted.
  await until(() => page.eval(`document.elementFromPoint(${from.x}, ${from.y})?.matches(':hover') ?? false`), 2000);
  await page.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
  await mouse('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  await sleep(150);
  for (let i = 1; i <= 16; i++) {
    await mouse('mouseMoved', Math.round(from.x + (to.x - from.x) * i / 16), Math.round(from.y + (to.y - from.y) * i / 16),
                {button: 'left', buttons: 1});
    await sleep(30);
  }
  await sleep(400);
  const mid = hold ? await hold() : null;
  if (back) {
    for (let i = 1; i <= 8; i++) {
      await mouse('mouseMoved', Math.round(to.x + (back.x - to.x) * i / 8), Math.round(to.y + (back.y - to.y) * i / 8),
                  {button: 'left', buttons: 1});
      await sleep(30);
    }
    to = back;
  }
  await mouse('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(800);
  return mid;
}

// Window geometry (UI DevTools) and the latest window dump.
async function geometry() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: [], sidebars: [], wins: []};
  const walk = n => {
    if (attr(n, 'class') === 'ContentsWebView') found.pages.push(n);
    // The sidebar's page: its web view, or else its region (docked, the
    // page starts where the region does).
    if (attr(n, 'class') === 'LoaferSidebarWebView') found.sidebars.unshift(n);
    if (attr(n, 'class') === 'VerticalTabStripRegionView') found.sidebars.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget') found.wins.push(n);
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {win: await b(found.wins[0]), sidebar: found.sidebars.length ? await b(found.sidebars[0]) : null};
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) { out.page = r; break; } }
  ui.close();
  return out;
}
// The page drop catcher (LOAF-126): whether it is up, and where. UI
// DevTools gives a widget's visibility among its layer's properties.
async function catcher() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let node = null;
  const walk = n => {
    const a = n.attributes || []; const i = a.indexOf('name');
    if (!node && n.nodeName === 'Widget' && i >= 0 && a[i + 1] === 'LoaferPageDropCatcher') node = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  let out = {up: false};
  if (node) {
    const props = ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: node.nodeId})).result?.matchedCSSRules || [])
        .flatMap(m => m.rule.style.cssProperties);
    out = {up: props.some(p => p.name === 'visible' && p.value === 'true'),
           bounds: (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen};
  }
  ui.close();
  return out;
}
async function frame() {
  await sleep(300);
  const f = fs.readdirSync(dumpDir).filter(n => n.endsWith('.png'))
      .map(n => ({n, t: fs.statSync(`${dumpDir}/${n}`).mtimeMs, s: fs.statSync(`${dumpDir}/${n}`).size}))
      .filter(x => x.s > 20000).sort((a, b) => b.t - a.t)[0];
  return decodePng(fs.readFileSync(`${dumpDir}/${f.n}`));
}
// The floating card's colour: the ghost's card (--navy-2, a color-mix()),
// under the row as captured on the press -- with the pointer on it, so its
// hover tint (--hover) -- at the ghost's 95 % over the white page.
const card = await c.eval(`(() => {
    const resolve = v => { const d = document.createElement('div'); d.style.color = v; document.body.appendChild(d);
                           const col = getComputedStyle(d).color; d.remove(); return col; };
    const x = document.createElement('canvas').getContext('2d');
    x.fillStyle = resolve('var(--navy-2)'); x.fillRect(0, 0, 1, 1);
    x.fillStyle = resolve('var(--hover)'); x.fillRect(0, 0, 1, 1);
    const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
    return [r, g, b].map(v => Math.round(v * 0.95 + 255 * 0.05)); })()`);
const near = (p, q, d) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) <= d;

// Two tabs in the window: A, and B with something in its page to tell it's
// the same page later.
await br.send('Target.createTarget', {url: `${origin}/json/version?A`});
await br.send('Target.createTarget', {url: `${origin}/json/version?B`});
const bTarget = await until(async () => (await targets()).find(t => (t.url || '').endsWith('?B')));
{
  const bc = cdp(bTarget.webSocketDebuggerUrl); await bc.ready;
  await until(() => bc.eval(`document.readyState === 'complete'`));
  await bc.eval(`window.__kept = 'still me', 1`);
  bc.close();
}
await until(() => c.eval(`!!${rowText('?A')} && !!${rowText('?B')}`));
await sleep(500);

// --- LOAF-122: the dragged row over the page -------------------------------------
const g = await geometry();
// The middle of the page, in the sidebar page's coordinates.
const pageMid = {x: Math.round(g.page.x + g.page.width / 2 - g.sidebar.x), y: Math.round(g.page.y + g.page.height / 2 - g.sidebar.y)};
// A pin let go outside the pinned area is unpinned (LOAF-121), so its drag
// goes back over itself before the release: |back|.
async function ghostOverPage(label, fromExpr, back = false) {
  const from = await centre(fromExpr);
  const orderBefore = await c.eval(`[...document.querySelectorAll('.pinned-list .t, .today-list .t')].map(t => t.textContent.trim()).join('|')`);
  const seen = await drag(from, pageMid, async () => {
    const img = await frame();
    // On the card, left of the favicon: its top left is 18px left of the
    // pointer, and the row's padding starts it.
    const at = img.px(g.page.x + g.page.width / 2 - 10 - g.win.x, g.page.y + g.page.height / 2 - g.win.y);
    const inPage = await c.eval(`(() => { const e = document.querySelector('.drag-ghost'); return e ? getComputedStyle(e).visibility : 'none'; })()`);
    return {at, inPage, catcher: await catcher()};
  }, back ? from : undefined);
  const after = (await frame()).px(g.page.x + g.page.width / 2 - 10 - g.win.x, g.page.y + g.page.height / 2 - g.win.y);
  const orderAfter = await c.eval(`[...document.querySelectorAll('.pinned-list .t, .today-list .t')].map(t => t.textContent.trim()).join('|')`);
  check(near(seen.at, card, 24) && seen.inPage === 'hidden',
        `${label} dragged over the page: it floats there, the ghost's card under the row as grabbed (${hex(seen.at)} for ${hex(card)}; the page's own ghost ${seen.inPage})`);
  const k = seen.catcher, kb = k.bounds;
  check(k.up && kb && kb.x >= g.sidebar.x + g.sidebar.width - 1 && kb.x <= g.page.x &&
        kb.x + kb.width >= g.page.x + g.page.width && kb.height >= g.page.height,
        `while it's dragged, a catcher covers the page right of the sidebar, to take a drop there (${JSON.stringify(k)})`);
  check(!(await catcher()).up, "and it's gone once the drag is over, clear of the page's clicks");
  check(!near(after, card, 24) && orderAfter === orderBefore,
        `${back ? 'let go back on itself' : 'dropped on the page'}: the ghost is gone and nothing moved (${hex(after)}; ${orderAfter === orderBefore ? 'same order' : orderAfter})`);
}
await ghostOverPage('a tab', rowText('?A'));
await ghostOverPage('a pin', pinRow, true);

// --- LOAF-123: out of the window ------------------------------------------------------
// Past the window's right edge, in the sidebar page's coordinates.
const outside = {x: Math.round(g.win.x + g.win.width + 60 - g.sidebar.x), y: pageMid.y};
{
  const held = await drag(await centre(rowText('?B')), outside, async () => {
    const img = await frame();
    // Where the card would be, just inside the window's right edge.
    const edge = img.px(g.win.width - 12, g.page.y + g.page.height / 2 - g.win.y);
    // Headless has no desktop drag to hand it to (LOAF-125): the page's own
    // drag goes on, and the new window comes on the release.
    return {edge, windows: (await windows()).size};
  });
  const hidden = held.edge;
  check(held.windows === 1, `with no desktop drag to hand it to (headless), nothing opens before the release (${held.windows} windows while held)`);
  const w = await until(async () => { const x = await windows(); return x.size === 2 ? x : null; });
  const other = w && [...w.entries()].find(([id]) => id !== winId);
  const moved = other?.[1].pages.find(p => p.url.endsWith('?B'));
  let kept = null;
  if (moved) {
    const mc = cdp(moved.webSocketDebuggerUrl); await mc.ready;
    kept = await mc.eval('window.__kept');
    mc.close();
  }
  check(!!other && other[1].pages.length === 1 && !!moved && w && w.size === 2,
        `a tab let go outside the window opens alone in a new window (${w ? w.size : 1} windows; new one: ${other ? other[1].pages.map(p => p.url).join(', ') : 'none'})`);
  check(kept === 'still me', `the same page, not reloaded: what was set in it is still there (${kept})`);
  check(await c.eval(`!${rowText('?B')}`), 'and the old window no longer lists it');
  check(!near(hidden, card, 24), `past the window's edge the ghost hides (${hex(hidden)} at the edge)`);
  const otherSidebar = other ? await newSidebar() : null;
  if (other && otherSidebar) {
    const oc = cdp(otherSidebar.webSocketDebuggerUrl); await oc.ready;
    await until(() => oc.eval(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'New window'`));
    const view = await oc.eval(`({space: document.querySelector('#space-head .space-name')?.textContent.trim(),
        tabs: [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent.trim())})`);
    check(view.space === 'New window' && view.tabs.length === 1 && view.tabs[0].endsWith('?B'),
          `the new window has a space of its own, "New window", listing the tab (${JSON.stringify(view)})`);
    check(await oc.eval(`document.documentElement.style.getPropertyValue('--accent')`) === '#1e2b4a',
          `in dark blue (${await oc.eval(`document.documentElement.style.getPropertyValue('--accent')`)})`);
    const bare = await oc.eval(`({spaces: getComputedStyle(document.querySelector('#spaces')).visibility,
        plus: getComputedStyle(document.querySelector('#newspace')).visibility,
        listed: document.querySelectorAll('#spaces .sp').length})`);
    check(bare.spaces === 'hidden' && bare.plus === 'hidden' && bare.listed === 1,
          `its only space: no switcher and no "+" (${JSON.stringify(bare)})`);
    // Its name opens its own editor since LOAF-127 (it opened none before):
    // "Edit window", whose look the next such windows take. Cancelled here.
    await oc.eval(`document.querySelector('#space-head').click(), 1`);
    await sleep(300);
    const editor = await oc.eval(`({open: !document.querySelector('#space-sheet').hidden,
        title: document.querySelector('#sheet-title').textContent})`);
    check(editor.open && editor.title === 'Edit window',
          `and its name opens its own editor, "Edit window" (LOAF-127; ${JSON.stringify(editor)})`);
    await oc.eval(`document.querySelector('#sheet-cancel').click(), 1`);
    await sleep(300);
    const mine = await c.eval(`({names: [...document.querySelectorAll('#spaces .sp')].map(b => b.title),
        head: document.querySelector('#space-head .space-name').textContent.trim()})`);
    check(mine.names.length === 1 && mine.names[0] === 'Home' && mine.head === 'Home',
          `the main window's spaces don't list it, and it is still in its own (${JSON.stringify(mine)})`);
    // Its only tab out too: that window stays, on the empty window.
    const ob = await oc.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(r => r.querySelector('.t').textContent.trim().endsWith('?B')).getBoundingClientRect();
        return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
    const og = {w: await oc.eval('innerWidth')};
    await oc.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...ob});
    await oc.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...ob, button: 'left', buttons: 1, clickCount: 1});
    await sleep(150);
    for (let i = 1; i <= 16; i++) {
      await oc.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: ob.x + Math.round((3000 - ob.x) * i / 16), y: ob.y, button: 'left', buttons: 1});
      await sleep(30);
    }
    await sleep(400);
    await oc.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 3000, y: ob.y, button: 'left', buttons: 0, clickCount: 1});
    const w3 = await until(async () => { const x = await windows(); return x.size === 3 ? x : null; });
    const left = w3 && w3.get(other[0]);
    check(!!w3 && !!left && left.pages.length === 1 && left.pages[0].url.startsWith('about:blank'),
          `the window whose last tab went out stays, on the empty window (${w3 ? w3.size : '?'} windows; it shows ${left ? left.pages.map(p => p.url).join(', ') : 'nothing'})`);
    const still = await oc.eval(`({space: document.querySelector('#space-head .space-name')?.textContent.trim(),
        accent: document.documentElement.style.getPropertyValue('--accent')})`);
    check(still.space === 'New window' && still.accent === '#1e2b4a',
          `still in "New window", in dark blue (${JSON.stringify(still)})`);
    // That window out of the way: it's the only one on its own.
    await newSidebar();
    oc.close();
  }
}

// A pin with its tab: the pin stays, its tab goes to a new window.
{
  await c.eval(`(${pinRow}).click(), 1`);
  await until(() => c.eval(`${pinRow}.classList.contains('live')`));
  await sleep(500);
  const before = (await windows()).size;
  await drag(await centre(pinRow), outside);
  const w = await until(async () => { const x = await windows(); return x.size === before + 1 ? x : null; });
  const fresh = w && [...w.entries()].find(([, v]) => v.pages.some(p => p.url.endsWith('?pin')));
  const freshSidebar = fresh ? await newSidebar() : null;
  let there = null;
  if (freshSidebar) {
    const fc = cdp(freshSidebar.webSocketDebuggerUrl); await fc.ready;
    there = await until(() => fc.eval(`(() => { const t = [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent.trim());
        return t.length ? {today: t, pins: document.querySelectorAll('.pinned-list .pin-slot').length} : null; })()`), 4000);
    fc.close();
  }
  check(!!fresh && fresh[0] !== winId && there && there.pins === 0 && there.today.length === 1 &&
        await c.eval(`!!${pinRow} && !${pinRow}.classList.contains('live')`),
        `a pin dragged out: its tab moves to a new window, an ordinary tab there; here the pin stays, closed (${JSON.stringify(there)})`);
}

// The pin, closed here now: dragged out, its URL opens in a new window,
// bound to it; here it stays closed.
{
  const before = (await windows()).size;
  const pinTabs = async () => (await targets()).filter(t => (t.url || '').endsWith('?pin')).length;
  const tabsBefore = await pinTabs();
  await drag(await centre(pinRow), outside);
  const w = await until(async () => { const x = await windows(); return x.size === before + 1 ? x : null; });
  const freshSidebar = w ? await newSidebar() : null;
  let there = null;
  if (freshSidebar) {
    const fc = cdp(freshSidebar.webSocketDebuggerUrl); await fc.ready;
    there = await until(() => fc.eval(`(() => { const t = [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent.trim());
        return t.length ? {today: t, pins: document.querySelectorAll('.pinned-list .pin-slot').length} : null; })()`), 4000);
    fc.close();
  }
  check(!!w && await pinTabs() === tabsBefore + 1 && there && there.pins === 0 && there.today.length === 1 &&
        await c.eval(`!!${pinRow} && !${pinRow}.classList.contains('live')`),
        `a closed pin dragged out opens its URL in a new window, an ordinary tab there; here it stays closed (${JSON.stringify(there)})`);
}

// --- LOAF-126: onto another window's sidebar ------------------------------------------
// A tab dragged out of this window and dropped on another window's sidebar
// moves there, to the slot. The other sidebar gets the drag's dragover and
// drop as the page's own events -- what the desktop's drag brings it on a
// real desktop, where that delivery is checked by hand -- while the tab is
// held out of this window.
{
  // Two more tabs in this window. New tabs open in the window used last, so
  // A is duplicated from this sidebar's menu -- the copy opens here -- and
  // the copy sent on.
  const openHere = async letter => {
    const known = new Set((await targets()).map(t => t.id));
    await c.eval(`(() => { const r = ${rowText('?A')}; const b = r.getBoundingClientRect();
        r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return 1; })()`);
    await sleep(150);
    await c.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === 'Duplicate').click(), 1`);
    const copy = await until(async () => (await targets()).find(t => !known.has(t.id) && t.type === 'page'));
    const cc = cdp(copy.webSocketDebuggerUrl); await cc.ready;
    await cc.send('Page.navigate', {url: `${origin}/json/version?${letter}`});
    cc.close();
  };
  await openHere('C');
  await openHere('D');
  await until(() => c.eval(`!!${rowText('?C')} && !!${rowText('?D')}`));
  // D out into a window of its own: the one to drop on.
  await drag(await centre(rowText('?D')), outside);
  const targetT = await newSidebar();
  const tc = targetT && cdp(targetT.webSocketDebuggerUrl);
  if (tc) await tc.ready;
  const dRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith('?D'))`;
  await until(() => tc.eval(`!!${dRow}`));
  // Just above D's row: the slot goes before it.
  const at = await tc.eval(`(() => { const r = (${dRow}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + 4)}; })()`);
  const before = (await windows()).size;
  const fire = type => tc.eval(`document.elementFromPoint(${at.x}, ${at.y}).dispatchEvent(new DragEvent('${type}',
      {bubbles: true, cancelable: true, clientX: ${at.x}, clientY: ${at.y}, dataTransfer: new DataTransfer()})), 1`);
  const seen = await drag(await centre(rowText('?C')), outside, async () => {
    await fire('dragover');
    await sleep(300);
    const slot = await tc.eval(`!!document.querySelector('.today-list .drop-slot')`);
    await fire('drop');
    await sleep(800);
    return {slot};
  });
  await sleep(500);
  const texts = await tc.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim())`);
  const ci = texts.findIndex(t => t.endsWith('?C')), di = texts.findIndex(t => t.endsWith('?D'));
  check(seen.slot, 'over another window\'s sidebar, it shows the slot where the tab would land');
  check(ci >= 0 && ci < di && await c.eval(`!${rowText('?C')}`) && (await windows()).size === before,
        `dropped there, the tab moves into that window, at the slot, and no window opens (${texts.join(', ')})`);

  // And back: D and C dragged from that window onto this one's sidebar
  // join the space on screen here, and that window stays, on the empty
  // window, still "New window" (LOAF-124).
  const aTop = await c.eval(`(() => { const r = (${rowText('?A')}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + 4)}; })()`);
  const fireHere = type => c.eval(`document.elementFromPoint(${aTop.x}, ${aTop.y}).dispatchEvent(new DragEvent('${type}',
      {bubbles: true, cancelable: true, clientX: ${aTop.x}, clientY: ${aTop.y}, dataTransfer: new DataTransfer()})), 1`);
  const tRow = t => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith(${JSON.stringify(t)}))`;
  for (const t of ['?D', '?C']) {
    const from = await tc.eval(`(() => { const r = (${tRow(t)}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
    const tm = (type, x, y, extra = {}) => tc.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
    await tm('mouseMoved', from.x, from.y);
    await tm('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
    await sleep(150);
    for (let i = 1; i <= 16; i++) {
      await tm('mouseMoved', from.x + Math.round((3000 - from.x) * i / 16), from.y, {button: 'left', buttons: 1});
      await sleep(30);
    }
    await sleep(400);
    await fireHere('dragover');
    await sleep(300);
    await fireHere('drop');
    await sleep(800);
    await tm('mouseReleased', 3000, from.y, {button: 'left', buttons: 0, clickCount: 1});
    await sleep(800);
  }
  const home = await c.eval(`({head: document.querySelector('#space-head .space-name').textContent.trim(),
      tabs: [...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim())})`);
  const away = await tc.eval(`({head: document.querySelector('#space-head .space-name')?.textContent.trim(),
      tabs: document.querySelectorAll(${JSON.stringify(TODAY)}).length})`);
  const wNow = await windows();
  check(home.head === 'Home' && home.tabs.some(t => t.endsWith('?D')) && home.tabs.some(t => t.endsWith('?C')) &&
        (await windows()).size === before,
        `dragged back onto this window's sidebar, they join its space on screen (${JSON.stringify(home)})`);
  check(away.head === 'New window' && away.tabs === 0,
        `the window they left stays, empty, still "New window" (${JSON.stringify(away)}; ${wNow.size} windows)`);

  // --- LOAF-128: onto another window's pinned area --------------------------------
  // The page's own events again, over the pinned area this time: the mark a
  // drag inside the window shows, and a pin where it was let go.
  const pointIn = (cc, sel, rel) => cc.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
      return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height * ${rel})}; })()`);
  const dropOn = (cc, p) => async () => {
    const fire = type => cc.eval(`document.elementFromPoint(${p.x}, ${p.y}).dispatchEvent(new DragEvent('${type}',
        {bubbles: true, cancelable: true, clientX: ${p.x}, clientY: ${p.y}, dataTransfer: new DataTransfer()})), 1`);
    await fire('dragover');
    await sleep(300);
    const marked = await cc.eval(`!!document.querySelector('.pinned-list .drop-before, .pinned-list .drop-after, .pinned-list .drop-into, .pinned-list.drop-target')`);
    const slot = await cc.eval(`!!document.querySelector('.today-list .drop-slot')`);
    await fire('drop');
    await sleep(1000);
    return {marked, slot};
  };
  const pins = cc => cc.eval(`[...document.querySelectorAll('.pinned-list .pin-slot, .pinned-list .folder')].map(r =>
      (r.classList.contains('folder') ? 'folder:' : 'pin:') + r.querySelector('.t, .fname, .name')?.textContent.trim() +
      '@' + (r.dataset.parent || 0) + (r.classList.contains('live') ? '*' : ''))`);
  // A tab from this window onto that window's empty pinned area: a pin of
  // its space, open as its tab.
  {
    const seen = await drag(await centre(rowText('?D')), outside, dropOn(tc, await pointIn(tc, '.pinned-list', 0.5)));
    const there = await until(async () => { const p = await pins(tc); return p.length ? p : null; });
    check(seen.marked && !seen.slot, `over another window's pinned area it's marked there, with no slot in Today (${JSON.stringify(seen)})`);
    check(there && there.length === 1 && there[0].startsWith('pin:') && there[0].endsWith('*') &&
          await tc.eval(`document.querySelectorAll(${JSON.stringify(TODAY)}).length`) === 0 && await c.eval(`!${rowText('?D')}`),
          `dropped there, the tab is pinned in that window, open as its tab, and gone from here (${JSON.stringify(there)})`);
  }
  // That pin, dragged back onto this window's folder: a new pin, in the
  // folder, with the pin's name; the pin over there stays, closed.
  {
    const folder = '.pinned-list .folder[data-folder="20"]';
    await drag(await pointIn(tc, '.pinned-list .pin-slot', 0.5), {x: 3000, y: 300},
               dropOn(c, await pointIn(c, folder, 0.5)), undefined, tc);
    const here = await pins(c);
    const there = await pins(tc);
    check(here.some(p => p.startsWith('pin:') && p.includes('?D') && p.includes('@20') && p.endsWith('*')),
          `a pin from another window dropped on a folder here: a pin in that folder, open as its tab (${JSON.stringify(here)})`);
    check(there.length === 1 && !there[0].endsWith('*'), `and the pin over there stays, closed (${JSON.stringify(there)})`);
  }
  tc.close();
}

// A pin dragged into another window showing its space, onto the folder
// there: moved into the folder, as inside the window -- not a second pin --
// and, closed, it stays closed (LOAF-128).
{
  await br.send('Target.createTarget', {url: `${origin}/json/version?other`, newWindow: true});
  const nt = await newSidebar();
  const nc = nt && cdp(nt.webSocketDebuggerUrl);
  if (nc) await nc.ready;
  const folder = '.pinned-list .folder[data-folder="20"]';
  await until(() => nc.eval(`!!document.querySelector(${JSON.stringify(folder)})`));
  const pinTabs = async () => (await targets()).filter(t => (t.url || '').endsWith('?pin')).length;
  const tabsBefore = await pinTabs();
  const p = await nc.eval(`(() => { const r = document.querySelector(${JSON.stringify(folder)}).getBoundingClientRect();
      return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
  const fire = type => nc.eval(`document.elementFromPoint(${p.x}, ${p.y}).dispatchEvent(new DragEvent('${type}',
      {bubbles: true, cancelable: true, clientX: ${p.x}, clientY: ${p.y}, dataTransfer: new DataTransfer()})), 1`);
  await drag(await centre(pinRow), outside, async () => { await fire('dragover'); await sleep(300); await fire('drop'); await sleep(1000); });
  await sleep(500);
  const named = await c.eval(`[...document.querySelectorAll('.pinned-list .pin-slot')].filter(r => r.querySelector('.t').textContent.trim() === 'Pinned')
      .map(r => ({parent: r.dataset.parent, live: r.classList.contains('live')}))`);
  check(named.length === 1 && named[0].parent === '20' && !named[0].live && await pinTabs() === tabsBefore,
        `a pin dragged into another window of its space, onto a folder: moved into it, one pin still, closed (${JSON.stringify(named)}; ${await pinTabs()} tabs on its page, ${tabsBefore} before)`);
  nc.close();
}

// Released inside the window: nothing changes.
{
  const before = (await windows()).size;
  await drag(await centre(rowText('?A')), pageMid);
  await sleep(800);
  check((await windows()).size === before && await c.eval(`!!${rowText('?A')}`),
        'released inside the window, no new window, the tab where it was');
}

check(thrown.length === 0, `the sidebar threw nothing (${thrown.length ? thrown.join('; ') : 'clean'})`);
process.exit(failures ? 1 : 0);
