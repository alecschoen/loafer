#!/usr/bin/env node
// Back on a tab opened from a link (LOAF-184), and the arrows that say where
// back and forward go (LOAF-185).
//
// A link on page A opens tab B (target=_blank, clicked for real, so it
// counts as the user's). Back walks through B's pages; on B's first page one
// more back closes B and shows A. That holds for the sidebar's arrow,
// Alt+Left and the mouse's back button, and after switching away and back.
// Moving B to another space, or pinning it, ends it: back on its first page
// then does nothing. A moving on to another page doesn't (Chromium's own
// rule would end it there). A tab opened otherwise (here, by DevTools) never closes
// on back. The arrows: dimmed and disabled exactly when they'd do nothing;
// back on B's first page says "Close and go back to <A>"; forward comes and
// goes with the history. The touchpad's swipe too (LOAF-345): driven for real
// with --enable-gpu-benchmarking's chrome.gpuBenchmarking.swipe(..., 2), the
// touchpad's wheel events and fling, a long swipe right walks back B's pages
// and on its first page closes B and shows A (verify-swipe-nav.mjs checks the
// slide itself; the real touchpad is checked by hand).
//
//   node scripts/verify-back-to-opener.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, on a
// throwaway profile with two spaces.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-back-'));
const PROFILE = path.join(TMP, 'profile');

