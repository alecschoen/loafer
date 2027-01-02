#!/usr/bin/env node
// Docked DevTools in Loafer's look (LOAF-292, the maintainer's pick B4d).
//
// DevTools takes Chrome's colours from devtools://theme/colors.css ("Match
// Chrome color theme", on by default), but on Chrome's default theme it kept
// its own white surfaces -- or grey ones in a dark desktop -- over them, and
// its light or dark followed the desktop. Now its panels are the space's
// lighter shade with the space's text, and it runs dark where the space's
// text is white. For each of a light space (green, dark text) and a dark one
// (navy, white text): DevTools opened docked by Ctrl+Shift+I on a page; its
// surface and text variables; dark mode or not; and in a window dump, the
// panel's own pixels that colour.
//
// Docked, it sits on the window as the sidebar does: the page keeps its card,
// the margin -- the space's colour -- between it and DevTools; the Elements
// tree and Styles two cards with the space between them; the main tabs one
// chip naming the open panel (it was an empty pill once: TabbedPane sets its
// tabs' widths), first in the bar, which pressed opens a menu of its own in
// the space's colours: each panel with its icon, the open one a pill; a pick
// opens it, by mouse or keyboard; the gap between the tree and Styles all
// handle, with a pill on hover; no empty status bar under the cards; the
// drawer, opened by Escape, a card a gap from them. Docked at the bottom, the
// same; undocked, Chromium's own DevTools again, no gap or chip.
//
// Also: device mode's toolbar and size presets are one rounded card, and the
// page in it has its whole emulated width (LOAF-295); on a gradient space
// the chip's menu lies on the gradient the page does (LOAF-300), a third
// browser. gen-devtools.py makes it all.
//
//   node scripts/verify-devtools.mjs <chrome binary> <port>
//
// Its own browser, twice, with window dumps (--ozone-dump-file).
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-devtools-'));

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
const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
// White laid over |c| by |a|, as the page colours make the cards.
const over = (c, a) => c.map(v => Math.round(v + (255 - v) * a));

// The window's latest full frame.
function frame(dumpDir) {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs, s: fs.statSync(path.join(dumpDir, f)).size}))
      .filter(x => x.s > 20000).sort((a, b) => b.t - a.t);
  return files[0] ? decodePng(fs.readFileSync(path.join(dumpDir, files[0].f))) : null;
}

const runOf = (img, x, y, dx, dy, rgb, max = 60) => {
  let n = 0;
  while (n < max && diff(img.px(x + dx * n, y + dy * n), rgb) <= 12) n++;
  return n;
};

// The page's card and DevTools' cards in the window: the page ends, the
// window's margin -- the space's colour -- then DevTools; its Elements tree
// and Styles two cards with the space between them. |side|: where DevTools
// is docked.
async function framing(c, img, color, card, side) {
  const space = rgbOf(color);
  const white = [255, 255, 255];
  if (side === 'right') {
    const y = Math.round(img.height * 0.3);
    let x = img.width - 1;
    while (x > 0 && diff(img.px(x, y), white) > 4) x--;  // the page's right edge
    const gap = runOf(img, x + 1, y, 1, 0, space);
    check(gap >= 8 && gap <= 30 && diff(img.px(x + 1 + gap, y), rgbOf(card)) <= 12,
          `docked right, the page's card ends ${gap} px of the space's colour before DevTools' card (want 8-30)`);
    // Down DevTools' right part: the tree's card, the space, Styles' card.
    const cx = img.width - 300;
    let yy = 80;
    while (yy < img.height && diff(img.px(cx, yy), rgbOf(card)) <= 12) yy++;
    let between = 0;
    for (; yy < img.height - 40 && !between; yy++) between = runOf(img, cx, yy, 0, 1, space, 30);
    check(between >= 6, `the Elements tree and Styles are two cards, ${between} px of the space between them`);
  } else {
    const x = Math.round(img.width * 0.5);
    let y = img.height - 1;
    while (y > 0 && diff(img.px(x, y), white) > 4) y--;  // the page's bottom edge
    const gap = runOf(img, x, y + 1, 0, 1, space);
    check(gap >= 8 && gap <= 70 && y < img.height * 0.8,
          `docked at the bottom, the page's card ends ${gap} px of the space's colour above DevTools (the margin and its bar)`);
  }
}

