#!/usr/bin/env node
// Links from other apps in a small window (LOAF-504). Another app hands a
// link to Loafer as a second launch with the URL on its command line; with
// Settings > Look and feel's switch on (the default), the running browser
// opens it in a link window: a popup-type window in the popup look, its bar
// with back, forward and an "Open in <space>" chip.
//
// - A second launch with a URL opens a link window, not a tab: its own
//   window, the popup bar with back, forward and the chip, no "Open as a
//   tab"; the chip names the space of the window used last.
// - Its colours, from its own window dump: the band round the page in the
//   space's colour, a solid space and a gradient one (its two ends, top and
//   bottom), never Material's white. It came up white: its colours were
//   asked for while Chromium was still making the window, before it was
//   listed, and nothing asked again once it was.
// - Back and forward: dimmed on the first page, back after a navigation,
//   pressed it goes back, and forward then works.
// - The chip pressed: the page goes into the main window, in that space,
//   and the small window goes.
// - The chip's arrow: a menu of the spaces; Home chosen, the page goes into
//   Home.
// - Ctrl+O in a small window does what the chip does.
// - Into a space on another profile (a space and profile made in the
//   sheet): a page navigating itself reopens there, and the browser is
//   still running after the original's hold for Undo (LOAF-578: it crashed
//   a second or two after the move).
// - Its size: a window resized and closed, the next opens at that size.
// - "New small window" (Ctrl+Alt+N; Alt+Shift+L on Windows): an empty one,
//   the command bar open over it; an address chosen there loads in it.
// - A quit and relaunch brings no link window back, while the main
//   window's tabs come back.
// - The switch off: a link from another app is a tab again.
//
// Linux only for now: on Windows the VM's stand-in binary carries the
// profile up and back per launch, so a second launch can't hand over to the
// first. Windows' key is Alt+Shift+L, kept here for when it can.
//
// A test's own launches keep opening tabs (they pass --test-type, or drive
// the browser over DevTools): this one asks for link windows with
// --loafer-link-window, which leaves the Settings switch in charge.
//
//   node scripts/verify-link-window.mjs <loafer binary> <port>
//
// Uses <port> (DevTools), +1 (the pages) and +2 (UI DevTools). Its own
// browser, launched twice, and its second launches.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const WIN = process.platform === 'win32' || /loafer-vm\.mjs$/.test(BIN);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-link-window-'));
const PROFILE = path.join(TMP, 'profile');
const DUMPS = path.join(TMP, 'dumps');
fs.mkdirSync(DUMPS);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  const name = decodeURIComponent(req.url.slice(1).split('?')[0]) || 'root';
  // /busy navigates itself, four times a second (LOAF-578).
  const busy = name === 'busy'
      ? `<script>let n = 0; setInterval(() => history.replaceState({}, '', '/busy?n=' + (++n)), 250)</script>` : '';
  res.end(`<!doctype html><title>${name}</title><body style="font:14px sans-serif"><p>${name}${busy}`);
}).listen(PAGE_PORT, '127.0.0.1');

