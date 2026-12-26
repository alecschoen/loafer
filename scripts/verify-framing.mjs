#!/usr/bin/env node
// Platforms: linux win
// Check the Arc/Zen window framing from the Views side: the page floats in an
// even margin with rounded corners, and upstream's floating corners stay
// hidden through every kind of relayout. Reads real view bounds and layer
// properties over UI DevTools (--enable-ui-devtools), which only speaks
// WebSocket at ws://127.0.0.1:<port>/0.
//
// Every regression this guards against built green: M153 deleted the class
// the margin lived in (LOAF-51), fractional scales shaved 1px off the left
// margin, and the floating corners were re-shown by each layout pass
// (LOAF-55).
//
//   node scripts/verify-framing.mjs <devtools-port> <ui-devtools-port> <margin> <radius>
const [port, uiPort, marginArg, radiusArg] = process.argv.slice(2);
if (!port || !uiPort || !marginArg || !radiusArg) {
  console.error('usage: verify-framing.mjs <devtools-port> <ui-devtools-port> <margin> <radius>');
  process.exit(2);
}
const MARGIN = +marginArg, RADIUS = +radiusArg;
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return {
    ready,
    send: (method, params = {}) => Promise.race([
      new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
      sleep(5000).then(() => ({error: {message: `timeout: ${method}`}})),
    ]),
  };
}

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// --- UI DevTools: the views tree with bounds and layer properties -----------
const ui = cdp(`ws://127.0.0.1:${uiPort}/0`);
try { await ui.ready; } catch {
  check(false, `UI DevTools reachable on port ${uiPort} (is --enable-ui-devtools set?)`);
  process.exit(1);
}
await ui.send('DOM.enable'); await ui.send('CSS.enable');
const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
async function props(n) {
  const r = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result || {};
  const view = {}, layer = {};
  for (const m of (r.matchedCSSRules || [])) {
    const into = m.rule?.selectorList?.selectors?.[0]?.text === 'Layer' ? layer : view;
    for (const p of (m.rule?.style?.cssProperties || [])) into[p.name] = p.value;
  }
  return {x: +view.X, y: +view.Y, w: +view.Width, h: +view.Height,
          visible: view.Visible === 'true', radii: layer.rounded_corner_radii};
}
// The BrowserView of the one normal window, and what we need inside it.
async function snapshot() {
  const doc = (await ui.send('DOM.getDocument')).result.root;
  let bv = null;
  const find = n => { if (!bv && cls(n) === 'BrowserView') bv = n; for (const c of (n.children || [])) find(c); };
  find(doc);
  if (!bv) return null;
  const out = {bv: await props(bv), page: null, sidebar: null, corners: [], webviews: []};
  const walk = async (n, depth) => {
    const c = cls(n);
    if (depth === 1 && c === 'MultiContentsView') out.page = await props(n);
    if (depth === 1 && c === 'VerticalTabStripRegionView') out.sidebar = await props(n);
    if (depth === 1 && c === 'CustomFloatingCorner') out.corners.push(await props(n));
    if (c === 'ContentsWebView') out.webviews.push(await props(n));
    for (const ch of (n.children || [])) await walk(ch, depth + 1);
  };
  for (const ch of (bv.children || [])) await walk(ch, 1);
  return out;
}

// --- DevTools: the page tab, to click, resize and send keys -------------------
let pageTarget = null;
for (let i = 0; i < 40 && !pageTarget; i++) {
  const targets = await (await fetch(`${base}/json/list`)).json();
  pageTarget = targets.find(t => t.type === 'page' && !(t.url || '').startsWith('chrome://loafer'));
  if (!pageTarget) await sleep(300);
}
check(!!pageTarget, 'a page tab to drive');
if (!pageTarget) process.exit(1);
const pc = cdp(pageTarget.webSocketDebuggerUrl); await pc.ready;
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowId = (await br.send('Browser.getWindowForTarget', {targetId: pageTarget.id})).result?.windowId;
const dpr = (await pc.send('Runtime.evaluate', {expression: 'devicePixelRatio', returnByValue: true})).result?.result?.value;
console.log(`   (display scale ${dpr})`);
// Windows (LOAF-471): with the sidebar docked the caption buttons have a
// 32px strip above the page, and the card's top is the strip's bottom, no
// margin on top of it (shell::CaptionStripExtra()). Hidden or fullscreen,
// the margin as elsewhere.
const ua = (await br.send('Browser.getVersion')).result?.userAgent || '';
const WIN = /Windows/.test(ua);
const STRIP = WIN ? 32 : 0;
if (WIN) console.log('   (Windows: the caption strip above a docked sidebar\'s page)');

const settle = () => sleep(1200);
await settle();

