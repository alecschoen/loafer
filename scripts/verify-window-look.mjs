#!/usr/bin/env node
// Platforms: linux win
// A breakout window's look (LOAF-127, Alec 2026-09-29): a window made by
// dragging a tab out of the sidebar has a space of its own (LOAF-124), and
// its name now opens that space's editor -- as "Edit window", with no Delete
// and no "All spaces" settings, and a note that the look carries over. The
// colour, gradient and text chosen there become the look of every breakout
// window made after, also after a restart; one already open keeps its own,
// and the main window's spaces are untouched. Nothing chosen: the dark blue
// (#1e2b4a) as before. A theme's look kept by an older Loafer is still read,
// and saved again by its name (LOAF-594). A private window's space is still
// fixed. The window's
// own paint follows the space's colour by the same path as any space's
// (verify-window-colour.mjs); this checks the space the browser gives it.
//
//   node scripts/verify-window-look.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, on a
// throwaway profile with two spaces. The tear-out is DevTools' mouse on the
// sidebar's page, pressed on a row and let go past the window's right edge
// (as verify-tearout.mjs does).
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {screenOrigin, realDrag, toScreen} from './win/pointer.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-look-'));
const PROFILE = path.join(TMP, 'profile');
const HOME = '#5b8def', PICK = '#e0a458', DEFAULT = '#1e2b4a';

http.createServer((req, res) => {
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: HOME, folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#e06c75', folders: [], pins: []}]}}}));

const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false;
function launch() {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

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
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');

let br = null, main = null;
const seen = new Set();
const thrown = [];
async function watch(c) {
  await c.send('Runtime.enable');
  c.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
    }
  });
  return c;
}
async function up() {
  launch();
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    console.log('  FAIL the browser never came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  seen.clear();
  const t = await until(async () => (await targets()).find(isSidebar), 15000);
  if (!t) { check(false, 'the sidebar'); process.exit(1); }
  seen.add(t.id);
  main = await watch(await attach(t));
  WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
  if (WINDOWS) {
    // At the screen's left, so a drop past its right edge is on the screen
    // (a restart brings it back where the last window closed). By a tab of
    // it: DevTools finds no window for a sidebar.
    const tab = await until(async () => (await targets()).find(t => t.type === 'page'), 10000);
    const {windowId} = (tab && (await br.send('Browser.getWindowForTarget', {targetId: tab.id})).result) || {};
    if (windowId) await br.send('Browser.setWindowBounds', {windowId, bounds: {left: 0, top: 0, width: 1400, height: 900}});
  }
  await sleep(1500);
}
let WINDOWS = false;
// A sidebar that wasn't there before: a new window's.
async function newSidebar() {
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !seen.has(t.id)));
  if (!t) return null;
  seen.add(t.id);
  const c = await watch(await attach(t));
  c.id = t.id;
  // The page's own first paint says "Home" until its spaces arrive, with
  // the space's colour.
  await until(() => c.eval(`!!document.documentElement.style.getPropertyValue('--accent')`));
  await sleep(500);
  return c;
}
async function open(name) {
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/${name}`, {method: 'PUT'});
  await until(() => main.eval(`[...document.querySelectorAll('.today-list .tab .t')].some(t => t.textContent.trim() === ${JSON.stringify(name)})`));
}
// Drags the tab |name| out of the main window, past its right edge: a new
// window with it, whose sidebar is returned.
async function tearOut(name) {
  const at = await main.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(t => t.textContent.trim() === ${JSON.stringify(name)})?.closest('.tab').getBoundingClientRect();
      return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)} : null; })()`);
  if (!at) return null;
  const to = {x: 1400 + 80, y: at.y};
  // On Windows the drag out of the window is Windows' own, which only the
  // real pointer moves (scripts/win/pointer.mjs). The new window is then
  // put to the right and low, clear of the main one's sidebar, where the
  // next drag starts, and of where it ends: dropped on a window, a tab
  // joins it.
  if (WINDOWS) {
    const o = await screenOrigin(main);
    if (!o) return null;
    const from = toScreen(o, at.x, at.y);
    await realDrag([from, [from[0] + 60, from[1]], toScreen(o, to.x, to.y)]);
    const c = await newSidebar();
    // By its tab: a sidebar isn't one, and DevTools finds no window for it.
    const tab = c && (await targets()).find(t => t.type === 'page' && t.url === `${SITE}/${name}`);
    const {windowId} = (tab && (await br.send('Browser.getWindowForTarget', {targetId: tab.id})).result) || {};
    if (windowId) await br.send('Browser.setWindowBounds', {windowId, bounds: {left: 1440, top: 560, width: 470, height: 460}});
    else if (c) console.log(`   (the new window with ${name} not found to move aside)`);
    return c;
  }
  const mouse = (type, x, y, extra = {}) => main.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  await mouse('mouseMoved', at.x, at.y);
  await mouse('mousePressed', at.x, at.y, {button: 'left', buttons: 1, clickCount: 1});
  await sleep(150);
  for (let i = 1; i <= 16; i++) {
    await mouse('mouseMoved', Math.round(at.x + (to.x - at.x) * i / 16), at.y, {button: 'left', buttons: 1});
    await sleep(30);
  }
  await sleep(400);
  await mouse('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
  return newSidebar();
}
const look = c => c.eval(`({accent: document.documentElement.style.getPropertyValue('--accent').toLowerCase(),
    text: getComputedStyle(document.body).color,
    name: document.querySelector('#space-head .space-name')?.textContent.trim(),
    title: document.querySelector('#space-head').title})`);

