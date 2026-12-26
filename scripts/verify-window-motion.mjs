#!/usr/bin/env node
// The window's own motion: the colour cross-fading on a space switch
// (LOAF-341) and the docked sidebar sliding away and back (LOAF-342).
//
//   - slowed eight times (--loafer-motion-scale=8, 1.6 s for 200 ms): a space
//     switch shows the window between the two colours -- the right margin in
//     a window dump, neither the old space's nor the new one's -- and then the
//     new one; a gradient's two ends each on their way, top and bottom.
//     Ctrl+S, and the sidebar's ▯, slide the sidebar out to the left at its
//     docked width while the page's card grows, its left edge between the two
//     places and only ever moving one way, the page's margin coming in with it; the
//     end states as verify-framing has them (the hidden sidebar's hot zone,
//     the margin wide; the page beside it); Ctrl+S again, the reverse. View
//     bounds over UI DevTools.
//   - reduced motion (--force-prefers-reduced-motion, slowed the same): the
//     colour still fades, over 120 ms; the sidebar doesn't move -- hiding,
//     the page keeps its place while the sidebar fades, then takes the room;
//     showing, the page makes room at once -- never a width in between.
//   - --loafer-no-animations, as the suite runs: the colour and the layout
//     change at once.
//
//   node scripts/verify-window-motion.mjs <chrome binary> <port> <ui-devtools-port>
//
// Its own browser, three times.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [BIN, portArg, uiPortArg] = process.argv.slice(2);
if (!BIN || !portArg || !uiPortArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = +uiPortArg;
const MARGIN = 14;  // kDefaultContentMargin
const SCALE = 8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-window-motion-'));
const LOG = path.join(TMP, 'chrome.log');
const PAGE = 'data:text/html,<title>page</title><body style="background:%23fff;margin:0">page';
let child = null, exited = false, dumpDir = '';
async function launch(extra, name) {
  const profile = path.join(TMP, name);
  dumpDir = path.join(TMP, `${name}-dump`);
  fs.mkdirSync(profile);
  fs.mkdirSync(dumpDir);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`, `--ozone-dump-file=${dumpDir}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', PAGE,
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); }),
             close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(match, ms = 10000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
async function closeBrowser(label) {
  ui?.close();
  ui = null;
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
}

// The window's latest frame: the newest big dump (menus and bubbles are
// windows of their own, smaller). A read can catch one half-written; try
// again.
async function frame() {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
          .map(f => ({f, t: fs.statSync(`${dumpDir}/${f}`).mtimeMs, s: fs.statSync(`${dumpDir}/${f}`).size}))
          .filter(x => x.s > 20000).sort((a, b) => b.t - a.t);
      const img = decodePng(fs.readFileSync(`${dumpDir}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(100);
  }
  throw new Error(`no window dump in ${dumpDir}`);
}
// The right margin, halfway down, and near the top and bottom (past the
// window's rounded corners).
const EDGE = 40;
const margins = img => ({mid: img.px(img.width - 6, Math.round(img.height / 2)),
                         top: img.px(img.width - 6, EDGE), bottom: img.px(img.width - 6, img.height - EDGE)});

// Views over UI DevTools: screen bounds of the BrowserView, the sidebar's
// region and the page's card. It takes one connection at a time, and one
// opened per question was refused as often as not while the last was still
// closing: one connection per launch, made again if it goes.
let ui = null;
const within = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('UI DevTools timed out'); })]);
async function views() {
  for (let i = 0; i < 20; i++) {
    try {
      if (!ui) {
        const c = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
        await within(c.ready, 5000);
        ui = c;
      }
      return await within(viewsOn(ui), 5000);
    } catch {
      ui?.close();
      ui = null;
      await sleep(200);
    }
  }
  throw new Error(`UI DevTools on ${UI_PORT} never answered`);
}
async function viewsOn(c) {
  const doc = (await c.send('DOM.getDocument', {depth: -1})).result?.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {};
  const walk = n => {
    const k = attr(n, 'class');
    if (k === 'BrowserView' && !found.bv) found.bv = n;
    if (k === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (k === 'MultiContentsView' && !found.page) found.page = n;
    (n.children || []).forEach(walk);
  };
  if (doc) walk(doc);
  const bounds = async n => n ? (await c.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen : null;
  // The page and the region read back to back: a layout between the two
  // reads puts them a frame apart.
  const [region, pageBounds] = await Promise.all([bounds(found.region), bounds(found.page)]);
  const out = {t: Date.now(), bv: await bounds(found.bv), region, page: pageBounds};
  if (!out.bv || !out.region || !out.page) throw new Error('views not found');
  return out;
}
// Samples |fn| as fast as it answers for |ms|.
async function sample(fn, ms) {
  const out = [];
  const end = Date.now() + ms;
  while (Date.now() < end) { try { out.push(await fn()); } catch {} await sleep(30); }
  return out;
}

let sidebar = null, page = null, sheet = null;
async function connect() {
  sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  page = await attach(t => t.type === 'page' && (t.url || '').startsWith('data:'));
  if (!sidebar || !page) { check(false, 'the sidebar and the page are up'); process.exit(1); }
  await until(() => sidebar.eval(`!!document.querySelector('#spaces .sp[data-space]')`));
  sheet = spaceSheet(expr => sidebar.eval(expr));
  await sleep(1500);
}
const accent = () => sidebar.eval(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()`);
const dotColour = sel => sidebar.eval(`(() => { const m = getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor.match(/\\d+/g);
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); })()`);
const switchTo = i => sidebar.eval(`document.querySelectorAll('#spaces .sp[data-space]')[${i}].click(), 1`);
// The headless platform presents a change to the window's own paint once
// something else in the window draws (LOAF-130): the sidebar page draws a
// frame each frame meanwhile, a faint tint on and off, over its own area
// only -- the right margin read here is the window's alone.
const keepDrawing = ms => sidebar.eval(`(() => { const end = performance.now() + ${ms}; let on = false;
    const f = () => { on = !on; document.body.style.backgroundColor = on ? 'rgba(0, 0, 0, .01)' : '';
      if (performance.now() < end) requestAnimationFrame(f); else document.body.style.backgroundColor = ''; };
    requestAnimationFrame(f); return 1; })()`);
const ctrlS = async () => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83});
  }
};
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);

