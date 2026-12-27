#!/usr/bin/env node
// The empty window's peek (LOAF-119). With the sidebar hidden, a window
// showing nothing but the placeholder has nothing on screen to click; the
// peek stays out by itself until a tab shows, then goes on as a normal peek.
// The saved setting stays hidden throughout.
//
// It holds after the last tab closes, in a space with no tabs and in F11
// too. A new window's frames are caught by looking at its dump every 5 ms
// and decoding only a file that changed: decoding every look missed the
// first frame as often as not.
//
//   node scripts/verify-empty-peek.mjs <devtools-port> <ui-devtools-port> <origin> [<dump-dir>]
// Run by verify-sidebar.sh against a plain launch (the empty window) with
// the sidebar hidden in Local State, UI DevTools and its synthetic events.
// Where things are is UI DevTools' bounds, as in verify-peek.mjs. And a new
// private window, an empty window from the start, has its peek card painted
// (LOAF-172): it was see-through, the page's grey behind it -- first until
// its page connected, then (after the first fix) until the page had loaded.
// With a dump dir, every frame of that window is watched from its first --
// and of a normal Ctrl+N window, which opens empty too (LOAF-211: a Release
// build painted both windows' first frame before the peek was out, and the
// private one's page mauve, Material's surface made from its black).
import crypto from 'node:crypto';
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, uiPort, origin, dumpDir] = process.argv.slice(2);
if (!port || !uiPort || !origin) { console.error('usage: see the header'); process.exit(2); }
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
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;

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
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const bounds = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {region: await bounds(found.region), bv: await bounds(found.bv)};
  for (const p of found.pages) { const b = await bounds(p); if (b.width) out.page = b; }
  ui.close();
  return out;
}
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
// The pointer off the region and off the sidebar page: nothing hovers it.
async function pointerAway() {
  await mouse('mouseExited');
  await sidebar.eval(`document.documentElement.dispatchEvent(new MouseEvent('mouseleave')), 1`);
}
// Out: the peek's card over the page. In: the hot zone. Docked: the page
// beside the sidebar.
// Out means the peek's card, not just a wide region: inset below the
// window's top edge, or in F11 (no margin) with the page flush against the
// screen. The regions and the page are read in separate calls, so a layout
// between them could give a docked region beside a hidden page -- a frame
// that never existed -- which the loose width test took for "out", starting
// stays() before the card had slid in (LOAF-146).
const isCard = x => x.region.y > x.bv.y || x.page.x === x.bv.x;
const isOut = x => x.region.width > 150 && isCard(x) && x.page.x < x.region.x + x.region.width;
const isIn = x => x.region.width < 50;
const isDocked = x => x.region.width > 150 && x.page.x >= x.region.x + x.region.width;
const show = x => x && JSON.stringify({region: x.region, page: x.page && {x: x.page.x, width: x.page.width}});
const waitFor = (pred, ms = 3000) => until(async () => { const x = await views(); return pred(x) ? x : null; }, ms);
// Stays so for |ms|, read along the way.
async function stays(pred, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const x = await views(); if (!pred(x)) return false; await sleep(150); }
  return true;
}
const sheet = spaceSheet(expr => sidebar.eval(expr));
const spaceName = () => sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`);
const spaceIds = () => sidebar.eval(`[...document.querySelectorAll('#spaces .sp[data-space]')].map(s => +s.dataset.space)`);
const switchTo = id => sidebar.eval(`document.querySelector('#spaces .sp[data-space="${id}"]').click(), 1`);
const pageTabs = async () => (await targets()).filter(t => t.type === 'page' && /^https?:/.test(t.url || ''));

// --- Launch -----------------------------------------------------------------------------
{
  const x = await waitFor(isOut, 6000);
  check(!!x, `a launch into an empty window, the sidebar hidden: the peek is out, no hover (${show(x)})`);
  await pointerAway();
  check(await stays(isOut, 1500), 'and it stays out with the pointer away, past the grace');
}

// --- A page from the command bar: the placeholder filled in place ----------------
{
  // Ctrl+Shift+C in the empty window copies nothing (LOAF-108): read back
  // below, from the page opened next.
  for (const type of ['rawKeyDown', 'keyUp']) {
    await sidebar.send('Input.dispatchKeyEvent', {type, modifiers: 10, key: 'C', code: 'KeyC', windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67});
    await sleep(40);
  }
  await sleep(300);
  await sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
  const bar = t && cdp(t.webSocketDebuggerUrl);
  if (bar) await bar.ready;
  const open = bar && await until(() => bar.eval(`document.visibilityState === 'visible'`));
  await sleep(700);
  const url = `${origin}/json/version?empty1`;
  if (open) {
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(url)};
        i.dispatchEvent(new Event('input', {bubbles: true}));
        i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1; })()`);
  }
  const loaded = await until(async () => (await pageTabs()).some(p => p.url === url), 5000);
  {
    await br.send('Browser.grantPermissions', {origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']});
    const pt = await until(async () => (await pageTabs()).find(p => p.url === url), 5000);
    const pc = pt && cdp(pt.webSocketDebuggerUrl);
    if (pc) await pc.ready;
    // Read once the page has finished loading: straight after the command bar
    // sends it there, the read can land mid-commit and come back with nothing.
    if (pc) await until(() => pc.eval(`document.readyState === 'complete'`));
    const clip = pc ? await until(() => pc.eval(`navigator.clipboard.readText().catch(e => 'error: ' + e.message)`)
                                              .then(v => v ?? null), 3000) || await pc.eval(`navigator.clipboard.readText().catch(e => 'error: ' + e.message)`) : null;
    check(clip !== null && !/about:blank/.test(clip) && !clip.startsWith('error'),
          `Ctrl+Shift+C in the empty window copies nothing (clipboard: ${JSON.stringify(clip)})`);
    pc?.close();
  }
  await pointerAway();
  const x = await waitFor(isIn, 3000);
  check(!!loaded && !!x, `a page opened from the command bar lets it go: it slides away after the grace (${show(x)})`);
  bar?.close();
}

// --- Closing the last tab -----------------------------------------------------------------
{
  const tab = (await pageTabs())[0];
  await br.send('Target.closeTarget', {targetId: tab.id});
  const x = await waitFor(isOut, 4000);
  check(!!x, `closing the last tab brings it out again (${show(x)})`);
  await pointerAway();
  check(await stays(isOut, 1200), 'and holds it there');
}

// --- Spaces -----------------------------------------------------------------------------
{
  // A tab in this space: released.
  await br.send('Target.createTarget', {url: `${origin}/json/version?empty2`});
  await pointerAway();
  check(!!await waitFor(isIn, 4000), 'a tab opened: it slides away');
  const home = (await spaceIds())[0];
  await sheet.create('Bare');
  await until(async () => (await spaceName()) === 'Bare');
  await pointerAway();
  const x = await waitFor(isOut, 4000);
  check(!!x, `switching to a space with no tabs brings it out (${show(x)})`);
  check(await stays(isOut, 1200), 'and holds it there');
  await switchTo(home);
  await until(async () => (await spaceName()) !== 'Bare');
  await pointerAway();
  check(!!await waitFor(isIn, 4000), 'back to a space with a tab: it slides away');
  await switchTo((await spaceIds()).at(-1));
  await until(async () => (await spaceName()) === 'Bare');
  await waitFor(isOut, 4000);
}

// --- Docked, and F11 --------------------------------------------------------------------
{
  await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
  const d = await waitFor(isDocked, 3000);
  check(!!d, `▯ still docks it, in the empty window too (${show(d)})`);
  check(await stays(isDocked, 800), 'and docked, nothing else changes');
  // Docked, F11 still leaves it hidden (LOAF-98): the empty window holds the
  // peek out there as well, flush with the screen.
  const pageT = (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith('about:blank'));
  const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: pageT.id})).result;
  const setState = s => br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: s}});
  await setState('fullscreen');
  const f = await waitFor(x => isOut(x) && x.region.x === x.bv.x && x.page.x === x.bv.x, 4000);
  check(!!f, `in F11 the empty window's peek is out too, flush with the screen (${show(f)})`);
  await setState('normal');
  check(!!await waitFor(isDocked, 4000), 'leaving F11, docked again');
  // Hidden again in the empty window: out at once.
  await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
  await pointerAway();
  const h = await waitFor(isOut, 3000);
  check(!!h && await stays(isOut, 1200), `hidden again in the empty window: the peek comes straight out and stays (${show(h)})`);
}

