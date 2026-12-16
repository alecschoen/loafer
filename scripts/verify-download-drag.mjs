#!/usr/bin/env node
// A download dragged out of the sidebar's downloads sheet (LOAF-314), with a
// real pointer onto a real drop target. Headless has no desktop drag, so this
// runs on a nested KWin as verify-peek-pointer.mjs does -- its own D-Bus
// session and config, the pointer through KWin's fake-input protocol
// (lib/fake-pointer.c) -- with a window of our own taking the drop as a file
// manager's folder does (lib/drop-target.c), both built here.
//
//   - a finished download's row, dragged onto it: the drop is the file's
//     path, offered to copy or move; moved there, the row says "Moved",
//     dimmed, with nothing to open or drag;
//   - copied: the row stays as it was, still a file to open;
//   - asked as a copy, then moved 1.5 s after the drop, as Dolphin does when
//     "Move here" is picked from its menu: "Moved" too -- the browser watches
//     the file, as what a drop reports can't say;
//   - a running download's row doesn't drag;
//   - after a restart a moved row is still "Moved"; one whose file was put
//     back while the browser was closed is a file again as the sheet opens;
//     one taken off the list leaves the saved list;
//   - put back after the sheet saw it gone, which Chromium marks removed for
//     the session: a file again all the same, and Open opens it (LOAF-321) --
//     through a stand-in xdg-open on the browser's PATH, with no D-Bus
//     session, so nothing opens on the desktop running the test.
// The real Dolphin and GNOME Files are checked by hand.
//
//   node scripts/verify-download-drag.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the pages) and <port>+2 (UI DevTools).
// Skipped, and says so, without kwin_wayland, gcc, wayland-scanner or
// wayland-client.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, SOCKET = `loafer-dl-drag-${PORT}`;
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
if (missing.length) { console.log(`  skip dragging a download out: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-dl-drag-'));
const DL = path.join(TMP, 'downloads'), DEST = path.join(TMP, 'folder');
// Open, as the browser does it without a desktop portal: xdg-open, here a
// stand-in that writes down what it was given.
const BINDIR = path.join(TMP, 'bin'), OPENED = path.join(TMP, 'opened.txt');
fs.mkdirSync(BINDIR);
fs.writeFileSync(path.join(BINDIR, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${OPENED}'\n`, {mode: 0o755});
fs.mkdirSync(DL);
fs.mkdirSync(DEST);

// --- The pointer and the drop target ---------------------------------------------
const PROTOCOLS = path.resolve(BIN, '../../../third_party/wayland-protocols');
const FAKE = path.join(PROTOCOLS, 'kde/src/src/protocols/fake-input.xml');
const XDG = path.join(PROTOCOLS, 'src/stable/xdg-shell/xdg-shell.xml');
const DRIVE = path.join(TMP, 'fake-pointer'), TARGET = path.join(TMP, 'drop-target');
const WL = '$(pkg-config --cflags --libs wayland-client)';
execFileSync('wayland-scanner', ['client-header', FAKE, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', FAKE, path.join(TMP, 'fake-input.c')]);
execFileSync('wayland-scanner', ['client-header', XDG, path.join(TMP, 'xdg-shell.h')]);
execFileSync('wayland-scanner', ['private-code', XDG, path.join(TMP, 'xdg-shell.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" ${WL}`]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${TARGET}" scripts/lib/drop-target.c "${TMP}/xdg-shell.c" ${WL}`]);

// --- The compositor: the browser in the middle, the drop target on the right ------
const CFG = path.join(TMP, 'config');
fs.mkdirSync(CFG);
// KWin centres the browser, 800 wide: 400 to 1200.
fs.writeFileSync(path.join(CFG, 'kwinrulesrc'), `[General]
count=1
rules=1

[1]
Description=the drop target beside the browser
position=1200,200
positionrule=3
title=loafer-drop-target
titlematch=1
types=1
`);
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
const wlEnv = {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''};

// The drop target, and what it says.
const target = spawn(TARGET, [DEST], {env: wlEnv, stdio: ['pipe', 'pipe', 'inherit']});
const heard = [];
readline.createInterface({input: target.stdout}).on('line', l => heard.push(l));
const targetSays = (re, ms = 6000) => until(() => heard.find(l => re.test(l)), ms);
const targetMode = async m => { heard.length = 0; target.stdin.write(m + '\n'); await targetSays(new RegExp(`^mode ${m}$`), 2000); heard.length = 0; };
if (!await targetSays(/^ready$/, 10000)) { check(false, 'the drop target came up'); stopKwin(); process.exit(1); }

// --- The files: small ones, and one that takes its time ---------------------------
const server = http.createServer((req, res) => {
  const name = req.url.slice(1);
  if (name.startsWith('slow')) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': 8 << 20,
                        'content-disposition': 'attachment; filename="slow.bin"'});
    let sent = 0;
    const t = setInterval(() => {
      if (res.destroyed || sent >= 8 << 20) { clearInterval(t); res.end(); return; }
      res.write(Buffer.alloc(32 * 1024, 0x61)); sent += 32 * 1024;
    }, 200);
    res.on('close', () => clearInterval(t));
  } else if (name.startsWith('file-')) {
    res.writeHead(200, {'content-type': 'text/plain', 'content-disposition': `attachment; filename="${name}.txt"`});
    res.end(`${name}\n`);
  } else {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end('<!doctype html><title>files</title><body style="margin:0">files</body>');
  }
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;

// --- The browser, on it ---------------------------------------------------------------
const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true},
  savefile: {default_directory: DL}}));
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false, br = null, sb = null;
async function up() {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=800,900', `${SITE}/`,
  ], {env: {...wlEnv, PATH: `${BINDIR}:${process.env.PATH}`, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent'},
      stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up on the nested KWin'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const t = await until(async () => (await list()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
  await until(() => sb.eval(`!!document.querySelector('#downloads')`));
  await sleep(1500);
}
async function down(label) {
  sb.close();
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); try { target.kill(); } catch {} stopKwin(); });
process.on('SIGTERM', () => process.exit(1));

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
// The sidebar's region over UI DevTools, in the window's coordinates.
async function region() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let node = null;
    const walk = n => {
      const a = n.attributes || []; const i = a.indexOf('class');
      if (!node && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') node = n;
      (n.children || []).forEach(walk);
    };
    walk(doc);
    return (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  } finally { ui.close(); }
}

