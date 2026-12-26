#!/usr/bin/env node
// Platforms: linux win
// Loafer's themes as data (LOAF-594): one list, written as theme files are and
// read by one strict reader, and a space that names its look.
//
//   - Loafer's pages have the browser's themes at load, as the source has
//     them, and each read again as a file comes back whole;
//   - the reader: a theme with everything in it is kept; what Loafer doesn't
//     know (code, an address, a font file) is dropped; a choice it doesn't
//     know, a newer Loafer's, is Loafer's own; and a wrong type, colour,
//     number, length, name or count, a newer format or no theme at all is
//     refused, with what is wrong;
//   - a space saved by an older Loafer, with only "oxford_gold", shows the
//     gold look, as does one with both; one whose two disagree goes by
//     "oxford_gold", which an older Loafer changed last;
//   - a space in a theme or a look this Loafer doesn't have shows its own
//     colours in Loafer's look, in the sidebar and the window's native
//     colours, and its editor says it isn't here and saves another change
//     without touching either;
//   - one whose look is another theme's shows its own theme's first;
//   - a space of Loafer's look in exactly one of Oxford's colours stays
//     Loafer's, natively too;
//   - a theme for everywhere this Loafer doesn't have is Loafer's look, and
//     Settings says so;
//   - on disk all of it is still there, "oxford_gold" beside the gold look
//     only, for an older Loafer to read.
//
//   node scripts/verify-themes.mjs <chrome binary> <port>
//
// Its own browser and profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {PARTS, THEMES, themeById} from './lib/themes.mjs';

const [BIN, portArg] = process.argv.slice(2);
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
// The same, whatever the order of its members.
const flat = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ?
    Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);

// --- the browser -----------------------------------------------------------
const OWN = {color: '#5b8def', color2: '', text: 'auto', emoji: '', folders: [], pins: []};
const [DARK, GOLD] = themeById('oxford').looks;
// What each is saved with, and the look it should show, or null for its own.
const SPACES = [
  {name: 'Old gold', theme: 'oxford', oxford_gold: true, shows: GOLD},
  {name: 'Old dark', theme: 'oxford', shows: DARK},
  {name: 'New gold', theme: 'oxford', look: 'oxford-gold', oxford_gold: true, shows: GOLD},
  {name: 'Changed since, to gold', theme: 'oxford', look: 'oxford', oxford_gold: true, shows: GOLD, kept: 'oxford-gold'},
  {name: 'Changed since, to dark', theme: 'oxford', look: 'oxford-gold', shows: DARK, kept: ''},
  {name: 'A newer theme', theme: 'meadow', look: 'meadow-dusk', shows: null},
  {name: 'A newer look', theme: 'oxford', look: 'oxford-rose', shows: null},
  {name: 'Another theme\'s look', theme: 'oxford', look: 'meadow-dusk', shows: DARK},
  {name: 'Loafer, on Oxford\'s colour', theme: 'loafer', color: GOLD.bg, shows: null},
  {name: 'As everywhere', look: 'meadow-dusk', shows: null},
  {name: 'Not a name', theme: '../x', look: 'A look', shows: null, kept: '', keptTheme: ''},
].map((s, i) => ({...OWN, ...s, id: i + 1}));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-themes-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({loafer: {shell: {theme: 'meadow'}}}));
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 40, favorites: [],
  spaces: SPACES.map(({shows, kept, keptTheme, ...s}) => s)}}}));
const child = spawn(BIN, [
  ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : []),
  '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,900', 'about:blank',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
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
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 15000);
if (!t) { check(false, 'the sidebar page is there'); process.exit(1); }
const sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await until(() => sb.eval(`!!document.querySelector('.sp[data-space="${SPACES.length}"]')`), 10000);

