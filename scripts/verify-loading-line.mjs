#!/usr/bin/env node
// The page's loading line (LOAF-278), read from the window's own dumps
// (--ozone-dump-file): while the page on screen loads, a pill 40% of the
// top margin's height in its middle, centred on the page's card, that pops
// in from its middle to 15% of the card's width, in the empty window's shade
// of the space (the space's colour 25% of the way to white), its glint
// moving along it; shrinking back into its middle and gone once the page has
// loaded; never shown for a page that loads at once; a page that sends you
// on to another as it finishes keeps its line on screen through the hop;
// in F11, just inside the page's top edge.
//
// With --reduced, under --force-prefers-reduced-motion (LOAF-328): the
// whole line from its first frame, no glint moving, gone once loaded.
//
// The line waits 150 ms, which is why a page that loads at once never shows
// it.
//
//   node scripts/verify-loading-line.mjs <chrome binary> <port> [--reduced]
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, on a
// throwaway profile with one blue space. The server holds /slow/* open until
// released.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';

const [BIN, portArg, mode] = process.argv.slice(2);
const REDUCED = mode === '--reduced';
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-loading-line-'));
const DUMPS = path.join(TMP, 'dumps');
fs.mkdirSync(DUMPS);
const SPACE = '#5b8def';
// The empty window's shade: kLoaferEmptyPageLighten, 25% of the way to white.
const EMPTY = rgb(SPACE).map(v => Math.round(v * 0.75 + 255 * 0.25));

// --- the pages: /fast/<n> at once; /slow/<n> sends its start, then holds the
// rest until released (or 60 s pass). White, so the card is easy to find.
const held = new Map();
http.createServer((req, res) => {
  const [, kind, name] = req.url.split('/');
  res.writeHead(200, {'content-type': 'text/html'});
  const head = `<!doctype html><title>${name}</title><style>html{background:#fff}</style><p>${name}`;
  if (kind !== 'slow') { res.end(head); return; }
  res.write(head + ', loading');
  let done = false;
  const finish = (tail = '') => { if (!done) { done = true; res.end('<p>done' + tail); } };
  held.set(name, finish);
  setTimeout(finish, 60000);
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

const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
  loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
                    spaces: [{id: 1, name: 'Home', emoji: '', color: SPACE, folders: [], pins: []}]}}}));
const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
  `--ozone-dump-file=${DUMPS}`, ...(REDUCED ? ['--force-prefers-reduced-motion'] : []),
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await sleep(1500);
const open = async p => {
  const {result} = await br.send('Target.createTarget', {url: `${SITE}/${p}`});
  return result?.targetId;
};

// --- the window's frames ---------------------------------------------------
// The main window's dump: the widest (menus and bubbles are windows of their
// own). Frames are written as presented; a read can catch one half-written.
function mainDump() {
  const files = fs.readdirSync(DUMPS).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(DUMPS, f)).mtimeMs}));
  for (const {f} of files.sort((a, b) => b.t - a.t)) {
    try {
      const img = decodePng(fs.readFileSync(path.join(DUMPS, f)));
      if (img.width >= 1000) return {img, f, t: fs.statSync(path.join(DUMPS, f)).mtimeMs};
    } catch {}
  }
  return null;
}
async function frame() {
  for (let i = 0; i < 20; i++) { const d = mainDump(); if (d) return d.img; await sleep(200); }
  throw new Error(`no window dump in ${DUMPS}`);
}
// The headless platform presents a frame only when something in the window
// draws (LOAF-130): the sidebar draws a faint tint for a moment first.
async function drawn() {
  await sb.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
  await sleep(250);
  await sb.eval(`document.body.style.backgroundColor = ''; true`);
  await sleep(900);
}
const near = (a, b, tol = 10) => diff(a, b) <= tol;

// The page's card in a frame: the white area right of the sidebar, found
// from the window's right side, clear of the line.
function card(img) {
  const x = img.width - 60;
  let top = -1;
  for (let y = 0; y < img.height / 2; y++) if (near(img.px(x, y), [255, 255, 255], 6)) { top = y; break; }
  if (top < 0) return null;
  const y = top + 30;
  let right = x, left = x;
  while (right + 1 < img.width && near(img.px(right + 1, y), [255, 255, 255], 6)) right++;
  while (left - 1 >= 0 && near(img.px(left - 1, y), [255, 255, 255], 6)) left--;
  return {top, left, right, width: right - left + 1};
}
// What isn't |bg| between rows y0 and y1, over the card's width: the line.
function marks(img, c, y0, y1, bg) {
  const px = [];
  for (let y = Math.max(0, y0); y < y1; y++) {
    for (let x = c.left + 8; x <= c.right - 8; x++) {
      const p = img.px(x, y);
      if (!near(p, bg, 6)) px.push({x, y, p});
    }
  }
  if (!px.length) return null;
  const xs = px.map(m => m.x), ys = px.map(m => m.y);
  return {px, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys)};
}