const COMMON = [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
];
const children = [];
function launchBrowser(extra = []) {
  const log = path.join(TMP, `browser-${children.length}.log`);
  const c = spawn(BIN, [
    ...COMMON, '--loafer-link-window', `--remote-debugging-port=${PORT}`, `--ozone-dump-file=${DUMPS}`,
    // UI DevTools presses the bar's buttons only with synthetic events on.
    '--enable-features=ui-debug-tools-enable-synthetic-events', `--enable-ui-devtools=${UI_PORT}`,
    // No --window-size: it overrides every window's size, a link window's
    // too (UpdateWindowBoundsAndShowStateFromCommandLine).
    '--ozone-override-screen-size=1600,1000', ...extra,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  c.log = log;
  c.exited = false;
  c.on('exit', () => { c.exited = true; });
  children.push(c);
  return c;
}
process.on('exit', () => { for (const c of children) if (!c.exited) c.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const exited = c => new Promise(r => c.exitCode !== null || c.signalCode !== null
    ? r({code: c.exitCode}) : c.on('exit', code => r({code})));

// Another app's click: a second launch on the profile with the URL, which
// hands it over and goes.
async function linkFromAnotherApp(url) {
  const log = path.join(TMP, `second-${Date.now()}.log`);
  const c = spawn(BIN, [...COMMON, url], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  const end = await Promise.race([exited(c), sleep(20000).then(() => null)]);
  if (!end) c.kill('SIGKILL');
  return !!end && end.code === 0;
}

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
  c.eval = async (e, gesture = false) => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: gesture}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const pageAt = async url => (await targets()).find(t => t.type === 'page' && t.url === url);

let br, ui, sb;
async function connect() {
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) return false;
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ui.ready;
  await ui.send('DOM.enable'); await ui.send('CSS.enable');
  const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!sidebarT) return false;
  sb = cdp(sidebarT.webSocketDebuggerUrl);
  await sb.ready;
  await sleep(1500);
  return true;
}
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
const activeSpace = () => sb.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`);

// --- the views, over UI DevTools ----------------------------------------------
const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
async function props(n) {
  const r = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result || {};
  const v = {};
  for (const m of (r.matchedCSSRules || [])) for (const p of (m.rule?.style?.cssProperties || [])) v[p.name] = p.value;
  return v;
}
async function box(n) { const v = await props(n); return {x: +v.X, y: +v.Y, w: +v.Width, h: +v.Height}; }
async function findAll(test) {
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
  const out = [];
  const walk = n => { if (test(n)) out.push(n); for (const c of (n.children || [])) walk(c); };
  if (doc) walk(doc);
  return out;
}
// The link windows' bars: a popup bar with the chip.
async function linkBars() {
  const bars = await findAll(n => cls(n) === 'LoaferPopupBar');
  const out = [];
  for (const b of bars) {
    const kids = b.children || [];
    const chip = kids.find(n => /SpaceChip$/.test(cls(n)));
    const round = kids.filter(n => cls(n) === 'RoundButton');
    const visible = [];
    for (const r of round) if ((await props(r)).Visible !== 'false') visible.push(r);
    out.push({bar: b, chip, round: visible});
  }
  return out;
}
async function press(node, at) {
  const {w, h} = await box(node);
  const x = at ? at(w, h).x : Math.round(w / 2), y = at ? at(w, h).y : Math.round(h / 2);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await ui.send('DOM.dispatchMouseEvent', {nodeId: node.nodeId,
                                             event: {type, x, y, button: 'left', wheelDirection: 'none'}});
  }
}
// A link window's parts, once it has them: back, forward, site controls (on
// a web page) and the chip, in that order; never "Open as a tab".
async function partsOf(expectBars = 1) {
  return until(async () => {
    const bars = (await linkBars()).filter(b => b.chip);
    if (bars.length !== expectBars) return null;
    const b = bars[bars.length - 1];
    const names = [];
    for (const r of b.round) names.push((await props(r)).TooltipText || '');
    return {...b, names, back: b.round[names.indexOf('Back')], forward: b.round[names.indexOf('Forward')],
            chipText: (await props(b.chip)).TooltipText || ''};
  }, 10000);
}
const enabled = async n => (await props(n)).Enabled !== 'false';

// --- a window's pixels -----------------------------------------------------------
// A window's latest frame: the newest dump of its size since |since| (each
// window dumps to a file of its own; its size tells which is which).
async function frameOf(windowId, since) {
  const b = (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds;
  if (!b) return null;
  for (let i = 0; i < 30; i++) {
    const files = fs.readdirSync(DUMPS).filter(f => f.endsWith('.png'))
        .map(f => ({f, t: fs.statSync(path.join(DUMPS, f)).mtimeMs})).filter(x => x.t >= since)
        .sort((x, y) => y.t - x.t);
    for (const {f} of files) {
      try {
        const img = decodePng(fs.readFileSync(path.join(DUMPS, f)));
        if (img.width === b.width && img.height === b.height) return img;
      } catch {}
    }
    await sleep(250);
  }
  return null;
}
// The band round the page, in the margin left of the card, 5 px in from the
// window's edge: near its top and near its bottom, as far apart as the band
// goes (a gradient runs the whole window, so a short one's ends are close).
const band = img => ({upper: img.px(5, Math.round(img.height * 0.12)), lower: img.px(5, Math.round(img.height * 0.88))});
const dotColour = sel => sb.eval(`(() => { const m = getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor.match(/\\d+/g);
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); })()`);

// Every link window so far closed, so the next one found is the new one.
async function closeLinkWindows(...ids) {
  for (const id of ids) if (id) await br.send('Target.closeTarget', {targetId: id});
  await until(async () => (await linkBars()).filter(b => b.chip).length === 0, 8000);
}

// --- the first launch ----------------------------------------------------------
let browser = launchBrowser([`${SITE}/main`]);
if (!await connect()) { check(false, 'the browser came up'); process.exit(1); }
const mainT = await until(() => pageAt(`${SITE}/main`), 10000);
const mainWin = mainT && await windowOf(mainT.id);
const sheet = spaceSheet(e => sb.eval(e));
const WORK = '#a06cd5';
await sheet.create('Work', {icon: 'briefcase', color: WORK, text: 'auto'});
await until(async () => (await activeSpace()) === 'Work');

console.log('>> 1. a link from another app opens a small window');
const t0 = Date.now();
check(await linkFromAnotherApp(`${SITE}/link1`), 'the second launch hands the link over and goes');
const link1 = await until(() => pageAt(`${SITE}/link1`), 10000);
const link1Win = link1 && await windowOf(link1.id);
check(!!link1 && link1Win !== mainWin, `it opens in a window of its own (window ${link1Win}, main ${mainWin})`);
let parts = await partsOf();
check(!!parts, 'the window has the popup bar with the space chip');
if (parts) {
  check(!!parts.back && !!parts.forward, `back and forward on its bar (${parts.names.join(', ')})`);
  check(!parts.names.includes('Open as a tab'), 'no "Open as a tab": the chip does it');
  check(parts.chipText === 'Open in Work (Ctrl+O)', `the chip names the space used last, and its key ("${parts.chipText}")`);
  check(parts.back && !await enabled(parts.back) && !await enabled(parts.forward),
        'on its first page back and forward are dimmed');
}

console.log('>> 1b. in its space\'s colours');
if (link1Win) {
  const img = await frameOf(link1Win, t0);
  const b = img && band(img);
  check(!!b && diff(b.upper, rgb(WORK)) <= 3 && diff(b.lower, rgb(WORK)) <= 3,
        `the band round its page is Work's ${WORK} (${b ? `${hex(b.upper)}, ${hex(b.lower)}` : 'no frame'})`);
} else {
  check(false, 'colours: the small window was drawn');
}

