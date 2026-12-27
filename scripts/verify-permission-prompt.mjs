#!/usr/bin/env node
// A site's prompts, and Chromium's own menus, in Loafer (LOAF-131, LOAF-14).
// A permission prompt opens below the sidebar's search bar, where the site's
// controls are -- not against the window's top edge, where Chromium put it
// for want of a toolbar -- or on the page's corner with the sidebar hidden.
// It is drawn in the space's colours, its text readable on them, and its
// buttons still answer the page. The page's own right-click menu is in its
// window's space colour, each window its own space's, always: "Colour the
// window too" went (LOAF-195).
//
// A camera and microphone request on the light space, the desktop dark,
// shows its preview in a shade of the space, the camera list readable
// (LOAF-198): a fake camera, and --force-dark-mode.
//
//   node scripts/verify-permission-prompt.mjs <devtools-port> <ui-devtools-port> <dump-dir> <origin>
// Run by verify-sidebar.sh with --loafer-headless-prompts (headless, Chromium
// otherwise turns every permission request down unasked), UI DevTools'
// synthetic events, window dumps, and three seeded spaces: a dark one, a
// light one and a gradient, on which the prompt is one colour from its title
// to its buttons (LOAF-595).
import fs from 'node:fs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';

const [port, uiPort, dumpDir, origin] = process.argv.slice(2);
if (!port || !uiPort || !dumpDir || !origin) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DARK = '#1e2b4a', LIGHT = '#f2d479';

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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
const luminance = ([r, g, b]) => {
  const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => { const la = luminance(a), lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');

// UI DevTools: the widgets and views we need, in screen coordinates. Node ids
// belong to the connection that read them, so a click goes on the same one.
async function ui(fn) {
  const c = cdp(`ws://127.0.0.1:${uiPort}/0`); await c.ready;
  const doc = (await c.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const bounds = async n => (await c.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  try { return await fn({c, doc, attr, bounds}); } finally { c.close(); }
}
const prompt = () => ui(async ({doc, attr, bounds}) => {
  let widget = null;
  const walk = n => {
    if (!widget && n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || '')) widget = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  return widget ? bounds(widget) : null;
});
const promptGone = async () => !(await prompt());
// The prompt's rightmost button, Allow, or its leftmost, Block.
const answer = allow => ui(async ({c, doc, attr, bounds}) => {
  const buttons = [];
  const walk = (n, inside) => {
    const here = inside || (n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || ''));
    if (here && attr(n, 'class') === 'MdTextButton') buttons.push(n);
    (n.children || []).forEach(ch => walk(ch, here));
  };
  walk(doc, false);
  const placed = [];
  for (const b of buttons) placed.push({b, r: await bounds(b)});
  placed.sort((x, y) => x.r.x - y.r.x);
  const pick = allow ? placed[placed.length - 1] : placed[0];
  if (!pick) return false;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await c.send('DOM.dispatchMouseEvent', {nodeId: pick.b.nodeId,
        event: {type, x: 5, y: 5, button: 'left', wheelDirection: 'none'}});
  }
  return true;
});
const views = () => ui(async ({doc, attr, bounds}) => {
  const found = {pages: []};
  const walk = n => {
    const cls = attr(n, 'class');
    if (cls === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (cls === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const out = {region: await bounds(found.region), win: await bounds(found.win)};
  for (const p of found.pages) { const b = await bounds(p); if (b.width) out.page = b; }
  return out;
});
// The window's latest frame, or the newest dump smaller than a window: a
// menu, a window of its own.
function dumps() {
  return fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(`${dumpDir}/${f}`).mtimeMs, s: fs.statSync(`${dumpDir}/${f}`).size}))
      .filter(x => x.s > 2000).sort((a, b) => b.t - a.t);
}
// With two windows open, the newest window-sized dump can be either one's:
// the other window redraws too (on 159.0.8154.112 the preview's colours were
// read from the dark first window's dump, in two runs of three). |mine|, when
// given, says which window's dump is wanted -- by something outside what is
// being checked, such as its margin's colour.
async function frame(sidebar, mine = () => true) {
  // Headless draws the window when something in it draws (LOAF-130).
  await sidebar.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
  await sleep(300);
  await sidebar.eval(`document.body.style.backgroundColor = ''; true`);
  await sleep(600);
  for (let i = 0; i < 20; i++) {
    for (const d of dumps()) {
      try { const img = decodePng(fs.readFileSync(`${dumpDir}/${d.f}`)); if (img.width >= 1000 && mine(img)) return img; } catch {}
    }
    await sleep(250);
  }
  throw new Error('no window dump');
}
// A menu is a window of its own, with a dump file of its own: the first
// file that wasn't there before, as small as a menu. (One the next click
// cancels writes its old file once more.)
async function menuDump(before) {
  for (let i = 0; i < 10; i++) {
    for (const d of dumps()) {
      if (before.has(d.f)) continue;
      try { const img = decodePng(fs.readFileSync(`${dumpDir}/${d.f}`)); if (img.width < 1000 && img.height > 100) return img; } catch {}
    }
    await sleep(200);
  }
  return null;
}
// The colour most of a menu is: its middle column, where the text isn't.
function mostly(img, x0, x1, y0, y1) {
  const count = new Map();
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 3) {
    const h = hex(img.px(x, y)); count.set(h, (count.get(h) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
// Right-click the page. The menu runs its own loop, so the event's answer
// can come late: don't wait for it. A menu left open can't be closed from
// here -- a click or a key over DevTools goes to the page, not to the menu
// -- and while it is, a right-click in its own window does nothing. One in
// another window cancels it, sometimes without opening its own: so the
// checks below take turns between the windows, and try again.
async function rightClick(page) {
  for (let i = 0; i < 3; i++) {
    const before = new Set(fs.readdirSync(dumpDir));
    page.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: 400, y: 400, button: 'right', buttons: 2, clickCount: 1});
    page.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 400, y: 400, button: 'right', buttons: 0, clickCount: 1});
    const img = await menuDump(before);
    if (img) return img;
  }
  return null;
}
const menuColour = img => img && mostly(img, Math.round(img.width * 0.45), Math.round(img.width * 0.55), 20, img.height - 20);

const sidebarT = await until(async () => (await targets()).find(isSidebar), 10000);
const pageT = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith(origin)), 10000);
if (!sidebarT || !pageT) { check(false, 'the sidebar and a page are up'); process.exit(1); }
const sidebar = cdp(sidebarT.webSocketDebuggerUrl); await sidebar.ready;
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;
await sleep(2000);

