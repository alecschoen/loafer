#!/usr/bin/env node
// Platforms: linux win
// Private windows (LOAF-140): Ctrl+Shift+N opens a window with one black
// "Private" space of its own, on Loafer's empty window rather than
// Chromium's incognito page, and nothing done there is kept.
//   - Look: its only space is "Private" in black, with its mask; the sidebar
//     is just that, New Tab and the tabs -- no favourites, pinned section or
//     divider -- and its page is the empty window.
//   - Menus: no Pin, "Add to favorites", favourite removal or New folder.
//   - The browser refuses what would save, whatever the page sends: a
//     handler made straight from the private sidebar asks to add a
//     favourite, a space, a folder and a pin, rename the space and switch the
//     window colouring off, and none of it happens. A tab rename, which isn't
//     saved, works. What asks for an answer gets a no: a pin's address
//     changed, a pin put on its tab's page (LOAF-699).
//   - Apart: normal and private windows never list each other's tabs, and a
//     tab can't be dragged from one to the other either way.
//   - A tab torn out of a private window lands in another private window,
//     with its own "Private" space.
//   - After a crash, no private window comes back; after a clean quit, the
//     normal profile's Preferences and session hold nothing from the private
//     windows.
//
//   node scripts/verify-private-window.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, on a
// throwaway profile seeded with one space, a pin and a favourite.
import {spawn} from 'node:child_process';
import {screenOrigin, realDrag, toScreen} from './win/pointer.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-private-'));
const PROFILE = path.join(TMP, 'profile');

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

// One space with a pin, and a favourite: what the normal profile keeps.
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30,
  favorites: [{url: `${SITE}/fav`, title: 'Fav'}],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [],
            pins: [{id: 10, url: `${SITE}/pinned`, title: '', name: 'Pinned', folder: 0, pos: 0}]}]}}}));

// --- The browser -------------------------------------------------------------
let child = null, current = '';
async function launch(tag) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', log, log]});
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
async function quit() {
  const b = await browserCdp();
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
async function browserCdp() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  return b;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }

// Every sidebar, with whether it's a private window's.
async function sidebars() {
  const out = [];
  for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar'))) {
    const c = await attach(t);
    const priv = await c.eval(`document.body.classList.contains('private')`);
    out.push({c, priv, id: t.id});
  }
  return out;
}
const tabTitles = s => s.c.eval(`[...document.querySelectorAll('.today-list .tab .t')].map(e => e.textContent.trim())`);

// A handler of the sidebar's own kind, made from the page: what a page could
// send the browser, whatever the sidebar shows. Its tab list lands in
// window.__tabs. It replaces the sidebar's own handler, so the sidebar's
// rows stop following after this; what the browser holds is read from here.
const HANDLER = `(async () => {
  const m = await import('./loafer_sidebar.mojom-webui.js');
  const cb = new m.PageCallbackRouter();
  const h = new m.PageHandlerRemote();
  m.PageHandlerFactory.getRemote().createPageHandler(cb.$.bindNewPipeAndPassRemote(), h.$.bindNewPipeAndPassReceiver());
  cb.onTabsChanged.addListener(tabs => window.__tabs = tabs.map(t => ({id: t.id, title: t.title, name: t.name, space: t.spaceId})));
  cb.onSpacesChanged.addListener((list, active) => window.__active = active);
  window.__h = h;
  return true;
})()`;

// Ctrl+Shift+N, as the keyboard sends it, to a page: unhandled there, it goes
// to the window's shortcuts.
async function newPrivateWindow(page) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN',
                                               windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  }
}

