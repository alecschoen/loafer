#!/usr/bin/env node
// Platforms: linux win
// Harder to recognise (LOAF-629): what a page reads back of a picture it drew.
//
// Off, the default, every way of reading gives exactly what was drawn. On:
//  - a canvas's pixels, its file (toDataURL, toBlob, a worker's
//    convertToBlob) and WebGL's own picture are a little different, by 3 of
//    255 at most, and a solid dot stays solid; more than 8 bits a colour too,
//    by as little;
//  - the same picture gives the same answer however often and by whichever of
//    these ways it is read: in the page, an empty frame it made, and its
//    workers of all three kinds;
//  - a paint site that reads its drawing and puts it back at every step, a
//    hundred times, still has it within 3 of 255, a flat area still flat, and
//    a part of a picture reads as it does in the whole;
//  - another site gets another answer, and so do a frame from elsewhere on
//    each site it is in, a private window, a space with its own logins, and
//    the same site after a restart; a site's other names get the site's own;
//  - a WebGL buffer that isn't shown is exact, as sites count with those.
// Settings > Privacy has the switch, off, under "Fingerprinting", found by
// the search; site controls one for the site, only while that is on, and with
// the ad blocker off too. Turned off for a site, it reads exactly again after
// a reload, the others as before, and it stays so over a restart.
//
// By hand: a drawing site and a photo editor, looked at with it on.
//
//   node scripts/verify-recognise.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and +1 (the sites, all of them). Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const site = name => `http://${name}.test:${SITE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-recognise-'));
const PROFILE = path.join(TMP, 'p');
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// The picture: 32 x 32 solid dots, each its own colour, the same everywhere.
const SIDE = 32;
const COMMON = `
const SIDE = ${SIDE};
function dots() {
  const d = new ImageData(SIDE, SIDE);
  let x = 12345;
  for (let i = 0; i < d.data.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    d.data[i] = i % 4 === 3 ? 255 : (x >>> 16) & 255;
  }
  return d;
}
function drawn(canvas) {
  const c = canvas.getContext('2d');
  c.putImageData(dots(), 0, 0);
  return c;
}
const pixels = c => [...c.getImageData(0, 0, SIDE, SIDE).data];
const inWorker = async () => {
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  const got = pixels(drawn(canvas));
  const file = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  return {pixels: got, file: btoa(String.fromCharCode(...file))};
};`;
const PAGE = `<!doctype html><title>Pictures</title><canvas id="c" width="${SIDE}" height="${SIDE}"></canvas><script>${COMMON}
const load = w => new Promise(r => { w.onmessage = e => r(e.data); });
async function read(quick) {
  const out = {};
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const c = drawn(canvas);
  out.drawn = [...dots().data];
  out.pixels = pixels(c);
  if (quick) return out;
  out.again = pixels(c);
  out.url = canvas.toDataURL().split(',')[1];
  out.blob = btoa(String.fromCharCode(...new Uint8Array(await (await new Promise(r => canvas.toBlob(r))).arrayBuffer())));
  const frame = document.body.appendChild(document.createElement('iframe'));
  const inner = frame.contentDocument.createElement('canvas');
  inner.width = inner.height = SIDE;
  out.frame = pixels(drawn(inner));
  frame.remove();
  try {
    const fine = c.getImageData(0, 0, SIDE, SIDE, {pixelFormat: 'rgba-float16'});
    out.fine = fine.data instanceof Uint8ClampedArray ? null : [...fine.data].map(v => v * 255);
  } catch { out.fine = null; }
  const own = new Worker('/worker.js');
  out.worker = await load(own);
  own.terminate();
  const shared = new SharedWorker('/worker.js?shared');
  out.shared = await load(shared.port);
  // A new one each time: one that runs on from before keeps what it started
  // with, as a page does until it is reloaded.
  const reg = await navigator.serviceWorker.register('/worker.js?service=' + Math.random());
  const ch = new MessageChannel();
  const said = load(ch.port1);
  (reg.installing || reg.waiting || reg.active).postMessage('go', [ch.port2]);
  out.service = await said;
  out.webgl = webgl();
  return out;
}
// 16 squares of their own colours, in what is shown and in a hidden buffer.
function webgl() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const gl = canvas.getContext('webgl', {preserveDrawingBuffer: true, antialias: false});
  if (!gl) return null;
  const draw = () => {
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < 16; i++) {
      gl.scissor(i % 4 * 4, (i >> 2) * 4, 4, 4);
      gl.clearColor((i * 13 + 20) / 255, (i * 7 + 60) / 255, (200 - i * 9) / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  };
  const get = () => { const p = new Uint8Array(16 * 16 * 4); gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, p); return [...p]; };
  const want = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const i = (y >> 2) * 4 + (x >> 2);
    want.push(i * 13 + 20, i * 7 + 60, 200 - i * 9, 255);
  }
  draw();
  const shown = get(), again = get();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  draw();
  return {want, shown, again, hidden: get()};
}
window.framed = new Promise(r => { onmessage = e => { if (e.data?.pixels) r(e.data.pixels); }; });
if (parent !== window) read(true).then(o => parent.postMessage({pixels: o.pixels}, '*'));
</script>`;
const WORKER = `${COMMON}
if (self.DedicatedWorkerGlobalScope) inWorker().then(r => postMessage(r));
else if (self.clients) onmessage = async e => e.ports[0].postMessage(await inWorker());
else onconnect = async e => e.ports[0].postMessage(await inWorker());`;
http.createServer((req, res) => {
  const js = req.url.startsWith('/worker.js');
  res.writeHead(200, {'content-type': js ? 'text/javascript' : 'text/html', 'cache-control': 'no-store'});
  res.end(js ? WORKER : req.url === '/with' ? `${PAGE}<iframe src="${site('elsewhere')}/"></iframe>` : PAGE);
}).listen(SITE_PORT, '127.0.0.1');