// --- Docked: below the search bar ------------------------------------------
await page.eval(`window.__n = 'pending'; Notification.requestPermission().then(r => window.__n = r); 1`);
const docked = await until(prompt);
const v = await views();
const bar = await sidebar.eval(`(() => { const r = document.getElementById('urlchip').getBoundingClientRect();
    return {x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height)}; })()`);
const barScreen = {x: v.region.x + bar.x, bottom: v.region.y + bar.y + bar.height};
check(!!docked && Math.abs(docked.x - barScreen.x) <= 16 && docked.y >= barScreen.bottom - 6 && docked.y <= barScreen.bottom + 24,
      `docked, a permission prompt opens below the search bar (prompt ${JSON.stringify(docked)}, bar's left ${barScreen.x}, bottom ${barScreen.bottom})`);
check(!!docked && docked.y - v.win.y > 40, `not against the window's top edge (${docked && docked.y - v.win.y}px down)`);

// Its colours: the space's, its text readable on it.
const img = await frame(sidebar);
const ox = v.win.x, oy = v.win.y;
const inset = 24;  // past the bubble's shadow and rounded corners
const px = (x, y) => img.px(x - ox, y - oy);
const bg = mostly(img, docked.x - ox + inset, docked.x - ox + docked.width - inset, docked.y - oy + inset, docked.y - oy + docked.height - inset);
check(diff(rgb(bg), rgb(DARK)) <= 3, `the prompt is the space's colour (${bg}, the space ${DARK})`);
let best = 0;
for (let y = docked.y + inset; y < docked.y + 70; y++) for (let x = docked.x + inset; x < docked.x + docked.width - 60; x++) {
  best = Math.max(best, contrast(px(x, y), rgb(bg)));
}
check(best >= 4.5, `its title reads on it (contrast ${best.toFixed(1)}:1)`);

// Allow answers the page.
await sleep(1000);
check(await answer(true), 'Allow is there');
check(!!await until(async () => (await page.eval('window.__n')) === 'granted'), `Allow grants it (${await page.eval('window.__n')})`);
check(!!await until(promptGone), 'and the prompt goes');