console.log('>> 2. back and forward');
if (link1 && parts?.back) {
  const page = cdp(link1.webSocketDebuggerUrl); await page.ready;
  // With a user gesture: a page that navigates itself without one is
  // skipped by back (Chromium's history intervention), and back stays dim.
  await page.eval(`location.href = '${SITE}/link1b'; 1`, true);
  await until(async () => (await page.eval(`location.pathname`)) === '/link1b');
  check(!!await until(() => enabled(parts.back)), 'after a navigation back is lit');
  await press(parts.back);
  check(!!await until(async () => (await page.eval(`location.pathname`)) === '/link1'), 'back goes back');
  check(!!await until(() => enabled(parts.forward)), 'and forward is lit');
  await press(parts.forward);
  check(!!await until(async () => (await page.eval(`location.pathname`)) === '/link1b'), 'forward goes forward');
  page.close();
}

console.log('>> 3. its size is the next one\'s');
let sized = null;
if (link1Win) {
  const first = (await br.send('Browser.getWindowBounds', {windowId: link1Win})).result?.bounds;
  check(!!first && first.width >= 420 && first.height >= 360 && first.width < 1600 && first.height < 1000,
        `it opens at a small window's size (${first && `${first.width}x${first.height}`})`);
  await br.send('Browser.setWindowBounds', {windowId: link1Win, bounds: {width: 700, height: 520}});
  await sleep(500);
  sized = (await br.send('Browser.getWindowBounds', {windowId: link1Win})).result?.bounds;
}

console.log('>> 4. the chip: into the space it names');
if (parts?.chip && link1) {
  await press(parts.chip, (w, h) => ({x: 12, y: Math.round(h / 2)}));
  check(!!await until(async () => (await windowOf(link1.id)) === mainWin),
        'the page moves into the main window');
  check(!!await until(async () => (await linkBars()).every(b => !b.chip)), 'and the small window goes');
  check(await until(async () => (await activeSpace()) === 'Work') === true, `shown in Work (${await activeSpace()})`);
}

