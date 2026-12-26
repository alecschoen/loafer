#!/usr/bin/env node
// The touchpad swipe back and forward (LOAF-345): the page slides with the
// fingers, a picture of the page it goes to underneath; past 40% of the
// page's width or flicked it completes, otherwise it springs back.
//
// Driven for real: headless with --enable-gpu-benchmarking,
// chrome.gpuBenchmarking.swipe(direction, px, cb, x, y, speed, fling, 2)
// sends the touchpad's phased wheel events and, as the fingers lift, its
// fling, through the same RenderWidgetHostViewAura path as Wayland's finger
// scrolls (CDP's Input.synthesizeScrollGesture sends no fling, so no swipe
// completes). 'right' is the fingers moving right: back.
//
//   - a short swipe springs back; a long one goes back, and forward; a
//     flick (short, a 3000 px/s fling) completes;
//   - mid-slide, in a window dump: the page moved right inside its card,
//     the previous page's picture beneath on the left, nothing past the
//     card's edge; mid spring-back (slowed with --loafer-motion-scale=4)
//     still moved;
//   - a page's picture shows what it showed (its black block), a pushState
//     entry the card in the page's background colour instead;
//   - back on a tab's first page opened from a link closes it, the opener's
//     picture beneath while it slides, and lands on the opener;
//   - a private window swipes with its pictures too, and nothing new on
//     disk in the profile holds one;
//   - --loafer-no-animations: it still navigates;
//   - --force-prefers-reduced-motion: no slide, the picture cross-fades
//     over the page where it is;
//   - --disable-features=LoaferShell: Chromium's own GestureNavSimple
//     still navigates.
//
//   node scripts/verify-swipe-nav.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, four
// times, silent, throwaway profiles. The real Wayland path (finger axis
// events, axis_stop, axis_relative_direction with natural scrolling on and
// off) is checked by hand on a touchpad.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex} from './lib/png.mjs';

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-swipe-'));
const LOG = path.join(TMP, 'chrome.log');

