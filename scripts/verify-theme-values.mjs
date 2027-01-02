#!/usr/bin/env node
// Platforms: linux win
// What a theme's data can say (LOAF-594), beyond what Brogue uses, and the
// three themes made of it, Slipper, Plimsoll and Clog:
//
//   - every look's colours can be read: its text, its quiet text on the
//     background, both ends of a fade, the pattern and under a hovered row,
//     and the text on its accent;
//   - each wears its own values: fonts, corners, lines, spacing, shadows,
//     capitals; everything fits the sidebar;
//   - a space sliding in is where it stays once it's there, between every two
//     themes, so nothing jumps;
//   - a theme without looks keeps each space's own colours, light text or
//     dark as the space says, in the sidebar and natively, with its line and
//     accent made from them (themes put on with --loafer-themes);
//   - the window's grid, dots, lines and fade are the pages' own: the hidden
//     sidebar's card and the window beside it are one pattern, at 100% and
//     at 145%;
//   - a theme that isn't registered, one being made, is drawn in a sample as
//     it would be if it were;
//   - Settings says so under the font choice while the theme for everywhere
//     has its own font, and only then.
//
//   node scripts/verify-theme-values.mjs <chrome binary> <port> [<dir for pictures>]
//
// Its own browser and profile, three times.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex, rgb, diff} from './lib/png.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {THEMES, themeById} from './lib/themes.mjs';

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
const pin = (id, name, folder = 0, pos = 0) => ({id, url: site(name), title: name, folder, pos});
const pins = n => ({folders: [{id: n + 5, name: 'Reading', parent: 0, pos: 2}],
                    pins: [pin(n, 'Wikipedia'), pin(n + 1, 'GitHub', 0, 1), pin(n + 2, 'arXiv', n + 5)]});