// --- 1. A private window --------------------------------------------------------
console.log('>> 1. Ctrl+Shift+N');
await launch('private');
const b = await browserCdp();
const normalId = (await b.send('Target.createTarget', {url: `${SITE}/normal`})).result.targetId;
const normalPage = await attach(await until(async () => (await targets()).find(t => t.id === normalId)));
await until(() => normalPage.eval(`document.title === 'normal'`));
await newPrivateWindow(normalPage);
let all = await until(async () => { const s = await sidebars(); return s.some(x => x.priv) ? s : null; }, 10000);
check(!!all, 'Ctrl+Shift+N opens a private window');
if (!all) { await quit(); process.exit(1); }
let priv = all.find(s => s.priv), normal = all.find(s => !s.priv);
const look = await priv.c.eval(`(() => ({
  name: document.querySelector('#space-head')?.textContent.trim(),
  accent: getComputedStyle(document.body).getPropertyValue('--accent').trim().toLowerCase(),
  mask: document.querySelector('#space-head .glyph')?.dataset['icon'],
  pinned: getComputedStyle(document.querySelector('.pinned-list')).display,
  favs: getComputedStyle(document.getElementById('favs')).display,
  divider: getComputedStyle(document.querySelector('.divider')).display,
  headTop: document.querySelector('#space-head').getBoundingClientRect().top,
  newTabTop: document.querySelector('.newtab').getBoundingClientRect().top,
  own: document.body.classList.contains('window-space'),
}))()`);
check(/Private/.test(look?.name || ''), `its one space is "Private" (${look?.name})`);
check(look?.accent === '#000000', `in black (${look?.accent})`);
check(look?.own, 'a space of its own: no switcher, no "+", nothing to edit');
check(look?.mask === 'venetian-mask', `with its mask (${look?.mask})`);
check(look?.pinned === 'none', 'no pinned section');
check(look?.favs === 'none' && look?.divider === 'none', `no favourites and no divider: only its tabs (${look?.favs}, ${look?.divider})`);
check(look && look.headTop < look.newTabTop, `"Private" first, then New Tab (${look?.headTop} < ${look?.newTabTop})`);
const infos = (await b.send('Target.getTargets')).result.targetInfos.filter(t => t.type === 'page');
const privContext = (await b.send('Target.getTargets')).result.targetInfos
    .find(t => t.url.startsWith('chrome://loafer-sidebar') && t.targetId === priv.id)?.browserContextId;
const privPages = infos.filter(t => t.browserContextId === privContext && !t.url.startsWith('chrome://loafer'));
check(privPages.length === 1 && privPages[0].url === 'about:blank#loafer-start',
      `it opens on Loafer's empty window, not Chromium's incognito page (${privPages.map(t => t.url).join(', ')})`);

// --- 2. Its menus ------------------------------------------------------------------
console.log('>> 2. nothing to save in its menus');
const privPage = await attach(await until(async () => (await targets()).find(t => t.id === privPages[0].targetId)));
await privPage.send('Page.navigate', {url: `${SITE}/private-page`});
await until(async () => (await tabTitles(priv))?.includes('private-page'));
const order = await priv.c.eval(`(() => {
  const nt = document.querySelector('.newtab').getBoundingClientRect().top;
  const row = document.querySelector('.today-list .tab');
  return row ? [nt, row.getBoundingClientRect().top] : null;
})()`);
check(order && order[0] < order[1], `then the tabs (${order?.join(' < ')})`);
const tabMenu = await priv.c.eval(`(async () => {
  const row = [...document.querySelectorAll('.today-list .tab')].find(r => r.textContent.includes('private-page'));
  if (!row) return null;
  const r = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.x + 20, clientY: r.y + 5}));
  await new Promise(r => setTimeout(r, 300));
  const items = [...document.querySelectorAll('.ctx button, .ctx .ctx-item, .ctx [role=menuitem]')].map(e => e.textContent.trim()).filter(Boolean);
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
  return items;
})()`);
check(tabMenu && tabMenu.length > 0 && !tabMenu.some(t => /Pin|favorites/i.test(t)),
      `a tab's menu has no Pin or "Add to favorites" (${tabMenu?.join(' / ')})`);
const dotsMenu = await priv.c.eval(`(async () => {
  document.getElementById('menu').click();
  await new Promise(r => setTimeout(r, 300));
  const items = [...document.querySelectorAll('.ctx button, .ctx .ctx-item, .ctx [role=menuitem]')].map(e => e.textContent.trim()).filter(Boolean);
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
  return items;
})()`);
check(dotsMenu && dotsMenu.length > 0 && !dotsMenu.includes('New folder'), `⋯ has no New folder (${dotsMenu?.join(' / ')})`);

