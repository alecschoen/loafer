#!/usr/bin/env node
// Web pages' default scrollbar (LOAF-104): Chromium's overlay scrollbar --
// thin, no track, no arrows, taking no room -- with its thumb in the window's
// space colour, readable on the page whatever the space; and nothing a page
// sets for itself overridden.
//
//   node scripts/verify-scrollbars.mjs <devtools-port> <ui-devtools-port> <dump-dir>
// Run by verify-sidebar.sh against a launch with a page open, UI DevTools
// (where the page is on screen) and window dumps (what the thumb looks like).
// What this checks: the scrollbar takes no room (overlay), and a page's own
// ::-webkit-scrollbar and scrollbar-color are drawn as authored. The thumb's
// space colour isn't checked here: headless shows the overlay thumb only in
// its load flash, before a fresh profile has any space theme, and not again
// on hover -- it read grey, or nothing, while the real window shows the space
// colour (Alec checked it on screen, 2026-09-24). scrollbar-color bars are
// always drawn, so that check does see its thumb.
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, uiPort, dumpDir] = process.argv.slice(2);
if (!port || !uiPort || !dumpDir) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// Relative luminance, as WCAG (and color_utils) count it.
const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
const pageT = await until(async () => (await targets()).find(t => t.type === 'page' && /^https?:/.test(t.url || '')), 10000);
if (!sidebarT || !pageT) { check(false, 'the sidebar and a page are up'); process.exit(1); }
const sidebar = cdp(sidebarT.webSocketDebuggerUrl); await sidebar.ready;
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;
await sleep(1500);

// Where the page is on screen, and the window's origin for the dump.
async function bounds() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    if (attr(n, 'class') === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {win: await b(found.win)};
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) out.page = r; }
  ui.close();
  return out;
}

// A long page with |css|, loaded in the tab.
const longPage = css => 'data:text/html,' + encodeURIComponent(
    `<!doctype html><style>html,body{margin:0;background:#fff}${css}</style><div style="height:8000px"></div>`);
async function load(css) {
  await page.send('Page.navigate', {url: longPage(css)});
  await until(() => page.eval(`document.readyState === 'complete' && document.body.scrollHeight > 5000`));
  await sleep(500);
}
const gutter = () => page.eval('innerWidth - document.documentElement.clientWidth');

// The thumb as drawn: scroll, then over the frames that follow, the pixels in
// the page's rightmost columns that aren't the white page. The darkest of the
// frame with the most of them.
async function thumb() {
  const b = await bounds();
  const ox = b.win.x, oy = b.win.y;
  const x0 = b.page.x + b.page.width - 14 - ox, x1 = b.page.x + b.page.width - 1 - ox;
  const y0 = b.page.y + 8 - oy, y1 = b.page.y + b.page.height - 8 - oy;
  await page.eval('window.scrollBy(0, 1500), 1');
  // The pointer onto the scrollbar, in page coordinates, from the middle.
  const [w, h] = [await page.eval('innerWidth'), await page.eval('innerHeight')];
  const move = (x, y) => page.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
  await move(Math.round(w / 2), Math.round(h / 2));
  await sleep(100);
  for (let i = 0; i < 4; i++) {
    await move(w - 4, Math.round(h / 2) + i * 10);
    await sleep(40);
  }
  let best = null, last = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 900) {
    try {
      const f = fs.readdirSync(dumpDir).filter(n => n.endsWith('.png'))
          .map(n => ({n, t: fs.statSync(`${dumpDir}/${n}`).mtimeMs})).sort((a, c) => c.t - a.t)[0];
      if (f && f.t !== last) {
        last = f.t;
        const img = decodePng(fs.readFileSync(`${dumpDir}/${f.n}`));
        if (img.width >= 1000) {
          const px = [];
          for (let y = y0; y < y1; y += 2) {
            for (let x = x0; x <= x1; x++) {
              const p = img.px(x, y);
              if (255 * 3 - (p[0] + p[1] + p[2]) > 60) px.push(p);
            }
          }
          if (!best || px.length > best.length) best = px;
        }
      }
    } catch {}
    await sleep(20);
  }
  if (!best || best.length < 20) return null;
  // The thumb's body, not its anti-aliased edge: the pixels furthest from white.
  best.sort((p, q) => luminance(p) - luminance(q));
  const core = best.slice(0, Math.max(10, Math.floor(best.length / 4)));
  const avg = [0, 1, 2].map(i => Math.round(core.reduce((s, p) => s + p[i], 0) / core.length));
  return {colour: avg, count: best.length};
}
const reddish = c => c && c[0] - c[2] > 40;

// --- Overlay: no room taken -------------------------------------------------------
const sheet = spaceSheet(expr => sidebar.eval(expr));
await sheet.edit({color: '#61afef'});  // a space theme applied, as in use
await sleep(1500);
await load('');
check(await gutter() === 0, `an unstyled page's scrollbar takes no room: overlay (${await gutter()}px)`);

// --- What a page sets stays -----------------------------------------------------------
await load('::-webkit-scrollbar{width:20px}::-webkit-scrollbar-thumb{background:#0a0}');
check(await gutter() === 20, `a page's ::-webkit-scrollbar is drawn as authored: 20px (${await gutter()}px)`);
await load('html{scrollbar-color:#e00 #eee}');
{
  const t = await thumb();
  check(t && reddish(t.colour), `a page's scrollbar-color wins over the space colour: red thumb (${t ? hex(t.colour) : 'none seen'})`);
}

// Back to the seeded colour for anything after this.
await sheet.edit({color: '#5b8def'});

process.exit(failures ? 1 : 0);
