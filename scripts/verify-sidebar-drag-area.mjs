#!/usr/bin/env node
// The sidebar is never the window's title bar (LOAF-382), with a real
// pointer. On Chromium 156 the window asks the sidebar's region whether a
// point is caption, and the region asked upstream's own rows first -- hidden
// under the sidebar page, but keeping their bounds. The hidden bottom row lay
// over the lower sidebar, so a press there moved the window: tabs there
// wouldn't drag, a swipe wouldn't start, and a right-click showed Chromium's
// frame menu instead of Loafer's. Rows above it were fine.
//
// Here, a sidebar with enough tabs to reach into that row (its bounds read
// over UI DevTools), and on a row inside it:
//   - a press and a drag reach the page, and the row drags;
//   - a right-click reaches the page and opens Loafer's menu;
// and the same on a row above it, as before.
//
//   node scripts/verify-sidebar-drag-area.mjs <chrome binary> <port>
//
// kwin_wayland on a virtual output, a pointer through KWin's fake-input
// protocol (lib/fake-pointer.c), as verify-peek-pointer. Skipped, and says
// so, without kwin_wayland, gcc, wayland-scanner, wayland-client or
// dbus-run-session.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, SOCKET = `loafer-drag-area-${PORT}`;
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
if (missing.length) { console.log(`  skip the sidebar's drag area with a real pointer: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-drag-area-'));
const XML = path.resolve(BIN, '../../../third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml');
const DRIVE = path.join(TMP, 'fake-pointer');
execFileSync('wayland-scanner', ['client-header', XML, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', XML, path.join(TMP, 'fake-input.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);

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
console.log('>> the sidebar is never the window\'s title bar, with a real pointer');
if (!await until(() => fs.existsSync(path.join(RUNTIME, SOCKET)), 15000)) {
  check(false, 'a nested KWin came up');
  stopKwin(); process.exit(1);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${req.url.slice(1)}</title><body style="margin:0"><p style="padding:40px">${req.url}</p>`);
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', `${SITE}/t0`,
], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
    stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); stopKwin(); });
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
// Upstream's hidden bottom row, over UI DevTools, in screen DIPs.
async function bottomRow() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let node = null;
    const walk = n => {
      const a = n.attributes || []; const i = a.indexOf('class');
      if (!node && i >= 0 && a[i + 1] === 'VerticalTabStripBottomContainer') node = n;
      (n.children || []).forEach(walk);
    };
    walk(doc);
    return node && (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  } finally { ui.close(); }
}

const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
// Enough tabs to reach well down the sidebar.
for (let i = 1; i <= 14; i++) {
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/t${i}`, {method: 'PUT'});
  await sleep(150);
}
await sleep(2000);
const sbT = await until(async () => (await list()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await sb.eval(`window.__ev = []; window.__drag = false;
  new MutationObserver(() => { if (document.body.classList.contains('dragging')) window.__drag = true; })
      .observe(document.body, {attributes: true, attributeFilter: ['class']});
  for (const t of ['pointerdown', 'contextmenu', 'mousemove'])
    document.addEventListener(t, e => window.__ev.push([t, e.clientX, e.clientY, e.screenX, e.screenY]), true);
  1`);

const pointer = spawn(DRIVE, [], {env: {...process.env, WAYLAND_DISPLAY: SOCKET}, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
// The sidebar page's origin on the compositor: swept for until it sees the
// pointer move.
let off = null;
for (let y = 100; y <= 900 && !off; y += 80) {
  for (let x = 10; x <= 1500 && !off; x += 40) {
    await say(`abs ${x} ${y}`, 25);
    const ev = await sb.eval(`window.__ev.find(e => e[0] === 'mousemove')`);
    if (ev) off = [x - ev[1], y - ev[2]];
  }
}
check(!!off, 'the pointer reaches the sidebar page');
if (!off) process.exit(1);
// The page's own screen origin, to place upstream's row against its rows.
const ev0 = await sb.eval(`window.__ev.find(e => e[0] === 'mousemove')`);
const pageScreen = [ev0[3] - ev0[1], ev0[4] - ev0[2]];
const bottom = await bottomRow();
const rows = await sb.eval(`[...document.querySelectorAll('.today-list .tab')].map(r => {
    const b = r.getBoundingClientRect(); return {t: r.querySelector('.t')?.textContent, x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; })`);
// A Today row inside upstream's hidden bottom row, and one above it.
const inRow = r => bottom && pageScreen[1] + r.y > bottom.y + 8 && pageScreen[1] + r.y < bottom.y + bottom.height - 8;
const inside = rows.filter(inRow), above = rows.filter(r => bottom && pageScreen[1] + r.y < bottom.y - 8);
check(!!bottom && inside.length >= 2,
      `Today has rows inside upstream's hidden bottom row (it spans y ${bottom?.y}-${bottom ? bottom.y + bottom.height : '?'}; ${inside.length} rows in it, ${above.length} above)`);

const reset = () => sb.eval(`window.__ev = window.__ev.filter(e => e[0] === 'mousemove'); window.__drag = false; 1`);
async function drag(row) {
  await reset();
  await say(`abs ${row.x + off[0]} ${row.y + off[1]}`, 150);
  await say('down', 80);
  for (let i = 1; i <= 10; i++) await say(`abs ${row.x + off[0]} ${row.y + off[1] + i * 6}`, 40);
  await sleep(200);
  const dragged = await sb.eval('window.__drag');
  await say('up', 500);
  const got = await sb.eval(`window.__ev.filter(e => e[0] === 'pointerdown').length`);
  return {got, dragged};
}
async function rightClick(row) {
  await reset();
  await say(`abs ${row.x + off[0]} ${row.y + off[1]}`, 150);
  await say('rdown', 80); await say('rup', 500);
  const got = await sb.eval(`window.__ev.filter(e => e[0] === 'contextmenu').length`);
  const menu = await sb.eval(`!!document.querySelector('.ctx')`);
  // Closed by a click on the page beside the sidebar.
  await say(`abs ${off[0] + 700} ${off[1] + 300}`, 100);
  await say('down', 60); await say('up', 400);
  return {got, menu};
}
for (const [where, row] of [['above it', above[above.length - 1]], ['inside it', inside[0]], ['inside it, lower', inside[inside.length - 1]]]) {
  if (!row) continue;
  const d = await drag(row);
  check(d.got > 0 && d.dragged, `a row ${where} (${row.t}): the press reaches the page and the row drags (presses ${d.got}, dragged ${d.dragged})`);
  const r = await rightClick(row);
  check(r.got > 0 && r.menu, `a row ${where} (${row.t}): a right-click reaches the page and opens Loafer's menu (contextmenu ${r.got}, menu ${r.menu})`);
}

pointer.stdin.end();
sb.close();
await quitCleanly(child, LOG, check, 'drag area', () => br.send('Browser.close'));
server.close();
stopKwin();
// As the other KWin verifiers do: the browser's last helpers can still be
// writing into the profile as it's removed (ENOTEMPTY, the 158 upgrade's run).
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failures ? `\n${failures} drag area check(s) failed` : '\nall drag area checks passed');
process.exit(failures ? 1 : 0);