// --- Hidden: on the page's corner --------------------------------------------
await sidebar.eval(`document.getElementById('toggle-sidebar').click(), 1`);
await until(async () => (await views()).region.width < 40);
await sleep(500);
// Another origin, so it asks again: localhost rather than 127.0.0.1.
const other = origin.replace('127.0.0.1', 'localhost');
await page.send('Page.navigate', {url: `${other}/json/version?hidden`});
await until(async () => (await page.eval('location.href')).startsWith(other));
await sleep(500);
await page.eval(`window.__g = 'pending'; Notification.requestPermission().then(r => window.__g = r); 1`);
const hidden = await until(prompt);
const vh = await views();
check(!!hidden && hidden.x >= vh.page.x - 12 && hidden.x <= vh.page.x + 24 && hidden.y >= vh.page.y - 12 && hidden.y <= vh.page.y + 24,
      `hidden, it opens on the page's top-left corner (prompt ${JSON.stringify(hidden)}, page at ${vh.page.x},${vh.page.y})`);
// A bubble takes no clicks in its first moments, against a double-click
// landing on it as it opens.
await sleep(1000);
check(await answer(false), 'Block is there');
check(!!await until(async () => (await page.eval('window.__g')) === 'denied'), `Block turns the page down (${await page.eval('window.__g')})`);
await until(promptGone);
await sidebar.eval(`document.getElementById('toggle-sidebar').click(), 1`);
await until(async () => (await views()).region.width > 100);
await page.send('Page.navigate', {url: `${origin}/json/version?p`});
await sleep(800);

// --- On a gradient: one colour, title and body (LOAF-595) ----------------------
{
  await sidebar.eval(`document.querySelector('.sp[data-space="3"]').click(), 1`);
  await sleep(800);
  // The other origin: this one's answer would hold for the camera further down.
  await br.send('Target.createTarget', {url: `${other}/json/version?gradient`});
  const t = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').endsWith('?gradient')));
  const pg = cdp(t.webSocketDebuggerUrl); await pg.ready;
  await sleep(800);
  await pg.eval(`window.__c = 'pending'; navigator.mediaDevices.getUserMedia({video: true}).then(() => 1, () => window.__c = 'denied'); 1`);
  const r = await until(prompt), w = await views();
  if (r) {
    await sleep(700);
    const img = await frame(sidebar);
    // Down its right side, clear of the shadow, the text and the buttons.
    const seen = new Map(), x = r.x + r.width - 16 - w.win.x;
    for (let y = r.y + 16; y < r.y + r.height - 20; y += 2) { const h = hex(img.px(x, y - w.win.y)); seen.set(h, (seen.get(h) || 0) + 1); }
    const all = [...seen].sort((a, b) => b[1] - a[1]), total = all.reduce((n, a) => n + a[1], 0);
    check(all[0][1] === total, `on a gradient space, a prompt is one colour from its title to its buttons (${all.slice(0, 3).map(a => a.join(' x')).join(', ')})`);
    await sleep(600);
    await answer(false);
    await until(promptGone);
  } else check(false, 'a prompt on a gradient space');
  pg.close();
  await sidebar.eval(`document.querySelector('.sp[data-space="1"]').click(), 1`);
  await sleep(800);
}

// --- Menus: each window its own space's colour -------------------------------
// Always: "Colour the window too" went (LOAF-195), and the space sheet has
// no box for it.
check(await sidebar.eval(`!document.getElementById('theme-window')`), 'the space sheet has no "Colour the window too"');

// A second window, on the light space.
const known = new Set((await targets()).map(t => t.id));
await br.send('Target.createTarget', {url: `${origin}/json/version?second`, newWindow: true});
await until(async () => (await targets()).find(t => !known.has(t.id) && t.type === 'page' && (t.url || '').endsWith('?second')));
const secondSidebar = await until(async () => (await targets()).find(t => isSidebar(t) && t.id !== sidebarT.id));
if (!secondSidebar) { check(false, 'a second window, with its sidebar'); process.exit(1); }
const s2 = cdp(secondSidebar.webSocketDebuggerUrl); await s2.ready;
await until(() => s2.eval(`!!document.querySelector('.sp[data-space="2"]')`));
await s2.eval(`document.querySelector('.sp[data-space="2"]').click(), 1`);
await sleep(800);
// Sun has no tabs: the switch shows the empty window. A page there opens in
// the window used last, in its space.
await br.send('Target.createTarget', {url: `${origin}/json/version?sun`});
const pageInSun = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').endsWith('?sun')));
if (!pageInSun) { check(false, 'a page in the second window'); process.exit(1); }
const p2 = cdp(pageInSun.webSocketDebuggerUrl); await p2.ready;
await sleep(800);
const menu2 = await rightClick(p2);
const m2 = menuColour(menu2);
check(m2 && diff(rgb(m2), rgb(LIGHT)) <= 3, `in a second window on a light space, the page's menu is that space's colour (${m2}, the space ${LIGHT})`);
if (menu2) {
  let dark = 255 * 3, darkest = null;
  // Inside the menu, clear of its shadow.
  for (let y = 40; y < menu2.height - 40; y++) for (let x = Math.round(menu2.width * 0.15); x < menu2.width * 0.85; x++) {
    const p = menu2.px(x, y); if (p[0] + p[1] + p[2] < dark) { dark = p[0] + p[1] + p[2]; darkest = p; }
  }
  check(contrast(darkest, rgb(LIGHT)) >= 4.5, `with dark text on it (${hex(darkest)})`);
}
const m1 = menuColour(await rightClick(page));
check(m1 && diff(rgb(m1), rgb(DARK)) <= 3, `and in the first window, on the dark space, that space's colour (${m1}, the space ${DARK})`);

