#!/usr/bin/env node
// Platforms: linux win
// Oxford, the second theme (LOAF-589), for all of Loafer or for one space:
//
//   - a space of its own theme, in its dark look and its gold one: the
//     sidebar's colours, the names' face (DM Serif Display, Instrument Serif)
//     and Inter Tight for the rest, all loaded; "1 of 4" beside the name, the
//     spaces by name in the footer, letters for favourites and pinned sites
//     and a real icon on an open tab, a chosen row the look turned round, the
//     key at the address's end and site controls in its place when it's
//     pointed at or reached by keyboard; a pin's letter is that of the name it
//     was given (LOAF-649), kept while its tab is on another page, with an
//     arrow back to the pin's when it's pointed at (LOAF-648);
//   - the window as it is painted: the look's colour, and its line round the
//     page's card;
//   - a swipe between the two looks shows each space in its own;
//   - a space in Loafer's look beside them has none of it, and its own colour,
//     and gets it all back when the theme for everywhere goes back;
//   - Settings > Look and feel sets the theme for everywhere: a space with a
//     theme of its own keeps it, one without follows;
//   - the space's editor: Theme and Look, previewed as they're picked, put
//     back by Cancel, kept by Save, with the space's own colour, icon and text
//     untouched underneath;
//   - Settings, history and the command bar in the same look;
//   - a private window stays black, in Loafer's look, whatever the theme;
//   - all of it still there after a restart.
//
//   node scripts/verify-oxford.mjs <chrome binary> <port> [<dir for pictures>]
//
// Its own browser and profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex, rgb, diff} from './lib/png.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const DARK = {bg: '#0b0b0c', on: '#efe9dc', line: '#45413a'};
const GOLD = {bg: '#d8c194', on: '#17120a', line: '#8f7c55'};

// --- pages with an icon of their own ---------------------------------------
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/></svg>';
const server = http.createServer((q, s) => {
  const name = decodeURIComponent(q.url.slice(1));
  if (name === 'i.svg') { s.writeHead(200, {'content-type': 'image/svg+xml'}); s.end(ICON); return; }
  s.writeHead(200, {'content-type': 'text/html'});
  s.end(`<!doctype html><link rel="icon" href="/i.svg"><title>${name}</title><body style="background:#fff"><h1>${name}</h1>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const site = name => `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`;

// --- the browser -----------------------------------------------------------
const OWN = {color: '#5b8def', color2: '#ffe0b0', text: 'light'};
const pin = (id, name, folder = 0, pos = 0) => ({id, url: site(name), title: name, folder, pos});
const SPACES = [
  {id: 1, name: 'Personal', emoji: 'icon:house', ...OWN, theme: 'oxford',
   folders: [{id: 20, name: 'Reading', parent: 0, pos: 2}],
   pins: [pin(10, 'Wikipedia'), pin(11, 'GitHub', 0, 1), pin(12, 'arXiv', 20)]},
  {id: 2, name: 'Work', emoji: 'icon:briefcase', ...OWN, theme: 'oxford', oxford_gold: true, folders: [], pins: [{...pin(13, 'Tickets'), name: 'Bugs'}]},
  {id: 3, name: 'Studio', emoji: 'icon:palette', color: '#1e2b4a', color2: '', text: 'auto', folders: [], pins: [pin(14, 'Sketches')]},
  {id: 4, name: 'Travel', emoji: 'icon:plane', color: '#4fb286', color2: '', text: 'auto', theme: 'loafer', folders: [], pins: []},
];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-oxford-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dumps = path.join(TMP, 'dumps');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, spaces: SPACES,
  favorites: ['Wikipedia', 'GitHub', 'YouTube'].map(n => ({url: site(n), title: n}))}}}));
// The build's, not this machine's: Windows' runs in its VM.
const linux = !/loafer-vm\.mjs$|\.exe$/.test(BIN);
let child, br, sb;
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const page = async (test, ms = 10000) => {
  const t = await until(async () => (await targets()).find(test), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.target = t.id; return c;
};
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
async function start() {
  fs.rmSync(dumps, {recursive: true, force: true});
  fs.mkdirSync(dumps);
  child = spawn(BIN, [
    ...(linux ? ['--ozone-platform=headless', `--ozone-dump-file=${dumps}`] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', site('Slip-on shoe'),
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  sb = await page(x => (x.url || '').startsWith('chrome://loafer-sidebar'), 15000);
  if (!sb) { check(false, 'the sidebar page is there'); process.exit(1); }
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === 4`), 10000);
}
const go = async id => {
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`));
  await sleep(300);
};
// The window as painted: the largest picture the headless screen wrote.
async function frame() {
  await sb.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .01)', 1`);
  await sleep(300);
  await sb.eval(`document.body.style.backgroundColor = '', 1`);
  await sleep(700);
  return until(() => {
    const [f] = fs.readdirSync(dumps).filter(x => x.endsWith('.png'))
        .map(x => path.join(dumps, x)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    const img = decodePng(fs.readFileSync(f));
    img.file = f;
    return img.width >= 1000 && img;
  });
}
async function shot(name, c = null, size = null) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, {recursive: true});
  if (c) {
    // The Settings window isn't drawn on the headless screen unless told how
    // large it is.
    if (size) await c.send('Emulation.setDeviceMetricsOverride', {...size, deviceScaleFactor: 1, mobile: false});
    await sleep(300);
    const r = await c.send('Page.captureScreenshot', {format: 'png'});
    if (r?.result?.data) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    if (size) await c.send('Emulation.clearDeviceMetricsOverride');
  } else if (linux) {
    const img = await frame();
    if (img) fs.copyFileSync(img.file, path.join(SHOTS, `${name}.png`));
  }
}

