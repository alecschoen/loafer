#!/usr/bin/env node
// Platforms: win
// How Loafer looks on Windows, LOAF-570, in the win11 VM (LOAF-473): the
// screen's own pixels, as DWM composed them, at 100% and at 150%
// (--force-device-scale-factor=1.5, Windows itself staying at 96 DPI, so the
// check places its points in physical pixels itself).
//
// - A solid space: the sidebar's lower area, its last
//   pixels before the page, the right margin and the bottom margin are the
//   space's colour (--accent);
//   the page's card rounds at its bottom corners -- the space's colour just
//   inside the corner, the page's white past the curve.
// - A sidebar menu, a real right-click on a row: inside it its own
//   background, its shadow just beside it, the sidebar's colour past that.
// - The command bar (the URL chip, as Ctrl+L): just inside its edges the
//   bar's own colour, and its outermost pixels the bar's colour or what was
//   under it, never a dark frame or a border of Windows' own; its corners
//   the same.
// - A gradient space ('Glow', #e06c75): the window left and right of the
//   page runs from its first colour at the top to its second at the bottom,
//   the sidebar's lower area nearer the second.
//
// Bounds from UI DevTools, in screen DIPs, mapped onto the window's client
// area as Windows reports it in physical pixels (probe.ps1's Client); the
// pixels read in the session through the agent (ScreenPixels). Screenshots
// of each state with `vm.sh shot`, in $LOAFER_LOG_DIR/win-look (default
// $HOME/src/.logs). Only meaningful through the stand-in,
// scripts/win/loafer-vm.mjs, as verify-win.sh runs it.
//
//   node scripts/verify-win-look.mjs <loafer-vm stand-in> <port>
//
// Uses <port> (DevTools) and +1 (UI DevTools). Its own browser, twice.
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';
import {sessionRun, lastJson} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const CORNER = 10;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-look-'));
const PROBE = fs.readFileSync(path.join(HERE, 'win/probe.ps1'), 'utf8');
const SHOTS = path.join(process.env.LOAFER_LOG_DIR || path.join(os.homedir(), 'src/.logs'), 'win-look');
fs.mkdirSync(SHOTS, {recursive: true});

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

// --- colours ------------------------------------------------------------------
const rgb = c => {
  if (!c) return null;
  if (c.startsWith('#')) return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const m = c.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : null;
};
const hex = a => a ? '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('') : 'none';
const diff = (a, b) => (!a || !b) ? 999 : Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const nearer = (p, a, b) => diff(p, a) < diff(p, b);
// How far a colour is from the line between two others: an edge pixel
// antialiased between the bar and what's under it is on that line.
const between = (p, a, b) => {
  let best = 999;
  for (let t = 0; t <= 1.0001; t += 0.05) best = Math.min(best, diff(p, a.map((v, i) => v + (b[i] - v) * t)));
  return best;
};

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function evalIn(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}

// --- Windows' side ------------------------------------------------------------
async function probe(body, what) {
  const r = await sessionRun(`${PROBE}\r\n${body}`, {timeout: 60000});
  const j = lastJson(r.out);
  if (!j) console.log(`   (probe ${what}: ${r.why}; ${r.out.trim().split('\n').slice(-3).join(' | ')})`);
  return j;
}
function shot(name) {
  const file = path.join(SHOTS, `${name}.png`);
  const r = spawnSync(path.join(HERE, 'win/vm.sh'), ['shot', file], {encoding: 'utf8'});
  console.log(`   (screenshot ${file}: ${r.status === 0 ? 'saved' : (r.stderr || '').trim()})`);
}

