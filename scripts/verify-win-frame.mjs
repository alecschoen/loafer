#!/usr/bin/env node
// Platforms: win
// Windows' window frame, LOAF-471 and LOAF-476, in the win11 VM (LOAF-473):
// Windows' own caption buttons in a 32px strip along the top.
//
// - Docked sidebar: minimise, maximise and close at the window's top right,
//   32 tall; the page's card starts at their bottom, no margin above it.
//   Windows' hit test there: HTMAXBUTTON on maximise (Snap Layouts), the
//   others HTCLIENT (views buttons, Loafer's tooltips), the strip beside
//   them HTCAPTION, its top edge HTTOP; the page and the sidebar HTCLIENT.
//   A real right-click on the strip opens Windows' own system menu; real
//   clicks on maximise and minimise maximise, restore and minimise.
// - Hidden sidebar (Ctrl+S): no buttons, the card the margin from the top,
//   a 6px hot zone along the top right of the peek's. The real pointer on
//   the window's top edge slides the strip out with the buttons on it --
//   HTCAPTION there now, maximise HTMAXBUTTON -- and off it, onto the page,
//   the strip goes after its 300 ms grace. In the top left corner the
//   sidebar's peek wins: no strip. Out, it curves into the page at the
//   card's sides (LOAF-490): the screen's pixels just under the band at
//   the card's top corners are the strip's colour, the page's white past
//   the curves. With WIN_FRAME_SHOT=<file.png>, a screenshot of it out.
// - Fullscreen: no buttons, the page the whole window.
//
// Views over UI DevTools; Windows' side (WM_NCHITTEST, the real pointer, the
// system menu) by PowerShell in loafer-test's session, through the agent
// (scripts/win/probe.ps1). Only meaningful through the stand-in,
// scripts/win/loafer-vm.mjs, as verify-win.sh runs it.
//
//   node scripts/verify-win-frame.mjs <loafer-vm stand-in> <port>
//
// Uses <port> (DevTools) and +1 (UI DevTools). Its own browser.
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {sessionRun, lastJson} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const MARGIN = 14, STRIP = 32, CORNER = 10, HOT_ZONE = 6, GRACE = 300;
const HT = {CLIENT: 1, CAPTION: 2, MINBUTTON: 8, MAXBUTTON: 9, TOP: 12, CLOSE: 20};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-frame-'));
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}

