#!/usr/bin/env node
// Popup windows in Loafer's look (LOAF-268): a page's window.open popup wears
// Loafer's frame in the colours of the space it was opened from -- the bar
// (the dots, the address pill, two round buttons) over the page as a rounded
// card in the margin -- instead of Chromium's grey title strip and location
// bar. Read from the headless platform's window dumps (--ozone-dump-file):
// the popup's own dump, the newest of its size.
//
// - A solid space: the band round the card is the space's colour; the card
//   sits in the margin with rounded corners; no title strip above the bar.
// - The pill and the buttons show on the band, the address's text reads.
// - A light space: dark text. A gradient space: its gradient, top to bottom.
// - A space edited while its popup is open: the popup follows.
// - A private window's popup: black.
// - Site controls: the button opens the panel, in the popup's colours.
// - Open as a tab: the page moves into the window that opened it, into the
//   popup's space, and the popup goes.
// - "Space around the page": an open popup's margin and bar follow the
//   slider, at 85% of it.
// - The close dot closes the popup.
//
// Each popup is sized differently, to tell their dumps apart.
//
//   node scripts/verify-popup-look.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), +1 (the pages) and +2 (UI DevTools, to press the
// bar's buttons). Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex, rgb, diff} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-popup-look-'));
const DUMPS = path.join(TMP, 'dumps');
fs.mkdirSync(DUMPS);
// The popups' size, set over DevTools: headless opens popups at their
// minimum size, whatever window.open asks for. Each a little wider than the
// last, so each one's dump is told apart from the others'.
const POP_W = 520, POP_H = 440;
// The popup's margin: 85% of "Space around the page" (a fresh profile's
// 14), at least 4 (LoaferPopupBar::Margin); section 8 changes it. The bar:
// a 28px pill with three quarters of the margin above and below it, at
// least 6.
const popupMargin = m => Math.max(4, Math.round(m * 0.85));
const barPad = pm => Math.max(6, Math.round(pm * 0.75));
let MARGIN = popupMargin(14), PAD = barPad(MARGIN);
const PILL = 28;

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  if (req.url.startsWith('/popup')) {
    // A white page, its text in the top left only: the card reads as white.
    res.end('<!doctype html><title>Popup</title><body style="margin:0;background:#fff">' +
            '<p style="margin:8px;font:13px sans-serif">Signing in</p>');
  } else {
    res.end('<!doctype html><title>Opener</title><p>The page that opens the popup.');
  }
}).listen(PAGE_PORT, '127.0.0.1');

const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--disable-features=OptimizationHints,MediaRouter', `--ozone-dump-file=${DUMPS}`,
  // UI DevTools presses the bar's buttons only with synthetic events on.
  '--enable-features=ui-debug-tools-enable-synthetic-events',
  `--enable-ui-devtools=${UI_PORT}`,
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,820',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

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
  c.eval = async (e, gesture = false) => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: gesture}))?.result?.result?.value;
  return c;
}
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;

// --- UI DevTools: the views' real bounds, and the bar's buttons pressed ---------
const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
await ui.ready;
await ui.send('DOM.enable'); await ui.send('CSS.enable');
const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
async function bounds(n) {
  const r = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result || {};
  const v = {};
  for (const m of (r.matchedCSSRules || [])) for (const p of (m.rule?.style?.cssProperties || [])) v[p.name] = p.value;
  return {x: +v.X, y: +v.Y, w: +v.Width, h: +v.Height};
}
const size = bounds;
// Each popup's page card in its BrowserView: the margin left and below it,
// and the bar's height above it, from the views themselves. The window dump
// can't tell the margin from the frame's own border, now both are the
// space's colour; on a desktop that border is shadow, outside the window.
async function popupCards() {
  const doc = (await ui.send('DOM.getDocument')).result?.root;
  const out = [];
  const walk = async n => {
    if (cls(n) === 'BrowserView' && (n.children || []).some(c => cls(c) === 'LoaferPopupBar')) {
      const bv = await bounds(n);
      const mcv = (n.children || []).find(c => cls(c) === 'MultiContentsView');
      if (mcv) {
        const c = await bounds(mcv);
        out.push({width: bv.w, left: c.x, top: c.y, right: bv.w - c.x - c.w, bottom: bv.h - c.y - c.h});
      }
    }
    for (const c of (n.children || [])) await walk(c);
  };
  if (doc) await walk(doc);
  return out;
}
// The card of the popup whose window is |width| wide: the BrowserView a few
// pixels narrower, inside the frame.
async function cardOf(width) {
  const cards = await popupCards();
  return cards.filter(c => c.width <= width && c.width > width - 20).sort((a, b) => b.width - a.width)[0] || null;
}

