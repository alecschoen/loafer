#!/usr/bin/env node
// Platforms: linux win
// Favourites and players when there are many (LOAF-357).
//
//   - Favourites keep to two rows, each filling the width: 1, 2, 3 in one
//     row, then two, the top never shorter (4 is 2 + 2 ... 8 is 4 + 4); from
//     12 removed one by one down to 1.
//   - More than eight: seven and "+N", which opens the rest in a card.
//   - A favourite dragged onto another place: the others make room, its own
//     place an empty tile in the tiles' shade, and let go it stays there --
//     the browser has the new order. Esc puts it back.
//   - Three playing tabs in a short window fold into one "3 playing" strip,
//     their strips showing above it on hover; in a tall one they don't.
//   - With animations on, slowed: a drag held over one place settles there
//     and stays -- the tile making room glides from under the pointer, and
//     taken for the place pointed at, it was swapped back and forth ten
//     times a second (Alec, 2026-10-27).
//
//   node scripts/verify-favorites.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages). Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}

// A page per favourite, and music pages: a looping tone with its own title.
const TONE = name => `<!doctype html><title>${name}</title><body><script>
  const rate = 8000, n = rate * 20, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 8) * 6000, true);
  window.media = new Audio(URL.createObjectURL(new Blob([b], {type: 'audio/wav'})));
  media.loop = true; document.body.append(media);
  navigator.mediaSession.metadata = new MediaMetadata({title: ${JSON.stringify(name)}, artist: 'Loafer'});
  window.go = () => media.play().then(() => 'playing', e => String(e));
</script>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  if (req.url.startsWith('/tone/')) return res.end(TONE(decodeURIComponent(req.url.slice(6))));
  res.end(`<!doctype html><title>${req.url.slice(1)}</title><p>${req.url}`);
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-favorites-'));
const PROFILE = path.join(TMP, 'profile');
const LOG = path.join(TMP, 'chrome.log');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
const NAMES = ['Mail', 'Calendar', 'Docs', 'Code', 'Plan', 'Design', 'Music', 'Maps', 'News', 'Notes', 'Drive', 'Chat'];
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  loafer: {spaces: {
    folders_v2: true, next_id: 50,
    favorites: NAMES.map(n => ({url: `${SITE}/fav-${n}`, title: n})),
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#1c314e', folders: [], pins: []}]}}}));

const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1000,640', '--ozone-override-screen-size=1920,1200',
  `${SITE}/start`,
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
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
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 20000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async (expression, userGesture = false) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sbT) { check(false, 'the sidebar is up'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;

// The favourites as drawn: per row, each tile's title (or "+N") and width.
const layout = () => sb.eval(`(() => {
  const favs = document.getElementById('favs'), w = favs.getBoundingClientRect().width;
  return {width: Math.round(w), rows: [...favs.querySelectorAll('.fav-row')].map(r => [...r.children].map(t => ({
    t: t.classList.contains('fav-more') ? t.textContent : t.title, w: Math.round(t.getBoundingClientRect().width),
    held: t.classList.contains('held')})))};
})()`);
const counts = n => n <= 3 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
// Each row's tiles share its whole width: equal, and with the 6 px gaps, the row.
const fills = l => l.rows.every(r => r.every(t => Math.abs(t.w - r[0].w) <= 1) &&
                                    Math.abs(r.reduce((a, t) => a + t.w, 0) + 6 * (r.length - 1) - l.width) <= 2);

console.log('>> favourites, many');
let l = await until(async () => { const v = await layout(); return v.rows.length ? v : null; });
check(!!l && JSON.stringify(l.rows.map(r => r.length)) === '[4,4]' && l.rows[1][3].t === '+5' && fills(l),
      `12 favourites: two rows of four, the last "+5", the rows filling the width (${JSON.stringify(l?.rows.map(r => r.map(t => t.t)))})`);
await sb.eval(`document.querySelector('#favs .fav-more').click(), 1`);
const card = await until(() => sb.eval(`(() => { const c = document.querySelector('.ctx.fav-card');
    return c && [...c.querySelectorAll('.fav')].map(t => t.title); })()`), 3000);
check(JSON.stringify(card) === JSON.stringify(NAMES.slice(7)), `"+5" opens the rest in a card: ${JSON.stringify(card)}`);
await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
await until(() => sb.eval(`!document.querySelector('.ctx.fav-card')`), 3000);

// Removed one by one, from the last.
async function removeLast() {
  const n = await sb.eval(`document.querySelectorAll('#favs .fav[data-index]').length + (document.querySelector('#favs .fav-more') ? 1 : 0)`);
  const title = await sb.eval(`(() => { const all = [...document.querySelectorAll('#favs .fav[data-index]')];
      const t = all.sort((a, b) => b.dataset.index - a.dataset.index)[0];
      const r = t.getBoundingClientRect();
      t.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5}));
      return t.title; })()`);
  await sleep(150);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith('Remove'))?.click(), 1`);
  return until(async () => { const v = await layout(); return v.rows.flat().every(t => t.t !== title) ? v : null; }, 4000);
}
const seen = [];
for (let n = 11; n >= 1; n--) {
  const v = await removeLast();
  const want = counts(Math.min(n, 8));
  const got = v ? v.rows.map(r => r.length) : null;
  const ok = !!v && JSON.stringify(got) === JSON.stringify(want) && fills(v) && (n > 8) === v.rows.flat().some(t => t.t.startsWith('+'));
  seen.push(`${n}:${JSON.stringify(got)}${ok ? '' : '!'}`);
  if (!ok) break;
}
check(seen.every(s => !s.endsWith('!')) && seen.length === 11,
      `removed down to one, each count laid out as it should, filling the width (${seen.join(' ')})`);

