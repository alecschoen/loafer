#!/usr/bin/env node
// The sidebar's animations (LOAF-176): each one caught partway, slowed with
// --loafer-motion-scale=8, then checked to end where it did before.
//
//   - tabs (LOAF-332): a new tab's row grows from nothing to its 38 px; a
//     closed one's stand-in folds away, and the list ends as it was;
//   - pin and unpin (LOAF-333): Pin flies a copy of the row up into the
//     pinned area, its row hidden until it lands, and it ends a pin with its
//     tab bound; Unpin flies it back down into Today;
//   - folders (LOAF-334): a folder's pins grow in as it opens, its picture
//     turning over, and fold away as it shuts;
//   - a space by its icon (LOAF-335, LOAF-349): the sidebar's colour merges
//     from the old space's into the new one's, part-way colours in between,
//     with no circle or layer over it;
//   - the footer's drop (LOAF-336): the lit pill stretches from one button to
//     the other and pulls in -- 30 px, wider, 30 px -- to the space clicked,
//     and to Downloads when its sheet opens; during a swipe it leans towards
//     the next space's icon, then pours across, and springs back with a swipe
//     given up (LOAF-350);
//   - press and drag (LOAF-337): a row under the pointer scales to 0.95; a
//     dragged row's ghost lifts, doesn't tilt as it goes sideways (LOAF-351
//     took the tilt out), and the dropped row glides into its place, lifted,
//     instead of snapping;
//   - the Undo bar (LOAF-338): slides up as it fades in, and fades out (no
//     clicks meanwhile) before it is hidden;
//   - the browser's own ghost (LOAF-351), which takes over from the page's
//     as soon as the row's picture is in: dragged over the page, its Lift
//     over UI DevTools part-way up, then lifted, and in the window's dump
//     the card 1.04 times the row's width, its top edge level, a quick
//     sideways sweep too. (The desktop drag's picture, Wayland's, lifts the
//     same way; headless has no desktop drag, so that one is seen by hand.)
// Then under --force-prefers-reduced-motion each is opacity only -- reduced,
// not off -- and the pin's flight doesn't fly; and under
// --loafer-no-animations (as the suite runs) nothing animates and the Undo
// bar hides at once; in both the browser's ghost stays flat, the row's width.
//
// A row dragged out of the peeking sidebar keeps its round corners, with the
// page in them and not the space's colour (LOAF-511).
//
//   node scripts/verify-sidebar-motion.mjs <chrome binary> <port> [<ui-devtools-port>]
//
// Its own browser, three times, each on a throwaway profile seeded with two
// spaces, a pin and a closed folder of two pins (on this browser's own
// DevTools endpoint, so no network is needed).
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';

