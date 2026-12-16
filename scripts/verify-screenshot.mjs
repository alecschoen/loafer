// Screenshots of a page (LOAF-395): Ctrl+Shift+S and the command bar's
// "Screenshot" take the page as shown; "Full page screenshot" the whole of
// it, top to bottom. Each is copied to the clipboard and saved as a PNG in
// Downloads, listed in the downloads sheet, a toast saying so -- in a
// private window copied only.
//
// Its own browser, a local page of colour bands taller than the window:
//  - Ctrl+Shift+S: a PNG in Downloads the page's viewport in size, its
//    first band's colour, not the sidebar's or the margin's; the clipboard
//    holds an image of that size; the sheet lists the file; the toast says
//    "Screenshot saved and copied", over UI DevTools;
//  - the command bar's "Screenshot", the bar open over the page: the bar
//    isn't in the picture (the band's colour where the bar was);
//  - its "Full page screenshot": the page's whole height, the last band
//    at its bottom;
//  - over loafer://history the bar offers neither, and the key saves
//    nothing;
//  - a private window (a DevTools browser context, off the record): the key
//    saves nothing, and the clipboard has the picture, "Screenshot copied".
//
//   node scripts/verify-screenshot.mjs <chrome binary> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-shot-'));
const PROFILE = path.join(TMP, 'profile');
const DL = path.join(TMP, 'downloads');
fs.mkdirSync(DL);
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(150);
  }
  return false;
}

