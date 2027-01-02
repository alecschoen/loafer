#!/usr/bin/env node
// The hidden sidebar's peek (LOAF-78). With the sidebar hidden, resting the
// pointer on the window's left edge slides it out over the page -- the page
// doesn't move -- and it slides away shortly after the pointer leaves,
// unless something of it is in use; ▯ in it docks it again. Out, it is a
// card beside the page: inset by the page's margin at the top, bottom and
// left, rounded as the page is, with a shadow (LOAF-118).
//
// Also:
//   - out at once in a window, after a delay in F11 (LOAF-404), where the
//     hot zone is the screen's edge and the card lies flush; none in a
//     page's own fullscreen;
//   - the shadow is as deep as the Settings window's, still there 16 px out,
//     and fades round the bottom-left corner, not cut at its edge
//     (LOAF-205);
//   - it slides across the margin and never past the window's edge
//     (LOAF-214), the slide slowed with --loafer-peek-slide-ms so the dumps
//     catch it;
//   - the strip beside the card keeps it out (LOAF-138);
//   - a gradient edited while it's out shows on it at once (LOAF-136);
//   - nothing that takes no input holds it out: the status bubble with a
//     link's address did (LOAF-298).
//
//   node scripts/verify-peek.mjs <devtools-port> <ui-devtools-port> <dump-dir>
// Run by verify-sidebar.sh against a launch with a web page open, UI
// DevTools with its synthetic events, and window dumps (--ozone-dump-file).
// The pointer is UI DevTools' mouse entered and exited, sent to the sidebar's
// region view; the sidebar page's own "pointer over me" is its mouseenter and
// mouseleave, dispatched in it. Where things are is UI DevTools' bounds; what
// is drawn on top, the window dump's pixels.
import fs from 'node:fs';
import {decodePng, diff, hex} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const luma = p => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];

const [port, uiPort, dumpDir] = process.argv.slice(2);
if (!port || !uiPort || !dumpDir) { console.error('usage: see the header'); process.exit(2); }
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
await sleep(2000);