const [BIN, portArg, uiArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const UI_PORT = uiArg ? +uiArg : PORT + 1;
const O = `http://127.0.0.1:${PORT}/json/version`;
const SCALE = 8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// Home, navy, with Alpha and the folder Work (shut) holding Bravo and
// Charlie; Sun, light yellow, empty; Coral, red set to dark text, and Grad,
// a green-to-purple gradient on Auto that comes out dark (LOAF-483).
const HOME = '#1e2b4a', SUN = '#f2d479';
const CORAL = '#e85959', GRAD = ['#2ae06e', '#7d4295'];
const TEXT_DARK = '#0e1621', TEXT_LIGHT = '#ffffff';
const SEED = {loafer: {spaces: {folders_v2: true, favorites: [], next_id: 30, spaces: [
  {id: 1, name: 'Home', emoji: '', color: HOME,
   folders: [{id: 20, name: 'Work', parent: 0, pos: 1, collapsed: true}],
   pins: [{id: 10, url: `${O}?alpha`, title: '', name: 'Alpha', folder: 0, pos: 0},
          {id: 11, url: `${O}?bravo`, title: '', name: 'Bravo', folder: 20, pos: 0},
          {id: 12, url: `${O}?charlie`, title: '', name: 'Charlie', folder: 20, pos: 1}]},
  {id: 2, name: 'Sun', emoji: '', color: SUN, folders: [], pins: []},
  {id: 3, name: 'Coral', emoji: '', color: CORAL, text: 'dark', folders: [], pins: []},
  {id: 4, name: 'Grad', emoji: '', color: GRAD[0], color2: GRAD[1], text: 'auto', folders: [], pins: []},
]}}};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-sidebar-motion-'));
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false, DUMP = '';
async function launch(extra, name) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(SEED));
  DUMP = path.join(TMP, `${name}-dump`);
  fs.mkdirSync(DUMP);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`, `--ozone-dump-file=${DUMP}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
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
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  // Runs |fn| in the page with |args|, JSON both ways.
  c.run = (fn, ...args) => c.eval(`(${fn.toString()})(...${JSON.stringify(args)})`);
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(match, ms = 10000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
let br = null;
async function browserCdp() {
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
}
async function closeBrowser(label) {
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
  br.close();
}

// In the page, once: small helpers the probes below share.
function installHelpers() {
  const SKIP = ['offset', 'easing', 'composite', 'computedOffset'];
  window.M = {
    wait: ms => new Promise(r => setTimeout(r, ms)),
    async until(fn, ms) {
      const end = performance.now() + ms;
      for (;;) {
        const v = fn();
        if (v || performance.now() > end) return v;
        await new Promise(r => setTimeout(r, 16));
      }
    },
    // The properties each running animation (or transition) moves, sorted.
    props: el => el ? el.getAnimations().map(a =>
        [...new Set(a.effect.getKeyframes().flatMap(k => Object.keys(k)))].filter(p => !SKIP.includes(p)).sort().join()) : [],
    durations: el => el ? el.getAnimations().map(a => a.effect.getTiming().duration) : [],
    title: r => (r.querySelector('.t')?.textContent || '').trim(),
    today: () => [...document.querySelectorAll('.today-list > .tab[data-key]:not(.pin-slot)')],
    pins: () => [...document.querySelectorAll('.pinned-list > .pin-slot[data-key]')],
    todayRow: end => M.today().find(r => M.title(r).endsWith(end)),
    pinRow: end => M.pins().find(r => M.title(r).endsWith(end)),
    height: el => Math.round(el.getBoundingClientRect().height * 10) / 10,
  };
  return true;
}

// --- the browser's own ghost (LOAF-351) ----------------------------------------------

// Over UI DevTools: the window, the sidebar's page, the page on screen, and
// the LoaferDragGhostView -- its bounds, and its Lift.
async function uiState() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    const c = attr(n, 'class');
    if (c === 'LoaferDragGhostView' && !found.ghost) found.ghost = n;
    if (c === 'ContentsWebView') found.pages.push(n);
    if (c === 'LoaferSidebarWebView' && !found.sidebar) found.sidebar = n;
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  if (doc) walk(doc);
  const b = async n => n ? (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen : null;
  const out = {win: await b(found.win), sidebar: await b(found.sidebar)};
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) { out.page = r; break; } }
  if (found.ghost) {
    const props = {};
    for (const m of (await ui.send('CSS.getMatchedStylesForNode', {nodeId: found.ghost.nodeId})).result?.matchedCSSRules || []) {
      for (const p of m.rule?.style?.cssProperties || []) props[p.name] = p.value;
    }
    out.ghost = {bounds: await b(found.ghost), lift: parseFloat(props.Lift), visible: props.visible};
  }
  ui.close();
  return out;
}
// The browser window's latest dump: the one 1000+ px wide.
async function windowDump() {
  await sleep(150);
  for (let i = 0; i < 10; i++) {
    for (const f of fs.readdirSync(DUMP).filter(f => /^\d+\.png$/.test(f))) {
      try { const img = decodePng(fs.readFileSync(path.join(DUMP, f))); if (img.width >= 1000) return img; } catch {}
    }
    await sleep(100);
  }
  return null;
}
const SHADOW_ROOM = 40;  // LoaferDragGhostView::kShadowRoom
// The card in a dump, by colour |ref| (its top band, sampled when level):
// for each column round it, the topmost pixel of that colour. Its width,
// and the slope of its top edge over the middle 60 %, in degrees: a tilt,
// should one come back.
function measureCard(img, ghost, win, ref) {
  const left = ghost.x - win.x + SHADOW_ROOM, top = ghost.y - win.y + SHADOW_ROOM;
  const w = ghost.width - 2 * SHADOW_ROOM, h = ghost.height - 2 * SHADOW_ROOM;
  const like = p => Math.abs(p[0] - ref[0]) + Math.abs(p[1] - ref[1]) + Math.abs(p[2] - ref[2]) <= 30;
  const cols = [];
  for (let x = Math.max(0, left - 24); x < Math.min(img.width, left + w + 24); x++) {
    for (let y = Math.max(0, top - 24); y < Math.min(img.height, top + h + 24); y++) {
      if (like(img.px(x, y))) { cols.push({x, y}); break; }
    }
  }
  if (cols.length < 10) return {width: 0, deg: NaN};
  const x0 = cols[0].x, width = cols[cols.length - 1].x - x0 + 1;
  const mid = cols.filter(c => c.x > x0 + width * 0.2 && c.x < x0 + width * 0.8);
  const mx = mid.reduce((a, c) => a + c.x, 0) / mid.length, my = mid.reduce((a, c) => a + c.y, 0) / mid.length;
  const slope = mid.reduce((a, c) => a + (c.x - mx) * (c.y - my), 0) / mid.reduce((a, c) => a + (c.x - mx) ** 2, 0);
  return {width, row: w, deg: Math.round(Math.atan(slope) * 180 / Math.PI * 100) / 100};
}
// A tab of our own, ?ghost, dragged over the middle of the page on screen,
// where the browser's ghost floats; then a quick sweep left, which once
// tilted it. |still|: under reduced motion or with animations off, where it
// never lifts.
async function ghostDrag(still) {
  await br.send('Target.createTarget', {url: `${O}?ghost`});
  await until(() => sb.eval(`!!M.todayRow('?ghost')`), 8000);
  await sleep(1500);
  const geo = await uiState();
  const p = await sb.run(e => { const b = M.todayRow(e)?.getBoundingClientRect(); return b && {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; }, '?ghost');
  if (!geo.page || !geo.sidebar || !geo.win || !p) { check(false, `the window, the page and the row (${JSON.stringify({geo, p})})`); return; }
  const mid = {x: Math.round(geo.page.x + geo.page.width / 2 - geo.sidebar.x), y: Math.round(geo.page.y + geo.page.height / 2 - geo.sidebar.y)};
  const mv = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  const hold = {button: 'left', buttons: 1};
  await mv('mouseMoved', p.x, p.y);
  await mv('mousePressed', p.x, p.y, {...hold, clickCount: 1});
  await sleep(60);
  await mv('mouseMoved', p.x + 10, p.y + 10, hold);
  await sleep(250);
  const early = (await uiState()).ghost;
  for (let i = 1; i <= 16; i++) {
    await mv('mouseMoved', Math.round(p.x + 10 + (mid.x - p.x - 10) * i / 16), Math.round(p.y + 10 + (mid.y - p.y - 10) * i / 16), hold);
    await sleep(30);
  }
  // Lifted: 1.2 s slowed, from the press.
  await sleep(1500);
  const level = await uiState();
  const levelImg = await windowDump();
  const g = level.ghost;
  const left = g ? g.bounds.x - geo.win.x + SHADOW_ROOM : 0, top = g ? g.bounds.y - geo.win.y + SHADOW_ROOM : 0;
  const ref = levelImg && g ? levelImg.px(Math.round(left + (g.bounds.width - 2 * SHADOW_ROOM) / 2), top + 4) : [0, 0, 0];
  const flat = levelImg && g ? measureCard(levelImg, g.bounds, geo.win, ref) : {};
  // A quick sweep left, 0.75 px/ms: the full 3 degrees, when it tilted.
  let x = mid.x;
  for (let i = 0; i < 30; i++) { x -= 12; await mv('mouseMoved', x, mid.y, hold); await sleep(16); }
  const swept = await uiState();
  const sweptImg = await windowDump();
  const leaning = sweptImg && swept.ghost ? measureCard(sweptImg, swept.ghost.bounds, geo.win, ref) : {};
  await mv('mouseReleased', x, mid.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(800);
  const after = (await uiState()).ghost;
  const ratio = flat.width / flat.row, sweptRatio = leaning.width / leaning.row;
  if (still) {
    const all = [early, g, swept.ghost];
    check(all.every(s => s && s.lift === 0),
          `the browser's ghost doesn't lift (Lift ${all.map(s => s ? s.lift : 'none').join(', ')})`);
    check(Math.abs(flat.width - flat.row) <= 2 && Math.abs(leaning.deg) < 0.4 && Math.abs(leaning.width - leaning.row) <= 2,
          `in the dump the card is the row's width and level, swept or not (${JSON.stringify({flat, leaning})})`);
  } else {
    check(!!early && early.lift > 0 && early.lift < 0.98, `the browser's ghost lifts part-way first (Lift ${early?.lift})`);
    check(g?.lift === 1, `then it is lifted (Lift ${g?.lift})`);
    check(ratio > 1.025 && ratio < 1.055 && Math.abs(flat.deg) < 0.4,
          `in the dump the card is 1.04 times the row's width, level (${JSON.stringify(flat)}, ${ratio.toFixed(3)})`);
    check(swept.ghost?.lift === 1 && sweptRatio > 1.025 && sweptRatio < 1.055 && Math.abs(leaning.deg) < 0.4,
          `a quick sweep left doesn't tilt it: still lifted, its top edge level (${JSON.stringify(leaning)})`);
  }
  check(!after || after.visible === 'false', `and gone once let go (${JSON.stringify(after)})`);
}
// LOAF-511: a tab dragged out of the peeking sidebar. The row's picture is
// taken from the sidebar page, which paints the peek's card (the space's
// colour) behind the row: the ghost's corners came out square, that colour
// filling them. Just inside each corner of the card, outside its curve,
// the dump must show what's beside the card -- the page under the
// shadow -- and not the space's navy.
async function peekGhostDrag() {
  const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  await br.send('Target.createTarget', {url: `${O}?corner`});
  await until(() => sb.eval(`!!M.todayRow('?corner')`), 8000);
  await sb.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
  await sleep(1000);
  {
    const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    let region = null;
    const walk = n => { const a = n.attributes || []; const i = a.indexOf('class');
      if (!region && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') region = n; (n.children || []).forEach(walk); };
    if (doc) walk(doc);
    if (region) await ui.send('DOM.dispatchMouseEvent', {nodeId: region.nodeId, event: {type: 'mouseEntered', x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
    ui.close();
  }
  const peeking = await until(() => sb.eval(`document.documentElement.classList.contains('peek')`), 3000);
  check(!!peeking, 'hidden, the sidebar peeks out');
  await sleep(800);
  const geo = await uiState();
  const p = await sb.run(e => { const b = M.todayRow(e)?.getBoundingClientRect(); return b && {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; }, '?corner');
  if (!geo.page || !geo.sidebar || !geo.win || !p) { check(false, `the window, the page and the peeking row (${JSON.stringify({geo, p})})`); return; }
  // Over the page, right of the card.
  const to = {x: Math.round(geo.page.x + geo.page.width * 0.6 - geo.sidebar.x), y: Math.round(geo.page.y + geo.page.height / 2 - geo.sidebar.y)};
  const mv = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  const hold = {button: 'left', buttons: 1};
  await mv('mouseMoved', p.x, p.y);
  await mv('mousePressed', p.x, p.y, {...hold, clickCount: 1});
  await sleep(60);
  for (let i = 1; i <= 12; i++) {
    await mv('mouseMoved', Math.round(p.x + (to.x - p.x) * i / 12), Math.round(p.y + (to.y - p.y) * i / 12), hold);
    await sleep(30);
  }
  await sleep(600);
  const g = (await uiState()).ghost;
  const img = await windowDump();
  await mv('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(500);
  if (!g || !img) { check(false, `the ghost over the page (${JSON.stringify(g)}, dump ${!!img})`); return; }
  const left = g.bounds.x - geo.win.x + SHADOW_ROOM, top = g.bounds.y - geo.win.y + SHADOW_ROOM;
  const right = left + g.bounds.width - 2 * SHADOW_ROOM - 1, bottom = top + g.bounds.height - 2 * SHADOW_ROOM - 1;
  const midY = Math.round((top + bottom) / 2);
  // Beside the card, 2 px out from its sides: the page under the shadow.
  const beside = [img.px(left - 2, midY), img.px(right + 2, midY)];
  const corners = {tl: img.px(left + 1, top + 1), tr: img.px(right - 1, top + 1),
                   bl: img.px(left + 1, bottom - 1), br: img.px(right - 1, bottom - 1)};
  const navy = rgb(HOME);
  const bad = Object.entries(corners).filter(([, c]) =>
      Math.min(dist(c, beside[0]), dist(c, beside[1])) > dist(c, navy));
  check(bad.length === 0,
        `dragged from the peeking sidebar, the ghost's corners are round: the page beside them, not the space's navy (${JSON.stringify({corners, beside, card: g.bounds})})`);
}

// --- the probes, run in the page -----------------------------------------------------

// A new tab (opened from here by openTab: New Tab opens the command bar):
// the row that comes, partway and at the end.
async function probeOpen(midMs, endMs) {
  const had = new Set(M.today().map(r => r.dataset.key));
  const row = await M.until(() => M.today().find(r => !had.has(r.dataset.key)), 4000);
  if (!row) return null;
  const first = {h: M.height(row), props: M.props(row), durations: M.durations(row)};
  await M.wait(midMs);
  const mid = {h: M.height(row), entering: row.classList.contains('row-entering'), props: M.props(row)};
  await M.wait(endMs);
  return {key: row.dataset.key, first, mid,
          end: {h: M.height(row), entering: row.classList.contains('row-entering'), anims: row.getAnimations().length}};
}

// Its ✕: the stand-in folding away, and the list after.
async function probeClose(key, midMs, endMs) {
  const row = M.today().find(r => r.dataset.key === key);
  if (!row) return null;
  const before = M.today().length;
  row.querySelector('.acts > .x:not(.pin):not(.au)').click();
  const stand = await M.until(() => document.querySelector('.today-list > .row-leaving'), 3000);
  const first = stand ? {h: M.height(stand), props: M.props(stand), inert: stand.inert} : null;
  if (stand) await M.wait(midMs);
  const mid = stand ? {h: M.height(stand), props: M.props(stand)} : null;
  await M.wait(endMs);
  return {before, first, mid, after: M.today().length,
          left: document.querySelectorAll('.row-leaving').length,
          gone: !M.today().some(r => r.dataset.key === key)};
}

// A row's Pin (or a pin's Unpin, from its menu): the copy in flight, partway.
async function probeFly(end, toPinned, midMs, endMs, copyMs = 3000) {
  const row = toPinned ? M.todayRow(end) : M.pinRow(end);
  if (!row) return {missing: true};
  const from = row.getBoundingClientRect().top;
  if (toPinned) {
    row.querySelector('.acts > .x.pin').click();
  } else {
    const b = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5}));
    await M.wait(100);
    const item = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.startsWith('Unpin'));
    if (!item) return {noMenu: true};
    item.click();
  }
  const copy = await M.until(() => document.querySelector('.row-flying'), copyMs);
  const undo = document.getElementById('undo');
  let mid = null;
  if (copy) {
    await M.wait(midMs);
    const target = document.querySelector('.row-flight');
    mid = {top: copy.getBoundingClientRect().top, from,
           to: target ? target.getBoundingClientRect().top : null,
           targetHidden: target ? getComputedStyle(target).visibility === 'hidden' : null,
           transform: getComputedStyle(copy).transform, props: M.props(copy)};
  }
  const undoMid = {hidden: undo.hidden, opacity: +getComputedStyle(undo).opacity, props: M.props(undo),
                   transform: getComputedStyle(undo).transform};
  await M.wait(endMs);
  const pin = M.pinRow(end), tab = M.todayRow(end);
  return {copy: !!copy, mid, undoMid,
          end: {flying: !!document.querySelector('.row-flying'), hidden: !!document.querySelector('.row-flight'),
                pin: !!pin, live: !!pin?.classList.contains('live'), today: !!tab,
                pinProps: pin ? M.props(pin) : [], tabProps: tab ? M.props(tab) : []}};
}

// The Undo bar's Undo: the fade-out, partway, and after.
async function probeUndo(midMs, endMs) {
  const undo = document.getElementById('undo');
  if (undo.hidden) return null;
  document.getElementById('undo-btn').click();
  const now = {hidden: undo.hidden};
  await M.wait(midMs);
  const mid = {hidden: undo.hidden, inert: undo.inert, opacity: +getComputedStyle(undo).opacity, props: M.props(undo)};
  await M.wait(endMs);
  return {now, mid, end: {hidden: undo.hidden, inert: undo.inert}};
}

// The folder Work, clicked: its pins coming (or going), partway and after.
async function probeFolder(midMs, endMs) {
  const folder = [...document.querySelectorAll('.pinned-list > .folder')]
      .find(r => r.querySelector('.fname').textContent.trim() === 'Work');
  if (!folder) return null;
  const opening = folder.classList.contains('collapsed');
  folder.click();
  const inside = () => M.pins().filter(r => r.dataset.depth === '1');
  const stands = () => [...document.querySelectorAll('.pinned-list > .row-leaving')];
  const seen = await M.until(() => opening ? inside().length === 2 : stands().length === 2, 3000);
  if (!seen) return {opening, seen: false};
  const icon = folder.querySelector('.ficon');
  const iconProps = M.props(icon);
  await M.wait(midMs);
  const mid = opening ? inside().map(r => ({h: M.height(r), props: M.props(r)}))
                      : stands().map(s => ({h: M.height(s), props: M.props(s)}));
  await M.wait(endMs);
  return {opening, seen: true, iconProps, mid,
          end: {inside: inside().map(r => M.height(r)), stands: stands().length,
                open: !folder.classList.contains('collapsed')}};
}

// A space's icon clicked (LOAF-349): the sidebar's colour, --navy, every few
// frames through the blend, whether any layer of the old circle shows, and
// -- in the same loop, as both run at once -- the footer's drop as it moves
// to the icon, in probeDrop's shape.
async function probeSpread(id) {
  const icon = document.querySelector(`#spaces .sp[data-space="${id}"]`);
  const footer = document.querySelector('footer');
  const drop = document.querySelector('.foot-drop');
  const navy = () => getComputedStyle(document.documentElement).getPropertyValue('--navy').trim();
  icon.click();
  const samples = [], dropSamples = [];
  let props = [], moving = false, layers = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < 3200) {
    samples.push(navy());
    layers = Math.max(layers, document.querySelectorAll('.space-spread').length);
    if (footer.classList.contains('drop-moving')) {
      moving = true;
      const r = drop.getBoundingClientRect(), f = footer.getBoundingClientRect();
      dropSamples.push({x: Math.round(r.left - f.left), w: Math.round(r.width), h: Math.round(r.height),
                        o: +getComputedStyle(drop).opacity});
      if (!props.length) props = M.props(drop);
    }
    await M.wait(40);
  }
  const lit = document.querySelector(`#spaces .sp[data-space="${id}"]`);
  const lr = lit.getBoundingClientRect(), f = footer.getBoundingClientRect();
  return {samples, layers, end: navy(),
          drop: {moving, samples: dropSamples, props, stillMoving: footer.classList.contains('drop-moving'),
                 litX: Math.round(lr.left - f.left), litW: Math.round(lr.width),
                 litBg: getComputedStyle(lit).backgroundColor}};
}
// The footer's drop while it moves: its box every few frames, and the
// button lit at the end. |click|: a selector to click first.
async function probeDrop(click, litSel, ms) {
  const footer = document.querySelector('footer');
  const drop = document.querySelector('.foot-drop');
  if (click) document.querySelector(click).click();
  const moving = await M.until(() => footer.classList.contains('drop-moving'), 3000);
  const samples = [];
  let props = [];
  const t0 = performance.now();
  while (footer.classList.contains('drop-moving') && performance.now() - t0 < ms) {
    const r = drop.getBoundingClientRect(), f = footer.getBoundingClientRect();
    samples.push({x: Math.round(r.left - f.left), w: Math.round(r.width), h: Math.round(r.height),
                  o: +getComputedStyle(drop).opacity});
    if (!props.length) props = M.props(drop);
    await M.wait(40);
  }
  await M.wait(200);
  const lit = document.querySelector(litSel);
  const lr = lit.getBoundingClientRect(), f = footer.getBoundingClientRect();
  return {moving: !!moving, samples, props, stillMoving: footer.classList.contains('drop-moving'),
          litX: Math.round(lr.left - f.left), litW: Math.round(lr.width),
          litBg: getComputedStyle(lit).backgroundColor};
}

// Opens a tab while |probe| (already waiting in the page) watches for its row.
let sb = null;
async function openTab(probe, ...args) {
  const watching = sb.run(probe, ...args);
  await sleep(150);
  await br.send('Target.createTarget', {url: `${O}?new${Date.now()}`});
  return watching;
}

// --- 1: slowed --------------------------------------------------------------------
console.log(`>> --loafer-motion-scale=${SCALE}`);
await launch([`--loafer-motion-scale=${SCALE}`], 'slow');
await browserCdp();
sb = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
check(!!sb, 'the sidebar is up');
await until(() => sb.eval(`document.querySelectorAll('.pinned-list > .pin-slot').length === 1 && !!document.querySelector('.newtab')`));
await sb.run(installHelpers);
await sleep(800);

// Tabs (LOAF-332). 200 ms, eight times slower: 1.6 s.
let r = await openTab(probeOpen, 300, 2200);
check(r && r.first.props.some(p => p.includes('height')) && r.first.durations.includes(200 * SCALE),
      `a new tab's row grows: height animated over ${200 * SCALE} ms (${JSON.stringify(r?.first)})`);
check(r && r.mid.h > 0 && r.mid.h < 38 && r.mid.entering, `partway it is between 0 and 38 px (${JSON.stringify(r?.mid)})`);
check(r && r.end.h === 38 && !r.end.entering && !r.end.anims, `and ends a whole row, nothing running (${JSON.stringify(r?.end)})`);
const newKey = r?.key;
r = await sb.run(probeClose, newKey, 300, 2200);
check(r && r.first && r.first.props.some(p => p.includes('height')) && r.first.inert,
      `its ✕: an inert stand-in folds away (${JSON.stringify(r?.first)})`);
check(r && r.mid && r.mid.h > 0 && r.mid.h < 38, `partway it is between 0 and 38 px (${JSON.stringify(r?.mid)})`);
check(r && r.gone && r.after === r.before - 1 && r.left === 0,
      `and the list ends one row shorter, no stand-in left (${r?.before} -> ${r?.after}, ${r?.left} left)`);

// Pin and unpin (LOAF-333): a tab of its own, then Pin. The flight is 300 ms: 2.4 s.
await br.send('Target.createTarget', {url: `${O}?fly`});
check(!!await until(() => sb.eval(`!!M.todayRow('?fly')`)), 'a tab ?fly in Today');
await sleep(2200);
r = await sb.run(probeFly, '?fly', true, 600, 2800);
check(r?.copy && r.mid?.props.some(p => p.includes('transform')) && r.mid.targetHidden,
      `Pin: a copy flies, its pin's row hidden until it lands (${JSON.stringify(r?.mid)})`);
check(r?.mid && r.mid.to !== null && r.mid.top < r.mid.from - 2 && r.mid.top > r.mid.to + 2,
      `partway it is between its place in Today and its pin's (${r?.mid?.to} < ${r?.mid?.top} < ${r?.mid?.from})`);
check(r?.end && !r.end.flying && !r.end.hidden && r.end.pin && r.end.live && !r.end.today,
      `it ends a pin with its tab bound, gone from Today (${JSON.stringify(r?.end)})`);
// (Under the Undo bar's 5 s, for the Undo below.)
r = await sb.run(probeFly, '?fly', false, 600, 2500);
check(r?.copy && r.mid && r.mid.top > r.mid.from + 2 && r.mid.to !== null && r.mid.top < r.mid.to - 2,
      `Unpin: it flies back down into Today (${r?.mid?.from} < ${r?.mid?.top} < ${r?.mid?.to})`);
check(r?.end && !r.end.flying && !r.end.pin && r.end.today, `and ends a tab in Today (${JSON.stringify(r?.end)})`);
// The Undo bar it brought (LOAF-338): 200 ms in, 1.6 s here.
check(r?.undoMid && !r.undoMid.hidden && r.undoMid.opacity > 0 && r.undoMid.opacity < 1 &&
      r.undoMid.props.includes('opacity,transform'),
      `the Undo bar slides up as it fades in (${JSON.stringify(r?.undoMid)})`);
r = await sb.run(probeUndo, 300, 1600);
check(r && !r.now.hidden && !r.mid.hidden && r.mid.inert && r.mid.opacity < 1 && r.mid.props.includes('opacity'),
      `Undo: the bar fades out, taking no clicks meanwhile (${JSON.stringify(r?.mid)})`);
check(r && r.end.hidden && !r.end.inert, `then it is hidden (${JSON.stringify(r?.end)})`);
await until(() => sb.eval(`!!M.pinRow('?fly') && !document.querySelector('.row-flying')`), 5000);
await sleep(500);

// Folders (LOAF-334).
r = await sb.run(probeFolder, 300, 2200);
check(r?.seen && r.opening && r.iconProps.some(p => p.includes('transform')),
      `opening Work: its picture turns over (${JSON.stringify(r?.iconProps)})`);
check(r?.seen && r.mid.length === 2 && r.mid.every(x => x.h > 0 && x.h < 38 && x.props.some(p => p.includes('height'))),
      `its two pins grow in, partway between 0 and 38 px (${JSON.stringify(r?.mid)})`);
check(r?.seen && r.end.open && r.end.inside.join() === '38,38', `and end whole rows (${JSON.stringify(r?.end)})`);
r = await sb.run(probeFolder, 300, 2200);
check(r?.seen && !r.opening && r.mid.every(x => x.h > 0 && x.h < 38),
      `shutting it: its pins fold away (${JSON.stringify(r?.mid)})`);
check(r?.seen && !r.end.open && !r.end.inside.length && !r.end.stands, `and are gone, no stand-in left (${JSON.stringify(r?.end)})`);

// A space by its icon (LOAF-335, LOAF-349), and the footer's drop with it
// (LOAF-336): the sidebar's colour merges from Home's into Sun's, as the
// window around it cross-fades -- no circle, no layers.
r = await sb.run(probeSpread, 2);
{
  const ch = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const between = hex => /^#[0-9a-f]{6}$/i.test(hex) && hex.toLowerCase() !== HOME && hex.toLowerCase() !== SUN.toLowerCase();
  const mid = (r?.samples || []).filter(between);
  // How far along towards Sun each sample is, by its red channel.
  const along = hex => (ch(hex)[0] - ch(HOME)[0]) / (ch(SUN)[0] - ch(HOME)[0]);
  const steps = mid.map(along);
  check(mid.length >= 3 && steps.every((v, i) => i === 0 || v >= steps[i - 1] - 0.02),
        `Sun's icon: the sidebar's colour merges from Home's to Sun's, part-way colours in between (${mid.join(' ')})`);
  check(r && r.layers === 0, `with no circle: no layer drawn over the sidebar (${r?.layers})`);
  check(r?.end?.toLowerCase() === SUN.toLowerCase(), `and ends Sun's (--navy ${r?.end})`);
}
let d = r.drop;
{
  const w = d.samples.map(s => s.w), max = Math.max(...w);
  check(d.moving && d.props.some(p => p.includes('width')) && d.samples.length > 5,
        `the footer's drop moves to Sun's icon (${d.samples.length} samples, ${JSON.stringify(d.props)})`);
  check(max > 40 && w[w.length - 1] <= 34, `stretching wider and pulling back in (widths ${w.join(' ')})`);
  check(!d.stillMoving && Math.abs(d.samples[d.samples.length - 1].x - d.litX) <= 3 && d.litBg !== 'rgba(0, 0, 0, 0)',
        `it ends on Sun's icon, which is lit (${d.samples[d.samples.length - 1]?.x} ~ ${d.litX}, ${d.litBg})`);
}
d = await sb.run(probeDrop, '#downloads', '#downloads', 4000);
{
  const w = d.samples.map(s => s.w), x = d.samples.map(s => s.x);
  check(d.moving && Math.max(...w) > 40 && x[x.length - 1] < x[0] + 1,
        `Downloads: the drop flows left to its button (x ${x.join(' ')}; widths ${w.join(' ')})`);
  check(!d.stillMoving && d.litBg !== 'rgba(0, 0, 0, 0)', `and Downloads is lit (${d.litBg})`);
}
await sb.eval(`document.querySelector('#downloads').click(), 1`);
await until(() => sb.eval(`!document.body.classList.contains('dl-open') && !document.querySelector('footer').classList.contains('drop-moving')`), 6000);
await sb.eval(`document.querySelector('#spaces .sp[data-space="1"]').click(), 1`);
await until(() => sb.eval(`!document.querySelector('.space-spread') && getComputedStyle(document.documentElement).getPropertyValue('--navy').trim() === '${HOME}'`), 8000);

// The drop follows a swipe (LOAF-350, "leans, then pours over"): dragged
// slowly a fifth of the way to Sun, its back is still on Home's icon and its
// front leans towards Sun's; past the third, its back has left too; let go,
// the swipe lands and Sun's icon takes it, with no second drop after. A
// short swipe let go springs it back.
{
  const geo = await sb.eval(`(() => { const l = document.querySelector('body > .lists > .today-list').getBoundingClientRect();
      const f = document.querySelector('footer').getBoundingClientRect();
      const b = id => { const r = document.querySelector('#spaces .sp[data-space="' + id + '"]').getBoundingClientRect();
                        return {x: Math.round(r.left - f.left), w: Math.round(r.width)}; };
      return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 20), W: innerWidth, home: b(1), sun: b(2)}; })()`);
  const dropBox = () => sb.eval(`(() => { const d = document.querySelector('.foot-drop'), f = document.querySelector('footer').getBoundingClientRect();
      const r = d.getBoundingClientRect();
      return {on: d.classList.contains('on'), l: Math.round(r.left - f.left), r: Math.round(r.right - f.left)}; })()`);
  const mouse = (type, x, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x: Math.round(x), y: geo.y, ...extra});
  const dragTo = async (from, to, steps) => {
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', from + (to - from) * i / steps, {button: 'left', buttons: 1});
      await sleep(35);
    }
  };
  await mouse('mouseMoved', geo.x);
  await mouse('mousePressed', geo.x, {button: 'left', buttons: 1, clickCount: 1});
  await dragTo(geo.x, geo.x - geo.W * 0.2, 12);
  await sleep(150);
  const lean = await dropBox();
  await dragTo(geo.x - geo.W * 0.2, geo.x - geo.W * 0.6, 16);
  await sleep(150);
  const pour = await dropBox();
  await sleep(300);  // still: no flick
  await mouse('mouseReleased', geo.x - geo.W * 0.6, {button: 'left', buttons: 0, clickCount: 1});
  check(lean.on && Math.abs(lean.l - geo.home.x) <= 3 && lean.r > geo.home.x + geo.home.w + 3 && lean.r < geo.sun.x + geo.sun.w,
        `a fifth of a swipe: the drop's back still on Home, its front leaning towards Sun (${JSON.stringify(lean)}; Home ${geo.home.x}, Sun ${geo.sun.x})`);
  check(pour.on && pour.l > geo.home.x + 3 && pour.r > lean.r,
        `past the third it pours: its back has left Home too (${JSON.stringify(pour)})`);
  const landed = await until(() => sb.eval(`document.querySelector('#space-head .space-name').textContent.trim() === 'Sun'`), 6000);
  await sleep(500);
  const after = await sb.eval(`({moving: document.querySelector('footer').classList.contains('drop-moving'),
      lit: getComputedStyle(document.querySelector('#spaces .sp[data-space="2"]')).backgroundColor})`);
  check(!!landed && !after.moving && after.lit !== 'rgba(0, 0, 0, 0)',
        `let go, it lands: Sun's icon lit, no second drop after (${JSON.stringify(after)})`);
  // A short one, given up.
  await sleep(800);
  await mouse('mouseMoved', geo.x);
  await mouse('mousePressed', geo.x, {button: 'left', buttons: 1, clickCount: 1});
  await dragTo(geo.x, geo.x + geo.W * 0.15, 12);
  await sleep(150);
  const out = await dropBox();
  await sleep(300);
  await mouse('mouseReleased', geo.x + geo.W * 0.15, {button: 'left', buttons: 0, clickCount: 1});
  await until(() => sb.eval(`!document.body.classList.contains('swiping')`), 4000);
  await sleep(300);
  const back = await sb.eval(`({name: document.querySelector('#space-head .space-name').textContent.trim(),
      on: document.querySelector('.foot-drop').classList.contains('on'),
      lit: getComputedStyle(document.querySelector('#spaces .sp[data-space="2"]')).backgroundColor})`);
  check(out.on && out.l < geo.sun.x - 3 && back.name === 'Sun' && !back.on && back.lit !== 'rgba(0, 0, 0, 0)',
        `a short swipe back towards Home, let go: the drop leans and springs back to Sun (${JSON.stringify(out)}, ${JSON.stringify(back)})`);
  await sb.eval(`document.querySelector('#spaces .sp[data-space="1"]').click(), 1`);
  await until(() => sb.eval(`!document.querySelector('.space-spread') && getComputedStyle(document.documentElement).getPropertyValue('--navy').trim() === '${HOME}'`), 8000);
}

// The text through a switch (LOAF-483): Coral and Grad both show dark text,
// so it stays dark in every frame of the blend between them, either way, by
// a click and by a swipe. Auto was judged on the colours part-way, which
// gave white from about 55% to 80% of the way to Grad (and 20% to 45% of
// the way back): a white flash on every switch. From navy Home, white, to
// Coral the text still turns, once, part-way.
async function probeText(id) {
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim().toLowerCase();
  document.querySelector(`#spaces .sp[data-space="${id}"]`).click();
  const frames = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 2600) {
    frames.push({on: css('--on'), navy: css('--navy')});
    await new Promise(r => setTimeout(r, 10));
  }
  return frames;
}
{
  const ends = new Set([HOME, CORAL, GRAD[0], GRAD[1], '#549182']);  // Grad's --navy is its middle
  const settled = f => ends.has(f.navy);
  const texts = fs => fs.map(f => f.on === TEXT_DARK ? 'dark' : f.on === TEXT_LIGHT ? 'light' : f.on)
                        .filter((t, i, a) => i === 0 || t !== a[i - 1]);
  const toCoral = async () => {
    await until(() => sb.eval(`!document.querySelector('.space-spread') && document.querySelector('#spaces .sp.on')?.dataset.space === '3'`), 8000);
    await sleep(300);
  };
  let fr = await sb.run(probeText, 3);
  let mid = fr.filter(f => !settled(f));
  const turn = fr.findIndex(f => f.on === TEXT_DARK);
  check(mid.length >= 5 && texts(fr).join() === 'light,dark' && turn > 0 && !settled(fr[turn]),
        `Home to Coral: white text turns dark once, part-way (${texts(fr).join(' ')}; ${mid.length} frames part-way, the turn on ${fr[turn]?.navy})`);
  await toCoral();
  fr = await sb.run(probeText, 4);
  mid = fr.filter(f => !settled(f));
  check(mid.length >= 5 && fr.every(f => f.on === TEXT_DARK),
        `Coral to Grad: the text dark in every frame (${texts(fr).join(' ')}; ${mid.length} part-way, white on ${fr.filter(f => f.on !== TEXT_DARK).map(f => f.navy).join(' ')})`);
  await until(() => sb.eval(`!document.querySelector('.space-spread') && document.querySelector('#spaces .sp.on')?.dataset.space === '4'`), 8000);
  await sleep(300);
  fr = await sb.run(probeText, 3);
  mid = fr.filter(f => !settled(f));
  check(mid.length >= 5 && fr.every(f => f.on === TEXT_DARK),
        `and Grad to Coral (${texts(fr).join(' ')}; ${mid.length} part-way, white on ${fr.filter(f => f.on !== TEXT_DARK).map(f => f.navy).join(' ')})`);
  await toCoral();
  // A swipe from Coral towards Grad, held at points along the way, then
  // back from Grad towards Coral.
  const geo = await sb.eval(`(() => { const l = document.querySelector('body > .lists > .today-list').getBoundingClientRect();
      return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 20), W: innerWidth}; })()`);
  const mouse = (type, x, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x: Math.round(x), y: geo.y, ...extra});
  const swipeTexts = async (dir, stops) => {
    const seen = [];
    await mouse('mouseMoved', geo.x);
    await mouse('mousePressed', geo.x, {button: 'left', buttons: 1, clickCount: 1});
    let at = geo.x;
    for (const s of stops) {
      const to = geo.x + dir * geo.W * s;
      for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', at + (to - at) * i / 6, {button: 'left', buttons: 1}); await sleep(30); }
      at = to;
      await sleep(120);
      seen.push(await sb.eval(`(() => { const c = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim().toLowerCase();
          return {at: ${s}, on: c('--on'), navy: c('--navy'), swiping: document.body.classList.contains('swiping')}; })()`));
    }
    await sleep(300);
    await mouse('mouseReleased', at, {button: 'left', buttons: 0, clickCount: 1});
    await until(() => sb.eval(`!document.body.classList.contains('swiping')`), 6000);
    await sleep(600);
    return seen;
  };
  const stops = [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85];
  let seen = await swipeTexts(-1, stops);
  check(seen.length === stops.length && seen.every(x => x.swiping && x.on === TEXT_DARK),
        `a swipe from Coral to Grad: dark at every point (${seen.map(x => `${x.at} ${x.navy} ${x.on === TEXT_DARK ? 'dark' : x.on}`).join(', ')})`);
  const landed = await until(() => sb.eval(`document.querySelector('#spaces .sp.on')?.dataset.space === '4'`), 4000);
  check(!!landed, 'and it lands on Grad');
  seen = await swipeTexts(1, stops);
  check(seen.length === stops.length && seen.every(x => x.swiping && x.on === TEXT_DARK),
        `and back from Grad to Coral (${seen.map(x => `${x.at} ${x.navy} ${x.on === TEXT_DARK ? 'dark' : x.on}`).join(', ')})`);
  await sb.eval(`document.querySelector('#spaces .sp[data-space="1"]').click(), 1`);
  await until(() => sb.eval(`!document.querySelector('.space-spread') && getComputedStyle(document.documentElement).getPropertyValue('--navy').trim() === '${HOME}'`), 8000);
}