// --- the pages ------------------------------------------------------------------
// Solid pages, and "block" pages: a background colour with a black block
// over the middle of the page, so a picture (black there) and the card (the
// background colour all over) tell apart.
const RED = [0xcc, 0x33, 0x33], BLUE = [0x33, 0x55, 0xcc], GREEN = [0x2e, 0x9e, 0x5b], TEAL = [0x2a, 0x9d, 0x8f], BLACK = [0, 0, 0];
const css = c => `rgb(${c.join(',')})`;
http.createServer((req, res) => {
  const url = new URL(req.url, SITE);
  const name = url.pathname.slice(1) || 'root';
  const solid = {red: RED, blue: BLUE}[name];
  const block = {block: TEAL, opener: GREEN}[name];
  let body;
  if (solid) {
    body = `<body style="margin:0;height:100vh;background:${css(solid)}">`;
  } else if (block) {
    const link = name === 'opener'
        ? `<a id=go href="/blue?o" target="_blank" style="position:fixed;left:12px;top:12px;font-size:28px;color:#fff">open</a>` : '';
    body = `<body style="margin:0;height:100vh;background:${css(block)}"><div style="position:fixed;left:10%;right:10%;top:10%;bottom:10%;background:#000"></div>${link}`;
  } else {
    body = '<body>';
  }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title>${body}</body>`);
}).listen(PAGE_PORT, '127.0.0.1');

// --- the browser ----------------------------------------------------------------
let child = null, exited = false, PROFILE = '', DUMPS = '';
async function launch(extra, name, {shell = true} = {}) {
  PROFILE = path.join(TMP, name);
  DUMPS = path.join(TMP, `${name}-dumps`);
  fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
  fs.mkdirSync(DUMPS);
  fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 30, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b6b7a', folders: [], pins: []}]}}}));
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    ...(shell ? ['--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter']
              : ['--disable-features=OptimizationHints,MediaRouter,LoaferShell']),
    '--password-store=basic', '--enable-gpu-benchmarking', ...extra,
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
    `--ozone-dump-file=${DUMPS}`, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  await sleep(1500);
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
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
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const browser = async () => { const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready; return b; };
async function attachId(id) {
  const t = await until(async () => (await targets()).find(t => t.id === id));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
async function closeBrowser(label) {
  const b = await browser();
  await quitCleanly(child, LOG, check, label, () => b.send('Browser.close'));
}

// A tab of its own on |p|, attached.
async function openTab(b, p) {
  const id = (await b.send('Target.createTarget', {url: `${SITE}/${p}`})).result?.targetId;
  const c = id && await attachId(id);
  if (c) await until(() => c.eval(`document.readyState === 'complete' && location.pathname === '/${p}'`));
  return c;
}
async function go(c, p) {
  await c.send('Page.navigate', {url: `${SITE}/${p}`});
  await until(() => c.eval(`document.readyState === 'complete' && location.pathname + location.search === '/${p}'`));
  await sleep(600);  // the page left is read back as the navigation starts
}
const where = async c => { const h = (await c.send('Page.getNavigationHistory'))?.result; return h ? `${h.currentIndex}:${new URL(h.entries[h.currentIndex].url).pathname}` : '?'; };
const at = async (c, want, ms = 5000) => !!await until(async () => (await where(c)).endsWith(':/' + want), ms);
// The fingers moving |dir| by |px| at |speed| px/s, lifting with a fling of
// |fling| px/s (1: none to speak of). Resolves when sent, not when done: a
// page that navigates never calls back. A flick is the fingers' own speed as
// they lift, 1100 px/s or more (the fling start never reaches the overscroll
// controller: the fling controller takes it), so an ordinary swipe here goes
// at 700.
async function swipe(c, dir, px, {speed = 700, fling = 1} = {}) {
  const ok = await c.eval(`chrome.gpuBenchmarking.swipe(${JSON.stringify(dir)}, ${px}, () => {}, innerWidth / 2, innerHeight / 2, ${speed}, ${fling}, 2)`);
  return {ok, ms: px / speed * 1000};
}

// --- the window's frames --------------------------------------------------------
const dumpFiles = () => fs.readdirSync(DUMPS).filter(f => f.endsWith('.png'));
// One dump, read whole. The browser rewrites a window's file in place at every
// frame it draws, so a read mid-slide can find it cut short: read it again,
// until it's whole.
function readDump(f) {
  const end = Date.now() + 1000;
  do {
    try { return decodePng(fs.readFileSync(path.join(DUMPS, f))); } catch {}
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
  } while (Date.now() < end);
  return null;
}
// The newest dump of a browser window (popups and bubbles are narrower), of
// those |mine| takes: with two windows open, name the one meant. One that
// can't be read is null, never another window's picture in its place: that
// was the main window's page, taken for the private window's, on 1.1.1.
function frame(mine = () => true) {
  const files = dumpFiles().filter(mine)
      .map(f => ({f, t: fs.statSync(path.join(DUMPS, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    const img = readDump(f);
    if (!img) return null;
    if (img.width >= 1000) return img;
  }
  return null;
}
const near = (a, b, tol = 24) => diff(a, b) <= tol;
// The page's card: the run of |colour| across the frame's middle row, and
// down its middle column.
function card(img, colour) {
  const run = (len, get) => {
    let best = [0, -1], start = -1;
    for (let i = 0; i <= len; i++) {
      const on = i < len && near(get(i), colour);
      if (on && start < 0) start = i;
      if (!on && start >= 0) { if (i - start > best[1] - best[0]) best = [start, i - 1]; start = -1; }
    }
    return best;
  };
  const [l, r] = run(img.width, x => img.px(x, Math.floor(img.height / 2)));
  if (r - l < 300) return null;
  const [t, b] = run(img.height, y => img.px(Math.floor((l + r) / 2), y));
  return {l, r, t, b, w: r - l + 1, h: b - t + 1};
}
// Where, along row |y|, the colour stops being |left|-ish and turns
// |right|-ish, inside the card.
function seam(img, k, y, right) {
  for (let x = k.l; x <= k.r; x++) if (near(img.px(x, y), right)) return x - k.l;
  return -1;
}

// =============================================================================
console.log('>> the slide (--loafer-motion-scale=4)');
await launch(['--loafer-motion-scale=4'], 'slide');
let b = await browser();
let page = await openTab(b, 'red');
// Red on screen before it's left: its picture is read back as the next
// navigation starts. Loaded isn't drawn: on a Release build the tab often
// went on to blue before red's first frame, and its picture was white,
// as what was on screen (4 runs in 5 on 156's Release and 0.7.0's,
// never on Dev, which is slower).
await until(() => { const i = frame(); return i && card(i, RED); });
await go(page, 'blue');
const W = await page.eval('innerWidth');
const SHORT = Math.round(0.15 * W + 60), LONG = Math.round(0.4 * W + 60 + 160), MID = Math.round(0.3 * W + 60);
let img = await until(() => { const i = frame(); return i && card(i, BLUE) ? i : null; });
const K = img && card(img, BLUE);
check(!!K, `the card found in a window dump (${K && `${K.l}..${K.r} x ${K.t}..${K.b}`}; page ${W} wide)`);
const midY = K ? Math.floor((K.t + K.b) / 2) : 0, upperY = K ? Math.floor(K.t + K.h * 0.3) : 0;

// A short swipe springs back.
let s = await swipe(page, 'right', SHORT);
await sleep(s.ms + 1500);
check(s.ok && await at(page, 'blue', 500), `a short swipe (${SHORT} px) springs back: still on blue (${await where(page)})`);

// Mid-slide: a slow drag, caught half way.
s = await swipe(page, 'right', MID, {speed: 150});
await sleep(s.ms * 0.6);
img = frame();
if (K && img) {
  const left = img.px(K.l + 8, midY), right = img.px(K.r - 8, midY), out = img.px(K.r + 4, midY);
  const x = seam(img, K, midY, BLUE);
  check(near(left, RED), `mid-slide, the previous page's picture on the card's left (${hex(left)})`);
  check(near(right, BLUE), `the page on its right (${hex(right)})`);
  check(x > 60 && x < K.w - 60, `moved with the fingers: the page's edge ${x} px in`);
  check(!near(out, BLUE), `nothing of it past the card's edge (${hex(out)})`);
} else check(false, 'a window dump mid-slide');
await sleep(s.ms * 0.4 + 1500);
check(await at(page, 'blue', 500), `let go short of 40%: springs back, still on blue (${await where(page)})`);
img = frame();
check(img && K && near(img.px(K.l + 8, midY), BLUE), `and the page is back in place (${img && K && hex(img.px(K.l + 8, midY))})`);

// Mid spring-back, slowed four times: 800 ms. Quick, but short of a flick.
s = await swipe(page, 'right', MID, {speed: 900});
await sleep(s.ms + 150);
img = frame();
const back = img && K ? seam(img, K, midY, BLUE) : -1;
check(back > 30, `springing back, slowed: still ${back} px out a moment after the fingers lift`);
await sleep(1500);

// A long one goes back, and forward.
s = await swipe(page, 'right', LONG);
check(await at(page, 'red', s.ms + 4000), `a long swipe (${LONG} px) goes back: red (${await where(page)})`);
await sleep(1500);
img = frame();
check(img && K && near(img.px(K.l + 8, midY), RED) && near(img.px(K.r - 8, midY), RED),
      `the slide gone, the new page whole (${img && K && hex(img.px(K.r - 8, midY))})`);
s = await swipe(page, 'left', LONG);
check(await at(page, 'blue', s.ms + 4000), `and the other way, forward: blue (${await where(page)})`);
await sleep(1500);

// A flick: a short swipe, fast, lifted moving.
s = await swipe(page, 'right', SHORT, {speed: 3000, fling: 3000});
check(await at(page, 'red', s.ms + 4000), `a flick (${SHORT} px, 3000 px/s) completes: red (${await where(page)})`);
await sleep(1500);

// Pictures and cards: a page's picture shows its black block; a pushState
// entry gets the card, the page's teal all over.
await go(page, 'block');
await go(page, 'blue');
s = await swipe(page, 'right', MID, {speed: 150});
await sleep(s.ms * 0.6);
img = frame();
// 12% in: the black block there in the picture (trailing 30% behind), the
// background colour on the card, the page's own block if nothing moved.
const blockX = K ? K.l + Math.round(K.w * 0.12) : 0;
let px = img && K ? img.px(blockX, upperY) : null;
check(px && near(px, BLACK, 40), `under the slide, the page's picture: its black block (${px && hex(px)})`);
await sleep(s.ms * 0.4 + 1500);
s = await swipe(page, 'right', LONG);
check(await at(page, 'block', s.ms + 4000), `back on it (${await where(page)})`);
await sleep(1500);
// Two pushState entries: back from the second goes to the first, a
// pushState entry that was never read back (the earlier /block entry has
// its picture from when the page was left).
await page.eval(`history.pushState({}, '', '/block?2'), history.pushState({}, '', '/block?3'), true`);
await sleep(300);
s = await swipe(page, 'right', MID, {speed: 150});
await sleep(s.ms * 0.6);
img = frame();
px = img && K ? img.px(blockX, upperY) : null;
check(px && near(px, TEAL, 30), `a pushState entry: the card, in the page's colour (${px && hex(px)})`);
await sleep(s.ms * 0.4 + 1500);

// Back to the opener: B, opened by a link on A, closes on its first page.
{
  const opener = await openTab(b, 'opener');
  const before = new Set((await targets()).map(t => t.id));
  await until(() => opener.eval(`!!document.getElementById('go')`));
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await opener.send('Input.dispatchMouseEvent', {type, x: 30, y: 28, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
  const bt = await until(async () => (await targets()).find(t => !before.has(t.id) && t.url === `${SITE}/blue?o`));
  check(!!bt, 'a link opens B in a new tab');
  const bp = bt && await attachId(bt.id);
  if (bp) {
    await until(() => bp.eval(`document.readyState === 'complete' && document.visibilityState === 'visible'`));
    await sleep(800);
    s = await swipe(bp, 'right', MID, {speed: 150});
    await sleep(s.ms * 0.6);
    img = frame();
    px = img && K ? img.px(blockX, upperY) : null;
    check(px && near(px, BLACK, 40), `under B's slide, the opener's picture (its black block: ${px && hex(px)})`);
    await sleep(s.ms * 0.4 + 1500);
    check((await targets()).some(t => t.id === bt.id), 'let go short: B stays');
    s = await swipe(bp, 'right', LONG);
    const gone = await until(async () => !(await targets()).some(t => t.id === bt.id), s.ms + 5000);
    check(!!gone, 'a long swipe back on its first page closes B');
    check(!!await until(() => opener.eval(`document.visibilityState === 'visible'`)), 'and the opener is on screen');
  }
}

// A private window: pictures in memory only.
{
  const files = dir => {
    const out = new Map();
    const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile()) out.set(p, fs.statSync(p).size);
    } };
    walk(dir);
    return out;
  };
  const known = new Set((await targets()).map(t => t.id));
  // The main window stays open beside it: only dumps that come from here on
  // are the private window's.
  const dumpsBefore = new Set(dumpFiles());
  const privateDump = f => !dumpsBefore.has(f);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN', windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  }
  const pt = await until(async () => (await targets()).find(t => !known.has(t.id) && t.type === 'page' && t.url.startsWith('about:blank')), 10000);
  check(!!pt, 'Ctrl+Shift+N opens a private window');
  const priv = pt && await attachId(pt.id);
  if (priv) {
    const before = files(PROFILE);
    await go(priv, 'red');
    await go(priv, 'blue');
    // The private window's card, before anything moves.
    const k = await until(() => { const i = frame(privateDump); return i && card(i, BLUE); });
    s = await swipe(priv, 'right', MID, {speed: 150});
    await sleep(s.ms * 0.6);
    img = frame(privateDump);
    const l = img && k ? img.px(k.l + 8, Math.floor((k.t + k.b) / 2)) : null;
    check(l && near(l, RED), `in the private window, the previous page's picture under the slide (${l && hex(l)})`);
    await sleep(s.ms * 0.4 + 1500);
    s = await swipe(priv, 'right', LONG);
    check(await at(priv, 'red', s.ms + 4000), `and a long swipe goes back there (${await where(priv)})`);
    await sleep(1500);
    const after = files(PROFILE);
    const added = [...after.keys()].filter(f => !before.has(f));
    const images = added.filter(f => {
      try {
        const fd = fs.openSync(f, 'r'), buf = Buffer.alloc(12); fs.readSync(fd, buf, 0, 12, 0); fs.closeSync(fd);
        return buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) || buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
               (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') || /\.(png|jpe?g|webp)$/i.test(f);
      } catch { return false; }
    });
    check(images.length === 0, `nothing new on disk holds a picture (${added.length} new file(s)${added.length ? ': ' + added.map(f => path.relative(PROFILE, f)).slice(0, 6).join(', ') : ''})`);
  }
}
await closeBrowser('the slide');

