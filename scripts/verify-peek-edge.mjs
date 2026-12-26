#!/usr/bin/env node
// The peek card's edge against its shadow, at fractional scales (LOAF-313).
// The card's colour is the sidebar page's, in its own web view; its shadow a
// layer of the browser's around the same rectangle, hollow inside. At 1.25
// and 1.45 the two rounded to different pixels and left a column neither
// painted: the bare page, a pale sliver right beside the card on a light page
// (#e7e5e2 where the shadow beside it was #c8c6c4). The shadow now lies under
// the card, its hollow 1 DIP inside it. Here, on a light page, the peek out:
// across the card's right edge, at three heights, the first pixel past the
// card is the shadow's darkest -- no lighter than the next ones out, and well
// darker than the bare page.
// At 1.25 the sidebar is 150 wide (164 with its room up to the page), and the
// ⋯ menu, which doesn't fit it, reaches over the page (LOAF-142): the region
// grows by as much, but the
// shadow stays round the card (LOAF-359) -- it had followed the region out
// to the menu's far edge, apart from the card.
// Then under --force-prefers-reduced-motion, slowed (LOAF-328): the card
// doesn't slide in, it's where it rests from the first frame, fading in.
//
//   node scripts/verify-peek-edge.mjs <chrome binary> <port>
//
// Its own browser, twice (1.25 and 1.45), with window dumps.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const luma = p => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
const SPACE = [0x14, 0xd6, 0xd6], PAGE = [0xf1, 0xef, 0xec];
const near = (a, b, t = 6) => a.every((v, i) => Math.abs(v - b[i]) <= t);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-peek-edge-'));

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
// The sidebar's region over UI DevTools: the pointer entering it, its width.
// |cls| another view in it instead: the peek's shadow, ShadowFrameView.
async function region(enter, cls = 'VerticalTabStripRegionView') {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    // The first |want| inside |root|: the region's own shadow, not the
    // page's, which comes first.
    const find = (root, want) => {
      let node = null;
      const walk = n => {
        const a = n.attributes || []; const i = a.indexOf('class');
        if (!node && i >= 0 && a[i + 1] === want) node = n;
        (n.children || []).forEach(walk);
      };
      walk(root);
      return node;
    };
    const regionNode = find(doc, 'VerticalTabStripRegionView');
    const node = cls === 'VerticalTabStripRegionView' ? regionNode : find(regionNode, cls);
    if (enter) {
      await ui.send('DOM.dispatchMouseEvent', {nodeId: regionNode.nodeId, event: {type: 'mouseEntered', x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
    }
    return (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  } finally { ui.close(); }
}
function frame(dump) {
  const files = fs.readdirSync(dump).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dump, f)).mtimeMs, s: fs.statSync(path.join(dump, f)).size}))
      .filter(x => x.s > 20000).sort((a, b) => b.t - a.t);
  return files[0] ? decodePng(fs.readFileSync(path.join(dump, files[0].f))) : null;
}