// --- The camera and microphone preview (LOAF-198) ---------------------------
// In the light space's window, the desktop theme dark (the launch forces it):
// Chromium drew the preview's frame and its device list in the dark theme's
// surfaces -- a black frame, a black list under the space's dark text. Now
// they are shades of the space, the list's text readable on it.
{
  await p2.eval(`window.__m = 'pending'; navigator.mediaDevices.getUserMedia({video: true, audio: true})
      .then(() => window.__m = 'ok', e => window.__m = String(e)); 1`);
  const parts = await until(() => ui(async ({doc, attr, bounds}) => {
    let widget = null, box = null, list = null, win = null;
    const walk = (n, inside) => {
      const here = inside || (n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || ''));
      if (!widget && here && n.nodeName === 'Widget') widget = n;
      if (here && attr(n, 'class') === 'MediaView' && !box) box = n;
      if (here && attr(n, 'class') === 'Combobox' && !list) list = n;
      (n.children || []).forEach(ch => walk(ch, here));
    };
    walk(doc, false);
    if (!widget || !box || !list) return null;
    const wins = [];
    const findWins = n => { if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget') wins.push(n); (n.children || []).forEach(findWins); };
    findWins(doc);
    const pr = await bounds(widget);
    for (const w of wins) { const r = await bounds(w); if (pr.x >= r.x && pr.x < r.x + r.width && pr.y >= r.y && pr.y < r.y + r.height) win = r; }
    return {prompt: pr, box: await bounds(box), list: await bounds(list), win};
  }), 8000);
  check(!!parts, `a camera and microphone request shows the preview (${await p2.eval('window.__m')})`);
  if (parts && parts.win) {
    // The light window's own dump: its size, and its right margin -- 7 px in
    // from the edge, halfway down, nowhere near the preview -- the light
    // space's colour.
    const img = await frame(s2, im => Math.abs(im.width - parts.win.width) <= 2 && Math.abs(im.height - parts.win.height) <= 2 &&
        diff(im.px(im.width - 7, Math.round(im.height / 2)), rgb(LIGHT)) <= 3).catch(() => null);
    check(!!img, `the light window's own dump, its margin ${LIGHT} (${dumps().length} dumps, the window ${parts.win.width}x${parts.win.height})`);
    if (!img) process.exit(1);
    const at = (x, y) => img.px(x - parts.win.x, y - parts.win.y);
    // The frame: the preview's outer box, just inside its edge.
    const frameColour = at(parts.box.x + 4, parts.box.y + parts.box.height / 2);
    const listColour = at(parts.list.x + parts.list.width - 40, parts.list.y + 6);
    let listText = 0;
    for (let y = parts.list.y + 8; y < parts.list.y + parts.list.height - 8; y++) {
      for (let x = parts.list.x + 8; x < parts.list.x + parts.list.width / 2; x++) listText = Math.max(listText, contrast(at(x, y), listColour));
    }
    check(luminance(frameColour) > 0.2 && diff(frameColour, rgb(LIGHT)) < 80,
          `its frame is a shade of the light space, not the dark theme's black (${hex(frameColour)}, the space ${LIGHT})`);
    check(luminance(listColour) > 0.2 && listText >= 4.5,
          `its camera list too, the device's name readable on it (${hex(listColour)}, contrast ${listText.toFixed(1)}:1)`);
  }
}

process.exit(failures ? 1 : 0);