// =============================================================================
console.log('>> --loafer-no-animations');
await launch(['--loafer-no-animations'], 'still');
b = await browser();
page = await openTab(b, 'red');
await go(page, 'blue');
s = await swipe(page, 'right', LONG);
check(await at(page, 'red', s.ms + 4000), `a long swipe goes back, nothing drawn (${await where(page)})`);
s = await swipe(page, 'right', SHORT);
await sleep(s.ms + 800);
s = await swipe(page, 'left', SHORT);
await sleep(s.ms + 800);
check(await at(page, 'red', 300), `a short one either way does nothing (${await where(page)})`);
await closeBrowser('no animations');

// =============================================================================
console.log('>> --force-prefers-reduced-motion');
await launch(['--force-prefers-reduced-motion'], 'reduced');
b = await browser();
page = await openTab(b, 'red');
await go(page, 'blue');
img = await until(() => { const i = frame(); return i && card(i, BLUE) ? i : null; });
const KR = img && card(img, BLUE);
s = await swipe(page, 'right', MID, {speed: 150});
await sleep(s.ms * 0.6);
img = frame();
if (KR && img) {
  const y = Math.floor((KR.t + KR.b) / 2);
  const l = img.px(KR.l + 8, y), r = img.px(KR.r - 8, y), m = img.px(Math.floor((KR.l + KR.r) / 2), y);
  check(diff(l, r) <= 12 && diff(l, m) <= 12, `no slide: the card one colour across (${hex(l)} ${hex(m)} ${hex(r)})`);
  check(!near(l, BLUE, 30) && !near(l, RED, 30), `the picture part faded in over the page (${hex(l)}, between ${hex(BLUE)} and ${hex(RED)})`);
} else check(false, `a window dump mid-swipe (${KR ? 'none came mid-swipe' : 'none showed the blue page before it, in 4 s'})`);
await sleep(s.ms * 0.4 + 1200);
check(await at(page, 'blue', 300), `let go short: stays (${await where(page)})`);
s = await swipe(page, 'right', LONG);
check(await at(page, 'red', s.ms + 4000), `a long swipe goes back (${await where(page)})`);
await closeBrowser('reduced motion');

// =============================================================================
console.log('>> --disable-features=LoaferShell');
await launch(['--loafer-no-animations'], 'chromium', {shell: false});
b = await browser();
page = await openTab(b, 'red');
await go(page, 'blue');
s = await swipe(page, 'right', Math.max(LONG, 700));
check(await at(page, 'red', s.ms + 4000), `GestureNavSimple still goes back (${await where(page)})`);
await closeBrowser('Loafer shell off');

if (failures) console.log(`(dumps and log kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} swipe check(s) FAILED` : '\nall swipe checks passed');
process.exit(failures ? 1 : 0);