// --- the pages: A links to B1 in a new tab; B1 -> B2 -> B3 in the same tab.
http.createServer((req, res) => {
  const name = req.url.slice(1).replace(/\?.*/, '') || 'root';
  const next = {b1: 'b2', b2: 'b3'}[name.replace(/-\d+$/, '')];
  const suffix = (name.match(/-\d+$/) || [''])[0];
  const link = name.startsWith('a')
      ? `<a id=go href="/b1${suffix}" target="_blank" style="display:block;font-size:40px;padding:20px">open</a>`
      : next ? `<a id=go href="/${next}${suffix}" style="display:block;font-size:40px;padding:20px">next</a>` : '';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title>${link}<p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#e06c75', folders: [], pins: []}]}}}));

// --- the browser -------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-gpu-benchmarking', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  // A real screen: headless's is 1x1, and GestureNavSimple (Loafer's shell
  // off) DCHECKs on a swipe's threshold from it.
  '--ozone-override-screen-size=1920,1200',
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

// A page by its path, attached.
const pageAt = async p => { const t = (await pages()).find(t => t.url === `${SITE}/${p}`); return t ? attach(t) : null; };
// A real click on #go in the page at |p|: a user gesture, as a link click.
async function clickGo(p) {
  const page = await until(() => pageAt(p));
  if (!page) return false;
  await until(() => page.eval(`!!document.getElementById('go')`));
  const at = await page.eval(`(() => { const r = document.getElementById('go').getBoundingClientRect(); return {x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2)}; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
  page.close();
  return true;
}
// The sidebar's rows by title, and the one on screen.
const activeTitle = () => sb.eval(`document.querySelector('.today-list .tab.active .t')?.textContent.trim() || ''`);
const hasRow = t => sb.eval(`[...document.querySelectorAll('.today-list .tab .t')].some(e => e.textContent.trim() === ${JSON.stringify(t)})`);
const arrows = () => sb.eval(`(() => { const b = document.querySelector('#back'), f = document.querySelector('#fwd');
    return {back: !b.disabled && !b.classList.contains('dim'), backTitle: b.title, fwd: !f.disabled && !f.classList.contains('dim')}; })()`);
const clickBack = () => sb.eval(`document.querySelector('#back').click(), 1`);
async function sbClick(x, y, button = 'left') {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await sb.send('Input.dispatchMouseEvent', {type, x, y, button, buttons: type === 'mousePressed' ? (button === 'right' ? 2 : 1) : 0, clickCount: 1});
  }
}
async function rowAt(title) {
  return sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(e => e.textContent.trim() === ${JSON.stringify(title)})?.closest('.tab')?.getBoundingClientRect();
      return r ? {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)} : null; })()`);
}
async function show(title) { const at = await rowAt(title); if (at) await sbClick(at.x, at.y); await sleep(700); return !!at; }
async function menu(title, label) {
  const at = await rowAt(title);
  if (!at) return false;
  await sbClick(at.x, at.y, 'right');
  await sleep(400);
  const done = await sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.trim().endsWith(${JSON.stringify(label)})); b?.click(); return !!b; })()`);
  await sleep(900);
  return done;
}
// Opens A-<n> by DevTools, clicks its link: B1-<n> in a new tab, on screen.
async function openFromLink(n) {
  await br.send('Target.createTarget', {url: `${SITE}/a-${n}`});
  await until(async () => (await activeTitle()) === `a-${n}`);
  await clickGo(`a-${n}`);
  return until(async () => (await activeTitle()) === `b1-${n}`);
}

// --- the sidebar's arrow ---------------------------------------------------------
console.log("the sidebar's arrow");
{
  check(!!await openFromLink(1), 'a link opening in a new tab: b1-1 on screen');
  let a = await until(async () => { const v = await arrows(); return v.back ? v : null; }, 5000) || await arrows();
  check(a.back && a.backTitle === 'Close and go back to a-1' && !a.fwd,
        `on its first page: back lit, "${a.backTitle}"; forward dimmed`);
  await clickGo('b1-1'); await until(async () => (await activeTitle()) === 'b2-1');
  await clickGo('b2-1'); await until(async () => (await activeTitle()) === 'b3-1');
  a = await arrows();
  check((await activeTitle()) === 'b3-1' && a.back && a.backTitle === 'Back' && !a.fwd,
        `two pages on: b3-1, back lit ("${a.backTitle}"), forward dimmed`);
  await clickBack(); await until(async () => (await activeTitle()) === 'b2-1');
  await clickBack(); await until(async () => (await activeTitle()) === 'b1-1');
  a = await arrows();
  check((await activeTitle()) === 'b1-1' && a.back && a.fwd && a.backTitle === 'Close and go back to a-1',
        `back twice: b1-1 again, forward lit now, back says where it goes ("${a.backTitle}")`);
  await clickBack();
  check(!!await until(async () => (await activeTitle()) === 'a-1' && !(await hasRow('b1-1'))),
        'once more: the tab closes and a-1 is on screen');
  a = await arrows();
  check(!a.back && !a.fwd, `a-1, opened by DevTools: both arrows dimmed (back ${a.back}, forward ${a.fwd})`);
  await clickBack(); await sleep(800);
  check((await activeTitle()) === 'a-1', 'and back there closes nothing: a tab not opened from a link stays');
}

// --- Alt+Left, and the mouse's back button --------------------------------------
console.log('Alt+Left and the mouse button');
for (const [n, how] of [[2, 'Alt+Left'], [3, 'the mouse back button']]) {
  await openFromLink(n);
  await clickGo(`b1-${n}`); await until(async () => (await activeTitle()) === `b2-${n}`);
  const press = async () => {
    const page = await until(async () => { const t = (await pages()).find(t => t.url.includes(`b`) && t.url.endsWith(`-${n}`)); return t ? attach(t) : null; });
    if (how === 'Alt+Left') {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await page.send('Input.dispatchKeyEvent', {type, modifiers: 1, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37});
      }
    } else {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await page.send('Input.dispatchMouseEvent', {type, x: 400, y: 400, button: 'back', buttons: type === 'mousePressed' ? 8 : 0, clickCount: 1});
      }
    }
    page.close();
  };
  await press();
  check(!!await until(async () => (await activeTitle()) === `b1-${n}`), `${how}: back a page first (b1-${n})`);
  await press();
  check(!!await until(async () => (await activeTitle()) === `a-${n}` && !(await hasRow(`b1-${n}`))),
        `${how} again: the tab closes, a-${n} on screen`);
}

// --- the touchpad's swipe ----------------------------------------------------------
console.log("the touchpad's swipe");
{
  await openFromLink(8);
  await clickGo('b1-8'); await until(async () => (await activeTitle()) === 'b2-8');
  // A long swipe right: the fingers moving right, back. Sent, not awaited
  // (a page that goes away never calls back); the page is let go once |done|.
  const swipeBack = async (p, done) => {
    const page = await until(() => pageAt(p));
    if (!page) return false;
    const sent = await page.eval(`chrome.gpuBenchmarking.swipe('right', Math.round(innerWidth * 0.6) + 60, () => {}, innerWidth / 2, innerHeight / 2, 1600, 1, 2)`);
    const ok = sent && !!await until(done);
    page.close();
    return ok;
  };
  check(await swipeBack('b2-8', async () => (await activeTitle()) === 'b1-8'),
        `swiped back: a page back first (${await activeTitle()})`);
  await sleep(600);
  check(await swipeBack('b1-8', async () => (await activeTitle()) === 'a-8' && !(await hasRow('b1-8'))),
        `swiped back on its first page: the tab closes, a-8 on screen (${await activeTitle()})`);
}

// --- switching away keeps it; a space or a pin ends it ----------------------------
console.log('what keeps it and what ends it');
{
  await openFromLink(4);
  await show('a-1');
  await show('b1-4');
  await clickBack();
  check(!!await until(async () => (await activeTitle()) === 'a-4' && !(await hasRow('b1-4'))),
        'switched to another tab and back: back still closes it, a-4 on screen');
}
{
  // Chromium drops the link when A moves on to another page; Loafer keeps it
  // and returns to A wherever it is.
  await openFromLink(7);
  const a = await pageAt('a-7');
  await a.send('Page.navigate', {url: `${SITE}/elsewhere-7`});
  a.close();
  await sleep(1200);
  const arrow = await arrows();
  await clickBack();
  check(!!await until(async () => (await activeTitle()) === 'elsewhere-7' && !(await hasRow('b1-7'))),
        `A moved on to another page: back still closes B and shows A, now elsewhere-7 ("${arrow.backTitle}")`);
}
{
  await openFromLink(5);
  check(await menu('b1-5', 'Work'), "moved to the Work space (its menu's Move to space)");
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Work')?.click(), 1`);
  await sleep(900);
  await show('b1-5');
  const a = await arrows();
  await clickBack(); await sleep(1000);
  check((await activeTitle()) === 'b1-5' && await hasRow('b1-5') && !a.back,
        `in another space it is its own: back dimmed, and a click leaves it open (back ${a.back})`);
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Home')?.click(), 1`);
  await sleep(900);
}
{
  await openFromLink(6);
  check(await menu('b1-6', 'Pin to this space'), "pinned (its menu's Pin to this space)");
  await sleep(600);
  const a = await arrows();
  await clickBack(); await sleep(1000);
  const open = (await pages()).some(t => t.url === `${SITE}/b1-6`);
  check(open && !a.back, `pinned, it is kept: back dimmed, and a click leaves it open (back ${a.back})`);
}

// ---------------------------------------------------------------------------
await quitCleanly(child, LOG, check, 'back to opener', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} back-to-opener check(s) failed` : '\nall back-to-opener checks passed');
process.exit(failures ? 1 : 0);
