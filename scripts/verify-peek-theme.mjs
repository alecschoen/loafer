#!/usr/bin/env node
// The hidden sidebar, slid out, has its theme's edge (LOAF-597), in the
// window as painted: across the card's right side, its top and its bottom,
// over a white page.
//
//   - Oxford: a thin line in its line colour all the way round, and the soft
//     shadow outside it;
//   - Clog: its 3 px line all the way round, then the hard shadow in the
//     text's colour, moved down and right by what its tiles' are: beside the
//     card but not above its shifted top, and no soft shadow around it;
//   - Loafer's look, and a theme whose lines are none (Slipper): no line, the
//     soft shadow at once;
//   - the space changed while it's out: the edge is the new theme's;
//   - put away: nothing of it is left on the page;
//   - in F11, flush with the screen: the line and the shadow at its right.
//
//   node scripts/verify-peek-theme.mjs <chrome binary> <port> [picture dir]
//
// Its own browser, with window dumps. Uses <port> and +1 (UI DevTools).
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';
import {themeById} from './lib/themes.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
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
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const near = (a, b, t = 10) => !!a && a.every((v, i) => Math.abs(v - b[i]) <= t);
const hex = p => p ? '#' + p.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('') : 'none';

const ORDER = ['loafer', 'oxford', 'poster', 'pastel'];
const SPACES = ORDER.map((id, i) => { const t = themeById(id); return {id: i + 1, name: id, emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto',
  theme: id, ...(t.looks?.length ? {look: t.looks[0].id} : {}), folders: [], pins: []}; });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-peek-theme-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dump = path.join(TMP, 'd');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true}); fs.mkdirSync(dump);
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 9, favorites: [], spaces: SPACES}}}));
const PAGE = "data:text/html,<title>white</title><body style='background:%23fff;margin:0'>";
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1200,800', '--ozone-override-screen-size=1600,1000', `--ozone-dump-file=${dump}`, PAGE,
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const sbT = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 15000);
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await until(() => sb.eval(`document.querySelectorAll('.sp').length === 4`));

