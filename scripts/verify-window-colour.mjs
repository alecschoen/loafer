#!/usr/bin/env node
// The space's colour, and a gradient space's gradient, as the window really
// paints them (LOAF-73): read from the headless platform's window dumps
// (--ozone-dump-file), not from any one view's idea of its colour.
//
// The sidebar is see-through and the window paints the colour once, behind
// the sidebar and around the page. The regressions this guards against built
// green and looked right in each view on its own:
// - the sidebar region's own fill, re-set to the frame colour by the tabbed
//   layout on every pass, stood the sidebar on Chrome's default light blue;
// - WebView's clipping window, the page's base colour and the region's
//   outline each put something between the two;
// - Chromium's native tab strip, hidden under the sidebar, came back into
//   view once the sidebar page stopped covering it.
//
// On a gradient space, a menu opened on a row near the top and one near the
// bottom each match the sidebar beside them, and differ (LOAF-216).
//
//   node scripts/verify-window-colour.mjs <devtools-port> <dump-dir>
import fs from 'node:fs';
import {decodePng, hex, rgb, diff} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, dumpDir] = process.argv.slice(2);
if (!port || !dumpDir) { console.error('usage: verify-window-colour.mjs <port> <dump-dir>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {ready, send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// The browser window's latest frame: the largest dump (menus and bubbles are
// windows of their own). Frames are written as they are presented, so a read
// can catch one half-written; try again.
async function frame() {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
          .map(f => ({f, size: fs.statSync(`${dumpDir}/${f}`).size})).sort((a, b) => b.size - a.size);
      const img = decodePng(fs.readFileSync(`${dumpDir}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(250);
  }
  throw new Error(`no window dump in ${dumpDir}`);
}
// Let a change reach the screen and the dump.
const settle = () => sleep(1200);
// The headless platform draws a change the browser makes to the window's own
// paint -- the sheet's preview -- only once something else in the window
// draws: until then its dump showed the old colours, 2 runs in 3 against a
// Release build, while a real desktop repaints at once (LOAF-130). So the
// sidebar page draws a frame, a faint tint for a moment, before the window
// is read.
async function drawn() {
  await ev(c, `document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
  await sleep(300);
  await ev(c, `document.body.style.backgroundColor = ''; true`);
  await settle();
}
// How far from the window's top and bottom edges the right margin is read:
// past the window's rounded corners (LOAF-56), which are see-through.
const EDGE = 40;

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, 'sidebar present'); process.exit(1); }
const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const sheet = spaceSheet(expr => ev(c, expr));
await sleep(2500);
const sidebarWidth = await ev(c, 'innerWidth');

// One row across the lower half of the window, where the sidebar shows
// nothing: from the window's left edge to where the page starts. The page is
// the first sharp step, and starts where the sidebar ends (LOAF-597);
// everything before it must be one smooth paint, and the margin on the page's
// other side the same one.
function row(img) {
  const y = Math.round(img.height * 0.8);
  let edge = -1;
  for (let x = 12; x < img.width / 2; x++) {
    if (diff(img.px(x, y), img.px(x - 1, y)) > 12) { edge = x; break; }
  }
  let step = 0;
  for (let x = 12; x < edge - 1; x++) step = Math.max(step, diff(img.px(x, y), img.px(x - 1, y)));
  return {y, edge, step, left: img.px(20, y), margin: img.px(img.width - 6, y)};
}
const dotColour = sel => ev(c, `(() => { const m = getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor.match(/\\d+/g);
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); })()`);
const accent = () => ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()`);
const nearer = (px, a, b) => diff(px, rgb(a)) < diff(px, rgb(b));

// --- a solid space: one colour behind the sidebar and around the page -------
{
  const img = await frame();
  const r = row(img);
  const want = await accent();
  check(r.edge >= sidebarWidth && r.edge <= sidebarWidth + 6 && r.step <= 2,
        `the sidebar is one paint, no step until the page at x=${r.edge} (sidebar ${sidebarWidth}px wide, largest step ${r.step})`);
  check(diff(r.left, rgb(want)) <= 2 && diff(r.margin, rgb(want)) <= 2,
        `behind the sidebar and in the margin is the space's colour (${hex(r.left)}, ${hex(r.margin)}; space ${want})`);
  const top = img.px(20, 12);
  check(diff(top, rgb(want)) <= 2, `no native tab strip shows through at the sidebar's top (${hex(top)})`);
}

// --- a gradient space --------------------------------------------------------
let from = '', to = '';
{
  await sheet.openNew();
  await sheet.fill({name: 'Glow', color: '#e06c75', gradient: true});
  from = await dotColour('#cdot');
  to = await dotColour('#cdot2');
  await sheet.save();
  await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Glow'`);
  await settle();
  const img = await frame();
  const r = row(img);
  check(r.edge >= sidebarWidth && r.edge <= sidebarWidth + 6 && r.step <= 3,
        `a gradient runs through the sidebar to the page without a seam (page at x=${r.edge}, largest step ${r.step})`);
  const x = img.width - 6;
  const top = img.px(x, EDGE), bottom = img.px(x, img.height - EDGE);
  check(nearer(top, from, to) && nearer(bottom, to, from) && diff(top, bottom) > 20,
        `the window runs from ${from} at the top to ${to} at the bottom (right margin: ${hex(top)} -> ${hex(bottom)})`);
  const side = img.px(20, 30), low = img.px(20, img.height - 60);
  check(nearer(side, from, to) && nearer(low, to, from),
        `the sidebar shows the same gradient (${hex(side)} at its top, ${hex(low)} at its bottom)`);
  // The empty window (the new space has no tabs): the gradient, lighter.
  const lighten = h => '#' + rgb(h).map(v => Math.round(255 * 0.25 + v * 0.75).toString(16).padStart(2, '0')).join('');
  const px = r.edge + 40;
  const pageTop = img.px(px, 40), pageBottom = img.px(px, img.height - 40);
  check(nearer(pageTop, lighten(from), lighten(to)) && nearer(pageBottom, lighten(to), lighten(from)) &&
        diff(pageTop, rgb(lighten(from))) < diff(pageTop, rgb(from)),
        `the empty window is the gradient, lighter (${hex(pageTop)} -> ${hex(pageBottom)}; lighter ends ${lighten(from)}, ${lighten(to)})`);
}

// --- menus on a gradient space (LOAF-216) ---------------------------------------
// A menu takes the slice of the window's gradient it lies over, not one
// colour for the whole space: opened on a row near the top and one near the
// bottom, each matches the sidebar beside it, and the two differ. Real
// right-clicks; the menu's pixels from the window dump, placed by where the
// sidebar page sits in the window.
{
  const opened = [];
  for (let i = 0; i < 24; i++) {
    const t = await (await fetch(`${base}/json/new?${base}/json/version?menu${i}`, {method: 'PUT'})).json();
    opened.push(t.id);
  }
  await settle();
  const version = await (await fetch(`${base}/json/version`)).json();
  const bc = cdp(version.webSocketDebuggerUrl); await bc.ready;
  const win = (await bc.send('Browser.getWindowForTarget', {targetId: sidebar.id}))?.result?.bounds;
  const [sx, sy] = await ev(c, '[screenX, screenY]');
  const ox = sx - (win?.left ?? sx), oy = sy - (win?.top ?? sy);
  const rows = await ev(c, `[...document.querySelectorAll('.tab:not(.pin-slot)')].map(r => { const b = r.getBoundingClientRect(); return [b.left + 40, b.top + b.height / 2]; }).filter(([, y]) => y > 0 && y < innerHeight)`);
  const look = async ([x, y]) => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await c.send('Input.dispatchMouseEvent', {type, x, y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1});
    }
    await settle();
    const m = await ev(c, `(() => { const e = document.querySelector('.ctx'); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; })()`);
    const img = await frame();
    await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); document.body.click(); true`);
    await sleep(400);
    if (!m) return null;
    const midY = Math.round((m[1] + m[3]) / 2);
    // Inside its right padding (no text there), and the sidebar just left of it.
    return {menu: img.px(Math.round(m[2] - 6 + ox), midY + oy), beside: img.px(Math.round(m[0] - 6 + ox), midY + oy)};
  };
  const high = rows.length ? await look(rows[0]) : null;
  const low = rows.length > 1 ? await look(rows[rows.length - 1]) : null;
  check(!!high && !!low && diff(high.menu, high.beside) <= 10 && diff(low.menu, low.beside) <= 10 && diff(high.menu, low.menu) > 12,
        `a menu shows the gradient where it opens: near the top ${high && hex(high.menu)} (sidebar ${high && hex(high.beside)}), near the bottom ${low && hex(low.menu)} (sidebar ${low && hex(low.beside)})`);
  for (const id of opened) await fetch(`${base}/json/close/${id}`);
  await settle();
}

// --- the sheet previews on the window, and Cancel puts it back ---------------
{
  await sheet.openEdit();
  await ev(c, `document.querySelector('#fill-mode [data-fill="solid"]').click(); true`);
  await drawn();
  let img = await frame();
  const x = img.width - 6;
  let top = img.px(x, EDGE), bottom = img.px(x, img.height - EDGE);
  check(diff(top, bottom) <= 2 && diff(top, rgb(from)) <= 2,
        `previewing Solid paints the window ${from} before anything is saved (${hex(top)}, ${hex(bottom)})`);
  await sheet.cancel();
  await drawn();
  img = await frame();
  top = img.px(x, EDGE); bottom = img.px(x, img.height - EDGE);
  check(nearer(top, from, to) && nearer(bottom, to, from),
        `Cancel puts the gradient back (${hex(top)} -> ${hex(bottom)})`);
}

// --- back to a solid space ----------------------------------------------------
{
  await ev(c, `document.querySelector('#spaces .sp[data-space]').click(); true`);
  await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() !== 'Glow'`);
  await settle();
  const img = await frame();
  const want = await accent();
  const x = img.width - 6;
  const top = img.px(x, EDGE), bottom = img.px(x, img.height - EDGE);
  check(diff(top, rgb(want)) <= 2 && diff(bottom, rgb(want)) <= 2,
        `switching to a solid space paints it solid again (${hex(top)}, ${hex(bottom)}; space ${want})`);
}

process.exit(failures ? 1 : 0);
