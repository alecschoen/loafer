#!/usr/bin/env node
// The downloads sheet (LOAF-83): a sheet like one more space, left of the
// first, in the colours of the space it came from (2026-09-29).
//
// A download starting doesn't open the sheet. One that takes over a second
// shows a card above the footer (LOAF-666): its name, how much of it and how
// long still, a line filling along its foot, back and forth when the size
// isn't known; pointed at, pause and cancel; several share it; done, Open for
// a few seconds; gone while the sheet is open. The button gets a dot once one
// has finished, until the sheet is opened. The sheet opens from the button, from any space, and by swiping
// past the first space, pointer or touchpad, and shuts by swiping back, its
// › button or Escape, or when another space comes on screen. Over the space's
// own area, under the top bar and footer; while it's open its button is the
// one lit in the footer, not the space's icon (LOAF-311). Every download is listed, newest
// first, under its day -- Today, Yesterday, a date -- and its buttons pause,
// resume, cancel, retry and remove it; Clear takes every finished one off
// the list, the files kept. The older day comes from a restart with one
// download's start moved three days back in the History database, which also
// checks the list is there after a restart. A private window lists its own
// downloads only.
//
//   node scripts/verify-downloads.mjs <chrome binary> <port>
//
// Chromium's download bubble never opens -- it hung off a toolbar Loafer
// hasn't got, at the page's top left -- looked for over UI DevTools after a
// download starts and after one finishes; nor does Settings offer its switch.
// Ctrl+J opens and shuts the sheet instead of Chromium's downloads page, a
// hidden sidebar peeking out for it and held out while it's open; the page
// itself is still there by its address.
//
// Uses <port> (DevTools), <port>+1 (the pages and files) and <port>+2 (UI
// DevTools). Its own browser,
// on a throwaway profile with two spaces and a download folder of its own.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-dl-'));
const PROFILE = path.join(TMP, 'profile');
const DL = path.join(TMP, 'downloads');
fs.mkdirSync(DL);

// --- the files: slow.bin, 4 MB at 640 KB/s; nosize.bin, no length, slower;
// small.txt at once. A page links to each.
const MB = 1024 * 1024;
function slowly(res, total, chunk, everyMs) {
  let sent = 0;
  const t = setInterval(() => {
    if (res.destroyed) { clearInterval(t); return; }
    const n = Math.min(chunk, total - sent);
    res.write(Buffer.alloc(n, 0x61));
    sent += n;
    if (sent >= total) { clearInterval(t); res.end(); }
  }, everyMs);
  res.on('close', () => clearInterval(t));
}
http.createServer((req, res) => {
  const name = req.url.slice(1).replace(/\?.*/, '');
  if (name.startsWith('slow')) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': 4 * MB,
                        'content-disposition': `attachment; filename="${name.replace(/\?.*/, '')}.bin"`});
    slowly(res, 4 * MB, 64 * 1024, 100);
  } else if (name.startsWith('brief')) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': MB,
                        'content-disposition': 'attachment; filename="brief.bin"'});
    slowly(res, MB, 32 * 1024, 80);
  } else if (name.startsWith('nosize')) {
    res.writeHead(200, {'content-type': 'application/octet-stream',
                        'content-disposition': 'attachment; filename="nosize.bin"'});
    slowly(res, 3 * MB, 16 * 1024, 100);
  } else if (name.startsWith('small')) {
    res.writeHead(200, {'content-type': 'text/plain', 'content-disposition': 'attachment; filename="small.txt"'});
    res.end('small\n');
  } else {
    const links = ['slow', 'small', 'nosize', 'slow2', 'small2', 'brief'].map(n =>
        `<a id=${n} href="/${n}" style="display:block;font-size:30px;padding:10px">${n}</a>`).join('');
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>files</title>${links}`);
  }
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true},
  savefile: {default_directory: DL},
  loafer: {spaces: {
    folders_v2: true, next_id: 30, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
             {id: 2, name: 'Work', emoji: '', color: '#f2d66b', folders: [], pins: []}]}}}));

// --- the browser -------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false;
function launch() {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--enable-ui-devtools=${UI_PORT}`,
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) listeners.forEach(l => l(m));
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }

