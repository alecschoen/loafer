#!/usr/bin/env node
// Platforms: linux win
// loafer://flags, version, system, apps, inspect, policy and
// linux-proxy-config in the space's colours (LOAF-303, from the page tour
// LOAF-285).
//
// They were Chromium's grey or white. Each now loads chrome://theme/colors.css
// (Loafer's page provider) with a small mapping of its own (gen-webui-colors.py).
// On a blue, a light yellow and a navy space, read over DevTools: the
// stylesheet is loaded; the page's background is the space's page shade (the
// provider's --color-sys-surface) and its text the space's
// (--color-sys-on-surface), text on page at least 3:1, the floor Loafer takes
// for space-coloured surfaces (LOAF-166). On a gradient space the page paints
// the gradient. And moved to another space, a page takes its colours without
// a reload, and waiting in another space keeps space colours (LOAF-303).
// Screenshots of each page go to <outdir> when given.
//
//   node scripts/verify-page-colors.mjs <chrome binary> <port> [outdir]
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg, OUT] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-page-colors-'));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const PAGES = ['flags', 'version', 'system', 'apps', 'inspect', 'policy', 'linux-proxy-config'];
const SPACES = [
  {key: 'blue', color: '#5b8def'},
  {key: 'yellow', color: '#f2d479'},
  {key: 'navy', color: '#1c314e'},
  {key: 'gradient', color: '#3fae6a', color2: '#7b4fd6'},
];
// rgb(), rgba() and color(srgb r g b / a), the last as color-mix gives it.
const rgba = s => {
  const n = (s.match(/[\d.]+/g) || []).map(Number);
  if (/^color\(srgb/.test(s)) return [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1];
  return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
};
const rgb = s => rgba(s).slice(0, 3);
// A translucent colour as it lands on |under|.
const over = (s, under) => { const [r, g, b, a] = rgba(s); return [r, g, b].map((v, i) => v * a + under[i] * (1 - a)); };
const hexRgb = h => { h = h.trim().replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const near = (a, b, d = 6) => a.length === 3 && b.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= d);

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({}), 20000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

let child = null;
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
for (const sp of SPACES) {
  console.log(`>> the ${sp.key} space`);
  const profile = fs.mkdtempSync(path.join(TMP, `p-${sp.key}-`));
  fs.mkdirSync(path.join(profile, 'Default'));
  const space = {id: 1, name: 'Home', emoji: '', color: sp.color, text: 'auto', folders: [], pins: []};
  if (sp.color2) space.color2 = sp.color2;
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 2, spaces: [space]}}}));
  const log = path.join(TMP, `chrome-${sp.key}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1400,900', '--host-resolver-rules=MAP * ~NOTFOUND',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
  await sleep(1500);
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  // linux-proxy-config is Linux's alone: Windows has no such page.
  const win = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
  for (const h of PAGES.filter(p => !(win && p === 'linux-proxy-config'))) {
    await c.send('Page.navigate', {url: `chrome://${h}/`});
    const got = await until(() => c.eval(`(() => {
      if (document.readyState !== 'complete') return null;
      const sheet = [...document.styleSheets].find(s => (s.href || '').includes('theme/colors.css'));
      if (!sheet) return null;
      const root = getComputedStyle(document.documentElement);
      const surface = root.getPropertyValue('--color-sys-surface'), on = root.getPropertyValue('--color-sys-on-surface');
      if (!surface) return null;
      // The text's colour where it's drawn: the deepest element with text in the first screen.
      let text = getComputedStyle(document.body).color;
      const walk = root => { for (const e of root.querySelectorAll('h1, h2, p, td, span, div')) {
        if (e.childElementCount === 0 && e.textContent.trim().length > 3) { const r = e.getBoundingClientRect(); if (r.top >= 0 && r.top < innerHeight && r.width > 0) { text = getComputedStyle(e).color; return true; } }
        if (e.shadowRoot && walk(e.shadowRoot)) return true; } return false; };
      walk(document);
      const body = getComputedStyle(document.body);
      // The page's background: <html>'s, or <body>'s where a page paints it there.
      const bg = root.backgroundColor !== 'rgba(0, 0, 0, 0)' ? root.backgroundColor : body.backgroundColor;
      const image = root.backgroundImage !== 'none' ? root.backgroundImage : body.backgroundImage;
      return {surface, on, bg, image: image.slice(0, 40), text};
    })()`), 10000);
    if (OUT && got) {
      fs.mkdirSync(path.join(OUT, sp.key), {recursive: true});
      const shot = await c.send('Page.captureScreenshot', {format: 'jpeg', quality: 70});
      if (shot.result) fs.writeFileSync(path.join(OUT, sp.key, `${h}.jpg`), Buffer.from(shot.result.data, 'base64'));
    }
    if (!got) { check(false, `${h}: colors.css loaded`); continue; }
    const surface = hexRgb(got.surface), on = hexRgb(got.on);
    if (sp.color2) {
      check(/linear-gradient/.test(got.image), `${h}: the page paints the gradient (${got.image})`);
    } else {
      check(near(rgb(got.bg), surface), `${h}: the page is the space's shade (${got.bg}, want ${got.surface.trim()})`);
    }
    const text = over(got.text, surface);
    check(contrast(text, surface) >= 3 && contrast(on, surface) >= 3,
          `${h}: its text reads on it (${got.text}, ${contrast(text, surface).toFixed(1)}:1)`);
  }
  c.close();
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready;
  await quitCleanly(child, log, check, sp.key, () => b.send('Browser.close'));
  child = null;
}
console.log('>> moved to another space, a page takes its colours without a reload');
{
  const profile = fs.mkdtempSync(path.join(TMP, 'p-move-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 4, spaces: [
      {id: 1, name: 'Blue', emoji: '', color: '#5b8def', text: 'auto', folders: [], pins: []},
      {id: 2, name: 'Cyan', emoji: '', color: '#0bd8d5', text: 'auto', folders: [], pins: []},
      {id: 3, name: 'Yellow', emoji: '', color: '#f2d479', text: 'auto', folders: [], pins: []}]}}}));
  // A tab's page is its space 7% towards black (PageColorProvider).
  const pageOf = {1: '#5b8def', 2: '#0bd8d5', 3: '#f2d479'};
  const shade = id => hexRgb(pageOf[id]).map(v => Math.round(v * 0.93));
  const log = path.join(TMP, 'chrome-move.log');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1400,900', '--host-resolver-rules=MAP * ~NOTFOUND',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  await sleep(1500);
  for (const h of ['flags', 'version']) {
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://${h}/`, {method: 'PUT'})).json();
    const c = cdp(t.webSocketDebuggerUrl); await c.ready;
    const surface = () => c.eval(`getComputedStyle(document.documentElement).getPropertyValue('--color-sys-surface').trim()`);
    const before = await until(surface, 8000);
    await c.eval('window.loaferNotReloaded = true, 1');
    const sb = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar'));
    const s = cdp(sb.webSocketDebuggerUrl); await s.ready;
    // Its menu in the sidebar: Move to space > the other one; then that space.
    const other = await s.eval(`document.querySelector('.sp.on')?.dataset.space === '1' ? '2' : '1'`);
    const moved = await until(() => s.eval(`(() => {
      const row = [...document.querySelectorAll('.tab')].find(r => /${h === 'flags' ? 'Experiments' : 'About Version'}/i.test(r.textContent));
      if (!row) return false;
      row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 50, clientY: 50}));
      const item = document.querySelector('.ctx-space');
      if (!item) return false;
      item.click();
      return true;
    })()`), 6000);
    // A person takes a moment before going to that space; by then the tab is
    // hidden and out of the window, which is what broke (LOAF-303).
    await until(() => c.eval(`document.visibilityState === 'hidden'`), 4000);
    await sleep(1500);
    // Yellow on screen meanwhile: the window's colours change with the page
    // out of it, and it asks for colors.css with no window of its own. It
    // took Chromium's own theme then -- dark teal on a dark desktop -- and on
    // a real screen kept it after its space came back (LOAF-303).
    await s.eval(`document.querySelector('.sp[data-space="3"]')?.click(), 1`);
    const away = await until(async () => { const v = await surface(); return v && v !== before ? v : null; }, 8000);
    check(!!away && near(hexRgb(away), shade(3), 3), `loafer://${h} waiting in another space has the window's space colours, not Chromium's (${away}, want ${shade(3).join(',')})`);
    await s.eval(`document.querySelector('.sp[data-space="${other}"]')?.click(), 1`);
    const after = await until(async () => { const v = await surface(); return v && v !== before && v !== away ? v : null; }, 8000);
    await sleep(1000);
    const settled = await surface();
    const kept = await c.eval('window.loaferNotReloaded === true');
    check(!!moved && !!after && kept, `loafer://${h} moved to another space takes its colours without a reload (${before} to ${after}${kept ? '' : ', reloaded'}${moved ? '' : ', not moved'})`);
    // Its new space's colours, as a reload there gives them -- not Chromium's
    // own dark theme, which a page asking while its tab wasn't yet in the
    // window got (LOAF-303).
    await c.send('Page.reload');
    await sleep(500);
    const fresh = await until(async () => (await c.eval('document.readyState')) === 'complete' && surface(), 8000);
    check(!!settled && settled === fresh, `loafer://${h}'s colours after the move are its new space's (${settled}, reloaded ${fresh})`);
    s.close(); c.close();
  }
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready;
  await quitCleanly(child, log, check, 'move', () => b.send('Browser.close'));
  child = null;
}

console.log(failures ? `\n${failures} page-colour check(s) FAILED` : '\nall page-colour checks passed');
process.exit(failures ? 1 : 0);
