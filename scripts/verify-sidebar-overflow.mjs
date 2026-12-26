#!/usr/bin/env node
// Platforms: linux win
// A full sidebar (LOAF-355): the pins and Today scroll together in one
// scroller, nothing squashes and nothing spills.
//
//   - 20 pins and 25 tabs in a short window: every row keeps 38 px, and
//     only the scroller scrolls -- not the pinned list, not Today;
//   - the footer is the footer: the rows run on under it, cut off;
//   - the rows sit where the search bar does, the scrollbar out in the
//     sidebar's margin, its gutter kept;
//   - at the top, the rows fade out at the bottom edge only;
//   - scrolled to the end, the divider and New Tab stick at the top, in the
//     space's colour, over the rows; no fade under them;
//   - the space's head stays put;
//   - a tab switched to at the far end scrolls into view, clear of New Tab;
//   - dragging a pin to the bottom edge scrolls down, a tab to the top edge
//     (under New Tab) scrolls up;
//   - a space switched back to starts from its top, down to its tab on
//     screen, not where it was left.
//
//   node scripts/verify-sidebar-overflow.mjs <chrome binary> <port>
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

const server = http.createServer((req, res) => {
  const name = decodeURIComponent((req.url || '/').slice(1)) || 'page';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');
const SITE = `http://127.0.0.1:${PAGE_PORT}`;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-sidebar-overflow-'));
const PROFILE = path.join(TMP, 'profile');
const LOG = path.join(TMP, 'chrome.log');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
const pins = Array.from({length: 20}, (_, i) => ({id: 100 + i, url: `${SITE}/pin${i}`, title: '', name: `Pin ${i}`,
                                                   folder: 0, pos: i}));
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  loafer: {spaces: {
    folders_v2: true, next_id: 200, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#2fda85', folders: [], pins},
             {id: 2, name: 'Work', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));

const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1000,700', `${SITE}/Tab%200`,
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
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sbT) { check(false, 'the sidebar is up'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;

// 24 more tabs: 25 in Today.
const opened = [];
for (let i = 1; i < 25; i++) {
  opened.push((await br.send('Target.createTarget', {url: `${SITE}/Tab%20${i}`})).result?.targetId);
}
const TODAY = '.today-list > .tab:not(.drop-slot)';
check(await until(() => sb.eval(`document.querySelectorAll('${TODAY}').length === 25 &&
                                 document.querySelectorAll('.pinned-list > .pin-slot').length === 20`), 15000),
      'seeded: 20 pins, 25 tabs');
await sleep(500);

const geo = () => sb.eval(`(() => {
  const L = document.getElementById('lists'), lr = L.getBoundingClientRect();
  const box = el => { const r = el.getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height}; };
  const div = document.querySelector('.lists > .divider'), nt = document.querySelector('.lists .newtab');
  return {lists: box(L), scrollTop: L.scrollTop, max: L.scrollHeight - L.clientHeight, gutter: L.offsetWidth - L.clientWidth,
          stuck: L.classList.contains('stuck'), fadeTop: L.classList.contains('fade-top'), fadeBottom: L.classList.contains('fade-bottom'),
          divider: box(div), newtab: box(nt), head: box(document.getElementById('space-head')),
          search: box(document.getElementById('urlchip')), footer: box(document.querySelector('footer')),
          heights: [...L.querySelectorAll('.tab:not(.drop-slot), .folder, .newtab')].map(r => Math.round(r.getBoundingClientRect().height)),
          scrollers: [...document.querySelectorAll('.pinned-list, .today-list')].map(e => getComputedStyle(e).overflowY)};
})()`);
const setScroll = async top => { await sb.eval(`(() => { const L = document.getElementById('lists'); L.scrollTop = ${top}; L.dispatchEvent(new Event('scroll')); return 1; })()`); await sleep(150); };

await setScroll(0);
let g = await geo();
check(g.heights.length >= 46 && g.heights.every(h => h === 38),
      `every row keeps 38 px, none squashed (${[...new Set(g.heights)].join(', ')} px over ${g.heights.length} rows)`);
check(g.max > 0 && g.scrollers.every(o => o === 'visible'),
      `one scroller: the lists scroll together (${g.max} px to go), not the pinned list or Today on their own (${g.scrollers.join(', ')})`);
{
  const at = await sb.eval(`(() => { const f = document.querySelector('footer').getBoundingClientRect();
      const el = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
      return !!el?.closest('footer') && !el.closest('.lists'); })()`);
  check(at && g.lists.bottom <= g.footer.top, `the footer is the footer: the rows run on under it, cut off (lists end ${Math.round(g.lists.bottom)}, footer from ${Math.round(g.footer.top)})`);
}
{
  const row = await sb.eval(`(() => { const r = document.querySelector('.pinned-list > .pin-slot').getBoundingClientRect(); return {left: r.left, right: r.right}; })()`);
  check(Math.abs(row.left - g.search.left) < 1 && Math.abs(row.right - g.search.right) < 1 && g.gutter === 5,
        `the rows line up with the search bar, the 5 px scrollbar between them and the resize handle (row ${row.left}-${row.right}, bar ${g.search.left}-${g.search.right}, gutter ${g.gutter})`);
}
check(g.fadeBottom && !g.fadeTop && !g.stuck, 'at the top: the rows fade out at the bottom edge only');

const head0 = g.head.top;
await setScroll(100000);
g = await geo();
check(g.stuck && Math.abs(g.divider.top - g.lists.top) < 1 && Math.abs(g.newtab.top - (g.divider.bottom + 8)) < 1,
      `scrolled to the end: the divider sticks at the top, New Tab under it (lists ${Math.round(g.lists.top)}, divider ${Math.round(g.divider.top)}-${Math.round(g.divider.bottom)}, New Tab ${Math.round(g.newtab.top)})`);
{
  const look = await sb.eval(`(() => { const nt = document.querySelector('.lists .newtab'), r = nt.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {onTop: !!el?.closest('.newtab'), bg: getComputedStyle(document.querySelector('.lists > .divider')).backgroundColor,
              under: getComputedStyle(nt, '::before').backgroundColor}; })()`);
  const space = 'rgb(47, 218, 133)';
  check(look.onTop && look.bg === space && look.under === space,
        `stuck, they're in the space's colour over the rows (${JSON.stringify(look)})`);
}
check(!g.fadeTop && !g.fadeBottom, 'stuck at the end: no fade under them, none at the bottom');
check(g.head.top === head0, `the space's head stays put (${head0} -> ${g.head.top})`);

// The last tab, switched to with the list at its top. It opened last, so
// it's the one on screen already: another tab first.
const pageId = name => targets().then(l => l.find(t => t.type === 'page' && t.url.endsWith(`/${name}`)).id);
await br.send('Target.activateTarget', {targetId: await pageId('Tab%2010')});
await until(() => sb.eval(`[...document.querySelectorAll('${TODAY}')][10].classList.contains('active')`), 4000);
await setScroll(0);
await br.send('Target.activateTarget', {targetId: opened[opened.length - 1]});
{
  const shown = await until(() => sb.eval(`(() => { const L = document.getElementById('lists').getBoundingClientRect();
      const nt = document.querySelector('.lists .newtab').getBoundingClientRect();
      const r = document.querySelector('.today-list > .tab.active')?.getBoundingClientRect();
      return r && r.top >= nt.bottom - 1 && r.bottom <= L.bottom + 1 ? {top: r.top, bottom: r.bottom} : null; })()`), 4000);
  check(!!shown, `a tab switched to at the far end scrolls into view, clear of New Tab (${JSON.stringify(shown)})`);
}

// Dragging to the edges.
async function dragTo(fromSel, toY, ms = 900) {
  const from = await sb.eval(`(() => { const r = document.querySelector(${JSON.stringify(fromSel)}).getBoundingClientRect();
      return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
  await sb.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= 10; i++) {
    await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x, y: Math.round(from.y + (toY - from.y) * i / 10), button: 'left', buttons: 1});
    await sleep(30);
  }
  const before = await sb.eval(`document.getElementById('lists').scrollTop`);
  await sleep(ms);
  const after = await sb.eval(`document.getElementById('lists').scrollTop`);
  // Let go back where it started: nothing moves.
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from, button: 'left', buttons: 1});
  await sb.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await sb.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...from, button: 'left', buttons: 0, clickCount: 1});
  await sleep(300);
  return {before, after};
}
await setScroll(0);
g = await geo();
{
  // At the top only pins show: a pin, then.
  const PINS = `[...document.querySelectorAll('.pinned-list > .pin-slot')].map(r => r.querySelector('.t').textContent.trim()).join('|')`;
  const order = await sb.eval(PINS);
  const {before, after} = await dragTo('.pinned-list > .pin-slot', Math.round(g.lists.bottom - 6));
  check(after > before + 40, `a pin dragged to the bottom edge scrolls the list down (${before} -> ${after})`);
  check(await sb.eval(PINS) === order, 'cancelled: the pins as they were');
}
await setScroll(100000);
g = await geo();
{
  const last = `.today-list > .tab:not(.drop-slot):last-child`;
  const {before, after} = await dragTo(last, Math.round(g.newtab.bottom + 6));
  check(after < before - 40, `a tab dragged to the top edge, under New Tab, scrolls the list up (${before} -> ${after})`);
}

// Another space, and back: from its top, down only as far as the tab on
// screen -- the first tab, just past the pins -- not where it was left.
await br.send('Target.activateTarget', {targetId: await pageId('Tab%200')});
await until(() => sb.eval(`document.querySelector('${TODAY}').classList.contains('active')`), 4000);
await setScroll(100000);
const left = (await geo()).scrollTop;
await sb.eval(`document.querySelector('footer .sp[data-space="2"]').click(), 1`);
await until(() => sb.eval(`document.querySelectorAll('.pinned-list > .pin-slot').length === 0`), 4000);
await sb.eval(`document.querySelector('footer .sp[data-space="1"]').click(), 1`);
await until(() => sb.eval(`document.querySelectorAll('.pinned-list > .pin-slot').length === 20`), 4000);
await sleep(300);
g = await geo();
{
  const shown = await sb.eval(`(() => { const L = document.getElementById('lists').getBoundingClientRect();
      const r = document.querySelector('.today-list > .tab.active')?.getBoundingClientRect();
      return !!r && r.top >= L.top && r.bottom <= L.bottom + 1; })()`);
  check(g.scrollTop < left - 100 && shown,
        `a space switched back to starts from its top, down to its tab on screen (left at ${left}, back at ${g.scrollTop})`);
}

await quitCleanly(child, LOG, check, 'a full sidebar', () => br.send('Browser.close'));
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failures ? `\n${failures} check(s) failed` : '\nall sidebar overflow checks passed');
process.exit(failures ? 1 : 0);