// Spaces to switch between: the first one, a coral one and a coral gradient.
// Made at full speed is not possible (the switch to each new space fades),
// so each is waited out.
async function makeSpaces(settleMs) {
  await sheet.create('Coral', {color: '#e06c75'});
  await sleep(settleMs);
  await sheet.openNew();
  await sheet.fill({name: 'Glow', color: '#e06c75', gradient: true});
  const ends = [await dotColour('#cdot'), await dotColour('#cdot2')];
  await sheet.save();
  await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Glow'`);
  await sleep(settleMs);
  return ends;
}

// =============================================================================
// 1: slowed eight times
// =============================================================================
console.log(`>> --loafer-motion-scale=${SCALE}`);
await launch([`--loafer-motion-scale=${SCALE}`], 'slow');
await connect();
const FADE = 200 * SCALE;
{
  const [from, to] = await makeSpaces(FADE + 800);
  // --- LOAF-341: a solid switch --------------------------------------------
  await switchTo(0);
  await sleep(FADE + 800);
  // Settled on the first space: two frames apart the same, and not coral.
  await keepDrawing(600);
  const a = margins(await frame()).mid;
  await sleep(400);
  const a2 = margins(await frame()).mid;
  check(diff(a, a2) <= 2 && diff(a, rgb('#e06c75')) > 40, `settled on the first space's colour (${hex(a)}, ${hex(a2)})`);
  await keepDrawing(FADE + 600);
  const t0 = Date.now();
  await switchTo(1);
  const seen = await sample(async () => ({t: Date.now() - t0, ...margins(await frame())}), FADE + 600);
  const coral = rgb('#e06c75');
  const mids = seen.filter(s => s.t < FADE && diff(s.mid, a) > 12 && diff(s.mid, coral) > 12);
  check(mids.length > 0,
        `mid-switch the margin is between the two colours (${mids.slice(0, 3).map(s => `${s.t} ms ${hex(s.mid)}`).join(', ') || seen.slice(0, 6).map(s => `${s.t} ms ${hex(s.mid)}`).join(', ')})`);
  const early = seen.find(s => s.t > 100);
  check(!!early && diff(early.mid, coral) > 12, `it doesn't snap: ${early?.t} ms in, ${early && hex(early.mid)}, not yet #e06c75`);
  await sleep(400);
  const end = margins(await frame()).mid;
  check(diff(end, coral) <= 3, `and ends on the new space's colour (${hex(end)})`);

  // --- LOAF-341: to a gradient ---------------------------------------------
  await keepDrawing(FADE + 600);
  const t1 = Date.now();
  await switchTo(2);
  const grad = await sample(async () => ({t: Date.now() - t1, ...margins(await frame())}), FADE + 600);
  const [f, g] = [rgb(from), rgb(to)];
  const gmid = grad.filter(s => s.t < FADE && diff(s.top, coral) > 6 && diff(s.top, f) > 6 &&
                                diff(s.bottom, coral) > 6 && diff(s.bottom, g) > 6);
  check(gmid.length > 0,
        `to a gradient, both ends on their way at once (${gmid.slice(0, 2).map(s => `${s.t} ms ${hex(s.top)} / ${hex(s.bottom)}`).join(', ') || 'none'}; ends ${from} / ${to})`);
  await sleep(400);
  const ge = margins(await frame());
  check(diff(ge.top, f) < diff(ge.top, g) && diff(ge.bottom, g) < diff(ge.bottom, f) && diff(ge.top, ge.bottom) > 20,
        `and ends on the gradient (${hex(ge.top)} -> ${hex(ge.bottom)})`);
  await switchTo(0);
  await sleep(FADE + 800);
}

