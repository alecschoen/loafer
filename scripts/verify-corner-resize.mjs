#!/usr/bin/env node
// Resizing from a rounded window corner grabs where the corner is drawn
// (LOAF-353). Upstream's diagonal zones lie out in the frame's shadow, at the
// window box's square corner, beyond Loafer's rounded corner (LOAF-56): a
// press on the drawn curve was the sidebar, the page or the margin. On a real
// KWin, as verify-peek-pointer.mjs does (a nested kwin_wayland on a virtual
// output, its own D-Bus session and config, a pointer through KWin's
// fake-input protocol, lib/fake-pointer.c built here); the window's box read
// over UI DevTools (BrowserView).
//
//   - a press 4 px in from the box's bottom-right corner, on the drawn curve,
//     dragged out: the window grows both ways;
//   - the same at the bottom-left: it grows left and down;
//   - 20 px in from the corner, inside the page: no resize.
//
//   node scripts/verify-corner-resize.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the page) and <port>+2 (UI DevTools).
// Skipped, and says so, without kwin_wayland, gcc, wayland-scanner or
// wayland-client.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, SOCKET = `loafer-corner-${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const have = cmd => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], {stdio: 'ignore'}); return true; } catch { return false; } };
const missing = ['kwin_wayland', 'dbus-run-session', 'gcc', 'wayland-scanner', 'pkg-config'].filter(c => !have(c));
if (missing.length) { console.log(`  skip resizing from a corner: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-corner-resize-'));

// --- The pointer ---------------------------------------------------------------
const XML = path.resolve(BIN, '../../../third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml');
const DRIVE = path.join(TMP, 'fake-pointer');
execFileSync('wayland-scanner', ['client-header', XML, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', XML, path.join(TMP, 'fake-input.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);

// --- The compositor --------------------------------------------------------------
const CFG = path.join(TMP, 'config');
fs.mkdirSync(CFG);
const kwin = spawn('dbus-run-session', ['--', 'kwin_wayland', '--virtual', '--socket', SOCKET,
                                        '--width', '1600', '--height', '1000', '--no-lockscreen'], {
  detached: true,
  env: {...process.env, XDG_CONFIG_HOME: CFG, XDG_DATA_HOME: path.join(TMP, 'data'),
        KWIN_WAYLAND_NO_PERMISSION_CHECKS: '1', WAYLAND_DISPLAY: '', DISPLAY: ''},
  stdio: ['ignore', fs.openSync(path.join(TMP, 'kwin.log'), 'w'), fs.openSync(path.join(TMP, 'kwin.log'), 'a')],
});
const stopKwin = () => { try { process.kill(-kwin.pid, 'SIGTERM'); } catch {} };
const RUNTIME = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
if (!await until(() => fs.existsSync(path.join(RUNTIME, SOCKET)), 15000)) {
  check(false, 'a nested KWin came up');
  stopKwin(); process.exit(1);
}

// --- A page, and the browser on it ------------------------------------------------
const server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>corner</title><body style="margin:0;font:20px sans-serif;height:100vh"><p style="padding:40px">corner</p>');
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1000,700', `${SITE}/page`,
], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
    stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); stopKwin(); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up on the nested KWin'); process.exit(1);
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
const list = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
// The window's box -- BrowserView, which the rounded corners clip -- in the
// browser's screen coordinates.
async function box() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let node = null;
    const walk = n => {
      const a = n.attributes || []; const i = a.indexOf('class');
      if (!node && i >= 0 && a[i + 1] === 'BrowserView') node = n;
      (n.children || []).forEach(walk);
    };
    walk(doc);
    return (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  } finally { ui.close(); }
}

const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await sleep(2500);

const pointer = spawn(DRIVE, [], {env: {...process.env, WAYLAND_DISPLAY: SOCKET}, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
const move = async (from, to, n = 12) => {
  for (let i = 1; i <= n; i++) await say(`abs ${from[0] + (to[0] - from[0]) * i / n} ${from[1] + (to[1] - from[1]) * i / n}`, 30);
};

// Where KWin put the window: the compositor's point against the page's own.
let W;
async function locate(via) {
  const t = (await list()).find(t => t.type === 'page' && t.url.startsWith(SITE));
  const pg = cdp(t.webSocketDebuggerUrl); await pg.ready;
  await pg.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.screenX, e.screenY]; }), 1`);
  await move([via[0] - 100, via[1] - 50], via);
  await sleep(300);
  const at = await until(() => pg.eval('window.__at'), 3000);
  pg.close();
  if (!at) { check(false, 'the pointer reaches the page'); process.exit(1); }
  W = (x, y) => [x + via[0] - at[0], y + via[1] - at[1]];
}

// Presses at |at| (browser screen coordinates), drags by |d|, lets go; the
// box before and after.
async function dragFrom(at, d) {
  const before = await box();
  const p = W(at[0], at[1]);
  await move([p[0] - 60, p[1] - 60], p, 8);
  await sleep(300);
  await say('down', 150);
  await move(p, [p[0] + d[0], p[1] + d[1]], 14);
  await sleep(200);
  await say('up', 800);
  const after = await until(async () => { const b = await box(); return b && (b.width !== before.width || b.height !== before.height || b.x !== before.x) ? b : null; }, 1500) || await box();
  return {before, after};
}

const b0 = await box();
if (!b0) { check(false, 'the window\'s box over UI DevTools'); process.exit(1); }
// The screen's middle: KWin centres the window there, on the page.
await locate([800, 500]);
{
  // Bottom-right, 4 px in from the box's corner: on the drawn curve.
  const {before, after} = await dragFrom([b0.x + b0.width - 4, b0.y + b0.height - 4], [60, 40]);
  check(after.width - before.width >= 40 && after.height - before.height >= 25,
        `bottom-right, on the drawn curve, dragged out: the window grows both ways (${before.width}x${before.height} -> ${after.width}x${after.height})`);
}
await locate([800, 500]);
{
  const b = await box();
  // Bottom-left: grows left and down -- its left edge moves out.
  const {before, after} = await dragFrom([b.x + 4, b.y + b.height - 4], [-60, 40]);
  check(after.width - before.width >= 40 && after.height - before.height >= 25,
        `bottom-left, on the drawn curve: the window grows left and down (${before.width}x${before.height} -> ${after.width}x${after.height})`);
}
await locate([800, 500]);
{
  const b = await box();
  // 20 px in from the bottom-right: the page, not a corner.
  const {before, after} = await dragFrom([b.x + b.width - 20, b.y + b.height - 20], [60, 40]);
  check(after.width === before.width && after.height === before.height,
        `20 px in from the corner, inside the page: no resize (${before.width}x${before.height} -> ${after.width}x${after.height})`);
}


pointer.stdin.end();
await quitCleanly(child, LOG, check, 'resizing from a corner', () => br.send('Browser.close'));
server.close();
stopKwin();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failures ? `\n${failures} check(s) failed` : '\nall corner resize checks passed');
process.exit(failures ? 1 : 0);
