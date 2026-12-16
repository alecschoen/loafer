#!/usr/bin/env node
// Platforms: linux win
// A popup that closes itself goes (LOAF-256): a page opens a popup window
// with window.open -- a sign-in flow -- and the popup calls window.close()
// when it's done. It used to stay as an empty popup showing the empty
// window's placeholder (about:blank#loafer-start): Loafer keeps a window
// when its last tab closes (LOAF-57), and that rule took popups too. Now
// only normal windows are kept; the opener's window stays as it was.
//
//   node scripts/verify-popup-close.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and +1 (the pages). Its own browser.
import {spawn} from 'node:child_process';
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-popup-close-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  if (req.url === '/popup') {
    res.end('<!doctype html><title>Sign in</title><p>Signing in…');
  } else {
    res.end('<!doctype html><title>Opener</title><p>The page that opens the popup.');
  }
}).listen(PAGE_PORT, '127.0.0.1');

const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,820',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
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
  c.eval = async (e, gesture = false) => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: gesture}))?.result?.result?.value;
  return c;
}
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await sleep(2000);
const openerId = (await br.send('Target.createTarget', {url: `${SITE}/opener`})).result?.targetId;
const openerT = await until(async () => (await targets()).find(t => t.id === openerId && t.title === 'Opener'));
const opener = cdp(openerT.webSocketDebuggerUrl);
await opener.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
const openerWindow = await windowOf(openerId);

// The popup, as a click opens one.
await opener.eval(`window.popup = window.open('${SITE}/popup', 'signin', 'popup,width=480,height=560'); 1`, true);
const popupT = await until(async () => (await targets()).find(t => t.type === 'page' && t.title === 'Sign in'));
check(!!popupT, 'the page opens a popup');
const popupWindow = popupT && await windowOf(popupT.id);
check(popupWindow && popupWindow !== openerWindow, 'in a window of its own');

// Done: it closes itself.
const popup = cdp(popupT.webSocketDebuggerUrl);
await popup.ready;
popup.send('Runtime.evaluate', {expression: 'window.close()'});
await sleep(2500);
const pages = (await targets()).filter(t => t.type === 'page');
check(!pages.some(t => t.title === 'Sign in'), 'the popup closes itself');
const windows = new Set();
let strayPlaceholder = false;
for (const t of pages) {
  const w = await windowOf(t.id);
  windows.add(w);
  // The opener's window keeps its own start placeholder; any other is the
  // popup's, kept empty.
  if ((t.url || '').includes('#loafer-start') && w !== openerWindow) strayPlaceholder = true;
}
check(!strayPlaceholder, `and leaves no empty window behind (${pages.map(t => t.url).join(', ')})`);
check(windows.size === 1 && windows.has(openerWindow), `one window left, the opener's (${[...windows].join(', ')})`);
check(await opener.eval(`!!window.popup && window.popup.closed`), 'the opener sees it closed');

await quitCleanly(child, log, check, 'popup close', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} popup-close check(s) failed` : '\nall popup-close checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
