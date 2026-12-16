#!/usr/bin/env node
// Platforms: linux win
// A new instance starts as an empty window: its only tab is the hidden
// placeholder, not a "New tab" tab, and the placeholder becomes a real tab
// the moment it navigates (LOAF-65). Launched with no URL at all.
//
// The empty page shows a lighter shade of the space colour, follows a colour
// change, and the tint is gone once the tab becomes a real page (LOAF-66).
// Colours are read from the rendered page itself: a 1x1 screenshot.
//
//   node scripts/verify-startup.mjs <devtools-port> <url-to-navigate-to> <lighten>
import zlib from 'node:zlib';
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, gotoUrl, lightenArg] = process.argv.slice(2);
if (!port || !gotoUrl || !lightenArg) { console.error('usage: verify-startup.mjs <port> <url> <lighten>'); process.exit(2); }
const LIGHTEN = +lightenArg;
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
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(200); }
  return false;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());

// One pixel of the page, as #rrggbb. PNG decoding for a 1x1 image: inflate
// the IDAT data; each row starts with a filter byte (0 for a single pixel).
async function pixel(c) {
  const r = await c.send('Page.captureScreenshot', {format: 'png', clip: {x: 40, y: 40, width: 1, height: 1, scale: 1}});
  const png = Buffer.from(r.result.data, 'base64');
  let off = 8, idat = [], colorType = 6;
  while (off < png.length) {
    const len = png.readUInt32BE(off), type = png.toString('ascii', off + 4, off + 8);
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') colorType = data[9];
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = raw.subarray(1, colorType === 2 ? 4 : 5);
  return '#' + [...px.subarray(0, 3)].map(n => n.toString(16).padStart(2, '0')).join('');
}
// The space colour blended towards white, rounded as color_utils::AlphaBlend.
const tint = (hex, t) => '#' + [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
    .map(v => Math.round(255 * t + v * (1 - t)).toString(16).padStart(2, '0')).join('');
const near = (a, b) => [1, 3, 5].every(i => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 2);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, 'sidebar present'); process.exit(1); }
const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
await sleep(2000);

const pages = (await targets()).filter(t => t.type === 'page');
check(pages.length === 1 && pages[0].url.startsWith('about:blank'),
      `a plain launch opens one blank tab, not the new tab page (${JSON.stringify(pages.map(p => p.url))})`);
const rows = await ev(c, `document.querySelectorAll('.today-list .tab:not(.pin-slot)').length`);
check(rows === 0, `the sidebar lists no tabs: the window reads as empty (${rows} rows)`);

// The address chip shows a hint, not an address, while nothing is on screen
// (LOAF-71): it used to keep a leftover mock address with a padlock.
const chip = () => ev(c, `(() => { const c = document.querySelector('.urlchip');
  return {empty: c.classList.contains('empty'), host: c.querySelector('.host').textContent.trim(),
          lock: c.querySelector('.lock').textContent.trim()}; })()`);
let ch = await chip();
check(ch.empty && ch.host === 'Search…' && ch.lock === '',
      `the empty window's address chip shows a hint, not an address (${JSON.stringify(ch)})`);

const pc = cdp(pages[0].webSocketDebuggerUrl); await pc.ready;

// The empty page is a lighter shade of the space colour.
const accent = async () => String(await ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`)).toLowerCase();
const space = await accent();
const want = tint(space, LIGHTEN);
const got = await pixel(pc);
check(near(got, want), `the empty page is a lighter shade of the space colour (${space} -> want ${want}, got ${got})`);

// While the space sheet is open the empty page previews the draft colour,
// and Cancel puts the space's own back (LOAF-73): the preview goes through
// the browser, not just the sidebar.
const sheet = spaceSheet(expr => ev(c, expr));
await sheet.openEdit();
const trial = String(await ev(c, `(() => { const sw = [...document.querySelectorAll('#swatches .swatch')]
    .find(b => b.title.toLowerCase() !== ${JSON.stringify(space)}); sw.click(); return sw.title; })()`)).toLowerCase();
await sleep(800);
const previewed = await pixel(pc);
check(near(previewed, tint(trial, LIGHTEN)), `the sheet previews ${trial} on the empty page before saving (got ${previewed})`);
await sheet.cancel();
await sleep(800);
const restored = await pixel(pc);
check(near(restored, want), `Cancel puts the space's own colour back (want ${want}, got ${restored})`);

// It follows a saved colour change.
await sheet.openEdit();
const picked = String(await ev(c, `(() => { const sw = document.querySelectorAll('#swatches .swatch')[3]; sw.click(); return sw.title; })()`)).toLowerCase();
await sheet.save();
await sleep(800);
const want2 = tint(picked, LIGHTEN);
const got2 = await pixel(pc);
check(picked !== space && near(got2, want2), `after saving ${picked} the empty page follows (want ${want2}, got ${got2})`);

// Deleting the active space moves the window to another space; the empty
// page must follow by itself, not keep the deleted space's colour until a
// manual switch (LOAF-67).
const spaceCount = async () => await ev(c, `document.querySelectorAll('#spaces .sp[data-space]').length`);
const before = await spaceCount();
const doomed = '#c678dd';
await sheet.create('Doomed', {color: doomed});
await until(async () => await spaceCount() === before + 1);
await sleep(800);
const inDoomed = await pixel(pc);
check(near(inDoomed, tint(doomed, LIGHTEN)), `a new space's colour reaches the empty page (${doomed} -> ${inDoomed})`);
await sheet.remove();
await until(async () => await spaceCount() === before);
await sleep(800);
const fallback = await accent();
const afterDelete = await pixel(pc);
check(fallback !== doomed && near(afterDelete, tint(fallback, LIGHTEN)),
      `after deleting it, the empty page takes the next space's colour by itself (${fallback} -> want ${tint(fallback, LIGHTEN)}, got ${afterDelete})`);

// Navigating the placeholder makes it an ordinary tab, without the tint.
await pc.send('Page.navigate', {url: gotoUrl});
check(await until(async () => await ev(c, `document.querySelectorAll('.today-list .tab:not(.pin-slot)').length`) === 1),
      'once it navigates, the startup tab shows up as a real tab');
ch = await chip();
check(!ch.empty && ch.host === new URL(gotoUrl).host,
      `then the chip shows that page's address (${JSON.stringify(ch)})`);
await sleep(800);
const got3 = await pixel(pc);
check(!near(got3, want2), `the real page it became is not tinted (${got3})`);

process.exit(failures ? 1 : 0);