const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
if (!sidebarT) { check(false, 'the sidebar came up'); process.exit(1); }
const sb = cdp(sidebarT.webSocketDebuggerUrl);
await sb.ready;
const sheet = spaceSheet(e => sb.eval(e));
await sleep(2500);
const accent = () => sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()`);
const dotColour = sel => sb.eval(`(() => { const m = getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor.match(/\\d+/g);
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); })()`);

// --- reading a popup --------------------------------------------------------

// A popup's latest frame: the newest dump of its size since |since|.
async function popupFrame(since, width) {
  for (let i = 0; i < 30; i++) {
    const files = fs.readdirSync(DUMPS).filter(f => f.endsWith('.png'))
        .map(f => ({f, t: fs.statSync(path.join(DUMPS, f)).mtimeMs})).filter(x => x.t >= since).sort((a, b) => b.t - a.t);
    for (const {f} of files) {
      try {
        const img = decodePng(fs.readFileSync(path.join(DUMPS, f)));
        if (img.width === width && img.height === POP_H) return img;
      } catch {}
    }
    await sleep(250);
  }
  return null;
}

const lum = c => { const v = x => { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * v(c[0]) + 0.7152 * v(c[1]) + 0.0722 * v(c[2]); };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const WHITE = [255, 255, 255];
// A pixel, black outside the image: a window without the card measures
// nonsense, which the checks then fail on, rather than throwing.
const at = (img, x, y) => (x >= 0 && y >= 0 && x < img.width && y < img.height
                           ? img.px(Math.round(x), Math.round(y)) : [0, 0, 0]);

// The card (the white page) and what's round it, measured from the middle.
function measure(img) {
  const midY = Math.round(img.height * 0.7), midX = Math.round(img.width / 2);
  const isPage = p => diff(p, WHITE) <= 6;
  let left = midX; while (left > 0 && isPage(at(img, left - 1, midY))) left--;
  let right = midX; while (right < img.width - 1 && isPage(at(img, right + 1, midY))) right++;
  let top = midY; while (top > 0 && isPage(at(img, midX, top - 1))) top--;
  let bottom = midY; while (bottom < img.height - 1 && isPage(at(img, midX, bottom + 1))) bottom++;
  // The band: just outside the card, beside it and below it.
  const bandLeft = at(img, left - 4, midY), bandBottom = at(img, midX, bottom + 4);
  // Where the band starts at the window's edge: the first of three pixels
  // in a row like it (the headless frame's own edge, a few pixels of its
  // own, can come close to a light band in one of them).
  const like = (x, y, band) => diff(at(img, x, y), band) <= 6;
  let x0 = 0;
  while (x0 < left && !(like(x0, midY, bandLeft) && like(x0 + 1, midY, bandLeft) && like(x0 + 2, midY, bandLeft))) x0++;
  let y1 = img.height - 1;
  while (y1 > bottom && !(like(midX, y1, bandBottom) && like(midX, y1 - 1, bandBottom) && like(midX, y1 - 2, bandBottom))) y1--;
  // The bar: the pill's middle row, just above the card.
  const barY = top - PAD - PILL / 2;
  return {left, right, top, bottom, bandLeft, bandBottom, x0, y1, barY, midY};
}

// What the bar shows along its middle row: the pill's fill (its commonest
// colour unlike the band), the text (the pixel standing out most from that
// fill), and the buttons' fill near the right end.
function bar(img, m) {
  const counts = new Map();
  for (let x = m.left + 80; x < m.right - 90; x++) {
    const p = at(img, x, m.barY);
    if (diff(p, m.bandLeft) > 8) { const k = hex(p); counts.set(k, (counts.get(k) || 0) + 1); }
  }
  const fillHex = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const fill = fillHex ? rgb(fillHex) : null;
  let text = null, best = 1;
  for (let y = m.barY - 6; fill && y <= m.barY + 6; y++) {
    for (let x = m.left + 80; x < m.left + 300; x++) {
      const p = at(img, x, y), c = contrast(p, fill);
      if (c > best) { best = c; text = p; }
    }
  }
  // The rightmost button's middle, then a few pixels in: its circle's fill
  // (the icon sits at the very centre).
  const button = at(img, m.right - 13 + 8, m.barY);
  const dot = at(img, m.x0 + MARGIN + 4 + 6, m.barY);
  return {fill, text, contrast: best, button, dot};
}

// The page that opens popups, in the active space of the window given (or a
// new tab in the last used window).
let lastOpenerId = null;
async function openerPage(attachTo) {
  let t;
  if (attachTo) {
    t = attachTo;
  } else {
    const id = (await br.send('Target.createTarget', {url: `${SITE}/opener`})).result?.targetId;
    t = await until(async () => (await targets()).find(x => x.id === id && x.title === 'Opener'));
  }
  lastOpenerId = t.id;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}

let popupCount = 0;
// Opens a popup from |opener|, sizes it, and returns {target, window, img}.
async function openPopup(opener) {
  const name = `p${++popupCount}`;
  const before = new Set((await targets()).map(t => t.id));
  await opener.eval(`window.open('${SITE}/popup?${name}', '${name}', 'popup,width=480,height=400'); 1`, true);
  const t = await until(async () => (await targets()).find(x => x.type === 'page' && !before.has(x.id) && (x.url || '').includes(`popup?${name}`)));
  if (!t) return null;
  const window = await windowOf(t.id);
  const width = POP_W + 8 * popupCount;
  const since = Date.now();
  await br.send('Browser.setWindowBounds', {windowId: window, bounds: {width, height: POP_H}});
  await sleep(1500);
  return {target: t, window, width, img: await popupFrame(since, width)};
}

// The popup again after a change outside it: headless draws a window again
// only once something in it draws, so its page draws a frame first.
async function redraw(popup) {
  const c = cdp(popup.target.webSocketDebuggerUrl);
  await c.ready;
  const since = Date.now();
  await c.eval(`document.body.style.background = '#fefefe'; true`);
  await sleep(300);
  await c.eval(`document.body.style.background = '#fff'; true`);
  await sleep(1200);
  c.close();
  return popupFrame(since, popup.width);
}

async function lookChecks(label, img, want, {lightText, width} = {}) {
  if (!img) { check(false, `${label}: the popup's window was drawn`); return null; }
  const m = measure(img);
  check(diff(m.bandLeft, rgb(want)) <= 3 && diff(m.bandBottom, rgb(want)) <= 3,
        `${label}: the band round the page is the space's colour (${hex(m.bandLeft)}, ${hex(m.bandBottom)}; space ${want})`);
  const card = width ? await cardOf(width) : null;
  const leftMargin = card ? card.left : NaN, bottomMargin = card ? card.bottom : NaN;
  check(!!card && Math.abs(leftMargin - MARGIN) <= 1 && Math.abs(bottomMargin - MARGIN) <= 1 &&
        Math.abs(card.right - MARGIN) <= 1 && Math.abs(card.top - (2 * PAD + PILL)) <= 1,
        `${label}: the page is a card in the margin, under the bar (${JSON.stringify(card)}; margin ${MARGIN}, bar ${2 * PAD + PILL})`);
  const corner = at(img, m.left, m.top + 1), inside = at(img, m.left + 10, m.top + 10);
  check(diff(corner, WHITE) > 20 && diff(inside, WHITE) <= 6,
        `${label}: the card's corners are round (corner ${hex(corner)}, inside ${hex(inside)})`);
  // No title strip, nor the Linux frame's strip of frame colour: the bar
  // starts at the window's top -- the pill's middle its padding and half a
  // pill down.
  check(Math.abs(m.barY - (PAD + PILL / 2)) <= 3,
        `${label}: no title strip above the bar (the pill's middle ${m.barY}px from the top)`);
  const b = bar(img, m);
  check(!!b.fill && diff(b.fill, m.bandLeft) > 8, `${label}: the address pill shows on the band (${b.fill && hex(b.fill)})`);
  // The sidebar's own text rule (LOAF-166): a mid-tone space reads about
  // 3:1, as its sidebar does, a cost taken knowingly.
  check(b.contrast >= 2.5, `${label}: the address reads on it (${b.text && hex(b.text)} on ${b.fill && hex(b.fill)}, ${b.contrast.toFixed(1)}:1)`);
  if (lightText !== undefined && b.text) {
    check(lightText ? lum(b.text) > 0.4 : lum(b.text) < 0.2,
          `${label}: its text is ${lightText ? 'light' : 'dark'}, as the sidebar's (${hex(b.text)})`);
  }
  check(diff(b.button, m.bandLeft) > 8, `${label}: the round buttons show (${hex(b.button)})`);
  check(diff(b.dot, m.bandLeft) > 8, `${label}: the window's dots show (${hex(b.dot)})`);
  return m;
}