// Bands of 600 px, each its own colour; 4200 px in all.
const BANDS = ['#e0301e', '#1ea85a', '#2a5fd8', '#e8b417', '#8e3fc4', '#17b8c4', '#d8337a'];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>bands</title><style>body{margin:0}div{height:600px}</style>` +
          BANDS.map(c => `<div style="background:${c}"></div>`).join(''));
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true},
  savefile: {default_directory: DL},
  loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', '--disable-audio-output',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--ozone-override-screen-size=1920,1200',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  `--enable-ui-devtools=${UI_PORT}`, `${SITE}/bands`,
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => { ws.addEventListener('open', r); ws.addEventListener('error', r); setTimeout(r, 15000); }),
             close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sb = await attach(sbT);
const pageT = await until(async () => (await targets()).find(t => t.url === `${SITE}/bands`), 15000);
const page = await attach(pageT);
await until(() => page.eval(`document.readyState === 'complete'`));
await sleep(1500);

const files = () => fs.readdirSync(DL).filter(f => f.endsWith('.png'));
const newFile = async (before, prefix, ms = 10000) => until(() => files().find(f => !before.includes(f) && f.startsWith(prefix)), ms);
const key = async (c, modifiers, k, code, vk) => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
};
const CTRL = 2, SHIFT = 8;
const near = (px, want, d = 6) => want.every((c, i) => Math.abs(px[i] - c) <= d);
// The clipboard's image, read in |c|'s page: its size, or null.
async function clipboardImage(c) {
  await br.send('Browser.grantPermissions', {origin: SITE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']});
  await c.send('Emulation.setFocusEmulationEnabled', {enabled: true});
  return c.eval(`(async () => {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes('image/png')) {
          const b = await createImageBitmap(await item.getType('image/png'));
          return {w: b.width, h: b.height};
        }
      }
      return null; })().catch(e => 'error ' + e)`);
}
// The toast's text, over UI DevTools: the labels inside a ToastView.
async function toastText() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    const labels = [];
    const walk = (n, inToast) => {
      const a = n.attributes || []; const k = a.indexOf('class');
      const cls = k >= 0 ? a[k + 1] : '';
      const t = inToast || cls === 'ToastView';
      if (t && cls === 'Label') labels.push(n.nodeId);
      (n.children || []).forEach(c => walk(c, t));
    };
    if (doc) walk(doc, false);
    const texts = [];
    for (const id of labels) {
      const props = ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: id})).result?.matchedCSSRules || []).flatMap(m => m.rule.style.cssProperties);
      const t = props.find(p => p.name === 'Text')?.value;
      if (t) texts.push(t);
    }
    return texts.join(' | ');
  } finally { ui.close(); }
}
// The downloads sheet's rows: it draws them once it's open, so it's opened
// by its footer button and shut again.
async function sheetRows() {
  await sb.eval(`document.body.classList.contains('dl-open') || document.querySelector('#downloads').click(), 1`);
  const rows = await until(() => sb.eval(`(() => { const r = [...document.querySelectorAll('#dl-list .dl .dl-name')].map(e => e.textContent); return r.length ? r : null; })()`), 3000) || [];
  await sb.eval(`document.body.classList.contains('dl-open') && document.querySelector('#downloads').click(), 1`);
  await sleep(400);
  return rows;
}
// The bar over the page, open, with |text| typed: the rows it offers.
async function barWith(text) {
  await sb.eval(`document.querySelector('#urlopen').click(), 1`);
  const bar = await until(async () => {
    for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
      const c = await attach(t);
      if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
      c.close();
    }
    return null;
  }, 6000);
  if (!bar) return {bar: null, rows: []};
  const rows = await until(async () => {
    await bar.eval(`(() => { const i = document.getElementById('input'); if (i.value !== ${JSON.stringify(text)}) {
        i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', {bubbles: true})); } return 1; })()`);
    await sleep(300);
    const r = await bar.eval(`[...document.querySelectorAll('#results .match')].map(r => ({main: r.querySelector('.main').textContent, kind: r.querySelector('.kind').textContent}))`);
    return r && r.length ? r : null;
  }, 6000) || [];
  return {bar, rows};
}
const pickRow = (bar, title) => bar.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === ${JSON.stringify(title)});
    r?.click(); return !!r; })()`);

const vp = await page.eval(`({w: innerWidth, h: innerHeight, dpr: devicePixelRatio, full: document.documentElement.scrollHeight})`);

console.log('Ctrl+Shift+S: the page as shown, saved and copied');
{
  const before = files();
  await key(page, CTRL | SHIFT, 's', 'KeyS', 83);
  const f = await newFile(before, 'Screenshot 127.0.0.1');
  check(!!f, `a PNG in Downloads named for the site and the time (${f})`);
  if (f) {
    const img = decodePng(fs.readFileSync(path.join(DL, f)));
    check(img.width === Math.round(vp.w * vp.dpr) && img.height === Math.round(vp.h * vp.dpr),
          `the page's viewport in size (${img.width}x${img.height}; viewport ${vp.w}x${vp.h})`);
    const corners = [[2, 2], [img.width - 3, 2], [2, img.height - 3], [img.width - 3, img.height - 3]].map(([x, y]) => img.px(x, y));
    check(corners.slice(0, 2).every(p => near(p, rgb(BANDS[0]))),
          'the page alone: its first band to its top corners, no sidebar, margin or rounded corner');
  }
  const clip = await clipboardImage(page);
  check(!!clip && clip.w === Math.round(vp.w * vp.dpr), `the clipboard holds the picture (${JSON.stringify(clip)})`);
  const toast = await until(toastText, 4000);
  check(/Screenshot saved and copied/.test(toast || ''), `the toast says so (${toast})`);
  check(!!f && (await sheetRows()).includes(f), 'the downloads sheet lists the file');
}