async function chipState(c) {
  return c.eval(`(() => { const sr = document.querySelector('.main-tabbed-pane').shadowRoot;
    const t = sr.querySelector('.tabbed-pane-header-tab.selected'); const r = t.getBoundingClientRect();
    const shown = [...sr.querySelectorAll('.tabbed-pane-header-tab')].filter(e => e.getBoundingClientRect().width > 0);
    return {x: r.x, y: r.y, w: r.width, h: r.height, text: t.textContent.trim(), shown: shown.length,
            bg: getComputedStyle(t).backgroundColor}; })()`);
}

// The window's margin between the page and DevTools is its handle too: the
// root split's resizer is the margin, wholly (it was DevTools' 6 px on its
// own edge), a pill in it on hover, a drag from its far side moving it.
async function rootHandle(c, dump, color, dark) {
  const geo = () => c.eval(`(() => { const sr = document.querySelector('.loafer-root-split').shadowRoot;
    const box = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; };
    const res = sr.querySelector('.shadow-split-widget-resizer');
    return {res: box(res), side: box(sr.querySelector('.shadow-split-widget-sidebar')),
            margin: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--loafer-dt-margin')),
            pill: getComputedStyle(res, '::after').opacity}; })()`);
  const g = await geo();
  check(!!g && g.margin >= 4 && Math.abs(g.res.w - g.margin) <= 1 && Math.abs(g.res.x + g.res.w - g.side.x) <= 1,
        `the margin between the page and DevTools is all handle (resizer ${g && `${Math.round(g.res.x)}+${Math.round(g.res.w)}`}, DevTools from ${g && Math.round(g.side.x)}, margin ${g?.margin})`);
  check(g?.pill === '0', `no pill in it at rest (opacity ${g?.pill})`);
  const cx = g.res.x + g.res.w / 2, cy = g.res.y + g.res.h / 2;
  await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: cx, y: cy});
  await sleep(600);
  const h = await geo();
  const img = frame(dump);
  let px = null;
  if (img) {
    const row = Math.round(img.height * 0.3);
    let left = 150; while (left < img.width && diff(img.px(left, row), [255, 255, 255]) > 4) left++;
    let top = 0; while (top < img.height && diff(img.px(left + 40, top), [255, 255, 255]) > 4) top++;
    px = img.px(Math.round(left + cx), Math.round(top + cy));
  }
  const want = over(rgbOf(color), dark ? 0.16 : 0.72);
  check(h?.pill === '1' && px && diff(px, want) <= 16,
        `hovered, its pill shows, beside the page (opacity ${h?.pill}, ${px ? hex(px) : 'no dump'}, want ${hex(want)})`);
  // From the margin's page side, 60 px left: DevTools grows by that.
  const x0 = g.res.x + 2;
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: x0, y: cy, button: 'left', clickCount: 1});
  for (let i = 1; i <= 6; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: x0 - 10 * i, y: cy, button: 'left', buttons: 1});
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: x0 - 60, y: cy, button: 'left', clickCount: 1});
  await sleep(500);
  const d = await geo();
  const grew = d ? Math.round(d.side.w - g.side.w) : null;
  check(grew !== null && Math.abs(grew - 60) <= 4, `dragged from the page's side of the margin, DevTools follows (${grew} px for 60)`);
}

// The main panels' tabs are one chip naming the open panel, first in the bar
// as in the maintainer's mockup (CardsChip); pressed, it lists them all in a
// menu of its own in the space's colours -- each with its icon, the open one a
// pill, no check marks -- and a pick there opens that panel.
const panelsJs = `(() => { const host = [...document.querySelectorAll('[data-devtools-glass-pane]')]
    .find(e => e.shadowRoot?.querySelector('.loafer-panels'));
  const m = host?.shadowRoot.querySelector('.loafer-panels'); if (!m) return null; const r = m.getBoundingClientRect();
  const rows = [...m.querySelectorAll('button')].map(b => ({text: b.textContent.trim(), selected: b.classList.contains('selected'),
    icon: b.querySelectorAll('svg > *').length > 0, bg: getComputedStyle(b).backgroundColor, y: b.getBoundingClientRect().y,
    h: b.getBoundingClientRect().height}));
  return {x: r.x, y: r.y, w: r.width, h: r.height, bg: getComputedStyle(m).backgroundColor, rows}; })()`;
