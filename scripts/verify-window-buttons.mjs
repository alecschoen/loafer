#!/usr/bin/env node
// The window buttons with a real pointer (LOAF-591). They light up together,
// and going from one to the next put them out and on again: the gaps between
// them were part of the area that drags the window, whose pointer the page
// never hears of. Headless has no such area, so this runs on a nested KWin,
// as verify-peek-pointer.mjs does. In Loafer's look and in Oxford:
//
//   - the pointer over the three buttons a pixel at a time, and just beside
//     them: lit all the way, and out again past them;
//   - the strip next to them still moves the window, and pressed twice
//     maximises it;
//   - the same three in the Settings window: lit all the way too, and its
//     top edge over the settings themselves moves it (LOAF-609: in Oxford
//     they start further down, and the strip had gone down with them).
//
//   node scripts/verify-window-buttons.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the page). Skipped, and says so,
// without kwin_wayland, gcc, wayland-scanner, wayland-client or qdbus6, and
// where the frame draws the buttons.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SOCKET = `loafer-buttons-${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const have = cmd => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], {stdio: 'ignore'}); return true; } catch { return false; } };
const missing = ['kwin_wayland', 'dbus-run-session', 'gcc', 'wayland-scanner', 'pkg-config', 'qdbus6'].filter(c => !have(c));
if (missing.length) { console.log(`  skip the window buttons with a real pointer: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-window-buttons-'));

// --- The pointer ---------------------------------------------------------------
const XML = path.resolve(BIN, '../../../third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml');
const DRIVE = path.join(TMP, 'fake-pointer');
execFileSync('wayland-scanner', ['client-header', XML, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', XML, path.join(TMP, 'fake-input.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);

// --- The compositor --------------------------------------------------------------
const CFG = path.join(TMP, 'config');
fs.mkdirSync(CFG);
// Its session bus is written down, for KWin's scripting (the tiling below).
const BUS = path.join(TMP, 'bus');
const kwin = spawn('dbus-run-session', ['--', 'sh', '-c', 'echo "$DBUS_SESSION_BUS_ADDRESS" > "$0"; exec kwin_wayland "$@"', BUS,
                                        '--virtual', '--socket', SOCKET,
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

// --- The pages: a name, and a link to rest on ----------------------------------
const server = http.createServer((req, res) => {
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><body style="margin:0;font:20px sans-serif"><p style="padding:40px">${name}</p>` +
          `<a href="/elsewhere" style="display:block;font-size:60px;padding:200px">a link</a>`);
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;

// --- The browser: a space in each look, the window floating ------------------------
let exited = true;
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
const space = (id, name, theme) => ({id, name, theme, emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', folders: [], pins: []});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 10, spaces: [space(1, 'Personal', 'loafer'), space(2, 'Work', 'oxford')], favorites: []}}}));
const child = spawn(BIN, [
  '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1000,650', `${SITE}/first`,
], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
    stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
exited = false;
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
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sidebarT = await until(async () => (await list()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
const sb = cdp(sidebarT.webSocketDebuggerUrl); await sb.ready;
await until(() => sb.eval(`document.querySelectorAll('.sp').length === 2`));
await sleep(1500);

const pointer = spawn(DRIVE, [], {env: {...process.env, WAYLAND_DISPLAY: SOCKET}, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
const move = async (from, to, n = 12) => {
  for (let i = 1; i <= n; i++) await say(`abs ${from[0] + (to[0] - from[0]) * i / n} ${from[1] + (to[1] - from[1]) * i / n}`, 30);
};

// Where KWin put the window: the compositor's point against the page's own.
// |via|: a compositor point on the page.
let W;  // the window's point on the compositor
async function locate(via) {
  // Every page listens: only the one on screen hears the pointer.
  const pages = [];
  for (const t of (await list()).filter(t => t.type === 'page' && t.url.startsWith(SITE))) {
    const pg = cdp(t.webSocketDebuggerUrl); await pg.ready;
    await pg.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.screenX, e.screenY]; }), 1`);
    pages.push(pg);
  }
  await move([via[0] - 100, via[1] - 50], via);
  await sleep(300);
  const at = await until(async () => { for (const pg of pages) { const a = await pg.eval('window.__at'); if (a) return a; } return null; }, 3000);
  pages.forEach(pg => pg.close());
  if (!at) { check(false, 'the pointer reaches the page'); process.exit(1); }
  W = (x, y) => [x + via[0] - at[0], y + via[1] - at[1]];
}
await locate([800, 500]);


// Where the sidebar's page is: its point under the pointer.
async function sidebarAt(via) {
  await sb.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.clientX, e.clientY]; }), 1`);
  await move([via[0] - 20, via[1] - 20], via, 5);
  const at = await until(() => sb.eval('window.__at'), 3000);
  if (!at) { check(false, 'the pointer reaches the sidebar'); process.exit(1); }
  return (x, y) => [x + via[0] - at[0], y + via[1] - at[1]];
}
const outer = () => sb.eval('[outerWidth, outerHeight]');

// The pointer over the three a pixel at a time, and away. |pg|: their page,
// |S|: its point under the pointer.
async function sweep(pg, S, box, sel) {
  await pg.eval(`(() => { const b = document.querySelector('${sel}'), one = b.children[0]; window.__lit = []; window.__run = 1;
    window.__off = getComputedStyle(one).backgroundColor;
    const f = () => { window.__lit.push(b.matches(':hover')); if (window.__run) requestAnimationFrame(f); }; f(); })()`);
  await move(S(box.l + 60, box.y + 220), S(box.l + 2, box.y), 8);
  await sleep(200);
  const on = await until(() => pg.eval(`document.querySelector('${sel}').matches(':hover') && getComputedStyle(document.querySelector('${sel}').children[0]).backgroundColor !== window.__off`), 2000);
  await pg.eval('window.__lit = [], 1');
  for (let x = Math.ceil(box.l + 2); x <= box.r + 5; x++) await say(`abs ${S(x, box.y).join(' ')}`, 30);
  for (let x = Math.floor(box.r + 5); x >= box.l - 5; x--) await say(`abs ${S(x, box.y).join(' ')}`, 30);
  const lit = await pg.eval('window.__lit');
  const dark = lit.filter(v => !v).length;
  check(on && lit.length > 40 && dark === 0, `over all three and back, a pixel at a time: lit in ${lit.length - dark} of ${lit.length} frames`);
  await move(S(box.l, box.y), S(box.l + 60, box.y + 220), 10);
  check(await until(() => pg.eval(`!document.querySelector('${sel}').matches(':hover')`), 2000), 'away from them: out');
  await pg.eval('window.__run = 0, 1');
}
// The Settings window has the same three. Opened by Ctrl+, on the page.
const settingsT = async () => (await list()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && !t.url.includes('?index'));
async function settings(look) {
  console.log(`>> in the Settings window, ${look}`);
  const mid = W(outerSize[0] / 2 + 100, outerSize[1] / 2);
  await move([mid[0] - 30, mid[1]], mid, 3);
  await say('down'); await say('up', 300);
  for (const k of ['kdown 29', 'kdown 51', 'kup 51', 'kup 29']) await say(k);
  const t = await until(settingsT, 5000);
  if (!t) { check(false, 'Ctrl+, opens Settings'); return; }
  const pg = cdp(t.webSocketDebuggerUrl); await pg.ready;
  await sleep(1000);
  await pg.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.clientX, e.clientY]; }), 1`);
  await move([mid[0] - 40, mid[1] - 20], mid, 5);
  const at = await until(() => pg.eval('window.__at'), 3000);
  if (!at) check(false, 'the pointer reaches Settings');
  else {
    const box = await pg.eval(`(() => { const r = [...document.querySelector('.wincontrols').children].map(x => x.getBoundingClientRect());
      return {l: r[0].left, r: r.at(-1).right, y: r[0].y + r[0].height / 2}; })()`);
    const P = (x, y) => [x + mid[0] - at[0], y + mid[1] - at[1]];
    await sweep(pg, P, box, '.wincontrols');
    const top = await pg.eval(`(() => { const w = document.querySelector('.win').getBoundingClientRect(), c = document.querySelector('.content').getBoundingClientRect(); return [c.left + 150, w.top + 6]; })()`);
    await move(P(top[0], top[1] + 150), P(...top), 6);
    await say('down', 150);
    await move(P(...top), P(top[0] + 60, top[1] + 40), 12);
    await say('up', 600);
    await pg.eval('window.__at = null, 1');
    await move([mid[0] - 40, mid[1] - 20], mid, 5);
    const now = await until(() => pg.eval('window.__at'), 3000);
    const by = now && [at[0] - now[0], at[1] - now[1]];
    check(by && by[0] >= 25 && by[0] <= 65 && by[1] >= 12 && by[1] <= 45, `its top edge, over the settings, moves it (${by?.map(Math.round)}, the pointer 60,40)`);
  }
  await pg.eval(`document.querySelector('#wc-close').click(), 1`);
  pg.close();
  await until(async () => !(await settingsT()), 3000);
}
let outerSize;

for (const [id, look] of [[1, 'Loafer\'s look'], [2, 'Oxford']]) {
  console.log(`>> in ${look}`);
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  await sleep(500);
  if (id === 2) await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/second`, {method: 'PUT'});
  await sleep(1000);
  await locate([800, 500]);
  const corner = W(0, 0);
  let S = await sidebarAt([corner[0] + 110, corner[1] + 420]);
  const box = await sb.eval(`(() => { const b = document.querySelector('#wincontrols'); if (!b || !b.offsetWidth) return null;
    const r = [...b.children].map(x => x.getBoundingClientRect());
    const bar = document.querySelector('#topbar').getBoundingClientRect(); let free = null;
    for (let x = r.at(-1).right + 24; x < bar.right - 4 && !free; x += 4) for (const y of [r[0].y + 5, bar.bottom - 3, bar.top + 4]) {
      const e = document.elementFromPoint(x, y); if (e && e.closest('#topbar') && !e.closest('button, input, #wincontrols, .urlchip')) { free = [x, y]; break; } }
    return {l: r[0].left, r: r.at(-1).right, y: r[0].y + r[0].height / 2, free}; })()`);
  if (!box) { console.log('  skip: the frame draws the window buttons here'); continue; }
  await sweep(sb, S, box, '#wincontrols');
  outerSize = await outer();
  await settings(look);
  console.log(`>> the strip, in ${look}`);

  // The strip beside them.
  if (!box.free) { check(false, 'a free spot beside them'); continue; }
  const from = S(...box.free);
  await move([from[0], from[1] + 200], from, 6);
  await say('down', 150);
  await move(from, [from[0] + 90, from[1] + 60], 12);
  await say('up', 700);
  const before = W(0, 0);
  await locate([800, 500]);
  const after = W(0, 0);
  // Less the first steps, which start the drag.
  const by = [after[0] - before[0], after[1] - before[1]];
  check(by[0] >= 50 && by[0] <= 95 && by[1] >= 30 && by[1] <= 65, `the strip beside them moves the window (${by.map(Math.round)}, the pointer 90,60)`);
  S = await sidebarAt([after[0] + 110, after[1] + 420]);
  const small = await outer();
  const twice = async () => { const p = S(...box.free); await move([p[0], p[1] + 200], p, 6); for (let i = 0; i < 2; i++) { await say('down', 40); await say('up', 60); } };
  await twice();
  const big = await until(async () => { const o = await outer(); return o[0] > small[0] + 200 && o; }, 4000);
  check(!!big, `pressed twice there, it maximises (${small} to ${big || await outer()})`);
  await sleep(500);
  await locate([800, 500]);
  S = await sidebarAt([110, 420]);
  await twice();
  await until(async () => (await outer())[0] <= small[0] + 40, 4000);
  await sleep(500);
}
pointer.stdin.end();
sb.close();
await quitCleanly(child, LOG, check, 'window buttons with a real pointer', () => br.send('Browser.close'));
server.close();
stopKwin();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}  // KWin may still be writing
console.log(failures ? `\n${failures} check(s) failed` : '\nall ok');
process.exit(failures ? 1 : 0);