let br = null, sb = null;
const thrown = [];
async function up() {
  launch();
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    console.log('  FAIL the browser never came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!t) { check(false, 'the sidebar'); process.exit(1); }
  sb = await attach(t);
  await sb.send('Runtime.enable');
  sb.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
    }
  });
  await sleep(1500);
}
await up();

// --- helpers ------------------------------------------------------------------
const button = () => sb.eval(`(() => { const b = document.querySelector('#downloads');
    return {running: b.classList.contains('running'), unseen: b.classList.contains('unseen'),
            open: b.classList.contains('open'),
            dot: getComputedStyle(b.querySelector('.dl-dot')).display !== 'none', title: b.title}; })()`);
// The card above the footer: its words, its line's length in percent, and
// the buttons it shows now.
const card = () => sb.eval(`(() => { const c = document.querySelector('#dl-card'), r = c.getBoundingClientRect();
    return {shown: !c.hidden && r.height > 0, title: c.querySelector('.wn-title').textContent, sub: c.querySelector('.wn-sub').textContent,
            p: parseFloat(c.style.getPropertyValue('--dl-p') || '0'), line: Math.round(c.querySelector('.dl-line').getBoundingClientRect().width * 100 / (r.width || 1)),
            unknown: c.classList.contains('unknown'), paused: c.classList.contains('paused'), done: c.classList.contains('done'),
            above: r.bottom <= document.querySelector('footer').getBoundingClientRect().top, inside: r.left >= 0 && r.right <= innerWidth,
            x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2),
            acts: [...c.querySelectorAll('.dl-card-acts button')].filter(b => b.getClientRects().length).map(b => b.title || b.textContent)}; })()`);
const cardAct = title => sb.eval(`(() => { const b = [...document.querySelectorAll('#dl-card .dl-card-acts button')].find(b => (b.title || b.textContent) === ${JSON.stringify(title)});
    b?.click(); return !!b; })()`);
const point = (x, y) => sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
async function picture(name) {
  if (!process.env.DL_SHOTS) return;
  // The sidebar's page is see-through: on its space's colour.
  await sb.eval(`document.documentElement.style.background = '#5b8def', 1`);
  const r = await sb.send('Page.captureScreenshot', {format: 'png'});
  await sb.eval(`document.documentElement.style.background = '', 1`);
  if (r?.result?.data) fs.writeFileSync(path.join(process.env.DL_SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}
const sheet = () => sb.eval(`(() => { const s = document.querySelector('#dl-sheet');
    const r = s.getBoundingClientRect();
    return {shown: !s.hidden, open: document.body.classList.contains('dl-open'),
            swiping: document.body.classList.contains('swiping'),
            x: Math.round(r.x), top: Math.round(r.top), bottom: Math.round(r.bottom),
            listsHidden: getComputedStyle(document.querySelector('body > .lists > .today-list')).visibility === 'hidden',
            empty: !document.querySelector('#dl-empty').hidden,
            heads: [...s.querySelectorAll('.dl-list .sec')].map(e => e.textContent.trim()),
            rows: [...s.querySelectorAll('.dl-list .dl')].map(r => ({id: +r.dataset.id,
                name: r.querySelector('.dl-name').textContent, status: r.querySelector('.dl-status').textContent,
                bar: !r.querySelector('.dl-bar').hidden,
                acts: [...r.querySelectorAll('.dl-acts button')].map(b => b.title || b.textContent)}))}; })()`);
const row = async name => (await sheet()).rows.find(r => r.name === name);
// Which of the footer's two is lit (LOAF-311): the downloads button, or the
// space's icon -- its pill, at full opacity.
const footerLit = () => sb.eval(`(() => { const s = getComputedStyle(document.querySelector('#spaces .sp.on'));
    return {button: document.querySelector('#downloads').classList.contains('open'),
            space: !/rgba\\(0, 0, 0, 0\\)|transparent/.test(s.backgroundColor) && s.opacity === '1'}; })()`);
const rowAct = (name, title) => sb.eval(`(() => {
    const r = [...document.querySelectorAll('#dl-list .dl')].find(r => r.querySelector('.dl-name').textContent === ${JSON.stringify(name)});
    const b = r && [...r.querySelectorAll('.dl-acts button')].find(b => (b.title || b.textContent) === ${JSON.stringify(title)});
    b?.click(); return !!b; })()`);
const spaceName = () => sb.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`);
const clickSpace = name => sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === ${JSON.stringify(name)})?.click(), 1`);
const settled = () => until(async () => !(await sb.eval(`document.body.classList.contains('swiping')`)), 3000);
async function toggle() {
  await sb.eval(`document.querySelector('#downloads').click(), 1`);
  await settled();
  await sleep(200);
}
const mouse = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
async function drag(from, dx, {steps = 16, stepMs = 40, hold} = {}) {
  await mouse('mouseMoved', from.x, from.y);
  await mouse('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', Math.round(from.x + dx * i / steps), from.y, {button: 'left', buttons: 1});
    if (stepMs) await sleep(stepMs);
  }
  const held = hold ? await hold() : null;
  await mouse('mouseReleased', Math.round(from.x + dx), from.y, {button: 'left', buttons: 0, clickCount: 1});
  return held;
}
const W = await sb.eval('innerWidth');
const emptyToday = () => sb.eval(`(() => { const l = document.querySelector('body > .lists > .today-list').getBoundingClientRect();
    return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 20)}; })()`);