const rgbText = s => (s.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);

async function click(c, x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await c.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1});
  }
}

async function chip(c, dump, color) {
  const k = await chipState(c);
  check(k?.text === 'Elements' && k.w > 50 && k.shown === 1,
        `the main tabs are one chip, "${k?.text}", ${Math.round(k?.w ?? 0)} px wide (${k?.shown} tab shown) -- it was an empty pill, its width set by TabbedPane`);
  const first = await c.eval(`(() => { const sr = document.querySelector('.main-tabbed-pane').shadowRoot;
    const b = sr.querySelector('.tabbed-pane-left-toolbar > devtools-button'); return b ? b.getBoundingClientRect().x : null; })()`);
  check(first !== null && k && first > k.x + k.w, `the chip comes first in the bar, the inspect button after it (chip at ${Math.round(k?.x)}, button at ${Math.round(first)})`);
  // The error and issue counters are pills; the button inside each clear --
  // it inherited the pill's translucent colour and painted a square of it
  // inside the pill (2026-10-18).
  const counters = await c.eval(`(() => { const sr = document.querySelector('.main-tabbed-pane').shadowRoot;
    const inner = host => { const r = host.shadowRoot; const b = r?.querySelector('.icon-button') ||
        r?.querySelector('icon-button')?.shadowRoot?.querySelector('.icon-button'); return b ? getComputedStyle(b).backgroundColor : null; };
    return [...sr.querySelectorAll('.status-buttons > icon-button, .status-buttons > devtools-issue-counter')]
        .map(h => ({pill: getComputedStyle(h).backgroundColor, inner: inner(h)})); })()`);
  check(counters?.length > 0 && counters.every(x => x.inner === 'rgba(0, 0, 0, 0)' && x.pill !== 'rgba(0, 0, 0, 0)'),
        `the counters are pills with nothing square inside them (${JSON.stringify(counters)})`);
  const status = await c.eval(`(() => { const sb = [...document.querySelectorAll('*')].map(e => e.shadowRoot?.querySelector('.status-bar')).find(Boolean);
    return sb ? sb.getBoundingClientRect().height : 0; })()`);
  check(status === 0, `DevTools' empty status bar takes no room under the cards (${status} px)`);
  await click(c, k.x + k.w / 2, k.y + k.h / 2);
  const m = await until(() => c.eval(panelsJs), 5000);
  const selected = m?.rows.filter(r => r.selected) ?? [];
  check(!!m && m.rows.length >= 8 && m.rows.every(r => r.icon) && selected.length === 1 && selected[0].text === 'Elements',
        `pressed, it lists the panels, each with its icon, the open one a pill (${m ? `${m.rows.length} rows, selected ${selected.map(r => r.text)}` : 'no menu'})`);
  check(!!m && diff(rgbText(m.bg), rgbOf(color)) <= 2,
        `the menu is the space's colour (${m?.bg}, want ${color})`);
  check(!!m && m.y >= k.y + k.h && Math.abs(m.x - k.x) <= 2, `and opens under the chip (${m && `${Math.round(m.x)},${Math.round(m.y)}`})`);
  check((await chipState(c))?.text === 'Elements', 'pressing it switches nothing by itself');
  // A pick opens that panel; the chip names it.
  const consoleRow = m?.rows.find(r => r.text === 'Console');
  if (consoleRow) await click(c, m.x + 40, consoleRow.y + consoleRow.h / 2);
  const picked = await until(async () => { const s = await chipState(c); return s?.text === 'Console' && s; }, 5000);
  check(!!picked && !(await c.eval(panelsJs)), `Console picked there opens it, the menu gone (chip "${picked?.text ?? (await chipState(c))?.text}")`);
  // And back, by the keyboard: open, Up to Elements, Enter; Escape shuts it.
  const k2 = await chipState(c);
  await click(c, k2.x + k2.w / 2, k2.y + k2.h / 2);
  await until(() => c.eval(panelsJs), 5000);
  const key = async (key, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk}); } };
  await key('ArrowUp', 'ArrowUp', 38);
  await key('Enter', 'Enter', 13);
  const back = await until(async () => { const s = await chipState(c); return s?.text === 'Elements' && s; }, 5000);
  check(!!back, `the keyboard picks too: ↑ and Enter back to Elements (chip "${(await chipState(c))?.text}")`);
  // A panel that can be closed (Security) shows no x in the chip.
  const k1 = await chipState(c);
  await click(c, k1.x + k1.w / 2, k1.y + k1.h / 2);
  const m1 = await until(() => c.eval(panelsJs), 5000);
  const sec = m1?.rows.find(r => r.text === 'Security');
  if (sec) await click(c, m1.x + 40, sec.y + sec.h / 2);
  await until(async () => (await chipState(c))?.text === 'Security', 5000);
  const x = await c.eval(`(() => { const sr = document.querySelector('.main-tabbed-pane').shadowRoot;
    const b = sr.querySelector('.tabbed-pane-header-tab.selected .tabbed-pane-close-button');
    return {closeable: !!b, w: b ? b.getBoundingClientRect().width : 0}; })()`);
  check((await chipState(c))?.text === 'Security' && x?.closeable && x.w === 0,
        `a panel that can be closed, Security, shows no x in the chip (${JSON.stringify(x)})`);
  // And back to Elements.
  const k3 = await chipState(c);
  await click(c, k3.x + k3.w / 2, k3.y + k3.h / 2);
  const m3 = await until(() => c.eval(panelsJs), 5000);
  const el = m3?.rows.find(r => r.text === 'Elements');
  if (el) await click(c, m3.x + 40, el.y + el.h / 2);
  await until(async () => (await chipState(c))?.text === 'Elements', 5000);
  await click(c, k.x + k.w / 2, k.y + k.h / 2);
  await until(() => c.eval(panelsJs), 5000);
  await key('Escape', 'Escape', 27);
  const shut = await until(async () => !(await c.eval(panelsJs)), 3000);
  await click(c, k.x + k.w / 2, k.y + k.h / 2);
  await until(() => c.eval(panelsJs), 5000);
  await click(c, k.x + k.w / 2, k.y + k.h / 2);
  const shut2 = await until(async () => !(await c.eval(panelsJs)), 3000);
  check(!!shut && !!shut2, `Escape shuts it, and so does the chip pressed again (${!!shut}, ${!!shut2})`);
}

