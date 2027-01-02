#!/usr/bin/env node
// Platforms: win
// Timeout: 1800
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
// - The same in Oxford (LOAF-597): the theme's line round the page along the
//   strip's bottom and round the corner, where it is with the sidebar docked;
//   and there alone (LOAF-650): above the corners, at both sides of the page,
//   nothing of the page's own line is left beside the strip. The same in Clog,
//   whose line is 3 px. The strip still comes out only right of the sidebar's
//   edge.
// - Both once more with the slide slowed (LOAF-667): on its way in and out
//   there is one line at any moment, the page's own until the strip's bottom
//   reaches it. With WIN_FRAME_SHOT, a screenshot of each part-way.
// - An empty window with the sidebar hidden (LOAF-507): the sidebar's card is
//   held out, and the window's top edge still brings the strip, under the
//   card, which stays; its buttons work, and over the card the window is the
//   sidebar's, not the title bar.
// - A split (LOAF-705): out, the strip curves round each half's top corners,
//   the gap between them its colour down to their foot; stacked, round the
//   upper half's two; beside docked DevTools, round the page's corner there.
//   In Clog each half has its own line, one at any moment while the strip
//   slides, and with the divider dragged under it.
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
let log = '';
// Home in Loafer's look, and an empty space in Oxford.
const PREFS = JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 4, favorites: [], spaces: [
  {id: 1, name: 'Home', emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', folders: [], pins: []},
  {id: 2, name: 'Oxford', emoji: 'icon:briefcase', color: '#1e2b4a', color2: '', text: 'auto', theme: 'oxford', look: 'oxford', folders: [], pins: []},
  {id: 3, name: 'Clog', emoji: 'icon:leaf', color: '#1e2b4a', color2: '', text: 'auto', theme: 'poster', look: 'poster', folders: [], pins: []}]}}});
let child = null, exited = true, br, ui, pc, pageId, windowId;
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
const quit = () => quitCleanly(child, log, check, 'win-frame', () => br.send('Browser.close'));
const setState = windowState => br.send('Browser.setWindowBounds', {windowId, bounds: {windowState}});
const getState = async () => (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds?.windowState;
// Loafer started with `motion`, a white page on screen, UI DevTools open.
async function start(name, motion) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), PREFS);
  log = path.join(TMP, `${name}.log`);
  child = spawn(BIN, [
    '--test-type', '--disable-audio-output', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', motion, `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,820', '--window-position=40,40',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 120000, 500)) {
    check(false, 'the browser came up in the VM'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  // A page on screen, white, so the card is there.
  pageId = (await br.send('Target.createTarget', {url: 'data:text/html,<title>Page</title><body style="background:%23fff">'})).result?.targetId;
  const pageT = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.id === pageId && t.title === 'Page'));
  check(!!pageT, 'a page on screen');
  if (!pageT) { await quit(); process.exit(1); }
  pc = cdp(pageT.webSocketDebuggerUrl); await pc.ready;
  windowId = (await br.send('Browser.getWindowForTarget', {targetId: pageId})).result?.windowId;

  // --- UI DevTools: the frame's views, in the window's client coordinates -------
  ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  try { await ui.ready; } catch { check(false, `UI DevTools on ${UI_PORT}`); await quit(); process.exit(1); }
  await ui.send('DOM.enable'); await ui.send('CSS.enable');
}
await start('profile', '--loafer-no-animations');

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
  const s = {frame: null, buttons: null, captionButtons: [], hotZone: null, strip: null, bv: null, page: null, sidebar: null, halves: [], pages: []};
  const walk = async (n, ox, oy, shown, parentCls) => {
    const c = cls(n), p = await props(n);
    const v = {x: ox + p.x, y: oy + p.y, w: p.w, h: p.h, visible: shown && p.visible};
    if (c === 'BrowserFrameViewWin') s.frame = v;
    if (c === 'BrowserCaptionButtonContainer') s.buttons = v;
    if (c === 'WindowsCaptionButton') s.captionButtons.push(v);
    if (/HotZone$/.test(c)) s.hotZone = v;  // LoaferCaptionStrip::HotZone
    // The strip: a plain view beside the sidebar's region and just under it
    // (LOAF-507), the 32 px band and the 10 px corners under it (LOAF-490).
    if (c === 'View' && p.h === STRIP + CORNER && parentCls === 'BrowserView') s.strip = v;
    if (c === 'BrowserView') s.bv = v;
    if (parentCls === 'BrowserView' && c === 'MultiContentsView') s.page = v;
    if (parentCls === 'BrowserView' && c === 'VerticalTabStripRegionView') s.sidebar = v;
    if (c === 'ContentsContainerView' && v.visible && v.w > 0) s.halves.push(v);
    if (c === 'ContentsWebView' && v.visible && v.w > 0) s.pages.push(v);
    for (const ch of (n.children || [])) await walk(ch, v.x, v.y, v.visible, c);
  };
  await walk(root, 0, 0, true, '');
  s.visibleButtons = s.captionButtons.filter(b => b.visible && b.w > 0);
  s.halves.sort((a, b) => a.x - b.x || a.y - b.y);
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
const shot = name => process.env.WIN_FRAME_SHOT &&
    spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT.replace(/\.png$/, `-${name}.png`)], {encoding: 'utf8'});