// Back to six for the drag, added as a person adds one: the tab on screen
// navigated to each page, then its menu's "Add to favorites".
await until(async () => (await layout()).rows.flat().length === 1);
const tab = (await targets()).find(t => t.type === 'page' && t.url.startsWith(SITE));
for (const n of NAMES.slice(1, 6)) {
  const pc = cdp(tab.webSocketDebuggerUrl); await pc.ready;
  await pc.send('Page.navigate', {url: `${SITE}/fav-${n}`});
  await until(() => sb.eval(`[...document.querySelectorAll('.today-list .tab.active .t')].some(t => t.textContent.trim() === ${JSON.stringify('fav-' + n)})`), 4000);
  pc.close();
  await sb.eval(`(() => { const r = document.querySelector('.today-list .tab.active'); const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 5})); return 1; })()`);
  await sleep(150);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith('Add to favorites'))?.click(), 1`);
  await until(async () => (await layout()).rows.flat().length === NAMES.indexOf(n) + 1, 3000);
}
l = await layout();
check(JSON.stringify(l.rows.map(r => r.length)) === '[3,3]', `six favourites: three and three (${JSON.stringify(l.rows.map(r => r.map(t => t.t)))})`);

console.log('>> dragging a favourite into place');
const at = (r, i) => sb.eval(`(() => { const t = document.querySelectorAll('#favs .fav-row')[${r}].children[${i}].getBoundingClientRect();
    return {x: Math.round(t.left + t.width / 2), y: Math.round(t.top + t.height / 2)}; })()`);
const mouse = (type, p, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra});
const order = async () => (await layout()).rows.flat().map(t => t.t);
const before = await order();
{
  const from = await at(0, 0), to = await at(1, 1);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
  await mouse('mousePressed', from);
  for (let i = 1; i <= 8; i++) {
    await mouse('mouseMoved', {x: Math.round(from.x + (to.x - from.x) * i / 8), y: Math.round(from.y + (to.y - from.y) * i / 8)});
    await sleep(30);
  }
  await sleep(200);
  const mid = await layout();
  const held = mid.rows.flat().findIndex(t => t.held);
  const ghost = await sb.eval(`!!document.querySelector('.fav.drag-ghost')`);
  const shade = await sb.eval(`(() => { const h = document.querySelector('#favs .fav.held'), o = document.querySelector('#favs .fav:not(.held):not(.fav-more)');
      return h && {held: getComputedStyle(h).backgroundColor, tile: getComputedStyle(o).backgroundColor, icon: getComputedStyle(h).backgroundImage}; })()`);
  check(held === 4 && ghost, `dragged onto the fifth, its place moves there, the others making room, and it's lifted (${JSON.stringify(mid.rows.map(r => r.map(t => t.held ? '_' : t.t)))})`);
  check(shade && shade.held === shade.tile && shade.icon === 'none', `its place an empty tile in the tiles' own shade (${JSON.stringify(shade)})`);
  await mouse('mouseReleased', to);
  const after = await until(async () => { const o = await order(); return o[4] === before[0] ? o : null; }, 4000);
  check(!!after && !(await sb.eval(`!!document.querySelector('.fav.drag-ghost, #favs .fav.held')`)),
        `let go, it stays there (${JSON.stringify(after)})`);
  // The browser has it: the order survives a reload of the sidebar.
  await sb.eval('location.reload()');
  await sleep(2000);
  const kept = await until(async () => { const o = await order(); return o.length === 6 ? o : null; });
  check(JSON.stringify(kept) === JSON.stringify(after), `and the browser keeps the new order (${JSON.stringify(kept)})`);
}
{
  const now = await order();
  const from = await at(0, 0), to = await at(0, 2);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
  await mouse('mousePressed', from);
  for (let i = 1; i <= 6; i++) {
    await mouse('mouseMoved', {x: Math.round(from.x + (to.x - from.x) * i / 6), y: from.y});
    await sleep(30);
  }
  await sleep(150);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await sb.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  }
  await mouse('mouseReleased', to);
  await sleep(400);
  check(JSON.stringify(await order()) === JSON.stringify(now), 'Esc mid-drag puts it back');
}