// --- LOAF-342: Ctrl+S, slowed -------------------------------------------------
const SLIDE = 200 * SCALE;
async function slideCheck(hide) {
  const before = await views();
  const t0 = Date.now();
  await hide();
  const seen = await sample(views, SLIDE + 700);
  await sleep(500);
  const after = await views();
  return {before, after, seen: seen.filter(s => s.page && s.region).map(s => ({...s, t: s.t - t0}))};
}
let docked = null, hidden = null;
{
  const r = await slideCheck(ctrlS);
  docked = r.before; hidden = r.after;
  const w = docked.region.width;
  check(w >= 150 && docked.page.x === docked.region.x + w, `docked: the sidebar ${w} px wide, up to the page`);
  check(hidden.region.width === MARGIN && hidden.page.x === hidden.region.x + MARGIN,
        `Ctrl+S ends as before: the hot zone ${hidden.region.width} px wide, the page at the margin (${hidden.page.x - hidden.bv.x})`);
  const mid = r.seen.filter(s => s.t < SLIDE && between(s.page.x, hidden.page.x, docked.page.x));
  check(mid.length > 0, `mid-slide the page's edge is between the two (${mid.slice(0, 4).map(s => `${s.t} ms x=${s.page.x - s.bv.x}`).join(', ') || r.seen.slice(0, 6).map(s => `${s.t} ms x=${s.page.x - s.bv.x}`).join(', ')})`);
  // Most frames: the page and the region are two reads, now and then a
  // frame apart.
  // The margin at the page's left comes in as the sidebar goes: as much of it
  // as the sidebar is away.
  const marginAt = s => MARGIN * (docked.region.x - s.region.x) / w;
  const kept = mid.filter(s => s.region.x < docked.region.x &&
                               Math.abs(s.page.x - (s.region.x + s.region.width) - marginAt(s)) <= 2);
  check(mid.length > 0 && mid.every(s => s.region.width === w) && kept.length >= mid.length * 0.75,
        `...the sidebar at its docked width, moved left, the page's margin coming in beside it (${kept.length} of ${mid.length}; ${mid.slice(0, 3).map(s => `x=${s.region.x - s.bv.x} w=${s.region.width}`).join(', ')})`);
  const xs = r.seen.map(s => s.page.x);
  check(xs.every((x, i) => i === 0 || x <= xs[i - 1]), `the page's edge only moves left (${[...new Set(xs.map(x => x - docked.bv.x))].join(' ')})`);
}
{
  const r = await slideCheck(ctrlS);
  const mid = r.seen.filter(s => s.t < SLIDE && between(s.page.x, hidden.page.x, docked.page.x));
  check(mid.length > 0, `Ctrl+S again slides it back: the page's edge between (${mid.slice(0, 4).map(s => `${s.t} ms x=${s.page.x - s.bv.x}`).join(', ') || 'none'})`);
  const xs = r.seen.map(s => s.page.x);
  check(xs.every((x, i) => i === 0 || x >= xs[i - 1]), 'the page\'s edge only moves right');
  check(r.after.page.x === docked.page.x && r.after.region.width === docked.region.width && r.after.region.x === docked.region.x,
        `and ends docked as before (page x ${r.after.page.x - r.after.bv.x}, sidebar ${r.after.region.width} px)`);
}
{
  // The sidebar's own button: the same slide.
  const r = await slideCheck(() => sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`));
  const mid = r.seen.filter(s => s.t < SLIDE && between(s.page.x, hidden.page.x, docked.page.x));
  check(mid.length > 0 && r.after.page.x === hidden.page.x, `▯ slides it away too (${mid.length} frames between, ends at x=${r.after.page.x - r.after.bv.x})`);
  await ctrlS();
  await sleep(SLIDE + 700);
}
sidebar.close(); page.close();
await closeBrowser('slowed');

// =============================================================================
// 2: reduced motion, slowed the same
// =============================================================================
console.log(`>> --force-prefers-reduced-motion --loafer-motion-scale=${SCALE}`);
await launch(['--force-prefers-reduced-motion', `--loafer-motion-scale=${SCALE}`], 'reduced');
await connect();
const REDUCED = 120 * SCALE;
{
  await sheet.create('Coral', {color: '#e06c75'});
  await sleep(REDUCED + 800);
  await switchTo(0);
  await sleep(REDUCED + 800);
  const a = margins(await frame()).mid;
  await keepDrawing(REDUCED + 600);
  const t0 = Date.now();
  await switchTo(1);
  const seen = await sample(async () => ({t: Date.now() - t0, ...margins(await frame())}), REDUCED + 600);
  const coral = rgb('#e06c75');
  const mids = seen.filter(s => s.t < REDUCED && diff(s.mid, a) > 12 && diff(s.mid, coral) > 12);
  check(mids.length > 0, `the colour still fades, between the two mid-switch (${mids.slice(0, 3).map(s => `${s.t} ms ${hex(s.mid)}`).join(', ') || 'none'})`);
  const late = seen.filter(s => s.t > REDUCED + 300);
  check(late.length > 0 && late.every(s => diff(s.mid, coral) <= 3), `...and is done by ${REDUCED + 300} ms (${late.length && hex(late[late.length - 1].mid)})`);
  // Back to the page's space: the new one is the empty window, which holds
  // a hidden sidebar's peek out.
  await switchTo(0);
  await sleep(REDUCED + 800);
}
{
  const d = await views();
  const t0 = Date.now();
  await ctrlS();
  const seen = (await sample(views, REDUCED + 700)).filter(s => s.page && s.region).map(s => ({...s, t: s.t - t0}));
  await sleep(500);
  const h = await views();
  const xs = seen.map(s => s.page.x);
  check(xs.every(x => x === d.page.x || x === h.page.x), `hiding, the page is never in between (${[...new Set(xs.map(x => x - d.bv.x))].join(' ')})`);
  check(seen.some(s => s.t > 200 && s.page.x === d.page.x && s.region.x === d.region.x && s.region.width === d.region.width),
        'it keeps its place, the sidebar docked where it was, while the sidebar fades');
  check(h.page.x === h.region.x + MARGIN && h.region.width === MARGIN, `then takes the room (page x ${h.page.x - h.bv.x})`);
  const t1 = Date.now();
  await ctrlS();
  const shown = (await sample(views, REDUCED + 700)).filter(s => s.page && s.region).map(s => ({...s, t: s.t - t1}));
  const sx = shown.map(s => s.page.x);
  check(sx.every(x => x === d.page.x || x === h.page.x) && shown.filter(s => s.t > 250).every(s => s.page.x === d.page.x),
        `showing, the page makes room at once (${[...new Set(sx.map(x => x - d.bv.x))].join(' ')})`);
  check(shown.every(s => s.region.x === d.region.x || s.region.width === MARGIN), 'and the sidebar fades in where it goes, not sliding');
}
sidebar.close(); page.close();
await closeBrowser('reduced');

// =============================================================================
// 3: --loafer-no-animations, as the suite runs
// =============================================================================
console.log('>> --loafer-no-animations');
await launch(['--loafer-no-animations'], 'off');
await connect();
{
  await sheet.create('Coral', {color: '#e06c75'});
  await switchTo(0);
  await sleep(1200);
  const first = await accent();
  await keepDrawing(1200);
  await switchTo(1);
  await sleep(350);
  const now = margins(await frame()).mid;
  check(diff(now, rgb('#e06c75')) <= 3, `a switch paints the new colour at once (${hex(now)}, 350 ms in; from ${first})`);
  await switchTo(0);
  await sleep(1200);
  const d = await views();
  await ctrlS();
  await sleep(350);
  const h = await views();
  check(h.page.x === h.region.x + MARGIN && h.region.width === MARGIN, `Ctrl+S lays the window out at once (page x ${h.page.x - h.bv.x}, 350 ms in)`);
  await ctrlS();
  await sleep(350);
  const s = await views();
  check(s.page.x === d.page.x && s.region.width === d.region.width, `and back (page x ${s.page.x - s.bv.x})`);
}
sidebar.close(); page.close();
await closeBrowser('no animations');

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