// The sheet's own empty area, below its list's rows.
const emptySheet = () => sb.eval(`(() => { const l = document.querySelector('#dl-sheet').getBoundingClientRect();
    return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 12)}; })()`);

// Any of Chromium's download bubble's views anywhere in the browser's UI,
// over UI DevTools: their class names.
async function bubbles() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
  ui.close();
  if (!doc) return null;
  const found = [];
  const walk = n => {
    const a = n.attributes || [];
    const i = a.indexOf('class');
    if (i >= 0 && /DownloadBubble|DownloadDialog/.test(a[i + 1])) found.push(a[i + 1]);
    (n.children || []).forEach(walk);
  };
  walk(doc);
  return found;
}
// A key as the keyboard sends it, to a page: unhandled there, the browser's.
async function key(target, k, code, vk, modifiers) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
                                                 windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
const peeking = () => sb.eval(`document.documentElement.classList.contains('peek')`);

// The page with the links, and a real click on one: a user's download.
const files = await until(async () => {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/`, {method: 'PUT'})).json();
  return t;
});
const page = await attach(files);
await until(() => page.eval(`!!document.getElementById('slow')`));
async function download(id) {
  const at = await page.eval(`(() => { const r = document.getElementById('${id}').getBoundingClientRect();
      return {x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2)}; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
}

console.log('>> 1. the sheet, empty');
{
  const b = await button();
  check(!b.running && !b.dot && !b.open && !(await card()).shown, `the button: no dot; no card (${JSON.stringify(b)})`);
  const before = await sb.eval(`getComputedStyle(document.body).color`);
  const geo = await sb.eval(`(() => ({head: Math.round(document.querySelector('#space-head').getBoundingClientRect().top - 6),
      today: Math.round(document.querySelector('body > .lists > .today-list').getBoundingClientRect().bottom)}))()`);
  await toggle();
  const s = await sheet();
  check(s.shown && s.open && s.listsHidden && s.empty && s.x === 12,
        `the button opens it, in the space's place, the lists hidden, "No downloads yet" (${JSON.stringify({...s, rows: undefined})})`);
  check(Math.abs(s.top - geo.head) <= 1 && Math.abs(s.bottom - geo.today) <= 1,
        `over the space's own area: ${s.top}..${s.bottom}, the space's ${geo.head}..${geo.today}`);
  const colour = await sb.eval(`getComputedStyle(document.querySelector('#dl-sheet .space-name')).color`);
  check(colour === before && await spaceName() === 'Home',
        `in the space's colours (${colour}, the page's ${before}), on Home`);
  check((await button()).open, 'the button shows the sheet is open');
  // LOAF-311: the button is the one lit -- the space it came from goes back
  // to rest (no pill, no lift) while the sheet is up, and gets them back.
  const lit = () => sb.eval(`(() => { const s = getComputedStyle(document.querySelector('#spaces .sp.on'));
      return {bg: s.backgroundColor, shadow: s.boxShadow, opacity: s.opacity}; })()`);
  const resting = await lit();
  check(/rgba\(0, 0, 0, 0\)|transparent/.test(resting.bg) && resting.shadow === 'none' && resting.opacity === '0.7',
        `with it open, the space's icon in the footer isn't lit (${JSON.stringify(resting)})`);
  check(await sb.eval(`!document.querySelector('#dl-all') && document.querySelectorAll('#dl-sheet .dl-head button').length === 1`),
        'no "All downloads" button: the sheet is the downloads page now; only ›');
  await sb.eval(`document.querySelector('#dl-back').click(), 1`);
  await settled();
  const t = await sheet();
  check(!t.shown && !t.open && !t.listsHidden && await spaceName() === 'Home',
        `› shuts it: back on Home (${JSON.stringify({shown: t.shown, open: t.open})})`);
  const back = await lit();
  check(!/rgba\(0, 0, 0, 0\)|transparent/.test(back.bg) && back.shadow !== 'none' && back.opacity === '1',
        `and the space's icon is lit again (${JSON.stringify(back)})`);
}

console.log('>> 2. a download starts: the card above the footer');
{
  await download('slow');
  const b = await until(async () => { const b = await button(); return b.running && b; });
  const early = await card();
  check(!!b && !early.shown, `not in its first second (${JSON.stringify(early)})`);
  const c = await until(async () => { const c = await card(); return c.shown && /left$/.test(c.sub) && c; });
  check(c?.title === 'slow.bin' && /^[\d.]+( KB)? of 4\.0 MB · \d+ s left$/.test(c.sub), `then it is there: "${c?.title}", "${c?.sub}"`);
  check(c?.above && c.inside && !c.acts.length && !c.unknown, `above the footer, no buttons until it's pointed at (${JSON.stringify(c)})`);
  check(!(await sheet()).shown, 'the sheet stays shut');
  const later = await until(async () => { const n = await card(); return n.p > (c?.p || 0) + 5 && n.line > (c?.line || 0) && n; });
  check(!!later, `its line fills as it goes (${c?.p} -> ${later?.p}, drawn ${c?.line} -> ${later?.line} %)`);
  check(/Downloading slow\.bin: \d+%/.test((await button()).title), `the button's tooltip: "${(await button()).title}"`);
  await point(c.x, c.y);
  const over = await until(async () => { const n = await card(); return n.acts.length && n; });
  check(JSON.stringify(over?.acts) === '["Pause","Cancel"]', `pointed at: ${over?.acts}`);
  await picture('card-pointed');
  check(await cardAct('Pause'), 'Pause, there');
  const p = await until(async () => { const n = await card(); return n.paused && n; });
  check(/^Paused · [\d.]+( KB)? of 4\.0 MB$/.test(p?.sub || '') && p.acts[0] === 'Resume', `paused: "${p?.sub}", ${p?.acts}`);
  const b1 = await bubbles();
  check(Array.isArray(b1) && b1.length === 0, `no download bubble as it starts (${JSON.stringify(b1)})`);
  await point(5, 5);
  await picture('card-paused');
  check(await cardAct('Resume'), 'Resume, there');
  await until(async () => !(await card()).paused);
}

console.log('>> 3. the list: its day, progress, pause and resume');
{
  // A click on the card opens the sheet, and the card is gone while it's open.
  await sb.eval(`document.querySelector('#dl-card').click(), 1`);
  await settled();
  await sleep(200);
  check((await sheet()).open && !(await card()).shown, 'a click on the card opens the sheet, and the card goes');
  const r = await until(() => row('slow.bin'));
  const s = await sheet();
  check(!!r && s.heads[0] === 'Today' && r.bar && / of 4\.0 MB/.test(r.status),
        `slow.bin under Today, with its bar: "${r?.status}" (${s.heads})`);
  check(await rowAct('slow.bin', 'Pause'), 'Pause');
  const p = await until(async () => { const r = await row('slow.bin'); return /^Paused/.test(r?.status) && r; });
  check(!!p, `paused: "${p?.status}"`);
  check(await rowAct('slow.bin', 'Resume'), 'Resume');
  const done = await until(async () => { const r = await row('slow.bin'); return /^4\.0 MB · 127\.0\.0\.1$/.test(r?.status) && r; }, 20000);
  check(!!done && !done.bar, `finished: "${done?.status}", no bar`);
  const b = await button();
  check(!b.running && !b.dot && !(await card()).shown, `no dot and no card, the sheet was open (${JSON.stringify(b)})`);
  const size = fs.existsSync(path.join(DL, 'slow.bin')) ? fs.statSync(path.join(DL, 'slow.bin')).size : -1;
  check(size === 4 * MB, `the file is in the download folder, whole (${size} bytes)`);
  check(JSON.stringify(done?.acts) === '["Show in folder","Remove from the list"]', `its buttons: ${done?.acts}`);
}

console.log('>> 4. done while the sheet is shut: the dot');
{
  await toggle();
  await download('small');
  const b = await until(async () => { const b = await button(); return b.unseen && b; });
  check(!!b && b.dot && !(await sheet()).shown, `a dot on the button, the sheet shut (${JSON.stringify(b)})`);
  await sleep(1300);
  check(!(await card()).shown, 'one over at once never shows the card');
  const b2 = await bubbles();
  check(Array.isArray(b2) && b2.length === 0, `no download bubble when it finishes either (${JSON.stringify(b2)})`);
  await toggle();
  const s = await sheet();
  check(s.rows[0]?.name === 'small.txt' && s.rows[1]?.name === 'slow.bin',
        `newest first: ${s.rows.map(r => r.name)}`);
  check(!(await button()).dot, 'opening the sheet takes the dot away');
}

console.log('>> 4b. done while the card is there');
{
  await toggle();
  await download('brief');
  const c = await until(async () => { const c = await card(); return c.shown && c.done && c; }, 12000);
  const at = Date.now();
  check(c?.title === 'brief.bin' && c.sub === 'Downloaded' && c.line === 0 && JSON.stringify(c.acts) === '["Open"]',
        `"${c?.title}", "${c?.sub}", no line, and ${c?.acts} without pointing at it`);
  check((await button()).dot, 'the button has its dot');
  await picture('card-done');
  await sleep(3000);
  check((await card()).shown, 'still there after three seconds');
  const gone = await until(async () => !(await card()).shown, 6000);
  check(!!gone, `and gone by itself after ${((Date.now() - at) / 1000).toFixed(1)} s`);
  // Two at once share the card; one cancelled leaves the other on it.
  await download('slow2');
  await download('nosize');
  const two = await until(async () => { const c = await card(); return c.shown && c.title === '2 downloads' && c; });
  check(!!two && two.unknown && /^[\d.]+ [KM]?B$/.test(two.sub) && !two.acts.length, `two at once: "${two?.title}", "${two?.sub}"`);
  await picture('card-two');
  await toggle();
  check(await rowAct('nosize.bin', 'Cancel'), 'one cancelled in the sheet');
  await toggle();
  const left = await until(async () => { const c = await card(); return c.shown && c.title === 'slow2.bin' && c; });
  check(!!left && !left.unknown, `the other is on the card alone: "${left?.sub}"`);
  check(await cardAct('Cancel'), 'cancelled on the card');
  check(!!await until(async () => !(await card()).shown, 1500), 'which goes at once');
  // Off the list, so what follows finds it as it was.
  await toggle();
  for (const name of ['slow2.bin', 'nosize.bin', 'brief.bin']) await rowAct(name, 'Remove from the list');
  await until(async () => (await sheet()).rows.length === 2);
}

console.log('>> 5. no size: a line back and forth; cancel, retry, remove');
{
  await toggle();
  await download('nosize');
  const b = await until(async () => { const c = await card(); return c.shown && c.unknown && /B$/.test(c.sub) && c; });
  check(b?.title === 'nosize.bin' && b.line === 25 && !/ of |left/.test(b.sub), `a piece of the line when the size isn't known, and only what is in: "${b?.sub}" (${JSON.stringify(b)})`);
  await toggle();
  check(await rowAct('nosize.bin', 'Cancel'), 'Cancel');
  const c = await until(async () => { const r = await row('nosize.bin'); return /^Cancelled/.test(r?.status) && r; });
  check(!!c && JSON.stringify(c.acts) === '["Retry","Remove from the list"]', `cancelled: "${c?.status}", ${c?.acts}`);
  check(await rowAct('nosize.bin', 'Retry'), 'Retry');
  const again = await until(async () => (await sheet()).rows.filter(r => r.name.startsWith('nosize')).find(r => r.bar));
  check(!!again, `retried: it runs again (${JSON.stringify(again)})`);
  if (again) {
    await sb.eval(`[...document.querySelectorAll('#dl-list .dl')].find(r => r.dataset.id === '${again.id}')?.querySelector('[title=Cancel]')?.click(), 1`);
  }
  await until(async () => !(await button()).running);
  const before = (await sheet()).rows.length;
  check(await rowAct('small.txt', 'Remove from the list'), 'Remove small.txt');
  const gone = await until(async () => !(await row('small.txt')));
  check(!!gone && (await sheet()).rows.length === before - 1 && fs.existsSync(path.join(DL, 'small.txt')),
        'off the list, the file kept');
}

console.log('>> 6. swiping to it, and back');
{
  await toggle();  // shut
  const start = await emptyToday();
  const text = await sb.eval(`document.documentElement.style.getPropertyValue('--text')`);
  const mid = await drag(start, Math.round(W * 0.5), {hold: async () => ({s: await sheet(),
      text: await sb.eval(`document.documentElement.style.getPropertyValue('--text')`),
      lit: await footerLit()})});
  await settled();
  check(mid.s.shown && mid.s.x < 12 && mid.s.x > 12 - W, `mid-drag it slides in from the left (at ${mid.s.x})`);
  check(mid.text === text, `in this space's colours all the way: no blend (${mid.text} / ${text})`);
  // The two swap when the slide settles, as two spaces' icons do (LOAF-311).
  check(mid.lit.space && !mid.lit.button, `mid-drag the space's icon is still the one lit (${JSON.stringify(mid.lit)})`);
  check((await sheet()).open, 'dragged right past the first space, past a third: open');
  const opened = await footerLit();
  check(opened.button && !opened.space, `open, the button is lit and the space's icon isn't (${JSON.stringify(opened)})`);
  await drag(await emptySheet(), -Math.round(W * 0.2));
  await settled();
  check((await sheet()).open, 'a short drag back springs back: still open');
  const back = await drag(await emptySheet(), -Math.round(W * 0.5), {hold: footerLit});
  await settled();
  const s = await sheet();
  check(back.button && !back.space, `dragged back, mid-way the button is still the one lit (${JSON.stringify(back)})`);
  check(!s.open && !s.shown && await spaceName() === 'Home', 'dragged back past a third: shut, on Home');
  const shut = await footerLit();
  check(!shut.button && shut.space, `shut, the space's icon is lit and the button isn't (${JSON.stringify(shut)})`);
  await drag(await emptyToday(), Math.round(W * 0.2));
  await settled();
  check(!(await sheet()).open, 'a short drag right springs back: shut');
  // A flick: short but fast.
  await drag(await emptyToday(), Math.round(W * 0.2), {steps: 3, stepMs: 0});
  await settled();
  check((await sheet()).open, 'a short flick right opens it');
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  await settled();
  check(!(await sheet()).open, 'Escape shuts it');
  // Not from the second space: there the previous space comes in.
  await clickSpace('Work');
  await until(async () => (await spaceName()) === 'Work');
  await drag(await emptyToday(), Math.round(W * 0.5));
  await until(async () => (await spaceName()) === 'Home');
  await settled();
  check(await spaceName() === 'Home' && !(await sheet()).open, 'from Work, dragging right brings Home, not the sheet');
  // The touchpad: sideways wheel events, fingers moving right.
  const at = await emptyToday();
  for (let i = 0; i < 12; i++) {
    await sb.send('Input.dispatchMouseEvent', {type: 'mouseWheel', x: at.x, y: at.y, deltaX: -60, deltaY: 0});
    await sleep(16);
  }
  await settled();
  check((await sheet()).open, 'a two-finger swipe right at the first space opens it');
  await sleep(400);  // the momentum lock
  const on = await emptySheet();
  for (let i = 0; i < 12; i++) {
    await sb.send('Input.dispatchMouseEvent', {type: 'mouseWheel', x: on.x, y: on.y, deltaX: 60, deltaY: 0});
    await sleep(16);
  }
  await settled();
  check(!(await sheet()).open && await spaceName() === 'Home', 'and one left shuts it, on Home');
  // From another space, the button: the sheet comes in over it.
  await clickSpace('Work');
  await until(async () => (await spaceName()) === 'Work');
  await toggle();
  const w = await sheet();
  const workText = await sb.eval(`getComputedStyle(document.body).color`);
  const sheetText = await sb.eval(`getComputedStyle(document.querySelector('#dl-sheet .space-name')).color`);
  check(w.open && await spaceName() === 'Work' && sheetText === workText && sheetText !== 'rgb(255, 255, 255)',
        `from Work, a light yellow, the button opens it in Work's dark text (${sheetText}; Home's was white)`);
  await clickSpace('Home');
  await until(async () => (await spaceName()) === 'Home');
  await sleep(300);
  const h = await sheet();
  check(!h.open && !h.shown && !h.listsHidden, 'another space on screen shuts it');
  // Its own space's icon, the space it came from: back to it, as the sheet's
  // back button does (2026-10-20) -- switching to the space on screen
  // used to change nothing, and the sheet stayed.
  await toggle();
  check((await sheet()).open, 'opened again over Home');
  await clickSpace('Home');
  await settled();
  await sleep(300);
  const home = await sheet();
  check(!home.open && !home.listsHidden && await spaceName() === 'Home', "Home's own icon shuts it, back on Home");
}

console.log('>> 6b. Ctrl+J');
{
  const tabs = async () => (await targets()).filter(t => t.type === 'page' && /downloads/.test(t.url) && !t.url.includes('loafer-sidebar')).length;
  const before = await tabs();
  await key(page, 'j', 'KeyJ', 74, 2);
  await settled();
  await sleep(300);
  check((await sheet()).open, 'Ctrl+J on a page opens the sheet');
  await key(page, 'j', 'KeyJ', 74, 2);
  await settled();
  await sleep(300);
  check(!(await sheet()).open, 'and again shuts it');
  check(await tabs() === before, `Chromium's downloads page doesn't open (${before} -> ${await tabs()} tabs)`);
  // The sidebar hidden (Ctrl+S): it peeks out for the sheet and stays.
  await key(page, 's', 'KeyS', 83, 2);
  await until(async () => !(await peeking()) && await sb.eval(`document.visibilityState === 'hidden' || innerWidth === 0 || true`));
  await sleep(700);
  await key(page, 'j', 'KeyJ', 74, 2);
  await settled();
  const out = await until(async () => (await peeking()) && (await sheet()).open);
  check(!!out, 'with the sidebar hidden, Ctrl+J peeks it out with the sheet open');
  await sleep(1500);
  check(await peeking() && (await sheet()).open, 'held out while the sheet is open, the pointer elsewhere');
  await key(page, 'j', 'KeyJ', 74, 2);
  await settled();
  const back = await until(async () => !(await peeking()), 3000);
  check(!!back && !(await sheet()).open, 'Ctrl+J again shuts it, and the peek slides away');
  await key(page, 's', 'KeyS', 83, 2);
  await sleep(700);
  // The old page is still there by its address.
  const old = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://downloads/`, {method: 'PUT'})).json();
  const op = old?.webSocketDebuggerUrl ? await attach(old) : null;
  const has = op && await until(() => op.eval(`!!document.querySelector('downloads-manager')`));
  check(!!has, 'chrome://downloads still opens, by its address');
  op?.close();
  if (old?.id) await fetch(`http://127.0.0.1:${PORT}/json/close/${old.id}`);
  await sleep(500);
  // Settings > Downloads (Loafer's window: Chromium's page goes there,
  // LOAF-215): no switch for the bubble.
  const sw = await openSettingsWindow(PORT, {group: 'downloads'});
  const dlText = await sw.eval(`document.querySelector('.group-page[data-group="downloads"]').innerText`);
  check(/download/i.test(dlText) && !/when they.re done|download bubble|show downloads/i.test(dlText),
        `Settings > Downloads has no "Show downloads when they're done" (${JSON.stringify(dlText.slice(0, 120))})`);
  await closeSettingsWindow(sw);
  await fetch(`http://127.0.0.1:${PORT}/json/activate/${files.id}`);
  await sleep(500);
}

console.log('>> 7. Clear: the finished ones go, a running one stays');
{
  await download('slow2');
  await until(async () => (await button()).running);
  await toggle();
  await sb.eval(`document.querySelector('#dl-clear').click(), 1`);
  const s = await until(async () => { const s = await sheet(); return s.rows.length === 1 && s; });
  check(!!s && s.rows[0].name === 'slow2.bin' && s.rows[0].bar,
        `only the running one is left: ${s ? s.rows.map(r => r.name) : (await sheet()).rows.map(r => r.name)}`);
  check(fs.existsSync(path.join(DL, 'slow.bin')), 'the files are kept');
  await until(async () => !(await button()).running, 20000);
  await download('small2');
  await until(async () => (await sheet()).rows.length === 2);
  await toggle();
}

console.log('>> 8. after a restart, and an older day');
page.close();
await quitCleanly(child, LOG, check, 'downloads (first run)', () => br.send('Browser.close'));
{
  // Chrome's time: microseconds since 1601. slow2.bin three days back.
  const history = path.join(PROFILE, 'Default', 'History');
  const threeDays = 3 * 86400 * 1e6;
  let edited = false;
  try {
    execFileSync('sqlite3', [history,
        `UPDATE downloads SET start_time = start_time - ${threeDays}, end_time = end_time - ${threeDays} WHERE target_path LIKE '%slow2.bin'`]);
    edited = true;
  } catch (e) {
    console.log(`  skip: the older day needs sqlite3 (${String(e.message).split('\n')[0]})`);
  }
  await up();
  await toggle();
  const s = await until(async () => { const s = await sheet(); return s.rows.length >= 2 && s; }, 10000);
  check(!!s, `the list is back after a restart (${s ? s.rows.map(r => r.name) : ''})`);
  if (edited && s) {
    // In the browser's own way of writing a date, with the year when it isn't
    // this one: in the first days of January, three days back is last year.
    const when = await sb.eval(`(() => {
      const now = new Date(), then = new Date(now.getTime() - 3 * 86400 * 1000);
      return then.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long',
          ...(then.getFullYear() !== now.getFullYear() ? {year: 'numeric'} : {})});
    })()`);
    check(s.heads[0] === 'Today' && s.heads[1] === when && s.rows.at(-1)?.name === 'slow2.bin',
          `three days back, under its own date: ${JSON.stringify(s.heads)} (want Today, ${when})`);
  }
  await toggle();
}

console.log('>> 9. a private window lists its own');
{
  // A plain launch opens the empty window: a page to send the keys to.
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/`, {method: 'PUT'})).json();
  await sleep(1000);
  const p = t?.webSocketDebuggerUrl ? await attach(t) : null;
  const before = new Set((await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar')).map(t => t.id));
  if (p) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await p.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN',
                                              windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
    }
  }
  const privT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar') && !before.has(t.id)), 10000);
  check(!!privT, 'Ctrl+Shift+N: a private window');
  if (privT) {
    const priv = await attach(privT);
    await sleep(1500);
    await priv.eval(`document.querySelector('#downloads').click(), 1`);
    await sleep(800);
    const ps = await priv.eval(`({empty: !document.querySelector('#dl-empty').hidden,
        rows: document.querySelectorAll('#dl-list .dl').length, clear: getComputedStyle(document.querySelector('.dl-divider')).display})`);
    check(ps?.empty && ps.rows === 0, `its sheet has none of the normal window's (${JSON.stringify(ps)})`);
    check(ps?.clear === 'flex', 'its Clear is there, though a private window has no divider of its own');
    priv.close();
  }
  p?.close();
}

check(thrown.length === 0, `no script errors in the sidebar (${thrown.slice(0, 3).join(' | ')})`);
await quitCleanly(child, LOG, check, 'downloads', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} downloads check(s) failed` : '\nall downloads checks passed');
process.exit(failures ? 1 : 0);
