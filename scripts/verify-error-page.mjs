#!/usr/bin/env node
// The error page, Chromium's warning pages and the crashed page in Loafer's
// look (LOAF-304, LOAF-306).
//
// On a blue, a light yellow, a navy and a gradient space:
//  - "This site can't be reached" (a name that doesn't resolve): the browser
//    has put the space's colours on it (html.loafer-space); the page is the
//    space's shade (the gradient on a gradient space), its heading the space's
//    text, at least 3:1; the main button a solid pill in the text's colour;
//    the icon Lucide's file with a frown, a mask in the dim text colour.
//  - A certificate warning (a local HTTPS server with a self-signed
//    certificate): in the space's colours too, its icon shield-alert in red.
//  - loafer://connection-help: in the space's colours.
//  - A tab showing the error page, moved to another space through its menu
//    in the sidebar: the page takes the new space's colours without a reload
//    (LOAF-307); and the offline page's game sprites are recoloured, each
//    time it opens (LOAF-636).
//  - The offline page's game with the desktop in dark mode: Chromium's
//    dark-mode inversion of the game's canvas is off on a tinted page, so
//    the recoloured sprites aren't turned into their opposites.
// And a crashed tab (loafer://crash) is screenshotted from the window dump,
// with the knocked-out file, and on the gradient space it paints the
// gradient: green near the top of the page, purple near the bottom. Screenshots go to <outdir> when given.
//
//   node scripts/verify-error-page.mjs <chrome binary> <port> [outdir]
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng} from './lib/png.mjs';

const [BIN, portArg, OUT] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, TLS_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-error-page-'));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const rgba = s => {
  const n = (String(s).match(/[\d.]+/g) || []).map(Number);
  if (/^color\(srgb/.test(s)) return [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1];
  return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
};
const hexRgb = h => { h = String(h).trim().replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const near = (a, b, d = 6) => [0, 1, 2].every(i => Math.abs(a[i] - b[i]) <= d);

// A self-signed certificate for bad.test, so the warning is a real one.
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
  '-subj', '/CN=bad.test', '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))},
  (req, res) => { res.writeHead(200, {'content-type': 'text/html'}); res.end('<p>past the warning'); }).listen(TLS_PORT, '127.0.0.1');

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
// What a tinted page shows: its colours as the browser set them, and how they landed.
const READ = (iconSel) => `(() => {
  const d = document.documentElement;
  if (document.readyState !== 'complete' || !document.querySelector('h1')) return null;
  if (!d.classList.contains('loafer-space')) return {tinted: false};
  const v = n => getComputedStyle(d).getPropertyValue(n).trim();
  const h1 = document.querySelector('h1');
  const icon = document.querySelector(${JSON.stringify(iconSel)});
  const button = document.querySelector('#reload-button, #primary-button, .nav-wrapper button:not(.secondary-button)');
  const ic = icon && getComputedStyle(icon);
  return {tinted: true, page: v('--loafer-page'), text: v('--loafer-text'), warn: v('--loafer-warn-text'),
    gradient: v('--loafer-page-gradient'), mid: v('--loafer-page-mid'), bg: getComputedStyle(d).backgroundColor,
    image: getComputedStyle(d).backgroundImage.slice(0, 30), h1: h1 && getComputedStyle(h1).color,
    mask: ic ? (ic.webkitMaskImage || ic.maskImage || '').slice(0, 30) : 'no icon', iconColor: ic && ic.backgroundColor,
    button: button && getComputedStyle(button).backgroundColor, radius: button && getComputedStyle(button).borderTopLeftRadius};
})()`;