const space = (id, name, color, profile = 0) => ({id, name, emoji: '', color, profile, folders: [], pins: []});
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 5, favorites: [], next_profile_id: 2, profiles: [{id: 1, name: 'Work', color: '#4ea6dc'}],
  spaces: [space(1, 'Home', '#5b8def'), space(2, 'Work', '#7fb2ff', 1)]}}}));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => { ws.addEventListener('open', r); ws.addEventListener('error', r); setTimeout(r, 15000); }), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => {
    const r = await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: true});
    if (r?.result?.exceptionDetails) console.log(`   (${r.result.exceptionDetails.exception?.description?.split('\n')[0]})`);
    return r?.result?.result?.value;
  };
  return c;
}

let child, br, LOG, exited;
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const connect = async match => {
  const t = await until(async () => (await targets()).find(match), 15000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  c.id = t.id;
  return c;
};
async function start(name) {
  LOG = path.join(TMP, `chrome-${name}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--test-type',
    '--disable-audio-output', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
    '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    // Service workers want a secure address, or one named here.
    `--unsafely-treat-insecure-origin-as-secure=${['one', 'two', 'sub.one'].map(site).join(',')}`, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, 'the browser came up'); process.exit(1); }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
async function open(url, extra = {}) {
  const {result} = await br.send('Target.createTarget', {url, ...extra});
  const c = await connect(t => t.id === result?.targetId);
  if (!await until(() => c.eval(`document.readyState === 'complete' && typeof read === 'function'`), 30000)) {
    console.log(`   (${url} didn't load: ${await c.eval(`document.readyState + ' ' + location.href + ' ' + document.body?.innerText.slice(0, 200)`)})`);
  }
  return c;
}
const reload = async c => {
  await c.eval('window.old = true');
  await c.send('Page.reload');
  await until(() => c.eval(`!window.old && document.readyState === 'complete' && typeof read === 'function'`), 10000);
};
const read = (c, quick = false) => c.eval(`read(${quick})`);
const quick = async c => (await read(c, true))?.pixels;

const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const most = (a, b) => a && b && a.length === b.length ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : NaN;
const changed = (a, b) => a.filter((v, i) => v !== b[i]).length;
// A file's pixels as getImageData lists them; every dot here is solid.
function dotsOf(f) {
  const p = decodePng(Buffer.from(f, 'base64')), out = [];
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) { out.push(...p.px(x, y), 255); }
  return out;
}
const alphas = a => a.filter((_, i) => i % 4 === 3);

function exact(o, who) {
  check(same(o?.pixels, o?.drawn), `${who}: its pixels are what was drawn`);
  check(o && ['url', 'blob'].every(k => same(dotsOf(o[k]), o.drawn)), `${who}: and so are its files`);
  check(o && ['worker', 'shared', 'service'].every(k => same(o[k]?.pixels, o.drawn) && same(dotsOf(o[k].file), o.drawn)), `${who}: and in its workers, all three kinds`);
  check(!!o?.webgl && same(o.webgl.shown, o.webgl.want) && same(o.webgl.hidden, o.webgl.want), `${who}: and WebGL's`);
}

// --- off, as it comes --------------------------------------------------------
console.log('>> off, as it comes');
await start('1');
let one = await open(site('one') + '/');
exact(await read(one), 'a site');

// --- the switch ---------------------------------------------------------------
console.log('>> the switch in Settings');
let s = await openSettingsWindow(PORT, {group: 'privacy'});
const row = await until(() => s.eval(`(() => { const r = document.querySelector('#harder-to-recognise-row'); return r && {
    on: document.querySelector('#harder-to-recognise').getAttribute('aria-checked'), head: r.closest('.card').previousElementSibling.textContent,
    label: r.querySelector('.row-label').textContent, sub: r.querySelector('.row-sub').textContent}; })()`), 5000);
check(row?.on === 'false' && row.head === 'Fingerprinting' && row.label === 'Make Loafer harder to recognise' && /harder, not impossible\.$/.test(row.sub),
      `Settings > Privacy > Fingerprinting has it, off (${JSON.stringify(row)})`);
await s.eval(`(() => { const i = document.querySelector('#search'); i.value = 'fingerprint'; i.dispatchEvent(new Event('input')); })(), 1`);
check(!!await until(() => s.eval(`document.querySelector('#harder-to-recognise-row')?.checkVisibility()`)), 'the search finds it');
await s.eval(`(() => { const i = document.querySelector('#search'); i.value = ''; i.dispatchEvent(new Event('input')); })(), 1`);
await s.eval(`document.querySelector('#harder-to-recognise').click(), 1`);
check(!!await until(() => s.eval(`document.querySelector('#harder-to-recognise').getAttribute('aria-checked') === 'true'`)), 'and it goes on');
await closeSettingsWindow(s);

// --- on ------------------------------------------------------------------------
console.log('>> on');
await reload(one);
const a = await read(one);
check(a && !same(a.pixels, a.drawn) && most(a.pixels, a.drawn) <= 3,
      `a canvas's pixels are a little different (${a && changed(a.pixels, a.drawn)} of ${a?.drawn.length} values, by ${a && most(a.pixels, a.drawn)} at most)`);
check(a && alphas(a.pixels).every(v => v === 255), 'every solid dot is still solid');
check(same(a?.again, a?.pixels), 'read twice, the same');
check(a && same(dotsOf(a.url), a.pixels) && same(dotsOf(a.blob), a.pixels), 'its files hold the same picture as its pixels');
check(same(a?.frame, a?.pixels), 'and an empty frame the page made reads the same');
// As a paint site does: read and put back, over and over, here with some dots
// see-through.
const steps = await one.eval(`(() => {
  const k = document.createElement('canvas'); k.width = 200; k.height = 120;
  const x = k.getContext('2d', {willReadFrequently: true}), g = x.createLinearGradient(0, 0, 200, 0);
  g.addColorStop(0, '#306090'); g.addColorStop(1, '#d0a060');
  x.fillStyle = g; x.fillRect(0, 0, 200, 40); x.fillStyle = '#7f8182'; x.fillRect(0, 40, 200, 40);
  const drawn = []; for (let i = 0; i < 200; i++) drawn.push([0x30 + 160 * (i + .5) / 200, 0x60 + 64 * (i + .5) / 200, 0x90 - 48 * (i + .5) / 200]);
  const all = () => x.getImageData(0, 0, 200, 120), first = all();
  const part = x.getImageData(50, 10, 60, 50).data;
  let parts = true;
  for (let j = 0; j < 50; j++) for (let i = 0; i < 240; i++) parts &&= part[j * 240 + i] === first.data[((j + 10) * 200 + 50) * 4 + i];
  for (let n = 0; n < 100; n++) x.putImageData(all(), 0, 0);
  const last = all().data;
  let most = 0; for (let i = 0; i < 200 * 40; i++) for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(last[i * 4 + c] - drawn[i % 200][c]));
  const flat = new Set(); for (let i = 200 * 40; i < 200 * 80; i++) flat.add(last.slice(i * 4, i * 4 + 4).join());
  // Half see-through, where a browser rounds by itself.
  x.clearRect(0, 0, 200, 120); x.globalAlpha = 0.45; x.fillStyle = g; x.fillRect(0, 0, 200, 120); x.globalAlpha = 1;
  const thin = all().data.slice(); for (let n = 0; n < 100; n++) x.putImageData(all(), 0, 0);
  const now = all().data; let moved = 0; for (let i = 0; i < now.length; i++) moved = Math.max(moved, Math.abs(now[i] - thin[i]));
  return {parts, same: last.every((v, i) => v === first.data[i]), most: Math.round(most), flat: flat.size, moved};
})()`);
check(steps?.same && steps.most <= 4 && steps.flat === 1, `read and put back a hundred times, it moves no further (${JSON.stringify(steps)})`);
check(steps?.moved <= 8, `nor does what is half see-through (${steps?.moved})`);
check(steps?.parts === true, 'a part of it reads as it does in the whole');
if (a?.fine) {
  // A half float's steps are 1/2048 just under 1, and the picture is written
  // as half floats twice: read, then changed. Skia rounds to the nearest step
  // on a processor with AVX2 and always down on one without, so each time may
  // cost a whole step: 2 * 255 / 2048, just under a quarter of a value.
  const STEPS = 2 * 255 / 2048 + 0.001;
  const d = most(a.fine, a.drawn), off = most(a.fine, a.pixels);
  check(d > 0.5 && d <= 3 + STEPS && off <= STEPS,
        `read with more than 8 bits a colour, the same change (${d.toFixed(2)} at most, ${off.toFixed(3)} from the 8-bit one)`);
} else {
  console.log('   (more than 8 bits a colour: this Chromium has no such reading)');
}
for (const k of ['worker', 'shared', 'service'])
  check(a && same(a[k]?.pixels, a.pixels) && same(dotsOf(a[k].file), a.pixels), `its ${k === 'worker' ? '' : k + ' '}worker reads the same`);
check(a?.webgl && !same(a.webgl.shown, a.webgl.want) && most(a.webgl.shown, a.webgl.want) <= 3 && same(a.webgl.shown, a.webgl.again),
      `WebGL's own picture is different too, the same twice (${a?.webgl && changed(a.webgl.shown, a.webgl.want)} values)`);
check(a?.webgl && same(a.webgl.hidden, a.webgl.want), 'a buffer of its that isn\'t shown is exact');

const two = await open(site('two') + '/');
const b = await quick(two);
check(!!b && !same(b, a?.pixels) && !same(b, a?.drawn), 'another site gets another picture');
const sub = await open(site('sub.one') + '/');
check(same(await quick(sub), a?.pixels), 'the same site under another name gets the site\'s own');
const inOne = await (await open(site('one') + '/with')).eval('framed'), inTwo = await (await open(site('two') + '/with')).eval('framed');
check(!!inOne && !!inTwo && !same(inOne, inTwo) && !same(inOne, a?.drawn), 'a frame from elsewhere gets another on each site it is in');
const ctx = (await br.send('Target.createBrowserContext')).result?.browserContextId;
const priv = await open(site('one') + '/', {browserContextId: ctx});
const p = await quick(priv);
check(!!p && !same(p, a?.pixels) && !same(p, a?.drawn), 'a private window gets another');
await br.send('Target.disposeBrowserContext', {browserContextId: ctx});
const side = await connect(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
const toSpace = async id => { await side.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`); await sleep(1200); };
await toSpace(2);
const work = await open(site('one') + '/');
const w = await quick(work);
check(!!w && !same(w, a?.pixels) && !same(w, a?.drawn), 'a space with its own logins gets another');
await toSpace(1);

// --- one site ------------------------------------------------------------------
console.log('>> off for one site');
await br.send('Target.activateTarget', {targetId: one.id}); await sleep(800);
const openPanel = async () => {
  if (!await side.eval(`document.querySelector('#site-controls').classList.contains('on')`)) await side.eval(`document.querySelector('#site-controls').click(), 1`);
  const panel = await connect(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
  await until(() => panel.eval(`!!document.querySelector('#ab-row')?.checkVisibility()`), 5000);
  await sleep(300);
  return panel;
};
const closePanel = async () => { if (await side.eval(`document.querySelector('#site-controls').classList.contains('on')`)) await side.eval(`document.querySelector('#site-controls').click(), 1`); await sleep(500); };
let panel = await openPanel();
if (await panel.eval(`document.querySelector('#ab-box').hidden`)) { await panel.eval(`document.querySelector('#ab-row').click(), 1`); await sleep(300); }
const look = () => panel.eval(`(() => { const r = document.querySelector('#ab-recognise'); return {seen: r.checkVisibility(), on: r.getAttribute('aria-checked'),
    after: r.previousElementSibling.id, text: r.querySelector('.two').textContent.trim().replace(/\\s+/g, ' '), reload: !document.querySelector('#reload').hidden}; })()`);
let k = await look();
check(k?.seen && k.on === 'true' && k.after === 'ab-leave' && /^Harder to recognise here ?Turn off if drawings or photos look wrong\.$/.test(k.text),
      `site controls has a switch for the site, on (${JSON.stringify(k)})`);
await panel.eval(`document.querySelector('#ab-recognise').click(), 1`);
k = await until(async () => { const v = await look(); return v?.on === 'false' && v.reload && v; }, 4000);
check(!!k, 'off, it offers a reload');
await closePanel();
await reload(one);
exact(await read(one), 'the site, off');
await reload(sub);
check(same(await quick(sub), a?.drawn), 'and under its other name');
await reload(two);
check(same(await quick(two), b), 'the other site is as before');

// --- a restart, and the ad blocker off ------------------------------------------
await quitCleanly(child, LOG, check, 'the first', () => br.send('Browser.close'));
const prefsFile = path.join(PROFILE, 'Default', 'Preferences');
const saved = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
check(saved.loafer?.recognise?.enabled === true && JSON.stringify(saved.loafer.recognise.sites_off) === '{"one.test":true}',
      `kept: on, and the one site it is off for (${JSON.stringify(saved.loafer?.recognise)})`);
saved.loafer.adblock = {...saved.loafer.adblock, enabled: false};
fs.writeFileSync(prefsFile, JSON.stringify(saved));
console.log('>> after a restart');
await start('2');
one = await open(site('one') + '/');
check(same(await quick(one), a?.drawn), 'the site it was turned off for reads exactly');
const next = await open(site('two') + '/');
const n = await quick(next);
check(!!n && !same(n, b) && !same(n, a?.drawn), 'the other site gets another picture than before');
const side2 = await connect(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
await sleep(800);
await side2.eval(`document.querySelector('#site-controls').click(), 1`);
panel = await connect(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
k = await until(async () => { const v = await look(); return v?.seen && v.on === 'true' && v; }, 15000) ?? await look();
check(k?.seen && k.on === 'true' && k.after === 'ab-row', `with the ad blocker off, the site's switch is still there (${JSON.stringify(k)})`);
await quitCleanly(child, LOG, check, 'the second', () => br.send('Browser.close'));

if (failures) console.log(`  (profile and logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