// The pointer, and where the window is on the compositor: its point against
// the page's own.
const pointer = spawn(DRIVE, [], {env: wlEnv, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
let at = [0, 0];
const move = async (from, to, n = 12, ms = 30) => {
  for (let i = 1; i <= n; i++) await say(`abs ${from[0] + (to[0] - from[0]) * i / n} ${from[1] + (to[1] - from[1]) * i / n}`, ms);
  at = to;
};
let origin = null;
const W = (x, y) => [x + origin[0], y + origin[1]];
async function findWindow() {
  const page = (await list()).find(t => t.type === 'page' && t.url.startsWith(SITE));
  const pg = cdp(page.webSocketDebuggerUrl); await pg.ready;
  await pg.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.screenX, e.screenY]; }), 1`);
  await move([600, 450], [700, 500]);
  await sleep(300);
  const p = await until(() => pg.eval('window.__at'), 3000);
  pg.close();
  if (!p) { check(false, 'the pointer reaches the page'); process.exit(1); }
  origin = [700 - p[0], 500 - p[1]];
}
const DROP = [1200 + 200, 200 + 200];  // the drop target's middle

// The sheet's rows, as the page draws them.
const rows = () => sb.eval(`[...document.querySelectorAll('#dl-list .dl')].map(r => {
    const b = r.getBoundingClientRect();
    return {name: r.querySelector('.dl-name').textContent, status: r.querySelector('.dl-status').textContent,
            draggable: r.draggable, moved: r.classList.contains('moved'), gone: r.classList.contains('gone'),
            dim: getComputedStyle(r.querySelector('.dl-name')).color,
            acts: [...r.querySelectorAll('.dl-acts button')].map(x => x.title),
            x: b.x + 60, y: b.y + b.height / 2};
  })`);
const row = async name => (await rows()).find(r => r.name === name);
const openSheet = async () => {
  if (!await sb.eval(`document.body.classList.contains('dl-open')`)) {
    await sb.eval(`document.querySelector('#downloads').click(), 1`);
  }
  return until(() => sb.eval(`document.body.classList.contains('dl-open') && !document.querySelector('#dl-sheet').hidden`), 3000);
};
const closeSheet = async () => {
  if (await sb.eval(`document.body.classList.contains('dl-open')`)) {
    await sb.eval(`document.querySelector('#downloads').click(), 1`);
  }
  await until(() => sb.eval(`!document.body.classList.contains('dl-open')`), 3000);
};
// Each from a tab of its own, which goes: a second download from one page
// would wait for "Download multiple files".
async function download(name, done = true) {
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/${name}`, {method: 'PUT'});
  const file = name.startsWith('slow') ? 'slow.bin' : `${name}.txt`;
  return until(async () => { const r = await row(file); return r && (!done || r.draggable) ? r : null; }, 10000);
}
// A row pressed and dragged out of the window onto the drop target.
async function dragOut(r) {
  const reg = await region();
  const from = W(reg.x + r.x, reg.y + r.y);
  await move(at, from, 8);
  await sleep(300);
  await say('down', 150);
  await move(from, [from[0] + 12, from[1] + 4], 4, 40);  // past the drag threshold
  await move(at, DROP, 25, 40);
  await sleep(400);
  await say('up', 400);
  await move(DROP, W(reg.x + 400, reg.y + 300), 10);  // back over the window
}