// --- 1. the default space: solid, light text --------------------------------
console.log('>> 1. a solid space');
const opener1 = await openerPage();
const opener1Id = lastOpenerId;
const blue = await accent();
const p1 = await openPopup(opener1);
check(!!p1, 'the page opens a popup');
await lookChecks('blue', p1?.img, blue, {lightText: true, width: p1?.width});

// --- 2. a light space: dark text ---------------------------------------------
console.log('>> 2. a light space');
await sheet.create('Mist', {color: '#b8c0cc', text: 'auto'});
await sleep(800);
const mist = await accent();
const opener2 = await openerPage();
const p2 = await openPopup(opener2);
await lookChecks('light', p2?.img, mist, {lightText: false, width: p2?.width});

// --- 3. edited while open: the popup follows -----------------------------------
console.log('>> 3. the space edited while its popup is open');
await sheet.edit({color: '#4fb286'});
await sleep(800);
const green = await accent();
const p2b = p2 && await redraw(p2);
if (p2b) {
  const m = measure(p2b);
  check(diff(m.bandLeft, rgb(green)) <= 3, `the open popup takes the space's new colour (${hex(m.bandLeft)}; space ${green})`);
} else {
  check(false, 'the open popup was drawn again');
}
// ...and the first, from the blue space, stays blue.
const p1b = p1 && await redraw(p1);
if (p1b) {
  const m = measure(p1b);
  check(diff(m.bandLeft, rgb(blue)) <= 3, `a popup from another space keeps its own (${hex(m.bandLeft)}; ${blue})`);
}

