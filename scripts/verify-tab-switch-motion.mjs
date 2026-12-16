#!/usr/bin/env node
// Switching tabs cross-fades the page (LOAF-344), read from the window's own
// dumps (--ozone-dump-file). Three pages of pure red, green and blue, so a
// pixel says what's in it: a blend of two is two channels part-way, the
// third at 0.
//
//   - slowed eight times (--loafer-motion-scale=8: 1.28 s), a click on
//     another tab's row shows frames that are a blend of the old page and
//     the new, the old one's share falling, then the new page alone;
//   - a new tab's first paint isn't faded: no frame between the page before
//     and the new one is a blend of them;
//   - a second switch mid-fade lets the first picture go: once the third
//     page shows, nothing of the first is in any frame, and the third alone
//     at the end;
//   - reduced motion (--force-prefers-reduced-motion) still fades: reduced,
//     not off;
//   - --loafer-no-animations, as the suite runs: no blend at all.
//
//   node scripts/verify-tab-switch-motion.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, three
// times, on throwaway profiles with one space.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex} from './lib/png.mjs';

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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-tab-switch-'));

// --- the pages: a whole page of one colour, with a word in its corner so it
// counts as drawn (a first "visually non-empty" paint), far from where the
// frames are read.
const COLOURS = {red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255]};
http.createServer((req, res) => {
  const name = req.url.slice(1);
  const c = COLOURS[name] || [255, 255, 255];
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><style>html,body{margin:0;height:100%;` +
          `background:rgb(${c.join(',')})}p{margin:4px;font:12px sans-serif}</style><p>${name}`);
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

let child = null, exited = false, LOG = '', DUMPS = '', br = null, sb = null;
async function launch(extra, name) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
                      spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));
  DUMPS = path.join(TMP, `${name}-dumps`);
  fs.mkdirSync(DUMPS);
  LOG = path.join(TMP, `${name}.log`);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1000,700', `--ozone-dump-file=${DUMPS}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!t) { check(false, 'the sidebar'); process.exit(1); }
  sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
  await until(() => sb.eval(`!!document.querySelector('.newtab')`));
  await sleep(800);
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function closeBrowser(label) {
  sb?.close();
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
}

// A new tab, in front, as a link opened in one is.
const open = name => br.send('Target.createTarget', {url: `${SITE}/${name}`});
// A tab's row in the sidebar, clicked: the switch a person makes.
const ROWS = '.today-list .tab:not(.pin-slot)';
const click = name => sb.eval(`(() => {
  const r = [...document.querySelectorAll(${JSON.stringify(ROWS)})]
      .find(r => r.querySelector('.t')?.textContent.trim() === ${JSON.stringify(name)});
  if (!r) return false;
  r.click();
  return true;
})()`);

// --- the window's frames -----------------------------------------------------
// The main window's dump: the widest file (menus and bubbles are windows of
// their own), found once a run. Frames are written as presented, each over
// the last; a read can catch one half-written, which doesn't decode.
let mainFile = null;
function findMain() {
  for (const f of fs.readdirSync(DUMPS).filter(f => f.endsWith('.png'))) {
    try {
      if (decodePng(fs.readFileSync(path.join(DUMPS, f))).width >= 900) return path.join(DUMPS, f);
    } catch {}
  }
  return null;
}
// Read in the page's card, clear of its corner's word, the loading line and
// the status bubble.
const at = img => img.px(Math.round(img.width * 0.72), Math.round(img.height * 0.6));
// The latest frame, decoded only when the file changed.
let cache = null;
function read() {
  if (!mainFile) mainFile = findMain();
  if (!mainFile) return null;
  try {
    const t = fs.statSync(mainFile).mtimeMs;
    if (cache?.file !== mainFile || cache.t !== t) {
      cache = {file: mainFile, t, p: at(decodePng(fs.readFileSync(mainFile)))};
    }
    return {t: cache.t, p: cache.p};
  } catch { return null; }
}
async function now(ms = 10000) {
  return until(() => read(), ms);
}
// Every new frame for |ms|, after |action| -- run once watching has begun.
async function watch(ms, action) {
  const frames = [];
  let last = (read() || {}).t || 0;
  const since = Date.now();
  let acted = null;
  while (Date.now() - since < ms) {
    if (!acted) acted = action();
    const d = read();
    if (d && d.t !== last) { last = d.t; frames.push({...d, at: Date.now() - since}); }
    await sleep(8);
  }
  await acted;
  return frames;
}

// What a pixel is: one colour alone, or a blend of two -- each part-way,
// adding up to about the whole, the third channel at 0.
const NAMES = ['red', 'green', 'blue'];
const pure = (p, name) => { const i = NAMES.indexOf(name); return p.every((v, j) => j === i ? v >= 240 : v <= 15); };
const blend = (p, a, b) => {
  const i = NAMES.indexOf(a), j = NAMES.indexOf(b), k = 3 - i - j;
  return p[i] >= 20 && p[i] <= 235 && p[j] >= 20 && p[j] <= 235 && p[k] <= 15 && Math.abs(p[i] + p[j] - 255) <= 30;
};
const show = frames => frames.map(f => hex(f.p)).join(' ');
async function settled(name, ms = 10000) {
  return until(async () => { const d = read(); return d && pure(d.p, name) ? d : null; }, ms);
}

// --- 1: slowed, with motion -----------------------------------------------------
console.log('>> slowed eight times (--loafer-motion-scale=8)');
await launch(['--loafer-motion-scale=8'], 'slow');
await open('red');
check(!!await settled('red'), `the red page is on screen (${hex((await now())?.p || [0, 0, 0])})`);
await sleep(1500);

// A new tab's first paint isn't faded.
{
  const frames = await watch(3000, () => open('green'));
  const mixed = frames.filter(f => blend(f.p, 'red', 'green'));
  check(frames.length > 0 && !mixed.length,
        `a new tab's first paint isn't faded: no frame a blend of red and green (${frames.length} frames: ${show(frames)})`);
  check(!!await settled('green'), 'the green page alone after it');
}
await sleep(1500);

// A switch: green fades out over red.
{
  const frames = await watch(3000, () => click('red'));
  const mixed = frames.filter(f => blend(f.p, 'red', 'green'));
  check(mixed.length >= 2, `mid-switch, frames are a blend of green and red (${mixed.length} of ${frames.length}: ${show(frames)})`);
  if (mixed.length >= 2) {
    check(mixed[0].p[1] > mixed[mixed.length - 1].p[1],
          `the old page's share falls (green ${mixed[0].p[1]} -> ${mixed[mixed.length - 1].p[1]})`);
  }
  check(!!await settled('red', 3000), `after it, the red page alone (${hex((await now())?.p || [0, 0, 0])})`);
}
await sleep(1000);
await open('blue');
check(!!await settled('blue'), 'the blue page, a new tab, on screen');
await sleep(1500);

// A second switch mid-fade: blue fading over green, then red chosen. The
// picture of blue goes at once; green, what was on screen, fades over red.
{
  const frames = await watch(3500, async () => {
    await click('green');
    await sleep(450);
    await click('red');
  });
  const before = frames.filter(f => blend(f.p, 'blue', 'green'));
  check(before.length >= 1, `the first switch was fading: blue over green (${show(frames)})`);
  const firstRed = frames.findIndex(f => f.p[0] >= 20);
  const after = firstRed < 0 ? [] : frames.slice(firstRed);
  const stale = after.filter(f => f.p[2] > 15);
  check(firstRed >= 0 && !stale.length,
        `once red shows, nothing of blue is in any frame (${stale.length} stale of ${after.length}: ${show(after)})`);
  check(after.some(f => blend(f.p, 'green', 'red')), 'green, what was on screen, fades over red');
  check(!!await settled('red', 3000), `the red page alone at the end (${hex((await now())?.p || [0, 0, 0])})`);
}
await closeBrowser('slowed');

// --- 2: reduced motion: still a fade --------------------------------------------
console.log('>> --force-prefers-reduced-motion');
mainFile = cache = null;
await launch(['--loafer-motion-scale=8', '--force-prefers-reduced-motion'], 'reduced');
await open('red');
await settled('red');
await open('green');
check(!!await settled('green'), 'red, then green, on screen');
await sleep(1500);
{
  const frames = await watch(3000, () => click('red'));
  const mixed = frames.filter(f => blend(f.p, 'red', 'green'));
  check(mixed.length >= 1, `reduced, not off: frames that are a blend (${mixed.length} of ${frames.length}: ${show(frames)})`);
  check(!!await settled('red', 3000), 'the red page alone after it');
}
await closeBrowser('reduced motion');

// --- 3: --loafer-no-animations, as the suite runs ----------------------------------
console.log('>> --loafer-no-animations');
mainFile = cache = null;
await launch(['--loafer-no-animations', '--loafer-motion-scale=8'], 'off');
await open('red');
await settled('red');
await open('green');
check(!!await settled('green'), 'red, then green, on screen');
await sleep(1500);
{
  const frames = await watch(2500, () => click('red'));
  const mixed = frames.filter(f => blend(f.p, 'red', 'green'));
  check(frames.length > 0 && !mixed.length, `no frame a blend: the switch is at once (${frames.length} frames: ${show(frames)})`);
  check(!!await settled('red', 3000), 'the red page alone');
}
await closeBrowser('no animations');

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