// What the sidebar shows, as drawn.
const LOOKS = `(() => {
  const cs = (s, p = null) => { const e = document.querySelector(s); return e && getComputedStyle(e, p); };
  const shown = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).opacity !== '0'; };
  const root = document.documentElement;
  const v = n => getComputedStyle(root).getPropertyValue(n).trim().toLowerCase();
  const letter = (s) => { const c = cs(s, '::before'); return c && c.content !== 'none' ? c.content.replaceAll('"', '') : ''; };
  return {bg: v('--navy'), on: v('--text'),
    name: cs('.space-name').fontFamily.split(',')[0].replaceAll('"', ''), style: cs('.space-name').fontStyle, size: parseFloat(cs('.space-name').fontSize),
    text: cs('body').fontFamily.split(',')[0].replaceAll('"', ''),
    count: shown('.space-head .space-count') ? document.querySelector('.space-head .space-count').textContent : '',
    foot: [...document.querySelectorAll('footer .sp')].map(b => shown('footer .sp-name') ? b.querySelector('.sp-name').textContent : '#').join(' '),
    favs: [...document.querySelectorAll('.favs .fav')].map((f, i) => { const c = getComputedStyle(f, '::before'); return c.content === 'none' || c.content === 'normal' ? '#' : c.content.replaceAll('"', ''); }).join(''),
    favIcon: cs('.favs .fav')?.backgroundImage !== 'none',
    pin: letter('.pin-slot .ib > .fi:not(.home)').replace('normal', ''),
    pinIcon: (cs('.pin-slot .ib > .fi:not(.home)')?.backgroundImage ?? 'none') !== 'none',
    tabIcon: (cs('.today-list .tab .fi')?.backgroundImage ?? 'none') !== 'none',
    row: cs('.today-list .tab.active')?.backgroundColor, rowText: cs('.today-list .tab.active .t')?.color,
    key: shown('#address-key') ? document.querySelector('#address-key').textContent : '', controls: shown('#site-controls'),
    folder: shown('.folder .ficon .ox')};
})()`;
const css = h => `rgb(${rgb(h).join(', ')})`;

