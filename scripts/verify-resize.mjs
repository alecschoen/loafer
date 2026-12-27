#!/usr/bin/env node
// The resizable sidebar (LOAF-86): the handle on the sidebar's last 12 px, up
// to the page. The width follows a drag of it and the page beside it gives
// way; it stops at 150 and 500 (Zen's range) and never collapses; a
// double-click goes back to 240. The widths here are 14 more, the room beside
// the page that is the sidebar's (LOAF-597). Narrower than its five buttons, the top
// row keeps ⋯ and ▯, and ← → ↻ are in the ⋯ menu. Each window has its own
// width, and a new window opens at the width of the one changed last. A
// restart brings a window back at its own width.
//
// Two phases, run against one profile by verify-sidebar.sh:
//
// On hover the handle shows a 48 px pill in its middle, as a split's grip
// is, in a selected row's colour (LOAF-175).
//   node scripts/verify-resize.mjs <devtools-port> <ui-devtools-port> setup <origin> [dump-dir]
//   node scripts/verify-resize.mjs <devtools-port> <ui-devtools-port> check <origin>
// With a dump dir (--ozone-dump-file), the handle's line on hover is read
// from a window dump too (LOAF-145).
// The handle is a native view over the sidebar's page;
// it is dragged with UI DevTools' synthetic mouse events (the setup launch
// has them on).
import fs from 'node:fs';
import {decodePng, diff, hex} from './lib/png.mjs';