// ---------------------------------------------------------------------------
console.log('>> 1. a page that loads at once: no line');
await open('fast/first');
await sleep(1500);
await drawn();
let img = await frame();
const c = card(img);
check(!!c && c.top > 4 && c.width > 600, `the page's card found (${JSON.stringify(c)})`);
if (!c) process.exit(1);
const margin = img.px(c.right - 20, Math.floor(c.top / 2));
check(near(margin, rgb(SPACE), 8), `the top margin is the space's colour (${hex(margin)})`);
check(!marks(img, c, 1, c.top, margin), 'nothing in the margin after it loaded');
// A fast one: every frame for a second after it opens.
{
  const since = Date.now();
  await open('fast/second');
  let seen = 0, frames = 0, lastT = 0;
  while (Date.now() - since < 1000) {
    const d = mainDump();
    if (d && d.t !== lastT && d.t >= since) {
      lastT = d.t; frames++;
      if (marks(d.img, c, 1, c.top, margin)) seen++;
    }
    await sleep(8);
  }
  check(seen === 0, `a page that loads at once never shows it (${frames} frames read)`);
}

// Every new frame of the main window for |ms|: the line found in each.
async function watch(ms) {
  const since = Date.now(), seen = [];
  let lastT = 0;
  while (Date.now() - since < ms) {
    const d = mainDump();
    if (d && d.t !== lastT && d.t >= since) {
      lastT = d.t;
      seen.push(marks(d.img, c, 1, c.top, margin));
    }
    await sleep(6);
  }
  return seen;
}
const FULL = Math.round(c.width * 0.15);
const widthOf = mm => mm.right - mm.left + 1;
const midOf = mm => (mm.left + mm.right) / 2;
const cardMid = (c.left + c.right) / 2;

if (REDUCED) {
  console.log('>> reduced motion: a slow page');
  await open('slow/a');
  const seen = (await watch(900)).filter(Boolean);
  check(seen.length > 0 && seen.every(mm => Math.abs(widthOf(mm) - FULL) <= 2),
        `the whole line from its first frame, no pop (${seen.map(widthOf).join(' ')} px; full ${FULL})`);
  const m1 = marks(await frame(), c, 1, c.top, margin);
  await sleep(350);
  await drawn();
  const m2 = marks(await frame(), c, 1, c.top, margin);
  const sig = mm => mm ? mm.px.filter(x => !near(x.p, EMPTY, 8)).map(x => x.x).join(',') : '';
  check(!!m1 && !!m2 && sig(m1) === sig(m2),
        'no glint moving along it: the line in its one shade');
  held.get('a')?.();
  await sleep(900);
  await drawn();
  check(!marks(await frame(), c, 1, c.top, margin), 'gone once the page has loaded');
  await quitCleanly(child, log, check, 'loading line, reduced', () => br.send('Browser.close'));
  console.log(failures ? `\n${failures} loading line check(s) failed` : '\nall loading line checks passed');
  process.exit(failures ? 1 : 0);
}