// --- a split, two white pages, by its key and the command bar ------------------
const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const evalIn = async (c, expression) => (await c.send('Runtime.evaluate', {expression, returnByValue: true}))?.result?.result?.value;
async function pressIn(c, k, code, vk, modifiers) {
  for (const type of ['rawKeyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
}
const pageTarget = title => until(async () => (await targets()).find(t => t.type === 'page' && t.title === title));
async function makeSplit() {
  await br.send('Target.createTarget', {url: 'data:text/html,<title>Left</title>'});
  const left = await pageTarget('Left');
  if (!left) return null;
  const c = cdp(left.webSocketDebuggerUrl); await c.ready;
  await sleep(800);
  await pressIn(c, 'N', 'KeyN', 78, 1 | 8);
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-commandbar')));
  if (!t) return null;
  const bar = cdp(t.webSocketDebuggerUrl); await bar.ready;
  await until(() => evalIn(bar, `document.visibilityState === 'visible'`));
  await sleep(900);
  await evalIn(bar, `(() => { const i = document.getElementById('input'); i.value = 'data:text/html,<title>Right</title>'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(600);
  await evalIn(bar, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
  bar.close();
  const v = await until(async () => { const v = await snapshot(); return v?.halves.length === 2 && v.halves[1].x > v.halves[0].x ? v : null; });
  if (!v) console.log(`   (pages: ${(await targets()).filter(x => x.type === 'page').map(x => x.title).join(', ')})`);
  return v && {v, page: c};
}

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

// The system menu, with the real pointer. Waited for, up to 5 s: on a busy VM
// it came up between the look at 700 ms and the one after.
let m = await probe(`function Menu($want) { for ($i = 0; $i -lt 50 -and [LoaferProbe]::MenuShown() -ne $want; $i++) { Start-Sleep -Milliseconds 100 }; [LoaferProbe]::MenuShown() }; ` +
  `[LoaferProbe]::Click(${stripX}, 16, 'right'); $shown = Menu $true; Start-Sleep -Milliseconds 200; ` +
  `[LoaferProbe]::Key(0x1B); $after = Menu $false; ` +
  `Out-Json @{onTop = [LoaferProbe]::OnTop(${stripX}, 16); shown = $shown; after = $after}`, 'system menu');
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
console.log('>> hidden, an empty window, in Oxford');
{
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  const sc = cdp(t.webSocketDebuggerUrl); await sc.ready;
  const go = id => sc.send('Runtime.evaluate', {expression: `document.querySelector('.sp[data-space="${id}"]').click(), 1`});
  await key('rawKeyDown'); await key('keyUp');
  await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN; });
  await go(2);
  const held = await until(async () => { const v = await snapshot(); return v?.sidebar?.visible && v.sidebar.w > 100 ? v : null; });
  check(!!held && !held.buttons?.visible, `the empty window holds the sidebar out, no buttons yet (${fmt(held?.sidebar)})`);
  if (held) {
    const x = Math.round(held.frame.x + held.frame.w / 2);
    await probe(`[LoaferProbe]::Move(${x}, 300); Start-Sleep -Milliseconds 300; [LoaferProbe]::Move(${x}, 2); Out-Json @{moved = $true}`, 'top edge');
    const out = await until(async () => { const v = await snapshot(); return v?.strip?.visible && v?.buttons?.visible ? v : null; }, 3000, 100);
    check(!!out, `the pointer on the window's top edge brings the strip out there too (${fmt(out?.strip)}, ${fmt(out?.buttons)})`);
    await sleep(900);
    const still = await snapshot();
    check(!!still?.strip?.visible && still.sidebar?.w > 100, `both stay out (${fmt(still?.strip)}, sidebar ${fmt(still?.sidebar)})`);
    if (out && still) {
      const [, mx, cl] = [...still.visibleButtons].sort((a, b) => a.x - b.x);
      const over = [still.sidebar.x + still.sidebar.w / 2, 24];
      const hh = await hits([[x, 16], mid(mx), mid(cl), over]);
      check(hh?.[0] === HT.CAPTION && hh?.[1] === HT.MAXBUTTON && hh?.[2] === HT.CLIENT, `the title bar and its buttons answer (${JSON.stringify(hh)})`);
      check(hh?.[3] === HT.CLIENT, `over the sidebar's card it is the sidebar's (${hh?.[3]})`);
      if (process.env.WIN_FRAME_SHOT) {
        spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT.replace(/\.png$/, '-empty.png')], {encoding: 'utf8'});
      }
      const mm = await probe(`[LoaferProbe]::Click(${mid(mx).join(', ')}, 'left'); Start-Sleep -Milliseconds 1200; Out-Json ([LoaferProbe]::Info())`, 'maximise');
      check(mm?.maximized === true, `maximise, clicked there, maximises (${mm?.maximized})`);
      await setState('normal'); await sleep(1200);
    }
    await probe(`[LoaferProbe]::Move(${x}, 400); Out-Json @{moved = $true}`, 'down');
    const gone = await until(async () => { const v = await snapshot(); return v && !v.strip?.visible && !v.buttons?.visible ? v : null; }, 4000, 100);
    check(!!gone && gone.sidebar?.w > 100, `off it the strip goes, the sidebar stays (${fmt(gone?.sidebar)})`);

    // A white page: the theme's line round it, along the strip's bottom.
    const made = (await br.send('Target.createTarget', {url: 'data:text/html,<title>White</title><body style="background:%23fff">'})).result?.targetId;
    await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN; });
    await probe(`[LoaferProbe]::Move(${x}, 2); Out-Json @{moved = $true}`, 'top edge');
    const page = await until(async () => { const v = await snapshot(); return v?.strip?.visible && v?.buttons?.visible ? v : null; }, 3000, 100);
    const scale = (w0.dpi || 96) / 96;
    // The last whole pixel over the strip's bottom: half a one rounds down past it.
    const px = page && await probe(`Out-Json @{line = [LoaferProbe]::Pixel(${x}, ${STRIP - 1 / scale}); above = [LoaferProbe]::Pixel(${x}, ${STRIP - 4}); below = [LoaferProbe]::Pixel(${x}, ${STRIP + 2})}`, 'line');
    const rgb = v => v ? [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16)) : null, is = (a, b) => !!a && a.every((v, i) => Math.abs(v - b[i]) <= 12);
    check(is(rgb(px?.line), [0x45, 0x41, 0x3a]) && is(rgb(px?.above), [0x0b, 0x0b, 0x0c]) && is(rgb(px?.below), [255, 255, 255]),
          `Oxford's line along the strip's bottom, its black above, the page below (${JSON.stringify(px)})`);
    if (page && process.env.WIN_FRAME_SHOT) {
      spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT.replace(/\.png$/, '-oxford.png')], {encoding: 'utf8'});
    }
    // The corners, row by row down each side of the page: the line's own
    // columns just outside it, and the strip's colour beside them.
    const corners = async (v, name, line, band, w) => {
      const L = v.page.x, R = v.page.x + v.page.w, cols = [...Array(w).keys()];
      const above = [16, 20, 24, STRIP - w - 2], under = STRIP + CORNER + 4;
      const at = [['left', cols.map(c => L - 1 - c)], ['right', cols.map(c => R + c)]];
      const pts = at.flatMap(([, xs]) => [...above, under].flatMap(y => xs.map(px_ => [px_, y])));
      const got = await probe(`Out-Json @(${pts.map(([a, b]) => `[LoaferProbe]::Pixel(${a}, ${b})`).join(', ')})`, `${name}'s corners`);
      const n = above.length * w;
      at.forEach(([side], i) => {
        const part = (got || []).slice(i * (n + w), (i + 1) * (n + w)), top = part.slice(0, n), foot = part.slice(n);
        check(top.length === n && top.every(p => is(rgb(p), band)), `${name}: beside the page's top ${side} corner the strip alone, no second line (${[...new Set(top)]})`);
        check(foot.length === w && foot.every(p => is(rgb(p), line)), `${name}: and under the ${side} corner the page's line goes on (${foot})`);
      });
      check(v.hotZone?.x >= MARGIN && v.strip.x < v.hotZone.x, `${name}: the strip starts left of the page, over its line; the pointer brings it out only right of the sidebar's edge (${v.strip.x}, ${v.hotZone?.x})`);
    };
    if (page) await corners(page, 'Oxford', [0x45, 0x41, 0x3a], [0x0b, 0x0b, 0x0c], 1);
    await probe(`[LoaferProbe]::Move(${x}, 400); Out-Json @{moved = $true}`, 'down');
    if (made) await br.send('Target.closeTarget', {targetId: made});

    await go(3);
    const clog = (await br.send('Target.createTarget', {url: 'data:text/html,<title>White</title><body style="background:%23fff">'})).result?.targetId;
    await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN; });
    await probe(`[LoaferProbe]::Move(${x}, 300); Start-Sleep -Milliseconds 600; [LoaferProbe]::Move(${x}, 2); Out-Json @{moved = $true}`, 'top edge');
    const cp = await until(async () => { const v = await snapshot(); return v?.strip?.visible && v?.buttons?.visible ? v : null; }, 3000, 100);
    check(!!cp, `Clog: the strip out over a page (${fmt(cp?.strip)})`);
    await sleep(400);
    if (cp) await corners(cp, 'Clog', [0x11, 0x11, 0x11], [0xff, 0xd4, 0x00], 3);
    if (cp && process.env.WIN_FRAME_SHOT) {
      spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT.replace(/\.png$/, '-clog.png')], {encoding: 'utf8'});
    }
    await probe(`[LoaferProbe]::Move(${x}, 400); Out-Json @{moved = $true}`, 'down');
    if (clog) await br.send('Target.closeTarget', {targetId: clog});
  }
  await go(1); await sleep(600);
  await key('rawKeyDown'); await key('keyUp');
  await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w > MARGIN && v.buttons?.visible; });

  // ==============================================================================
  console.log('>> hidden, a split: the strip round each half');
  const made = await makeSplit();
  check(!!made, `two white pages side by side (${made?.v.halves.map(fmt).join(' | ')})`);
  if (made) {
    const hex = v => v ? [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16)) : null;
    const near = (a, b) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 12);
    const isWhite = a => !!a && a.every(v => v >= 240);
    const toggle = () => pressIn(made.page, 's', 'KeyS', 83, 2);
    const hide = async () => { await toggle(); return until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN ? v : null; }); };
    const dock = async () => { await toggle(); return until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w > MARGIN && v.buttons?.visible ? v : null; }); };
    // Out, and the pointer left on it, away from any corner.
    const bringOut = async v => {
      const x = Math.round(v.page.x + v.page.w / 3);
      await probe(`[LoaferProbe]::Move(${x}, 400); Start-Sleep -Milliseconds 700; [LoaferProbe]::Move(${x}, 2); Out-Json @{moved = $true}`, 'top edge');
      return until(async () => { const v = await snapshot(); return v?.strip?.visible && v?.buttons?.visible ? v : null; }, 3000, 100);
    };
    const away = v => probe(`[LoaferProbe]::Move(${Math.round(v.page.x + v.page.w / 3)}, 400); Start-Sleep -Milliseconds 700; Out-Json @{moved = $true}`, 'away');
    // Each corner: just inside its square the strip's colour; past the curve
    // along the page's top, and under it down its side, the page's white.
    const corners = async (what, sides, gaps, band) => {
      const pts = [band, ...sides.flatMap(([, x, d]) => [[x + d * 1.5, STRIP + 1.5], [x + d * (CORNER + 4), STRIP + 2], [x + d * 2, STRIP + CORNER + 3]]),
                   ...gaps.flatMap(x => [2, CORNER - 2, CORNER + 4].map(y => [x, STRIP + y]))];
      const px = await probe(`Out-Json @(${pts.map(([a, b]) => `[LoaferProbe]::Pixel(${a}, ${b})`).join(', ')})`, what) || [];
      const b = hex(px[0]);
      check(!!b && !isWhite(b), `${what}: the band is the space's colour (${px[0]})`);
      sides.forEach(([name], i) => {
        const [corner, top, side] = px.slice(1 + 3 * i, 4 + 3 * i);
        check(near(hex(corner), b) && isWhite(hex(top)) && isWhite(hex(side)),
              `${what}: ${name}, round: the strip's colour in it, the page's white past it (${corner}, ${top}, ${side})`);
      });
      if (gaps.length) {
        const got = px.slice(1 + 3 * sides.length);
        check(got.length === 3 * gaps.length && got.every(p => near(hex(p), b)), `${what}: the gap one colour with the strip (${[...new Set(got)]})`);
      }
    };
    let v = await hide();
    let o = v && await bringOut(v);
    check(o?.halves.length === 2, `the strip out over the split (${fmt(o?.strip)}; ${o?.halves.map(fmt).join(' | ')})`);
    if (o?.halves.length === 2) {
      const [a, b] = o.halves;
      check(b.x - (a.x + a.w) === MARGIN, `the margin between the halves (${b.x - (a.x + a.w)})`);
      await corners('side by side', [["the left half's left corner", a.x, 1], ["the left half's right corner", a.x + a.w, -1],
                                     ["the right half's left corner", b.x, 1], ["the right half's right corner", b.x + b.w, -1]],
                    [a.x + a.w + MARGIN / 2], [a.x + 60, 16]);
      shot('split');
      await away(o);
    }

    // DevTools docked at a half's side, and beside one page, further down.
    await dock();
    const line = `[...document.querySelectorAll('.split-pill > .tab')].find(r => r.querySelector('.t')?.textContent.trim() === 'Left')`;
    const menu = async label => {
      const at = await evalIn(sc, `(() => { const r = (${line})?.getBoundingClientRect(); return r ? {x: r.x + r.width / 3, y: r.y + r.height / 2} : null; })()`);
      if (!at) return false;
      for (const type of ['mousePressed', 'mouseReleased']) await sc.send('Input.dispatchMouseEvent', {type, x: at.x, y: at.y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1});
      await sleep(600);
      const did = await evalIn(sc, `(() => { const i = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.trim().endsWith(${JSON.stringify(label)})); i?.click(); return !!i; })()`);
      await sleep(900);
      return did;
    };
    check(await menu('Stacked'), 'its menu: Stacked');
    v = await hide();
    o = v && await bringOut(v);
    check(o?.halves.length === 2 && o.halves[0].x === o.halves[1].x, `the strip out over two pages, one above the other (${o?.halves.map(fmt).join(' | ')})`);
    if (o?.halves.length === 2) {
      const [a] = o.halves, x = a.x + a.w / 2;
      await corners('stacked', [["the upper page's left corner", a.x, 1], ["the upper page's right corner", a.x + a.w, -1]], [], [a.x + 60, 16]);
      const mid_ = await probe(`Out-Json @([LoaferProbe]::Pixel(${x}, ${STRIP + 2}), [LoaferProbe]::Pixel(${x - 40}, ${STRIP + 2}))`, 'its middle');
      check(mid_?.length === 2 && mid_.every(p => isWhite(hex(p))), `stacked: no corner in the middle of its top (${mid_})`);
      shot('stacked');
      await away(o);
    }
    await dock();
    check(await menu('Separate tabs'), 'its menu: Separate tabs');
    await br.send('Target.activateTarget', {targetId: (await pageTarget('Left')).id});
    await sleep(800);
    await pressIn(made.page, 'I', 'KeyI', 73, 2 | 8);
    const dt = await until(async () => { const v = await snapshot(); return v?.halves.length === 1 && v.pages.length === 1 && v.pages[0].x + v.pages[0].w < v.halves[0].x + v.halves[0].w - MARGIN ? v : null; }, 15000);
    check(!!dt, `DevTools docked beside the page (page ${fmt(dt?.pages[0])} in ${fmt(dt?.halves[0])})`);
    if (dt) {
      await sleep(1500);
      v = await hide();
      o = v && await bringOut(v);
      check(!!o, 'the strip out over both');
      if (o) {
        const pg = o.pages[0];
        await corners('beside DevTools', [["the page's left corner", pg.x, 1], ["the page's right corner, at DevTools", pg.x + pg.w, -1]], [pg.x + pg.w + 4], [pg.x + 60, 16]);
        shot('devtools');
        await away(o);
      }
      await dock();
      await pressIn(made.page, 'I', 'KeyI', 73, 2 | 8);
      await sleep(800);
    }
    for (const t of await targets()) if (['Left', 'Right'].includes(t.title)) await br.send('Target.closeTarget', {targetId: t.id});
    made.page.close();
    await sleep(800);
  }
  sc.close();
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