// --- 1 and 2: the two looks ------------------------------------------------
await start();
const only = {1: 'Personal', 2: 'Work'};
for (const [id, look, face, style, letters] of [[1, DARK, 'DM Serif Display', 'normal', 'W'], [2, GOLD, 'Instrument Serif', 'italic', 'B']]) {
  console.log(`>> ${only[id]}: Oxford's ${look === GOLD ? 'gold' : 'dark'} look`);
  await go(id);
  if (id === 2) {
    await br.send('Target.createTarget', {url: site('Patch schedule')});
    await until(() => sb.eval(`!!document.querySelector('.today-list .tab.active')`));
    await sleep(500);
  }
  // A tab's icon comes a moment after the tab, longer on a slow machine.
  await until(async () => (await sb.eval(LOOKS))?.tabIcon, 8000);
  const s = await sb.eval(LOOKS);
  check(s?.bg === look.bg && s.on === look.on, `its colours: ${s?.bg}, text ${s?.on}`);
  check(s.name === face && s.style === style && s.text === 'Inter Tight', `names in ${s.name} ${s.style} ${s.size}px, the rest in ${s.text}`);
  const loaded = await sb.eval(`document.fonts.ready.then(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')))`);
  check(loaded.includes(face) && loaded.includes('Inter Tight'), `both faces are Loafer's own files (${loaded.join(', ')})`);
  check(s.count === `${id} of 4` && s.foot === 'Personal Work Studio Travel', `"${s.count}" beside the name, the footer: ${s.foot}`);
  check(s.favs === 'WGY' && !s.favIcon, `favourites are letters: ${s.favs}`);
  check(s.pin === letters && !s.pinIcon, `a pinned site is a letter: ${s.pin}`);
  check(s.tabIcon, 'an open tab has its real icon');
  check(s.row === css(look.on) && s.rowText === css(look.bg), `the chosen row is the look turned round (${s.row}, text ${s.rowText})`);
  check(s.key === 'Ctrl L' && !s.controls, `the key is at the address's end ("${s.key}")`);
  if (id === 1) {
    check(s.folder, 'a folder has a chevron');
    await sb.eval(`document.querySelector('#urlopen').focus(), 1`);
    const f = await sb.eval(LOOKS);
    check(f.controls && !f.key, 'reached by the keyboard, site controls take the key\'s place');
    await sb.eval(`document.activeElement.blur(), 1`);
  }
  if (linux) {
    const img = await frame();
    const w = await sb.eval('innerWidth');
    const y = Math.round(img.height * 0.6);
    let edge = -1;
    for (let x = w - 4; x < w + 40; x++) if (diff(img.px(x, y), rgb(look.bg)) > 12) { edge = x; break; }
    check(diff(img.px(4, y), rgb(look.bg)) <= 2, `the window is painted in it (${hex(img.px(4, y))})`);
    check(edge > 0 && diff(img.px(edge, y), rgb(look.line)) <= 6 && diff(img.px(edge + 2, y), [255, 255, 255]) <= 2,
          `a line round the page: ${edge > 0 ? `${hex(img.px(edge, y))}, then the page ${hex(img.px(edge + 2, y))}` : 'none'}`);
  }
  await shot(id === 1 ? 'dark' : 'gold');
  await shot(id === 1 ? 'sidebar-dark' : 'sidebar-gold', sb);
}

// --- 3: Loafer's look beside them ------------------------------------------
console.log('>> Studio: Loafer\'s look, as before');
await go(3);
const plain = await sb.eval(LOOKS);
check(plain.bg === '#1e2b4a' && plain.name === 'Open Sans' && plain.text === 'Open Sans', `its own colour ${plain.bg}, in ${plain.name}`);
check(!plain.count && plain.foot === '# # # #' && !plain.key && plain.controls && !plain.folder && !/[A-Z]/.test(plain.favs) && plain.favIcon && plain.pinIcon,
      'icons, no letters, count, names or key');
await shot('loafer');