// --- 3. The browser refuses what would save --------------------------------------
console.log('>> 3. refused, whatever the page sends');
check(await priv.c.eval(HANDLER), 'a handler made from the private sidebar');
await until(() => priv.c.eval('window.__tabs && window.__active'));
const privTabs = await priv.c.eval('window.__tabs');
const privSpace = await priv.c.eval('window.__active');
const privTab = privTabs.find(t => t.title === 'private-page');
// Each on its own: one that throws on the page mustn't stop the rest.
const thrown = await priv.c.eval(`(() => {
  const h = window.__h, thrown = [];
  const calls = {
    addFavorite: () => h.addFavorite('${SITE}/leaked-favourite', 'Leaked favourite'),
    createSpace: () => h.createSpace('Leaked space', '', '#ff0000', '', 'auto', '', ''),
    createFolder: () => h.createFolder(${privSpace}, 'Leaked folder', 0, 0),
    pinTab: () => h.pinTab(${privSpace}, ${privTab?.id || 0}, 0, 0),
    renameSpace: () => h.renameSpace(${privSpace}, 'Leaked name'),
    renameTab: () => h.renameTab(${privTab?.id || 0}, 'Secret name'),
  };
  for (const [name, call] of Object.entries(calls)) {
    try { call(); } catch (e) { thrown.push(name + ': ' + e.message); }
  }
  return thrown;
})()`);
check(Array.isArray(thrown) && thrown.length === 0, `every call reached the browser (${JSON.stringify(thrown)})`);
for (const call of [`setPinUrl(${privSpace}, 1, '${SITE}/leaked')`, `pinCurrentPage(${privSpace}, 1)`]) {
  const answer = await priv.c.eval(`Promise.race([window.__h.${call}.then(r => JSON.stringify(r)), new Promise(r => setTimeout(r, 4000, 'no answer'))])`);
  check(answer === '{"ok":false}', `${call.split('(')[0]} answers no (${answer})`);
}
await sleep(1500);
// The tiles alone: since LOAF-357 each sits in a row of #favs.
const normalFavs = await normal.c.eval(`document.querySelectorAll('#favs .fav').length`);
check(normalFavs === 1, `no favourite added (${normalFavs} in the normal window)`);
const normalSpaces = await normal.c.eval(`[...document.querySelectorAll('#spaces > *')].map(e => e.title || e.getAttribute('aria-label') || '').join(',')`);
check(!/Leaked/.test(normalSpaces || ''), `no space added (${normalSpaces})`);
check(/Private/.test(await priv.c.eval(`document.querySelector('#space-head')?.textContent`) || ''), 'the private space not renamed');
check(await until(async () => (await priv.c.eval('window.__tabs'))?.some(t => t.name === 'Secret name')), 'a tab rename, which isn\'t saved, works');

// --- 4. Apart ----------------------------------------------------------------------
console.log('>> 4. normal and private windows apart');
const normalTitles = await tabTitles(normal), privTitles = await tabTitles(priv);
check(!normalTitles.some(t => /private|Secret/.test(t)), `the normal window doesn't list the private tab (${normalTitles.join(', ')})`);
check(!privTitles.includes('normal'), `nor the private window the normal one (${privTitles.join(', ')})`);
check(await normal.c.eval(HANDLER), 'a handler from the normal sidebar');
await until(() => normal.c.eval('window.__tabs'));
const normalTab = (await normal.c.eval('window.__tabs')).find(t => t.title === 'normal');
// On Windows a tab's drag is Windows' own (DoDragDrop), which follows the
// real left button (scripts/win/pointer.mjs), and the browser serves nothing
// else until it ends: the sidebars' calls below would wait for ever. There a
// real drag, from one sidebar's tab row onto the other's list, and the
// windows' tabs read after it.
const WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
let intoNormal, intoPrivate;
if (WINDOWS) {
  // Side by side, each sidebar in sight.
  for (const [title, left] of [['normal', 0], ['private-page', 960]]) {
    const t = (await targets()).find(t => t.type === 'page' && t.title === title);
    const {windowId} = (t && (await b.send('Browser.getWindowForTarget', {targetId: t.id})).result) || {};
    if (windowId) await b.send('Browser.setWindowBounds', {windowId, bounds: {left, top: 0, width: 940, height: 900}});
  }
  await sleep(1000);
  const rowOf = (s, name) => s.c.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(t => t.textContent.trim() === ${JSON.stringify(name)})?.closest('.tab').getBoundingClientRect();
      return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)} : null; })()`);
  const listEnd = s => s.c.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].pop()?.getBoundingClientRect();
      return r ? {x: Math.round(r.left + 40), y: Math.round(r.bottom - 4)} : null; })()`);
  // |name|'s row in |from| dropped at the end of |to|'s tabs: whether |to|
  // then lists it.
  async function realTabDrag(from, name, to) {
    const [o1, o2] = [await screenOrigin(from.c), await screenOrigin(to.c)];
    const [a, z] = [await rowOf(from, name), await listEnd(to)];
    if (!o1 || !o2 || !a || !z) { console.log(`   (no drag: ${JSON.stringify({o1, o2, a, z})})`); return undefined; }
    const p = toScreen(o1, a.x, a.y), q = toScreen(o2, z.x, z.y);
    await realDrag([p, [p[0], p[1] + 14], [Math.round((p[0] + q[0]) / 2), q[1]], q]);
    await sleep(2000);
    return (await tabTitles(to)).includes(name);
  }
  intoNormal = await realTabDrag(priv, 'private-page', normal);
  intoPrivate = await realTabDrag(normal, 'normal', priv);
  const pages = (await targets()).filter(t => t.type === 'page').map(t => t.title);
  console.log(`   (after both drags: ${normalTitles.length} and ${privTitles.length} tabs before; pages now ${pages.join(', ')})`);
} else {
  intoNormal = await (async () => {
    await priv.c.eval(`window.__h.startTabDrag(${privTab?.id || 0}, 0, 0).then(() => true)`);
    const ok = await normal.c.eval(`window.__h.acceptDraggedTab(0).then(r => r.ok)`);
    await priv.c.eval(`window.__h.endTabDrag(), true`);
    return ok;
  })();
  intoPrivate = await (async () => {
    await normal.c.eval(`window.__h.startTabDrag(${normalTab?.id || 0}, 0, 0).then(() => true)`);
    const ok = await priv.c.eval(`window.__h.acceptDraggedTab(0).then(r => r.ok)`);
    await normal.c.eval(`window.__h.endTabDrag(), true`);
    return ok;
  })();
}
check(intoNormal === false, `a private tab can't be dragged into the normal window (${intoNormal})`);
check(intoPrivate === false, `nor a normal tab into the private window (${intoPrivate})`);