// ================================================================================
console.log('>> the strip on its way in and out, slowed');
await until(() => exited, 20000);
await start('profile-slow', '--loafer-motion-scale=30');  // 180 ms, 5.4 s of it
{
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  const sc = cdp(t.webSocketDebuggerUrl); await sc.ready;
  const go = id => sc.send('Runtime.evaluate', {expression: `document.querySelector('.sp[data-space="${id}"]').click(), 1`});
  const close = (a, b) => [0, 2, 4].every(i => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 12);
  await key('rawKeyDown'); await key('keyUp');
  await sleep(1000);
  for (const [id, name, line, band, w] of [[2, 'Oxford', '45413a', '0b0b0c', 1], [3, 'Clog', '111111', 'ffd400', 3]]) {
    await go(id); await sleep(8000);
    await br.send('Target.createTarget', {url: 'data:text/html,<title>White</title><body style="background:%23fff">'});
    await sleep(1500);
    const v = await until(async () => { const v = await snapshot(); return v?.sidebar && v.sidebar.w <= MARGIN && v.page ? v : null; }, 20000);
    check(!!v, `${name}: the sidebar hidden, a white page (${fmt(v?.page)})`);
    if (!v) continue;
    await sleep(6000);
    const mx = Math.round(v.page.x + v.page.w / 3), L = v.page.x, R = v.page.x + v.page.w;
    // Down the middle of the page, and down the line's own columns beside it.
    const xs = [mx, L - 1, R];
    const film = to => probe(`$o = @(); for ($i = 0; $i -lt 26; $i++) { [LoaferProbe]::Move(${mx + 40} + $i % 2, ${to}); $o += [LoaferProbe]::Columns(@(${xs.join(', ')}), 0, 60) -join '|'; Start-Sleep -Milliseconds 230 }; Out-Json $o`, `${name}'s slide`);
    await probe(`[LoaferProbe]::Move(${mx + 40}, 400); Out-Json @{moved = $true}`, 'down');
    for (const [way, to] of [['in', 2], ['out', 400]]) {
      const shots = film(to);
      if (process.env.WIN_FRAME_SHOT) {
        await sleep(way === 'in' ? 6500 : 5500);
        spawnSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/vm.sh'), ['shot', process.env.WIN_FRAME_SHOT.replace(/\.png$/, `-${name.toLowerCase()}-${way}.png`)], {encoding: 'utf8'});
      }
      const frames = (await shots || []).map(f => f.split('|').map(c => c.split(' ').map(p => close(p, line) ? 'L' : close(p, band) ? 'b' : close(p, 'ffffff') ? 'p' : '?').join('')));
      // The first pixel is the window's own edge.
      const at = frames.map(([m]) => m.indexOf('L'));
      const moving = new Set(at).size;
      const bad = frames.filter(([m, l, r]) => !new RegExp(`^\\??b*\\??L{${w}}\\??p+$`).test(m) || ![l, r].every(c => /^\??b*\?*L+$/.test(c)));
      check(frames.length === 26 && moving >= 4, `${name}, ${way}: caught part-way, the line at ${[...new Set(at)].join(', ')}`);
      check(frames.length && !bad.length, `${name}, ${way}: one line in every picture, and beside the page one too${bad.length ? `, but not in ${bad.length}: ${bad.slice(0, 3).map(f => f.join(' | ')).join('  ;  ')}` : ''}`);
    }
    await sleep(3000);
  }
  // A split in Clog: each half's own line, at both sides of the gap.
  const made = await makeSplit();
  check(!!made, `Clog: two pages side by side (${made?.v.halves.map(fmt).join(' | ')})`);
  if (made) {
    const read = c => c.split(' ').map(p => close(p, '111111') ? 'L' : close(p, 'ffd400') ? 'b' : close(p, 'ffffff') ? 'p' : '?').join('');
    await sleep(6000);
    const [a, b] = (await snapshot()).halves, aR = a.x + a.w, x = Math.round(a.x + a.w / 2), gap = Math.round(aR + MARGIN / 2);
    const cols = (l, r) => `[LoaferProbe]::Columns(@(${x}, (${l} + 1), (${r} - 2), (${l} + ${MARGIN / 2})), 0, 60) -join '|'`;
    // Beside each half the line's middle column: the gap's colour, then the line from the corner's foot on.
    const whole = ([m, l, r, g]) => /^\??b*\??L{3}\??p+$/.test(m) && [l, r].every(c => /^\??b*\?*L+$/.test(c)) && /^\??b+$/.test(g);
    const judge = (got, what) => {
      const frames = (got || []).map(f => f.split('|').map(read)), bad = frames.filter(f => !whole(f));
      const moving = new Set(frames.map(([m]) => m.indexOf('L'))).size;
      check(frames.length > 0 && !bad.length, `Clog, a split, ${what}: one line round each half, the gap clear, in all ${frames.length} pictures${bad.length ? `, but not in ${bad.length}: ${bad.slice(0, 3).map(f => f.join(' | ')).join('  ;  ')}` : ''}`);
      return moving;
    };
    await probe(`[LoaferProbe]::Move(${x}, 400); Out-Json @{moved = $true}`, 'down');
    for (const [way, to] of [['in', 2], ['out', 400]]) {
      const run = probe(`$o = @(); for ($i = 0; $i -lt 26; $i++) { [LoaferProbe]::Move(${x + 40} + $i % 2, ${to}); $o += ${cols(aR, b.x)}; Start-Sleep -Milliseconds 230 }; Out-Json $o`, `the split's slide ${way}`);
      if (process.env.WIN_FRAME_SHOT) { await sleep(way === 'in' ? 6500 : 5500); shot(`clog-split-${way}`); }
      const moving = judge(await run, way);
      check(moving >= 4, `Clog, a split, ${way}: caught part-way (${moving} places)`);
    }
    // The divider dragged while the strip is still on its way up: the corners
    // go with the halves. The first few steps the divider holds to the middle.
    await sleep(3000);
    const steps = 12, step = 8;
    const got = await probe(`[LoaferProbe]::Move(${x}, 2); Start-Sleep -Milliseconds 6500; [LoaferProbe]::Move(${gap}, 400); Start-Sleep -Milliseconds 100; [LoaferProbe]::Button($true); Start-Sleep -Milliseconds 100; ` +
      `$o = @(); for ($i = 1; $i -le ${steps}; $i++) { [LoaferProbe]::Move(${gap} - $i * ${step}, 400); Start-Sleep -Milliseconds 200; if ($i -gt 3) { $o += ${cols(`${aR} - $i * ${step}`, `${b.x} - $i * ${step}`)} } }; [LoaferProbe]::Button($false); Out-Json $o`, 'the divider dragged');
    const after = await snapshot();
    check(Math.abs((after?.halves[0]?.w ?? 0) - (a.w - steps * step)) <= 2, `the divider dragged ${steps * step} px (${a.w} -> ${after?.halves[0]?.w})`);
    judge(got, 'its divider dragged');
    made.page.close();
  }
  sc.close();
}
await quit();
console.log(failures ? `\n${failures} Windows frame check(s) failed` : '\nall Windows frame checks passed');
process.exit(failures ? 1 : 0);