await up();
await findWindow();
check(origin[0] + 800 <= 1200, `the browser and the drop target side by side (the window at ${origin}, the target at 1200,200)`);
await openSheet();

// --- 1: moved there ---------------------------------------------------------------
console.log('>> a finished download, dragged to a folder that moves it');
await targetMode('move');
let r = await download('file-1');
check(!!r && r.draggable && r.status.includes('B'), `finished, its row is draggable (${JSON.stringify(r && {status: r.status, draggable: r.draggable})})`);
await dragOut(r);
let drop = await targetSays(/^drop /);
check(!!drop && drop.endsWith(`file://${path.join(DL, 'file-1.txt')}`),
      `the drop is the file's path (${drop})`);
check(!!drop && /^drop move /.test(drop), 'offered as a move, which the folder asked for');
check(!!await targetSays(/^moved /) && fs.existsSync(path.join(DEST, 'file-1.txt')) && !fs.existsSync(path.join(DL, 'file-1.txt')),
      'the folder moved it: the file is there, not in downloads');
r = await until(async () => { const x = await row('file-1.txt'); return x?.moved ? x : null; }, 5000);
check(!!r && r.status === 'Moved' && !r.draggable && !r.gone,
      `the row says "Moved", no longer draggable, not struck through as deleted (${JSON.stringify(r && {status: r.status, draggable: r.draggable})})`);
check(!!r && r.acts.length === 1 && r.acts[0] === 'Remove from the list',
      `nothing to open or show, only Remove (${JSON.stringify(r?.acts)})`);

// --- 2: copied --------------------------------------------------------------------
console.log('>> one copied');
await targetMode('copy');
r = await download('file-2');
await dragOut(r);
drop = await targetSays(/^drop /);
check(!!drop && /^drop copy /.test(drop) && drop.endsWith('file-2.txt'), `the drop, as a copy (${drop})`);
await sleep(3000);
r = await row('file-2.txt');
check(!!r && !r.moved && r.draggable && fs.existsSync(path.join(DL, 'file-2.txt')),
      `the file stays, its row a file still (${JSON.stringify(r && {status: r.status, draggable: r.draggable})})`);

// --- 3: Dolphin's way -------------------------------------------------------------
console.log('>> asked as a copy, moved 1.5 s after the drop (Dolphin\'s "Move here")');
await targetMode('dolphin');
r = await download('file-3');
await dragOut(r);
drop = await targetSays(/^drop /);
check(!!drop && /^drop copy /.test(drop), `the drop reports a copy (${drop})`);
check(!!await targetSays(/^moved /, 5000), 'then the folder moves it');
r = await until(async () => { const x = await row('file-3.txt'); return x?.moved ? x : null; }, 5000);
check(!!r && r.status === 'Moved', `the row says "Moved" all the same (${r?.status})`);

