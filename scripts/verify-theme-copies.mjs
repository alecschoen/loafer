#!/usr/bin/env node
// Platforms: linux win
// A theme is its data and nothing else (LOAF-597): each theme Loafer comes with
// beside an exact copy of it under another name, as one made in Settings or
// added from a file is. Every element there is in the sidebar, the space's
// editor, the command bar and Settings has the same place, size, font, colours,
// lines, corners and shadow in both -- so nothing is drawn for a theme that the
// ones people make can't have.
//
//   node scripts/verify-theme-copies.mjs <chrome binary> <port>
//
// Two browsers of its own at once, on <port> and the next.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';
import {THEMES} from './lib/themes.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); }
  return null;
}
const linux = !/loafer-vm\.mjs$|\.exe$/.test(BIN);

const REAL = THEMES.filter(t => t.id !== 'loafer');
const COPIES = REAL.map(t => ({...structuredClone(t), id: `copy-${t.id}`, looks: t.looks.map(l => ({...l, id: `copy-${l.id}`}))}));
const LOOKS = REAL.flatMap(t => t.looks.map(l => ({theme: t.id, look: l.id, name: `${t.name}, ${l.name}`})));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-copies-'));
const children = [];
process.on('exit', () => { for (const c of children) if (c.exitCode === null) c.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

// Everything drawn on a page: what it is, where, and how. A theme's own names
// are left out of it: classes that carry one, and texts that say it.
const DRAWN = `(() => {
  const P = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontSizeAdjust', 'letterSpacing', 'lineHeight', 'color', 'backgroundColor', 'backgroundImage', 'backgroundSize',
             'borderTopWidth', 'borderBottomWidth', 'borderTopColor', 'borderTopLeftRadius', 'boxShadow', 'strokeWidth', 'opacity', 'textTransform', 'gap', 'padding', 'margin', 'fontVariantLigatures'];
  const named = e => e.tagName.toLowerCase() + (e.id && !/copy-|\\d|^theme-/.test(e.id) ? '#' + e.id : '') + [...e.classList].filter(c => !/^wears-|copy/.test(c)).slice(0, 3).map(c => '.' + c).join('');
  const out = [];
  for (const e of document.querySelectorAll('html, body, body *')) {
    if (e.closest('svg') && e.tagName !== 'svg' || e.closest('.theme-choice, .theme-maker')) continue;
    const r = e.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    for (const pseudo of ['', '::before', '::after']) {
      const s = getComputedStyle(e, pseudo || null);
      if (pseudo && s.content === 'none') continue;
      out.push([named(e) + pseudo, [...P.map(p => p + ' ' + s[p]), ...(pseudo ? [] : ['at ' + [r.left, r.top, r.width, r.height].map(v => Math.round(v * 2) / 2).join(' ')])]]);
    }
  }
  return out; })()`;

async function browser(kind, port) {
  const profile = path.join(TMP, kind), log = path.join(TMP, `${kind}.log`), as = kind === 'copy' ? 'copy-' : '';
  const pin = (id, title) => ({id, url: `https://${title.toLowerCase()}.invalid/`, title, folder: 0, pos: id % 10});
  const spaces = LOOKS.map(({theme, look}, i) => ({id: i + 1, name: 'Studio', emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', theme: as + theme, look: as + look,
    ...(look === 'oxford-gold' && !as ? {oxford_gold: true} : {}), folders: [{id: 500 + i, name: 'Reading', parent: 0, pos: 2}], pins: [pin(10 * (i + 1), 'Tickets'), pin(10 * (i + 1) + 1, 'Wiki')]}));
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 900, spaces, favorites: ['Mail', 'Maps', 'Notes'].map(title => ({url: `https://${title.toLowerCase()}.invalid/`, title}))}}}));
  const child = spawn(BIN, [
    ...(linux ? ['--ozone-platform=headless'] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check',
    // One of the two lies over the other on Windows, which then stops drawing
    // the one underneath and passing it keys.
    '--disable-backgrounding-occluded-windows',
    '--window-size=1400,900', `--loafer-themes=${JSON.stringify(COPIES)}`, 'data:text/html,<title>Page</title>',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  children.push(child);
  const list = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json());
  const attach = async test => {
    const t = await until(async () => (await list()).find(test), 15000);
    if (!t) return null;
    const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c;
  };
  const version = await until(async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).json(), 30000);
  if (!version) { check(false, `the browser with the ${kind} came up`); process.exit(1); }
  const br = cdp(version.webSocketDebuggerUrl); await br.ready;
  const sb = await attach(x => (x.url || '').startsWith('chrome://loafer-sidebar'));
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${LOOKS.length}`));
  let settings = null;
  // The same twice running: fonts in, nothing still being laid out -- and
  // nothing hovered. On Windows' real desktop the two windows lie over each
  // other and the VM's pointer rests on whichever is on top, a favourite
  // there drawn hovered in one browser and not the other (1.1.0's Release
  // checks). So the page's pointer is moved off it before every read (again
  // each time, as Windows sends a move of its own when windows come and go)
  // and a read only counts with nothing under it. Headless Linux has no
  // pointer to move.
  const settled = async c => {
    let last = '';
    return until(async () => {
      if (!linux) {
        await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: -50, y: -50});
        if (!await c.eval(`!document.querySelector(':hover')`)) { last = ''; return null; }
      }
      await c.eval('document.fonts.ready.then(() => 1)');
      const now = await c.eval(DRAWN), text = JSON.stringify(now);
      if (now?.length && text === last) return now;
      last = text;
      return null;
    }, 6000);
  };
  const read = async i => {
    const got = {};
    await sb.eval(`document.querySelector('.sp[data-space="${i + 1}"]').click(), 1`);
    await until(() => sb.eval(`document.documentElement.classList.contains('wears-${as}${LOOKS[i].look}')`));
    got['the sidebar'] = await settled(sb);
    await sb.eval(`document.querySelector('#space-head').click(), 1`);
    await until(() => sb.eval(`!document.querySelector('#space-sheet').hidden`));
    got['its editor'] = await settled(sb);
    await sb.eval(`document.querySelector('#sheet-cancel').click(), 1`);
    await until(() => sb.eval(`document.querySelector('#space-sheet').hidden`));
    await sb.eval(`document.querySelector('#urlopen').click(), 1`);
    const bar = await attach(x => (x.url || '').startsWith('chrome://loafer-commandbar') && !x.url.includes('?'));
    await until(() => bar.eval(`document.documentElement.classList.contains('wears-${as}${LOOKS[i].look}')`));
    await bar.eval(`(() => { const i = document.querySelector('#input'); i.value = 'w'; i.dispatchEvent(new InputEvent('input', {bubbles: true})); })()`);
    await until(() => bar.eval(`document.querySelectorAll('#results .match').length > 1`), 5000);
    got['the command bar'] = await settled(bar);
    await bar.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
    bar.close();
    if (!settings) {
      settings = await openSettingsWindow(port, {group: 'look'});
      await settings.send('Emulation.setDeviceMetricsOverride', {width: 1072, height: 772, deviceScaleFactor: 1, mobile: false});
    }
    await until(() => settings.eval(`document.documentElement.classList.contains('wears-${as}${LOOKS[i].look}')`));
    got.Settings = await settled(settings);
    return got;
  };
  return {read, quit: () => quitCleanly(child, log, check, `the browser with the ${kind}`, () => br.send('Browser.close'))};
}

const PORT = +portArg;
const [own, copy] = await Promise.all([browser('theme', PORT), browser('copy', PORT + 1)]);
for (let i = 0; i < LOOKS.length; i++) {
  console.log(`>> ${LOOKS[i].name}`);
  // One after the other: on a real desktop, Windows', only one of the two
  // has the keyboard, and Settings opens by its key.
  const a = await own.read(i), b = await copy.read(i);
  for (const where of Object.keys(a)) {
    const x = a[where] || [], y = b[where] || [], off = [];
    x.forEach(([name, how], n) => {
      const other = y[n];
      if (!other || other[0] !== name) { off.push(`${name}, ${other ? `not ${other[0]}` : 'not there'}`); return; }
      how.forEach((v, k) => { if (v !== other[1][k]) off.push(`${name}: ${v}, not ${other[1][k]}`); });
    });
    const rows = x.filter(([name]) => /\.match\b/.test(name)).length;
    check(x.length > 15 && (where !== 'the command bar' || rows > 1) && x.length === y.length && !off.length,
          `${where}: ${x.length} things, the same in its copy${off.length || x.length !== y.length ? `, but ${y.length} there and ${off.length} different: ${off.slice(0, 4).join('; ').slice(0, 400)}` : ''}`);
  }
}
await Promise.all([own.quit(), copy.quit()]);
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