// --- 5. Torn out, still private -----------------------------------------------------
console.log('>> 5. a tab torn out stays private');
const before = (await sidebars()).length;
await priv.c.eval(`window.__h.tearOutTab(${privTab?.id || 0}), true`);
// Its sidebar says private once its page has loaded.
all = await until(async () => { const s = await sidebars(); return s.filter(x => x.priv).length === 2 ? s : null; }, 10000);
const privs = all ? all.filter(s => s.priv) : [];
check(privs.length === 2, `the tab goes to a second private window (${privs.length} private)`);
if (privs.length === 2) {
  const heads = await Promise.all(privs.map(s => s.c.eval(`document.querySelector('#space-head')?.textContent.trim()`)));
  check(heads.every(h => /Private/.test(h || '')), `each with a "Private" space (${heads.join(', ')})`);
  const lists = await Promise.all(privs.map(tabTitles));
  check(lists.filter(l => l.includes('Secret name')).length === 1, `the tab, still renamed, in the new one only (${lists.map(l => l.join('+')).join(' | ')})`);
}

// --- 6. A crash, then a clean quit ---------------------------------------------------
console.log('>> 6. after a crash, and after a clean quit');
child.kill('SIGKILL');  // deliberate: exempt from the clean-exit check
await new Promise(r => child.once('exit', r));
child = null;
// Gone once DevTools no longer answers: at once here, a moment later in the
// win11 VM (LOAF-473), where the stand-in's watchdog ends Loafer.
await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => false, () => true), 30000);
await launch('after-crash');
all = await until(async () => { const s = await sidebars(); return s.length ? s : null; }, 15000);
await sleep(2000);
all = await sidebars();
check(all.length >= 1 && all.every(s => !s.priv), `after a crash no private window comes back (${all.length} window(s), ${all.filter(s => s.priv).length} private)`);
await quit();

const prefs = JSON.parse(fs.readFileSync(path.join(PROFILE, 'Default', 'Preferences'), 'utf8'));
const kept = prefs?.loafer?.spaces || {};
check(kept.spaces?.length === 1 && kept.spaces[0].name === 'Home' && kept.spaces[0].pins?.length === 1 &&
      !(kept.spaces[0].folders || []).length,
      `the normal profile keeps its one space, its pin and no folder (${kept.spaces?.map(s => `${s.name}:${s.pins?.length} pins,${(s.folders || []).length} folders`).join(' ')})`);
check(kept.favorites?.length === 1, `and its one favourite (${kept.favorites?.length})`);
const text = JSON.stringify(prefs);
check(!/Leaked|Secret|private-page/.test(text), 'nothing from the private windows in Preferences');
const sessions = path.join(PROFILE, 'Default', 'Sessions');
const inSession = fs.existsSync(sessions) &&
    fs.readdirSync(sessions).some(f => /private-page|Secret name/.test(fs.readFileSync(path.join(sessions, f)).toString('latin1')));
check(!inSession, 'nor in the session');

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