// UI DevTools takes one connection at a time: one per question.
async function views() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    const c = attr(n, 'class');
    if (c === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (c === 'BrowserView' && !found.bv) found.bv = n;
    if (c === 'ContentsWebView') found.pages.push(n);
    // Widgets carry their name, not a class: the window, for the dump's origin.
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const bounds = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {region: await bounds(found.region), bv: await bounds(found.bv)};
  for (const p of found.pages) { const b = await bounds(p); if (b.width) out.page = b; }
  if (found.win) out.win = await bounds(found.win);
  ui.close();
  return out;
}
// Node ids belong to the connection that read the document: find the region
// and send on the same one.
async function mouse(type) {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let region = null;
  const walk = n => {
    const a = n.attributes || [];
    const i = a.indexOf('class');
    if (!region && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') region = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  await ui.send('DOM.dispatchMouseEvent', {nodeId: region.nodeId, event: {type, x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
  ui.close();
}
const enter = () => mouse('mouseEntered');
const exit = () => mouse('mouseExited');
// The view behind the card that covers the strip beside it while it's out
// (LOAF-138): its bounds, and the pointer entering and leaving it.
async function keeper(type) {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let node = null;
  const walk = n => {
    const a = n.attributes || []; const i = a.indexOf('class');
    if (!node && i >= 0 && a[i + 1] === 'PeekKeeper') node = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  let out = null;
  if (node && type) {
    await ui.send('DOM.dispatchMouseEvent', {nodeId: node.nodeId, event: {type, x: 3, y: 200, button: 'none', wheelDirection: 'none'}});
  } else if (node) {
    out = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  }
  ui.close();
  return out;
}
// The sidebar page's own pointer, as it reports it to the peek.
const pagePointer = inside => sidebar.eval(`document.documentElement.dispatchEvent(new MouseEvent('${inside ? 'mouseenter' : 'mouseleave'}')), 1`);
const peekClass = () => sidebar.eval(`document.documentElement.classList.contains('peek')`);

// The window's latest frame: the largest recent dump (bubbles are windows of
// their own, smaller). A read can catch one half-written; try again.
async function frame() {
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

// --- Docked, then hidden ---------------------------------------------------------
const docked = await views();
const width = docked.region.width;
check(width >= 150 && docked.page.x === docked.region.x + width, `docked: the sidebar (${width}px) up to the page beside it`);
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
let v = await until(async () => { const x = await views(); return x.region.width < 50 ? x : null; });
const margin = v ? v.page.x - v.bv.x : 0;
check(v && v.region.x === v.bv.x && v.region.width === margin && margin >= 10,
      `hidden: the region is the hot zone, the bare margin left of the page (${v && JSON.stringify(v.region)}, margin ${margin})`);
const pageHidden = v.page;
await sleep(1200);
const pageColour = (await frame()).px(v.bv.x + 120, v.bv.y + 500);
// Out: the docked width, inset by the margin (LOAF-118).
// 1px into the margin on the left, top and bottom: it covers the page's
// corners rather than repeating their curve.
const isOut = x => x.region.width === width && x.region.x === x.bv.x + margin - 1;

// --- Hover ----------------------------------------------------------------------------
// In a window there's no delay (LOAF-404): the pointer on the edge brings
// it out at once. Out: at its docked width all along (it slides by
// position), and at the window's edge once the slide is done.
// The launch slows the slide to a second: started is the region at its
// docked width, wherever it is on the way.
const entered = Date.now();
await enter();
// The first look, one UI DevTools round trip later, already sees it: a
// delay of 150 ms, as it had, would show the hot zone there.
const first = await views();
const started = Date.now() - entered;
check(first.region.width === width && started < 150,
      `the pointer on the edge: the sidebar starts sliding out at once, no delay (${JSON.stringify(first.region)} at the first look, ${started} ms)`);
v = await until(async () => { const x = await views(); return isOut(x) ? x : null; }, 3000);
check(!!v, `out, at its docked width (${v && JSON.stringify(v.region)})`);
check(v && isOut(v) && JSON.stringify(v.page) === JSON.stringify(pageHidden),
      `over the page, which doesn't move (${v && JSON.stringify(v.page)})`);
check(!!await until(peekClass), 'the sidebar page paints its own background for it');
await sleep(1200);
{
  const img = await frame();
  const over = img.px(v.bv.x + 120, v.bv.y + 500);
  const beyond = img.px(v.bv.x + width + 40, v.bv.y + 500);
  check(diff(over, pageColour) > 40 && diff(beyond, pageColour) < 12,
        `drawn above the page: the sidebar's colour where they overlap, the page past it (over ${over}, beyond ${beyond}, page ${pageColour})`);

  // A card beside the page (LOAF-118): its top and bottom are the page's,
  // its left edge the margin in from the window's.
  check(v.region.y === v.page.y - 1 && v.region.height === v.page.height + 2 && v.region.x === v.bv.x + margin - 1,
        `out, it is inset like the page, 1px past it to cover its corners: top ${v.region.y} (page ${v.page.y}), height ${v.region.height} (page ${v.page.height}), left ${v.region.x - v.bv.x}px in`);
  // Rounded: just inside each right-hand corner is the page, a little further
  // in is the sidebar. Dump pixels are the window's own: less its origin.
  const ox = v.win?.x ?? 0, oy = v.win?.y ?? 0;
  const at = (x, y) => img.px(x - ox, y - oy);
  const r = v.region, right = r.x + r.width - 1, bottom = r.y + r.height - 1;
  const corners = {
    'top right': {edge: at(right - 1, r.y + 1), inside: at(right - 10, r.y + 10)},
    'bottom right': {edge: at(right - 1, bottom - 1), inside: at(right - 10, bottom - 10)},
  };
  for (const [name, c] of Object.entries(corners)) {
    check(diff(c.edge, over) > 40 && diff(c.inside, over) < 12,
          `its ${name} corner is rounded: the page shows in the corner, the sidebar just inside (${hex(c.edge)} / ${hex(c.inside)}, sidebar ${hex(over)})`);
  }
  // No trace of the page along its own corners' arcs, where the card lies
  // over them (LOAF-118): two shapes with the same curve each let part of
  // what is beneath through on their anti-aliased edge, and the page showed
  // as a faint arch. On this space the card and the margin are one colour,
  // so every pixel of that ring must be it.
  {
    const R = 10;  // ContentCornerRadius()
    const ring = [];
    for (const cy of [v.page.y + R, v.page.y + v.page.height - 1 - R]) {
      const cx = v.page.x + R;
      for (let y = cy - R - 1; y <= cy + R + 1; y++) {
        for (let x = cx - R - 1; x <= cx; x++) {
          const d = Math.hypot(x + 0.5 - (cx + 0.5), y + 0.5 - (cy + 0.5));
          const corner = cy < v.page.y + v.page.height / 2 ? y <= cy : y >= cy;
          if (corner && d >= R - 0.8 && d <= R + 0.3) ring.push([x, y]);
        }
      }
    }
    const bleed = ring.map(([x, y]) => at(x, y)).filter(p => diff(p, over) >= 12);
    check(ring.length > 10 && bleed.length === 0,
          `no page showing through along its corners' arcs under the card (${ring.length} pixels, ${bleed.length ? bleed.slice(0, 4).map(hex).join(' ') : 'clean'})`);
  }
  // And lifted: just past its right edge the page is darker (the shadow),
  // further out it is the page again.
  const near = at(right + 3, r.y + r.height / 2), far = at(right + 40, r.y + r.height / 2);
  check(luma(near) < luma(far) - 4, `a shadow just past its right edge (${hex(near)} beside the card, ${hex(far)} further out)`);
  // As deep as the Settings window's (LOAF-205): still there 16px out, where
  // Chromium's faint expand-on-hover shadow had gone.
  const wide = at(right + 16, r.y + r.height / 2);
  check(luma(wide) < luma(far) - 2, `the shadow reaches well out, as the Settings window's does (${hex(wide)} 16px out, ${hex(far)} at 40px)`);
  // Round its bottom-left corner too (LOAF-205): out, the clip lets the
  // shadow into the margin, so it fades there as it does on the right --
  // clipped at the card's edge, it stopped in a hard line. Just either side
  // of that line, under the corner, the shadow is continuous.
  const cutIn = at(r.x + 2, bottom + 6), cutOut = at(r.x - 2, bottom + 6);
  check(Math.abs(luma(cutIn) - luma(cutOut)) < 8,
        `the shadow fades round its bottom-left corner, not cut at its edge (${hex(cutOut)} | ${hex(cutIn)})`);
}

// --- Leaving --------------------------------------------------------------------------
await exit();
await sleep(150);
check((await views()).region.width === width, 'the pointer leaves: it stays for the grace time');
check(!!await until(async () => (await views()).region.width === margin, 2000), 'then it slides away, back to the hot zone');
check(!!await until(async () => !(await peekClass()), 2000), 'and the sidebar page drops its background');

// Back within the grace: it stays.
await enter();
await until(async () => isOut(await views()), 2000);
await exit();
await sleep(120);
await pagePointer(true);  // onto the sidebar page itself
await sleep(900);
check((await views()).region.width === width, 'the pointer back on it within the grace (over the sidebar page) keeps it');
await pagePointer(false);
check(!!await until(async () => (await views()).region.width === margin, 2000), 'and leaving that too, it slides away');

// --- The strip beside the card (LOAF-138) --------------------------------------------
// Out, the card is inset from the window's edge: the strip beside it, where
// the hot zone was, and the margins above and below it keep it out too. A
// pointer resting there used to let it slide away, then reopen it: a
// flicker.
{
  await enter();
  const o = await until(async () => { const x = await views(); return isOut(x) ? x : null; }, 2000);
  await sleep(200);
  const k = await keeper();
  check(!!o && !!k && k.x === o.bv.x && k.x + k.width === o.region.x + o.region.width && k.height >= o.region.height,
        `out, the column from the window's edge to the card's right edge is the peek's too (${JSON.stringify(k)}; card ${o && JSON.stringify(o.region)})`);
  await exit();
  await keeper('mouseEntered');  // off the card, onto the strip beside it
  await sleep(900);
  check((await views()).region.width === width, 'the pointer resting in the strip beside the card keeps it out');
  await keeper('mouseExited');   // onto the page
  check(!!await until(async () => (await views()).region.width === margin, 2000), 'and leaving the strip for the page, it slides away');
}

// --- Sliding across the margin, never past the window's edge (LOAF-214) --------------
// On its way the card used to cross the window's edge too, where the
// window's rounded corners don't clip it: on a real Wayland window its corners
// showed outside them (LOAF-118). Then it was clipped at the page's margin
// line, and came out of a line 10px inside the window, its shadow cut there.
// Now it is clipped at the window's edge: it slides across the margin, its
// shadow with it, and never past that edge. Headless has a 4px frame border
// left of the browser view, outside the clip: in every frame of the slide it
// looks exactly as it does with no card out, while mid-slide the card (or
// its shadow) is seen in the margin strip. The dump is one file, rewritten
// per frame, and the launch slows the slide to a second so frames of it
// can't slip past the poll.
{
  const v0 = await views();
  const ox = v0.win.x, oy = v0.win.y;
  const midY = v0.page.y + Math.round(v0.page.height / 2) - oy;
  // The margin strip, and the frame border left of the browser view.
  const strip = [], border = [];
  for (let x = v0.bv.x - ox; x < v0.bv.x + margin - 1 - ox; x += 2) {
    for (let dy = -300; dy <= 300; dy += 50) strip.push([x, midY + dy]);
  }
  for (let x = 0; x < v0.bv.x - ox; x++) {
    for (let dy = -300; dy <= 300; dy += 50) border.push([x, midY + dy]);
  }
  await sleep(600);
  const bare = await frame();
  const stripBase = strip.map(([x, y]) => bare.px(x, y));
  const borderBase = border.map(([x, y]) => bare.px(x, y));
  await enter();
  const out = await until(async () => { const x = await views(); return isOut(x) ? x : null; }, 3000);
  await sleep(300);
  const cardLeft = out.region.x - ox, cardRight = out.region.x + out.region.width - 1 - ox;
  const cardColour = (await frame()).px(cardLeft + 60, midY);
  let frames = 0, crossing = 0, past = [], last = 0;
  await exit();
  const t0 = Date.now();
  while (Date.now() - t0 < 2500) {
    try {
      const f = fs.readdirSync(dumpDir).filter(n => n.endsWith('.png'))
          .map(n => ({n, t: fs.statSync(`${dumpDir}/${n}`).mtimeMs})).sort((a, b) => b.t - a.t)[0];
      if (f && f.t !== last) {
        last = f.t;
        const img = decodePng(fs.readFileSync(`${dumpDir}/${f.n}`));
        if (img.width >= 1000) {
          frames++;
          // Sliding: gone from its right end.
          const stillOut = diff(img.px(cardRight - 6, midY), cardColour) < 12;
          if (!stillOut) {
            if (strip.some(([x, y], i) => diff(img.px(x, y), stripBase[i]) >= 12)) {
              crossing++;
            }
          }
          border.forEach(([x, y], i) => {
            const p = img.px(x, y);
            if (diff(p, borderBase[i]) >= 12) past.push(`${hex(p)} at ${x},${y}`);
          });
        }
      }
    } catch {}
    await sleep(10);
  }
  check(crossing >= 1 && past.length === 0,
        `sliding away, the card crosses the margin and never the window's edge (${frames} frames, ${crossing} in the margin, ${past.length ? 'past the edge: ' + past.slice(0, 3).join(' ') : 'nothing past the edge'})`);
  await until(async () => (await views()).region.width === margin, 3000);
}

// --- Holds ------------------------------------------------------------------------------
await enter();
await until(async () => isOut(await views()), 2000);
await sidebar.eval(`document.querySelector('#menu').click(), 1`);
await until(() => sidebar.eval(`!!document.querySelector('.ctx')`), 2000);
await exit();
await sleep(1000);
// At least as wide: a menu that doesn't fit the card reaches past it (LOAF-142).
check((await views()).region.width >= width, 'a sidebar menu open keeps it out after the pointer leaves');
await sidebar.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
check(!!await until(async () => (await views()).region.width === margin, 2000), 'and once the menu closes, it slides away');

await enter();
await until(async () => isOut(await views()), 2000);
await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
const panelUp = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sitecontrols')), 4000);
await exit();
await sleep(1000);
check(!!panelUp && (await views()).region.width === width, 'the site-controls panel open keeps it out');
await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
check(!!await until(async () => (await views()).region.width === margin, 3000), 'and once the panel closes, it slides away');

// --- Docking ----------------------------------------------------------------------------
await enter();
await until(async () => isOut(await views()), 2000);
await sleep(300);
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
v = await until(async () => { const x = await views(); return x.page.x === x.region.x + width ? x : null; }, 3000);
check(!!v && v.region.width === width, `▯ in the peek docks it: the page makes room again (${v && JSON.stringify(v.page)})`);
check(!(await peekClass()), 'with no peek background');
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
v = await until(async () => { const x = await views(); return x.region.width === margin ? x : null; }, 3000);
check(!!v && JSON.stringify(v.page) === JSON.stringify(pageHidden), 'hidden again: the hot zone, with no peek left over');

// Put it back as it was for the rest of the suite.
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
await sleep(500);

// --- F11 (LOAF-98) ---------------------------------------------------------------------
// Browser fullscreen used to drop the sidebar's region with the tab strip, so
// nothing could be reached. Now it acts as hidden -- whatever the saved
// setting, which stays docked here -- with the hot zone at the screen's edge,
// a longer delay, the card flush (square on the left, no window buttons); and
// a page's own fullscreen (a video) still keeps nothing on screen.
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  const pageT = (await targets()).find(t => t.type === 'page' && /^https?:/.test(t.url || ''));
  const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: pageT.id})).result;
  const setState = s => br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: s}});
  const docked = await views();
  await setState('fullscreen');
  const fs0 = await until(async () => { const x = await views(); return x.region && x.region.width < 50 && x.page.x === x.bv.x ? x : null; }, 4000);
  check(!!fs0 && fs0.region.x === fs0.bv.x && fs0.region.width === 3 && fs0.page.width === fs0.bv.width,
        `in F11 the sidebar is the 3px hot zone at the screen's edge, the page the full width (${fs0 && JSON.stringify({region: fs0.region, page: fs0.page})})`);
  await enter();
  await sleep(200);
  check((await views()).region.width === 3, 'the pointer on the edge: not yet at 200ms (F11 waits longer)');
  const out = await until(async () => { const x = await views(); return x.region.width === width && x.region.x === x.bv.x ? x : null; }, 3000);
  check(!!out && out.region.y === out.bv.y && out.region.height === out.bv.height,
        `then it slides out over the page, flush with the screen, top to bottom (${out && JSON.stringify(out.region)})`);
  check(await sidebar.eval(`document.documentElement.classList.contains('peek-flush') &&
                            getComputedStyle(document.getElementById('wincontrols')).display === 'none'`),
        'flush: the sidebar page knows it, and hides the window buttons');
  await sleep(1200);
  if (out) {
    const img = await frame();
    const ox = out.win?.x ?? 0, oy = out.win?.y ?? 0;
    const at = (x, y) => img.px(x - ox, y - oy);
    const r = out.region, right = r.x + r.width - 1;
    const colour = at(r.x + 60, r.y + 500);
    const topLeft = at(r.x + 1, r.y + 1), topRight = at(right - 1, r.y + 1);
    check(diff(topLeft, colour) < 12 && diff(topRight, colour) > 40,
          `square on the screen's side, rounded on the page's (top left ${hex(topLeft)}, top right ${hex(topRight)}, sidebar ${hex(colour)})`);
  }
  // Away from it: out at the screen's edge the card appears under the
  // pointer, so the sidebar page has its own "pointer inside" to drop too.
  await exit();
  await pagePointer(false);
  check(!!await until(async () => (await views()).region.width === 3, 3000), 'and it slides away again');
  // A page's fullscreen: nothing of the sidebar, not even the hot zone.
  await setState('normal');
  await until(async () => (await views()).region?.width === docked.region.width, 4000);
  const pg = cdp(pageT.webSocketDebuggerUrl); await pg.ready;
  await pg.send('Runtime.evaluate', {expression: 'document.documentElement.requestFullscreen()', userGesture: true, awaitPromise: true});
  await sleep(1500);
  const tabFs = await views();
  check(!tabFs.region || tabFs.region.width === 0 || tabFs.page.x === tabFs.bv.x && tabFs.page.width === tabFs.bv.width && tabFs.region.width === 0,
        `a page's own fullscreen keeps no sidebar and no hot zone (${JSON.stringify(tabFs.region)})`);
  await pg.send('Runtime.evaluate', {expression: 'document.exitFullscreen()', userGesture: true, awaitPromise: true});
  // Out of F11 and the page's fullscreen: docked again, as it was.
  const back = await until(async () => { const x = await views(); return x.region?.width === docked.region.width && x.page.x === x.region.x + width ? x : null; }, 4000);
  check(!!back, `leaving fullscreen, the sidebar is docked again: the setting was never touched (${back && JSON.stringify(back.region)})`);
}