// The gap between the Elements tree and Styles is all handle: the resizer is
// the gap exactly (it was 6 px centred on Styles' edge, so only the gap's
// bottom line could be dragged); a pill in it on hover only, in a selected
// row's colour, drawn in the window; a drag from the gap's top part moves it.
async function gapHandle(c, dump, color, dark) {
  const geo = () => c.eval(`(() => { const sr = document.querySelector('.loafer-elements-split').shadowRoot;
    const box = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; };
    const res = sr.querySelector('.shadow-split-widget-resizer');
    return {res: box(res), main: box(sr.querySelector('.shadow-split-widget-main')),
            side: box(sr.querySelector('.shadow-split-widget-sidebar')),
            pill: getComputedStyle(res, '::after').opacity}; })()`);
  const g = await geo();
  const exact = g && Math.abs(g.res.y - (g.main.y + g.main.h)) <= 1 && Math.abs(g.res.y + g.res.h - g.side.y) <= 1 && g.res.h >= 8;
  check(!!exact, `the resizer is the whole gap (resizer ${g && `${Math.round(g.res.y)}+${Math.round(g.res.h)}`}, gap ${g && `${Math.round(g.main.y + g.main.h)}..${Math.round(g.side.y)}`})`);
  check(g?.pill === '0', `no pill in it at rest (opacity ${g?.pill})`);
  const cx = g.res.x + g.res.w / 2, cy = g.res.y + g.res.h / 2;
  await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: cx, y: cy});
  await sleep(600);
  const h = await geo();
  // In the window: DevTools' page starts where the page's card does (it fills
  // the contents area, the page over part of it).
  const img = frame(dump);
  let px = null;
  if (img) {
    const row = Math.round(img.height * 0.3);
    let left = 150; while (left < img.width && diff(img.px(left, row), [255, 255, 255]) > 4) left++;
    let top = 0; while (top < img.height && diff(img.px(left + 40, top), [255, 255, 255]) > 4) top++;
    px = img.px(Math.round(left + cx), Math.round(top + cy));
  }
  const want = over(rgbOf(color), dark ? 0.16 : 0.72);
  check(h?.pill === '1' && px && diff(px, want) <= 16,
        `hovered, the pill shows, in a selected row's colour (opacity ${h?.pill}, ${px ? hex(px) : 'no dump'}, want ${hex(want)})`);
  // Dragged from the gap's top 2 px, 80 px up: Styles grows by that.
  const y0 = g.res.y + 2;
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: cx, y: y0, button: 'left', clickCount: 1});
  for (let i = 1; i <= 8; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: cx, y: y0 - 10 * i, button: 'left', buttons: 1});
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: cx, y: y0 - 80, button: 'left', clickCount: 1});
  await sleep(300);
  const d = await geo();
  const grew = d ? Math.round(d.side.h - g.side.h) : null;
  check(grew !== null && Math.abs(grew - 80) <= 4, `dragged from the gap's top, Styles follows (${grew} px for 80)`);
}