// --- 3a: a pin on another page ----------------------------------------------
console.log('>> a pin on another page keeps its letter');
await go(1);
{
  const ROW = `document.querySelector('.pinned-list .pin-slot')`;
  await sb.eval(`${ROW}.click(), 1`);
  const tab = await page(x => x.type === 'page' && x.url === site('Wikipedia'));
  // Its own page first: sent on while that still loads, the tab stays on it.
  await until(() => tab.eval(`document.readyState === 'complete' && document.title === 'Wikipedia'`));
  await tab?.eval(`location.href = ${JSON.stringify(site('Zebra'))}, 1`);
  check(!!await until(() => sb.eval(`${ROW}.classList.contains('wandered') && ${ROW}.querySelector('.t').textContent === 'Zebra'`)), 'its tab is on another page');
  const READ = `(() => { const r = ${ROW}, box = r.querySelector('.ib'), at = box.getBoundingClientRect();
      const [fav, home] = box.querySelectorAll('.fi'), arrow = box.querySelector('.ox'), cs = (e, p) => getComputedStyle(e, p);
      const seen = e => cs(e).display !== 'none' && cs(e).opacity === '1';
      const text = e => cs(e, '::before').content.replaceAll('"', '');
      return {letters: [fav, home].map(text).join(''), letter: seen(fav) || seen(home), icon: [fav, home].some(e => cs(e).backgroundImage !== 'none'),
              arrow: seen(arrow), title: r.querySelector('.t').textContent, x: at.left + at.width / 2, y: at.top + at.height / 2}; })()`;
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
  await sleep(200);
  const rest = await sb.eval(READ);
  check(rest.letters === 'WW' && rest.letter && !rest.arrow && !rest.icon, `still W, no icon and no arrow (${JSON.stringify(rest)})`);
  await shot('sidebar-wandered', sb);
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: rest.x, y: rest.y});
  await sleep(300);
  const over = await sb.eval(READ);
  check(over.arrow && !over.letter, `pointed at, an arrow in its place (${JSON.stringify(over)})`);
  await shot('sidebar-wandered-hover', sb);
  for (const type of ['mousePressed', 'mouseReleased']) await sb.send('Input.dispatchMouseEvent', {type, x: rest.x, y: rest.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  check(!!await until(async () => await tab.eval('location.href') === site('Wikipedia')), "clicked, back on the pin's page");
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
  await br.send('Target.closeTarget', {targetId: tab.target});
  tab.close();
  await sleep(500);
}

// --- 3b: both at once, during a swipe --------------------------------------
console.log('>> a swipe between the two looks');
const swipe = async (from, dir) => {
  await go(from);
  await sb.eval(`(() => { window.__g = null; const read = e => { const c = getComputedStyle(e); return [c.fontFamily.split(',')[0].replaceAll('"', ''), c.color].join(' '); };
    window.__o?.disconnect();
    window.__o = new MutationObserver(() => { const g = document.querySelector('.swipe-ghost'); if (!g || window.__g) return;
      const part = (root, s) => { const e = root.querySelector(s); return e ? read(e) : ''; };
      window.__g = {ghost: [part(g, '.space-name'), part(g, '.pin-slot .t')], count: g.querySelector('.space-count').getClientRects().length > 0,
                    page: [part(document, '#space-head .space-name')], cls: g.className}; });
    window.__o.observe(document.body, {childList: true, subtree: true}); })()`);
  const [x, y] = await sb.eval('[innerWidth / 2, innerHeight * .6]');
  for (let i = 0; i < 14; i++) { await sb.send('Input.dispatchMouseEvent', {type: 'mouseWheel', x, y, deltaX: dir * 25, deltaY: 0}); await sleep(16); }
  const g = await until(() => sb.eval('window.__g'), 3000);
  await sleep(1200);
  return g;
};
const spot = t => t && [t.ghost.join(' / '), t.page.join()].join(', beside ');
const toLoafer = await swipe(2, 1);
check(toLoafer && toLoafer.ghost.every(t => t === 'Open Sans rgb(255, 255, 255)') && !toLoafer.count && toLoafer.page[0].startsWith('Instrument Serif'),
      `Studio slides in in Loafer's look beside the gold one (${spot(toLoafer)})`);
const toOxford = await swipe(3, -1);
check(toOxford && toOxford.ghost[0] === `Instrument Serif ${css(GOLD.on)}` && toOxford.ghost[1] === `Inter Tight ${css(GOLD.on)}` && toOxford.count,
      `and Work in gold beside Loafer's (${spot(toOxford)})`);

// --- 4: everywhere ---------------------------------------------------------
console.log('>> the theme for everywhere, in Settings');
await go(3);
let settings = await openSettingsWindow(PORT, {group: 'look'});
const cards = await until(() => settings.eval(`(() => { const r = [...document.querySelectorAll('.themes .row')]; return r.length > 2 && r.map(x => x.getAttribute('aria-checked')).join(); })()`));
check(/^true(,false)+$/.test(cards), `Loafer is the one chosen (${cards})`);
await shot('settings-loafer', settings, {width: 1000, height: 760});
await settings.eval(`document.querySelector('#theme-oxford').click(), 1`);
const followed = await until(async () => { const s = await sb.eval(LOOKS); return s.bg === DARK.bg && s; }, 5000);
check(followed && followed.name === 'DM Serif Display' && followed.count === '3 of 4', 'a space without a theme of its own follows');
const there = await until(() => settings.eval(`(() => { const r = document.documentElement; const t = getComputedStyle(document.querySelector('.title'));
    return r.classList.contains('wears-oxford') && {bg: getComputedStyle(r).getPropertyValue('--navy').trim(), face: t.fontFamily.split(',')[0].replaceAll('"', ''),
      row: getComputedStyle(document.querySelector('.group.on')).backgroundColor, on: document.querySelector('#theme-oxford').getAttribute('aria-checked')}; })()`));
check(there && there.bg === DARK.bg && there.face === 'DM Serif Display' && there.row === css(DARK.on) && there.on === 'true',
      `and so does the Settings window (${there && [there.bg, there.face, there.row].join(', ')})`);
await sleep(300);
await shot('settings', settings, {width: 1000, height: 760});
await closeSettingsWindow(settings);
await go(4);
const kept = await sb.eval(LOOKS);
check(kept.bg === '#4fb286' && kept.text === 'Open Sans' && kept.foot === '# # # #', `one told to stay in Loafer's look does (${kept.bg}, ${kept.text})`);

// --- 5: the editor ---------------------------------------------------------
console.log('>> the space\'s editor');
await go(3);
await sb.eval(`document.querySelector('#space-head').click(), 1`);
const ed = `(() => { const q = s => document.querySelector(s); const seen = s => q(s).getClientRects().length > 0;
  return {theme: q('#sheet-theme .val').textContent, now: q('#sheet-theme .now').textContent, looks: seen('#sheet-looks'), colour: seen('#cfield'), icon: seen('#icon-picker'),
          on: q('#sheet-looks .on')?.dataset.look, bg: getComputedStyle(document.documentElement).getPropertyValue('--navy').trim().toLowerCase()}; })()`;
let e = await sb.eval(ed);
check(e.theme === 'Same as everywhere' && e.now === 'Oxford' && e.looks && !e.colour && !e.icon && e.on === 'oxford',
      `Theme says "${e.theme}", ${e.now}; its two looks are there, the colour and icon pickers aren't`);
await shot('editor', sb);
await sb.eval(`document.querySelector('[data-look="oxford-gold"]').click(), 1`);
await until(async () => (e = await sb.eval(ed)).bg === GOLD.bg);
check(e.bg === GOLD.bg && e.on === 'oxford-gold', `Gold shows at once (${e.bg})`);
const pick = async label => {
  await sb.eval(`document.querySelector('#sheet-theme').click(), 1`);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click(), 1`);
  await sleep(150);
  return sb.eval(ed);
};
e = await pick('Loafer');
check(e.bg === '#1e2b4a' && e.colour && e.icon && !e.looks, `Loafer brings its own colour and the pickers back (${e.bg})`);
await sb.eval(`document.querySelector('#sheet-cancel').click(), 1`);
await until(async () => (await sb.eval(LOOKS)).bg === DARK.bg);
check((await sb.eval(LOOKS)).bg === DARK.bg, 'Cancel puts back what it was');
await sb.eval(`document.querySelector('#space-head').click(), 1`);
await sb.eval(`document.querySelector('[data-look="oxford-gold"]').click(), 1`);
await sb.eval(`document.querySelector('#sheet-save').click(), 1`);
const saved = await until(async () => { const s = await sb.eval(LOOKS); return s.bg === GOLD.bg && await sb.eval(`document.querySelector('#space-sheet').hidden`) && s; });
check(!!saved, 'Save keeps it');

// --- 6: the other pages ----------------------------------------------------
console.log('>> the other pages');
await br.send('Target.createTarget', {url: 'chrome://loafer-history'});
const history = await page(x => (x.url || '').startsWith('chrome://loafer-history'));
const h = history && await until(() => history.eval(`document.documentElement.classList.contains('wears-oxford-gold') &&
    [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.querySelector('h1')).fontFamily.split(',')[0].replaceAll('"', '')].join(' ')`));
check(h === `${css(GOLD.bg)} Instrument Serif`, `history (${h})`);
if (history) { await sleep(300); await shot('history', history); await shot('history-window'); history.close(); }
await sb.eval(`document.querySelector('#urlopen').click(), 1`);
const bar = await page(x => (x.url || '').startsWith('chrome://loafer-commandbar'));
const b = bar && await until(() => bar.eval(`document.documentElement.classList.contains('wears-oxford-gold') &&
    [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('#input')).fontFamily.split(',')[0].replaceAll('"', '')].join(' ')`));
check(b === `${css(GOLD.bg)} Instrument Serif`, `the command bar (${b})`);
if (bar) {
  await bar.eval(`(() => { const i = document.querySelector('#input'); i.value = 'w'; i.dispatchEvent(new InputEvent('input', {bubbles: true})); })()`);
  await sleep(700);
  await bar.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40});
  await sleep(200);
  const chosen = await bar.eval(`(() => { const m = document.querySelector('.match.on'); return m && getComputedStyle(m).backgroundColor; })()`);
  check(chosen === css(GOLD.on), `its chosen row is turned round (${chosen})`);
  await shot('bar', bar);
  await bar.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  bar.close();
}

// --- 7: a private window ---------------------------------------------------
console.log('>> a private window');
const before = new Set((await targets()).map(x => x.id));
await sb.eval(`document.querySelector('#newspace').dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 200, clientY: 800})), 1`);
await until(() => sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.includes('private')); if (b) b.click(); return !!b; })()`));
const priv = await page(x => (x.url || '').startsWith('chrome://loafer-sidebar') && !before.has(x.id));
const p = priv && (await until(async () => { const s = await priv.eval(LOOKS); return s?.bg === '#000000' && await priv.eval(`document.body.classList.contains('private')`) && s; }) ||
                  await priv.eval(LOOKS));
