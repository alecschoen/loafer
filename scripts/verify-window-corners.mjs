#!/usr/bin/env node
// The window's four outer corners (LOAF-56): rounded on a restored window,
// at the page's radius plus the margin; square when maximised or fullscreen.
// Upstream rounds only the top two, and Loafer's space background used to
// paint square over those as well. Read from the headless platform's window
// dumps (--ozone-dump-file), where a see-through pixel is black (0,0,0).
//
//   node scripts/verify-window-corners.mjs <devtools-port> <dump-dir> <radius>
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, dumpDir, radiusArg] = process.argv.slice(2);
if (!port || !dumpDir || !radiusArg) { console.error('usage: see the header'); process.exit(2); }
const RADIUS = +radiusArg;
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {ready, send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// The browser window's latest frame: the newest large dump (bubbles are
// windows of their own, smaller). A read can catch one half-written.
async function frame() {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
          .map(f => ({f, t: fs.statSync(`${dumpDir}/${f}`).mtimeMs, s: fs.statSync(`${dumpDir}/${f}`).size}))
          .filter(x => x.s > 20000).sort((a, b) => b.t - a.t);
      const img = decodePng(fs.readFileSync(`${dumpDir}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(250);
  }
  throw new Error(`no window dump in ${dumpDir}`);
}
const settle = () => sleep(1500);
const clear = p => p[0] === 0 && p[1] === 0 && p[2] === 0;

// Each corner: a pixel 4px in from both edges -- past the frame's thin edge
// line, and where the square window painted the space colour -- and one well
// inside the curve (along the diagonal of a radius-sized square).
function corners(img) {
  const W = img.width - 1, H = img.height - 1, d = Math.round(RADIUS * 0.6), e = 4;
  return {
    'top left': {corner: img.px(e, e), inside: img.px(d, d)},
    'top right': {corner: img.px(W - e, e), inside: img.px(W - d, d)},
    'bottom left': {corner: img.px(e, H - e), inside: img.px(d, H - d)},
    'bottom right': {corner: img.px(W - e, H - e), inside: img.px(W - d, H - d)},
  };
}
function rounded(img, what) {
  for (const [name, c] of Object.entries(corners(img))) {
    check(clear(c.corner) && !clear(c.inside),
          `${what}: the ${name} corner is rounded -- see-through in it, painted inside the curve (${hex(c.corner)} / ${hex(c.inside)})`);
  }
}
function square(img, what) {
  const all = Object.entries(corners(img));
  const bad = all.filter(([, c]) => clear(c.corner)).map(([n]) => n);
  check(bad.length === 0, `${what}: square, painted right into all four corners${bad.length ? ` (see-through: ${bad.join(', ')})` : ''}`);
}

const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
let page = null;
for (let i = 0; i < 40 && !page; i++) {
  page = (await (await fetch(`${base}/json/list`)).json()).find(t => t.type === 'page' && !(t.url || '').startsWith('chrome://loafer'));
  if (!page) await sleep(300);
}
const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: page.id})).result;
const state = async s => {
  await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: s}});
  await sleep(2000);
  return (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds?.windowState;
};
await sleep(2500);

// --- restored ------------------------------------------------------------------
rounded(await frame(), 'restored');

// --- maximised and fullscreen: square ------------------------------------------
if (await state('maximized') === 'maximized') {
  await settle();
  square(await frame(), 'maximised');
} else {
  console.log('  skip maximised (the window state didn\'t change on this platform)');
}
await state('normal');
if (await state('fullscreen') === 'fullscreen') {
  await settle();
  square(await frame(), 'fullscreen');
} else {
  console.log('  skip fullscreen (the window state didn\'t change on this platform)');
}
await state('normal');
await settle();
rounded(await frame(), 'restored again');

// --- a gradient space: the same shape ----------------------------------------------
{
  let sidebar = null;
  for (let i = 0; i < 40 && !sidebar; i++) {
    sidebar = (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
    if (!sidebar) await sleep(300);
  }
  const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready;
  const sheet = spaceSheet(expr => ev(c, expr));
  await sheet.openNew();
  await sheet.fill({name: 'Glow', color: '#e06c75', gradient: true});
  await sheet.save();
  await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Glow'`);
  await settle();
  rounded(await frame(), 'a gradient space');
}

process.exit(failures ? 1 : 0);