console.log('>> 2. a slow page: the line in the middle of the margin');
await open('slow/a');
// It pops in: frames where it's part of the way out, centred.
{
  const seen = (await watch(900)).filter(Boolean);
  const part = seen.filter(mm => widthOf(mm) < FULL * 0.85);
  check(part.length > 0 && part.every(mm => Math.abs(midOf(mm) - cardMid) <= 3),
        `it pops in from the middle (${seen.map(widthOf).join(' ')} px; full ${FULL})`);
}
img = await frame();
const m = marks(img, c, 1, c.top, margin);
check(!!m, 'a line in the top margin while it loads');
if (m) {
  const h = m.bottom - m.top + 1, mid = (m.top + m.bottom + 1) / 2;
  const want = Math.max(2, Math.round(c.top * 0.4));
  check(h === want, `40% of the ${c.top} px margin: ${want} px tall (${h}: rows ${m.top}-${m.bottom})`);
  check(Math.abs(mid - c.top / 2) <= 1, `centred in the margin (its middle ${mid}, the margin's ${c.top / 2})`);
  check(Math.abs(midOf(m) - cardMid) <= 1, `centred on the card (${midOf(m)} vs ${cardMid})`);
  check(Math.abs(widthOf(m) - FULL) <= 2, `then held at 15% of the card (${widthOf(m)} of ${FULL})`);
  const colours = [...new Set(m.px.map(x => hex(x.p)))];
  check(m.px.some(x => near(x.p, EMPTY, 8)), `in the empty window's shade, ${hex(EMPTY)} (${colours.slice(0, 6).join(' ')})`);
  // Its rounded ends blend into the margin; nothing is darker than that.
  check(m.px.every(x => x.p.every((v, i) => v >= rgb(SPACE)[i] - 4)),
        'nothing darker than the space: the glint is lighter, the ends blend into the margin');
  // The glint moves: the line's colours, a moment apart.
  await sleep(350);
  const m2 = marks(await frame(), c, 1, c.top, margin);
  const sig = mm => mm ? mm.px.filter(x => !near(x.p, EMPTY, 8)).map(x => x.x).join(',') : '';
  check(!!m2 && sig(m) !== sig(m2), 'its glint moves along it');
}
held.get('a')?.();
// It shrinks back into the middle as it fades (after the stop's grace).
{
  const seen = (await watch(900)).filter(Boolean);
  const part = seen.filter(mm => widthOf(mm) < FULL * 0.85);
  check(part.length > 0 && part.every(mm => Math.abs(midOf(mm) - cardMid) <= 3),
        `done, it shrinks into the middle (${seen.map(widthOf).join(' ')} px)`);
}
await sleep(300);
await drawn();
check(!marks(await frame(), c, 1, c.top, margin), 'gone once the page has loaded');

console.log('>> 3. a page that sends you on as it finishes: the line stays through the hop');
{
  await open('slow/hop');
  await sleep(900);
  check(!!marks(await frame(), c, 1, c.top, margin), 'the line shows on the first page');
  // Released with a script that goes on to the next page at once.
  const since = Date.now();
  held.get('hop')?.(`<script>location.replace('/slow/after-hop')</script>`);
  let frames = 0, gaps = 0, lastT = 0;
  while (Date.now() - since < 900) {
    const d = mainDump();
    if (d && d.t !== lastT && d.t >= since) {
      lastT = d.t; frames++;
      if (!marks(d.img, c, 1, c.top, margin)) gaps++;
    }
    await sleep(8);
  }
  check(frames > 5 && gaps === 0, `no frame without it through the hop (${gaps} of ${frames} frames without)`);
  held.get('after-hop')?.();
  await sleep(1200);
}

console.log('>> 4. F11: just inside the page\'s top edge');
{
  // The tab in front: the last one opened.
  const t = (await targets()).find(x => x.type === 'page' && x.url === `${SITE}/slow/after-hop`);
  const pg = cdp(t.webSocketDebuggerUrl); await pg.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await pg.send('Input.dispatchKeyEvent', {type, key: 'F11', code: 'F11', windowsVirtualKeyCode: 122, nativeVirtualKeyCode: 122});
  }
  pg.close();
  await sleep(1500);
  await open('slow/b');
  await sleep(900);
  img = await frame();
  // The card fills the screen's height; the sidebar may still be beside it.
  const fc = card(img);
  check(!!fc && fc.top === 0, `F11: the page's card reaches the screen's top (${JSON.stringify(fc)})`);
  const top = fc && marks(img, fc, 0, 8, [255, 255, 255]);
  check(!!top && top.top >= 1 && top.bottom <= 6 && top.px.some(x => near(x.p, EMPTY, 8)),
        `the line just inside the page's top edge, rows ${top?.top}-${top?.bottom}, in ${hex(EMPTY)}`);
  held.get('b')?.();
  await sleep(1200);
  await drawn();
  img = await frame();
  check(!!fc && !marks(img, fc, 0, 8, [255, 255, 255]), 'and gone once loaded');
}

await quitCleanly(child, log, check, 'loading line', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} loading line check(s) failed` : '\nall loading line checks passed');
if (failures) console.log(`(dumps and log kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