// --- A new window held out from the start (LOAF-172, LOAF-211) -----------------
// Ctrl+N (modifiers 2) or Ctrl+Shift+N (2 | 8) pressed on a page, then every
// frame of the new window, from its first, for 2.5 s: the card (inside its
// left half, below the space's name), the margin left of it and the page.
// A window's dump is N.png, numbered in the order the windows opened, and
// rewritten by replacing the file: a listing can catch one mid-replace and
// miss it, which made an old window's dump look new. The new window's is the
// one numbered past every window before it.
const dumpNumbers = () => fs.readdirSync(dumpDir).map(f => /^(\d+)\.png$/.exec(f)).filter(Boolean).map(m => +m[1]);
async function newWindowFrames(modifiers) {
  let last = 0;
  if (dumpDir) {
    for (let i = 0; i < 8; i++) { last = Math.max(last, ...dumpNumbers()); await sleep(25); }
  }
  const pageT = (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith('about:blank'));
  const pc = cdp(pageT.webSocketDebuggerUrl); await pc.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await pc.send('Input.dispatchKeyEvent', {type, modifiers, key: 'N', code: 'KeyN',
                                             windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  }
  pc.close();
  // Looked at every 5 ms, a frame decoded only when the file changed:
  // decoding each look took longer than a frame, and the first was missed
  // as often as not.
  // The new window's own dumps: from 157 a small widget -- the status
  // bubble, a notice -- is a window of its own with dumps of its own, and
  // when one came first the check read its middle as the page's (white).
  // Skipping those under 600x400 wasn't enough: on 159.0.8154.112 the private
  // window's "page" read white again, with its "card" black -- a widget's
  // see-through edge -- in two full runs of three. So every new dump's frames
  // are kept, and the window's are the dump whose size is a browser window's,
  // as UI DevTools gives it, once the window is up.
  const files = new Map();  // number -> {seen, width, height, frames}
  if (dumpDir) {
    const t0 = Date.now();
    while (Date.now() - t0 < 2500) {
      for (const n of dumpNumbers()) {
        if (n <= last) continue;
        if (!files.has(n)) files.set(n, {seen: '', width: 0, height: 0, frames: []});
        const f = files.get(n);
        if (f.small) continue;
        try {
          const buf = fs.readFileSync(`${dumpDir}/${n}.png`);
          const sum = crypto.createHash('md5').update(buf).digest('hex');
          if (sum === f.seen) continue;
          const img = decodePng(buf);
          f.seen = sum;
          if (img.width < 600 || img.height < 400) { f.small = true; continue; }
          f.width = img.width; f.height = img.height;
          const y = Math.round(img.height * 0.5);
          f.frames.push({card: hex(img.px(90, y)), margin: hex(img.px(4, y)), page: hex(img.px(Math.round(img.width / 2), y))});
        } catch {}
      }
      await sleep(5);
    }
  }
  const big = [...files.entries()].filter(([, f]) => !f.small && f.frames.length).sort((a, b) => a[0] - b[0]);
  if (!big.length) return [];
  const sizes = await until(browserWidgetSizes, 5000) || [];
  const fits = ([, f]) => sizes.some(s => Math.abs(s.width - f.width) <= 2 && Math.abs(s.height - f.height) <= 2);
  // None the size of a window: the first, as before.
  const pick = big.find(fits) || big[0];
  console.log(`  (the new window's dumps: ${big.map(([n, f]) => `${n}.png ${f.width}x${f.height}, ${f.frames.length} frames`).join('; ')};` +
              ` browser windows ${sizes.map(s => `${s.width}x${s.height}`).join(' ')}; read ${pick[0]}.png${fits(pick) ? '' : ', none fitting'})`);
  return pick[1].frames;
}
// Every browser window's size, over UI DevTools.
async function browserWidgetSizes() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
    const found = [];
    const walk = n => { if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget') found.push(n); (n.children || []).forEach(walk); };
    walk(doc);
    const out = [];
    for (const n of found) {
      const b = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
      if (b?.width) out.push({width: b.width, height: b.height});
    }
    return out.length ? out : null;
  } finally { ui.close(); }
}
const seenOf = (frames, k) => [...new Set(frames.map(f => f[k]))].join(' ');

