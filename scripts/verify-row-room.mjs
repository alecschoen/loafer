#!/usr/bin/env node
// A row's text gets the room its hidden buttons held (LOAF-227, option B).
// A tab's or open pin's sound and buttons, and a download's buttons, float
// over the end of the text; the text has the row's whole width and fades out
// beneath what shows, with nothing reserved for what doesn't. A folder's
// New subfolder and Delete too (LOAF-501): its name reaches the row's edge
// at rest, an ellipsis there if it's longer; hovered, both buttons over its
// end and the fade over exactly them; armed, the red cross alone at rest.
// Pressed with the real pointer, + starts naming a subfolder and the cross
// deletes, a second press for a folder with pins in it.
//
// At rest a title reaches the row's right edge, and a title that fits there
// -- but not with a button's room kept back -- shows whole. In every state
// the fade covers exactly what shows: the cluster's width is the row's
// --fade (none at rest, the close button on the active row, Pin and close
// on hover, the sound cell while it plays (keeping Pin's and close's room
// beside it, so it never moves), an open pin's one button, a split
// half's close on its own hover only, a download's buttons). On hover the
// buttons work: a tab's close closes it, a download's Remove from the list
// takes its row off. Pressed with the real pointer, as a person does; "Show
// in folder" is never pressed, it would open a file manager.
//
//   node scripts/verify-row-room.mjs <chrome binary> <port> [shots dir]
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser, silent
// (--disable-audio-output); with a shots dir, crops of rows at rest and
// hovered, from window dumps.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {decodePng} from './lib/png.mjs';
import {crop, encodePng, fromPng} from './lib/png-write.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-rowroom-'));
const PROFILE = path.join(TMP, 'profile'), DL = path.join(TMP, 'downloads'), DUMP = path.join(TMP, 'dump');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.mkdirSync(DL); fs.mkdirSync(DUMP);

