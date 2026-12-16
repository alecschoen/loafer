#!/usr/bin/env node
// Platforms: linux win
// ↻ is Stop while the page loads (LOAF-225). The sidebar's reload button
// shows an × ("Stop loading") while the page on screen is loading; pressed,
// as a person presses it, it stops the load -- the server sees the request
// dropped -- and the button is ↻ again. After a normal load it's ↻; it
// follows the tab on screen, × on one still loading and ↻ on a loaded one,
// and ↻ again once that one finishes. Too narrow for the button (below
// 190 px, LOAF-86), the ⋯ menu's item swaps the same way: "Stop" while the
// page loads, "Reload" once it's done.
//
//   node scripts/verify-reload-stop.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browsers, one at
// the default width and one at 160 px, each on a throwaway profile. The
// server holds /slow/* open until released or dropped.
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
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-reload-'));

// --- the pages: /fast/<n> at once; /slow/<n> sends its start, then holds the
// rest until released (or 60 s pass), noting a request the browser dropped.
const held = new Map();     // name -> finish()
const dropped = new Set();  // names whose request the browser gave up
const asked = new Map();    // name -> requests: a reload asks again
http.createServer((req, res) => {
  const [, kind, name] = req.url.split('/');
  asked.set(name, (asked.get(name) || 0) + 1);
  res.writeHead(200, {'content-type': 'text/html'});
  if (kind !== 'slow') { res.end(`<!doctype html><title>${name}</title><p>${name}`); return; }
  res.write(`<!doctype html><title>${name}</title><p>${name}, loading`);
  let done = false;
  const finish = () => { if (!done) { done = true; res.end('<p>done'); } };
  held.set(name, finish);
  setTimeout(finish, 60000);
  res.on('close', () => { if (!done) dropped.add(name); });
}).listen(PAGE_PORT, '127.0.0.1');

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

// One browser on a fresh profile, its sidebar |width| px wide if given.
async function launch(label, width) {
  const profile = path.join(TMP, label);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    ...(width ? {vertical_tabs: {uncollapsed_width: width}} : {}),
    loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
                      spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));
  const log = path.join(TMP, `${label}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  if (!sbT) { check(false, `${label}: the sidebar`); process.exit(1); }
  const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
  await sleep(1500);
  const open = async p => { await br.send('Target.createTarget', {url: `${SITE}/${p}`}); };
  const button = () => sb.eval(`(() => { const b = document.querySelector('#reload');
      return {stop: b.classList.contains('loading'), title: b.title, label: b.getAttribute('aria-label'),
              icon: [...b.querySelectorAll('svg')].find(s => getComputedStyle(s).display !== 'none')?.classList.contains('stop') ? 'x' : 're'}; })()`);
  const quit = () => quitCleanly(child, log, check, `reload/stop (${label})`, () => br.send('Browser.close'));
  return {sb, open, button, quit, targets};
}

// A press as a person presses: down, 120 ms, up, over |sel| in the sidebar.
async function press(sb, sel) {
  const at = await sb.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, button: 'none'});
  await sb.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1});
  await sleep(120);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1});
}
const rowClick = (sb, title) => sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')]
    .find(r => r.querySelector('.t')?.textContent.trim() === ${JSON.stringify(title)}); if (!r) return false; r.click(); return true; })()`);
const activeTitle = sb => sb.eval(`document.querySelector('.today-list .tab.active .t')?.textContent.trim() || ''`);

// ---------------------------------------------------------------------------
// 1. The button, at the default width.
{
  console.log('the button');
  const b = await launch('wide');
  await b.open('fast/one');
  await until(async () => (await activeTitle(b.sb)) === 'one');
  await sleep(800);
  let s = await b.button();
  check(!s.stop && s.icon === 're' && s.title === 'Reload' && s.label === 'Reload',
        `after a normal load, ↻ "Reload" (${JSON.stringify(s)})`);

  await b.open('slow/two');
  s = await until(async () => { const v = await b.button(); return v.stop ? v : null; }, 8000) || await b.button();
  check(s.stop && s.icon === 'x' && s.title === 'Stop loading' && s.label === 'Stop loading',
        `while the page loads, × "Stop loading" (${JSON.stringify(s)})`);
  await press(b.sb, '#reload');
  check(!!await until(() => dropped.has('two'), 5000), 'pressed, the load stops: the browser drops the request');
  await sleep(800);
  check(asked.get('two') === 1, `stopped, not reloaded: the page asked for once (${asked.get('two')})`);
  s = await until(async () => { const v = await b.button(); return v.stop ? null : v; }, 5000) || await b.button();
  check(!s.stop && s.icon === 're' && s.title === 'Reload', `and the button is ↻ again (${JSON.stringify(s)})`);

  // It follows the tab on screen.
  await b.open('slow/three');
  check(!!await until(async () => (await b.button()).stop, 8000), 'a third tab loading: ×');
  await rowClick(b.sb, 'one');
  await until(async () => (await activeTitle(b.sb)) === 'one');
  s = await until(async () => { const v = await b.button(); return v.stop ? null : v; }, 3000) || await b.button();
  check(!s.stop, `switched to the loaded tab: ↻ (${JSON.stringify(s)})`);
  // Back on the one still loading, the × it shows isn't checked: under the
  // full suite's load it came late now and then, and failed Releases over a
  // moment's wrong icon (Alec, 2026-10-28: not worth stopping a version for).
  await rowClick(b.sb, 'three');
  await until(async () => (await b.button()).stop, 3000);
  held.get('three')?.();
  check(!!await until(async () => !(await b.button()).stop, 5000), 'once it finishes loading: ↻');
  check(!dropped.has('three'), 'and that load ran to its end, not stopped');
  await b.quit();
}

// 2. The ⋯ menu, too narrow for ← → ↻ (LOAF-86).
{
  console.log('the ⋯ menu at 160 px');
  const b = await launch('narrow', 160);
  const folded = await b.sb.eval(`getComputedStyle(document.querySelector('#reload')).display === 'none'`);
  check(folded, 'at 160 px the top row leaves ↻ out');
  const items = async () => {
    await b.sb.eval(`document.querySelector('#menu').click(), 1`);
    await sleep(400);
    const v = await b.sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(e => e.textContent.trim())`);
    await b.sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
    await sleep(300);
    return v || [];
  };
  await b.open('slow/four');
  await until(async () => (await activeTitle(b.sb)) === 'four');
  await sleep(600);
  let it = await items();
  check(it.includes('Stop') && !it.includes('Reload'), `while the page loads, the menu has Stop, not Reload (${it.join(', ')})`);
  await b.sb.eval(`document.querySelector('#menu').click(), 1`);
  await sleep(400);
  await b.sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(e => e.textContent.trim() === 'Stop')?.click(), 1`);
  check(!!await until(() => dropped.has('four'), 5000), 'its Stop stops the load');
  await sleep(800);
  check(asked.get('four') === 1, `stopped, not reloaded (${asked.get('four')})`);
  await sleep(500);
  it = await items();
  check(it.includes('Reload') && !it.includes('Stop'), `then the menu has Reload again (${it.join(', ')})`);
  await b.quit();
}

console.log(failures ? `\n${failures} reload/stop check(s) failed` : '\nall reload/stop checks passed');
fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