// --- A gradient edited while peeking (LOAF-136) --------------------------------------
// Peeking, the card paints its own background, and a gradient's is written
// out colour by colour. It kept the colours it opened with while the space
// was edited -- previewed or saved -- until another space and back.
{
  await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);  // hidden again
  await until(async () => (await views()).region.width === margin, 3000);
  await enter();
  await until(async () => isOut(await views()), 2000);
  await sleep(300);
  const sheet = spaceSheet(expr => sidebar.eval(expr));
  const peekBg = () => sidebar.eval(`document.documentElement.style.getPropertyValue('--peek-bg')`);
  const ends = () => sidebar.eval(`[...document.querySelectorAll('#cdot, #cdot2')].map(d => getComputedStyle(d).backgroundColor)`);
  const rgbOf = c => { const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(c || ''); return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : c; };
  // The peek background as the browser resolves it: rgb() for each colour.
  const resolved = () => sidebar.eval(`(() => { const d = document.createElement('div');
      d.style.background = document.documentElement.style.getPropertyValue('--peek-bg'); document.body.appendChild(d);
      const v = getComputedStyle(d).backgroundImage; d.remove(); return v; })()`);
  await sheet.openEdit();
  await sheet.fill({color: '#e06c75', gradient: true});
  await sleep(400);
  let [c1, c2] = (await ends()).map(rgbOf);
  let bg = await resolved();
  check((await peekBg()).includes('linear-gradient') && bg.includes(c1) && bg.includes(c2),
        `previewing a gradient while peeking, the card paints it at once (${bg}; ends ${c1}, ${c2}; peeking ${await peekClass()})`);
  await sheet.fill({color: '#5b8def'});
  await sleep(400);
  [c1, c2] = (await ends()).map(rgbOf);
  bg = await resolved();
  check(bg.includes(c1) && bg.includes(c2), `another colour for the gradient: the card follows (${bg})`);
  await sheet.save();
  await sleep(600);
  bg = await resolved();
  check(bg.includes(c1) && bg.includes(c2), `and saved, it keeps the new gradient, without leaving the space (${bg})`);
}

