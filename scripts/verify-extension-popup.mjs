#!/usr/bin/env node
// Extension popups with rounded corners (LOAF-299).
//
// Chromium 155 makes an extension's popup square on purpose; Loafer rounds
// it as its other bubbles, and the extension's page is clipped to the
// corners. A test extension whose popup is a solid red page opens it with
// chrome.action.openPopup(); in the window dump the red area's middle of
// every edge is red, but a pixel just inside each corner is the window
// behind -- rounded, and clipped. On a dark and a light space. (Headless,
// the popup never learns its page's size and keeps Chromium's 25-pixel
// minimum, round there; square before the change.)
//
//   node scripts/verify-extension-popup.mjs <chrome binary> <port> [outdir]
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';

const [BIN, portArg, OUT] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-ext-popup-'));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const RED = [232, 69, 60];
const isRed = p => Math.abs(p[0] - RED[0]) < 24 && Math.abs(p[1] - RED[1]) < 24 && Math.abs(p[2] - RED[2]) < 24;

const ext = path.join(TMP, 'ext');
fs.mkdirSync(ext);
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Popup test', version: '1',
  action: {default_popup: 'popup.html'}, background: {service_worker: 'sw.js'}}));
fs.writeFileSync(path.join(ext, 'popup.html'),
  '<!doctype html><body style="margin:0;width:320px;height:240px;background:rgb(232,69,60)"></body>');
fs.writeFileSync(path.join(ext, 'sw.js'), 'self.openIt = () => { chrome.action.openPopup().catch(() => {}); return 1; };');

const cdp = url => {
  const ws = new WebSocket(url); let id = 0; const pend = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); });
  return {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => pend.delete(i) && r({}), 15000); ws.send(JSON.stringify({id: i, method, params})); })};
};
let child = null;
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
for (const sp of [{key: 'navy', color: '#1c314e'}, {key: 'yellow', color: '#f2d479'}]) {
  console.log(`>> the ${sp.key} space`);
  const profile = fs.mkdtempSync(path.join(TMP, `p-${sp.key}-`));
  const dump = fs.mkdtempSync(path.join(TMP, `d-${sp.key}-`));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true,
    favorites: [], next_id: 2, spaces: [{id: 1, name: 'Home', emoji: '', color: sp.color, text: 'auto', folders: [], pins: []}]}}}));
  const log = path.join(TMP, `chrome-${sp.key}.log`);
  child = spawn(BIN, ['--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1200,800', `--ozone-dump-file=${dump}`,
    `--load-extension=${ext}`, `--disable-extensions-except=${ext}`], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
  const list = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
  const sw = await until(async () => (await list()).find(t => t.type === 'service_worker' && /sw\.js$/.test(t.url)), 15000);
  check(!!sw, 'the test extension is running');
  if (!sw) process.exit(1);
  await sleep(1500);
  const w = cdp(sw.webSocketDebuggerUrl); await w.ready;
  await w.send('Runtime.evaluate', {expression: 'self.openIt()'});
  w.close();
  const popup = await until(async () => (await list()).find(t => /popup\.html/.test(t.url)), 8000);
  check(!!popup, 'its popup opened');
  // Its box in the window dump once it has its size: the red area, settled.
  let box = null;
  for (let i = 0; i < 20 && popup; i++) {
    await sleep(400);
    const files = fs.readdirSync(dump).filter(n => n.endsWith('.png')).map(n => ({n, t: fs.statSync(path.join(dump, n)).mtimeMs})).sort((a, b) => b.t - a.t);
    if (!files[0]) continue;
    const img = decodePng(fs.readFileSync(path.join(dump, files[0].n)));
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < img.height; y += 1) for (let x = 0; x < img.width; x += 1) {
      if (isRed(img.px(x, y))) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    if (x1 - x0 >= 20 && y1 - y0 >= 20) {
      box = {img, x0, y0, x1, y1};
      if (OUT) { fs.mkdirSync(OUT, {recursive: true}); fs.copyFileSync(path.join(dump, files[0].n), path.join(OUT, `popup-${sp.key}.png`)); }
      break;
    }
  }
  check(!!box, `the popup has its size in the window (${box ? `${box.x1 - box.x0 + 1}x${box.y1 - box.y0 + 1}` : 'not found'})`);
  if (box) {
    const {img, x0, y0, x1, y1} = box, mx = (x0 + x1) >> 1, my = (y0 + y1) >> 1;
    const edges = [img.px(mx, y0 + 1), img.px(mx, y1 - 1), img.px(x0 + 1, my), img.px(x1 - 1, my)];
    const corners = [img.px(x0 + 1, y0 + 1), img.px(x1 - 1, y0 + 1), img.px(x0 + 1, y1 - 1), img.px(x1 - 1, y1 - 1)];
    check(edges.every(isRed), `the middle of each edge is the popup's red`);
    check(corners.every(p => !isRed(p)), `each corner is rounded: the window shows there (${corners.map(p => p.join(',')).join(' ')})`);
  }
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready;
  await quitCleanly(child, log, check, sp.key, () => b.send('Browser.close'));
  child = null;
}
console.log(failures ? `\n${failures} extension-popup check(s) FAILED` : '\nall extension-popup checks passed');
process.exit(failures ? 1 : 0);