const [port, uiPort, phase, origin, dumpDir] = process.argv.slice(2);
if (!port || !uiPort || !phase || !origin) { console.error('usage: see the header'); process.exit(2); }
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
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${phase}: ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');
const seen = new Set();
async function newSidebar() {
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !seen.has(t.id)));
  if (!t) return null;
  seen.add(t.id);
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
// A page tab's target, by the end of its URL.
async function page(tail) {
  const t = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').endsWith(tail)));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
const width = c => c.eval('window.innerWidth');

// The handles (one per window, in the order the windows were made), the
// sidebar regions and pages, in screen coordinates, over UI DevTools. Node
// ids belong to the connection that read them: |fn| runs on it.
async function ui(fn) {
  const c = cdp(`ws://127.0.0.1:${uiPort}/0`); await c.ready;
  const doc = (await c.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const all = cls => { const out = []; const walk = n => { if (attr(n, 'class') === cls) out.push(n); (n.children || []).forEach(walk); }; walk(doc); return out; };
  const bounds = async n => (await c.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  try { return await fn({c, all, bounds}); } finally { c.close(); }
}
const mouse = (c, node, type, x, y) => c.send('DOM.dispatchMouseEvent', {nodeId: node.nodeId,
    event: {type, x: Math.round(x), y: Math.round(y), button: type === 'mouseMoved' ? 'none' : 'left', wheelDirection: 'none'}});
// A press on window |which|'s handle, carried |dx| sideways in steps and
// released; |during| runs half way. The handle moves with the width: each
// move is aimed from where it is now.
async function drag(which, dx, during) {
  await ui(async ({c, all, bounds}) => {
    const handles = all('LoaferResizeHandle');
    const h = handles.at(which);
    if (!h) return;
    const b0 = await bounds(h);
    const x0 = b0.x + b0.width / 2, y = b0.height / 2;
    await mouse(c, h, 'mousePressed', b0.width / 2, y);
    for (let i = 1; i <= 10; i++) {
      const b = await bounds(h);
      await mouse(c, h, 'mouseDragged', x0 + dx * i / 10 - b.x, y);
      await sleep(40);
      if (i === 5 && during) await during();
    }
    const b = await bounds(h);
    await mouse(c, h, 'mouseReleased', x0 + dx - b.x, y);
  });
}
async function dragTo(c, dx, want, which = 0) {
  await drag(which, dx);
  await until(async () => (await width(c)) === want, 4000);
  return width(c);
}

const main = await newSidebar();
if (!main) { check(false, 'the sidebar'); process.exit(1); }

if (phase === 'setup') {
  await br.send('Target.createTarget', {url: `${origin}/json/version?A`});
  const a = await page('?A');
  await sleep(800);
  const w0 = await width(main), p0 = await width(a);
  check(w0 === 254, `the sidebar opens at 254, up to the page (${w0})`);

  // The handle: the sidebar's last 12 pixels, up to the page.
  const gap = await ui(async ({all, bounds}) => ({
    handle: await bounds(all('LoaferResizeHandle')[0]),
    region: await bounds(all('VerticalTabStripRegionView')[0]),
    page: (await Promise.all(all('ContentsWebView').map(bounds))).find(b => b.width)}));
  check(gap.handle && gap.handle.width === 12 && gap.region.x + gap.region.width === gap.page.x && gap.handle.x + gap.handle.width === gap.page.x &&
        gap.handle.height === gap.region.height,
        `the sidebar reaches the page, the handle its last 12 px (${JSON.stringify(gap)})`);

  // On hover, the split's grip (LOAF-175): a pill 48 px long in the middle
  // of the gap, in a selected row's colour -- not at rest, and only in the
  // middle.
  if (dumpDir) {
    const frame = async () => {
      await main.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; 1`);
      await sleep(300);
      await main.eval(`document.body.style.backgroundColor = ''; 1`);
      await sleep(600);
      for (const f of fs.readdirSync(dumpDir)) {
        try { const img = decodePng(fs.readFileSync(`${dumpDir}/${f}`)); if (img.width >= 1000) return img; } catch {}
      }
      return null;
    };
    const hover = type => ui(async ({c, all}) => {
      const h = all('LoaferResizeHandle')[0];
      await c.send('DOM.dispatchMouseEvent', {nodeId: h.nodeId, event: {type, x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
    });
    // Window dump coordinates: the page's left edge and middle, from the
    // gap's bounds (the window's origin is its top-left, UI DevTools' 10,10).
    const px0 = gap.page.x - 10, midY = gap.page.y - 10 + Math.round(gap.page.height / 2);
    const rest = await frame();
    const restPx = rest && rest.px(px0 + 4, midY);
    await hover('mouseEntered');
    await sleep(400);
    const on = await frame();
    await hover('mouseExited');
    // The gap's middle, sideways: where the pill is.
    const gx = px0 - Math.round((gap.page.x - gap.handle.x) / 2);
    const gapPx = on && on.px(gx, midY - 60);
    // A selected row's colour (LOAF-175): white at 72% over a space with
    // dark text, 16% over one with light text -- whichever this one is.
    const tints = gapPx ? [0.72, 0.16].map(a => gapPx.map(c => Math.round(c + (255 - c) * a))) : [];
    const inGap = on && on.px(gx, midY), onPage = on && on.px(px0 + 1, midY);
    const tint = tints.sort((a, b) => diff(inGap, a) - diff(inGap, b))[0];
    const tipTop = on && on.px(gx, midY - 20), tipBottom = on && on.px(gx, midY + 20);
    const above = on && on.px(gx, midY - 32), below = on && on.px(gx, midY + 32);
    check(!!rest && !!on && diff(restPx, rest.px(px0 + 40, midY)) <= 8,
          `at rest the page's edge is the page (${restPx && hex(restPx)})`);
    check(!!on && !!tint && diff(inGap, tint) <= 8 && diff(onPage, restPx) <= 8,
          `hovered, a pill in the middle of the gap, in a selected row's colour (${inGap && hex(inGap)}, for ${tint && hex(tint)} over the gap ${gapPx && hex(gapPx)}; the page beside it ${onPage && hex(onPage)})`);
    check(!!on && !!tint && diff(tipTop, tint) <= 8 && diff(tipBottom, tint) <= 8 &&
          diff(above, gapPx) <= 6 && diff(below, gapPx) <= 6,
          `48 px long, as a split's grip: its colour 20 px up and down, the gap 32 (${[tipTop, tipBottom, above, below].map(c => c && hex(c)).join(' ')})`);
  }

  // Mid-drag: the width follows before the release.
  let mid = 0;
  await drag(0, 100, async () => { mid = await until(async () => { const w = await width(main); return w === 304 && w; }, 2000); });
  check(mid === 304, `while dragging, the sidebar follows the pointer (${mid || await width(main)}, for 304)`);
  await until(async () => (await width(main)) === 354, 4000);
  const w1 = await width(main), p1 = await until(async () => { const p = await width(a); return p !== p0 && p; }, 3000);
  check(w1 === 354, `dragged 100px right, the sidebar is 354 (${w1})`);
  check(p1 === p0 - 100, `and the page beside it is 100px narrower (${p0} -> ${p1})`);
  const moved = await ui(async ({all, bounds}) => bounds(all('LoaferResizeHandle')[0]));
  check(moved.x === gap.handle.x + 100, `and the handle moved with it (${gap.handle.x} -> ${moved.x})`);

  check(await dragTo(main, 400, 514) === 514, `dragged far right, it stops at 514 (${await width(main)})`);
  const narrow = await dragTo(main, -800, 164);
  check(narrow === 164, `dragged far left, it stops at 164 (${narrow})`);
  check(await main.eval(`getComputedStyle(document.body).display !== 'none' && !!document.querySelector('.today-list')?.getBoundingClientRect().width`),
        'and doesn\'t collapse: the sidebar is still drawn');

  // At its narrowest: the top row fits, ← → ↻ in the ⋯ menu.
  const row = await main.eval(`(() => {
    const ids = ['menu', 'toggle-sidebar', 'back', 'fwd', 'reload'];
    const shown = ids.filter(id => getComputedStyle(document.getElementById(id)).display !== 'none');
    const rs = shown.map(id => document.getElementById(id).getBoundingClientRect());
    const overlap = rs.some((r, i) => i && r.left < rs[i - 1].right);
    const inside = rs.every(r => r.right <= innerWidth);
    return {shown, overlap, inside};
  })()`);
  check(row.shown.join() === 'menu,toggle-sidebar' && !row.overlap && row.inside,
        `at its narrowest the top row keeps ⋯ and ▯, not overlapping, inside (${JSON.stringify(row)})`);
  await main.eval(`document.getElementById('menu').click(), 1`);
  await sleep(200);
  const items = await main.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`);
  check(items?.slice(0, 3).join() === 'Back,Forward,Reload', `and the ⋯ menu starts with Back, Forward, Reload (${items})`);
  await main.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  await sleep(200);
  const wide = await main.eval(`[...document.querySelectorAll('body *')].filter(e => {
      const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 0.5 && getComputedStyle(e).position !== 'fixed'; })
      .map(e => e.id || e.className).slice(0, 5)`);
  check(wide?.length === 0, `nothing reaches past the sidebar's edge at its narrowest (${JSON.stringify(wide)})`);

  // Double-click: the default.
  await ui(async ({c, all, bounds}) => {
    const h = all('LoaferResizeHandle')[0];
    const b = await bounds(h);
    for (let i = 0; i < 2; i++) {
      await mouse(c, h, 'mousePressed', b.width / 2, b.height / 2);
      await mouse(c, h, 'mouseReleased', b.width / 2, b.height / 2);
    }
  });
  await until(async () => (await width(main)) === 254, 3000);
  check(await width(main) === 254, `a double-click on the handle goes back to 254 (${await width(main)})`);
  check(await main.eval(`getComputedStyle(document.getElementById('back')).display !== 'none'`),
        'and the top row has ← → ↻ again');

  // Per window: a new one opens at the width changed last, and each keeps
  // its own.
  await dragTo(main, 60, 314);
  check(await width(main) === 314, `set to 314 (${await width(main)})`);
  await br.send('Target.createTarget', {url: `${origin}/json/version?B`, newWindow: true});
  const second = await newSidebar();
  await until(async () => (await width(second)) > 0);
  await sleep(500);
  check(await width(second) === 314, `a new window opens at 314, the width set last (${await width(second)})`);
  await dragTo(second, -100, 214, -1);
  check(await width(second) === 214, `that window resized to 214 (${await width(second)})`);
  await sleep(300);
  check(await width(main) === 314, `leaves the first at 314 (${await width(main)})`);

  // For the restart: the first window alone, at 314, while the width set
  // last is 214.
  const b = (await targets()).find(t => t.type === 'page' && (t.url || '').endsWith('?B'));
  const bWindow = b && await windowOf(b.id);
  if (b) await br.send('Target.closeTarget', {targetId: b.id});
  await until(async () => {
    for (const t of await targets()) if (isSidebar(t) && await windowOf(t.id) === bWindow) return false;
    return true;
  });
  await sleep(3000);
  await br.send('Browser.close');
  process.exit(failures ? 1 : 0);
}

// check: the window comes back at its own width, not the last one set.
await until(async () => (await width(main)) > 0, 10000);
await sleep(1500);
check(await width(main) === 314, `after a restart the window is back at its own 314, not the 214 set last elsewhere (${await width(main)})`);
process.exit(failures ? 1 : 0);