// --- 4. a gradient space --------------------------------------------------------
console.log('>> 4. a gradient space');
await sheet.openNew();
await sheet.fill({name: 'Glow', color: '#e06c75', gradient: true});
const from = await dotColour('#cdot'), to = await dotColour('#cdot2');
await sheet.save();
await sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Glow'`);
await sleep(800);
const opener3 = await openerPage();
const p3 = await openPopup(opener3);
if (p3?.img) {
  const m = measure(p3.img);
  const near = (p, a, b) => diff(p, rgb(a)) < diff(p, rgb(b));
  const topBand = at(p3.img, m.left - 4, m.top + 20), lowBand = at(p3.img, m.left - 4, m.bottom - 20);
  check(near(topBand, from, to) && near(lowBand, to, from) && diff(topBand, lowBand) > 20,
        `the band runs the space's gradient, ${from} to ${to} (${hex(topBand)} -> ${hex(lowBand)})`);
} else {
  check(false, 'gradient: the popup was drawn');
}

// --- 5. a private window: black -------------------------------------------------
console.log('>> 5. a private window');
const before = new Set((await targets()).map(t => t.id));
for (const type of ['rawKeyDown', 'keyUp']) {
  await opener3.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN',
                                                windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
}
const privT = await until(async () => (await targets()).find(t => t.type === 'page' && !before.has(t.id) &&
                                                                    !(t.url || '').startsWith('chrome://loafer-sidebar')));
