#!/usr/bin/env node
// The hidden sidebar's peek with a real pointer (LOAF-298). The peek stayed
// out after the tab on screen was closed from it: someone peeked, pressed x on
// that tab's row, the next tab came up, and the pointer moved onto the page
// -- the card stayed, until the sidebar was hidden and shown again. The
// region had been told the pointer entered it -- views, laying out under a
// still pointer after the close -- and never that it left: the pointer was
// over a page's native window by then, which views don't see. Headless and
// UI DevTools' synthetic events never reach that path (verify-peek.mjs), so
// this runs on a real KWin, as verify-pip-resize.mjs does: a nested
// kwin_wayland on a virtual output, its own D-Bus session and config, and a
// pointer through KWin's fake-input protocol (lib/fake-pointer.c, built
// here). The browser starts with the sidebar hidden and two pages; the peek's
// place is read over UI DevTools.
//
//   - the pointer to the window's left edge: the peek comes out;
//   - onto a row and off to the page, no click: it goes;
//   - onto the row of the tab on screen, x pressed: the next tab shows;
//     off to the page: it goes, as it didn't (twice);
//   - LOAF-346: off the card and out of the window leftwards, into whatever
//     is beside it. Floating, the window has shadow room there, so a quick
//     overshoot and back keeps the peek out, and staying away lets it go
//     after a moment (the edge hold, about a second). It used to stay out
//     until the pointer came back;
//   - LOAF-404: the window's own leave, leftwards, is the edge too, as in
//     Zen: hidden, a quick move from the page straight out past the left
//     edge -- its last step inside 40 px in, skipping the 14 px hot zone,
//     the next outside -- brings the peek out, and it goes after the
//     hold; floating and quick-tiled to the right half by a KWin script,
//     where the window's edge is the screen's middle and a hand overshoots
//     it. Tiled, out of the window off the
//     card holds it too: LOAF-346 had it go after the grace alone there.
//   - LOAF-422: floating, out past the left edge and straight back, the
//     card still out under the hold: its first point back in the margin
//     and the next on the card, or on the card and the next on the page,
//     it goes as the pointer reaches the page. Wayland's own enter wasn't
//     remembered as the window under the pointer, so the next move sent
//     that window no exit, and the margin or the card stayed hovered.
//     And out: a flick whose last point is on the hot zone where the card
//     lands -- Wayland's leave went to the card, never to the hot zone.
//     And a second browser with animations on: flicks out at 21 speeds,
//     each slides away -- aura's synthesized move after the card's layout,
//     inside the window though the pointer had left, entered the hot zone.
//
//     And a space dragged on past the next one, off the card (LOAF-607).
//
//   node scripts/verify-peek-pointer.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the pages) and <port>+2 (UI DevTools).
// Skipped, and says so, without kwin_wayland, gcc, wayland-scanner,
// wayland-client or qdbus6.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, SOCKET = `loafer-peek-${PORT}`;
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
if (missing.length) { console.log(`  skip the peek with a real pointer: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-peek-pointer-'));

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

// --- The browser, on it, the sidebar hidden ---------------------------------------
// Launched twice: with animations off for everything, then on for the
// flick-out sweep at the end (LOAF-422), which only the sliding card shows.
let child = null, LOG = null, exited = true;
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); stopKwin(); });
process.on('SIGTERM', () => process.exit(1));
async function launch(label, extra) {
  const profile = path.join(TMP, `profile-${label}`);
  fs.mkdirSync(profile);
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 10, favorites: [],
    spaces: ['Home', 'Work', 'Play'].map((name, i) => ({id: i + 1, name, emoji: '', color: '#1e2b4a', folders: [], pins: []}))}}}));
  fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({loafer: {shell: {sidebar_hidden: true}}}));
  LOG = path.join(TMP, `chrome-${label}.log`);
  child = spawn(BIN, [
    '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', `${SITE}/first`,
  ], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
      stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `the browser came up on the nested KWin (${label})`); process.exit(1);
  }
}
await launch('main', ['--loafer-no-animations']);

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
// The sidebar's region over UI DevTools: the hot zone while hidden, the card
// while out.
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

// Two pages, the first on screen; the sidebar page's DevTools.
let br, sb;
async function open() {
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await sleep(2500);
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/second`, {method: 'PUT'});
  await sleep(1200);
  const first = (await list()).find(t => t.url.endsWith('/first'));
  await fetch(`http://127.0.0.1:${PORT}/json/activate/${first.id}`);
  await sleep(1200);
  const sidebarT = await until(async () => (await list()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  sb = cdp(sidebarT.webSocketDebuggerUrl); await sb.ready;
}
await open();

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

const hidden = await region();
check(hidden && hidden.width < 40, `hidden: the region is the hot zone (${JSON.stringify(hidden)})`);
let edge = W(hidden.x + 5, 400), onPage = W(700, 500);
// Out and done sliding: at its place, inset by the margin.
const isOut = r => r && r.width > 150 && r.x >= hidden.x + 5;
async function peek() {
  await move(onPage, edge);
  return until(async () => { const r = await region(); return isOut(r) ? r : null; }, 4000);
}
// Gone: within the grace and the slide (300 + 180 ms) and some slack.
const away = () => until(async () => { const r = await region(); return r && r.width < 40; }, 2500);

let out = await peek();
check(!!out, `the pointer on the window's edge: the peek comes out (${JSON.stringify(out)})`);
{
  const row = W(out.x + 150, out.y + 280);
  await move(edge, row, 10);
  await sleep(400);
  await move(row, onPage, 15);
  check(!!await away(), 'onto a row and off to the page, no click: it slides away');
}
for (const round of [1, 2]) {
  out = await peek();
  const x = await sb.eval(`(() => { const row = [...document.querySelectorAll('.tab')].find(r => r.classList.contains('active'));
    const b = row && row.getBoundingClientRect(); return b ? [b.right - 18, b.y + b.height / 2] : null; })()`);
  if (!out || !x) { check(false, `round ${round}: peeking, the tab on screen's row (${JSON.stringify(out)}, ${JSON.stringify(x)})`); break; }
  const tabs = (await list()).filter(t => t.type === 'page' && t.url.startsWith(SITE)).length;
  const press = W(out.x + x[0], out.y + x[1]);
  await move(edge, press, 10);
  await sleep(400);
  await say('down', 120);
  await say('up', 600);
  const closed = await until(async () => (await list()).filter(t => t.type === 'page' && t.url.startsWith(SITE)).length === tabs - 1, 3000);
  await move(press, onPage, 15);
  check(!!closed && !!await away(),
        `${round === 1 ? '' : 'again: '}x on the tab on screen, the next one shows, the pointer onto the page: the peek slides away${closed ? '' : ' (the tab never closed)'}`);
  // Another tab for the next round.
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/more-${round}`, {method: 'PUT'});
  await sleep(1200);
}

// --- LOAF-607: a drag through the spaces, off the card -----------------------------------
// The card is one space wide, so a drag past the next one leaves it: over the
// page to the right, at the window's edge to the left. It stays until let go.
{
  const name = () => sb.eval(`document.querySelector('body > .space-head .space-name')?.textContent.trim()`);
  const drag = async (from, to, ms) => {
    const o = await peek();
    if (!o) return null;
    const y = o.y + await sb.eval(`Math.round(document.querySelector('body > .lists > .today-list').getBoundingClientRect().bottom - 20)`);
    const at = f => W(f === 'edge' ? hidden.x + 1 : o.x + o.width * f, y);
    await move(edge, at(from), 8);
    await sleep(300);
    await say('down', 120);
    await move(at(from), at(to), 20);
    // How long it's out, asked again and again.
    let stayed = true;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) stayed &&= isOut(await region());
    await say('up', 200);
    await sleep(500);
    await move(at(to), onPage, 6);
    return {stayed, gone: !!await away(), on: await name()};
  };
  let d = await drag(.6, 'edge', 2600);
  check(d?.stayed && d.on === 'Play', `a space dragged to the window's left edge and held: the card stays out, and it goes on from Home to Play (${JSON.stringify(d)})`);
  d = await drag(.15, 1.85, 1200);
  check(d?.stayed && d.on === 'Home', `and dragged right, well onto the page: the card stays out, back to Home (${JSON.stringify(d)})`);
  check(!!d?.gone, 'let go there, it slides away');
}

// --- LOAF-346: out of the window leftwards -------------------------------------------
// Out, onto the card, and leftwards out of the window in steps, as a hand
// moves: the last point the window sees is in the card's left band, which
// is what holds it. Where the pointer ends up: 150 px left of the window.
async function leaveLeft() {
  const o = await peek();
  if (!o) return null;
  const card = W(o.x + 120, 400);
  await move(edge, card, 10);
  await sleep(400);
  const outside = [Math.max(W(0, 0)[0] - 150, 5), card[1]];
  await move(card, outside, 12);
  return {card, outside};
}
// How long until it has slid away, from now; null if it stays.
async function goneIn(ms = 4000) {
  const t = Date.now();
  return await until(async () => { const r = await region(); return r && r.width < 40; }, ms) ? Date.now() - t : null;
}
const back = async from => { await move(from, onPage, 15); await away(); };
// LOAF-404: hidden, from the page quickly out leftwards: the last point the
// window sees 40 px in, past the hot zone, and the next one outside -- only
// the window's own leave can bring it out.
async function quickOut(where) {
  const outside = [Math.max(W(0, 0)[0] - 150, 5), onPage[1]];
  const last = W(hidden.x + 40, onPage[1] - W(0, 0)[1]);
  await move(onPage, last, 4);
  await say(`abs ${outside[0]} ${outside[1]}`, 30);
  const o = await until(async () => { const r = await region(); return isOut(r) ? r : null; }, 1500);
  const t = o && await goneIn();
  check(!!o, `${where}: hidden, a quick move from the page out past the left edge: the peek comes out`);
  check(!o || (t !== null && t >= 300), `${where}: then, the pointer staying away, it slides away after the hold (${t} ms)`);
  await back(outside);
}
{
  await quickOut('floating');
  check(W(0, 0)[0] > 200, `floating, with room left of the window (${JSON.stringify(W(0, 0))})`);
  // A quick overshoot and back: held.
  let left = await leaveLeft();
  if (left) {
    await sleep(250);
    await move(left.outside, left.card, 6);
    await sleep(1500);
    check(isOut(await region()), 'floating: out of the window leftwards and back at once: the peek stays out');
    await back(left.card);
  } else check(false, 'floating: the peek comes out for the overshoot');
  // Away: held a moment, then it goes.
  left = await leaveLeft();
  const t = left && await goneIn();
  // The edge hold (700 ms) and the grace: far longer than the grace alone,
  // as the tiled case below has it. No slide counted in: under
  // --loafer-no-animations the peek goes at once (LOAF-328).
  check(t !== null && t >= 650,
        `floating: out of the window leftwards and away: held a moment, then it slides away (${t} ms)`);
  if (left) await back(left.outside);
}
// LOAF-422: out past the left edge and straight back. Floating, the card
// still out under the edge hold; where the pointer's first point back in
// lands decides it. Wayland's enter, dispatched to the window under the
// pointer, wasn't remembered as the window the pointer is over: the next
// move into another window sent the first no exit. In the margin (views'
// keeper strip) and then on the card, the keeper stayed hovered; on the card
// and then on the page, the card did, and the sidebar page never heard its
// mouseleave. Either held the peek out until the pointer crossed back.
{
  await sb.eval(`window.__pl = []; const de = document.documentElement;
    de.addEventListener('mouseenter', () => __pl.push('enter')); de.addEventListener('mouseleave', () => __pl.push('leave')), 1`);
  const at = (x, y) => say(`abs ${W(x, y)[0]} ${W(x, y)[1]}`, 8);
  // |entry|: window x's, one pointer event each, then on to the page in
  // 8 px steps. Null if the peek never came out for it.
  async function backIn(entry) {
    const y = 450;
    for (const x of [520, 340, 160, 40]) await at(x, y);
    await say(`abs ${Math.max(W(0, 0)[0] - 150, 5)} ${W(0, y)[1]}`, 8);
    await sleep(200);
    const card = await region();
    if (!isOut(card)) return null;
    await sb.eval('__pl = [], 1');
    const xs = entry(card);
    for (const x of xs) await at(x, y);
    for (let x = xs[xs.length - 1] + 8; x <= card.x + card.width + 200; x += 8) await at(x, y);
    const t = await goneIn(3500);
    // Held out: over the margin slowly and back to the page lets it go.
    if (t === null) {
      for (let x = 200; x >= hidden.x + 2; x -= 6) await at(x, y);
      for (let x = hidden.x + 2; x <= 700; x += 6) await at(x, y);
      await away();
    }
    return {t, page: await sb.eval('__pl')};
  }
  const margin = hidden.x + 5;
  let r = await backIn(c => [margin, c.x + 60]);
  check(r && r.t !== null, `floating: out past the left edge and back, its first point in the margin and the next on the card: the peek slides away (${JSON.stringify(r)})`);
  r = await backIn(c => [c.x + 40, c.x + c.width + 60]);
  check(r && r.t !== null && r.page.at(-1) === 'leave',
        `floating: and back with its first point on the card, the next on the page: it slides away, and the sidebar page hears the pointer leave (${JSON.stringify(r)})`);
  if (hidden.x >= 6) {
    r = await backIn(c => [hidden.x - 4, margin, c.x + 60]);
    check(r && r.t !== null, `floating: and back over the shadow, the margin and the card, as a slower hand: it slides away (${JSON.stringify(r)})`);
  } else {
    console.log(`  skip the shadow-first pass: no shadow room left of the hot zone (${hidden.x} px)`);
  }
  // And out: a flick from the page whose last point in the window is on the
  // hot zone where the card lands. The peek comes out under it, and
  // Wayland's leave, carrying no position, went to the card now there:
  // views never heard the pointer leave the hot zone, and it stayed out.
  // A moment on that point first, so the card is there before the leave,
  // as a sliding card sometimes was.
  const onEdge = ((out ? out.x : hidden.x + hidden.width - 1) + hidden.x + hidden.width) / 2;
  const y = 450;
  for (const x of [600, 450, 300, 150, onEdge]) await at(x, y);
  await sleep(60);
  const outside = [Math.max(W(0, 0)[0] - 150, 5), W(0, y)[1]];
  await say(`abs ${outside[0]} ${outside[1]}`, 8);
  const came = await until(async () => isOut(await region()), 1500);
  const t = came && await goneIn();
  check(!!came && t !== null, `floating: a flick out whose last point is on the hot zone under the card: the peek comes out and slides away (${t} ms)`);
  await back(outside);
}
{
  // Quick-tiled to the right half, as beside another app.
  const script = path.join(TMP, 'tile.js');
  fs.writeFileSync(script, 'workspace.slotWindowQuickTileRight();\n');
  const bus = {...process.env, DBUS_SESSION_BUS_ADDRESS: fs.readFileSync(BUS, 'utf8').trim()};
  execFileSync('qdbus6', ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.loadScript', script, 'loafer-tile'], {env: bus});
  execFileSync('qdbus6', ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.start'], {env: bus});
  await sleep(1500);
  await locate([1200, 500]);
  edge = W(hidden.x + 5, 400); onPage = W(500, 500);
  check(Math.abs(W(0, 0)[0] - 800) < 40, `tiled: the window is the right half (${JSON.stringify(W(0, 0))})`);
  await quickOut('tiled right');
  const left = await leaveLeft();
  const t = left && await goneIn();
  check(t !== null && t >= 650, `tiled right: out of the window leftwards off the card: held a moment, then it slides away (${t} ms)`);
  if (left) await back(left.outside);
}

// --- LOAF-422: flicks out, the card sliding --------------------------------------
// Out of the window at many speeds, with animations on. After the leave the
// card slides out under the pointer's last place, and aura synthesizes a
// move there to refresh hover -- on Wayland, with no window holding the
// pointer, at a point inside ours: it entered the hot zone after the pointer
// had gone, and the peek stayed out. 2 passes in 21 stuck, the same ones each
// run, and none with animations off. A browser of its own, floating.
sb.close();
await quitCleanly(child, LOG, check, 'peek with a real pointer', () => br.send('Browser.close'));
await launch('motion', []);
await open();
await locate([800, 500]);
edge = W(hidden.x + 5, 400); onPage = W(700, 500);
{
  const steps = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 25, 30, 40, 8, 9, 10, 11, 12];
  const outX = Math.max(W(0, 0)[0] - 150, 0);
  const stuck = [];
  for (const [i, n] of steps.entries()) {
    const k = i + 1, y = onPage[1] - 150 + (k * 37) % 300, from = [onPage[0] + (k * 7) % 30, y];
    await say(`abs ${from[0]} ${from[1]}`, 300);
    if (!await away()) await back([W(150, 0)[0], y]);
    for (let j = 1; j <= n; j++) await say(`abs ${Math.round(from[0] + (outX - from[0]) * j / n)} ${y}`, 8);
    // The edge hold, the grace and the slide, and some slack.
    if (await goneIn(3500) === null) {
      stuck.push(`${n} steps of ${Math.round((from[0] - outX) / n)} px at y ${y}`);
      await back([outX, y]);
    }
  }
  check(stuck.length === 0, `animations on: ${steps.length} flicks out past the left edge at many speeds, each slides away (${stuck.length ? 'stuck: ' + stuck.join('; ') : 'none stuck'})`);
}
pointer.stdin.end();
sb.close();
await quitCleanly(child, LOG, check, 'peek with a real pointer (animations on)', () => br.send('Browser.close'));
server.close();
stopKwin();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}  // KWin may still be writing
console.log(failures ? `\n${failures} check(s) failed` : '\nall peek pointer checks passed');
process.exit(failures ? 1 : 0);