console.log('>> 5. the size kept, and a gradient space\'s colours');
// Work made a gradient first: the next small window runs it top to bottom.
await sheet.openEdit();
await sheet.fill({color: WORK, gradient: true});
const from = await dotColour('#cdot'), to = await dotColour('#cdot2');
await sheet.save();
await sleep(500);
const t5 = Date.now();
await linkFromAnotherApp(`${SITE}/link2`);
const link2 = await until(() => pageAt(`${SITE}/link2`), 10000);
const link2Win = link2 && await windowOf(link2.id);
{
  const img = link2Win && await frameOf(link2Win, t5);
  const b = img && band(img);
  const near = (p, a, c) => diff(p, rgb(a)) < diff(p, rgb(c));
  check(!!b && near(b.upper, from, to) && near(b.lower, to, from) && diff(b.lower, rgb(to)) < diff(b.upper, rgb(to)) &&
        diff(b.upper, b.lower) > 10,
        `the band runs Work's gradient, ${from} to ${to} (${b ? `${hex(b.upper)} -> ${hex(b.lower)}` : 'no frame'})`);
}
if (link2Win && sized) {
  const b = (await br.send('Browser.getWindowBounds', {windowId: link2Win})).result?.bounds;
  check(!!b && Math.abs(b.width - sized.width) <= 2 && Math.abs(b.height - sized.height) <= 2,
        `the next opens at the size the last was left at (${b && `${b.width}x${b.height}`}, ${sized.width}x${sized.height})`);
} else {
  check(false, `a second link window, and the first's size (${link2Win}, ${JSON.stringify(sized)})`);
}

console.log('>> 6. the chip\'s menu: into another space');
parts = await partsOf();
if (parts?.chip && link2) {
  // Its arrow, at the right end.
  await press(parts.chip, (w, h) => ({x: w - 10, y: Math.round(h / 2)}));
  // A menu item's text isn't among its UI DevTools properties: they go by
  // order -- the "Open in" title, dimmed, then the spaces as the sidebar
  // lists them, Home and Work.
  const items = await until(async () => {
    const found = await findAll(n => cls(n) === 'MenuItemView');
    return found.length ? found : null;
  });
  check(!!items && items.length === 3, `a menu of the spaces (${items ? items.length : 0} rows: a title and Home, Work)`);
  check(!!items && !await enabled(items[0]) && await enabled(items[1]) && await enabled(items[2]),
        'its title row dimmed, each space chosen by a click');
  const home = items?.[1];
  if (home) {
    // A row takes no clicks of its own: MenuHostRootView hands them to the
    // menu's controller. So the root view is pressed, at the row's place.
    const [root] = await findAll(n => cls(n) === 'MenuHostRootView');
    const at = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
    const r = root && await at(root), h = await at(home);
    if (r && h) {
      const x = Math.round(h.x - r.x + h.width / 2), y = Math.round(h.y - r.y + h.height / 2);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await ui.send('DOM.dispatchMouseEvent', {nodeId: root.nodeId,
                                                 event: {type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', wheelDirection: 'none'}});
      }
    }
    check(!!await until(async () => (await windowOf(link2.id)) === mainWin), 'Home chosen, the page goes into the main window');
    check(await until(async () => (await activeSpace()) === 'Home') === true, `into Home (${await activeSpace()})`);
  }
}
await closeLinkWindows();

console.log('>> 6b. Ctrl+O: into the space, as the chip');
await linkFromAnotherApp(`${SITE}/link3`);
const link3 = await until(() => pageAt(`${SITE}/link3`), 10000);
const link3Win = link3 && await windowOf(link3.id);
check(!!link3Win && link3Win !== mainWin, `a third link window (${link3Win})`);
if (link3Win && link3Win !== mainWin) {
  const page = cdp(link3.webSocketDebuggerUrl);
  await page.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'o', code: 'KeyO',
                                               windowsVirtualKeyCode: 79, nativeVirtualKeyCode: 79});
  }
  page.close();
  check(!!await until(async () => (await windowOf(link3.id)) === mainWin), 'Ctrl+O sends the page into the main window');
  check(!!await until(async () => (await linkBars()).every(b => !b.chip)), 'and the small window goes');
  check(await until(async () => (await activeSpace()) === 'Home') === true, `into the chip's space, Home (${await activeSpace()})`);
}
await closeLinkWindows();