// --- the margin: at the top, the right and the bottom; at the left the sidebar
// itself, up to the page (LOAF-597), or hidden the margin there too ---------
let s = await snapshot();
check(!!(s && s.page && s.sidebar), 'BrowserView, page and sidebar found in the views tree');
if (!s?.page || !s?.sidebar) process.exit(1);
// The top edge less what the strip adds over the margin, so every side
// should read MARGIN; a hidden sidebar (its region the bare margin) has none.
const docked = v => v.sidebar.w > MARGIN;
const edges = v => ({
  left: v.page.x - (v.sidebar.x + v.sidebar.w),
  right: v.bv.w - (v.page.x + v.page.w),
  top: v.page.y - (docked(v) ? Math.max(0, STRIP - MARGIN) : 0),
  bottom: v.bv.h - (v.page.y + v.page.h),
});
const e = edges(s);
const even = v => Object.entries(edges(v)).every(([side, d]) => d === (side === 'left' ? 0 : MARGIN));
check(even(s),
      `page starts where the sidebar ends, ${MARGIN}px from the right, top and bottom ` +
      `(left ${e.left}, right ${e.right}, top ${e.top}, bottom ${e.bottom})` +
      (STRIP ? `; its top at the strip's bottom, y ${s.page.y}` : ''));

// --- the page's corners -------------------------------------------------------
const live = s.webviews.find(w => w.visible && w.w > 0);
const want = Array(4).fill(RADIUS.toFixed(6)).join(',');
check(live?.radii === want, `page corners rounded to ${RADIUS}px (layer radii ${live?.radii})`);

// --- floating corners stay hidden through every kind of relayout -------------
const cornersHidden = v => v.corners.filter(c => c.visible && c.w > 0 && c.h > 0).length === 0;
check(cornersHidden(s), 'no floating corner after startup');

for (const type of ['mousePressed', 'mouseReleased']) {
  await pc.send('Input.dispatchMouseEvent', {type, x: 50, y: 50, button: 'left', clickCount: 1});
}
await settle();
check(cornersHidden(await snapshot()), 'no floating corner after clicking the page');

const before = (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds;
await br.send('Browser.setWindowBounds', {windowId, bounds: {width: before.width - 120, height: before.height - 80}});
await settle();
s = await snapshot();
check(cornersHidden(s), 'no floating corner after resizing');
check(even(s), `margin still ${MARGIN}px after resizing`);

// Ctrl+S hides the sidebar and back (Ctrl+B until LOAF-186): two more relayouts. Hidden, its region
// is only the peek's hot zone (LOAF-78) -- the bare margin at the window's
// left edge -- and the page starts right after it.
const key = type => pc.send('Input.dispatchKeyEvent',
    {type, modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83});
await key('rawKeyDown'); await key('keyUp'); await settle();
const hidden = await snapshot();
await key('rawKeyDown'); await key('keyUp'); await settle();
const shown = await snapshot();
const toggled = hidden.sidebar.w === MARGIN && hidden.page.x === hidden.sidebar.x + MARGIN &&
    shown.sidebar.w === s.sidebar.w;
check(toggled, `Ctrl+S hides and restores the sidebar (width ${s.sidebar.w} -> ${hidden.sidebar.w} -> ${shown.sidebar.w})`);
check(cornersHidden(hidden) && cornersHidden(shown), 'no floating corner after hiding and showing the sidebar');

// --- fullscreen: no margin; back to normal: margin returns --------------------
await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'fullscreen'}});
await sleep(2000);
const state = (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds?.windowState;
if (state === 'fullscreen') {
  const f = await snapshot();
  check(f.page.x === 0 && f.page.y === 0 && f.page.w === f.bv.w && f.page.h === f.bv.h,
        `fullscreen page fills the window (${f.page.w}x${f.page.h} of ${f.bv.w}x${f.bv.h})`);
  // Square there: rounded, the space colour showed in the corners of a
  // fullscreen video (LOAF-97).
  const fr = f.webviews.find(w => w.visible && w.w > 0)?.radii;
  check(!fr || fr.split(',').every(r => +r === 0), `fullscreen page corners are square (layer radii ${fr})`);
  await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'normal'}});
  await sleep(2000);
  const n = await snapshot();
  check(even(n) && cornersHidden(n),
        'margin back and no floating corner after leaving fullscreen');
  const nr = n.webviews.find(w => w.visible && w.w > 0)?.radii;
  check(nr === want, `and the corners rounded to ${RADIUS}px again (layer radii ${nr})`);
} else {
  console.log(`  skip fullscreen (window state stayed "${state}" on this platform)`);
}

console.log(failures ? `\n${failures} framing check(s) failed` : '\nall framing checks passed');
process.exit(failures ? 1 : 0);
