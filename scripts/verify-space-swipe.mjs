#!/usr/bin/env node
// Swiping between spaces (LOAF-72): a sideways drag on the space's empty
// background, or a two-finger swipe on a touchpad, moves the space with it
// while the next or previous one slides in -- a still picture of that space,
// its name, pins and tabs, in its own text colours, over a window shifting
// between the two spaces' colours (Alec
// chose the full picture, as in Arc). Past a third of the sidebar, or with a
// flick, it switches; short of that it springs back. At the first and last
// space it stays. A drag that starts on a row is still the row's drag, and a
// menu open stops it.
//
// A drag goes on past the next space (LOAF-607): a space for each sidebar's
// width, landing on the nearest and never switching to the ones gone past;
// held at the window's left edge it goes on by itself, to the last. A second
// swipe 50 ms after the first moves one more space (LOAF-500).
//
//   node scripts/verify-space-swipe.mjs <devtools-port> [<ui-devtools-port> <dump-dir>]
// With UI DevTools and window dumps it also reads the window's own colour
// mid-drag: the window shifts between the two spaces' colours, rounded
// corners and top edge included, and ends on the new one without a jump.
// Run by verify-sidebar.sh against a profile seeded with three spaces, Home,
// Work (a gradient) and Play, each with a pin, in that order. The pointer and
// the wheel are DevTools' Input events on the sidebar's page, which arrive as
// real pointer and wheel events; LOAF-500's gestures, begun and ended, are
// its synthesizeScrollGesture.
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';

