#!/usr/bin/env node
// The autofill drop-down in the space's colours (LOAF-251): a datalist's
// options -- and with them saved addresses, cards and passwords -- are
// Chromium's autofill popup, whose card was Material's light surface under
// labels in the space's text colour -- white on white on a blue space. Now
// the card is the space's colour and its text the sidebar's.
//
// A page with an <input list=…>, clicked, opens the popup: its own window,
// so its own file in the headless window dumps. Its background is read at
// the card's edge, its text as the pixel standing out most from it. The
// browser then quits with the drop-down still open, cleanly (LOAF-254).
//
//   node scripts/verify-autofill-popup.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and +1 (the page). Three throwaway profiles, one
// space each:
//   1. mid blue #5b8def, "auto": white text;
//   2. light yellow #f2d479, "auto": dark text;
//   3. navy #1c314e, "auto": white text.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {decodePng, rgb, hex} from './lib/png.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const SITE = `http://127.0.0.1:${PAGE_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-autofill-popup-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>Datalist</title><body style="font:17px sans-serif;margin:40px">
    <input id=t list=l style="width:300px;font-size:17px" placeholder="Fruit">
    <datalist id=l><option>Apple<option>Banana<option>Cherry</datalist>`);
}).listen(PAGE_PORT, '127.0.0.1');

// --- The browser ---------------------------------------------------------------
let child = null, current = '', profile = '', dumpDir = '';
function newProfile(color, text) {
  profile = fs.mkdtempSync(path.join(TMP, 'profile-'));
  dumpDir = fs.mkdtempSync(path.join(TMP, 'dumps-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 2,
    spaces: [{id: 1, name: 'Home', emoji: '', color, text, folders: [], pins: []}]}}}));
}
async function launch(tag) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--disable-audio-output',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
    '--ozone-override-screen-size=1920,1200',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--ozone-dump-file=${dumpDir}`,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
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
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
async function openTab(url) {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  const targetId = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === targetId));
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  await until(() => c.eval(`document.readyState === 'complete' && !!document.getElementById('t')`));
  return c;
}

// --- The popup's colours -------------------------------------------------------
const lum = c => { const v = x => { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * v(c[0]) + 0.7152 * v(c[1]) + 0.0722 * v(c[2]); };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

// The newest small dump written since |since|: the popup's window.
function popupFrame(since) {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).filter(x => x.t > since).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    try { const img = decodePng(fs.readFileSync(path.join(dumpDir, f))); if (img.width < 600 && img.height > 40) return img; } catch {}
  }
  return null;
}
// The card's colour: the commonest in the dump, away from its rounded edge.
// Its text: the pixel that stands out most from it.
function colours(img) {
  const counts = new Map();
  for (let y = 8; y < img.height - 8; y++) for (let x = 8; x < img.width - 8; x++) {
    const k = hex(img.px(x, y)); counts.set(k, (counts.get(k) || 0) + 1);
  }
  const bg = rgb([...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  let text = bg, best = 1;
  for (let y = 8; y < img.height - 8; y++) for (let x = 8; x < img.width - 8; x++) {
    const c = img.px(x, y), k = contrast(c, bg);
    if (k > best) { best = k; text = c; }
  }
  return {bg, text, contrast: best};
}

const WHITE = [255, 255, 255], DARK = [0x0e, 0x16, 0x21];
const CASES = [
  ['mid blue', '#5b8def', WHITE, 'white'],
  ['light yellow', '#f2d479', DARK, 'dark'],
  ['navy', '#1c314e', WHITE, 'white'],
];
let n = 0;
for (const [name, color, want, wantName] of CASES) {
  console.log(`>> ${++n}. ${name}`);
  newProfile(color, 'auto');
  await launch(`space-${n}`);
  const tab = await openTab(SITE);
  await tab.send('Page.bringToFront');
  await sleep(1500);
  const box = await tab.eval(`(() => { const b = document.getElementById('t').getBoundingClientRect(); return [b.x + 20, b.y + b.height / 2]; })()`);
  const since = Date.now();
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent', {type, x: box[0], y: box[1], button: 'left', clickCount: 1});
  }
  const img = await until(async () => { await sleep(300); return popupFrame(since); }, 6000);
  check(!!img, `clicked, the datalist's drop-down opens${img ? ` (${img.width}x${img.height})` : ''}`);
  if (img) {
    await sleep(1000);
    const c = colours(popupFrame(since) || img);
    check(dist(c.bg, rgb(color)) <= 3, `its card is the space's colour (${hex(c.bg)}, the space ${color})`);
    check(dist(c.text, want) <= 24, `its options are ${wantName}, as the sidebar's text (${hex(c.text)})`);
    check(c.contrast >= 2.5, `and readable on it: ${c.contrast.toFixed(1)}:1 (it was 1.0:1, white on white)`);
  }
  // Quit with it still open: Chromium itself used to crash here, freeing the
  // browser widget under the popup (LOAF-254, gen-autofill-popup-quit.py);
  // quitCleanly() checks the exit.
  tab.close();
  await quit();
}

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
console.log(failures ? `\n${failures} autofill-popup check(s) failed` : '\nall autofill-popup checks passed');
process.exit(failures ? 1 : 0);
