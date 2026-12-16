#!/usr/bin/env node
// Platforms: linux win
// The sidebar's ⋯ menu, Loafer's own (LOAF-316), and the footer's + right-
// clicked (LOAF-171).
//
// Opened: four big buttons -- New window, New private window, Find, Print --
// then the zoom row and the rows New folder, This page, Your data, Tools,
// Settings, Help, Quit Loafer; no More… (Chromium's own menu) and no Profile.
// Keys shown are the live ones (Settings' Ctrl+,). The side menus open on
// hover and on →, ← and Escape go back to their row, and a row of the menu
// itself hovered puts one away. Zoom's + takes the page to 110% and its row
// says so, − back to 100%. The strip's Window opens a window and Private a
// private window, whose own menu leaves out New folder, History, Quick start
// and What's new. No Cast anywhere: Loafer builds without device discovery. The + right-clicked offers New space, New private
// window and New window; its click is still the new space's editor.
//
//   node scripts/verify-menu.mjs <chrome binary> <port>
//
// Its own browser, a page of its own on <port>+1.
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
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Menu page</title><p style="font:16px sans-serif">A page to zoom.</p>');
}).listen(PAGE_PORT, '127.0.0.1');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-menu-'));
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--disable-features=OptimizationHints,MediaRouter', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'p')}`,
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
await sleep(2000);

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const sidebars = async () => (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
const pageT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?http://127.0.0.1:${PAGE_PORT}/`, {method: 'PUT'})).json();
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;
await until(() => page.eval(`document.readyState === 'complete'`));
const firstSb = (await sidebars())[0];
const sb = cdp(firstSb.webSocketDebuggerUrl); await sb.ready;
const before = new Set((await sidebars()).map(t => t.id));

const openMenu = async s => {
  await s.eval(`document.querySelector('.ctx') ? 1 : (document.querySelector('#menu').click(), 1)`);
  return until(() => s.eval(`!!document.querySelector('.ctx .ctx-sbtn')`), 5000);
};
const closeMenu = s => s.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
const state = s => s.eval(`(() => ({
    strip: [...document.querySelectorAll('.ctx:not(.ctx-side) .ctx-sbtn')].map(b => b.getAttribute('aria-label')),
    zoom: document.querySelector('.ctx .ctx-zoom-value')?.textContent || '',
    rows: [...document.querySelectorAll('.ctx:not(.ctx-side) .ctx-item')].map(b => b.textContent),
    side: [...document.querySelectorAll('.ctx-side .ctx-item')].map(b => b.textContent),
    keys: Object.fromEntries([...document.querySelectorAll('.ctx .ctx-item[data-key]')].map(b => [b.textContent, b.dataset.key])),
    titles: [...document.querySelectorAll('.ctx .ctx-sbtn')].map(b => b.title),
    focused: document.activeElement?.textContent || '' }))()`);
// A pointer moving onto the row, for real: a side menu opens only once it has
// moved (not under one resting where the menu appeared), and only a move to
// somewhere new counts (LOAF-329).
const mouseTo = (s, at) => s.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: at.x, y: at.y});
async function hover(s, label, nudge = 0) {
  const at = await s.eval(`(() => { const b = [...document.querySelectorAll('.ctx:not(.ctx-side) .ctx-item')].find(b => b.textContent === ${JSON.stringify(label)});
      const r = b?.getBoundingClientRect(); return r && {x: Math.round(r.left + r.width / 2) + ${nudge}, y: Math.round(r.top + r.height / 2)}; })()`);
  if (at) await mouseTo(s, at);
  return 1;
}

console.log('>> 1. the menu');
{
  check(!!await openMenu(sb), '⋯ opens it');
  const st = await until(async () => { const v = await state(sb); return v.zoom.endsWith('%') && v; });
  check(JSON.stringify(st?.strip) === '["New window","New private window","Find","Print"]',
        `four big buttons on top: ${JSON.stringify(st?.strip)}`);
  check(JSON.stringify(st?.rows) === '["New folder","This page","Your data","Tools","Settings","Help","Quit Loafer"]',
        `then its rows: ${JSON.stringify(st?.rows)}`);
  check(!!st && !st.rows.includes('More…') && !st.rows.includes('Profile'), 'no More… (Chromium\'s menu) and no Profile');
  check(st?.keys['Settings'] === 'Ctrl+,' && /Ctrl\+Shift\+N/.test(st?.titles[1] || ''),
        `keys shown live: Settings ${st?.keys['Settings']}, ${st?.titles[1]}`);
  check(st?.zoom === '100%', `the zoom row has the page's zoom (${st?.zoom})`);
  // Over the top strip's window-drag area, the menu takes it away: the browser
  // reads the regions in document order, drag adding and no-drag subtracting,
  // and a press left in a drag region moves the window -- parts of the big
  // buttons were dead in a real window. DevTools' clicks skip that hit test,
  // so this reads the regions themselves.
  const drag = await sb.eval(`(() => { const m = document.querySelector('.ctx'), t = document.querySelector('.topbar');
      const a = m.getBoundingClientRect(), b = t.getBoundingClientRect();
      return {menu: getComputedStyle(m).appRegion, bar: getComputedStyle(t).appRegion,
              over: a.top < b.bottom && a.bottom > b.top, after: !!(t.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING)}; })()`);
  check(drag?.bar === 'drag' && drag.over && drag.menu === 'no-drag' && drag.after,
        `the menu over the top strip's drag area is no-drag, after it (${JSON.stringify(drag)})`);
}