// --- Nothing of the page holds it out (LOAF-298) ----------------------------------
// The peek stays out while something opened from the sidebar is (a menu, the
// site-controls panel, the command bar): any visible window of the browser's
// own, it counted. The status bubble is one -- a link's address at the
// page's bottom left while the pointer is on it -- and held the peek out:
// Someone closed the tab on screen, moved the pointer onto the page that came
// up, and the peek stayed long after. Here: the pointer off the card and
// onto a link in the page, which the page's own mouse events stand for.
{
  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>links</title><body style="margin:0"><a href="/elsewhere" style="display:block;font-size:80px;line-height:400px;padding-left:300px">a link</a>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const sp = server.address().port;
  const out = async () => { await enter(); return !!await until(async () => isOut(await views()), 3000); };
  // The pointer leaves the card for the page and rests on its link. Gone
  // within the grace, the 1000 ms test slide and some slack.
  const ontoLink = async pg => {
    await exit(); await pagePointer(false);
    for (const [x, y] of [[500, 180], [520, 200], [540, 210]]) {
      await pg.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y}); await sleep(150);
    }
    const t0 = Date.now();
    const gone = await until(async () => (await views()).region.width === margin, 6000);
    return gone ? Date.now() - t0 : null;
  };
  await exit(); await pagePointer(false);
  await until(async () => (await views()).region.width === margin, 4000);

  const shown = (await targets()).find(t => t.type === 'page' && /^https?:/.test(t.url || ''));
  const pg = cdp(shown.webSocketDebuggerUrl); await pg.ready;
  await pg.send('Page.navigate', {url: `http://127.0.0.1:${sp}/a`});
  await sleep(1000);
  check(await out(), 'peeking again, on a page with a link');
  let ms = await ontoLink(pg);
  check(ms !== null && ms < 2500, `the pointer off the card onto a link -- its address in the status bubble -- the peek still goes (${ms === null ? 'still out after 6 s' : `away after ${ms} ms`})`);
  await pg.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 1200, y: 900});
  await sleep(800);

  // The case seen: the tab on screen closed from the card, the next one shows,
  // and the pointer goes onto its link.
  const b = await (await fetch(`${base}/json/new?http://127.0.0.1:${sp}/b`, {method: 'PUT'})).json();
  await sleep(800);
  await fetch(`${base}/json/activate/${shown.id}`);
  await sleep(800);
  check(await out(), 'peeking on the first of two tabs');
  pg.close();
  await fetch(`${base}/json/close/${shown.id}`);
  await sleep(1000);
  const pb = cdp(b.webSocketDebuggerUrl); await pb.ready;
  ms = await ontoLink(pb);
  check(ms !== null && ms < 2500, `the tab on screen closed, the next one shown, the pointer onto its link: the peek goes (${ms === null ? 'still out after 6 s' : `away after ${ms} ms`})`);
  pb.close();
  server.close();
}

process.exit(failures ? 1 : 0);