const SPACES = [
  {key: 'blue', color: '#5b8def'}, {key: 'yellow', color: '#f2d479'},
  {key: 'navy', color: '#1c314e'}, {key: 'gradient', color: '#3fae6a', color2: '#7b4fd6'},
];
let child = null;
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
for (const sp of SPACES) {
  console.log(`>> the ${sp.key} space`);
  const profile = fs.mkdtempSync(path.join(TMP, `p-${sp.key}-`));
  const dump = fs.mkdtempSync(path.join(TMP, `d-${sp.key}-`));
  fs.mkdirSync(path.join(profile, 'Default'));
  const space = {id: 1, name: 'Home', emoji: '', color: sp.color, text: 'auto', folders: [], pins: []};
  if (sp.color2) space.color2 = sp.color2;
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 2, spaces: [space]}}}));
  const log = path.join(TMP, `chrome-${sp.key}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1200,800', `--ozone-dump-file=${dump}`, '--disable-crash-reporter',
    '--host-resolver-rules=MAP bad.test 127.0.0.1, MAP * ~NOTFOUND',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
  await sleep(1500);
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  const shot = async name => {
    if (!OUT) return;
    fs.mkdirSync(path.join(OUT, sp.key), {recursive: true});
    const s = await c.send('Page.captureScreenshot', {format: 'jpeg', quality: 75});
    if (s.result) fs.writeFileSync(path.join(OUT, sp.key, `${name}.jpg`), Buffer.from(s.result.data, 'base64'));
  };
  const page = async (url, iconSel) => {
    // Through a blank page, so what's read is the new page, not the last.
    await c.send('Page.navigate', {url: 'about:blank'});
    await until(() => c.eval(`location.href === 'about:blank' && document.readyState === 'complete'`));
    await c.send('Page.navigate', {url});
    return until(async () => { const r = await c.eval(READ(iconSel)); return r && r.tinted ? r : null; }, 8000);
  };

  // "This site can't be reached".
  let r = await page('http://nowhere.test/', '.icon-generic');
  check(!!r, `the error page has the space's colours on it${r ? '' : ' (no loafer-space class)'}`);
  if (r) {
    const pg = hexRgb(sp.color2 ? r.mid || r.page : r.page), text = hexRgb(r.text);
    if (sp.color2) check(/gradient/.test(r.image) || /gradient/.test(r.gradient), `the error page paints the gradient (${r.image})`);
    else check(near(rgba(r.bg), hexRgb(r.page)), `the error page is the space's shade (${r.bg}, want ${r.page})`);
    check(near(rgba(r.h1), text) && contrast(text, pg) >= 3, `its heading is the space's text, ${contrast(text, pg).toFixed(1)}:1 (${r.h1})`);
    check(/svg/.test(r.mask), `its icon is Lucide's file with a frown (mask ${r.mask})`);
    check(!!r.button && near(rgba(r.button), text) && parseFloat(r.radius) > 12, `its main button is a solid pill in the text's colour (${r.button}, ${r.radius})`);
    await shot('error-page');
  }
  // A certificate warning.
  r = await page(`https://bad.test:${TLS_PORT}/`, '.icon');
  check(!!r, `a certificate warning has the space's colours on it${r ? '' : ' (no loafer-space class)'}`);
  if (r) {
    check(/svg/.test(r.mask) && near(rgba(r.iconColor), hexRgb(r.warn)), `its icon is shield-alert in red (${r.mask}, ${r.iconColor}, want ${r.warn})`);
    await shot('ssl-warning');
  }
  // The connection help page.
  r = await page('chrome://connection-help/', '.icon');
  check(!!r, `loafer://connection-help has the space's colours on it${r ? '' : ' (no loafer-space class)'}`);
  if (r) await shot('connection-help');
  // A crashed tab, from the window dump: last, as its renderer's crash is
  // in the log and the quit isn't checked.
  if (sp.key === 'gradient' && OUT) {
    await c.send('Page.navigate', {url: 'chrome://crash/'});
    await sleep(3500);
    const files = fs.readdirSync(dump).filter(n => n.endsWith('.png')).map(n => ({n, t: fs.statSync(path.join(dump, n)).mtimeMs})).sort((a, b) => b.t - a.t);
    if (files[0]) fs.copyFileSync(path.join(dump, files[0].n), path.join(OUT, sp.key, 'crashed.png'));
    check(!!files[0], 'a crashed tab was screenshotted');
    if (files[0]) {
      const img = decodePng(fs.readFileSync(path.join(dump, files[0].n)));
      const at = (x, y) => img.px(x, y);
      // The page's card is the window's right part: sampled well inside it.
      const x = Math.round(img.width * 0.75), top = at(x, 60), bottom = at(x, img.height - 60);
      check(top[1] > top[2] && bottom[2] > bottom[1],
            `the crashed page paints the gradient (top ${top}, bottom ${bottom})`);
    }
    c.close(); child.kill('SIGTERM'); child = null;
    continue;
  }
  c.close();
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready;
  await quitCleanly(child, log, check, sp.key, () => b.send('Browser.close'));
  child = null;
}
console.log('>> the colours follow the tab to another space, without a reload');
{
  const profile = fs.mkdtempSync(path.join(TMP, 'p-move-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 3, spaces: [
      {id: 1, name: 'Blue', emoji: '', color: '#5b8def', text: 'auto', folders: [], pins: []},
      {id: 2, name: 'Yellow', emoji: '', color: '#f2d479', text: 'auto', folders: [], pins: []}]}}}));
  const log = path.join(TMP, 'chrome-move.log');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1200,800', '--host-resolver-rules=MAP * ~NOTFOUND',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  await sleep(1500);
  // Opened on a blank page first: asked anything while a new tab's first load
  // is under way, a Dev build's page process stops at a DCHECK of Chromium's.
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  await c.send('Page.navigate', {url: 'http://nowhere.test/'});
  const before = await until(async () => { const r = await c.eval(READ('.icon-generic')); return r && r.tinted ? r : null; });
  // Recoloured: the original kept beside another picture. (Both are data:
  // URLs, so looking at the picture's address alone proves nothing.)
  const SPRITE = `(() => { const i = document.querySelector('#offline-resources-1x');
      return !i ? 'no sheet' : !i.dataset.loaferOriginal ? 'untouched' : i.src === i.dataset.loaferOriginal ? 'the original' : 'recoloured'; })()`;
  const sprite = await until(async () => await c.eval(SPRITE) === 'recoloured', 4000) ? 'recoloured' : await c.eval(SPRITE);
  check(sprite === 'recoloured', `the game's sprite sheet is recoloured (${sprite})`);
  const sb = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  const s = cdp(sb.webSocketDebuggerUrl); await s.ready;
  // The error tab's menu in the sidebar: Move to space > Yellow; then Yellow.
  const moved = await until(() => s.eval(`(() => {
    const row = [...document.querySelectorAll('.tab')].find(r => /nowhere/.test(r.textContent));
    if (!row) return false;
    row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 50, clientY: 50}));
    const item = document.querySelector('.ctx-space');
    if (!item) return false;
    item.click();
    return true;
  })()`), 6000);
  check(!!moved, 'the tab moved to the yellow space through its menu');
  await sleep(600);
  await s.eval(`document.querySelector('.sp[data-space="2"]')?.click(), 1`);
  const after = await until(async () => {
    const r = await c.eval(READ('.icon-generic'));
    return r && r.tinted && before && r.page !== before.page ? r : null;
  }, 8000);
  const href = await c.eval('location.href');
  check(!!after && /^chrome-error/.test(href), `the error page took the yellow space's colours without a reload (${before?.page} to ${after?.page})`);
  s.close(); c.close();
  // The colours can come before the sheet is in the page (LOAF-636), in a new
  // tab most of all: time and again, in a tab of its own each time.
  {
    const got = await Promise.all(Array.from({length: 12}, async (_, i) => {
      await sleep(i * 250);
      const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {method: 'PUT'})).json();
      const n = cdp(t.webSocketDebuggerUrl); await n.ready;
      await n.send('Network.enable');
      await n.send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
      await n.send('Page.navigate', {url: 'http://example.com/'});
      await until(async () => await n.eval(SPRITE) === 'recoloured', 3000);
      const r = await n.eval(SPRITE);
      await n.send('Page.close'); n.close();
      return r;
    }));
    const wrong = got.filter(x => x !== 'recoloured');
    check(!wrong.length, `opened in ${got.length} new tabs, recoloured each time (${wrong.length ? `not ${wrong.length} times: ${[...new Set(wrong)].join(', ')}` : 'all'})`);
  }
  // The offline page, the desktop in dark mode.
  const o = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {method: 'PUT'})).json();
  const oc = cdp(o.webSocketDebuggerUrl); await oc.ready;
  await oc.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'dark'}]});
  await oc.send('Network.enable');
  await oc.send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await oc.send('Page.navigate', {url: 'http://example.com/'});
  const game = await until(() => oc.eval(`(() => { const c = document.querySelector('.runner-canvas');
    const i = document.querySelector('#offline-resources-1x');
    return c && document.documentElement.classList.contains('loafer-space') && i.dataset.loaferOriginal && i.src !== i.dataset.loaferOriginal
        ? getComputedStyle(c).filter : null; })()`), 8000);
  const seen = game ? '' : await oc.eval(`location.href + ' canvas:' + !!document.querySelector('.runner-canvas') + ' tinted:' + document.documentElement.classList.contains('loafer-space') + ' sprite:' + (document.querySelector('#offline-resources-1x')?.src || '').slice(0, 15)`);
  check(game === 'none', `with a dark desktop the game's canvas isn't inverted (filter ${game}${seen ? '; ' + seen : ''})`);
  // Its waiting frame, before space is pressed: drawn again from the
  // recoloured sheet -- no pixel of the original grey or its white outline.
  const frame = await until(() => oc.eval(`(() => {
    const c = document.querySelector('.runner-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let drawn = 0, original = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      drawn++;
      const grey = d[i] === d[i + 1] && d[i + 1] === d[i + 2] && (d[i] === 83 || d[i] > 240);
      if (grey) original++;
    }
    return drawn && !original ? {drawn, original} : null;
  })()`), 6000);
  check(!!frame, `the game's waiting frame is drawn from the recoloured sheet (${frame ? frame.drawn + ' pixels, none of the original grey' : 'original pixels found'})`);
  oc.close();
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready;
  await quitCleanly(child, log, check, 'move', () => b.send('Browser.close'));
  child = null;
}

console.log(failures ? `\n${failures} error-page check(s) FAILED` : '\nall error-page checks passed');
process.exit(failures ? 1 : 0);