check(p && p.bg === '#000000' && p.name === 'Open Sans', `stays black, in Loafer's look (${p && [p.bg, p.name].join(', ')})`);
priv?.close();

// --- 8: after a restart ----------------------------------------------------
console.log('>> after a restart');
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
const disk = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'))).loafer.spaces.spaces;
const first = disk.find(s => s.id === 1), studio = disk.find(s => s.id === 3), travel = disk.find(s => s.id === 4);
check(first.color === OWN.color && first.color2 === OWN.color2 && first.text === OWN.text && first.emoji === 'icon:house',
      'a space in Oxford still has its own colours, text and icon');
check(!studio.theme && studio.look === 'oxford-gold' && studio.oxford_gold === true && studio.color === '#1e2b4a' && travel.theme === 'loafer', 'what was chosen is saved');
await start();
await go(3);
const again = await sb.eval(LOOKS);
check(again.bg === GOLD.bg && again.count === '3 of 4', `Studio is gold again (${again.bg})`);
settings = await openSettingsWindow(PORT, {group: 'look'});
await until(() => settings.eval(`!!document.querySelector('#theme-loafer')`));
await settings.eval(`document.querySelector('#theme-loafer').click(), 1`);
const back = await until(async () => { const s = await sb.eval(LOOKS); return s.bg === '#1e2b4a' && s; });
const same = back && Object.keys(plain).filter(k => !['tabIcon', 'row', 'rowText'].includes(k) && back[k] !== plain[k]);
check(back && same.length === 0, `Loafer for everywhere again, and Studio is as it was${same?.length ? `: ${same.join(', ')} differ` : ''}`);
await closeSettingsWindow(settings);
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