// --- the browser, through the stand-in ----------------------------------------
const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--test-type', '--disable-audio-output', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`,
  `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,820', '--window-position=40,40',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGTERM'); });
process.on('SIGTERM', () => process.exit(1));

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
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 120000, 500)) {
  check(false, 'the browser came up in the VM'); process.exit(1);
}
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const quit = () => quitCleanly(child, log, check, 'win-frame', () => br.send('Browser.close'));

// A page on screen, white, so the card is there.
const pageId = (await br.send('Target.createTarget', {url: 'data:text/html,<title>Page</title><body style="background:%23fff">'})).result?.targetId;
const pageT = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.id === pageId && t.title === 'Page'));
check(!!pageT, 'a page on screen');
if (!pageT) { await quit(); process.exit(1); }
const pc = cdp(pageT.webSocketDebuggerUrl); await pc.ready;
const windowId = (await br.send('Browser.getWindowForTarget', {targetId: pageId})).result?.windowId;
const setState = windowState => br.send('Browser.setWindowBounds', {windowId, bounds: {windowState}});
const getState = async () => (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds?.windowState;

// --- UI DevTools: the frame's views, in the window's client coordinates -------
const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
try { await ui.ready; } catch { check(false, `UI DevTools on ${UI_PORT}`); await quit(); process.exit(1); }
await ui.send('DOM.enable'); await ui.send('CSS.enable');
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
// Bounds from the root view down, so they're the client area's; shown only
// when every view above is too.
async function snapshot() {
  const doc = (await ui.send('DOM.getDocument')).result?.root;
  if (!doc) return null;
  let root = null;
  const findRoot = n => {
    if (root) return;
    if (cls(n) === 'BrowserRootView') { root = n; return; }
    for (const c of (n.children || [])) findRoot(c);
  };
  findRoot(doc);
  if (!root) return null;
  const s = {frame: null, buttons: null, captionButtons: [], hotZone: null, strip: null, bv: null, page: null, sidebar: null};
  const walk = async (n, ox, oy, shown, parentCls) => {
    const c = cls(n), p = await props(n);
    const v = {x: ox + p.x, y: oy + p.y, w: p.w, h: p.h, visible: shown && p.visible};
    if (c === 'BrowserFrameViewWin') s.frame = v;
    if (c === 'BrowserCaptionButtonContainer') s.buttons = v;
    if (c === 'WindowsCaptionButton') s.captionButtons.push(v);
    if (/HotZone$/.test(c)) s.hotZone = v;  // LoaferCaptionStrip::HotZone
    // The strip: the frame's own plain view, the 32 px band and the 10 px
    // corners under it (LOAF-490).
    if (parentCls === 'BrowserFrameViewWin' && c === 'View' && p.h === STRIP + CORNER) s.strip = v;
    if (c === 'BrowserView') s.bv = v;
    if (parentCls === 'BrowserView' && c === 'MultiContentsView') s.page = v;
    if (parentCls === 'BrowserView' && c === 'VerticalTabStripRegionView') s.sidebar = v;
    for (const ch of (n.children || [])) await walk(ch, v.x, v.y, v.visible, c);
  };
  await walk(root, 0, 0, true, '');
  s.visibleButtons = s.captionButtons.filter(b => b.visible && b.w > 0);
  return s;
}
const fmt = v => v ? `${v.x},${v.y} ${v.w}x${v.h}${v.visible ? '' : ' hidden'}` : 'none';
const mid = v => [v.x + v.w / 2, v.y + v.h / 2];

// --- Windows' side, in the session ----------------------------------------------
async function probe(body, what) {
  const r = await sessionRun(`${PROBE}\r\n${body}`, {timeout: 60000});
  const j = lastJson(r.out);
  if (!j) console.log(`   (probe ${what}: ${r.why}; ${r.out.trim().split('\n').slice(-3).join(' | ')})`);
  return j;
}
const hits = pts => probe(`Out-Json @(${pts.map(([x, y]) => `[LoaferProbe]::Hit(${x}, ${y})`).join(', ')})`, 'hit test');
const info = () => probe('Out-Json ([LoaferProbe]::Info())', 'window info');

await sleep(1500);
const w0 = await info();
check(!!w0?.found, `Loafer's window found in the session (${JSON.stringify(w0)})`);
if (!w0?.found) { await quit(); process.exit(1); }
console.log(`   (dpi ${w0.dpi}, client ${w0.width}x${w0.height}, foreground ${w0.foreground})`);

// ================================================================================
console.log('>> docked: the buttons above the page');
let s = await until(async () => { const v = await snapshot(); return v?.frame && v?.page && v?.buttons ? v : null; });
check(!!s, 'the frame, its buttons and the page found over UI DevTools');
if (!s) { await quit(); process.exit(1); }
console.log(`   (frame ${fmt(s.frame)}, buttons ${fmt(s.buttons)}, page ${fmt(s.page)}, sidebar ${fmt(s.sidebar)})`);
// Restored, upstream leaves the top pixel above them to resizing; their
// bottom is the strip's.
check(s.buttons.visible && s.buttons.y <= 1 && s.buttons.y + s.buttons.h === STRIP && s.buttons.x + s.buttons.w === s.frame.x + s.frame.w,
      `the buttons at the window's top right, down to the strip's bottom at ${STRIP} (${fmt(s.buttons)})`);