// --- 1: the list, and the reader -------------------------------------------
console.log('>> the pages have the browser\'s themes');
const MODULE = `import('chrome://resources/js/loafer_space_colors.js')`;
const have = await sb.eval(`${MODULE}.then(m => m.THEMES)`);
check(THEMES.length > 1 && flat(have) === flat(THEMES), `${have?.length} of them, as the source has them (${have?.map(x => x.name).join(', ')})`);
const settings = await openSettingsWindow(PORT, {group: 'look'});
const read = async theme => settings.eval(`import('./browser_proxy.js').then(m =>
    m.handler.checkTheme(${JSON.stringify(typeof theme === 'string' ? theme : JSON.stringify(theme))}))`);
for (const theme of THEMES) {
  const r = await read(theme);
  check(r?.error === '' && flat(JSON.parse(r.theme)) === flat(theme), `${theme.name} read as a file comes back whole${r?.error ? `: ${r.error}` : ''}`);
}

console.log('>> the reader');
const FULL = {
  loafer_theme: 1, id: 'poster', name: 'Poster', description: 'Größe, 大きい.',
  parts: {names: 'large', sites: 'icons', tiles: 'outlined', rows: 'plain', fields: 'lined', spaces: 'names', chosen: 'reversed', buttons: 'rings', profile: 'tile', profile_color: 'theme'},
  values: {font: 'nunito', heading_font: 'caveat', corners: 22, lines: 2.5, shadow: 60, shadow_kind: 'hard', spacing: 'roomy', caps: true, number: false, icon: true, icon_lines: 'thin', text_size: 'small', pattern: 'grid'},
  made_by: 'Someone, Ås',
  looks: [
    {id: 'poster', name: 'Red', bg: '#d23b2e', bg2: '#f2d479', on: '#ffffff', dim: '#f3d0cc', line: '#ffffff', accent: '#14110f', mark: '#c0362a', dark_text: false, heading_font: ''},
    {id: 'poster-cream', name: 'Cream', bg: '#f4ead8', on: '#14110f', dim: '#5b5148', line: '#14110f', accent: '#d23b2e', mark: '#e6dac3', dark_text: true, heading_font: 'dm-serif-display'},
  ],
};
const but = fn => { const x = structuredClone(FULL); fn(x); return x; };
{
  let r = await read(FULL);
  check(r?.error === '' && flat(JSON.parse(r.theme)) === flat(FULL), `a theme with everything in it is kept${r?.error ? `: ${r.error}` : ''}`);
  r = await read(but(x => { x.css = 'a{}'; x.script = 'alert(1)'; x.looks[0].image = 'https://example.com/x.png'; x.values.font_file = 'data:font/woff2,x'; x.parts.banner = 'wide'; }));
  check(r?.error === '' && flat(JSON.parse(r.theme)) === flat(FULL), 'what it doesn\'t know is dropped: code, an address, a font file, a part');
  r = await read(but(x => { x.parts.rows = 'zigzag'; x.values.font = 'comic'; x.values.heading_font = 'comic'; x.values.spacing = 'huge'; x.values.pattern = 'waves'; x.values.shadow_kind = 'long'; x.looks[1].heading_font = 'url(x)'; }));
  const got = r?.theme ? JSON.parse(r.theme) : null;
  check(got && got.parts.rows === 'plain' && got.values.font === '' && got.values.heading_font === '' && got.values.spacing === 'normal' && got.values.pattern === 'plain' &&
        got.values.shadow_kind === 'soft' && got.looks[1].heading_font === '' && got.parts.names === 'large', 'a choice it doesn\'t know is Loafer\'s own, the others stay');
  r = await read(but(x => { delete x.looks[0].mark; }));
  check(r?.error === '' && JSON.parse(r.theme).looks[0].mark === '#d64b3f', `a pattern without a colour is a faint shade of the text (${r?.theme && JSON.parse(r.theme).looks[0].mark})`);
  r = await read(but(x => { delete x.looks[0].mark; x.values.pattern = 'plain'; }));
  check(r?.error === '' && !('mark' in JSON.parse(r.theme).looks[0]), 'and without a pattern there is none');
  r = await read({loafer_theme: 1, id: 'bare', name: 'Bare', looks: []});
  check(r?.error === '' && flat(JSON.parse(r.theme).parts) === flat(THEMES[0].parts) && flat(JSON.parse(r.theme).values) === flat(THEMES[0].values),
        'one that says nothing is Loafer\'s look');
  // From before the number, the icon and the rings were choices (LOAF-597):
  // what each size of name had then.
  const older = [];
  for (const [names, number, icon] of [['small', false, true], ['large', true, false], ['banner', false, false]]) {
    r = await read(but(x => { x.parts.names = names; delete x.parts.buttons; delete x.parts.profile; delete x.parts.profile_color; delete x.values.number; delete x.values.icon; }));
    const t = r?.theme ? JSON.parse(r.theme) : null;
    if (r?.error !== '' || t.values.number !== number || t.values.icon !== icon || t.parts.buttons !== 'dots' || t.parts.profile !== 'circle' || t.parts.profile_color !== 'profile') older.push(`${names}: ${r?.theme}`);
  }
  check(!older.length, `one from before LOAF-597 keeps the number and icon its names had${older.length ? `, but ${older.join('; ')}` : ''}`);
  r = await read(but(x => { x.values.corners = 0; x.values.lines = 0; x.values.shadow = 0; x.looks[0].bg = '#D23B2E'; }));
  check(r?.error === '' && JSON.parse(r.theme).values.lines === 0 && JSON.parse(r.theme).looks[0].bg === '#d23b2e', 'nought is a number, and a colour can be in capitals');
}
{
  const lost = [];
  for (const [part, choices] of Object.entries(PARTS)) {
    for (const choice of choices) {
      const r = await read(but(x => { x.parts[part] = choice; }));
      if (r?.error !== '' || JSON.parse(r.theme).parts[part] !== choice) lost.push(`${part}-${choice}`);
    }
  }
  const n = Object.values(PARTS).flat().length;
  check(n === 27 && !lost.length, `each of the parts' ${n} choices is one it knows${lost.length ? `, but not ${lost.join(', ')}` : ''}`);
}
const REFUSED = [
  ['nothing', ''], ['not JSON', '{'], ['a list', '[]'], ['another file', '{"hello": "world"}'],
  ['a comment in it', JSON.stringify(FULL).replace('{', '{/* x */')],
  ['too large', JSON.stringify(but(x => { x.padding = 'x'.repeat(33000); }))],
  ['nested without end', but(x => { let o = x.x = {}; for (let i = 0; i < 50; i++) o = o.x = {}; })],
  ['a newer format', but(x => { x.loafer_theme = 2; })], ['format 0', but(x => { x.loafer_theme = 0; })],
  ['the format as text', but(x => { x.loafer_theme = '1'; })],
  ['no id', but(x => { delete x.id; })], ['an id with a capital', but(x => { x.id = 'Poster'; })],
  ['an id that is a path', but(x => { x.id = '../poster'; })], ['an id that is a text choice', but(x => { x.id = 'dark'; x.looks = []; })],
  ['an id of 41', but(x => { x.id = 'p'.repeat(41); x.looks = []; })],
  ['no name', but(x => { delete x.name; })], ['an empty name', but(x => { x.name = ''; })], ['a name of 41', but(x => { x.name = 'x'.repeat(41); })],
  ['a name of two lines', but(x => { x.name = 'a\nb'; })], ['a name that is a number', but(x => { x.name = 3; })],
  ['a maker of 41', but(x => { x.made_by = 'x'.repeat(41); })], ['a maker that is a list', but(x => { x.made_by = []; })],
  ['a description of 201', but(x => { x.description = 'x'.repeat(201); })],
  ['parts as a list', but(x => { x.parts = []; })], ['a part that is a number', but(x => { x.parts.rows = 1; })],
  ['corners of 23', but(x => { x.values.corners = 23; })], ['corners below 0', but(x => { x.values.corners = -1; })],
  ['corners of 6.5', but(x => { x.values.corners = 6.5; })], ['corners as text', but(x => { x.values.corners = '6px'; })],
  ['lines of 0.3', but(x => { x.values.lines = 0.3; })], ['lines of 4.5', but(x => { x.values.lines = 4.5; })],
  ['shadow of 101', but(x => { x.values.shadow = 101; })], ['caps as text', but(x => { x.values.caps = 'yes'; })],
  ['the number as text', but(x => { x.values.number = 'yes'; })], ['the icon as 1', but(x => { x.values.icon = 1; })],
  ['no looks', but(x => { delete x.looks; })], ['looks as an object', but(x => { x.looks = {}; })],
  ['five looks', but(x => { x.looks = ['', '-a', '-b', '-c', '-d'].map(e => ({...x.looks[0], id: `poster${e}`})); })],
  ['a look that is text', but(x => { x.looks[1] = 'poster'; })], ['two looks of one id', but(x => { x.looks[1].id = 'poster'; })],
  ['a look with another theme\'s id', but(x => { x.looks[1].id = 'oxford-gold'; })],
  ['a look that only starts like it', but(x => { x.looks[1].id = 'posters'; })],
  ['a look without a text colour', but(x => { delete x.looks[0].on; })], ['a colour by name', but(x => { x.looks[0].bg = 'red'; })],
  ['a short colour', but(x => { x.looks[0].bg = '#d23'; })], ['a see-through colour', but(x => { x.looks[0].bg = '#d23b2e80'; })],
  ['a colour that is code', but(x => { x.looks[0].line = 'var(--x'; })], ['a colour with a sign', but(x => { x.looks[0].bg = '#+d23b2'; })],
  ['a second colour that is wrong', but(x => { x.looks[0].bg2 = ''; })], ['a pattern\'s colour that is wrong', but(x => { x.looks[0].mark = 'none'; })], ['no light or dark', but(x => { delete x.looks[0].dark_text; })],
];
{
  const taken = [], said = new Map();
  for (const [what, theme] of REFUSED) {
    const r = await read(theme);
    if (!r || !r.error || r.theme) taken.push(what);
    else said.set(what, r.error);
  }
  check(!taken.length, `${REFUSED.length} wrong ones are refused${taken.length ? `, but not: ${taken.join(', ')}` : ''}`);
  check(said.get('a newer format') === 'It is from a newer Loafer' && said.get('corners of 23')?.includes('corners') && said.get('a colour by name')?.startsWith('look 1: "bg"'),
        `with what is wrong ("${said.get('a colour by name')}", "${said.get('corners of 23')}")`);
}