// Press and drag (LOAF-337): two tabs of our own in Today.
for (const t of ['a1', 'a2']) await br.send('Target.createTarget', {url: `${O}?${t}`});
await until(() => sb.eval(`!!M.todayRow('?a1') && !!M.todayRow('?a2')`), 8000);
await sleep(2500);
const m = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
const held = {button: 'left', buttons: 1};
const centre = end => sb.run(e => { const b = M.todayRow(e)?.getBoundingClientRect(); return b && {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2), bottom: b.bottom}; }, end);
{
  const p = await centre('?a1');
  await m('mouseMoved', p.x, p.y);
  await m('mousePressed', p.x, p.y, {...held, clickCount: 1});
  await sleep(1000);
  const pressed = await sb.run(e => getComputedStyle(M.todayRow(e)).scale, '?a1');
  check(pressed === '0.95', `a row under the pointer scales to 0.95 (${pressed})`);
  await m('mouseReleased', p.x, p.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(1200);
}
{
  // ?a1 dragged below ?a2, the last row (?fly is a pin again since Undo).
  const p = await centre('?a1');
  const last = await centre('?a2');
  await m('mouseMoved', p.x, p.y);
  await m('mousePressed', p.x, p.y, {...held, clickCount: 1});
  await sleep(60);
  await m('mouseMoved', p.x + 10, p.y + 10, held);
  await sleep(400);
  const lift = await sb.run(() => { const g = document.querySelector('.tab.drag-ghost'); return g && {scale: getComputedStyle(g).scale, props: M.props(g)}; });
  check(!!lift && lift.props.includes('scale') && +lift.scale > 1, `the dragged row's ghost lifts (${JSON.stringify(lift)})`);
  // A quick move sideways: no tilt (LOAF-351 took it out).
  for (let i = 1; i <= 5; i++) { await m('mouseMoved', p.x + 10 + i * 12, p.y + 10, held); await sleep(8); }
  await sleep(300);
  const tilt = await sb.run(() => { const g = document.querySelector('.tab.drag-ghost'); return g && {rotate: getComputedStyle(g).rotate, props: M.props(g)}; });
  check(tilt && (tilt.rotate === 'none' || tilt.rotate === '0deg') && !tilt.props.some(p => p.includes('rotate')),
        `and doesn't tilt as it goes sideways (${JSON.stringify(tilt)})`);
  // Let go under the last row.
  for (let i = 1; i <= 6; i++) { await m('mouseMoved', p.x, p.y + (last.bottom + 6 - p.y) * i / 6, held); await sleep(40); }
  await sleep(200);
  await m('mouseReleased', p.x, last.bottom + 6, {button: 'left', buttons: 0, clickCount: 1});
  const settle = await sb.run(async () => {
    await M.wait(150);
    const row = M.todayRow('?a1');
    return row && {props: M.props(row), transform: getComputedStyle(row).transform};
  });
  check(!!settle && settle.props.includes('transform') && /^matrix\(1\.0[1-4]/.test(settle.transform),
        `dropped, it glides into its place still lifted (${JSON.stringify(settle)})`);
  await sleep(2500);
  const order1 = await sb.run(() => M.today().map(r => M.title(r).split('?')[1] || ''));
  const anims = await sb.run(() => M.props(M.todayRow('?a1')).length);
  check(order1[order1.length - 1] === 'a1' && !anims, `and ends last in Today, at rest (${order1.join(', ')})`);
}
await ghostDrag(false);
sb.close();
await closeBrowser('slowed');

// --- 2: reduced motion ------------------------------------------------------------
console.log('>> --force-prefers-reduced-motion');
await launch([`--loafer-motion-scale=${SCALE}`, '--force-prefers-reduced-motion'], 'reduced');
await browserCdp();
sb = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
await until(() => sb.eval(`document.querySelectorAll('.pinned-list > .pin-slot').length === 1 && !!document.querySelector('.newtab')`));
await sb.run(installHelpers);
await sleep(800);
r = await openTab(probeOpen, 100, 1500);
check(r && r.first.props.join() === 'opacity' && r.first.durations.includes(120 * SCALE) && r.first.h === 38,
      `a new tab's row fades in, whole, over the reduced ${120 * SCALE} ms (${JSON.stringify(r?.first)})`);
r = await sb.run(probeClose, r?.key, 100, 1500);
check(r && r.first && r.first.props.join() === 'opacity' && r.gone,
      `a closed one's stand-in fades out (${JSON.stringify(r?.first)})`);
await br.send('Target.createTarget', {url: `${O}?fly`});
await until(() => sb.eval(`!!M.todayRow('?fly')`));
await sleep(1500);
r = await sb.run(async () => {
  M.todayRow('?fly').querySelector('.acts > .x.pin').click();
  const pin = await M.until(() => M.pinRow('?fly'), 3000);
  const flew = !!document.querySelector('.row-flying');
  const props = pin ? M.props(pin) : [];
  await M.wait(1500);
  return {pin: !!pin, flew, props, live: !!M.pinRow('?fly')?.classList.contains('live')};
});
check(r?.pin && !r.flew && r.props.join() === 'opacity' && r.live,
      `Pin doesn't fly: its pin's row fades in, its tab bound (${JSON.stringify(r)})`);
r = await sb.run(probeFly, '?fly', false, 100, 1200, 300);
check(!r?.copy && r?.end?.today && r.undoMid.props.join() === 'opacity',
      `Unpin: no flight either, and the Undo bar only fades in (${JSON.stringify(r?.undoMid)})`);
r = await sb.run(probeUndo, 100, 1500);
check(r && r.mid.props.join() === 'opacity' && r.end.hidden, `and fades out (${JSON.stringify(r?.mid)})`);
await sleep(1500);
r = await sb.run(probeFolder, 100, 1500);
check(r?.seen && r.mid.every(x => x.h === 38 && x.props.join() === 'opacity'),
      `a folder's pins fade in, whole (${JSON.stringify(r?.mid)})`);
r = await sb.run(probeSpread, 2);
{
  const mid = (r?.samples || []).filter(h => /^#[0-9a-f]{6}$/i.test(h) && h.toLowerCase() !== HOME && h.toLowerCase() !== SUN.toLowerCase());
  check(mid.length >= 2 && r.layers === 0 && r.end?.toLowerCase() === SUN.toLowerCase(),
        `a space by its icon: its colours merge in a short blend, no circle (${mid.length} part-way, ${r?.layers} layers, ${r?.end})`);
}
d = r.drop;
check(d.moving && d.props.join() === 'opacity' && new Set(d.samples.map(s => s.x)).size === 1,
      `the footer's drop fades in on the new button without moving (${JSON.stringify(d.props)}, x ${d.samples.map(s => s.x).join(' ')})`);
// The Downloads sheet (LOAF-328): no slide -- there at once, fading in.
{
  const probe = open => sb.eval(`(async () => {
      const sheet = document.getElementById('dl-sheet'), xs = [], props = new Set();
      const t0 = performance.now();
      document.getElementById('downloads').click();
      while (performance.now() - t0 < ${300 * SCALE}) {
        xs.push(parseFloat(document.body.style.getPropertyValue('--swipe-x')) || 0);
        for (const a of sheet.getAnimations()) {
          for (const k of Object.keys(a.effect.getKeyframes()[0] || {})) {
            if (!['offset', 'computedOffset', 'easing', 'composite'].includes(k)) props.add(k);
          }
        }
        await new Promise(r => requestAnimationFrame(r));
      }
      return {between: xs.filter(x => Math.abs(x) > 1 && Math.abs(x) < innerWidth - 1).length,
              props: [...props], open: !sheet.hidden};
    })()`);
  const o = await probe();
  check(o && o.open && o.between === 0 && o.props.join() === 'opacity',
        `the Downloads sheet comes in at once, fading, no slide (${JSON.stringify(o)})`);
  const c2 = await probe();
  check(c2 && !c2.open && c2.between === 0,
        `and goes the same way (${JSON.stringify(c2)})`);
}
await sleep(1500);
// Back to Home, where ?fly is a pin again (Undo).
await sb.eval(`document.querySelector('#spaces .sp[data-space="1"]').click(), 1`);
await until(() => sb.eval(`document.querySelector('#spaces .sp.on')?.dataset.space === '1' && !!M.pinRow('?fly') && !document.querySelector('.space-spread')`));
await sleep(1500);
{
  const p = await sb.run(e => { const b = M.pinRow(e).getBoundingClientRect(); return {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; }, '?fly');
  await m('mouseMoved', p.x, p.y);
  await m('mousePressed', p.x, p.y, {...held, clickCount: 1});
  await sleep(1200);
  const pressed = await sb.run(e => { const s = getComputedStyle(M.pinRow(e)); return {scale: s.scale, opacity: s.opacity}; }, '?fly');
  check(pressed.scale === 'none' && +pressed.opacity === 0.8, `a press dims the row instead of scaling it (${JSON.stringify(pressed)})`);
  await m('mouseReleased', p.x, p.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(500);
}
await ghostDrag(true);
sb.close();
await closeBrowser('reduced motion');

// --- 3: --loafer-no-animations, as the suite runs ---------------------------------------
console.log('>> --loafer-no-animations');
await launch(['--loafer-no-animations'], 'off');
await browserCdp();
sb = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
await until(() => sb.eval(`document.querySelectorAll('.pinned-list > .pin-slot').length === 1 && !!document.querySelector('.newtab')`));
await sb.run(installHelpers);
await sleep(800);
r = await openTab(async () => {
  const had = new Set(M.today().map(x => x.dataset.key));
  const row = await M.until(() => M.today().find(x => !had.has(x.dataset.key)), 4000);
  const first = row && {h: M.height(row), entering: row.classList.contains('row-entering'), anims: row.getAnimations().length};
  row.querySelector('.acts > .x:not(.pin):not(.au)').click();
  await M.until(() => !row.isConnected, 3000);
  return {first, stand: document.querySelectorAll('.row-leaving').length};
});
check(r?.first && r.first.h === 38 && !r.first.entering && !r.first.anims && r.stand === 0,
      `a tab comes and goes at once, nothing animated (${JSON.stringify(r)})`);
r = await sb.run(async () => {
  document.querySelector('#spaces .sp[data-space="2"]').click();
  await M.until(() => document.querySelector('#spaces .sp.on')?.dataset.space === '2', 3000);
  return {spread: document.querySelectorAll('.space-spread').length,
          moving: document.querySelector('footer').classList.contains('drop-moving'),
          navy: getComputedStyle(document.documentElement).getPropertyValue('--navy').trim()};
});
check(r && !r.spread && !r.moving && r.navy === SUN, `a space by its icon: its colours at once, no spread, no drop (${JSON.stringify(r)})`);
// Sun has no pins: back to Home for the Undo bar.
await sb.eval(`document.querySelector('#spaces .sp[data-space="1"]').click(), 1`);
await until(() => sb.eval(`document.querySelector('#spaces .sp.on')?.dataset.space === '1' && M.pins().length === 1`));
r = await sb.run(async () => {
  const b = M.pins()[0].getBoundingClientRect();
  M.pins()[0].dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5}));
  await M.wait(100);
  [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.startsWith('Unpin')).click();
  const undo = document.getElementById('undo');
  const shown = !undo.hidden && undo.getAnimations().length === 0;
  document.getElementById('undo-btn').click();
  return {shown, hiddenAtOnce: undo.hidden};
});
check(r?.shown && r.hiddenAtOnce, `the Undo bar shows and hides at once (${JSON.stringify(r)})`);
await ghostDrag(true);
await peekGhostDrag();
sb.close();
await closeBrowser('no animations');

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
