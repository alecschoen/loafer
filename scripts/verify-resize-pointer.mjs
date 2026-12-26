#!/usr/bin/env node
// Resizing the sidebar with a real pointer (LOAF-597). The sidebar reaches the
// page, so the handle lies on its last pixels, which hold nothing: the last 12,
// or the last 6 where a list scrolls and its scrollbar is beside them. Headless
// sends its events to the view it is told to; which view a pointer reaches is
// only seen with a real one, so this runs on a nested KWin, as
// verify-peek-pointer.mjs does. In a space whose list fits, in one that
// scrolls, and in Oxford, whose rows run almost to the page:
//
//   - pressed and carried from each pixel near the page's edge: the width
//     follows from the handle's own and from no other;
//   - the scrollbar still scrolls the list, and changes no width;
//   - a row's x, the last thing before the handle, still closes its tab;
//   - at the top, beside the window's buttons, it resizes and doesn't move
//     the window; pressed twice it goes back to the standard width.
//
//   node scripts/verify-resize-pointer.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the page). Skipped, and says so,
// without kwin_wayland, gcc, wayland-scanner or wayland-client.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SOCKET = `loafer-resize-${PORT}`;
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
if (missing.length) { console.log(`  skip resizing the sidebar with a real pointer: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-resize-pointer-'));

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

// --- The pages: a name, and a link to rest on ----------------------------------
const server = http.createServer((req, res) => {
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><body style="margin:0;font:20px sans-serif"><p style="padding:40px">${name}</p>` +
          `<a href="/elsewhere" style="display:block;font-size:60px;padding:200px">a link</a>`);
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;

// --- The browser: a space that fits, one that scrolls, the window floating ------
let exited = true;
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
const pins = (from, n) => Array.from({length: n}, (_, i) => ({id: from + i, url: `${SITE}/p${from + i}`, title: `Pin ${i + 1}`, folder: 0, pos: i}));
const space = (id, name, theme, n) => ({id, name, theme, emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', folders: [], pins: pins(id * 100, n)});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 900, spaces: [space(1, 'Short', 'loafer', 2), space(2, 'Long', 'loafer', 40), space(3, 'Lines', 'oxford', 40)], favorites: []}}}));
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
await until(() => sb.eval(`document.querySelectorAll('.sp').length === 3`));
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



// Where the sidebar's page is on the compositor: its left edge is the window's.
let S;
async function sidebarAt(via) {
  await sb.eval(`window.__at = null; document.addEventListener('mousemove', e => { window.__at = [e.clientX, e.clientY]; }), 1`);
  await move([via[0] - 20, via[1] - 20], via, 5);
  const at = await until(() => sb.eval('window.__at'), 3000);
  if (!at) { check(false, 'the pointer reaches the sidebar'); process.exit(1); }
  S = (x, y) => [x + via[0] - at[0], y + via[1] - at[1]];
}
await sidebarAt(W(110, 330));

const width = () => sb.eval('innerWidth');
const STANDARD = 254;
check(await width() === STANDARD, `the sidebar reaches the page, ${STANDARD} wide (${await width()})`);

// Pressed at |x|, |y| of the sidebar and carried 30 to the right; back again
// when it followed. True when it did.
async function pull(x, y) {
  await say(`abs ${S(x - 3, y).join(' ')}`, 30);
  await say(`abs ${S(x, y).join(' ')}`, 60);
  await say('down');
  for (const d of [6, 14, 22, 30]) await say(`abs ${S(x + d, y).join(' ')}`, 30);
  await say('up', 120);
  const w = await width();
  // Another press this near and this soon would be a double-click.
  if (w === STANDARD) { await sleep(500); return false; }
  await say(`abs ${S(x + w - STANDARD, y).join(' ')}`, 60);
  await say('down');
  for (const d of [20, 10, 0]) await say(`abs ${S(x + d, y).join(' ')}`, 30);
  await say('up', 120);
  const back = await width();
  if (w !== STANDARD + 30 || back !== STANDARD) check(false, `carried 30 from ${x}, the sidebar is ${w}; carried back, ${back}`);
  return true;
}
const go = async id => {
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`));
  await sleep(900);
};
// A quiet height, with no row's button at it: below a list that fits, on the
// scrollbar's track in one that scrolls.
const lists = () => sb.eval(`(() => { const e = document.querySelector('.space.on .lists') || document.querySelector('.lists'), r = e.getBoundingClientRect();
  return {top: r.top, bottom: r.bottom, scrolls: e.scrollHeight > e.clientHeight, at: e.scrollTop}; })()`);

for (const [id, name, grip] of [[1, 'a list that fits', 12], [2, 'a list that scrolls', 6], [3, 'a list that scrolls, in Oxford', 6]]) {
  console.log(`>> ${name}`);
  await go(id);
  const l = await lists();
  check(l.scrolls === (grip === 6), `it ${grip === 6 ? 'scrolls' : 'fits'} (${JSON.stringify(l)})`);
  const y = Math.round(l.bottom - 24), took = [];
  for (let x = STANDARD - 16; x < STANDARD + 2; x++) if (await pull(x, y)) took.push(x - STANDARD);
  check(took.length === grip && took[0] === -grip && took.at(-1) === -1,
        `the last ${grip} pixels before the page resize, and no other (${took.join(' ')})`);
  if (grip === 6) {
    await sb.eval(`document.querySelectorAll('.lists').forEach(e => { e.scrollTop = 0; }), 1`);
    await sleep(200);
    const x = STANDARD - grip - 2;
    await move(S(x - 20, l.top + 12), S(x, l.top + 12), 4);
    await say('down');
    await move(S(x, l.top + 12), S(x, l.top + 132), 8);
    await say('up', 200);
    const after = await lists();
    check(after.at > 60 && await width() === STANDARD, `the scrollbar beside them scrolls the list (${after.at}), the width as it was (${await width()})`);
  }
}

console.log('>> beside the rows, and at the top');
await go(1);
// The tab of the page on screen, at the bottom of the list: its x.
const tabs = () => sb.eval(`document.querySelectorAll('.today-list .tab').length`);
await br.send('Target.createTarget', {url: `${SITE}/second`});
await until(async () => await tabs() >= 2);
await sleep(400);
const n = await tabs();
const row = await sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].at(-1).getBoundingClientRect(); return {x: r.left + 40, y: r.top + r.height / 2}; })()`);
await move(S(row.x, row.y + 60), S(row.x, row.y), 5);
await sleep(250);
const x = await sb.eval(`(() => { const b = [...document.querySelectorAll('.today-list .tab')].at(-1).querySelector('.x:not(.pin):not(.au)'); if (!b) return null; const r = b.getBoundingClientRect(); return {l: r.left, r: r.right, y: r.top + r.height / 2}; })()`);
check(!!x && x.r <= STANDARD - 12, `a hovered row's x ends before the handle (${JSON.stringify(x)})`);
if (x) {
  await move(S(row.x, row.y), S(x.r - 2, x.y), 6);
  await say('down', 120); await say('up', 300);
  check(!!await until(async () => await tabs() === n - 1, 3000), `pressed at its last pixels, it closes the tab (${n} -> ${await tabs()})`);
}
// Beside the window's buttons the sidebar moves the window; the handle doesn't.
const pageLeft = async () => {
  const pg = cdp((await list()).find(t => t.type === 'page' && t.url.startsWith(SITE)).webSocketDebuggerUrl); await pg.ready;
  const w = await pg.eval('innerWidth'); pg.close(); return w;
};
const before = await pageLeft();
check(await pull(STANDARD - 6, 12), 'at the top, beside the window\'s buttons, it resizes too');
check(await pageLeft() === before && await pull(STANDARD - 6, 300), 'and the window stayed where it was');
// Twice: the standard width.
await say(`abs ${S(STANDARD - 6, 300).join(' ')}`);
await say('down');
await move(S(STANDARD - 6, 300), S(STANDARD + 54, 300), 6);
await say('up', 200);
const wide = await width();
await say(`abs ${S(wide - 6, 300).join(' ')}`, 700);
for (let i = 0; i < 2; i++) { await say('down', 40); await say('up', 40); }
check(wide === STANDARD + 60 && !!await until(async () => await width() === STANDARD, 3000), `${wide} wide, pressed twice it is ${await width()}`);

pointer.stdin.end();
sb.close();
await quitCleanly(child, LOG, check, 'resizing with a real pointer', () => br.send('Browser.close'));
server.close(); stopKwin();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}  // KWin may still be writing
console.log(failures ? `\n${failures} resize-pointer check(s) failed` : '\nall resize-pointer checks passed');
process.exit(failures ? 1 : 0);
