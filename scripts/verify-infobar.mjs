#!/usr/bin/env node
// Platforms: linux win
// An infobar is the top of the page's card (LOAF-62): inset like the page,
// the same width, in the top margin; the page joined straight under it; its
// top corners rounded and the page's square while it shows. It used to lie
// flush along the window's top, full width, outside the frame.
//
//   node scripts/verify-infobar.mjs <devtools-port> <ui-devtools-port> <margin> <radius>
// Run by verify-sidebar.sh against a launch WITHOUT --test-type, so the
// "unsupported command-line flag" infobar that --no-sandbox raises shows.
const [port, uiPort, marginArg, radiusArg] = process.argv.slice(2);
if (!port || !uiPort || !marginArg || !radiusArg) {
  console.error('usage: verify-infobar.mjs <devtools-port> <ui-devtools-port> <margin> <radius>');
  process.exit(2);
}
const MARGIN = +marginArg, RADIUS = +radiusArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

await sleep(3000);
const ui = cdp(`ws://127.0.0.1:${uiPort}/0`);
try { await ui.ready; } catch { check(false, `UI DevTools reachable on port ${uiPort}`); process.exit(1); }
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
async function snapshot() {
  const doc = (await ui.send('DOM.getDocument')).result.root;
  let bv = null;
  const find = n => { if (!bv && cls(n) === 'BrowserView') bv = n; for (const c of (n.children || [])) find(c); };
  find(doc);
  const out = {page: null, infobar: null, webviews: []};
  const walk = async (n, depth) => {
    const c = cls(n);
    if (depth === 1 && c === 'MultiContentsView') out.page = await props(n);
    if (depth === 1 && c === 'InfoBarContainerView') out.infobar = await props(n);
    if (c === 'ContentsWebView') out.webviews.push(await props(n));
    for (const ch of (n.children || [])) await walk(ch, depth + 1);
  };
  for (const ch of (bv.children || [])) await walk(ch, 1);
  return out;
}

let s = null;
for (let i = 0; i < 20; i++) {
  s = await snapshot();
  if (s.infobar?.visible && s.infobar.h > 0) break;
  await sleep(500);
}
const ib = s.infobar, pg = s.page;
check(ib?.visible && ib.h > 0, `the --no-sandbox infobar shows (${JSON.stringify(ib)})`);
if (ib?.visible && pg) {
  check(ib.x === pg.x && ib.w === pg.w, `it is as wide as the page and lined up with it (infobar x ${ib.x} w ${ib.w}, page x ${pg.x} w ${pg.w})`);
  // Windows (LOAF-471): a docked sidebar's page starts at the caption
  // strip's bottom, 32, the margin not added on top of it.
  const ua = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json())['User-Agent'] || '';
  const TOP = /Windows/.test(ua) ? Math.max(32, MARGIN) : MARGIN;
  check(ib.y === TOP, `it sits in the frame, ${TOP}px from the window's top, not flush against it (y ${ib.y})`);
  check(pg.y === ib.y + ib.h, `the page joins it straight under (page y ${pg.y}, infobar bottom ${ib.y + ib.h})`);
  const r = RADIUS.toFixed(6), z = (0).toFixed(6);
  check(ib.radii === [r, r, z, z].join(','), `its top corners are rounded, its bottom square (layer radii ${ib.radii})`);
  const live = s.webviews.find(w => w.visible && w.w > 0);
  check(live?.radii === [z, z, r, r].join(','), `the page's top corners are square under it, its bottom rounded (layer radii ${live?.radii})`);
}
ui.close();
process.exit(failures ? 1 : 0);