// Device mode (Ctrl+Shift+M), LOAF-295's D1: its toolbar and the size
// presets one rounded card, the presets chips on one row; the emulated screen
// whole -- Loafer's margin cut 14 px off its right edge once, as if it were
// the page beside DevTools -- and rounded, with no grip at rest. Then off.
async function deviceMode(c, dump) {
  const key = async () => { for (const type of ['rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, modifiers: 10, key: 'M', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77}); } };
  await key();
  const d = await until(() => c.eval(`(() => {
    const view = [...document.querySelectorAll('*')].map(e => e.shadowRoot).find(r => r?.querySelector('.device-mode-toolbar'));
    if (!view) return null;
    const q = s => view.querySelector(s); const box = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; };
    const bars = [...view.querySelectorAll('.device-mode-preset-bar')];
    const grip = q('.device-mode-right-resizer > div') || q('.device-mode-bottom-resizer > div');
    return {toolbar: getComputedStyle(q('.device-mode-toolbar')).borderTopLeftRadius,
            presets: getComputedStyle(q('.device-mode-presets-container-inner')).borderBottomLeftRadius,
            chips: bars.map(b => box(b)), labels: bars.filter(b => getComputedStyle(b.querySelector('span')).visibility === 'visible').length,
            screen: box(q('.device-mode-screen-area')), page: box(q('.device-mode-page-area')),
            screenRadius: getComputedStyle(q('.device-mode-screen-area')).borderTopLeftRadius,
            grip: grip ? getComputedStyle(grip).opacity : 'none'}; })()`).then(v => v && v.page.w > 0 ? v : null), 8000);
  check(d && d.toolbar === '10px' && d.presets === '10px',
        `device mode: its toolbar and presets one rounded card (${d ? `${d.toolbar}/${d.presets}` : 'no device mode'})`);
  const oneRow = d && new Set(d.chips.map(b => Math.round(b.y))).size === 1;
  check(d && d.chips.length === 7 && d.labels === 7 && oneRow,
        `the size presets are ${d?.chips.length} labelled chips on one row (${d?.labels} labels, ${oneRow ? 'one row' : 'wrapped'})`);
  check(d && d.screenRadius === '10px' && d.grip === '0',
        `the emulated screen is rounded, its resize grip hidden at rest (${d?.screenRadius}, opacity ${d?.grip})`);
  // The page Chromium draws there is the whole emulated width: its bounds as
  // DevTools reports them, against the window dump's white page.
  await sleep(1000);
  const img = frame(dump);
  if (img && d) {
    const row = Math.round(img.height * 0.6);
    let left = 150; while (left < img.width && diff(img.px(left, row), [255, 255, 255]) > 4) left++;  // the device's page
    let right = left; while (right < img.width && diff(img.px(right, row), [255, 255, 255]) <= 4) right++;
    check(Math.abs((right - left) - d.page.w) <= 2,
          `and the page in it is whole: ${right - left} px of the ${Math.round(d.page.w)} px emulated (cut by the margin, it was 14 px short)`);
  } else {
    check(false, 'a window dump of device mode');
  }
  await key();
  await until(() => c.eval(`![...document.querySelectorAll('*')].map(e => e.shadowRoot).find(r => r?.querySelector('.device-mode-toolbar'))`), 5000);
}

// The drawer (Escape opens the Console under the panels) a card of its own,
// a gap from them.
async function drawer(c) {
  const d = await until(() => c.eval(`(() => {
    const host = document.querySelector('.loafer-drawer-split');
    const side = host?.shadowRoot?.querySelector('.shadow-split-widget-sidebar:not(.maximized)');
    if (!side || side.getBoundingClientRect().height < 20) return null;
    const cs = getComputedStyle(side);
    return {top: cs.marginTop, left: cs.marginLeft, radius: cs.borderTopLeftRadius}; })()`), 5000);
  check(d && (d.top === '10px' || d.left === '10px') && d.radius === '10px',
        `the drawer is a card of its own, a gap from the panels (${d ? `margin ${d.top}/${d.left}, corners ${d.radius}` : 'no drawer'})`);
}

// On a gradient space the chip's menu takes the gradient where it lies --
// DevTools' page lies on the window's gradient fixed to its own view, as
// Loafer's pages do -- rather than one solid midpoint (LOAF-300): its pixels
// against what is just left of it, at its top and its bottom, in the dump.
async function gradientMenu(c, dump) {
  const k = await chipState(c);
  await click(c, k.x + k.w / 2, k.y + k.h / 2);
  const m = await until(() => c.eval(panelsJs), 5000);
  const bg = await c.eval(`(() => { const host = [...document.querySelectorAll('[data-devtools-glass-pane]')]
      .find(e => e.shadowRoot?.querySelector('.loafer-panels'));
    if (!host) return ''; const cs = getComputedStyle(host.shadowRoot.querySelector('.loafer-panels'));
    return cs.backgroundImage + ' ' + cs.backgroundAttachment; })()`);
  check(!!m && bg.includes('linear-gradient') && bg.endsWith('fixed'),
        `on a gradient space the chip's menu lies on the gradient DevTools does, fixed as it is (${bg.slice(0, 70)}…)`);
  await sleep(1200);
  const img = frame(dump);
  if (!img || !m) { check(false, 'a window dump with the menu'); return; }
  // DevTools' page starts where the page's card does.
  const row = Math.round(img.height * 0.3);
  let left = 150; while (left < img.width && diff(img.px(left, row), [255, 255, 255]) > 4) left++;
  let top = 0; while (top < img.height && diff(img.px(left + 40, top), [255, 255, 255]) > 4) top++;
  // At its top and its bottom: the gradient differs between them, as the
  // window's does beside it; one solid colour would match at most one.
  const at = yy => ({menu: img.px(Math.round(left + m.x + 10), yy), beside: img.px(Math.round(left + m.x - 6), yy)});
  const hi = at(Math.round(top + m.y + 3)), lo = at(Math.round(top + m.y + m.h - 3));
  check(diff(hi.menu, hi.beside) <= 10 && diff(lo.menu, lo.beside) <= 10 && diff(hi.menu, lo.menu) > 6,
        `and it is the window's colour beside it, top to bottom (top ${hex(hi.menu)} / ${hex(hi.beside)}, bottom ${hex(lo.menu)} / ${hex(lo.beside)})`);
}

async function run(name, color, dark, color2 = '') {
  console.log(`>> ${name} (${color}${color2 ? ` to ${color2}` : ''}), ${dark ? 'white' : 'dark'} text`);
  const profile = path.join(TMP, name);
  const dump = path.join(TMP, `${name}-dump`);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.mkdirSync(dump);
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 5, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color, color2, folders: [], pins: []}]}}}));
  const log = path.join(TMP, `${name}.log`);
  let exited = false;
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1600,1000', '--ozone-override-screen-size=1920,1200',
    `--ozone-dump-file=${dump}`, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); return;
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?data:text/html,<title>probe</title><h1>A page</h1>`, {method: 'PUT'})).json();
  await sleep(1500);
  const page = cdp(t.webSocketDebuggerUrl); await page.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'I', code: 'KeyI',
                                               windowsVirtualKeyCode: 73, nativeVirtualKeyCode: 73});
  }
  const dt = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(x => (x.url || '').startsWith('devtools://devtools')), 10000);
  check(!!dt, 'Ctrl+Shift+I opens DevTools, docked');
  if (dt) {
    const c = cdp(dt.webSocketDebuggerUrl); await c.ready;
    // A gradient space: only the chip's menu against the window (LOAF-300).
    if (color2) {
      await sleep(3000);
      await gradientMenu(c, dump);
      c.close(); page.close();
      await quitCleanly(child, log, check, `devtools (${name})`, () => br.send('Browser.close'));
      return;
    }
    const card = hex(over(rgbOf(color), dark ? 0.10 : 0.72));
    const want = {card, text: dark ? '#ffffff' : '#0e1621'};
    const got = await until(async () => {
      const s = await c.eval(`(() => {
        const cs = getComputedStyle(document.documentElement);
        const v = n => cs.getPropertyValue(n).trim().slice(0, 7).toLowerCase();
        return {card: v('--sys-color-cdt-base-container'), surface: v('--sys-color-surface'), text: v('--sys-color-on-surface'),
                dark: document.documentElement.classList.contains('theme-with-dark-background')};
      })()`);
      return s && s.card === want.card && s.dark === dark && s;
    }, 10000) || await c.eval(`(() => { const cs = getComputedStyle(document.documentElement);
        return {card: cs.getPropertyValue('--sys-color-cdt-base-container').trim(),
                dark: document.documentElement.classList.contains('theme-with-dark-background')}; })()`);
    check(got?.card === want.card && got?.surface === want.card,
          `its panels are the space's lighter shade (${got?.card}, want ${want.card}), not Chrome's white or grey`);
    check(got?.text === want.text, `with the space's text (${got?.text}, want ${want.text})`);
    check(got?.dark === dark, `in ${dark ? 'dark' : 'light'} mode, as the space's text says (${got?.dark ? 'dark' : 'light'})`);
    // In the window: DevTools' empty panel area, right of the page, at
    // mid-height below the element tree.
    await sleep(1500);
    const img = frame(dump);
    if (img) {
      const px = img.px(img.width - 200, Math.round(img.height * 0.45));
      check(diff(px, rgbOf(card)) <= 12, `and drawn so in the window (${hex(px)} at the panel, want ${card})`);
      await framing(c, img, color, card, 'right');
    } else {
      check(false, 'a window dump to read');
    }
    await gapHandle(c, dump, color, dark);
    await deviceMode(c, dump);
    await rootHandle(c, dump, color, dark);
    await chip(c, dump, color);
    for (const type of ['rawKeyDown', 'keyUp']) {
      await c.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
    }
    await drawer(c, dump, color);
    // Docked at the bottom: the same framing, the chip still the bar's.
    await c.eval(`(async () => { const L = await import('./ui/legacy/legacy.js');
      L.DockController.DockController.instance().setDockSide('bottom'); })()`);
    await sleep(2500);
    const bottom = frame(dump);
    if (bottom) await framing(c, bottom, color, card, 'bottom');
    check((await chipState(c))?.text === 'Elements', 'docked at the bottom, the bar is still one chip');
    // Undocked, in a window of its own: Chromium's DevTools, asked for its
    // colours again (devtools_window.cc) -- it kept the gap and the chip.
    await c.eval(`(async () => { const L = await import('./ui/legacy/legacy.js');
      L.DockController.DockController.instance().setDockSide('undocked'); })()`);
    const undocked = await until(async () => {
      const s = await c.eval(`(() => { const cs = getComputedStyle(document.documentElement);
        return {gap: cs.getPropertyValue('--loafer-dt-gap').trim(), chip: cs.getPropertyValue('--loafer-dt-chip').trim(),
                tabs: [...document.querySelector('.main-tabbed-pane').shadowRoot.querySelectorAll('.tabbed-pane-header-tab')]
                    .filter(t => t.getBoundingClientRect().width > 0).length}; })()`);
      return s && !s.gap && !s.chip && s.tabs > 1 && s;
    }, 10000);
    check(!!undocked, `undocked, Chromium's own look: no gap or chip, its tabs back (${undocked?.tabs ?? 'none'} shown)`);
    c.close();
  }
  page.close();
  await quitCleanly(child, log, check, `devtools (${name})`, () => br.send('Browser.close'));
}

await run('green', '#2fcf79', false);
await run('navy', '#1e2b4a', true);
await run('gradient', '#2fcf79', false, '#7a4fd6');
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} devtools check(s) failed` : '\nall devtools checks passed');
process.exit(failures ? 1 : 0);
