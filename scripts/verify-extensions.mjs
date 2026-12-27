#!/usr/bin/env node
// Platforms: linux win
// Extensions without Chromium's toolbar (LOAF-87). Loafer hides the native
// toolbar, extension buttons and puzzle menu included; the site-controls
// panel lists the extensions instead, runs them -- popups hanging below the
// search bar, over the page -- and pins them to Chromium's own pinned list.
// The search bar shows the pinned ones: three, then "+N" and its menu.
//
// Also:
//   - with the sidebar hidden, openPopup() and the shortcut open the popup
//     on the page's top-left corner: it hung from the parked sidebar, off
//     the window (LOAF-414);
//   - pins survive a restart;
//   - Manage opens the Settings window's Extensions on that extension
//     (LOAF-193), and its Options the options page, without aborting the
//     browser (LOAF-202);
//   - embedded options show over the extension's details in the Settings
//     window, never on chrome://extensions, which still loads by its address
//     (LOAF-203).
//
//   node scripts/verify-extensions.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (UI DevTools: where the popup is) and
// <port>+2 (a test page). Runs its own browser on a throwaway profile, with
// four unpacked test extensions it writes itself:
//   Alpha  a popup, a badge its background sets, a shortcut (Ctrl+Shift+Y)
//          and an options page;
//   Beta   no popup: a click reaches its action.onClicked;
//   Gamma, Delta  plain ones, for the bar's "+1" (step B); Delta's options
//          are embedded (open_in_tab false), for LOAF-203.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1, PAGE_PORT = PORT + 2;
const base = `http://127.0.0.1:${PORT}`;
const PAGE = `http://127.0.0.1:${PAGE_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-extensions-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- The test extensions -------------------------------------------------------
function extension(dir, manifest, files = {}) {
  const d = path.join(TMP, dir);
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({manifest_version: 3, version: '1.0', ...manifest}));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(d, name), text);
  return d;
}
const EXTS = [
  extension('alpha', {name: 'Alpha Popup', action: {default_popup: 'popup.html', default_title: 'Alpha'},
                      commands: {_execute_action: {suggested_key: {default: 'Ctrl+Shift+Y'}}},
                      options_page: 'options.html',
                      background: {service_worker: 'bg.js'}}, {
    'bg.js': `chrome.action.setBadgeText({text: '7'});`,
    'popup.html': '<!doctype html><body style="width:260px;height:140px;margin:0">Alpha popup</body>',
    'options.html': '<!doctype html><title>Alpha options</title><p>Options',
  }),
  extension('beta', {name: 'Beta Click', action: {default_title: 'Beta'}, permissions: ['storage'],
                     background: {service_worker: 'bg.js'}}, {
    'bg.js': `chrome.action.onClicked.addListener(() => chrome.storage.local.set({clicked: Date.now()}));`,
  }),
  extension('gamma', {name: 'Gamma', action: {}}),
  // Embedded options (LOAF-203): shown in Loafer's Extensions page.
  extension('delta', {name: 'Delta', action: {}, options_ui: {page: 'opts.html', open_in_tab: false}}, {
    'opts.html': '<!doctype html><title>Delta options</title><body style="width:320px;height:180px;margin:0">Delta options',
  }),
];

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Test page</title><p>A page for the extensions.');
}).listen(PAGE_PORT, '127.0.0.1');

// --- The browser -----------------------------------------------------------------
const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
let child = null;
function launch(tag) {
const log = fs.openSync(path.join(profile, `chrome-${tag}.log`), 'w');
child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
  // --load-extension is off by default since M137; this build's tests need it.
  '--disable-features=OptimizationHints,MediaRouter,DisableLoadExtensionCommandLineSwitch',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  // A popup's largest size is the screen space around it where the platform
  // knows global coordinates -- headless does, and its default screen is
  // tiny, which pins popups at their 25px minimum. (Wayland doesn't: 800x600.)
  '--ozone-override-screen-size=1920,1200',
  `--load-extension=${EXTS.join(',')}`,
  PAGE,
], {stdio: ['ignore', log, log]});
return until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000);
}
process.on('exit', () => child?.kill('SIGKILL'));
// Stopped by verify-sidebar.sh's time limit: the exit handler above still
// takes the browser down (LOAF-169).
process.on('SIGTERM', () => process.exit(1));
if (!await launch('1')) {
  console.log('  FAIL the browser never came up'); process.exit(1);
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
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
async function attach(match, ms = 8000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}

let sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
if (!sidebar) { check(false, 'the sidebar is there'); process.exit(1); }
await attach(t => t.type === 'page' && t.url === PAGE);
await sleep(1500);

// The extensions' ids, from chrome://extensions' own API.
const extPage = await (async () => {
  const t = await (await fetch(`${base}/json/new?chrome://extensions`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  await until(() => c.eval(`location.href.startsWith('chrome://extensions') && !!chrome.developerPrivate`));
  return {c, id: t.id};
})();
const info = () => extPage.c.eval(`chrome.developerPrivate.getExtensionsInfo().then(l => l.map(e => ({id: e.id, name: e.name, pinned: !!e.pinnedToToolbar})))`);
const all = await until(async () => { const l = await info(); return l && l.length === 4 ? l : null; }, 10000);
check(!!all, `the four test extensions are loaded (${JSON.stringify((await info())?.map(e => e.name))})`);
if (!all) process.exit(1);
const ID = Object.fromEntries(all.map(e => [e.name.split(' ')[0].toLowerCase(), e.id]));
// Back to the test page, so it is the active tab.
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await br.send('Target.closeTarget', {targetId: extPage.id});
  br.close();
}
await sleep(800);