console.log('>> 2. side menus');
{
  // Hovered without the pointer having moved since the menu opened -- a
  // menu opened under a resting pointer -- nothing opens to the side.
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Tools').dispatchEvent(new MouseEvent('mouseenter')), 1`);
  await sleep(300);
  check(!(await state(sb)).side.length, 'a row under a pointer that hasn\'t moved opens no side menu');
  const plusAt = () => sb.eval(`Math.round(document.querySelector('#newspace').getBoundingClientRect().right)`);
  const plusBefore = await plusAt();
  // The pointer somewhere first, as a real one has been: a row's mouseenter
  // comes before the move that brings the pointer onto it, and this is the
  // first move the page sees.
  await mouseTo(sb, {x: 2, y: 2});
  await hover(sb, 'This page');
  const a = await until(async () => { const v = await state(sb); return v.side.length && v; });
  // The view grows for it over the page; the sidebar keeps its width, its +
  // where it was (it slid right with the view once).
  await sleep(500);
  const plusOpen = await plusAt();
  check(plusOpen === plusBefore, `the sidebar stays put while it's open (+ at ${plusOpen}, was ${plusBefore})`);
  check(JSON.stringify(a?.side) === '["Save page as…","Copy link"]', `This page, hovered, opens to the side: ${JSON.stringify(a?.side)}`);
  await hover(sb, 'Your data');
  const b = await until(async () => { const v = await state(sb); return v.side.includes('History') && v; });
  check(JSON.stringify(b?.side) === '["History","Bookmarks","Passwords","Clear browsing data…"]', `Your data's: ${JSON.stringify(b?.side)}`);
  await hover(sb, 'Settings');
  check(!!await until(async () => !(await state(sb)).side.length, 2000), 'a row of the menu itself, hovered, puts it away');
  // The keyboard: → into a side menu, ← back to its row.
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Help').focus(), 1`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})), 1`);
  // Focused once it shows (it waits, hidden, for the view to grow).
  const k = await until(async () => { const v = await state(sb); return v.side.length && v.focused === 'Quick start' && v; }, 3000) ||
            await state(sb);
  check(JSON.stringify(k?.side) === '["Quick start","What\'s new","About Loafer"]' && k.focused === 'Quick start',
        `→ on Help opens its side menu, focused (${JSON.stringify(k?.side)}, on ${k?.focused})`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true})), 1`);
  const l = await state(sb);
  check(!l.side.length && l.focused === 'Help' && l.rows.length, `← goes back to Help, the menu still open (${l.focused})`);
  // The pointer resting on a strip button while Help's side menu opens from
  // the keyboard (LOAF-329): the view widens for it, and Chromium sends a
  // made-up move to the same spot -- the button under it then took it for
  // the pointer arriving and put the side menu away as it opened.
  await sb.eval(`window.__at = null; document.addEventListener('pointermove', e => { window.__at = [e.screenX, e.screenY]; }, true), 1`);
  const sbtn = await sb.eval(`(() => { const r = document.querySelector('.ctx .ctx-sbtn').getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  await mouseTo(sb, sbtn);
  await sleep(150);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Help').focus(), 1`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})), 1`);
  await until(async () => (await state(sb)).side.length, 3000);
  await sleep(400);
  // The made-up move: where the pointer already was, then the button's
  // mouseenter, as Chromium sends them.
  await sb.eval(`(() => { const [sx, sy] = window.__at || [0, 0]; const b = document.querySelector('.ctx .ctx-sbtn');
      b.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, screenX: sx, screenY: sy}));
      b.dispatchEvent(new MouseEvent('mouseenter')); return 1; })()`);
  await sleep(200);
  check(JSON.stringify((await state(sb)).side) === '["Quick start","What\'s new","About Loafer"]',
        `a made-up move to where the pointer rests on the strip leaves Help's side menu open (${JSON.stringify((await state(sb)).side)})`);
  // Moved for real, a few pixels along the button: that's the pointer
  // arriving, and the side menu goes.
  await mouseTo(sb, {x: sbtn.x + 4, y: sbtn.y});
  await sb.eval(`document.querySelector('.ctx .ctx-sbtn').dispatchEvent(new MouseEvent('mouseenter')), 1`);
  check(!!await until(async () => !(await state(sb)).side.length, 2000), 'moved for real over the strip, the side menu goes');
}

console.log('>> 3. zoom');
{
  await sb.eval(`document.querySelectorAll('.ctx .ctx-zbtn')[1].click(), 1`);
  const z = await until(async () => { const v = await state(sb); return v.zoom === '110%' && v; }, 4000);
  const ratio = await until(async () => { const r = await page.eval('window.devicePixelRatio'); return r > 1.05 && r; }, 4000);
  check(!!z && !!ratio, `+ zooms the page to 110%, the row saying so (${(await state(sb)).zoom}, the page's ratio ${ratio})`);
  await sb.eval(`document.querySelectorAll('.ctx .ctx-zbtn')[0].click(), 1`);
  check(!!await until(async () => (await state(sb)).zoom === '100%', 4000), '− back to 100%, the menu still open');
  await closeMenu(sb);
  check(!!await until(() => sb.eval(`!document.querySelector('.ctx')`), 2000), 'Escape closes it');
}

console.log('>> 4. the strip: a window, a private window');
{
  await openMenu(sb);
  await sb.eval(`document.querySelectorAll('.ctx .ctx-sbtn')[0].click(), 1`);
  const win = await until(async () => (await sidebars()).find(t => !before.has(t.id)), 10000);
  check(!!win, 'Window opens a new window');
  if (win) before.add(win.id);
  await openMenu(sb);
  await sb.eval(`document.querySelectorAll('.ctx .ctx-sbtn')[1].click(), 1`);
  const privT = await until(async () => (await sidebars()).find(t => !before.has(t.id)), 10000);
  const priv = privT && cdp(privT.webSocketDebuggerUrl);
  if (priv) await priv.ready;
  const isPrivate = priv && await until(() => priv.eval(`document.body.classList.contains('private')`), 8000);
  check(!!isPrivate, 'Private opens a private window');
  if (priv) {
    // Its own menu: nothing that keeps or shows history, no folders.
    await priv.eval(`document.querySelector('.ctx') && document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
    await sleep(300);
    await openMenu(priv);
    const p = await until(async () => { const v = await state(priv); return v.rows.length && v; });
    check(JSON.stringify(p?.rows) === '["This page","Your data","Tools","Settings","Help","Quit Loafer"]', `a private window's menu leaves New folder out: ${JSON.stringify(p?.rows)}`);
    await mouseTo(priv, {x: 2, y: 2});  // somewhere first, as above
    // A fresh window's first moves over the menu don't always open the side
    // menu (one move onto the row; failed 1 run in 2 on 156's Release build,
    // the side menu never shown): moved a little within the row, as a hand
    // does, up to three times.
    let d = null;
    for (let i = 0; i < 3 && !d; i++) {
      await hover(priv, 'Your data', i * 3);
      d = await until(async () => { const v = await state(priv); return v.side.length && v; }, 3000);
    }
    check(!!d && !d.side.includes('History'), `its Your data has no History: ${JSON.stringify(d?.side)}`);
    await hover(priv, 'Help');
    const h = await until(async () => { const v = await state(priv); return v.side[0] !== d?.side[0] && v.side.length && v; });
    check(JSON.stringify(h?.side) === '["About Loafer"]', `its Help is About alone: ${JSON.stringify(h?.side)}`);
    await hover(priv, 'This page');
    const tp = await until(async () => { const v = await state(priv); return v.side.includes('Copy link') && v; });
    check(JSON.stringify(tp?.side) === '["Save page as…","Copy link"]', `its This page the same: ${JSON.stringify(tp?.side)}`);
    await closeMenu(priv);
    priv.close();
  }
}

console.log('>> 5. the footer\'s + right-clicked (LOAF-171)');
{
  await sb.eval(`(() => { const b = document.querySelector('#newspace'); const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4})); return 1; })()`);
  const plus = await until(async () => { const v = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`); return v?.length && v; }, 5000);
  check(JSON.stringify(plus) === '["New space","New private window","New window"]', `it offers ${JSON.stringify(plus)}`);
  // Its keys inside it, not cut off at its edge.
  const fits = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].every(b => b.scrollWidth <= b.clientWidth + 1)`);
  check(fits, 'its rows fit, keys and all');
  await closeMenu(sb);
  await sleep(300);
  await sb.eval(`document.querySelector('#newspace').click(), 1`);
  const sheet = await until(() => sb.eval(`document.body.classList.contains('sheet-open')`), 4000);
  check(!!sheet, 'its click is still the new space\'s editor');
  await sb.eval(`document.querySelector('#sheet-cancel, .sheet .cancel')?.click(), 1`);
}

page.close(); sb.close();
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await quitCleanly(child, LOG, check, 'menu', () => br.send('Browser.close'));
if (!process.env.KEEP_PROFILE) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} menu check(s) FAILED` : '\nall menu checks passed');
process.exit(failures ? 1 : 0);