check(!!privT, 'Ctrl+Shift+N opens a private window');
if (privT) {
  const priv = await openerPage(privT);
  await priv.send('Page.navigate', {url: `${SITE}/opener`});
  await until(() => priv.eval(`document.title === 'Opener'`));
  const p4 = await openPopup(priv);
  if (p4?.img) {
    await lookChecks('private', p4.img, '#000000', {lightText: true, width: p4.width});
  } else {
    check(false, 'private: the page opens a popup');
  }
}

// --- the bar's buttons, pressed over UI DevTools --------------------------------
// The one popup's bar and its two round buttons: site controls, then
// "Open as a tab".
async function barButtons() {
  const doc = (await ui.send('DOM.getDocument')).result?.root;
  const bars = [];
  const find = n => { if (cls(n) === 'LoaferPopupBar') bars.push(n); for (const c of (n.children || [])) find(c); };
  if (doc) find(doc);
  if (bars.length !== 1) return null;
  const buttons = (bars[0].children || []).filter(n => cls(n) === 'RoundButton');
  const dots = ((bars[0].children || []).find(n => /Dots$/.test(cls(n)))?.children || []).filter(n => cls(n) === 'PopupDot');
  return {siteControls: buttons[0], openAsTab: buttons[1], close: dots[0]};
}
async function press(node) {
  const {w, h} = await size(node);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await ui.send('DOM.dispatchMouseEvent', {nodeId: node.nodeId,
                                             event: {type, x: Math.round(w / 2), y: Math.round(h / 2), button: 'left', wheelDirection: 'none'}});
  }
}
// Every popup so far goes first, so the bar found is the new one's.
for (const p of [p1, p2, p3]) if (p) await br.send('Target.closeTarget', {targetId: p.target.id});
for (const t of (await targets()).filter(t => (t.url || '').includes('/popup?'))) {
  await br.send('Target.closeTarget', {targetId: t.id});
}
await sleep(1500);

// --- 6. site controls ----------------------------------------------------------
console.log('>> 6. site controls');
// From the gradient space (Glow), the window's active one.
const p5 = await openPopup(opener3);
let buttons = await until(barButtons);
check(!!buttons?.siteControls && !!buttons?.openAsTab, 'the popup has its two round buttons');
if (buttons?.siteControls) {
  await press(buttons.siteControls);
  const panelT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sitecontrols')));
  check(!!panelT, 'site controls opens the panel');
  if (panelT) {
    const panel = cdp(panelT.webSocketDebuggerUrl);
    await panel.ready;
    const look = await until(() => panel.eval(`(() => { const s = document.documentElement.style;
        const v = n => s.getPropertyValue(n).trim();
        return v('--navy') ? {navy: v('--navy'), text: v('--text'), bg: v('--pop-bg')} : null; })()`));
    check(!!look && /linear-gradient/.test(look.bg || ''),
          `in the popup's space: the gradient's slice behind it (${look && look.bg && look.bg.slice(0, 60)})`);
    check(!!look && /^#[0-9a-f]{6}$/.test(look.navy || '') && /^#[0-9a-f]{6}$/.test(look.text || ''),
          `with the space's colour and text (${look && look.navy}, ${look && look.text})`);
    // Pressed again, it closes.
    await press(buttons.siteControls);
    await sleep(800);
    const shown = await panel.eval(`document.visibilityState`).catch(() => 'gone');
    panel.close();
    check(shown !== 'visible', `pressed again, the panel closes (${shown})`);
  }
}