// A normal window opens on the empty window too: its card, the space's
// colour, is out from its first frame -- the margin's colour, never the
// page's lighter shade beside it.
if (dumpDir) {
  // With no tab in any space: a new window opening on a space with a tab
  // shows it, rightly without the peek.
  for (const t of await pageTabs()) await br.send('Target.closeTarget', {targetId: t.id});
  await sleep(800);
  const frames = await newWindowFrames(2);
  check(frames.length > 0 && frames.every(f => f.card === f.margin && f.page !== f.margin),
        `a normal window (Ctrl+N): its card out from the first frame, the margin's colour (${frames.length} frames: card ${seenOf(frames, 'card')}, margin ${seenOf(frames, 'margin')}, page ${seenOf(frames, 'page')})`);
}

// A private window opened with the sidebar hidden is an empty window at once,
// peeking before its sidebar page has connected. The page must still be told,
// or its card is never painted and the page's grey shows through it.
{
  const known = new Set((await targets()).map(t => t.id));
  const frames = await newWindowFrames(2 | 8);
  const privT = await until(async () => (await targets()).find(t => !known.has(t.id) && (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
  check(!!privT, 'Ctrl+Shift+N opens a private window');
  if (privT) {
    const ps = cdp(privT.webSocketDebuggerUrl); await ps.ready;
    const card = () => ps.eval(`(() => ({private: document.body.classList.contains('private'),
        peek: document.documentElement.classList.contains('peek'),
        card: getComputedStyle(document.body, '::before').backgroundColor}))()`);
    const c = await until(async () => { const v = await card(); return v?.private && v.peek ? v : null; }, 5000) || await card();
    check(c?.private && c.peek, `its sidebar page knows it's peeking (${JSON.stringify(c)})`);
    check(c?.card === 'rgb(0, 0, 0)', `and paints its card the private space's black, not see-through (${c?.card})`);
    if (dumpDir) {
      check(frames.length > 0 && frames.every(f => f.card === '#000000'),
            `black from its first frame, never the page's grey (${frames.length} frames: ${seenOf(frames, 'card')})`);
      // The empty page: black lightened 25%, from the first frame too.
      check(frames.length > 0 && frames.every(f => f.page === '#404040'),
            `and its page #404040 from the first frame, never another colour (${seenOf(frames, 'page')})`);
    }
    ps.close();
  }
}

process.exit(failures ? 1 : 0);