console.log('the command bar');
{
  await page.eval(`window.scrollTo(0, 0), 1`);
  let {bar, rows} = await barWith('screenshot');
  check(rows.some(r => r.main === 'Screenshot' && r.kind === 'Ctrl+Shift+S') && rows.some(r => r.main === 'Full page screenshot'),
        `"screenshot" offers both, the first with its key (${JSON.stringify(rows.slice(0, 3))})`);
  let before = files();
  if (bar) { await pickRow(bar, 'Screenshot'); bar.close(); }
  const f = await newFile(before, 'Screenshot 127.0.0.1');
  if (f) {
    const img = decodePng(fs.readFileSync(path.join(DL, f)));
    // The bar sat 30% down the page, in the middle.
    check(near(img.px(Math.round(img.width / 2), Math.round(img.height * 0.3)), rgb(BANDS[0])),
          'taken from the bar: the bar isn\'t in it, the band where it was');
  } else {
    check(false, 'the bar\'s "Screenshot" saves one');
  }
  await sleep(800);
  ({bar, rows} = await barWith('full page'));
  before = files();
  if (bar) { await pickRow(bar, 'Full page screenshot'); bar.close(); }
  const g = await newFile(before, 'Full page screenshot 127.0.0.1', 15000);
  check(!!g, `"Full page screenshot" saves one (${g})`);
  if (g) {
    const img = decodePng(fs.readFileSync(path.join(DL, g)));
    check(Math.abs(img.height - Math.round(vp.full * vp.dpr)) <= 2 && near(img.px(10, img.height - 10), rgb(BANDS[BANDS.length - 1])),
          `the whole page, top to bottom: ${img.width}x${img.height} for a page ${vp.full} px tall, its last band at the bottom`);
  }
}

console.log('not on Loafer\'s own pages');
{
  const t = (await br.send('Target.createTarget', {url: 'chrome://loafer-history'})).result;
  await sleep(1500);
  const {bar, rows} = await barWith('screenshot');
  // Its own rows, not the search for what was typed.
  check(!rows.some(r => r.main === 'Screenshot' || r.main === 'Full page screenshot'),
        `over loafer://history the bar offers no screenshot (${rows.map(r => `${r.main} (${r.kind})`).join(', ')})`);
  bar?.close();
  await sleep(500);
  const hist = (await targets()).find(x => x.id === t?.targetId);
  const before = files();
  if (hist) {
    const h = await attach(hist);
    await key(h, CTRL | SHIFT, 's', 'KeyS', 83);
    h.close();
  }
  await sleep(2000);
  check(files().length === before.length, 'and Ctrl+Shift+S there saves nothing');
  if (t?.targetId) await br.send('Target.closeTarget', {targetId: t.targetId});
  await sleep(800);
}

console.log('a private window: copied only');
{
  const ctx = (await br.send('Target.createBrowserContext', {})).result?.browserContextId;
  const t = ctx && (await br.send('Target.createTarget', {url: `${SITE}/private`, browserContextId: ctx, newWindow: true})).result;
  const pt = t && await until(async () => (await targets()).find(x => x.id === t.targetId), 8000);
  const p = pt && await attach(pt);
  if (p) {
    await until(() => p.eval(`document.readyState === 'complete'`));
    await sleep(1000);
    // Something else on the clipboard first, so the picture there is this one.
    await br.send('Browser.grantPermissions', {origin: SITE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], browserContextId: ctx});
    await p.send('Emulation.setFocusEmulationEnabled', {enabled: true});
    await p.eval(`navigator.clipboard.writeText('before').then(() => 1)`);
    const before = files();
    await key(p, CTRL | SHIFT, 's', 'KeyS', 83);
    const toast = await until(async () => { const t = await toastText(); return /copied/.test(t) && t; }, 5000);
    check(/Screenshot copied/.test(toast || '') && !/saved/.test(toast || ''), `the toast says copied, not saved (${toast})`);
    await sleep(1000);
    check(files().length === before.length, 'nothing saved to Downloads');
    const clip = await clipboardImage(page);
    check(!!clip && clip.w > 100, `the clipboard has the picture (${JSON.stringify(clip)})`);
    p.close();
    await br.send('Target.disposeBrowserContext', {browserContextId: ctx});
  } else {
    check(false, 'a private window opens');
  }
}

await quitCleanly(child, LOG, check, 'screenshot', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} screenshot check(s) failed` : '\nall screenshot checks passed');
process.exit(failures ? 1 : 0);