console.log('>> three players, a short window');
// As verify-media-player plays them: each opened in front and started with a
// user gesture, then back to the first tab, so all three play elsewhere.
for (const n of ['Tone A', 'Tone B', 'Tone C']) {
  const t = (await br.send('Target.createTarget', {url: `${SITE}/tone/${encodeURIComponent(n)}`})).result?.targetId;
  const pc = await until(async () => { const x = (await targets()).find(y => y.id === t); return x && cdp(x.webSocketDebuggerUrl); });
  await pc.ready;
  await until(() => pc.eval(`document.readyState === 'complete' && typeof go === 'function'`));
  check(await pc.eval('go()', true) === 'playing', `${n} plays`);
  pc.close();
}
await br.send('Target.activateTarget', {targetId: tab.id});
const players = () => sb.eval(`(() => { const p = document.getElementById('players'), f = document.getElementById('pl-fold');
    const strips = [...p.querySelectorAll('.player')].filter(s => !s.hidden && getComputedStyle(s).display !== 'none');
    return {folded: p.classList.contains('folded'), fold: !f.hidden && f.textContent.trim(), strips: strips.length,
            rows: Math.floor(document.getElementById('lists').clientHeight / 40)}; })()`);
let pl = await until(async () => { const v = await players(); return v.fold || v.strips === 3 ? v : null; }, 8000);
if (pl && !pl.folded && pl.rows >= 5) {
  // Not short enough: Windows' window of the same size (LOAF-473) leaves the
  // list more room than Linux's headless one. Shorter, until under 5 rows.
  const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: tab.id})).result || {};
  const now = windowId && (await br.send('Browser.getWindowBounds', {windowId})).result?.bounds;
  const lists = await sb.eval(`document.getElementById('lists').clientHeight`);
  if (now) await br.send('Browser.setWindowBounds', {windowId, bounds: {height: now.height - (lists - 150)}});
  console.log(`   (a shorter window: ${now?.height} to ${now && now.height - (lists - 150)}, the list ${lists} px)`);
  pl = await until(async () => { const v = await players(); return v.fold ? v : null; }, 5000) || await players();
}
check(!!pl && pl.folded && /3 playing/.test(pl.fold) && pl.strips === 0,
      `in a short window, three players are one "3 playing" strip (${JSON.stringify(pl)})`);
{
  const f = await sb.eval(`(() => { const r = document.getElementById('pl-fold').getBoundingClientRect(); return {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)}; })()`);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...f});
  pl = await until(async () => { const v = await players(); return v.strips === 3 ? v : null; }, 3000);
  check(!!pl, `hovered, their three strips show above it (${JSON.stringify(pl || await players())})`);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
}
// A tall window: room for them all.
{
  // The window of the page tab: the sidebar's own target has none.
  const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: tab.id})).result || {};
  const set = windowId && await br.send('Browser.setWindowBounds', {windowId, bounds: {height: 1150}});
  if (!windowId || set?.error) console.log(`  (resizing the window: ${JSON.stringify(set?.error || 'no window')})`);
  pl = await until(async () => { const v = await players(); return !v.folded && v.strips === 3 ? v : null; }, 5000);
  check(!!pl && pl.rows >= 5, `in a tall window they stay three strips (${JSON.stringify(pl || await players())})`);
}