// --- the pages: /page/<title>; /music, a looping tone it plays itself (a WAV
// made in the page); /file/<name>, a small download.
const MUSIC = `<!doctype html><title>Music that plays</title><body><script>
  const rate = 8000, n = rate * 20, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 8) * 6000, true);
  window.media = new Audio(URL.createObjectURL(new Blob([b], {type: 'audio/wav'})));
  media.loop = true; document.body.append(media);
</script>`;
http.createServer((req, res) => {
  const [, kind, ...rest] = req.url.split('/');
  const arg = decodeURIComponent(rest.join('/'));
  if (kind === 'music') { res.writeHead(200, {'content-type': 'text/html'}); res.end(MUSIC); return; }
  if (kind === 'file') {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${arg}"`});
    res.end(Buffer.alloc(4096, 1)); return;
  }
  res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
  res.end(`<!doctype html><meta charset=utf-8><title>${arg.replace(/</g, '&lt;')}</title><p>${arg.replace(/</g, '&lt;')}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true},
  savefile: {default_directory: DL},
  loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [], spaces: [
    {id: 1, name: 'Home', emoji: '', color: '#5b8def',
     folders: [{id: 21, name: 'Device Management', parent: 0, color: '', collapsed: false, pos: 1},
               {id: 22, name: 'A folder whose name runs well past the end of its row', parent: 0, color: '', collapsed: false, pos: 2}],
     pins: [{id: 10, url: `${SITE}/page/A pinned page with a rather long name`, title: 'A pinned page with a rather long name', name: '', folder: 0, pos: 0},
            {id: 11, url: `${SITE}/page/In the long folder`, title: 'In the long folder', name: '', folder: 22, pos: 0}]}]}}}));

// --- the browser ---------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--ozone-override-screen-size=1920,1200', `--ozone-dump-file=${DUMP}`,
  '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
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
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await sleep(1500);
const open = async p => { await br.send('Target.createTarget', {url: `${SITE}/${p}`}); };
const pageAt = async p => { const t = (await targets()).find(t => t.type === 'page' && t.url.startsWith(`${SITE}/${p}`)); if (!t) return null; const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; };

// The row whose title is |title|, its title's and cluster's measures.
const ROW = title => `[...document.querySelectorAll('.tab:not(.split-pill)')].find(r => r.querySelector('.t')?.textContent.trim() === ${JSON.stringify(title)})`;
const measure = title => sb.eval(`(() => { const r = ${ROW(title)}; if (!r) return null;
    const t = r.querySelector('.t'), a = r.querySelector('.acts'), rb = r.getBoundingClientRect(), tb = t.getBoundingClientRect();
    const cs = getComputedStyle(r);
    return {fade: parseFloat(cs.getPropertyValue('--fade')), acts: Math.round(a.getBoundingClientRect().width),
            shown: [...a.querySelectorAll('.x')].filter(x => getComputedStyle(x).display !== 'none' && getComputedStyle(x).visibility !== 'hidden').map(x => x.title || x.className),
            gap: Math.round(rb.right - parseFloat(cs.paddingRight) - tb.right), cut: t.scrollWidth > t.clientWidth,
            snd: (() => { const c = r.querySelector('.snd'); return c && getComputedStyle(c).display !== 'none' ? Math.round(c.getBoundingClientRect().left) : null; })(),
            active: r.classList.contains('active'), cls: r.className}; })()`);
// The fade covers what shows: the cluster's width, or nothing at all.
const fits = m => m && (m.fade < 0 ? m.acts === 0 : Math.abs(m.acts - m.fade) <= 1);
const show = m => JSON.stringify(m && {fade: m.fade, acts: m.acts, shown: m.shown, gap: m.gap, cut: m.cut});
// The real pointer: over a row's title, or away (the top bar).
async function hover(title) {
  const at = await sb.eval(`(() => { const r = ${ROW(title)}; if (!r) return null; const b = r.querySelector('.t').getBoundingClientRect();
      return {x: Math.round(b.left + 20), y: Math.round(b.top + b.height / 2)}; })()`);
  if (at) await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, button: 'none'});
  await sleep(250);
  return !!at;
}
async function away() { await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 120, y: 12, button: 'none'}); await sleep(250); }
async function pressAt(sel, within) {
  const at = await sb.eval(`(() => { const r = ${within}; const e = r && r.querySelector(${JSON.stringify(sel)}); if (!e) return null;
      const b = e.getBoundingClientRect(); return {x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2)}; })()`);
  if (!at) return false;
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, button: 'none'});
  await sb.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1});
  await sleep(120);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1});
  return true;
}
// A crop of the sidebar's rows from the window's dump, into the shots dir.
async function shot(name) {
  if (!SHOTS) return;
  await sb.eval(`document.body.style.backgroundColor = 'rgba(0,0,0,.01)'; 1`); await sleep(250);
  await sb.eval(`document.body.style.backgroundColor = ''; 1`); await sleep(900);
  const f = fs.readdirSync(DUMP).filter(n => /^\d+\.png$/.test(n)).sort((a, b) => parseInt(a) - parseInt(b))[0];
  if (!f) return;
  fs.mkdirSync(SHOTS, {recursive: true});
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), encodePng(crop(fromPng(decodePng(fs.readFileSync(path.join(DUMP, f)))), 0, 120, 280, 360)));
}

// ---------------------------------------------------------------------------
// 1. A title has the row's whole width at rest.
console.log('tab rows');
const LONG = 'A tab with a long title that runs well past the end of its row';
const OTHER = 'Another page with a fairly long title too';
await open(`page/${LONG}`);
await open(`page/${OTHER}`);
await until(async () => (await measure(OTHER))?.active);
await away();
// A title that fits the row's whole width, but not with a button's room
// kept back: built from the row's own font and width.
// Measured in the page, with its own font loaded (LOAF-326: a bundled face,
// whose size adjust a canvas's measureText doesn't apply).
const FIT = await sb.eval(`(async () => { await document.fonts.ready;
    const r = ${ROW(LONG)}; const t = r.querySelector('.t');
    const full = r.getBoundingClientRect().right - parseFloat(getComputedStyle(r).paddingRight) - t.getBoundingClientRect().left;
    const probe = t.cloneNode(false);
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;width:auto;max-width:none;mask:none';
    t.parentNode.appendChild(probe);
    const width = text => { probe.textContent = text; return probe.getBoundingClientRect().width; };
    let s = 'Fits now'; while (width(s + ' xx') < full - 6) s += ' xx';
    const w = width(s); probe.remove();
    return {s, w: Math.round(w), full: Math.round(full)}; })()`);
await open(`page/${FIT.s}`);
await until(async () => (await measure(FIT.s))?.active);
await sb.eval(`(${ROW(OTHER)}).click(), 1`);
await until(async () => (await measure(OTHER))?.active);
await away();
let m = await measure(FIT.s);
check(m && !m.cut && m.gap <= 1, `at rest, a title ${FIT.w}px wide in a row with ${FIT.full}px for it shows whole, up to the row's edge (${show(m)})`);
m = await measure(LONG);
check(m && m.gap <= 1 && fits(m) && m.acts === 0, `at rest, a long title reaches the row's edge, nothing over it (${show(m)})`);
await shot('tabs-rest');
m = await measure(OTHER);
check(fits(m) && m.shown.length === 1 && m.fade === 24, `the active row: its close button, the fade over it alone (${show(m)})`);
await hover(LONG);
m = await measure(LONG);
check(fits(m) && m.shown.length === 2 && m.gap <= 1, `hovered: Pin and close show over the title's end, the fade over both, nothing moved (${show(m)})`);
await shot('tabs-hover');
// Still pressable: its close closes it.
await pressAt('.x:not(.pin):not(.au)', ROW(LONG));
check(!!await until(async () => !(await measure(LONG)), 4000), 'its close button, pressed, closes the tab');
await away();

// 2. Sound: the cell while it plays, and under the hover's buttons.
console.log('a tab playing sound');
await open('music');
const mp = await until(() => pageAt('music'));
await until(() => mp.eval(`!!window.media`));
await mp.eval(`media.play().then(() => 1, () => 0)`);
await until(async () => (await measure('Music that plays'))?.cls.includes('snd-on'), 8000);
await sb.eval(`(${ROW(OTHER)}).click(), 1`);
await until(async () => (await measure(OTHER))?.active);
await away();
// Playing, the sound cell keeps its place: Pin's and close's room is kept
// beside it, so the speaker isn't moved out from under the pointer as it
// arrives (a press aimed at it closed the tab, on the first Release run).
m = await measure('Music that plays');
check(m?.cls.includes('snd-on') && fits(m) && m.fade === 76, `at rest, playing: the sound cell and the room it keeps, the fade over both (${show(m)})`);
const restSnd = m?.snd;
await hover('Music that plays');
m = await measure('Music that plays');
check(fits(m) && m.fade === 76, `hovered, playing: sound, Pin and close, the fade over all three (${show(m)})`);
check(restSnd != null && m?.snd === restSnd, `the sound cell stays put on hover (x ${restSnd} at rest, ${m?.snd} hovered)`);
await shot('tabs-sound-hover');
await mp.eval(`media.pause(), 1`);
mp.close();
await away();

// 3. An open pin: one button, on hover and while it's the tab on screen.
console.log('an open pin');
const PIN = 'A pinned page with a rather long name';
await sb.eval(`(${ROW(PIN)}).click(), 1`);
await until(async () => (await measure(PIN))?.active, 8000);
await away();
m = await measure(PIN);
check(fits(m) && m.shown.length === 1 && m.fade === 24, `open and on screen: its one button, the fade over it (${show(m)})`);
await sb.eval(`(${ROW(OTHER)}).click(), 1`);
await until(async () => (await measure(OTHER))?.active);
await away();
m = await measure(PIN);
check(fits(m) && m.acts === 0 && m.gap <= 1, `open, another tab on screen: nothing over its title (${show(m)})`);
await hover(PIN);
m = await measure(PIN);
check(fits(m) && m.shown.length === 1, `hovered: its one button, the fade over it (${show(m)})`);
await away();

// 4. A split: a half's close on its own hover only.
console.log('split halves');
const pc = await pageAt(`page/${encodeURIComponent(OTHER)}`) || await pageAt('page/Another');
for (const type of ['rawKeyDown', 'keyUp']) {
  await pc.send('Input.dispatchKeyEvent', {type, modifiers: 1 | 8, key: 'N', code: 'KeyN', windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
}
pc.close();
const barT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
if (barT) {
  const bar = cdp(barT.webSocketDebuggerUrl); await bar.ready;
  await until(() => bar.eval(`document.visibilityState === 'visible'`));
  await sleep(600);
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(`${SITE}/page/The second half of a split`)}; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(500);
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
  bar.close();
}
const SECOND = 'The second half of a split';
const inPill = await until(() => sb.eval(`!!document.querySelector('.split-pill') && [...document.querySelectorAll('.split-pill .t')].some(t => t.textContent.trim() === ${JSON.stringify(SECOND)})`), 8000);
check(!!inPill, 'Alt+Shift+N and a page: a split, one pill in the sidebar');
if (inPill) {
  await away();
  const halves = await sb.eval(`[...document.querySelectorAll('.split-pill > .tab .t')].map(t => t.textContent.trim())`);
  const ok = [];
  for (const h of halves) ok.push(await measure(h));
  check(ok.every(x => fits(x) && x.acts === 0), `at rest, neither half has a button over its title, the active one included (${ok.map(show).join(' | ')})`);
  await hover(SECOND);
  const hv = await measure(SECOND), other = await measure(halves.find(h => h !== SECOND));
  check(fits(hv) && hv.shown.length === 1 && fits(other) && other.acts === 0,
        `a half hovered: its close alone, the other half's title clear (${show(hv)} | ${show(other)})`);
  await shot('split-hover');
  await away();
}

// 5. A download's buttons over its text, on hover.
console.log('a download row');
await open('page/Downloads come from here');
const dp = await until(() => pageAt('page/Downloads'));
await dp.eval(`(() => { const a = document.createElement('a'); a.href = '/file/a-download-with-a-really-quite-long-file-name.bin'; a.download = ''; document.body.append(a); a.click(); return 1; })()`);
dp.close();
await until(() => fs.readdirSync(DL).some(n => n.endsWith('.bin')), 8000);
await sleep(800);
await sb.eval(`document.querySelector('#downloads').click(), 1`);
const DLROW = `[...document.querySelectorAll('#dl-list .dl')].find(r => r.querySelector('.dl-name')?.textContent.includes('a-download-with'))`;
await until(() => sb.eval(`!!(${DLROW})`), 6000);
await sleep(600);
const dlm = () => sb.eval(`(() => { const r = ${DLROW}; if (!r) return null; const t = r.querySelector('.dl-text'), a = r.querySelector('.dl-acts');
    const rb = r.getBoundingClientRect(), tb = t.getBoundingClientRect(), cs = getComputedStyle(r);
    return {fade: parseFloat(cs.getPropertyValue('--fade')) || -1, acts: Math.round(a.getBoundingClientRect().width), n: a.children.length,
            mask: getComputedStyle(t).maskImage !== 'none', gap: Math.round(rb.right - parseFloat(cs.paddingRight) - tb.right)}; })()`);
await away();
let d = await dlm();
check(d && d.gap <= 1 && !d.mask, `at rest, its name and status reach the row's edge, nothing faded (${JSON.stringify(d)})`);
const at = await sb.eval(`(() => { const b = (${DLROW}).querySelector('.dl-name').getBoundingClientRect(); return {x: Math.round(b.left + 20), y: Math.round(b.top + b.height / 2)}; })()`);
await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, button: 'none'});
await sleep(250);
d = await dlm();
check(d && d.mask && Math.abs(d.acts - d.fade) <= 1 && d.gap <= 1, `hovered: its ${d?.n} buttons over the text's end, the fade over exactly them (${JSON.stringify(d)})`);
await shot('download-hover');
await pressAt('.dl-acts .x[title="Remove from the list"]', DLROW);
check(!!await until(async () => !(await sb.eval(`!!(${DLROW})`)), 4000), 'its Remove from the list, pressed, takes the row off');

// 6. Folders (LOAF-501): + and x over the name's end, as a tab's buttons.
console.log('folder rows');
await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 120, y: 12, button: 'none'});
await sb.eval(`document.querySelector('#downloads-back, .dl-sheet .back')?.click(), document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
await sleep(400);
const FROW = name => `[...document.querySelectorAll('.folder')].find(r => r.querySelector('.fname')?.textContent.trim() === ${JSON.stringify(name)})`;
const fmeasure = name => sb.eval(`(() => { const r = ${FROW(name)}; if (!r) return null;
    const t = r.querySelector('.fname'), a = r.querySelector('.acts'), rb = r.getBoundingClientRect(), tb = t.getBoundingClientRect();
    const cs = getComputedStyle(r);
    return {fade: parseFloat(cs.getPropertyValue('--fade')), acts: a ? Math.round(a.getBoundingClientRect().width) : -1,
            shown: a ? [...a.querySelectorAll('.x')].filter(x => getComputedStyle(x).display !== 'none').map(x => x.title) : [],
            gap: Math.round(rb.right - parseFloat(cs.paddingRight) - tb.right), cut: t.scrollWidth > t.clientWidth,
            armed: r.classList.contains('armed'), visible: rb.height > 0}; })()`);
async function fhover(name) {
  const at = await sb.eval(`(() => { const r = ${FROW(name)}; if (!r) return null; r.scrollIntoView({block: 'center'}); const b = r.querySelector('.fname').getBoundingClientRect();
      return {x: Math.round(b.left + 20), y: Math.round(b.top + b.height / 2)}; })()`);
  if (at) await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, button: 'none'});
  await sleep(250);
  return !!at;
}
const DM = 'Device Management', LF = 'A folder whose name runs well past the end of its row';
await until(() => sb.eval(`!!(${FROW(DM)})`), 6000);
await sb.eval(`(${FROW(DM)}).scrollIntoView({block: 'center'}), 1`);
await away();
let f = await fmeasure(DM);
check(f && !f.cut && f.gap <= 1 && f.acts === 0 && f.fade < 0, `at rest, "${DM}" shows whole, up to the row's edge, nothing over it (${JSON.stringify(f)})`);
// Whole only with the room the buttons kept gone: 68px back, it would be cut.
const room = await sb.eval(`(() => { const t = (${FROW(DM)}).querySelector('.fname'); return Math.round(t.clientWidth - t.scrollWidth); })()`);
check(room != null && room < 68, `"${DM}" needs the buttons' old 68px (${room}px to spare)`);
f = await fmeasure(LF);
check(f && f.cut && f.gap <= 1 && f.acts === 0, `at rest, a long folder name ends at the row's edge, in an ellipsis (${JSON.stringify(f)})`);
await shot('folders-rest');
await fhover(LF);
f = await fmeasure(LF);
check(f && f.shown.length === 2 && f.fade === 50 && Math.abs(f.acts - f.fade) <= 1 && f.gap <= 1,
      `hovered: New subfolder and Delete over the name's end, the fade over exactly them (${JSON.stringify(f)})`);
await shot('folders-hover');
// + starts naming a subfolder in it; Escape drops it.
await pressAt('.x[title="New subfolder"]', FROW(LF));
const naming = await until(() => sb.eval(`!!document.querySelector('.folder.editing input')`), 3000);
check(!!naming, 'its +, pressed, starts naming a subfolder');
if (naming) {
  await sb.eval(`(() => { const i = document.querySelector('.folder.editing input'); i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); return 1; })()`);
  await until(() => sb.eval(`!document.querySelector('.folder.editing input')`), 3000);
}
// x on a folder with a pin in it arms; at rest the red cross alone shows.
await fhover(LF);
await pressAt('.x.del', FROW(LF));
await sleep(200);
await away();
f = await fmeasure(LF);
check(f?.armed && f.shown.length === 1 && f.fade === 24 && Math.abs(f.acts - f.fade) <= 1,
      `x pressed once on a folder with a pin in it: armed, the red cross alone over the name, the fade over it (${JSON.stringify(f)})`);
await fhover(LF);
await pressAt('.x.del', FROW(LF));
check(!!await until(async () => !(await fmeasure(LF)), 4000), 'pressed again, the folder goes');
await away();

// ---------------------------------------------------------------------------
await quitCleanly(child, LOG, check, 'row room', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} row-room check(s) failed` : '\nall row-room checks passed');
fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