check(s.visibleButtons.length === 3, `three of them: minimise, maximise, close (${s.visibleButtons.length})`);
check(s.page.y === Math.max(STRIP, MARGIN), `the card starts at the strip's bottom, y ${s.page.y}`);
check(s.frame.x + s.frame.w - (s.page.x + s.page.w) === MARGIN, `the margin on the card's right (${s.frame.x + s.frame.w - (s.page.x + s.page.w)})`);
check(!s.hotZone?.visible && !s.strip?.visible, `no hot zone or sliding strip while docked (${fmt(s.hotZone)}, ${fmt(s.strip)})`);

const [minB, maxB, closeB] = [...s.visibleButtons].sort((a, b) => a.x - b.x);
const stripX = Math.round((s.page.x + minB.x) / 2);  // between the sidebar's side and the buttons
let h = await hits([mid(maxB), mid(minB), mid(closeB), [stripX, 16], [stripX, 1], mid(s.page), s.sidebar ? mid(s.sidebar) : mid(s.page)]);
console.log(`   (hit codes ${JSON.stringify(h)})`);
if (h) {
  check(h[0] === HT.MAXBUTTON, `maximise is HTMAXBUTTON, for Snap Layouts (${h[0]})`);
  check(h[1] === HT.CLIENT && h[2] === HT.CLIENT, `minimise and close are HTCLIENT, views buttons (${h[1]}, ${h[2]})`);
  check(h[3] === HT.CAPTION, `the strip beside them is the title bar, HTCAPTION (${h[3]})`);
  check(h[4] === HT.TOP, `its top edge resizes, HTTOP (${h[4]})`);
  check(h[5] === HT.CLIENT && h[6] === HT.CLIENT, `the page and the sidebar are the window's own, HTCLIENT (${h[5]}, ${h[6]})`);
} else check(false, 'the hit test ran in the session');

// The system menu, with the real pointer.
let m = await probe(`[LoaferProbe]::Click(${stripX}, 16, 'right'); Start-Sleep -Milliseconds 700; ` +
  `$shown = [LoaferProbe]::MenuShown(); [LoaferProbe]::Key(0x1B); Start-Sleep -Milliseconds 400; ` +
  `Out-Json @{onTop = [LoaferProbe]::OnTop(${stripX}, 16); shown = $shown; after = [LoaferProbe]::MenuShown()}`, 'system menu');
check(m?.shown === true, `a right-click on the strip opens Windows' system menu (${JSON.stringify(m)})`);
check(m?.after === false, 'and Escape closes it');

// Maximise and back, minimise and back: real clicks.
m = await probe(`[LoaferProbe]::Click(${mid(maxB).join(', ')}, 'left'); Start-Sleep -Milliseconds 1200; Out-Json ([LoaferProbe]::Info())`, 'maximise');
check(m?.maximized === true, `maximise, clicked, maximises (${m?.maximized}; DevTools: ${await getState()})`);
if (m?.maximized) {
  const sm = await until(async () => { const v = await snapshot(); return v?.buttons?.visible && v.buttons.x + v.buttons.w === v.frame.x + v.frame.w ? v : null; }, 4000);
  check(!!sm && sm.buttons.y <= 1 && sm.buttons.y + sm.buttons.h === STRIP, `maximised, the buttons still at the top right (${fmt(sm?.buttons)})`);
  const rb = sm ? [...sm.visibleButtons].sort((a, b) => a.x - b.x)[1] : maxB;
  m = await probe(`[LoaferProbe]::Click(${mid(rb).join(', ')}, 'left'); Start-Sleep -Milliseconds 1200; Out-Json ([LoaferProbe]::Info())`, 'restore');
  check(m?.maximized === false && !m?.minimized, `clicked again, it restores (${JSON.stringify(m)})`);
  if (m?.maximized) { await setState('normal'); await sleep(1000); }
}
s = await until(async () => { const v = await snapshot(); return v?.buttons?.visible ? v : null; }, 4000) || s;
const minNow = [...s.visibleButtons].sort((a, b) => a.x - b.x)[0] || minB;
m = await probe(`[LoaferProbe]::Click(${mid(minNow).join(', ')}, 'left'); Start-Sleep -Milliseconds 1200; Out-Json ([LoaferProbe]::Info())`, 'minimise');
check(m?.minimized === true, `minimise, clicked, minimises (${m?.minimized}; DevTools: ${await getState()})`);
await setState('normal'); await sleep(1500);