const [port, uiPort, dumpDir] = process.argv.slice(2);
if (!port) { console.error('usage: verify-space-swipe.mjs <port>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(), on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sidebarT) { check(false, 'the sidebar is up'); process.exit(1); }
const c = cdp(sidebarT.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const thrown = [];
c.on(m => {
  if (m.method === 'Runtime.exceptionThrown') {
    thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
  }
});
await sleep(2000);

const spaceName = () => c.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`);
const ghost = () => c.eval(`(() => { const g = document.querySelector('.swipe-ghost'); if (!g) return null;
    const b = g.getBoundingClientRect();
    return {name: g.querySelector('.space-name')?.textContent.trim(),
            pins: [...g.querySelectorAll('.pin-slot .t')].map(t => t.textContent.trim()),
            bg: getComputedStyle(g).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(g).backgroundImage === 'none' ? 'transparent' : 'painted',
            vars: {text: g.style.getPropertyValue('--text')},
            text: g.style.getPropertyValue('--text'), x: Math.round(b.x)}; })()`);
// Where each part of a space is laid out, top to bottom -- in the picture
// (|inGhost|, less its slide) or in the real lists: its name, the pinned rows,
// the divider and its Clear button, the Today list, New Tab and the tab rows.
const layout = inGhost => c.eval(`(() => {
  const g = document.querySelector('.swipe-ghost');
  const root = ${inGhost} ? g : document.body;
  if (!root) return null;
  const dx = ${inGhost} ? g.getBoundingClientRect().x : 0;
  // The space's own parts: not the picture's, nor the downloads sheet's
  // divider, which is no part of a space (LOAF-83).
  const pick = sel => [...root.querySelectorAll(sel)].filter(e => ${inGhost} || !e.closest('.swipe-ghost, .dl-sheet'));
  const box = e => { const r = e.getBoundingClientRect(); return [Math.round(r.x - dx), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(','); };
  const parts = {head: pick('.space-head'), pins: pick('.pinned-list > *'), divider: pick('.divider'),
                 clear: pick('.divider .clear'), today: pick('.today-list'), rows: pick('.today-list > *')};
  const out = {};
  for (const [k, els] of Object.entries(parts)) out[k] = els.map(box).join(' | ');
  return out;
})()`);
const listX = () => c.eval(`Math.round(new DOMMatrix(getComputedStyle(document.querySelector('body > .lists')).transform).m41)`);
const settled = () => until(async () => !(await c.eval(`document.body.classList.contains('swiping')`)), 3000);
const W = await c.eval('innerWidth');
// Empty background in the Today list, below its rows.
const empty = await c.eval(`(() => { const l = document.querySelector('body > .lists > .today-list').getBoundingClientRect();
    return {x: Math.round(l.left + l.width / 2), y: Math.round(l.bottom - 20)}; })()`);

// The window's own paint, from the dumps: where the window and the sidebar's
// region are (UI DevTools), and the latest frame.
async function geometry() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    if (attr(n, 'class') === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (attr(n, 'class') === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {win: await b(found.win), region: await b(found.region)};
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) out.page = r; }
  ui.close();
  return out;
}
async function paint() {
  await sleep(300);  // a frame or two to reach the dump
  const f = fs.readdirSync(dumpDir).filter(n => n.endsWith('.png'))
      .map(n => ({n, t: fs.statSync(`${dumpDir}/${n}`).mtimeMs, s: fs.statSync(`${dumpDir}/${n}`).size}))
      .filter(x => x.s > 20000).sort((a, c) => c.t - a.t)[0];
  const img = decodePng(fs.readFileSync(`${dumpDir}/${f.n}`));
  const g = await geometry();
  const at = (x, y) => img.px(x - g.win.x, y - g.win.y).slice(0, 4);
  const mid = Math.round(g.page.y + g.page.height / 2);
  return {
    // The bare window between the sidebar and the page.
    margin: at(g.page.x - 5, mid),
    // The window's top edge above the sidebar, where a line of the old
    // colour showed.
    top: g.region.y > g.win.y ? at(g.region.x + 100, g.win.y + Math.floor((g.region.y - g.win.y) / 2)) : null,
    // Just inside the window's top-left rounding: outside the window.
    corner: at(g.win.x + 1, g.win.y + 1),
  };
}
const dist = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
const mouse = (type, x, y, extra = {}) => c.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
// Press at |from|, move by |dx| in |steps|, |stepMs| apart; |hold| runs
// before the release, mid-drag.
async function drag(from, dx, {steps = 16, stepMs = 40, hold} = {}) {
  await mouse('mouseMoved', from.x, from.y);
  await mouse('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', Math.round(from.x + dx * i / steps), from.y, {button: 'left', buttons: 1});
    if (stepMs) await sleep(stepMs);
  }
  const mid = hold ? await hold() : null;
  await mouse('mouseReleased', from.x + dx, from.y, {button: 'left', buttons: 0, clickCount: 1});
  return mid;
}

// Work gets an open tab of its own, so the picture has rows in its Today
// list too; then back to Home.
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  const dot = id => c.eval(`document.querySelector('#spaces .sp[data-space="${id}"]').click(), 1`);
  await dot(2);
  await until(async () => (await spaceName()) === 'Work');
  await br.send('Target.createTarget', {url: `${base}/json/version?worktab`});
  await until(() => c.eval(`document.querySelectorAll('body > .lists > .today-list .tab').length === 1`));
  await dot(1);
  await until(async () => (await spaceName()) === 'Home');
  await sleep(800);
  br.close();
}
check(await spaceName() === 'Home', `starts in Home, the first of three spaces (${await spaceName()})`);
const rootText = await c.eval(`document.documentElement.style.getPropertyValue('--text')`);

// --- A drag past the threshold: the next space slides in, and it switches ----------
{
  const before = dumpDir ? await paint() : null;
  const mid = await drag(empty, -Math.round(W * 0.5), {hold: async () => ({ghost: await ghost(), x: await listX(),
                                                                           layout: await layout(true),
                                                                           paint: dumpDir ? await paint() : null})});
  const g = mid.ghost;
  check(!!g && g.name === 'Work' && g.pins.includes('Bravo'),
        `dragging left, Work slides in beside Home: its name and its pins (${JSON.stringify(g && {name: g.name, pins: g.pins})})`);
  var g0 = g?.bg;
  check(!!g && g.text && g.text !== rootText,
        `in its own text colours: Work's (${g?.text} vs Home's ${rootText})`);
  check(mid.x < -W * 0.4 && g && Math.abs(g.x - (W + mid.x)) <= 2,
        `Home's list follows the pointer and Work sits right beside it (list at ${mid.x}, Work at ${g?.x})`);
  await until(async () => (await spaceName()) === 'Work');
  await settled();
  check(await spaceName() === 'Work' && !(await ghost()) && await listX() === 0,
        `released past a third of the sidebar: it switches to Work, and the picture goes (${await spaceName()})`);
  // The picture was Work laid out exactly as it landed: nothing moves.
  {
    const landed = await layout(false);
    const off = Object.keys(landed).filter(k => mid.layout?.[k] !== landed[k]);
    check(!!mid.layout?.clear, `the picture has the divider's Clear button (${mid.layout?.clear || 'none'})`);
    check(off.length === 0,
          `every part of Work sits in the picture where it lands -- name, pins, divider, Clear, list, rows (${off.length ? off.map(k => `${k}: ${mid.layout?.[k]} vs ${landed[k]}`).join('; ') : 'all the same'})`);
  }
  if (dumpDir) {
    await sleep(600);
    const after = await paint();
    const m = mid.paint;
    check(m.margin && dist(m.margin, before.margin) > 30 && dist(m.margin, after.margin) > 30,
          `mid-drag the window itself is between the two colours: ${hex(before.margin)} -> ${hex(m.margin)} -> ${hex(after.margin)}`);
    check(!m.top || dist(m.top, m.margin) < 30,
          `and its top edge above the sidebar is that colour too, no line of the old one (${m.top ? hex(m.top) : 'no edge'} vs ${hex(m.margin)})`);
    check(dist(m.corner, before.corner) < 10 && m.corner[3] === before.corner[3],
          `the window's rounded corner stays clear, nothing square over it (${hex(before.corner)}/${before.corner[3]} -> ${hex(m.corner)}/${m.corner[3]})`);
    check(g0 === 'transparent', `the picture paints no background of its own (${g0})`);
    await sleep(1500);
    const settled = await paint();
    check(dist(settled.margin, after.margin) < 6,
          `after the switch the window stays on the new colour: nothing jumps once the preview hands over (${hex(after.margin)} -> ${hex(settled.margin)})`);
  }
}

// --- A short drag springs back ------------------------------------------------------
{
  const before = dumpDir ? await paint() : null;
  const mid = await drag(empty, -Math.round(W * 0.15), {steps: 8, stepMs: 60, hold: async () => dumpDir ? await paint() : null});
  await settled();
  await sleep(400);
  check(await spaceName() === 'Work' && !(await ghost()) && await listX() === 0,
        `a short, slow drag springs back: still Work (${await spaceName()})`);
  if (dumpDir) {
    await sleep(600);
    const back = await paint();
    check(dist(mid.margin, before.margin) > 6 && dist(back.margin, before.margin) < 6,
          `and the window's colour, which had begun to shift, is Work's again (${hex(before.margin)} -> ${hex(mid.margin)} -> ${hex(back.margin)})`);
  }
}

// --- A flick: short but fast ------------------------------------------------------------
{
  // Back to back, no pause: fast whatever the machine's load (a flick is a
  // speed, and spaced-out events on a busy machine read as a slow drag).
  await drag(empty, -Math.round(W * 0.2), {steps: 3, stepMs: 0});
  await until(async () => (await spaceName()) === 'Play');
  await settled();
  check(await spaceName() === 'Play', `a short flick switches: on to Play (${await spaceName()})`);
}

// --- The last space: nothing past it --------------------------------------------------
{
  const mid = await drag(empty, -Math.round(W * 0.5), {hold: async () => ({ghost: await ghost(), x: await listX()})});
  await settled();
  await sleep(500);
  check(!mid.ghost && mid.x > -W * 0.2 && await spaceName() === 'Play',
        `at the last space it gives a little and stays: nothing slides in (list at ${mid.x}, ${await spaceName()})`);
}

// --- Back the other way ------------------------------------------------------------------
{
  const mid = await drag(empty, Math.round(W * 0.5), {hold: ghost});
  await until(async () => (await spaceName()) === 'Work');
  await settled();
  check(mid?.name === 'Work' && await spaceName() === 'Work',
        `dragging right, the previous space comes in from the left: back to Work (${mid?.name}, ${await spaceName()})`);
}

// --- On past the next space (LOAF-607) -----------------------------------------------------
// A drag went no further than the neighbour: past a sidebar's width the
// neighbour slid on out and left the sidebar empty. Each width is a space now,
// and at the window's left edge, where the pointer can't go on, holding does.
{
  const dot = async (id, name) => { await c.eval(`document.querySelector('#spaces .sp[data-space="${id}"]').click(), 1`);
    await until(async () => (await spaceName()) === name); await settled(); await sleep(300); };
  // Every space the header names from here on: the ones gone past aren't among them.
  await c.eval(`window.__names = []; { let last; const f = () => { const n = document.querySelector('body > .space-head .space-name')?.textContent.trim();
      if (n && n !== last) window.__names.push(last = n); requestAnimationFrame(f); }; f(); } 1`);
  const pictures = () => c.eval(`[...document.querySelectorAll('.swipe-ghost')].map(g => ({name: g.querySelector('.space-name').textContent, x: Math.round(g.getBoundingClientRect().x)})).sort((a, b) => a.x - b.x)`);
  const said = p => p.map(g => `${g.name} at ${g.x}`).join(', ');
  const names = async () => { const n = await c.eval('window.__names'); await c.eval('window.__names.length = 0, 1'); return n || []; };

  await dot(3, 'Play'); await names();
  const by = Math.round(W * 1.7);
  let mid = await drag(empty, by, {steps: 30, hold: async () => { await sleep(200); return pictures(); }});
  await until(async () => (await spaceName()) === 'Home');
  await settled();
  let seen = await names();
  check(mid?.length === 2 && mid[0].name === 'Home' && mid[1].name === 'Work' && Math.abs(mid[1].x - (by - W)) <= 2 && mid[1].x - mid[0].x === W,
        `dragged right by 1.7 sidebars from Play, Work is on its way out and Home coming in, side by side (${said(mid || [])})`);
  check(await spaceName() === 'Home' && !seen.includes('Work') && !(await ghost()) && await listX() === 0,
        `let go there it lands on Home, and Work was never switched to (${seen.join(' > ')})`);

  await dot(3, 'Play');
  await drag(empty, Math.round(W * 1.3), {steps: 26, hold: () => sleep(200)});
  await until(async () => (await spaceName()) === 'Work');
  await settled(); await sleep(300);
  check(await spaceName() === 'Work', `let go at 1.3 it lands on the nearest, Work (${await spaceName()})`);

  await dot(3, 'Play');
  mid = await drag(empty, W * 3, {steps: 30, hold: async () => { await sleep(200); return {pictures: await pictures(), sheet: await c.eval(`!document.querySelector('.dl-sheet').hidden`)}; }});
  await until(async () => (await spaceName()) === 'Home');
  await settled(); await sleep(300);
  check(mid?.pictures.length === 1 && mid.pictures[0].name === 'Home' && mid.pictures[0].x > 0 && mid.pictures[0].x < W * .4 && !mid.sheet &&
            await spaceName() === 'Home' && !(await c.eval(`document.body.classList.contains('dl-open')`)),
        `past the first space it gives a little and stays there, without Downloads (${said(mid?.pictures || [])}, on ${await spaceName()})`);

  // Back again before letting go.
  await dot(3, 'Play');
  await mouse('mousePressed', empty.x, empty.y, {button: 'left', buttons: 1, clickCount: 1});
  for (const x of [.5, 1, 1.6, 1.2, .8, .4, .1, 0]) { await mouse('mouseMoved', Math.round(empty.x + W * x), empty.y, {button: 'left', buttons: 1}); await sleep(80); }
  await sleep(200);
  await mouse('mouseReleased', empty.x, empty.y, {button: 'left', buttons: 0, clickCount: 1});
  await settled(); await sleep(300);
  check(await spaceName() === 'Play' && !(await ghost()) && await listX() === 0, `dragged out and all the way back, it stays on Play (${await spaceName()})`);

  await dot(1, 'Home'); await names();
  await mouse('mousePressed', empty.x, empty.y, {button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', Math.round(empty.x + (1 - empty.x) * i / 10), empty.y, {button: 'left', buttons: 1}); await sleep(20); }
  const short = await pictures();
  const at = async name => { const t0 = Date.now(); const ok = await until(async () => (await pictures()).some(g => g.name === name && g.x === 0), 4000); return ok ? Date.now() - t0 : null; };
  const first = await at('Work'), second = await at('Play');
  await sleep(1000);
  const end = await pictures();
  await mouse('mouseReleased', 1, empty.y, {button: 'left', buttons: 0, clickCount: 1});
  await until(async () => (await spaceName()) === 'Play');
  await settled();
  seen = await names();
  check(short.length === 1 && first > 300 && second > 400 && first < 1600 && second < 1600,
        `held at the window's left edge it goes on, Work after ${first} ms and Play ${second} ms later`);
  check(end.length === 1 && end[0].name === 'Play' && end[0].x === 0 && await spaceName() === 'Play' && !seen.includes('Work'),
        `and stops at the last, where letting go leaves it (${said(end)}; ${seen.join(' > ')})`);
  await dot(2, 'Work');
}

// --- A row's drag stays the row's --------------------------------------------------------
{
  const row = await c.eval(`(() => { const r = document.querySelector('.pinned-list .pin-slot').getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  // Sideways, but short of the band inside the edge: held there, a row's
  // drag switches space on purpose, its neighbour peeking in (LOAF-139).
  const mid = await drag(row, -Math.round(W * 0.3), {hold: ghost});
  await sleep(600);
  check(!mid && await spaceName() === 'Work', `a drag that starts on a pin is the pin's: no swipe (${await spaceName()})`);
}

// --- Not with a menu open ----------------------------------------------------------------
{
  await c.eval(`document.querySelector('#menu').click(), 1`);
  await until(() => c.eval(`!!document.querySelector('.ctx')`));
  const mid = await drag(empty, -Math.round(W * 0.5), {hold: ghost});
  await sleep(600);
  check(!mid && await spaceName() === 'Work', `with a menu open, a drag doesn't swipe (${await spaceName()})`);
  await c.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  await sleep(300);
}

// --- A touchpad swipe: one space per swipe, however long the momentum -------------------
{
  await c.eval(`window.__dx = 0; document.addEventListener('wheel', e => { if (!window.__dx) window.__dx = Math.sign(e.deltaX); }, {capture: true}), 1`);
  await mouse('mouseMoved', empty.x, empty.y);
  // The fingers, then the momentum: 40 sideways wheel events in all.
  for (let i = 0; i < 40; i++) {
    await mouse('mouseWheel', empty.x, empty.y, {deltaX: i < 12 ? 25 : 12, deltaY: 0});
    await sleep(16);
  }
  await settled();
  await sleep(600);
  const dir = await c.eval('window.__dx');
  const expected = dir > 0 ? 'Play' : 'Home';
  check(await spaceName() === expected,
        `a two-finger swipe moves exactly one space, to ${expected}, momentum and all (now ${await spaceName()}; wheel deltaX ${dir > 0 ? '+' : '-'})`);
  // A vertical scroll is not a swipe.
  const before = await spaceName();
  for (let i = 0; i < 20; i++) {
    await mouse('mouseWheel', empty.x, empty.y, {deltaX: 3, deltaY: 40});
    await sleep(16);
  }
  await sleep(600);
  check(await spaceName() === before && !(await ghost()), `scrolling up and down doesn't swipe (${await spaceName()})`);
}

// --- Wherever the pointer rests (LOAF-492) ---------------------------------------------
// The pointer stays put through a two-finger swipe while the space slides
// away under it. Near the sidebar's right edge a swipe on to the next space
// stalled once the lists' edge passed the pointer -- the events then reached
// the body -- and sprang back, again and again; near the left edge, the
// previous space. And after a switch the momentum, landing beside the lists,
// no longer held the lock: it started a second swipe, two spaces or the
// downloads sheet. From each edge, each way: one space, never a step back
// before it lands, no sheet, through a long momentum.
{
  const toWork = async () => {
    for (let k = 0; k < 6 && (await spaceName() !== 'Work' || await c.eval(`document.body.classList.contains('dl-open')`)); k++) {
      await c.eval(`(() => { const b = [...document.querySelectorAll('footer button')].find(b => (b.title || b.getAttribute('aria-label') || '').includes('Work')); b?.click(); return 1; })()`);
      await sleep(500);
    }
    return await spaceName() === 'Work';
  };
  const y = await c.eval(`Math.round(document.querySelector('body > .lists > .today-list').getBoundingClientRect().bottom - 20)`);
  for (const [where, frac] of [['left', 0.12], ['right', 0.88]]) {
    for (const dir of [1, -1]) {
      if (!await toWork()) { check(false, `back on Work before the ${where} swipe`); continue; }
      const x = Math.round(W * frac);
      const want = dir > 0 ? 'Play' : 'Home';
      await mouse('mouseMoved', x, y);
      // The fingers, then a momentum that dies away over a second and a half.
      const trace = [];
      for (let i = 0; i < 60; i++) {
        await mouse('mouseWheel', x, y, {deltaX: dir * (i < 10 ? 25 : Math.max(1, Math.round(14 * (1 - (i - 10) / 50)))), deltaY: 0});
        trace.push(await c.eval(`document.body.classList.contains('swiping') ? Math.abs(parseFloat(document.body.style.getPropertyValue('--swipe-x')) || 0) : -1`));
        await sleep(16);
      }
      await settled();
      await sleep(600);
      // Back towards where it was, while still under way: a stall's spring.
      // And none again once it has landed: the momentum's second swipe.
      let back = 0, started = false, landed = false, again = false;
      for (let i = 1; i < trace.length; i++) {
        if (landed) { again ||= trace[i] >= 0; continue; }
        if (trace[i] > 0) started = true;
        if (started && trace[i - 1] > 0 && trace[i] >= 0 && trace[i] < trace[i - 1] - 2) back++;
        if (started && trace[i] < 0) landed = true;
      }
      const sheet = await c.eval(`document.body.classList.contains('dl-open')`);
      check(await spaceName() === want && !sheet && back === 0 && !again,
            `a swipe with the pointer at the sidebar's ${where} edge, fingers ${dir > 0 ? 'left' : 'right'}, moves one space to ${want} (now ${await spaceName()}${sheet ? ', downloads sheet open' : ''}${again ? ', a second swipe after it landed' : ''}; ${back} step${back === 1 ? '' : 's'} back on the way: ${trace.slice(0, 16).map(Math.round).join(' ')})`);
    }
  }
  await toWork();
}

// --- A second swipe soon after the first (LOAF-500) ------------------------------------
// After a switch the sidebar swallows the wheel events still coming, the
// momentum, so one swipe is one space -- until none has come for a while.
// A second swipe made within that while kept it going with its own events,
// and was swallowed whole: one space where two were swiped. On Windows the
// glide after a swipe goes on for a long time, so it happened all the time
// there. The browser now tells the page when new fingers come down: a
// gesture beginning after one that moved. DevTools' synthesizeScrollGesture
// sends each gesture as the touchpad does, begun, moving and ended -- its
// mouse source, as headless joins its touchpad gestures into one -- and
// repeated 50 ms apart its second lands inside the old lock. Last, as a
// gesture that moved arms the browser for the next one to begin.
{
  const goTo = async n => {
    for (let k = 0; k < 6 && (await spaceName() !== n || await c.eval(`document.body.classList.contains('dl-open')`)); k++) {
      await c.eval(`(() => { const b = [...document.querySelectorAll('footer button')].find(b => (b.title || b.getAttribute('aria-label') || '').includes('${n}')); b?.click(); return 1; })()`);
      await sleep(500);
    }
    return await spaceName() === n;
  };
  const at = await c.eval(`(() => { const r = document.querySelector('body > .lists > .today-list').getBoundingClientRect(); return {x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 20)}; })()`);
  await c.eval(`window.__sw = []; document.addEventListener('wheel', e => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) window.__sw.push(performance.now()); }, true); 1`);
  // xDistance < 0: fingers moving left, deltaX > 0, the next space.
  for (const [xd, from, mid, want] of [[-300, 'Home', 'Work', 'Play'], [300, 'Play', 'Work', 'Home']]) {
    if (!await goTo(from)) { check(false, `on ${from} before the two swipes`); continue; }
    await sleep(800);
    await c.eval(`window.__sw = []; 1`);
    await c.send('Input.synthesizeScrollGesture', {x: at.x, y: at.y, xDistance: xd, yDistance: 0, gestureSourceType: 'mouse',
                                                   speed: 1500, repeatCount: 1, repeatDelayMs: 50});
    await sleep(1200);
    // The longest pause between two events is the one between the gestures.
    const times = await c.eval(`window.__sw`) || [];
    let gap = 0;
    for (let i = 1; i < times.length; i++) gap = Math.max(gap, times[i] - times[i - 1]);
    check(times.length > 10 && gap < 300,
          `the second swipe begins ${Math.round(gap)} ms after the first's last event, inside the 300 ms the lock waited (${times.length} events)`);
    const now = await spaceName();
    check(now === want, `two swipes ${xd < 0 ? 'left' : 'right'}, the second 50 ms after the first, move two spaces, ${from} to ${want} (now ${now}${now === mid ? ': the second was swallowed' : ''})`);
  }
  await goTo('Work');
}

check(thrown.length === 0, `the sidebar threw nothing (${thrown.length ? thrown.join('; ') : 'clean'})`);
process.exit(failures ? 1 : 0);