// --- one launch, at one scale -------------------------------------------------
async function run(scale) {
  const tag = scale === 1 ? '100' : `${Math.round(scale * 100)}`;
  console.log(`\n>> at ${tag}%`);
  const log = path.join(TMP, `chrome-${tag}.log`);
  const child = spawn(BIN, [
    '--test-type', '--disable-audio-output', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, `profile-${tag}`)}`,
    `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=960,620', '--window-position=20,20',
    ...(scale === 1 ? [] : [`--force-device-scale-factor=${scale}`]),
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  const killer = () => { if (!exited) child.kill('SIGTERM'); };
  process.on('exit', killer);

  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 120000, 500)) {
    check(false, `the browser came up in the VM at ${tag}%`); killer(); return;
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const quit = () => quitCleanly(child, log, check, `win-look-${tag}`, () => br.send('Browser.close'));
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());

  // A white page on screen, so the card is there.
  const pageId = (await br.send('Target.createTarget', {url: 'data:text/html,<title>Page</title><body style="background:%23fff">'})).result?.targetId;
  const pageT = await until(async () => (await targets()).find(t => t.id === pageId && t.title === 'Page'));
  const sideT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  check(!!pageT && !!sideT, 'a white page on screen, and the sidebar');
  if (!pageT || !sideT) { await quit(); return; }
  const sc = cdp(sideT.webSocketDebuggerUrl); await sc.ready; await sc.send('Runtime.enable');
  const side = expr => evalIn(sc, expr);
  const sheet = spaceSheet(side);
  await sleep(2000);

  // UI DevTools: the views' bounds on the screen, in DIPs.
  async function views() {
    const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
    try { await ui.ready; } catch { return null; }
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    if (!doc) { ui.close(); return null; }
    const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
    const found = {root: null, sidebar: [], pages: [], bars: []};
    const walk = n => {
      const c = attr(n, 'class');
      if (c === 'BrowserRootView' && !found.root) found.root = n;
      if (c === 'LoaferSidebarWebView') found.sidebar.push(n);
      if (c === 'ContentsWebView') found.pages.push(n);
      if (c === 'WebUIBubbleView') found.bars.push(n);
      (n.children || []).forEach(walk);
    };
    walk(doc);
    const b = async n => { const r = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
                           return r && {x: r.x, y: r.y, w: r.width, h: r.height}; };
    const biggest = async ns => { let best = null; for (const n of ns) { const r = await b(n); if (r && r.w * r.h > (best ? best.w * best.h : 0)) best = r; } return best; };
    const out = {root: found.root && await b(found.root), sidebar: await biggest(found.sidebar),
                 page: await biggest(found.pages), bar: await biggest(found.bars)};
    ui.close();
    return out;
  }
  const fmt = v => v ? `${v.x},${v.y} ${v.w}x${v.h}` : 'none';

  // Where the window's client area is on the screen, in physical pixels:
  // the scale is its width over the root view's.
  const client = await probe('Out-Json ([LoaferProbe]::Client())', 'client area');
  let v = await until(async () => { const x = await views(); return x?.root && x.page && x.sidebar ? x : null; });
  check(!!client && !!v, `the window's client area from Windows and its views from UI DevTools (${JSON.stringify(client)}; root ${fmt(v?.root)})`);
  if (!client || !v) { await quit(); return; }
  const [cx, cy, cw, ch, sw, sh] = client;
  const s = cw / v.root.w;
  console.log(`   (screen ${sw}x${sh}, client ${cw}x${ch} at ${cx},${cy}, root ${fmt(v.root)}, page ${fmt(v.page)}, sidebar ${fmt(v.sidebar)}; scale ${s.toFixed(3)})`);
  check(Math.abs(s - scale) < 0.02, `the window draws at ${tag}% (${(s * 100).toFixed(1)}%)`);
  check(cx >= 0 && cy >= 0 && cx + cw <= sw && cy + ch <= sh, 'the whole window on the screen');
  // A point in screen DIPs to the screen's physical pixel under it.
  const phys = ([x, y]) => [cx + Math.floor((x - v.root.x) * s), cy + Math.floor((y - v.root.y) * s)];
  const read = async (pts, what) => {
    const keys = Object.keys(pts);
    const flat = keys.flatMap(k => pts[k].raw ? pts[k].raw : phys(pts[k]));
    const r = await probe(`Out-Json @([LoaferProbe]::ScreenPixels(@(${flat.join(', ')})))`, what);
    const o = {};
    keys.forEach((k, i) => { o[k] = rgb(r?.[i]); });
    return o;
  };

  // ==============================================================================
  console.log('>> a solid space');
  const accent = rgb(await side(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`));
  const P = v.page, SB = v.sidebar, R = v.root;
  const right = P.x + P.w, bottom = P.y + P.h, midY = P.y + P.h / 2, midX = P.x + P.w / 2;
  let px = await read({
    sidebarLow: [SB.x + Math.min(30, SB.w / 4), SB.y + SB.h * 0.7],
    // Docked, the sidebar reaches the page (LOAF-597): its last pixels.
    besidePage: [P.x - 4, midY],
    marginRight: [(right + R.x + R.w) / 2, midY],
    marginBottom: [midX, (bottom + R.y + R.h) / 2],
    cornerL: [P.x + 1.5, bottom - 1.5], cornerR: [right - 1.5, bottom - 1.5],
    pastL: [P.x + CORNER + 4, bottom - 2], upL: [P.x + 2, bottom - CORNER - 4],
    pastR: [right - CORNER - 4, bottom - 2], upR: [right - 2, bottom - CORNER - 4],
    page: [midX, midY],
  }, 'solid space');
  shot(`${tag}-solid`);
  const white = a => !!a && a.every(c => c >= 240);
  for (const k of ['sidebarLow', 'besidePage', 'marginRight', 'marginBottom']) {
    check(diff(px[k], accent) <= 8, `${k}: the space's colour (${hex(px[k])}, space ${hex(accent)})`);
  }
  check(white(px.page), `the page is the page's white (${hex(px.page)})`);
  check(diff(px.cornerL, accent) <= 8 && diff(px.cornerR, accent) <= 8,
        `the card's bottom corners are rounded: just inside them, the space's colour (${hex(px.cornerL)}, ${hex(px.cornerR)})`);
  check(white(px.pastL) && white(px.upL) && white(px.pastR) && white(px.upR),
        `past the curves, along the bottom and up the sides, the page's white (${[px.pastL, px.upL, px.pastR, px.upR].map(hex).join(' ')})`);

  // ==============================================================================
  console.log('>> a sidebar menu');
  {
    const row = await side(`(() => { const r = [...document.querySelectorAll('.tab:not(.pin-slot)')].find(e => e.getBoundingClientRect().height > 0);
        if (!r) return null; const b = r.getBoundingClientRect(); return [b.left + 40, b.top + b.height / 2]; })()`);
    check(!!row, 'a tab row in the sidebar');
    if (row) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await sc.send('Input.dispatchMouseEvent', {type, x: row[0], y: row[1], button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1});
      }
      const m = await until(() => side(`(() => { const e = document.querySelector('.ctx'); if (!e || e.hidden) return null;
          const b = e.getBoundingClientRect(); if (!b.width) return null;
          return {l: b.left, t: b.top, r: b.right, b: b.bottom, bg: getComputedStyle(e).backgroundColor}; })()`), 4000);
      check(!!m, `the menu opens (${JSON.stringify(m)})`);
      if (m) {
        await sleep(600);
        // The sidebar page's top left on the screen is its view's.
        const at = (x, y) => [SB.x + x, SB.y + y];
        const my = (m.t + m.b) / 2;
        // Beside it: past its shadow (which reaches 9 DIPs out at the
        // sides), the sidebar; in the shadow, just left of its edge,
        // darker -- on a solid space the menu is the sidebar's own colour,
        // and its shadow is what shows it's drawn at all.
        const mp = await read({inside: at(m.r - 6, my), beside: at(m.l - 16, my), insideLow: at(m.r - 6, m.b - 8),
                               sh1: at(m.l - 1, my), sh2: at(m.l - 2, my), sh3: at(m.l - 3, my), sh4: at(m.l - 4, my)}, 'menu');
        shot(`${tag}-menu`);
        const bg = rgb(m.bg);
        check(diff(mp.inside, bg) <= 10 && diff(mp.insideLow, bg) <= 10,
              `inside it, its own background (${hex(mp.inside)}, ${hex(mp.insideLow)}; it says ${hex(bg)})`);
        check(diff(mp.beside, accent) <= 8, `beside it, past its shadow, the sidebar's colour (${hex(mp.beside)}, space ${hex(accent)})`);
        const shade = ['sh1', 'sh2', 'sh3', 'sh4'].map(k => mp[k]).filter(Boolean);
        const lum = a => a[0] * 0.299 + a[1] * 0.587 + a[2] * 0.114;
        check(shade.some(p => lum(p) < lum(accent) - 8),
              `its shadow just left of its edge, darker than the sidebar (${shade.map(hex).join(' ')})`);
        await side(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); document.body.click(); true`);
        await sleep(500);
      }
    }
  }

  // ==============================================================================
  console.log('>> the command bar');
  {
    // What's on the screen where the bar will be, before it opens: its
    // corners may show it, rounded, and its edges blend into it.
    await side(`document.querySelector('#urlopen').click(), 1`);
    const bv = await until(async () => { const x = await views(); return x?.bar && x.bar.w > 100 ? x : null; }, 6000);
    const barT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
    check(!!bv && !!barT, `the command bar opens (${fmt(bv?.bar)})`);
    if (bv && barT) {
      const B = bv.bar;
      const bc = cdp(barT.webSocketDebuggerUrl); await bc.ready;
      await until(() => evalIn(bc, `document.visibilityState === 'visible'`));
      await sleep(800);
      const body = rgb(await evalIn(bc, `getComputedStyle(document.body).backgroundColor`));
      // Its edges in physical pixels: the outermost row and column, and
      // one and three DIPs in, at the middle of each side.
      const [x0, y0] = phys([B.x, B.y]);
      const x1 = cx + Math.ceil((B.x + B.w - R.x) * s) - 1, y1 = cy + Math.ceil((B.y + B.h - R.y) * s) - 1;
      const [mx, my] = phys([B.x + B.w / 2, B.y + Math.min(24, B.h / 2)]);
      const [, myb] = phys([0, B.y + B.h / 2]);
      const d1 = Math.round(s), d3 = Math.round(3 * s);
      const pts = {
        outL: {raw: [x0, my]}, outR: {raw: [x1, my]}, outT: {raw: [mx, y0]}, outB: {raw: [mx, y1]},
        in1L: {raw: [x0 + d1, my]}, in1R: {raw: [x1 - d1, my]}, in1T: {raw: [mx, y0 + d1]}, in1B: {raw: [mx, y1 - d1]},
        in3L: {raw: [x0 + d3, myb]}, in3R: {raw: [x1 - d3, myb]}, in3T: {raw: [mx, y0 + d3]}, in3B: {raw: [mx, y1 - d3]},
        cTL: {raw: [x0, y0]}, cTR: {raw: [x1, y0]}, cBL: {raw: [x0, y1]}, cBR: {raw: [x1, y1]},
      };
      const on = await read(pts, 'bar open');
      shot(`${tag}-commandbar`);
      // Closed again, what was under it.
      await evalIn(bc, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})), 1`);
      await until(async () => { const x = await views(); return x && !(x.bar && x.bar.w > 100); }, 4000);
      await sleep(600);
      const under = await read(pts, 'bar closed');
      bc.close();
      const inner = ['in1L', 'in1R', 'in1T', 'in1B', 'in3L', 'in3R', 'in3T', 'in3B'];
      check(inner.every(k => diff(on[k], body) <= 12),
            `just inside its edges, the bar's own colour (${inner.map(k => hex(on[k])).join(' ')}, bar ${hex(body)})`);
      const outer = ['outL', 'outR', 'outT', 'outB', 'cTL', 'cTR', 'cBL', 'cBR'];
      const bad = outer.filter(k => !on[k] || !under[k] || between(on[k], body, under[k]) > 16);
      check(bad.length === 0,
            `its outermost pixels and corners are the bar's colour or what was under it, no frame or border (${outer.map(k => `${k} ${hex(on[k])}/${hex(under[k])}`).join(', ')}; bar ${hex(body)})`);
    }
  }

  // ==============================================================================
  console.log('>> a gradient space');
  {
    await sheet.openNew();
    await sheet.fill({name: 'Glow', color: '#e06c75', gradient: true});
    const ends = await side(`[...['#cdot', '#cdot2']].map(sel => getComputedStyle(document.querySelector(sel)).backgroundColor)`);
    await sheet.save();
    const on = await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Glow'`);
    check(on, 'a gradient space made and shown');
    await sleep(1200);
    const [from, to] = (ends || []).map(rgb);
    v = await views() || v;
    const P2 = v.page, SB2 = v.sidebar, R2 = v.root;
    const r2 = P2.x + P2.w;
    const g = await read({
      leftTop: [P2.x - 4, P2.y + 30], leftBottom: [P2.x - 4, P2.y + P2.h - 30],
      rightTop: [(r2 + R2.x + R2.w) / 2, P2.y + 30], rightBottom: [(r2 + R2.x + R2.w) / 2, P2.y + P2.h - 30],
      sidebarLow: [SB2.x + Math.min(30, SB2.w / 4), SB2.y + SB2.h * 0.7],
    }, 'gradient');
    shot(`${tag}-gradient`);
    for (const side_ of ['left', 'right']) {
      const t = g[`${side_}Top`], b = g[`${side_}Bottom`];
      check(!!from && !!to && nearer(t, from, to) && nearer(b, to, from) && diff(t, b) > 20,
            `${side_} of the page the window runs from ${hex(from)} at the top to ${hex(to)} at the bottom (${hex(t)} -> ${hex(b)})`);
    }
    check(!!from && !!to && nearer(g.sidebarLow, to, from), `the sidebar's lower area nearer ${hex(to)} (${hex(g.sidebarLow)})`);
  }

  sc.close();
  await quit();
  process.removeListener('exit', killer);
}

await run(1);
await run(1.5);
console.log(failures ? `\n${failures} Windows look check(s) failed` : '\nall Windows look checks passed');
process.exit(failures ? 1 : 0);