const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
async function region(event) {
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  let node = null;
  const walk = n => { const a = n.attributes || [], i = a.indexOf('class'); if (!node && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') node = n; (n.children || []).forEach(walk); };
  walk(doc);
  if (event) await ui.send('DOM.dispatchMouseEvent', {nodeId: node.nodeId, event: {type: event, x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
  return (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
}
function frame() {
  const f = fs.readdirSync(dump).filter(x => x.endsWith('.png')).map(x => ({x, s: fs.statSync(path.join(dump, x))})).filter(x => x.s.size > 8000).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)[0];
  if (!f) return null;
  const png = fs.readFileSync(path.join(dump, f.x));
  return Object.assign(decodePng(png), {png});
}
// The window's newest picture, once it holds still.
async function settled() {
  let last = null;
  return await until(async () => { const f = frame(); if (!f) return null; const same = last && Buffer.compare(last.png, f.png) === 0; last = f; await sleep(150); return same ? f : null; }, 6000);
}
// A page in every space, all white.
for (const s of SPACES) {
  await sb.eval(`document.querySelector('.sp[data-space="${s.id}"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${s.id}'`));
  await br.send('Target.createTarget', {url: PAGE});
  await until(() => sb.eval(`!!document.querySelector('.today-list .tab.active')`));
}
const go = async id => { await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`); await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`)); await sleep(500); };
await go(1);
await sb.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
const hot = await until(async () => { const r = await region(); return r?.width < 50 ? r : null; });
check(!!hot, `the sidebar hidden (${JSON.stringify(hot)})`);
await region('mouseEntered');
const out = await until(async () => { const r = await region(); return r?.width > 100 ? r : null; });
check(!!out, `and out over the page (${JSON.stringify(out)})`);
// Where the window is on the screen; its picture starts there.
const windowId = (await br.send('Browser.getWindowForTarget', {targetId: (await targets()).find(t => t.type === 'page' && t.title === 'white').id})).result.windowId;
const win = async () => (await br.send('Browser.getWindowBounds', {windowId})).result.bounds;

// From the card's side outward: how thick the line is, then what follows.
function walkOut(f, x, y, dx, dy, line) {
  const at = i => f.px(x + dx * i, y + dy * i);
  // The soft shadow lies over the card's last pixel at its right (LOAF-313).
  let thick = 0;
  for (let i = -6; i <= 0; i++) if (line && (near(at(i), line, 14) || i === 0 && near(at(i), line.map(v => v * .8), 6))) thick++;
  return {thick, next: [1, 2, 3, 4, 5, 6, 7, 8, 9, 14].map(at)};
}
const luma = p => .2126 * p[0] + .7152 * p[1] + .0722 * p[2];
async function look(id, said, flush = false) {
  const theme = themeById(id), l = theme.looks?.[0], v = theme.values;
  const r = await region(), f = await settled();
  if (SHOTS) { fs.mkdirSync(SHOTS, {recursive: true}); fs.writeFileSync(path.join(SHOTS, `peek-${id}${flush ? '-f11' : ''}.png`), f.png); }
  const has = !!l && v.lines > 0, line = has ? rgb(l.line) : null, wide = has ? Math.max(1, v.lines) : 0;
  const drop = v.shadow_kind === 'hard' ? Math.round(v.shadow * .07) : 0;
  const w = await win(), x0 = r.x - (w.left || 0), y0 = r.y - (w.top || 0), R = x0 + r.width - 1, B = y0 + r.height - 1, midY = Math.round(y0 + r.height * .55), midX = x0 + 120;
  const right = walkOut(f, R, midY, 1, 0, line), top = walkOut(f, midX, y0, 0, -1, line), bottom = walkOut(f, midX, B, 0, 1, line);
  const bad = [];
  for (const [side, w] of Object.entries(flush ? {right} : {right, top, bottom})) if (w.thick !== wide) bad.push(`${side}: a line of ${w.thick}, not ${wide}`);
  // Across the banner, which reaches the card's sides, the line goes on.
  if (theme.parts.names === 'banner') {
    const by = await sb.eval(`(() => { const b = document.querySelector('#space-head').getBoundingClientRect(); return Math.round(b.top + b.height / 2); })()`);
    const over = walkOut(f, R, y0 + by, 1, 0, line).thick;
    if (over !== wide) bad.push(`over the banner a line of ${over}`);
  }
  if (drop) {
    const dark = rgb(l.on);
    if (!right.next.slice(0, drop).every(p => near(p, dark))) bad.push(`right of it ${right.next.slice(0, drop).map(hex).join(' ')}, not ${drop} px of ${l.on}`);
    if (!near(right.next[drop], [255, 255, 255], 2)) bad.push(`past the shadow ${hex(right.next[drop])}, not the page's white`);
    // Moved down as well: nothing of it beside the card's very top.
    if (!flush && !near(f.px(R + 3, y0 + drop - 2), f.px(R + 12, y0 + drop - 2), 6)) bad.push(`beside its top ${hex(f.px(R + 3, y0 + drop - 2))}`);
  } else {
    const [a, , , , , , , , , far] = right.next;
    if (!(luma(a) < 250 && luma(a) < luma(far) + .5) || near(a, [0, 0, 0], 40)) bad.push(`no soft shadow: ${hex(a)} then ${hex(far)}`);
  }
  check(!bad.length, `${said}: ${wide ? `a line of ${wide} px` : 'no line'}, ${drop ? `a hard shadow of ${drop}` : 'the soft shadow'}${bad.length ? `; but ${bad.join('; ')}` : ''}`);
}
console.log('>> out over the page');
await look('loafer', 'Loafer\'s look');
for (const [i, id] of ORDER.entries()) {
  if (!i) continue;
  await go(i + 1);
  await look(id, `changed to ${themeById(id).name} while it's out`);
}
await go(1);
await look('loafer', 'and back to Loafer\'s');

console.log('>> away again');
await go(3);
await region('mouseExited');
await until(async () => { const r = await region(); return r?.width < 50; }, 5000);
{
  const f = await settled(), left = [];
  for (let x = 40; x < 300; x += 4) for (const y of [60, 300, 700]) if (!near(f.px(x, y), [255, 255, 255], 2)) left.push(`${x},${y} ${hex(f.px(x, y))}`);
  check(!left.length, `nothing of it is left on the page${left.length ? `: ${left.slice(0, 5).join(', ')}` : ''}`);
}

console.log('>> full screen');
await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'fullscreen'}});
await sleep(1200);
await region('mouseEntered');
if (await until(async () => { const r = await region(); return r?.width > 100; }, 5000)) {
  await look('poster', 'Clog, flush with the screen', true);
  const row = await sb.eval(`(() => { const w = document.querySelector('#wincontrols').getClientRects().length, m = document.querySelector('#menu').getBoundingClientRect(); return [w, m.left, m.top]; })()`);
  check(row[0] === 0 && row[1] <= 16 && row[2] <= 16, `no window buttons there, and the row starts in their place (${row.slice(1).join(', ')})`);
} else check(false, 'it slides out in full screen');
ui.close(); sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