// --- 2: spaces -------------------------------------------------------------
console.log('>> spaces, as saved by any Loafer');
const LOAFER_PARTS = Object.entries(THEMES[0].parts).map(p => p.join('-')).sort().join(' ');
const OXFORD_PARTS = [...Object.entries(themeById('oxford').parts).map(p => p.join('-')), 'number-on', 'icon-off'].sort().join(' ');
const wear = `(() => { const r = document.documentElement, v = n => getComputedStyle(r).getPropertyValue(n).trim().toLowerCase();
    return {bg: v('--navy'), on: v('--text'), theme: v('--theme'), parts: (r.dataset.parts || '').split(' ').sort().join(' '), space: document.querySelector('.sp.on')?.dataset.space}; })()`;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const luma = h => { const [r, g, b] = rgb(h).map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
for (const s of SPACES) {
  await sb.eval(`document.querySelector('.sp[data-space="${s.id}"]').click(), 1`);
  const want = s.shows ? {bg: s.shows.bg, on: s.shows.on, theme: s.shows.id, parts: OXFORD_PARTS}
                       : {bg: s.color, on: luma(s.color) > 0.45 ? '#0e1621' : '#ffffff', theme: '', parts: LOAFER_PARTS};
  let is;
  const ok = await until(async () => { is = await sb.eval(wear); return is.space === String(s.id) && Object.keys(want).every(k => is[k] === want[k]); }, 4000);
  // Chromium's history page is coloured natively, from the window's own key.
  const made = await br.send('Target.createTarget', {url: 'chrome://history'});
  const id = made?.result?.targetId;
  const target = await until(async () => (await targets()).find(x => x.id === id));
  const page = target && cdp(target.webSocketDebuggerUrl);
  if (page) await page.ready;
  const native = page && await until(() => page.eval(`getComputedStyle(document.documentElement).getPropertyValue('--color-sys-on-surface').trim().toLowerCase()`));
  page?.close();
  await br.send('Target.closeTarget', {targetId: id});
  check(ok && (native || '').slice(0, 7) === want.on,
        `${s.name} (${[s.theme, s.look, s.oxford_gold ? 'oxford_gold' : ''].filter(Boolean).join(', ')}): ${s.shows ? `Oxford, ${s.shows.name.toLowerCase()}` : 'Loafer\'s look, its own colour'}${ok ? '' : ` -- ${JSON.stringify(is)}`}, native text ${native}`);
}

console.log('>> the editor on a theme it doesn\'t have');
const NEWER = SPACES.find(s => s.name === 'A newer theme');
await sb.eval(`document.querySelector('.sp[data-space="${NEWER.id}"]').click(), 1`);
await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${NEWER.id}'`));
await sleep(200);
await sb.eval(`document.querySelector('#space-head').click(), 1`);
const sheet = await sb.eval(`({theme: document.querySelector('#sheet-theme .val').textContent, colour: document.querySelector('#cfield').getClientRects().length > 0,
    looks: document.querySelector('#sheet-looks').getClientRects().length > 0, away: document.querySelector('#sheet-theme-away').getClientRects().length > 0})`);
check(sheet.theme === 'Not on this device' && sheet.away && sheet.colour && !sheet.looks, `it says ${sheet.theme}, with the colour to pick`);
await sb.eval(`(() => { const n = document.querySelector('#sheet-name'); n.value = 'Renamed'; n.dispatchEvent(new Event('input', {bubbles: true})); document.querySelector('#sheet-save').click(); })(), 1`);
check(!!await until(() => sb.eval(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Renamed'`)), 'its name is changed there');

console.log('>> everywhere, a theme it doesn\'t have');
const cards = await until(() => settings.eval(`(() => { const r = [...document.querySelectorAll('.themes .row')]; return r.length && r.map(x => x.id + ' ' + x.getAttribute('aria-checked')).join(); })()`));
check(cards === THEMES.map((x, i) => `theme-${x.id} ${i === 0}`).join(), `Settings has a card for each theme, Loafer's chosen (${cards})`);
await closeSettingsWindow(settings);

// --- 3: on disk ------------------------------------------------------------
console.log('>> on disk');
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
const disk = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'))).loafer.spaces.spaces;
const state = JSON.parse(fs.readFileSync(path.join(profile, 'Local State')));
const wrong = [];
for (const s of SPACES) {
  const d = disk.find(x => x.id === s.id);
  const look = s.kept ?? s.look ?? (s.oxford_gold ? 'oxford-gold' : '');
  if ((d?.theme || '') !== (s.keptTheme ?? s.theme ?? '') || (d.look || '') !== look || !!d.oxford_gold !== (look === 'oxford-gold')) {
    wrong.push(`${s.name}: ${JSON.stringify({theme: d?.theme, look: d?.look, oxford_gold: d?.oxford_gold})}`);
  }
}
check(!wrong.length, `every theme and look is kept, known or not, "oxford_gold" beside the gold one only${wrong.length ? `, but ${wrong.join('; ')}` : ''}`);
check(disk.find(x => x.id === NEWER.id).name === 'Renamed', 'the renamed one too');
check(state.loafer?.shell?.theme === 'meadow', `and the one for everywhere (${state.loafer?.shell?.theme})`);
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