console.log('>> 6c. into a space on another profile');
{
  // Lab, on a profile of its own: the page reopens there, and the original
  // is held for Undo. A page busy navigating itself crashed the browser a
  // second or two later, from the link window and the sidebar alike
  // (LOAF-578).
  await sheet.openNew();
  await sheet.fill({name: 'Lab'});
  await sb.eval(`document.querySelector('#profile-list .pchip.add').click(), 1`);
  await until(() => sb.eval(`!!document.querySelector('#profile-list .pchip.naming input')`), 3000);
  await sb.eval(`(() => { const i = document.querySelector('#profile-list .pchip.naming input'); i.value = 'Lab';
      i.dispatchEvent(new Event('input', {bubbles: true}));
      i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1; })()`);
  const picked = await until(() => sb.eval(`document.querySelector('#profile-list .pchip.on')?.textContent`), 3000);
  await sheet.save();
  const inLab = await until(async () => (await activeSpace()) === 'Lab');
  check(picked === 'LLab' && !!inLab, `a space Lab on a profile Lab (${picked}, ${await activeSpace()})`);
  // Opened from Home, the small window's page is in the default's storage;
  // sent into Lab from the chip's menu, it reopens in Lab's.
  await sb.eval(`[...document.querySelectorAll('footer .sp[data-space]')][0].click(), 1`);
  await until(async () => (await activeSpace()) === 'Home');
  await linkFromAnotherApp(`${SITE}/busy`);
  const busyPages = async () => (await targets()).filter(t => t.type === 'page' && t.title === 'busy');
  const busy = (await until(async () => (await busyPages())[0], 10000));
  const busyWin = busy && await windowOf(busy.id);
  parts = await partsOf();
  check(!!busyWin && busyWin !== mainWin && parts?.chipText === 'Open in Home (Ctrl+O)',
        `a busy link from Home, in a small window ("${parts?.chipText}")`);
  if (busyWin && busyWin !== mainWin && parts?.chip) {
    await press(parts.chip, (w, h) => ({x: w - 10, y: Math.round(h / 2)}));
    // The title, then Home, Work and Lab.
    const items = await until(async () => {
      const found = await findAll(n => cls(n) === 'MenuItemView');
      return found.length === 4 ? found : null;
    });
    const [root] = items ? await findAll(n => cls(n) === 'MenuHostRootView') : [];
    const at = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
    const r = root && await at(root), h = items && await at(items[3]);
    if (r && h) {
      const x = Math.round(h.x - r.x + h.width / 2), y = Math.round(h.y - r.y + h.height / 2);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await ui.send('DOM.dispatchMouseEvent', {nodeId: root.nodeId,
                                                 event: {type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', wheelDirection: 'none'}});
      }
    }
    // A new page in the main window: the reopened one, not the original.
    const moved = await until(async () => {
      for (const t of (await busyPages()).filter(t => t.id !== busy.id)) {
        if ((await windowOf(t.id)) === mainWin) return true;
      }
      return false;
    });
    const shown = await activeSpace();
    await sleep(8000);  // the hold is five seconds; it crashed within two
    const alive = !browser.exited && await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
    check(!!items && !!moved && shown === 'Lab' && alive,
          `Lab chosen: it reopens in Lab, in the main window, and the browser is still running 8 s on (menu ${!!items}, moved ${!!moved}, shown ${shown}, running ${alive})`);
    if (!alive) process.exit(1);
  }
  // Back to Home, as the sections after it expect, without the busy page.
  for (const t of (await targets()).filter(t => t.type === 'page' && t.title === 'busy')) {
    await br.send('Target.closeTarget', {targetId: t.id});
  }
  await sb.eval(`[...document.querySelectorAll('footer .sp[data-space]')][0].click(), 1`);
  check(await until(async () => (await activeSpace()) === 'Home') === true, `then Home again (${await activeSpace()})`);
}

console.log('>> 7. "New small window"');
{
  // Ctrl+Alt+N, or Alt+Shift+L on Windows, to the page on screen: link3's,
  // in Home since section 6b (main's tab is in Work, hidden, and a hidden
  // tab's keys reach no shortcut).
  const onScreen = (await pageAt(`${SITE}/link3`)) || (await pageAt(`${SITE}/link2`)) ||
                   (await pageAt(`${SITE}/main`));
  const main = cdp(onScreen.webSocketDebuggerUrl);
  await main.ready;
  const key = WIN ? {key: 'L', code: 'KeyL', vk: 76, mods: 1 | 8} : {key: 'n', code: 'KeyN', vk: 78, mods: 1 | 2};
  for (const type of ['rawKeyDown', 'keyUp']) {
    await main.send('Input.dispatchKeyEvent', {type, modifiers: key.mods, key: key.key, code: key.code,
                                              windowsVirtualKeyCode: key.vk, nativeVirtualKeyCode: key.vk});
  }
  main.close();
  const empty = await partsOf();
  check(!!empty, 'its key opens an empty small window');
  const barT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
  const bar = barT && cdp(barT.webSocketDebuggerUrl);
  if (bar) {
    await bar.ready;
    check(!!await until(() => bar.eval(`document.visibilityState === 'visible'`)), 'with the command bar open over it');
    // Settled first: on a Dev build its opening goes on after it shows, and
    // clears the field.
    await sleep(800);
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = '${SITE}/typed';
        i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    // Enter in the same instant (LOAF-505).
    await bar.eval(`(() => { document.getElementById('input')
        .dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1; })()`);
    const typed = await until(() => pageAt(`${SITE}/typed`), 10000);
    const typedWin = typed && await windowOf(typed.id);
    check(!!typed && typedWin !== mainWin, `an address chosen there loads in the small window (window ${typedWin}, main ${mainWin})`);
    bar.close();
  } else {
    check(false, 'the command bar opened over it');
  }
}

console.log('>> 8. not brought back after a quit');
await linkFromAnotherApp(`${SITE}/left-open`);
check(!!await until(() => pageAt(`${SITE}/left-open`), 10000), 'a small window left open at the quit');
await sleep(1500);  // the session written
await quitCleanly(browser, browser.log, check, 'link window, first launch', () => br.send('Browser.close'));
for (const c of [br, ui, sb]) c?.close();
browser = launchBrowser();
if (!await connect()) { check(false, 'the browser came up again'); process.exit(1); }
check(!!await until(() => pageAt(`${SITE}/main`), 10000), 'after a relaunch the main window\'s tab is back');
await sleep(1500);
check(!(await pageAt(`${SITE}/left-open`)) && !(await pageAt(`${SITE}/typed`)) &&
      (await linkBars()).every(b => !b.chip), 'and no small window, nor its page');

console.log('>> 9. switched off, a link is a tab');
{
  // Ctrl+, to the page on screen: link3's, back in Home after the relaunch
  // (main's tab is in Work, hidden, and a hidden tab's keys reach no shortcut).
  const onScreen = (await pageAt(`${SITE}/link3`)) || (await pageAt(`${SITE}/main`));
  const main = cdp(onScreen.webSocketDebuggerUrl);
  await main.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await main.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: ',', code: 'Comma',
                                              windowsVirtualKeyCode: 188, nativeVirtualKeyCode: 188});
  }
  main.close();
  const stT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')));
  if (stT) {
    const st = cdp(stT.webSocketDebuggerUrl);
    await st.ready;
    await until(() => st.eval(`document.documentElement.classList.contains('ready')`));
    await st.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
    await until(() => st.eval(`!!document.querySelector('#pref-linkWindow')`));
    check(await st.eval(`document.querySelector('#pref-linkWindow').classList.contains('on')`),
          'Look and feel\'s switch is there, on');
    await st.eval(`document.querySelector('#pref-linkWindow').click(), 1`);
    await until(() => st.eval(`!document.querySelector('#pref-linkWindow').classList.contains('on')`));
    st.close();
    await sleep(500);
    await linkFromAnotherApp(`${SITE}/as-tab`);
    const t = await until(() => pageAt(`${SITE}/as-tab`), 10000);
    check(!!t && (await windowOf(t.id)) === await windowOf((await pageAt(`${SITE}/main`)).id),
          'switched off, the link opens as a tab in the main window');
    check((await linkBars()).every(b => !b.chip), 'and no small window');
  } else {
    check(false, 'Ctrl+, opened Settings');
  }
}

await quitCleanly(browser, browser.log, check, 'link window', () => br.send('Browser.close'));
server.close();
console.log(failures ? `\n${failures} link-window check(s) failed` : '\nall link-window checks passed');
if (failures) console.log(`(logs and dumps kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