await quitCleanly(child, LOG, check, 'favourites and players', () => br.send('Browser.close'));

console.log('>> a drag held still, animations on');
{
  const profile2 = path.join(TMP, 'profile2'), log2 = path.join(TMP, 'chrome2.log');
  fs.mkdirSync(path.join(profile2, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile2, 'Default', 'Preferences'), JSON.stringify({
    loafer: {spaces: {folders_v2: true, next_id: 50,
      favorites: NAMES.slice(0, 6).map(n => ({url: `${SITE}/fav-${n}`, title: n})),
      spaces: [{id: 1, name: 'Home', emoji: '', color: '#1c314e', folders: [], pins: []}]}}}));
  const child2 = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-motion-scale=4', `--user-data-dir=${profile2}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1000,800', `${SITE}/start`,
  ], {stdio: ['ignore', fs.openSync(log2, 'w'), fs.openSync(log2, 'a')]});
  let exited2 = false;
  child2.on('exit', () => { exited2 = true; });
  process.on('exit', () => { if (!exited2) child2.kill('SIGKILL'); });
  await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  const br2 = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br2.ready;
  const t2 = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
  const s2 = cdp(t2.webSocketDebuggerUrl); await s2.ready;
  await until(() => s2.eval(`document.querySelectorAll('#favs .fav[data-index]').length === 6`));
  await sleep(800);
  const at2 = (r, i) => s2.eval(`(() => { const t = document.querySelectorAll('#favs .fav-row')[${r}].children[${i}].getBoundingClientRect();
      return {x: Math.round(t.left + t.width / 2), y: Math.round(t.top + t.height / 2)}; })()`);
  const m2 = (type, p) => s2.send('Input.dispatchMouseEvent', {type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1});
  const heldAt = () => s2.eval(`[...document.querySelectorAll('#favs .fav')].findIndex(t => t.classList.contains('held'))`);
  const from = await at2(0, 0), to = await at2(1, 1);
  await s2.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
  await m2('mousePressed', from);
  for (let i = 1; i <= 10; i++) {
    await m2('mouseMoved', {x: Math.round(from.x + (to.x - from.x) * i / 10), y: Math.round(from.y + (to.y - from.y) * i / 10)});
    await sleep(25);
  }
  // Held there, the pointer trembling a pixel as a hand's does: the place
  // must not change.
  const seen = [];
  const end = Date.now() + 1500;
  let k = 0;
  while (Date.now() < end) {
    await m2('mouseMoved', {x: to.x + (k++ % 2), y: to.y});
    seen.push(await heldAt());
    await sleep(20);
  }
  const changes = seen.slice(1).filter((v, i) => v !== seen[i]).length;
  check(seen.at(-1) === 4 && changes <= 1,
        `held over the fifth place, it settles there and stays (${changes} change(s) in ${seen.length} looks: ${[...new Set(seen)].join(',')})`);
  await m2('mouseReleased', to);
  await sleep(1200);
  s2.close();
  await quitCleanly(child2, log2, check, 'favourites, animated', () => br2.send('Browser.close'));
}
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failures ? `\n${failures} check(s) failed` : '\nall favourites and players checks passed');
process.exit(failures ? 1 : 0);
