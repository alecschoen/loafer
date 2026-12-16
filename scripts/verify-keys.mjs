#!/usr/bin/env node
// Platforms: linux win
// Loafer's default keys follow Arc for Windows (LOAF-186, Alec 2026-09-29).
//
// Ctrl+S shows and hides the sidebar, and Ctrl+B no longer does -- on a page
// that uses Ctrl+S itself, pressed twice quickly, the first press the page's,
// as in Arc; Ctrl+Alt+
// Right / Left go to the next and previous space, Alt+1..9 to a space by its
// place (none past the last); Ctrl+Alt+Down / Up walk the space's tabs;
// Ctrl+D pins the tab on screen and unpins it again, its tab staying open;
// Ctrl+Shift+K clears the space, keeping the tab on screen and the pins;
// with a split on screen (Alt+Shift+N, the command bar), Ctrl+Shift+1 / 2
// focus its halves and Alt+Shift+W separates it, both tabs kept.
//
//   node scripts/verify-keys.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, on a
// throwaway profile with three spaces. The keys go to a page, as the
// keyboard sends them.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-keys-'));
const PROFILE = path.join(TMP, 'profile');

http.createServer((req, res) => {
  const name = req.url.slice(1).replace(/\?.*/, '') || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  // "saver" has a Ctrl+S of its own, as a web app's "save": it counts the
  // presses it gets and keeps them from the browser.
  const own = name === 'saver'
      ? `<script>window.saves = 0; addEventListener('keydown', e => { if (e.ctrlKey && e.key === 's') { e.preventDefault(); saves++; } });</script>`
      : '';
  res.end(`<!doctype html><title>${name}</title>${own}<p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#e06c75', folders: [], pins: []},
           {id: 3, name: 'Play', emoji: '', color: '#2fda85', folders: [], pins: []}]}}}));

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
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
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const pages = async () => (await targets()).filter(t => t.type === 'page' && t.url.startsWith(SITE));
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sidebarT) { check(false, 'the sidebar'); process.exit(1); }
const sb = await attach(sidebarT);
await sleep(1500);

const ALT = 1, CTRL = 2, SHIFT = 8;
const pageAt = async p => { const t = (await pages()).find(t => t.url === `${SITE}/${p}`); return t ? attach(t) : null; };
// A key, as the keyboard sends it, to the page |p|.
async function press(p, k, code, vk, modifiers) {
  const page = await until(() => pageAt(p));
  if (!page) return false;
  // Once it has the focus: on Windows the command bar is a window of its
  // own, and the main one is active again only a fifth of a second after it
  // goes -- a key DevTools sends the page before then is dropped, as no
  // person's would be.
  await until(() => page.eval('document.hasFocus()'), 3000);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
  page.close();
  await sleep(700);
  return true;
}
const activeTitle = () => sb.eval(`document.querySelector('.today-list .tab.active .t')?.textContent.trim() || ''`);
const todayRows = () => sb.eval(`[...document.querySelectorAll('.today-list .tab .t')].map(e => e.textContent.trim())`);
const pinRows = () => sb.eval(`[...document.querySelectorAll('.pinned-list .pin-slot')].map(e => e.textContent.trim())`);
const spaceName = () => sb.eval(`document.querySelector('#space-head .space-name')?.textContent.trim() || ''`);
const hasPill = () => sb.eval(`!!document.querySelector('.today-list .split-pill')`);
async function open(name) {
  await br.send('Target.createTarget', {url: `${SITE}/${name}`});
  return until(async () => (await activeTitle()) === name);
}
const width = async p => { const page = await pageAt(p); const w = await page?.eval('innerWidth'); page?.close(); return w; };

// --- the sidebar: Ctrl+S, not Ctrl+B -------------------------------------------
console.log('the sidebar');
{
  await open('t1');
  const before = await width('t1');
  await press('t1', 'b', 'KeyB', 66, CTRL);
  check((await width('t1')) === before, `Ctrl+B does nothing now (${before} -> ${await width('t1')})`);
  await press('t1', 's', 'KeyS', 83, CTRL);
  const hidden = await until(async () => { const w = await width('t1'); return w > before ? w : null; });
  check(!!hidden, `Ctrl+S hides the sidebar: the page grows (${before} -> ${hidden})`);
  await press('t1', 's', 'KeyS', 83, CTRL);
  check(!!await until(async () => (await width('t1')) === before), `and Ctrl+S again brings it back (${await width('t1')})`);
}

// --- a page that uses Ctrl+S itself: twice, quickly, for the sidebar -----------
console.log('Ctrl+S on a page that uses it');
{
  await open('saver');
  const before = await width('saver');
  const saves = async () => { const pg = await pageAt('saver'); const n = await pg?.eval('saves'); pg?.close(); return n; };
  const quick = async () => {
    const pg = await pageAt('saver');
    for (let i = 0; i < 2; i++) {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await pg.send('Input.dispatchKeyEvent', {type, modifiers: CTRL, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83});
      }
      await sleep(120);
    }
    pg.close();
    await sleep(800);
  };
  await press('saver', 's', 'KeyS', 83, CTRL);
  await sleep(300);
  check((await saves()) === 1 && (await width('saver')) === before,
        `one Ctrl+S: the page's (saves ${await saves()}), the sidebar stays (${await width('saver')})`);
  await quick();
  const hidden = await until(async () => { const w = await width('saver'); return w > before ? w : null; }, 3000);
  check(!!hidden && (await saves()) === 2,
        `pressed twice quickly: the first the page's (saves ${await saves()}), the second hides the sidebar (${before} -> ${hidden})`);
  await press('saver', 's', 'KeyS', 83, CTRL);
  await sleep(300);
  check((await saves()) === 3 && (await width('saver')) === hidden,
        `a single press later is the page's again (saves ${await saves()}), the sidebar stays hidden`);
  await sleep(600);
  await quick();
  check(!!await until(async () => (await width('saver')) === before, 3000) && (await saves()) === 4,
        `twice quickly again brings the sidebar back (${await width('saver')}, saves ${await saves()})`);
}

// --- spaces ---------------------------------------------------------------------
console.log('spaces');
{
  const at = async () => (await spaceName()) || '';
  // Keys go to the tab on screen: saver, the last one opened in Home.
  await press('saver', 'ArrowRight', 'ArrowRight', 39, CTRL | ALT);
  check(!!await until(async () => (await at()).includes('Work')), `Ctrl+Alt+Right: the next space, Work (${await at()})`);
  await open('w1');
  await press('w1', 'ArrowLeft', 'ArrowLeft', 37, CTRL | ALT);
  check(!!await until(async () => (await at()).includes('Home')), `Ctrl+Alt+Left: back to Home (${await at()})`);
  await press('saver', '3', 'Digit3', 51, ALT);
  check(!!await until(async () => (await at()).includes('Play')), `Alt+3: the third space, Play (${await at()})`);
  await open('p1');
  await press('p1', '9', 'Digit9', 57, ALT);
  check((await at()).includes('Play'), `Alt+9, past the last space: stays (${await at()})`);
  await press('p1', '1', 'Digit1', 49, ALT);
  check(!!await until(async () => (await at()).includes('Home')), `Alt+1: Home (${await at()})`);
}

// --- the space's tabs ---------------------------------------------------------------
console.log("the space's tabs");
{
  await open('t2');
  await open('t3');
  await press('t3', 'ArrowUp', 'ArrowUp', 38, CTRL | ALT);
  check(!!await until(async () => (await activeTitle()) === 't2'), `Ctrl+Alt+Up: the tab above (${await activeTitle()})`);
  await press('t2', 'ArrowDown', 'ArrowDown', 40, CTRL | ALT);
  check(!!await until(async () => (await activeTitle()) === 't3'), `Ctrl+Alt+Down: the tab below (${await activeTitle()})`);
}

// --- pin and unpin -----------------------------------------------------------------
console.log('pin and unpin');
{
  await press('t3', 'd', 'KeyD', 68, CTRL);
  check(!!await until(async () => (await pinRows()).some(r => r.includes('t3')) && !(await todayRows()).includes('t3')),
        `Ctrl+D pins the tab on screen (pins ${JSON.stringify(await pinRows())})`);
  await press('t3', 'd', 'KeyD', 68, CTRL);
  check(!!await until(async () => !(await pinRows()).some(r => r.includes('t3')) && (await todayRows()).includes('t3')),
        `Ctrl+D again unpins it, its tab still open in Today (${JSON.stringify(await todayRows())})`);
  // Pinned again to see Clear keep it.
  await press('t3', 'd', 'KeyD', 68, CTRL);
  await until(async () => (await pinRows()).some(r => r.includes('t3')));
}

// --- clear ---------------------------------------------------------------------------
console.log('clear');
{
  await open('t4');
  await press('t4', 'K', 'KeyK', 75, CTRL | SHIFT);
  const left = await until(async () => { const r = await todayRows(); return !r.includes('t1') && !r.includes('t2') ? r : null; });
  check(!!left && left.includes('t4') && (await pinRows()).some(r => r.includes('t3')),
        `Ctrl+Shift+K clears the space: t1 and t2 go, t4 on screen and the pin stay (${JSON.stringify(await todayRows())}, pins ${JSON.stringify(await pinRows())})`);
}

// --- split view -------------------------------------------------------------------------
console.log('split view');
{
  await press('t4', 'N', 'KeyN', 78, ALT | SHIFT);
  const barT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
  const bar = barT ? await attach(barT) : null;
  if (bar) {
    await until(() => bar.eval(`document.visibilityState === 'visible'`));
    await sleep(700);
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(`${SITE}/s2`)};
        i.dispatchEvent(new Event('input', {bubbles: true})); })(), 1`);
    await sleep(500);
    await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
  }
  check(!!await until(hasPill), 'Alt+Shift+N and a URL: a split on screen');
  const focused = async p => { const pg = await pageAt(p); const f = await pg?.eval('document.hasFocus()'); pg?.close(); return f; };
  await press('s2', '1', 'Digit1', 49, CTRL | SHIFT);
  check(!!await until(() => focused('t4')), 'Ctrl+Shift+1: the first half has the focus');
  await press('t4', '2', 'Digit2', 50, CTRL | SHIFT);
  check(!!await until(() => focused('s2')), 'Ctrl+Shift+2: the second half has the focus');
  await press('s2', 'W', 'KeyW', 87, ALT | SHIFT);
  const rows = await until(async () => { const r = await todayRows(); return !(await hasPill()) && r.includes('t4') && r.includes('s2') ? r : null; });
  check(!!rows, `Alt+Shift+W separates it: no split, both tabs still open (${JSON.stringify(await todayRows())})`);
}

// ---------------------------------------------------------------------------
await quitCleanly(child, LOG, check, 'keys', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} key check(s) failed` : '\nall key checks passed');
process.exit(failures ? 1 : 0);
