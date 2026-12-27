#!/usr/bin/env node
// Platforms: linux win
// The margin around the page, from a slider (LOAF-250). Settings > Look and
// feel > "Space around the page" shows 14 px on a fresh profile, and the
// page's card sits 14 DIPs from the window's edges (UI DevTools' bounds).
// At the left it meets the sidebar, with no margin (LOAF-597). Dragged to
// 24, the card moves to 24 at once -- top, right and bottom -- and a split's
// gap and divider are 24 wide; to 6, all of it 6. It holds through a restart
// (Local State).
//
// The divider keeps its width as a set preferred size, refreshed by
// BrowserView::LoaferContentMarginChanged. verify-sidebar.sh measures the
// framing against kDefaultContentMargin.
//
//   node scripts/verify-margin-slider.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the pages) and <port>+2 (UI DevTools).
// Its own browser, twice, on a throwaway profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-margin-'));
const PROFILE = path.join(TMP, 'profile');
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${req.url.slice(1) || 'root'}</title><p>${req.url}`);
}).listen(PAGE_PORT, '127.0.0.1');

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; };

// --- The views (as verify-split.mjs reads them) ---------------------------------
let ui = null;
const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
async function props(n) {
  const r = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result || {};
  const view = {};
  for (const m of (r.matchedCSSRules || [])) {
    if (m.rule?.selectorList?.selectors?.[0]?.text === 'Layer') continue;
    for (const p of (m.rule?.style?.cssProperties || [])) view[p.name] = p.value;
  }
  return {x: +view.X, y: +view.Y, w: +view.Width, h: +view.Height, visible: view.Visible === 'true'};
}
async function views() {
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let bv = null;
  const find = n => { if (!bv && cls(n) === 'BrowserView') bv = n; for (const c of (n.children || [])) find(c); };
  find(doc);
  if (!bv) return null;
  const out = {bv: await props(bv), all: []};
  const walk = async (n, ox, oy, shown) => {
    const p = await props(n);
    const v = {cls: cls(n), x: ox + p.x, y: oy + p.y, w: p.w, h: p.h, visible: shown && p.visible && p.w > 0 && p.h > 0};
    out.all.push(v);
    for (const ch of (n.children || [])) await walk(ch, v.x, v.y, v.visible);
  };
  for (const ch of (bv.children || [])) await walk(ch, 0, 0, true);
  const of = c => out.all.filter(v => v.cls === c && v.visible);
  out.card = of('MultiContentsView')[0];
  out.halves = of('ContentsContainerView');
  out.divider = of('MultiContentsResizeArea')[0];
  out.sidebar = out.all.find(v => v.cls === 'LoaferSidebarWebView');
  return out;
}
// The card's margins: top, right, bottom, and left from the sidebar's edge,
// which it starts at whatever the margin is (LOAF-597).
async function margins() {
  const v = await views();
  if (!v?.card) return null;
  const c = v.card;
  return {top: c.y, right: v.bv.w - (c.x + c.w), bottom: v.bv.h - (c.y + c.h),
          left: v.sidebar ? c.x - (v.sidebar.x + v.sidebar.w) : null};
}
// Windows (LOAF-471): with the sidebar docked the card's top is the caption
// strip's bottom, 32, when the margin is less -- set once the browser is up.
let STRIP = 0;
const all = (m, n) => m && m.top === Math.max(n, STRIP) && m.right === n && m.bottom === n;

let child = null, exited = true, br = null, LOG = '';
async function launch(label) {
  LOG = path.join(TMP, `${label}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  if (/Windows/.test(version['User-Agent'] || '')) STRIP = 32;
  br = cdp(version.webSocketDebuggerUrl);
  await br.ready;
  await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ui.ready; await ui.send('DOM.enable'); await ui.send('CSS.enable');
  await sleep(1500);
}
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
async function key(page, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}

// ---------------------------------------------------------------------------
await launch('first');
await br.send('Target.createTarget', {url: `${SITE}/a`});
const aT = await until(async () => (await targets()).find(t => t.url === `${SITE}/a` && t.title === 'a'));
const pa = await attach(aT);
await sleep(800);
let m = await until(async () => { const x = await margins(); return all(x, 14) ? x : null; }, 6000) || await margins();
check(all(m, 14) && m.left === 0, `a fresh profile: the page's card 14 from every edge, beside the sidebar at the left (${JSON.stringify(m)})`);

await key(pa, ',', 'Comma', 188, 2);
const st = await attach(await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings'))));
await until(() => st.eval(`document.documentElement.classList.contains('ready')`));
await st.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
await until(() => st.eval(`!!document.querySelector('#content-margin')`));
await sleep(500);
const slider = () => st.eval(`({value: document.getElementById('content-margin').value, label: document.getElementById('content-margin-value').textContent})`);
let s = await slider();
check(s.value === '14' && s.label === '14 px', `Settings > Look and feel: "Space around the page" at 14 px (${JSON.stringify(s)})`);
const drag = n => st.eval(`(() => { const r = document.getElementById('content-margin'); r.value = '${n}';
    r.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);

await drag(24);
m = await until(async () => { const x = await margins(); return all(x, 24) ? x : null; }, 5000) || await margins();
check(all(m, 24) && m.left === 0, `dragged to 24: the card moves to 24 from the other edges at once, the sidebar as it was (${JSON.stringify(m)})`);
check((await slider()).label === '24 px', 'and the slider says 24 px');

// A split: Alt+Shift+N, an address. To the page, its window in front again:
// on Windows (LOAF-473) a key sent to a page whose window isn't active is
// dropped, and Settings' window is.
await pa.send('Page.bringToFront');
await until(() => pa.eval('document.hasFocus()'), 3000);
await key(pa, 'N', 'KeyN', 78, 1 | 8);
const bar = await attach(await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar'))));
await until(() => bar.eval(`document.visibilityState === 'visible'`));
await sleep(700);
await bar.eval(`(() => { const i = document.getElementById('input'); i.value = '${SITE}/b'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
await sleep(300);
await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
let v = await until(async () => { const x = await views(); return x?.halves.length === 2 ? x : null; }, 8000);
const gapOf = x => { const [p, q] = [...x.halves].sort((a, b) => a.x - b.x); return q.x - (p.x + p.w); };
check(!!v && gapOf(v) === 24 && v.divider?.w === 24, `a split: its gap and divider are 24 wide (${v ? `gap ${gapOf(v)}, divider ${v.divider?.w}` : 'no split'})`);

await drag(6);
m = await until(async () => { const x = await margins(); return all(x, 6) ? x : null; }, 5000) || await margins();
v = await views();
check(all(m, 6) && m.left === 0, `dragged to 6: the card 6 from those edges (${JSON.stringify(m)})`);
check(!!v && gapOf(v) === 6 && v.divider?.w === 6, `and the split's gap and divider 6 (${v ? `gap ${gapOf(v)}, divider ${v.divider?.w}` : 'no split'})`);
await quitCleanly(child, LOG, check, 'margin slider (first)', () => br.send('Browser.close'));

await launch('second');
await sleep(1500);
m = await until(async () => { const x = await margins(); return all(x, 6) ? x : null; }, 6000) || await margins();
check(all(m, 6), `after a restart it's still 6 (${JSON.stringify(m)})`);
await quitCleanly(child, LOG, check, 'margin slider (second)', () => br.send('Browser.close'));

console.log(failures ? `\n${failures} margin-slider check(s) failed` : '\nall margin-slider checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