// --- 4: a running one --------------------------------------------------------------
console.log('>> a running download');
await targetMode('move');
r = await download('slow', false);
check(!!r && !r.draggable, `its row isn't draggable (${JSON.stringify(r && {status: r.status, draggable: r.draggable})})`);
if (r) {
  await dragOut(r);
  check(!await targetSays(/^drop /, 2500), 'dragged anyway, nothing reaches the drop target');
  await sb.eval(`[...document.querySelectorAll('#dl-list .dl')].find(x => x.querySelector('.dl-name').textContent === 'slow.bin')
      ?.querySelector('.dl-acts button[title="Cancel"]')?.click(), 1`);
  await until(async () => (await row('slow.bin'))?.status.startsWith('Cancelled'), 5000);
}

// --- 5: after a restart --------------------------------------------------------------
console.log('>> after a restart');
await down('dragging a download out');
// file-3 put back while the browser is closed, before any sheet looks for
// it: as the sheet opens, Chromium finds it there and so does Loafer.
fs.renameSync(path.join(DEST, 'file-3.txt'), path.join(DL, 'file-3.txt'));
await up();
await openSheet();
const after = await until(async () => {
  const x = await rows();
  return x.length >= 4 && x.find(r => r.name === 'file-3.txt')?.draggable ? x : null;
}, 8000) || await rows();
const by = n => after.find(x => x.name === n);
check(by('file-1.txt')?.status === 'Moved' && by('file-2.txt')?.draggable,
      `the moved one still "Moved", the copied one a file (${JSON.stringify(after.map(x => [x.name, x.status]))})`);
check(!!by('file-3.txt') && !by('file-3.txt').moved && by('file-3.txt').draggable,
      `one whose file was put back meanwhile is a file again as the sheet opens (${JSON.stringify(by('file-3.txt'))})`);
// --- 6: put back after the sheet saw it gone (LOAF-321) ---------------------------
console.log('>> put back after the sheet saw it gone');
await targetMode('move');
r = await row('file-2.txt');
await dragOut(r);
check(!!await targetSays(/^moved /) && !!await until(async () => (await row('file-2.txt'))?.moved, 5000),
      'file-2 moved out: "Moved"');
// The sheet opened with the file away: Chromium marks it removed, for good
// this session.
await closeSheet();
await openSheet();
await sleep(2000);
fs.renameSync(path.join(DEST, 'file-2.txt'), path.join(DL, 'file-2.txt'));
await closeSheet();
await openSheet();
r = await until(async () => { const x = await row('file-2.txt'); return x && !x.moved && x.draggable ? x : null; }, 5000);
check(!!r && !r.gone && r.status.includes('B'),
      `back where it was, the row is a file again, not "Moved or deleted" (${JSON.stringify(await row('file-2.txt'))})`);
if (r) {
  fs.rmSync(OPENED, {force: true});
  await sb.eval(`[...document.querySelectorAll('#dl-list .dl')].find(x => x.querySelector('.dl-name').textContent === 'file-2.txt')?.click(), 1`);
  const opened = await until(() => fs.existsSync(OPENED) && fs.readFileSync(OPENED, 'utf8').trim(), 5000);
  check(opened === path.join(DL, 'file-2.txt'), `and a click opens it: xdg-open got its path (${opened})`);
}

// One taken off the list leaves the saved list.
await sb.eval(`[...document.querySelectorAll('#dl-list .dl')].find(x => x.querySelector('.dl-name').textContent === 'file-1.txt')
    ?.querySelector('.dl-acts button[title="Remove from the list"]')?.click(), 1`);
await until(async () => !await row('file-1.txt'), 4000);
await down('dragging a download out, after a restart');
const prefs = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8'));
const saved = prefs.loafer?.downloads?.moved;
check(Array.isArray(saved) ? saved.length === 0 : saved === undefined,
      `nothing left in loafer.downloads.moved: file-1 off the list, file-3 back (${JSON.stringify(saved)})`);

pointer.stdin.end();
target.stdin.end();
server.close();
stopKwin();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failures ? `\n${failures} check(s) failed` : '\nall download drag checks passed');
process.exit(failures ? 1 : 0);