// --- The panel -----------------------------------------------------------------------
const buttonOn = () => sidebar.eval(`document.querySelector('#site-controls').classList.contains('on')`);
async function openPanel() {
  if (!(await buttonOn())) await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
  await until(buttonOn, 5000);
  const c = await attach(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
  if (c) await until(() => c.eval(`document.querySelectorAll('#exts .ext-row').length > 0 || !document.querySelector('#no-exts').hidden`), 5000);
  return c;
}
const rows = c => c.eval(`[...document.querySelectorAll('#exts .ext-row')].map(r => ({
    id: r.dataset.id, name: r.querySelector('.grow').textContent, icon: r.querySelector('img').src,
    pinned: r.querySelector('.pin').getAttribute('aria-pressed') === 'true', enabled: !r.querySelector('.item').disabled}))`);

console.log('   the panel lists them');
let panel = await openPanel();
check(!!panel, 'the site-controls button opens the panel');
if (!panel) process.exit(1);
let list = await rows(panel);
check(list && list.map(r => r.name).join(',') === 'Alpha Popup,Beta Click,Delta,Gamma',
      `every extension, by name (${JSON.stringify(list?.map(r => r.name))})`);
check(list && list.every(r => r.icon.startsWith('data:image/png;base64,') && r.icon.length > 200),
      'each with its icon');
check(list && list.every(r => !r.pinned && r.enabled), 'none pinned yet, all can run on this page');

// A badge its background sets is drawn into the icon, and a new one repaints it.
const alphaWorker = await attach(t => t.type === 'service_worker' && (t.url || '').includes(ID.alpha));
const iconBefore = list?.find(r => r.id === ID.alpha)?.icon;
await alphaWorker?.eval(`chrome.action.setBadgeText({text: '42'})`);
const repainted = await until(async () => { const r = (await rows(panel)).find(r => r.id === ID.alpha); return r && r.icon !== iconBefore ? r : null; }, 5000);
check(!!repainted, "a badge change repaints the extension's icon in the open panel");

// An extension that turns itself off for the tab is dimmed, and can't be run.
const betaWorker = await attach(t => t.type === 'service_worker' && (t.url || '').includes(ID.beta));
await betaWorker?.eval(`chrome.action.disable()`);
check(!!await until(async () => (await rows(panel)).find(r => r.id === ID.beta && !r.enabled), 5000),
      'an extension disabled for the page is dimmed');
await betaWorker?.eval(`chrome.action.enable()`);
await until(async () => (await rows(panel)).find(r => r.id === ID.beta && r.enabled), 5000);

// Pinning: Chromium's own list, which chrome://extensions shows too.
await panel.eval(`document.querySelector('.ext-row[data-id="${ID.gamma}"] .pin').click(), 1`);
check(!!await until(async () => (await rows(panel)).find(r => r.id === ID.gamma && r.pinned), 5000),
      'the pin toggle pins it (the panel shows it pinned)');
{
  const t = await (await fetch(`${base}/json/new?chrome://extensions`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  await until(() => c.eval(`!!chrome.developerPrivate`));
  const pinned = await c.eval(`chrome.developerPrivate.getExtensionsInfo().then(l => l.filter(e => e.pinnedToToolbar).map(e => e.name))`);
  check(JSON.stringify(pinned) === '["Gamma"]', `and it is Chromium's pin: chrome://extensions says so (${JSON.stringify(pinned)})`);
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await br.send('Target.closeTarget', {targetId: t.id});
  br.close();
  await sleep(800);
}
panel = await openPanel();
await panel.eval(`document.querySelector('.ext-row[data-id="${ID.gamma}"] .pin').click(), 1`);
check(!!await until(async () => (await rows(panel)).find(r => r.id === ID.gamma && !r.pinned), 5000), 'and again unpins it');

// --- Running one -------------------------------------------------------------------
// Where the popup is: a widget of its own, found over UI DevTools.
async function popupBounds() {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  const doc = (await ws.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  let widget = null;
  const walk = (n, w) => {
    if (n.nodeName === 'Widget') w = n;
    if (attr(n, 'class') === 'ExtensionPopup') widget = w;
    (n.children || []).forEach(c => walk(c, w));
  };
  walk(doc, null);
  const b = widget ? (await ws.send('DOM.getNodeBoundsInScreen', {nodeId: widget.nodeId})).result?.boundsInScreen : null;
  ws.close();
  return b;
}
const bar = await sidebar.eval(`(() => { const r = document.querySelector('#urlchip').getBoundingClientRect();
    return {x: screenX + r.left, bottom: screenY + r.bottom, sidebarRight: screenX + innerWidth}; })()`);
const popupTarget = () => targets().then(l => l.find(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`)));

console.log('   running one from the panel');
await panel.eval(`document.querySelector('.ext-row[data-id="${ID.alpha}"] .item').click(), 1`);
check(!!await until(async () => !(await buttonOn()), 4000), 'a click closes the panel');
check(!!await until(popupTarget, 8000), "and opens the extension's popup");
// It shows once its page has loaded and sized itself (260x140 here, wider than the sidebar).
const sized = async () => { const b = await popupBounds(); return b && b.width > 150 ? b : null; };
let where = await until(sized, 8000);
check(where && Math.abs(where.x - bar.x) <= 24 && where.y >= bar.bottom - 4 && where.y <= bar.bottom + 40,
      `below the search bar, from its left edge (popup ${JSON.stringify(where)}; bar ${bar.x},${bar.bottom})`);
check(where && where.x + where.width > bar.sidebarRight && where.x + where.width < 1600 && where.y + where.height < 1000,
      'over the page, inside the window');
// Closed from its own page, as a popup's button would.
{
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  check(!!await until(async () => !(await popupTarget()), 5000), 'it closes');
}

panel = await openPanel();
await betaWorker?.eval(`chrome.storage.local.remove('clicked')`);
await panel.eval(`document.querySelector('.ext-row[data-id="${ID.beta}"] .item').click(), 1`);
check(!!await until(() => betaWorker?.eval(`chrome.storage.local.get('clicked').then(r => r.clicked || 0)`), 5000),
      'one without a popup gets its click (action.onClicked)');

// The extension's own openPopup(): no click here, so it hangs at the search bar.
// Only for the active window: a headless one isn't until told.
const opened = await alphaWorker?.eval(`chrome.windows.getAll().then(async w => {
    await chrome.windows.update(w[0].id, {focused: true});
    return chrome.action.openPopup({windowId: w[0].id});
  }).then(() => 'opened', e => String(e))`);
const byApi = await until(popupTarget, 8000);
where = byApi ? await until(sized, 8000) : null;
check(!!byApi && where && Math.abs(where.x - bar.x) <= 24 && where.y >= bar.bottom - 4 && where.y <= bar.bottom + 40,
      `the extension's own openPopup() opens below the search bar too (${opened}; ${JSON.stringify(where)})`);
{
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  await until(async () => !(await popupTarget()), 5000);
}
// Its keyboard shortcut: the same, from the page.
{
  const page = await attach(t => t.type === 'page' && t.url === PAGE);
  await page?.send('Page.bringToFront');
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page?.send('Input.dispatchKeyEvent', {type, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 89,
                                                modifiers: 2 | 8});  // Ctrl, Shift
  }
  const byKey = await until(popupTarget, 8000);
  where = byKey ? await until(sized, 8000) : null;
  check(!!byKey && where && Math.abs(where.x - bar.x) <= 24 && where.y >= bar.bottom - 4 && where.y <= bar.bottom + 40,
        `its keyboard shortcut opens it below the search bar (${JSON.stringify(where)})`);
}
const alive = await fetch(`${base}/json/version`).then(r => r.ok).catch(() => false);
check(alive, 'and the browser carries on');

{
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  await until(async () => !(await popupTarget()), 5000);
}

// --- The sidebar hidden (LOAF-414) -------------------------------------------------
// Hidden, the sidebar page is parked left of the window with its search bar
// (LOAF-207), and a popup hung from that search bar opened off the window,
// off the screen with the window at its left edge. It hangs on the page
// instead, at its top-left corner as a permission prompt does. Headless puts
// the window at the screen's 0,0, so the bug reads as a negative x.
console.log('   with the sidebar hidden');
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
// Past the run window too (kRunAnchorWindow, 2 s): a Run() from the panel
// keeps the anchor where it was clicked for its own popup, and beta's,
// above, was well inside it on a Release build -- openPopup() then hung
// from the docked search bar's place (LOAF-424).
await sleep(2200);
{
  const hidOpened = await alphaWorker?.eval(`chrome.windows.getAll().then(async w => {
      await chrome.windows.update(w[0].id, {focused: true});
      return chrome.action.openPopup({windowId: w[0].id});
    }).then(() => 'opened', e => String(e))`);
  const got = await until(popupTarget, 8000);
  const w = got ? await until(sized, 8000) : null;
  check(!!got && w && w.x >= 0 && w.x <= 60 && w.y >= 0 && w.y <= 60,
        `hidden, the extension's own openPopup() opens on the page's top-left corner, inside the window (${hidOpened}; ${JSON.stringify(w)})`);
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  await until(async () => !(await popupTarget()), 5000);
}
{
  const page = await attach(t => t.type === 'page' && t.url === PAGE);
  await page?.send('Page.bringToFront');
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page?.send('Input.dispatchKeyEvent', {type, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 89,
                                                modifiers: 2 | 8});  // Ctrl, Shift
  }
  const got = await until(popupTarget, 8000);
  const w = got ? await until(sized, 8000) : null;
  check(!!got && w && w.x >= 0 && w.x <= 60 && w.y >= 0 && w.y <= 60,
        `hidden, its keyboard shortcut opens it there too (${JSON.stringify(w)})`);
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  await until(async () => !(await popupTarget()), 5000);
}
await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
await sleep(800);

// --- The search bar (step B) ---------------------------------------------------
console.log('   pinned on the search bar');
const barIcons = () => sidebar.eval(`({icons: [...document.querySelectorAll('#bar-exts .bar-xt')].map(b => ({id: b.dataset.id,
    off: b.classList.contains('off'), icon: b.querySelector('img').src})),
    more: document.querySelector('#bar-more')?.textContent || ''})`);
check((await barIcons()).icons.length === 0, 'with nothing pinned, the search bar has no extension icons');
// Pinned in this order, from the panel.
panel = await openPanel();
for (const name of ['alpha', 'beta', 'gamma', 'delta']) {
  await panel.eval(`document.querySelector('.ext-row[data-id="${ID[name]}"] .pin').click(), 1`);
  await until(async () => (await rows(panel)).find(r => r.id === ID[name] && r.pinned), 5000);
}
let barNow = await until(async () => { const b = await barIcons(); return b.icons.length === 3 ? b : null; }, 5000);
check(barNow && barNow.icons.map(i => i.id).join() === [ID.alpha, ID.beta, ID.gamma].join() && barNow.more === '+1',
      `four pinned: the first three on the bar, in pinned order, then "+1" (${JSON.stringify(barNow && {ids: barNow.icons.map(i => Object.keys(ID).find(k => ID[k] === i.id)), more: barNow.more})})`);
check(barNow && barNow.icons.every(i => i.icon.startsWith('data:image/png;base64,')), 'each with its icon');
await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
await until(async () => !(await buttonOn()), 4000);
await sleep(400);

// "+1": its menu has the fourth, and unpinning it there takes the chip away.
await sidebar.eval(`document.querySelector('#bar-more').click(), 1`);
const more = await until(() => sidebar.eval(`(() => { const m = document.querySelector('#more-exts');
    return m && {head: m.querySelector('.ctx-head').textContent, ids: [...m.querySelectorAll('.ctx-xt')].map(r => r.dataset.id)}; })()`), 3000);
check(more && more.head === 'Also pinned' && more.ids.join() === ID.delta,
      `"+1" opens "Also pinned", with the fourth (${JSON.stringify(more)})`);
await sidebar.eval(`document.querySelector('#more-exts .ctx-xt[data-id="${ID.delta}"] .ctx-pin').click(), 1`);
barNow = await until(async () => { const b = await barIcons(); return b.icons.length === 3 && !b.more ? b : null; }, 5000);
check(!!barNow, 'unpinning it there leaves three, and the chip goes');

// A click runs it, the popup below that icon.
const iconAt = id => sidebar.eval(`(() => { const r = document.querySelector('#bar-exts .bar-xt[data-id="${id}"]').getBoundingClientRect();
    return {x: screenX + r.left, bottom: screenY + r.bottom}; })()`);
{
  const at = await iconAt(ID.alpha);
  await sidebar.eval(`document.querySelector('#bar-exts .bar-xt[data-id="${ID.alpha}"]').click(), 1`);
  const up = await until(popupTarget, 8000);
  const b = up ? await until(sized, 8000) : null;
  check(!!up && b && Math.abs(b.x - at.x) <= 24 && b.y >= at.bottom - 6 && b.y <= at.bottom + 40 && b.x + b.width < 1600,
        `a click on its icon opens its popup below that icon, inside the window (popup ${JSON.stringify(b)}; icon ${at.x},${at.bottom})`);
  const pop = await attach(t => (t.url || '').startsWith(`chrome-extension://${ID.alpha}/popup.html`));
  await pop?.eval(`window.close(), 1`);
  await until(async () => !(await popupTarget()), 5000);
}

// Badges and whether it can run follow, live.
{
  const before = (await barIcons()).icons.find(i => i.id === ID.alpha)?.icon;
  await alphaWorker?.eval(`chrome.action.setBadgeText({text: '99'})`);
  check(!!await until(async () => (await barIcons()).icons.find(i => i.id === ID.alpha && i.icon !== before), 5000),
        'a badge change repaints its icon on the bar');
  await betaWorker?.eval(`chrome.action.disable()`);
  check(!!await until(async () => (await barIcons()).icons.find(i => i.id === ID.beta && i.off), 5000),
        'one disabled for the page is dimmed on the bar');
  await betaWorker?.eval(`chrome.action.enable()`);
  await until(async () => (await barIcons()).icons.find(i => i.id === ID.beta && !i.off), 5000);
}

// Right-click: Unpin and Manage extension.
{
  await sidebar.eval(`(() => { const b = document.querySelector('#bar-exts .bar-xt[data-id="${ID.beta}"]');
      const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: r.left + 5, clientY: r.top + 5})); return 1; })()`);
  const items = await until(() => sidebar.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`), 3000);
  check(items && items.join() === 'Unpin,Manage extension',
        `a right-click offers Unpin and Manage extension -- no Options without an options page (${JSON.stringify(items)})`);
  await sidebar.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Unpin').click(), 1`);
  barNow = await until(async () => { const b = await barIcons(); return b.icons.length === 2 ? b : null; }, 5000);
  check(barNow && barNow.icons.map(i => i.id).join() === [ID.alpha, ID.gamma].join(), 'Unpin takes it off the bar');
}

// One with an options page offers Options (LOAF-96), which opens it.
{
  await sidebar.eval(`(() => { const b = document.querySelector('#bar-exts .bar-xt[data-id="${ID.alpha}"]');
      const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: r.left + 5, clientY: r.top + 5})); return 1; })()`);
  const items = await until(() => sidebar.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`), 3000);
  check(items && items.join() === 'Unpin,Options,Manage extension',
        `with an options page, the menu has Options between them (${JSON.stringify(items)})`);
  await sidebar.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Options').click(), 1`);
  const opened = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === `chrome-extension://${ID.alpha}/options.html`), 5000);
  check(!!opened, 'Options opens its options page in a tab');
  if (opened) {
    const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
    await br.send('Target.closeTarget', {targetId: opened.id});
    br.close();
    await sleep(500);
  }
}

// Manage: Loafer's own Extensions page, in the Settings window (LOAF-193),
// and the panel closes.
panel = await openPanel();
await panel.eval(`document.querySelector('#manage').click(), 1`);
const settingsT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 5000);
check(!!settingsT, 'Manage opens the Settings window');
check(!!await until(async () => !(await buttonOn()), 4000), 'and closes the panel');
let sw = settingsT ? await attach(t => t.id === settingsT.id) : null;
const onGroup = sw && await until(() => sw.eval(`location.hash === '#extensions' && document.querySelector('#group-title').textContent === 'Extensions'`), 5000);
check(!!onGroup, 'on its Extensions');

// The page itself: the four, each with its switch; one turned off and on;
// an extension's details.
if (sw) {
  const rows = await until(() => sw.eval(`(() => { const r = [...document.querySelectorAll('#ext-list .row')];
      return r.length === 4 ? r.map(x => ({name: x.querySelector('.row-label').textContent, on: x.querySelector('.toggle').classList.contains('on')})) : null; })()`), 5000);
  check(rows && rows.map(r => r.name.split(' ')[0]).join() === 'Alpha,Beta,Delta,Gamma' && rows.every(r => r.on),
        `lists the four, by name, each on (${JSON.stringify(rows)})`);
  const state = id => sw.eval(`chrome.developerPrivate.getExtensionsInfo({includeDisabled: true}).then(l => l.find(e => e.id === '${id}')?.state)`);
  await sw.eval(`document.querySelector('#ext-toggle-${ID.delta}').click(), 1`);
  check(!!await until(async () => (await state(ID.delta)) === 'DISABLED', 5000), 'its switch turns Delta off');
  await sw.eval(`document.querySelector('#ext-toggle-${ID.delta}').click(), 1`);
  check(!!await until(async () => (await state(ID.delta)) === 'ENABLED', 5000), 'and on again');
  await sw.eval(`document.querySelector('#ext-${ID.alpha}').click(), 1`);
  const detail = await until(() => sw.eval(`(() => { const h = document.querySelector('#ext-detail-head');
      return h && !h.closest('[hidden]') ? {name: h.querySelector('.row-label').textContent, hash: location.hash,
          keys: [...document.querySelectorAll('.chord')].map(c => c.textContent),
          options: !!document.querySelector('#ext-options'), pinned: document.querySelector('#ext-pin').classList.contains('on'),
          remove: !!document.querySelector('#ext-remove')} : null; })()`), 5000);
  check(detail && /^Alpha/.test(detail.name) && detail.hash === `#extensions/${ID.alpha}`,
        `a row opens its details (${JSON.stringify(detail)})`);
  check(detail && detail.keys.includes('Ctrl+Shift+Y') && detail.options && detail.pinned && detail.remove,
        'with its shortcut, its options, pinned to the search bar, and Remove');
  // Options, from here: developerPrivate.showOptions aborted the browser, the
  // Settings window being no browser window (LOAF-202). A tab in the main
  // window instead.
  await sw.eval(`document.querySelector('#ext-options').click(), 1`);
  const optionsTab = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === `chrome-extension://${ID.alpha}/options.html`), 5000);
  const stillUp = await until(() => sw.eval(`location.hash`), 3000);
  check(!!optionsTab && stillUp === `#extensions/${ID.alpha}`,
        `its Options opens the options page in a tab, and the browser stays up (${stillUp})`);
  if (optionsTab) {
    const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
    await br.send('Target.closeTarget', {targetId: optionsTab.id});
    br.close();
    await sleep(500);
  }
  await sw.eval(`document.querySelector('#ext-pin').click(), 1`);
  check(!!await until(async () => { const b = await barIcons(); return b.icons.length === 1 && b.icons[0].id === ID.gamma; }, 5000),
        'Pin to the search bar, off: it leaves the bar');
  await sw.eval(`document.querySelector('#ext-pin').click(), 1`);
  check(!!await until(async () => (await barIcons()).icons.length === 2, 5000), 'and on: it comes back');
  // Embedded options (LOAF-203): Delta's show over its details, here -- not
  // on chrome://extensions, as Chromium shows them.
  {
    const OPTS = `chrome-extension://${ID.delta}/opts.html`;
    const dialogNow = () => sw.eval(`(() => { const d = document.querySelector('#ext-options-dialog');
        return d ? {shown: !d.hidden, name: d.querySelector('.options-name')?.textContent || '',
                    view: !!d.querySelector('#ext-options-view'), hash: location.hash} : null; })()`);
    const chromeExtensions = async () => (await targets()).some(t => (t.url || '').startsWith('chrome://extensions'));
    await sw.eval(`document.querySelector('#ext-back').click(), 1`);
    await sw.eval(`document.querySelector('#ext-${ID.delta}').click(), 1`);
    await until(() => sw.eval(`/^Delta/.test(document.querySelector('#ext-detail-head .row-label')?.textContent || '')`), 5000);
    await sw.eval(`document.querySelector('#ext-options').click(), 1`);
    const guest = await until(async () => (await targets()).find(t => t.url === OPTS), 8000);
    let d = await dialogNow();
    check(!!guest && guest.type !== 'page' && d?.shown && d.name === 'Delta' && d.view && !(await chromeExtensions()),
          `embedded options show here, over its details, the options page loaded in them -- no chrome://extensions, no tab (${JSON.stringify({type: guest?.type, d})})`);
    await sw.eval(`document.querySelector('#ext-options-close').click(), 1`);
    const closed = await until(async () => (await dialogNow())?.shown === false && !(await targets()).some(t => t.url === OPTS), 5000);
    check(!!closed, 'the close button takes them away, and the options page with them');

    // From the extension itself (chrome.runtime.openOptionsPage), as from the
    // panel or the search bar: the Settings window, on them.
    const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
    const tab = (await br.send('Target.createTarget', {url: `chrome-extension://${ID.delta}/opts.html?tab`})).result?.targetId;
    const own = tab && await attach(t => t.id === tab);
    await until(() => own.eval(`document.readyState === 'complete'`), 5000);
    await own?.eval(`chrome.runtime.openOptionsPage().then(() => 1, () => 0)`);
    d = await until(async () => { const x = await dialogNow(); return x?.shown ? x : null; }, 8000) || await dialogNow();
    check(d?.shown && d.name === 'Delta' && d.hash === `#extensions/${ID.delta}/options` && !(await chromeExtensions()),
          `the extension's own openOptionsPage() opens them in the Settings window too (${JSON.stringify(d)})`);
    own?.close();
    if (tab) await br.send('Target.closeTarget', {targetId: tab});
    br.close();
    await sw.eval(`document.querySelector('#ext-options-close').click(), 1`);
    await until(async () => (await dialogNow())?.shown === false, 3000);
  }
  await sw.eval(`document.querySelector('#ext-back').click(), 1`);
  check(!!await until(() => sw.eval(`!document.querySelector('#ext-list').closest('[hidden]') && location.hash === '#extensions'`), 3000),
        'All extensions goes back to the list');
  // Developer mode shows the developer's buttons.
  await sw.eval(`document.querySelector('#ext-dev-mode').click(), 1`);
  check(!!await until(() => sw.eval(`!document.querySelector('#ext-dev-tools').hidden && !!document.querySelector('#ext-load-unpacked')`), 3000),
        'Developer mode: Load unpacked, Pack extension and Update');
  await sw.eval(`document.querySelector('#ext-dev-mode').click(), 1`);
}