// ================================================================================
console.log('>> hidden sidebar: the strip slides out from the top edge');
const key = type => pc.send('Input.dispatchKeyEvent',
    {type, modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83});
await key('rawKeyDown'); await key('keyUp');
s = await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN ? v : null; });
check(!!s, 'Ctrl+S hides the sidebar');
if (s) {
  console.log(`   (buttons ${fmt(s.buttons)}, hot zone ${fmt(s.hotZone)}, strip ${fmt(s.strip)}, page ${fmt(s.page)})`);
  check(!s.buttons?.visible, `no buttons with the sidebar hidden (${fmt(s.buttons)})`);
  check(s.page.y === MARGIN, `the card the margin from the top (y ${s.page.y})`);
  check(!!s.hotZone?.visible && s.hotZone.y === 0 && s.hotZone.h === HOT_ZONE && s.hotZone.x + s.hotZone.w === s.frame.x + s.frame.w,
        `a ${HOT_ZONE}px hot zone along the top (${fmt(s.hotZone)})`);
  check(!!s.hotZone && s.hotZone.x >= MARGIN, `starting right of the sidebar's peek (x ${s.hotZone?.x})`);

  const x = Math.round(s.frame.x + s.frame.w / 2);
  h = await hits([[x, 1], [x, MARGIN + 6]]);
  check(h?.[0] === HT.TOP && h?.[1] === HT.CLIENT, `its top edge resizes and the page below is the page's (${JSON.stringify(h)})`);

  // The real pointer on the top edge: the strip comes out.
  await probe(`[LoaferProbe]::Move(${x}, 300); Start-Sleep -Milliseconds 300; [LoaferProbe]::Move(${x}, 2); Out-Json @{moved = $true}`, 'top edge');
  const out = await until(async () => { const v = await snapshot(); return v?.strip?.visible && v?.buttons?.visible ? v : null; }, 3000, 100);
  check(!!out, `the pointer on the window's top edge brings the strip out, the buttons on it (${fmt(out?.strip)}, ${fmt(out?.buttons)})`);
  if (out) {
    check(out.strip.y === 0 && out.strip.h === STRIP + CORNER && out.strip.x + out.strip.w === out.frame.x + out.frame.w,
          `the strip along the top, its band ${STRIP} tall and its corners ${CORNER} under it (${fmt(out.strip)})`);
    const ob = [...out.visibleButtons].sort((a, b) => a.x - b.x);
    // The pointer still on it: the hit tests, and the menu.
    h = await hits([[x, 16], mid(ob[1] || maxB)]);
    check(h?.[0] === HT.CAPTION && h?.[1] === HT.MAXBUTTON, `out, the strip is the title bar and maximise HTMAXBUTTON (${JSON.stringify(h)})`);
    const still = await snapshot();
    check(!!still?.strip?.visible, 'it stays while the pointer is on it');
    // LOAF-490: the band curves into the page at the card's sides. The
    // screen's own pixels, as DWM composed them: just under the band at the
    // card's top corners the strip's colour, the page's white past the
    // curve, along the card's top and down its sides.
    const L = out.page.x, R = out.page.x + out.page.w, B = STRIP;
    const pts = {band: [L + 60, 16],
                 leftCorner: [L + 1.5, B + 1.5], leftTop: [L + CORNER + 4, B + 2], leftSide: [L + 2, B + CORNER + 3],
                 rightCorner: [R - 1.5, B + 1.5], rightTop: [R - CORNER - 4, B + 2], rightSide: [R - 2, B + CORNER + 3]};
    const px = await probe(`Out-Json @{${Object.entries(pts).map(([k, [px_, py]]) => `${k} = [LoaferProbe]::Pixel(${px_}, ${py})`).join('; ')}}`, 'pixels');
    const rgb = hex => hex ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : null;
    const near = (a, b) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 12);
    const white = a => !!a && a.every(v => v >= 240);
    const band = rgb(px?.band);
    check(!!band && !white(band), `the band is the space's colour, not the page's (${px?.band})`);
    for (const side of ['left', 'right']) {
      check(near(rgb(px?.[`${side}Corner`]), band),
            `the card's top ${side} corner, under the band, is the strip's colour (${px?.[`${side}Corner`]} against ${px?.band})`);
      check(white(rgb(px?.[`${side}Top`])) && white(rgb(px?.[`${side}Side`])),
            `past the ${side} curve, along the card's top and down its side, the page's white (${px?.[`${side}Top`]}, ${px?.[`${side}Side`]})`);
    }
    if (process.env.WIN_FRAME_SHOT) {
      const r = spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT], {encoding: 'utf8'});
      console.log(`   (screenshot ${process.env.WIN_FRAME_SHOT}: ${r.status === 0 ? 'saved' : r.stderr.trim()})`);
    }
    // Off it, onto the page: gone after the grace.
    const t0 = Date.now();
    await probe(`[LoaferProbe]::Move(${x}, 400); Out-Json @{moved = $true}`, 'onto the page');
    const t1 = Date.now();
    const gone = await until(async () => { const v = await snapshot(); return v && !v.strip?.visible && !v.buttons?.visible ? v : null; }, 4000, 50);
    const took = Date.now() - t1;
    check(!!gone, `off it, onto the page, the strip goes (${took} ms after the move's probe ended, ${t1 - t0} ms in it)`);
    check(!gone || took + (t1 - t0) >= GRACE - 50, `not before its ${GRACE} ms grace`);
  }

  // The top left corner is the sidebar's: its peek, not the strip.
  await probe(`[LoaferProbe]::Move(2, 2); Start-Sleep -Milliseconds 800; Out-Json @{moved = $true}`, 'top left');
  const corner = await snapshot();
  check(!corner?.strip?.visible, `the top left corner brings no strip (${fmt(corner?.strip)})`);
  await probe(`[LoaferProbe]::Move(${x}, 400); Start-Sleep -Milliseconds 1500; Out-Json @{moved = $true}`, 'away');

  await key('rawKeyDown'); await key('keyUp');
  const back = await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w > MARGIN && v.buttons?.visible ? v : null; });
  check(!!back && back.page.y === Math.max(STRIP, MARGIN) && !back.strip?.visible,
        `Ctrl+S again: docked, the buttons above the page again (${fmt(back?.buttons)}, page y ${back?.page?.y})`);
}

// ================================================================================
console.log('>> fullscreen: no buttons');
await setState('fullscreen');
const fs1 = await until(async () => { const v = await snapshot(); return v?.page && v.page.y === 0 ? v : null; }, 5000);
check(!!fs1 && !fs1.buttons?.visible && fs1.page.w === fs1.frame.w, `fullscreen, the page the whole window and no buttons (${fmt(fs1?.buttons)}, page ${fmt(fs1?.page)})`);
await setState('normal');
const n1 = await until(async () => { const v = await snapshot(); return v?.buttons?.visible ? v : null; }, 5000);
check(!!n1 && n1.page.y === Math.max(STRIP, MARGIN), 'and back, the buttons above the page again');

await quit();
console.log(failures ? `\n${failures} Windows frame check(s) failed` : '\nall Windows frame checks passed');
process.exit(failures ? 1 : 0);