await up();
console.log('>> 1. nothing chosen yet: the dark blue');
await open('a'); await open('b'); await open('c');
const w1 = await tearOut('a');
check(!!w1, 'a tab dragged out: a new window');
const l1 = w1 && await look(w1);
check(l1?.accent === DEFAULT && l1.name === 'New window', `"New window" in ${DEFAULT} (${JSON.stringify(l1)})`);
const w0 = await tearOut('c');
check(!!w0 && (await look(w0)).accent === DEFAULT, 'a second one, the same');

console.log('>> 2. its editor');
{
  check(l1?.title === 'Edit this window', `its name says it opens the editor ("${l1?.title}")`);
  await w1.eval(`document.querySelector('#space-head').click(), 1`);
  const sheet = await until(() => w1.eval(`(() => { const s = document.querySelector('#space-sheet');
      return !s.hidden && {title: document.querySelector('#sheet-title').textContent,
        del: !document.querySelector('#sheet-delete').hidden, all: !document.querySelector('#sheet-all').hidden,
        note: !document.querySelector('#sheet-window-note').hidden}; })()`));
  check(!!sheet && sheet.title === 'Edit window' && !sheet.del && !sheet.all && sheet.note,
        `it opens as "Edit window": no Delete, no All spaces, the note (${JSON.stringify(sheet)})`);
  await w1.eval(`[...document.querySelectorAll('#swatches .swatch')].find(b => b.title.toLowerCase() === '${PICK}')?.click(), 1`);
  await w1.eval(`document.querySelector('#text-mode [data-mode=dark]').click(), 1`);
  await sleep(300);
  await w1.eval(`document.querySelector('#sheet-save').click(), 1`);
  const after = await until(async () => { const l = await look(w1); return l.accent === PICK && l; });
  check(!!after && after.text === 'rgb(14, 22, 33)', `saved: the window is ${PICK} with dark text (${JSON.stringify(after || await look(w1))})`);
  const other = await look(w0);
  check(other.accent === DEFAULT, `the one already open keeps its own (${other.accent})`);
  check((await look(main)).accent === HOME.toLowerCase(), `the main window's space is untouched (${(await look(main)).accent})`);
}

console.log('>> 3. the next one takes it');
{
  const w2 = await tearOut('b');
  const l2 = w2 && await look(w2);
  check(l2?.accent === PICK && l2.text === 'rgb(14, 22, 33)' && l2.name === 'New window',
        `a window dragged out after comes up in ${PICK}, dark text, still "New window" (${JSON.stringify(l2)})`);
}

console.log('>> 4. after a restart');
await quitCleanly(child, LOG, check, 'window look (first run)', () => br.send('Browser.close'));
{
  const prefs = JSON.parse(fs.readFileSync(path.join(PROFILE, 'Default', 'Preferences'), 'utf8'));
  const saved = prefs?.loafer?.window_space_look;
  check(saved?.color === PICK && saved.text === 'dark' && (saved.color2 ?? '') === '',
        `kept in the profile: ${JSON.stringify(saved)}`);
  await up();
  await open('d');
  const w3 = await tearOut('d');
  const l3 = w3 && await look(w3);
  check(l3?.accent === PICK, `after a restart, a new one is still ${PICK} (${JSON.stringify(l3)})`);
}

console.log('>> 5. a theme, as an older Loafer kept it (LOAF-594)');
await quitCleanly(child, LOG, check, 'window look (second run)', () => br.send('Browser.close'));
{
  const file = path.join(PROFILE, 'Default', 'Preferences');
  const prefs = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.assign(prefs.loafer.window_space_look, {theme: 'oxford', oxford: 'gold'});
  delete prefs.loafer.window_space_look.look;
  fs.writeFileSync(file, JSON.stringify(prefs));
  await up();
  await open('e'); await open('f');
  const w4 = await tearOut('e');
  const l4 = w4 && await look(w4);
  check(l4?.accent === '#d8c194', `a new window is in Oxford's gold look (${JSON.stringify(l4)})`);
  if (w4) {
    await w4.eval(`document.querySelector('#space-head').click(), 1`);
    await w4.eval(`document.querySelector('[data-look="oxford"]').click(), 1`);
    await w4.eval(`document.querySelector('#sheet-save').click(), 1`);
    check(!!await until(async () => (await look(w4)).accent === '#0b0b0c'), 'and its editor gives it the dark one');
  }
  const w5 = await tearOut('f');
  const l5 = w5 && await look(w5);
  check(l5?.accent === '#0b0b0c', `as the next one is (${JSON.stringify(l5)})`);
}

console.log('>> 6. a private window is still fixed');
{
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/p`, {method: 'PUT'})).json();
  await sleep(800);
  const p = await attach(t);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await p.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN',
                                            windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  }
  const priv = await newSidebar();
  check(!!priv, 'Ctrl+Shift+N: a private window');
  if (priv) {
    const lp = await look(priv);
    await priv.eval(`document.querySelector('#space-head').click(), 1`);
    await sleep(600);
    const opened = await priv.eval(`!document.querySelector('#space-sheet').hidden`);
    check(lp.accent === '#000000' && lp.title === '' && !opened,
          `black, and its name opens nothing (${JSON.stringify(lp)}, sheet ${opened ? 'open' : 'shut'})`);
    priv.close();
  }
  p.close();
}

check(thrown.length === 0, `no script errors in the sidebars (${thrown.slice(0, 3).join(' | ')})`);
await quitCleanly(child, LOG, check, 'window look', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} window-look check(s) failed` : '\nall window-look checks passed');
process.exit(failures ? 1 : 0);