// Manage extension, from the bar's right-click: the details of that one.
{
  await sidebar.eval(`(() => { const b = document.querySelector('#bar-exts .bar-xt[data-id="${ID.gamma}"]');
      const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: r.left + 5, clientY: r.top + 5})); return 1; })()`);
  await until(() => sidebar.eval(`!!document.querySelector('.ctx .ctx-item')`), 3000);
  await sidebar.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Manage extension').click(), 1`);
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 5000);
  if (t && !sw) sw = await attach(x => x.id === t.id);
  const gamma = sw && await until(() => sw.eval(`(() => { const h = document.querySelector('#ext-detail-head');
      return h && !h.closest('[hidden]') && /^Gamma/.test(h.querySelector('.row-label').textContent) ? location.hash : null; })()`), 5000);
  check(gamma === `#extensions/${ID.gamma}`, `Manage extension opens the Settings window on its details (${gamma})`);
  if (sw) {
    await sw.eval(`document.querySelector('#wc-close').click(), 1`);
    sw.close();
    await sleep(800);
  }
}

// chrome://extensions stays, by its address; on it -- one of Loafer's own
// pages -- the panel has the extensions alone.
{
  const t = await (await fetch(`${base}/json/new?chrome://extensions`, {method: 'PUT'})).json();
  const c = await attach(x => x.id === t.id);
  check(!!await until(() => c.eval(`!!document.querySelector('extensions-manager')`), 5000), 'chrome://extensions still loads, by its address');
  await sleep(800);
}
panel = await openPanel();
const part = panel ? await panel.eval(`({site: !document.querySelector('#site-part').hidden, rows: document.querySelectorAll('#exts .ext-row').length})`) : null;
check(part && !part.site && part.rows === 4, `on a Loafer page the panel has the extensions alone (${JSON.stringify(part)})`);

// Pins last: after a restart the bar has the same, in the same order.
{
  // As they are now: Alpha, unpinned and pinned again in Settings, is last.
  const before = (await barIcons()).icons.map(i => i.id);
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(child, path.join(profile, 'chrome-1.log'), check, 'first launch',
                    () => br.send('Browser.close'));
  await launch('2');
  sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  const after = sidebar ? await until(async () => { const b = await barIcons(); return b.icons.length ? b : null; }, 10000) : null;
  check(after && before.length === 2 && after.icons.map(i => i.id).join() === before.join(),
        `after a restart the bar has the same pins, in order (${JSON.stringify(after?.icons.map(i => Object.keys(ID).find(k => ID[k] === i.id)))})`);
}

// The second launch quits too, and cleanly (LOAF-165).
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(child, path.join(profile, 'chrome-2.log'), check, 'second launch',
                    () => br.send('Browser.close'));
  child = null;
}

// Kept on a failure, with the browser's log.
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