// --- 7. open as a tab -------------------------------------------------------------
console.log('>> 7. open as a tab');
// From the first space (blue), while the window shows another (Glow).
if (p5) await br.send('Target.closeTarget', {targetId: p5.target.id});
await sleep(1200);
const p6 = await openPopup(opener1);
const openerWin = await windowOf(opener1Id);
buttons = await until(barButtons);
if (p6 && buttons?.openAsTab) {
  await press(buttons.openAsTab);
  const moved = await until(async () => (await windowOf(p6.target.id)) === openerWin);
  check(!!moved, `the page moves into the window that opened it (window ${await windowOf(p6.target.id)}, opener's ${openerWin})`);
  const popupGone = await until(async () => !(await barButtons()) && true);
  check(!!popupGone, 'and the popup goes');
  const spaceNow = await until(async () => (await accent()) === blue && blue);
  check(!!spaceNow, `the window shows the popup's space (${await accent()}; ${blue})`);
  const page = cdp(p6.target.webSocketDebuggerUrl);
  await page.ready;
  check(await page.eval(`document.visibilityState`) === 'visible', 'with the page as its tab, in front');
  page.close();
} else {
  check(false, 'open as a tab: a popup with its button');
}

// --- 8. "Space around the page" -----------------------------------------------------
console.log('>> 8. the margin setting');
const p7 = await openPopup(opener1);
// Ctrl+, to the main window's front tab -- the page "Open as a tab" moved
// there: a background tab's keys don't reach the window.
const front = p6 && cdp(p6.target.webSocketDebuggerUrl);
if (front) {
  await front.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await front.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: ',', code: 'Comma',
                                                windowsVirtualKeyCode: 188, nativeVirtualKeyCode: 188});
  }
}
const stT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')));
if (stT && p7) {
  const st = cdp(stT.webSocketDebuggerUrl);
  await st.ready;
  await until(() => st.eval(`document.documentElement.classList.contains('ready')`));
  await st.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
  await until(() => st.eval(`!!document.querySelector('#content-margin')`));
  await st.eval(`(() => { const r = document.getElementById('content-margin'); r.value = '24';
      r.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  MARGIN = popupMargin(24); PAD = barPad(MARGIN);
  await sleep(800);
  const img = await redraw(p7);
  if (img) {
    const m = measure(img);
    const card = await cardOf(p7.width);
    check(!!card && Math.abs(card.left - MARGIN) <= 1 && Math.abs(card.bottom - MARGIN) <= 1,
          `slider at 24: an open popup's margin follows, to ${MARGIN} (${JSON.stringify(card)})`);
    check(Math.abs(m.barY - (PAD + PILL / 2)) <= 3, `and its bar grows with it (the pill's middle ${m.barY}px from the top, ${PAD + PILL / 2} expected)`);
  } else {
    check(false, 'the popup was drawn again');
  }
  await st.eval(`(() => { const r = document.getElementById('content-margin'); r.value = '14';
      r.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  MARGIN = popupMargin(14); PAD = barPad(MARGIN);
  st.close();
} else {
  check(false, 'Settings opened, and a popup to watch');
}

// --- 9. the close dot ---------------------------------------------------------------
console.log('>> 9. the close dot');
buttons = await until(barButtons);
if (p7 && buttons?.close) {
  await press(buttons.close);
  const gone = await until(async () => !(await targets()).some(t => t.id === p7.target.id));
  check(!!gone, 'the close dot closes the popup');
} else {
  check(false, 'the close dot: a popup with its dots');
}

await quitCleanly(child, log, check, 'popup look', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} popup-look check(s) failed` : '\nall popup-look checks passed');
// KEEP_DUMPS=1 keeps them on a pass too, to look at.
if (failures || process.env.KEEP_DUMPS) console.log(`(logs and dumps kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