async function run(scale, narrow, reduced = false) {
  console.log(`>> at scale ${scale}${narrow ? ', the sidebar 150 wide' : ''}${reduced ? ', reduced motion, slowed' : ''}`);
  const tag = `${scale}${reduced ? 'r' : ''}`;
  const profile = path.join(TMP, `p${tag}`), dump = path.join(TMP, `d${tag}`);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.mkdirSync(dump);
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 5, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#14d6d6', folders: [], pins: []}]}},
    ...(narrow ? {vertical_tabs: {uncollapsed_width: 150}} : {})}));
  const log = path.join(TMP, `${tag}.log`);
  let exited = false;
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...(reduced ? ['--force-prefers-reduced-motion', '--loafer-motion-scale=8'] : ['--loafer-no-animations']),
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', `--force-device-scale-factor=${scale}`,
    '--ozone-override-screen-size=2400,1600', `--ozone-dump-file=${dump}`,
    "data:text/html,<title>light</title><body style='background:%23f1efec;margin:0'>",
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); return;
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  // Hidden as a person hides it, from the sidebar's own button.
  const sbT = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
  await until(() => sb.eval(`!!document.querySelector('#toggle-sidebar')`));
  // Hidden, the region is the hot zone at the window's left edge, which is
  // where the dump's x = 0 is: the window needn't be at the screen's.
  const hidden = await until(async () => {
    const r = await region(false);
    if (r && r.width < 50) return r;
    await sb.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
    await sleep(1200);
    return null;
  }, 15000);
  check(!!hidden, `the sidebar hidden (${JSON.stringify(hidden)})`);
  if (!hidden) { sb.close(); await quitCleanly(child, log, check, `peek edge (${scale})`, () => br.send('Browser.close')); return; }
  await sleep(1000);
  if (reduced) {
    // Every frame of the way out, from the pointer arriving: the card at its
    // resting place, never part of the way in from the left.
    await region(true);
    const seen = [];
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      const r = await region(false);
      if (r && r.width >= 140) seen.push(r.x);
    }
    const xs = [...new Set(seen)];
    check(seen.length > 3 && xs.length === 1 && xs[0] > hidden.x,
          `the peek comes out where it rests, no slide (${seen.length} looks, at x ${xs.join(' ')})`);
    sb.close();
    await quitCleanly(child, log, check, `peek edge (${scale}, reduced)`, () => br.send('Browser.close'));
    return;
  }
  // Out, not mid-slide: sliding, the region starts left of where it rests.
  const out = await until(async () => {
    const r = await region(true);
    return r && r.x >= hidden.x && r.width >= 140 ? r : null;
  }, 15000);
  check(!!out, `the peek is out over a light page (${JSON.stringify(out)})`);
  // A frame drawn once the slide is done -- the dump is one file, rewritten
  // as frames come, and none come once the card rests.
  const since = Date.now() - 400;
  await sleep(1500);
  const img = await until(() => {
    const f = path.join(dump, fs.readdirSync(dump).find(n => n.endsWith('.png')) || 'none');
    return fs.existsSync(f) && fs.statSync(f).mtimeMs > since ? frame(dump) : null;
  }, 6000);
  if (out && img) {
    for (const f of [0.3, 0.5, 0.8]) {
      const y = Math.round(img.height * f);  // below the rows, in the card's plain colour
      // The card's last column: the space's colour, near the region's right
      // edge (UI DevTools' bounds are DIPs, the dump physical pixels).
      const edge = Math.round((out.x + out.width - hidden.x) * scale);
      let x = edge - 24;
      while (x < edge + 24 && !near(img.px(x, y), SPACE)) x++;
      while (x < edge + 24 && near(img.px(x + 1, y), SPACE, 10)) x++;
      // Past it, the card's edge blends into the shadow (cyan, darkening),
      // then the shadow's grey. Nothing there may be lighter than the card,
      // and the first grey is the shadow's darkest: the pale column was a
      // grey lighter than the shadow after it.
      const grey = p => Math.max(...p) - Math.min(...p) < 30;
      let g = x + 1;
      const edgePx = [];
      while (g < x + 6 && !grey(img.px(g, y))) edgePx.push(img.px(g++, y));
      const first = img.px(g, y), second = img.px(g + 1, y), third = img.px(g + 2, y);
      check(edgePx.every(p => luma(p) <= luma(SPACE) + 8) &&
            luma(first) <= Math.min(luma(second), luma(third)) + 3 && luma(first) < luma(PAGE) - 25,
            `at ${Math.round(f * 100)}% down, the card meets its shadow at its darkest, no pale column between (${[...edgePx, first, second, third].map(hex).join(' ')}; the page is ${hex(PAGE)})`);
    }
  } else {
    check(false, 'a window dump with the peek');
  }
  if (narrow && out) {
    const shadow0 = await region(false, 'ShadowFrameView');
    await sb.eval(`document.getElementById('menu').click(), 1`);
    const wide = await until(async () => { const r = await region(false); return r && r.width > out.width + 20 ? r : null; });
    const shadow = await region(false, 'ShadowFrameView');
    const cardRight = out.x + out.width;
    check(!!wide && !!shadow && shadow.x + shadow.width <= cardRight && shadow.x + shadow.width >= cardRight - 2 &&
          JSON.stringify(shadow) === JSON.stringify(shadow0),
          `the ⋯ menu reaches over the page, the region grown (${out.width} -> ${wide?.width}), and the shadow stays round the card (${JSON.stringify(shadow0)} -> ${JSON.stringify(shadow)}, the card's right edge ${cardRight})`);
    // Drawn: the menu just past the card's edge is the menu's own colour --
    // the card's shadow, a layer over the sidebar page, lay across it there.
    // At the top of a row (plain, no text), beside the same row further in.
    const row = await sb.eval(`(() => { const sep = document.querySelector('.ctx .ctx-sep'); const m = document.querySelector('.ctx').getBoundingClientRect();
        const r = sep && [...document.querySelectorAll('.ctx > .ctx-item')].find(b => b.getBoundingClientRect().top > sep.getBoundingClientRect().bottom);
        const b = r && r.getBoundingClientRect(); return b && {y: b.top + 3, right: m.right, bottom: m.bottom}; })()`);
    const since = Date.now();
    await sb.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)'; true`);
    await sleep(300);
    await sb.eval(`document.body.style.backgroundColor = ''; true`);
    await sleep(900);
    const img2 = await until(() => {
      const f = path.join(dump, fs.readdirSync(dump).find(n => n.endsWith('.png')) || 'none');
      return fs.existsSync(f) && fs.statSync(f).mtimeMs > since ? frame(dump) : null;
    }, 6000);
    if (row && img2) {
      const py = Math.round((out.y - hidden.y + row.y) * scale);
      const at = x => img2.px(Math.round((out.x - hidden.x + x) * scale), py);
      const ref = at(row.right - 12);
      const near = [1, 2, 3, 4, 6, 10, 16].map(d => at(164 + d));
      check(near.every(p => Math.abs(luma(p) - luma(ref)) <= 6),
            `no shadow across the menu past the card's edge (${near.map(hex).join(' ')}; the menu ${hex(ref)})`);
      // Below the menu the card keeps its shadow: only the menu is cut out
      // of it, not the card's whole right side.
      const below = Math.round((out.y - hidden.y + row.bottom + 80) * scale);
      // The first pixel past the card's colour there: the shadow's.
      let x = Math.round((out.x - hidden.x + 154) * scale);
      while (x < img2.width - 1 && img2.px(x, below).every((v, i) => Math.abs(v - SPACE[i]) <= 12)) x++;
      const first = img2.px(x, below);
      check(luma(first) < luma(PAGE) - 25,
            `below the menu, the card's shadow is still there (${hex(first)} beside the card; the page ${hex(PAGE)})`);
    } else {
      check(false, 'a window dump with the menu open');
    }
    await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  }
  sb.close();
  await quitCleanly(child, log, check, `peek edge (${scale})`, () => br.send('Browser.close'));
}

await run(1.25, true);
await run(1.45, false);
await run(1.25, false, true);
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} peek edge check(s) failed` : '\nall peek edge checks passed');
process.exit(failures ? 1 : 0);