const LOAFER = {color: '#1e2b4a', color2: '', text: 'auto'};
// Two themes without looks, for what no built-in one has: dots, and a grid
// over a space's own fade.
const kit = (id, parts, values) => ({loafer_theme: 1, id, name: id, parts, values, looks: []});
const KIT = [
  kit('kit-dots', {names: 'large', chosen: 'accent', tiles: 'outlined', fields: 'box', rows: 'lined'},
      {font: 'inter', heading_font: 'fredoka', corners: 14, lines: 2, shadow: 50, shadow_kind: 'hard', spacing: 'tight', pattern: 'dots'}),
  // The widest line and the longest hard shadow (LOAF-665).
  kit('kit-hard', {chosen: 'accent', tiles: 'outlined', rows: 'lined'}, {lines: 4, shadow: 100, shadow_kind: 'hard'}),
  kit('kit-grid', {names: 'banner', chosen: 'bar', tiles: 'round'}, {lines: 3, caps: true, pattern: 'grid'}),
];
const NEW = ['pastel', 'notebook', 'poster'].map(themeById);
const SPACES = [
  {name: 'Studio', ...LOAFER, theme: 'loafer'},
  {name: 'Travel', ...LOAFER, theme: 'oxford'},
  {name: 'Ops', ...LOAFER, theme: 'terminal'},
  ...NEW.flatMap(theme => theme.looks.map(look => ({name: `${theme.name} ${look.name}`, ...LOAFER, theme: theme.id, look: look.id}))),
  {name: 'Own dark', color: '#1e6b4a', color2: '', text: 'auto', theme: 'kit-dots'},
  {name: 'Own hard', color: '#ffd400', color2: '', text: 'dark', theme: 'kit-hard'},
  {name: 'Own light', color: '#ffe9a8', color2: '#bfe3ff', text: 'auto', theme: 'kit-grid'},
  {name: 'Own forced', color: '#7a9be0', color2: '', text: 'dark', theme: 'kit-grid'},
].map((s, i) => ({id: i + 1, emoji: 'icon:house', ...s, ...pins(20 + i * 10)}));
const of = name => SPACES.find(s => s.name === name);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-values-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dumps = path.join(TMP, 'dumps');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 400, spaces: SPACES,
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
async function start(...more) {
  fs.rmSync(dumps, {recursive: true, force: true});
  fs.mkdirSync(dumps);
  child = spawn(BIN, [
    ...(linux ? ['--ozone-platform=headless', `--ozone-dump-file=${dumps}`] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', `--loafer-themes=${JSON.stringify(KIT)}`, ...more, site('Slip-on shoe'),
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  sb = await page(x => (x.url || '').startsWith('chrome://loafer-sidebar'), 15000);
  if (!sb) { check(false, 'the sidebar page is there'); process.exit(1); }
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${SPACES.length}`), 10000);
}
const go = async id => {
  const there = () => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`);
  // Twice if need be: the click that ends a drag is swallowed.
  for (let i = 0; i < 3 && !await there(); i++) {
    await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
    await until(there, 1000);
  }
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


const mixed = (a, b, t) => rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t));
const luma = c => { const [r, g, b] = c.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = luma(a), y = luma(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const css = h => `rgb(${rgb(h).join(', ')})`;
const MODULE = `import('chrome://resources/js/loafer_space_colors.js')`;

// --- 1: colours ------------------------------------------------------------
console.log('>> every look can be read');
for (const {id, looks, values, parts} of THEMES) {
  for (const look of looks) {
    const under = [look.bg, look.bg2, values.pattern === 'plain' ? '' : look.mark].filter(Boolean)
        .flatMap(c => [0, .06, .09].map(t => mixed(c, look.on, t)));
    const least = (c, on = under) => Math.min(...on.map(u => contrast(rgb(c), u)));
    // Oxford's gold was picked before this rule: its quiet text reads at 4.5
    // where it lies, not under the pointer as well.
    const quiet = least(look.dim, id === 'oxford' ? [rgb(look.bg)] : under);
    const onAccent = Math.max(contrast(rgb('#111111'), rgb(look.accent)), contrast([255, 255, 255], rgb(look.accent)), contrast([0, 0, 0], rgb(look.accent)));
    check(least(look.on) >= 4.5 && quiet >= 4.5 && (parts.chosen !== 'accent' || onAccent >= 4.5) && (luma(rgb(look.bg)) > .18) === look.dark_text,
          `${id}, ${look.name}: text ${least(look.on).toFixed(1)}, quiet text ${quiet.toFixed(1)}, on its accent ${onAccent.toFixed(1)}`);
  }
}

// --- 2: values -------------------------------------------------------------
const FACE = {'': 'Open Sans', nunito: 'Nunito', 'atkinson-next': 'Atkinson Hyperlegible Next', 'inter-tight': 'Inter Tight', inter: 'Inter',
              fredoka: 'Fredoka', caveat: 'Caveat', 'archivo-black': 'Archivo Black', 'dm-serif-display': 'DM Serif Display', 'instrument-serif': 'Instrument Serif'};
const ROW = {tight: 30, normal: 38, roomy: 45};
const READ = `(() => { const r = document.documentElement, q = s => document.querySelector(s), cs = getComputedStyle, v = n => cs(r).getPropertyValue(n).trim();
  const face = e => cs(e).fontFamily.split(',')[0].replaceAll('"', ''), on = q('.today-list .tab.active');
  const past = [...document.querySelectorAll('.urlchip, .favs .fav, #space-head, .lists .tab, .lists .folder, footer')].filter(e => e.getClientRects().length && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1)).map(e => e.className || e.tagName);
  return {text: face(q('.pin-slot .t')), name: face(q('.space-name')), row: q('.pin-slot').offsetHeight, round: parseFloat(cs(q('.urlchip')).borderTopLeftRadius), line: parseFloat(v('--loafer-line-width')),
    caps: cs(q('.space-name')).textTransform, shadow: on ? cs(on).boxShadow : '', chosen: on ? cs(on).backgroundColor : '', head: cs(q('#space-head')).backgroundColor,
    navy: v('--navy').toLowerCase(), ink: v('--text').toLowerCase(), theme: v('--theme'), rule: v('--line'), favs: Math.max(...[...document.querySelectorAll('.favs .fav')].map(e => e.getBoundingClientRect().right)), newtab: q('.newtab').getBoundingClientRect().right, hard: parseFloat(v('--loafer-hard')) || 0, accent: v('--theme-accent'), parts: r.dataset.parts, bg2: v('--grad2'),
    width: innerWidth, scroll: document.body.scrollWidth - innerWidth, past}; })()`;
// A page open in every space, so each has its chosen row.
await start();
console.log('>> each wears its own values');
await go(1);
const first = await sb.eval(`[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')).join()`);
check(first === 'Open Sans', `no theme's font is fetched before one is worn (${first})`);
for (const s of SPACES) {
  await go(s.id);
  await br.send('Target.createTarget', {url: site(s.name)});
  await until(() => sb.eval(`!!document.querySelector('.today-list .tab.active')`));
}
const landed = {}, accents = {};
const PLACES = root => `(() => { const r = ${root}, w = r === document ? 0 : r.getBoundingClientRect().left;
  return ['.space-head', '.space-name', '.pinned-list > .tab:first-child', '.pinned-list > .folder', '.divider', '.newtab', '.today-list > .tab:last-child'].map(s => {
    const e = r.querySelector((r === document && s !== '.space-head' && s !== '.space-name' ? '.lists ' : r === document && s[1] === 's' ? '#space-head' + (s === '.space-name' ? ' ' : '') : '') + (r === document && s === '.space-head' ? '' : s));
    if (!e) return s + ' none'; const b = e.getBoundingClientRect();
    return [s, ...[b.left - w, b.top, b.width, b.height].map(v => Math.round(v * 2) / 2)].join(' '); }); })()`;
for (const s of SPACES) {
  await go(s.id);
  await sb.eval('document.fonts.ready.then(() => 1)');
  landed[s.id] = await sb.eval(PLACES('document'));
  accents[s.id] = await sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--theme-accent').trim()`);
  const theme = [...THEMES, ...KIT].find(t => t.id === s.theme);
  if (['loafer', 'terminal'].includes(theme.id)) continue;
  const look = theme.looks.find(l => l.id === s.look) || theme.looks[0], v = theme.values, got = await sb.eval(READ);
  const bad = [];
  const is = (k, want) => { if (got[k] !== want) bad.push(`${k} ${got[k]}, not ${want}`); };
  is('text', FACE[v.font || '']); is('name', FACE[look?.heading_font || v.heading_font || v.font || '']);
  is('row', theme.parts.rows === 'lined' && (v.spacing || 'normal') === 'normal' ? 36 : ROW[v.spacing || 'normal']); is('line', v.lines ?? 1); is('caps', v.caps ? 'uppercase' : 'none');
  if (theme.parts.fields !== 'lined') { if (Math.abs(got.round - 1.1 * (v.corners ?? 10)) > .1) bad.push(`corners ${got.round}`); }
  if (look) { is('navy', look.bg2 ? hex(mixed(look.bg, look.bg2, .5)) : look.bg); is('ink', look.on); is('theme', look.id); is('accent', look.accent); }
  else { const dark = s.text === 'dark' || s.color2; is('ink', dark ? '#0e1621' : '#ffffff'); is('theme', `${theme.id}:${dark ? 'dark' : 'light'}`); if (!/^#[0-9a-f]{6}$/.test(got.accent)) bad.push(`accent ${got.accent}`); }
  if (theme.parts.names === 'banner' && got.head !== css(got.accent)) bad.push(`banner ${got.head}`);
  if (theme.parts.chosen === 'accent' && got.chosen !== css(got.accent)) bad.push(`chosen ${got.chosen}`);
  if (theme.parts.chosen === 'bar' && !got.shadow.includes('4px 0px 0px 0px inset')) bad.push(`bar ${got.shadow}`);
  if (v.shadow_kind === 'hard' && !got.shadow.includes(`${Math.round(v.shadow * .07)}px ${Math.round(v.shadow * .07)}px 0px 0px`)) bad.push(`shadow ${got.shadow}`);
  // A tile's shadow has its own room: it ends before the page (LOAF-665).
  if (v.shadow_kind === 'hard' && theme.parts.tiles === 'outlined') {
    const end = got.favs + (got.hard || Math.round(v.shadow * .07));
    console.log(`       ${s.name}'s last tile ends at ${got.favs}, its shadow at ${end}, of ${got.width}`);
    // The page's own line is the last of the sidebar's width.
    if (end > got.width - v.lines - 4) bad.push(`a tile's shadow to ${end}, against the page at ${got.width}`);
  }
  if (got.scroll > 0 || got.past.length) bad.push(`past the edge: ${got.past.join(', ')}`);
  check(!bad.length, `${s.name}: ${got.name} and ${got.text}, rows of ${got.row}, lines of ${got.line}${bad.length ? `; but ${bad.join('; ')}` : ''}`);
  await shot(look?.id || s.name.toLowerCase().replace(' ', '-'));
}
// Chromium's own pages, coloured natively from the window's key.
{
  const wrong = [];
  for (const s of SPACES.slice(3)) {
    await go(s.id);
    const ink = await sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--text').trim().toLowerCase()`);
    const made = await br.send('Target.createTarget', {url: 'chrome://history'});
    const c = await page(x => x.id === made?.result?.targetId);
    const native = await until(() => c.eval(`getComputedStyle(document.documentElement).getPropertyValue('--color-sys-on-surface').trim().toLowerCase()`));
    c.close(); await br.send('Target.closeTarget', {targetId: made?.result?.targetId});
    if ((native || '').slice(0, 7) !== ink) wrong.push(`${s.name}: ${native}, not ${ink}`);
  }
  check(!wrong.length, `Chromium's own pages have each one's text${wrong.length ? `, but ${wrong.join('; ')}` : ''}`);
}

// --- 3: nothing jumps ------------------------------------------------------
console.log('>> a space slides in where it stays');
// The same place, to a pixel; a name's own width to two and a half.
const near = (a = '', b = '') => {
  const x = a.split(' '), y = b.split(' ');
  return x.length === y.length && x.every((v, i) => v === y[i] || Math.abs(v - y[i]) <= (i === x.length - 2 ? 2.5 : 1));
};
for (let i = 2; i < SPACES.length - 1; i++) {
  const off = [];
  for (const [from, to, dir] of [[SPACES[i], SPACES[i + 1], 1], [SPACES[i + 1], SPACES[i], -1]]) {
    await go(from.id);
    const [w, y] = await sb.eval('[innerWidth, Math.round(innerHeight * .75)]');
    const x = Math.round(w * (dir > 0 ? .8 : .2)), far = -dir * Math.round(w * .45);
    const mouse = (type, x, buttons) => sb.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', buttons, clickCount: 1});
    await mouse('mousePressed', x, 1);
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', x + Math.round(far * k / 6), 1);
    await sleep(120);
    const there = await sb.eval(`document.querySelector('.swipe-ghost') ? ${PLACES(`document.querySelector('.swipe-ghost')`)} : []`);
    if (await sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--theme-accent').trim()`) !== accents[from.id]) {
      off.push(`${from.name}'s accent goes on the way to ${to.name}`);
    }
    await mouse('mouseReleased', x + far, 0);
    await until(() => sb.eval(`!document.querySelector('.swipe-ghost')`), 3000);
    const now = landed[to.id], moved = there.length ? now.filter((p, k) => !near(p, there[k])).map(p => `${there[now.indexOf(p)]} lands at ${p}`) : ['nothing slid'];
    if (moved.length) off.push(`to ${to.name}: ${moved.slice(0, 2).join('; ')}`);
  }
  check(!off.length, `${SPACES[i].name} and ${SPACES[i + 1].name}${off.length ? `, but ${off.join(' | ')}` : ''}`);
}

// --- 4: samples ------------------------------------------------------------
console.log('>> a theme being made, in a sample');
await go(1);
{
  const differ = await sb.eval(`${MODULE}.then(async m => {
    const draw = (theme, look) => { const e = document.createElement('div'); e.append(document.createElement('i')); document.body.append(e); m.dressSample(e, theme, look); return e; };
    const names = [...document.styleSheets, ...document.adoptedStyleSheets].flatMap(s => [...s.cssRules]).flatMap(r => r.style ? [...r.style] : []).filter(n => n.startsWith('--loafer-'));
    const read = e => { const cs = getComputedStyle(e); return Object.fromEntries([...new Set(names), '--text', '--line', '--theme-accent', '--loafer-chosen', 'background-image', 'background-color', 'background-size', 'font-variant-ligatures'].map(n => [n, cs.getPropertyValue(n).trim()])); };
    const out = [];
    for (const theme of m.THEMES.filter(t => t.id !== 'loafer')) for (const look of theme.looks.length ? theme.looks : [undefined]) {
      const copy = structuredClone(theme), i = theme.looks.indexOf(look);
      const a = draw(theme, look), b = draw(copy, copy.looks[i]), x = read(a), y = read(b);
      const parts = a.dataset.parts === b.dataset.parts, paint = getComputedStyle(b);
      if (paint.backgroundImage === 'none' && (theme.values.pattern !== 'plain' || look?.bg2) || paint.backgroundColor === 'rgba(0, 0, 0, 0)' && !look?.bg2) out.push([look?.id || theme.id, 'not painted: ' + paint.background]);
      out.push([look?.id || theme.id, ...Object.keys(x).filter(n => x[n] !== y[n]).map(n => n + ': ' + y[n] + ' not ' + x[n]), ...(parts ? [] : ['parts'])]);
      a.remove(); b.remove();
    }
    // One changed as it is made: dressed again, nothing of before is left.
    const t = structuredClone(m.THEMES.find(t => t.id === 'poster')), e = draw(t, t.looks[0]);
    t.values = {...t.values, shadow: 0, caps: false}; t.parts = {...t.parts, chosen: 'soft'}; m.dressSample(e, t, t.looks[0]);
    const cs = getComputedStyle(e); out.push(['again', ...(cs.getPropertyValue('--loafer-chosen-shadow') || e.dataset.parts.includes('caps') || e.style.getPropertyValue('--loafer-chosen') ? ['something is left'] : [])]); e.remove();
    return out; })`);
  const bad = differ?.filter(d => d.length > 1);
  check(differ?.length > 9 && !bad.length, `${differ?.length} drawn as their registered selves${bad?.length ? `, but ${bad.map(b => b.slice(0, 4).join(', ')).join(' | ')}` : ''}`);
}

// --- 5: Settings -----------------------------------------------------------
console.log('>> the font choice');
const settings = await openSettingsWindow(PORT, {group: 'look'});
const noted = async id => {
  await settings.eval(`document.querySelector('#theme-${id}').click(), 1`);
  await until(() => settings.eval(`document.querySelector('#theme-${id}').getAttribute('aria-checked') === 'true'`));
  await sleep(100);
  return settings.eval(`[...document.querySelectorAll('.note')].filter(e => e.getClientRects().length && /has its own font/.test(e.textContent)).map(e => e.textContent).join('|')`);
};
{
  const said = [await noted('notebook'), await noted('kit-grid'), await noted('loafer')];
  check(said[0] === 'Plimsoll has its own font. This choice shows with other themes.' && said[1] === '' && said[2] === '', `said with Plimsoll ("${said[0]}"), not in a theme without one, nor Loafer's`);
}
await closeSettingsWindow(settings);
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));

// --- 6: the window's paint and the pages' ----------------------------------
// With the sidebar hidden and out, as an empty window has it: its card paints
// the space itself, beside the window that does so natively.
if (linux) {
  const hidden = path.join(profile, 'Local State'), state = JSON.parse(fs.readFileSync(hidden));
  state.loafer = {...state.loafer, shell: {...state.loafer?.shell, sidebar_hidden: true}};
  fs.writeFileSync(hidden, JSON.stringify(state));
  for (const scale of [1, 1.45]) {
    console.log(`>> one paint, at ${scale * 100}%`);
    await start(`--force-device-scale-factor=${scale}`);
    for (const name of ['Slipper Candy', 'Plimsoll Paper', 'Plimsoll Kraft', 'Own dark', 'Own light']) {
      const s = of(name);
      await go(s.id);
      await sb.eval(`[...document.querySelectorAll('.today-list .tab .x')].forEach(b => b.click()), 1`);
      const out = await until(() => sb.eval(`document.documentElement.classList.contains('peek')`), 3000);
      const img = await frame();
      // What the page painted in the card, and what the window would have
      // there: the card is drawn natively behind the page too. The page's
      // paint is made see-through for a second picture.
      await sb.eval(`(() => { const c = new CSSStyleSheet(); c.replaceSync('html.peek body::before { background: none !important }'); window.__c = c; document.adoptedStyleSheets = [...document.adoptedStyleSheets, c]; })()`);
      const bare = await frame();
      await sb.eval(`document.adoptedStyleSheets = document.adoptedStyleSheets.filter(c => c !== window.__c), 1`);
      const [x0, y0, w, h] = (await sb.eval(`(() => { const r = document.querySelector('footer').getBoundingClientRect(); return [24, r.top - 150, innerWidth - 50, 100]; })()`)).map(v => Math.round(v * scale));
      let worst = 0, marks = 0, n = 0;
      const ground = img.px(x0 + 20, y0 + 20);
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        const d = diff(img.px(x, y), bare.px(x, y)); n++;
        if (d > 3) worst++;
        if (diff(img.px(x, y), ground) > 4) marks++;
      }
      if (SHOTS) { fs.mkdirSync(SHOTS, {recursive: true}); fs.copyFileSync(img.file, path.join(SHOTS, `peek-${name.toLowerCase().replace(' ', '-')}-${scale}.png`)); }
      // A see-through grid's crossings are a shade darker in the window.
      check(out && worst <= n * .008, `${name}: the page's paint and the window's are one (${worst} of ${n} pixels apart, ${marks} of the pattern's)`);
    }
    sb.close();
    await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
  }
}
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
