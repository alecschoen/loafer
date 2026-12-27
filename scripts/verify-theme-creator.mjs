#!/usr/bin/env node
// Platforms: linux win
// Themes of one's own (LOAF-592): made in Settings, worn, changed, exported,
// deleted and added from a file.
//
//   - making one: it starts from any theme, as a copy with a name of its own;
//     every control has a name for a screen reader and is reached by Tab; what
//     is chosen shows in the preview, and nothing outside it changes;
//   - no label runs into the buttons beside it, at any width of the window;
//   - text that is hard to read is said so, "Make it readable" fixes it, and
//     neither keeps the theme from being saved;
//   - saved, it is a card under "Your themes", worn nowhere until chosen; its
//     id is made up, and "Made by" is empty unless filled in;
//   - in a space and for everywhere, and changed while two windows wear it: both
//     are on the new colours at once, natively too;
//   - exported it is a readable file with nothing personal in it; deleted, the
//     question names the spaces, and they and everywhere go back;
//   - added from that file it is the same theme; again, it asks to replace; a
//     part this Loafer doesn't have is said; a built-in theme's id gets
//     another; and wrong files are refused, in words;
//   - a name that is code is a name;
//   - its colours taken from each space instead, and changed sixty times in a
//     row while worn, on the page and natively;
//   - leaving with something unsaved asks: Escape, back, Ctrl+W;
//   - 24 fit, and it says so;
//   - after a restart they are all there, worn as before; one that doesn't read
//     is left out and kept; and a space whose theme isn't here says so.
//
// Also: a font for each look's names, a colour for its lines that stays when
// the others change, text sizes and thin icons.
//
//   node scripts/verify-theme-creator.mjs <chrome binary> <port> [<dir for pictures>]
//
// Its own browser and profile, twice.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {browserFile} from './lib/browser-file.mjs';
import {decodePng, hex} from './lib/png.mjs';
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
const flat = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ?
    Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
const luma = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = luma(a), y = luma(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };

// --- the browser -----------------------------------------------------------
// The build's, not this machine's: Windows' runs in its VM.
const linux = !/loafer-vm\.mjs$|\.exe$/.test(BIN);
const OWN = {color: '#1e2b4a', color2: '', text: 'auto', emoji: 'icon:house', folders: [], pins: []};
const SPACES = [
  {...OWN, id: 1, name: 'Personal'}, {...OWN, id: 2, name: 'Work', color: '#7a3b52'},
  {...OWN, id: 3, name: 'Garden', color: '#dbe6c9'},
  {...OWN, id: 4, name: 'Elsewhere', theme: 'own-notheree', look: 'own-notheree-2'},
];
const PROFILE_NAME = 'Someone Particular';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-creator-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dumps = path.join(TMP, 'dumps');
const FILE = await browserFile(BIN, TMP, 'A theme.loafer-theme');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({profile: {name: PROFILE_NAME},
  loafer: {spaces: {folders_v2: true, next_id: 40, favorites: [], spaces: SPACES}}}));
const stateFile = path.join(profile, 'Local State');
let child, br, sb;
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); c.lost?.(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.target = t.id; return c; };
const isSidebar = x => (x.url || '').startsWith('chrome://loafer-sidebar');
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
    '--window-size=1400,900', `--loafer-theme-file=${FILE.path}`, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  // Gone before it's asked to quit: every step after would wait out its own
  // limit, a quarter of an hour of them, and name nothing.
  br.lost = () => { check(false, 'the connection to the browser held until it was asked to quit'); process.exit(1); };
  const t = await until(async () => (await targets()).find(isSidebar), 15000);
  if (!t) { check(false, 'the sidebar page is there'); process.exit(1); }
  sb = await attach(t);
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${SPACES.length}`), 10000);
}
const quit = () => { br.lost = null; return br.send('Browser.close'); };
const go = async (id, c = sb) => {
  await c.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  await until(() => c.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`));
  await sleep(200);
};
const navy = (c = sb) => c.eval(`getComputedStyle(document.documentElement).getPropertyValue('--navy').trim().toLowerCase()`);
// The colour each window was last painted in, at its left edge half way down.
async function painted() {
  await sleep(700);
  return fs.readdirSync(dumps).filter(f => f.endsWith('.png')).map(f => { try { return decodePng(fs.readFileSync(path.join(dumps, f))); } catch { return null; } })
      .filter(i => i && i.width >= 1000).map(i => hex(i.px(Math.round(i.width / 2), i.height - 4)));
}

let s;  // Settings
const q = (sel, body) => s.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return ${body}; })()`);
const click = sel => q(sel, `(e.click(), 1)`);
const text = sel => q(sel, `e?.textContent.trim()`);
const has = sel => q(sel, `!!e`);
const set = (sel, value) => q(sel, `(e.value = ${JSON.stringify(value)}, e.dispatchEvent(new Event('input', {bubbles: true})), 1)`);
const choose = (box, value) => click(`#${box} [data-value="${value}"]`);
const key = async (k, code, vk, modifiers = 0) => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await s.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
  await sleep(200);
};
const tab = () => key('Tab', 'Tab', 9);
const escape = () => key('Escape', 'Escape', 27);
const colour = async (id, value) => {
  await click(`#${id}`);
  await set('.colour-pop > .field', value);
  await escape();
};
const status = () => text('#creator-status');
const worn = name => s.eval(`getComputedStyle(document.querySelector('.theme-preview').shadowRoot.querySelector('html')).getPropertyValue('${name}').trim().toLowerCase()`);
const themes = async () => JSON.parse(await s.eval(`import('chrome://resources/js/loafer_space_colors.js').then(m => JSON.stringify(m.THEMES))`));
const own = async () => (await themes()).filter(t => t.id.startsWith('own-'));
const save = async () => { await click('#creator-save'); await until(async () => (await status()).startsWith('Saved')); await sleep(200); };
const leave = async () => { await click('#creator-back'); await until(async () => !await has('#theme-creator')); };
async function shot(name, size = {width: 1240, height: 900}) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, {recursive: true});
  await s.send('Emulation.setDeviceMetricsOverride', {...size, deviceScaleFactor: 1, mobile: false});
  await sleep(400);
  const r = await s.send('Page.captureScreenshot', {format: 'png'});
  if (r?.result?.data) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  await s.send('Emulation.clearDeviceMetricsOverride');
}

await start();
s = await openSettingsWindow(PORT, {group: 'look'});

// --- 1: making one ---------------------------------------------------------
console.log('>> making one');
check(!(await text('.theme-choice')).includes('Your themes') && await has('#make-theme') && await has('#add-theme'),
      'none yet: no "Your themes", and "Make a theme" and "Add from a file" under the cards');
const before = await navy();
await click('#make-theme');
check(await until(() => has('#theme-creator')) && await q('#creator-name', `e.value === 'My Loafer' && document.activeElement === e`), 'it opens on a copy, My Loafer, with its name to type');
check(await s.eval(`getComputedStyle(document.querySelector('.content')).visibility`) === 'hidden', 'and the rest of Settings is out of reach');
await choose('creator-start', 'poster');
const POSTER = themeById('poster');
check(await q('#creator-name', 'e.value') === 'My Clog' && await worn('--navy') === POSTER.looks[0].bg && await worn('--loafer-corners') !== '',
      `from Clog: My Clog, and the preview is on its colour (${await worn('--navy')})`);
{
  const nameless = await s.eval(`[...document.querySelectorAll('.creator button, .creator input, .creator select, .creator [role=radiogroup]')].filter(e => e.getClientRects().length && !(e.getAttribute('aria-label') || (e.tagName === 'BUTTON' && e.textContent.trim()))).map(e => e.id || e.outerHTML.slice(0, 80)).join(' | ')`);
  check(nameless === '', `every control has a name${nameless ? `, but not ${nameless}` : ''}`);
  const all = await s.eval(`[...document.querySelectorAll('.creator button, .creator input, .creator select')].filter(e => e.getClientRects().length && !e.disabled).length`);
  await s.eval(`document.querySelector('#creator-back').focus(), 1`);
  const seen = [];
  for (let i = 0; i < all + 4; i++) {
    const at = await s.eval(`(() => { const e = document.activeElement; if (!e.closest('.creator')) return ''; e.dataset.seen ||= String(Math.random()); return e.dataset.seen; })()`);
    if (!at || seen.includes(at)) break;
    seen.push(at);
    await s.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9});
    await s.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9});
  }
  check(seen.length === all, `and Tab goes through all ${all} of them, never into the preview (${seen.length})`);
}
{
  // "Background style" ran up against its five buttons (LOAF-597).
  const tight = [];
  let rows = 0;
  for (const width of [1240, 1100, 1000, 900, 830, 800, 720]) {
    await s.send('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: false});
    await sleep(250);
    const found = await s.eval(`JSON.stringify([...document.querySelectorAll('.creator .row-label')].filter(e => e.getClientRects().length).map(e => {
      const own = e.closest('.row-text') || e, row = own.parentElement, beside = own.nextElementSibling, r = document.createRange();
      r.selectNodeContents(e);
      const text = r.getBoundingClientRect(), box = beside?.getBoundingClientRect();
      return {what: e.textContent, room: box?.width && box.top < text.bottom ? Math.round(box.left - text.right) : 99, over: Math.round((box?.right ?? 0) - row.getBoundingClientRect().right)};
    }))`).then(JSON.parse);
    rows += found.length;
    tight.push(...found.filter(f => f.room < 12 || f.over > 0).map(f => `${f.what} at ${width} (${f.room} px${f.over > 0 ? `, ${f.over} over the edge` : ''})`));
  }
  await s.send('Emulation.clearDeviceMetricsOverride');
  await sleep(250);
  check(rows >= 100 && !tight.length, `every label keeps clear of what is beside it, ${rows} rows over seven widths${tight.length ? `, but not ${tight.join('; ')}` : ''}`);
}
await set('#creator-name', 'Moss');
check(await s.eval(`(document.querySelector('.creator-scroll').scrollTop = 0, document.querySelector('.creator-scroll').scrollTop = 40, document.querySelector('#creator-bg').click(), new Promise(r => setTimeout(() => r(!!document.querySelector('.colour-pop')), 200)))`), 'a colour opened right after a scroll stays open');
check(await s.eval(`(document.querySelector('.creator-scroll').scrollTop = 0, new Promise(r => setTimeout(() => r(!document.querySelector('.colour-pop')), 200)))`), 'and goes once its row scrolls away under it');
await colour('creator-bg', '#dfe8d4');
check(await worn('--navy') === '#dfe8d4', `a background typed shows in the preview (${await worn('--navy')})`);
await colour('creator-text', '#c5d2b6');
check(await until(() => has('#creator-readable')) && (await text('#creator-warning')).startsWith('This text is hard to read on this background.'), 'pale text on it is hard to read, and it says so');
await shot('creator-warning');
await click('#creator-readable');
{
  const [bg, on] = [await worn('--navy'), await worn('--text')];
  check(contrast(bg, on) >= 4.5 && !await has('#creator-readable'), `"Make it readable" does: ${on} on ${bg}, ${contrast(bg, on).toFixed(1)}`);
}
for (const [id, value] of [['creator-corners', 16], ['creator-lines', 1.5], ['creator-shadows', 40]]) await set(`#${id}`, value);
await choose('creator-shadow-kind', 'soft');
await choose('creator-pattern', 'dots');
await choose('creator-chosen', 'accent');
await choose('creator-tiles', 'round');
await choose('creator-caps', 'off');
check(await s.eval(`document.querySelector('.theme-preview').shadowRoot.querySelector('html').dataset.parts.includes('chosen-accent')`), 'parts show in the preview');
await colour('creator-mark', '#c9d6ba');
await click('#creator-looks button:last-child');
await click('#creator-look-remove');
check(await s.eval(`document.querySelectorAll('#creator-looks button').length`) === 1 && await q('#creator-look-remove', 'e.hidden'), 'Clog\'s second look is taken out, and the last one can\'t be');
await click('#creator-add');
await colour('creator-bg', '#24352a');
check(!!await until(() => has('#creator-readable')), 'a second look, dark: its dark text is hard to read');
await click('#creator-readable');
await set('#creator-look-name', 'Night');
check((await text('#creator-looks')).endsWith('Night') && await s.eval(`document.querySelectorAll('#creator-looks button').length`) === 2, 'both are there, the second called Night');
await click('#creator-looks button');
await set('#creator-look-name', 'Day');
check(before === await navy() && (await own()).length === 0, `nothing outside the preview changed (${before})`);
// What a look has of its own, and the two sizes (LOAF-597).
const page = () => s.eval(`JSON.stringify((() => { const h = document.querySelector('.theme-preview').shadowRoot.querySelector('html'), v = n => getComputedStyle(h).getPropertyValue(n).trim().toLowerCase();
    return {name: getComputedStyle(h.querySelector('.space-name')).fontFamily.split(',')[0].replaceAll('"', ''), line: v('--line'), row: parseFloat(getComputedStyle(h.querySelector('.tab .t')).fontSize), icon: getComputedStyle(h.querySelector('.nb .ic')).strokeWidth}; })())`).then(JSON.parse);
const looksNow = i => click(`#creator-looks button:nth-child(${i})`);
await q('#creator-names-font', `(e.value = 'caveat', e.dispatchEvent(new Event('change')), 1)`);
await looksNow(2);
const night = await page();
await q('#creator-names-font', `(e.value = 'fredoka', e.dispatchEvent(new Event('change')), 1)`);
await looksNow(1);
check((await page()).name === 'Caveat' && night.name !== 'Caveat', `a look's names have a font of their own: Day in ${(await page()).name}, Night in ${night.name}`);
await colour('creator-line', '#8a3f3f');
const [paper, day] = [await worn('--navy'), await page()];
await colour('creator-bg', '#e6ecdc');
const moved = await page();
await colour('creator-bg', paper);
check(day.line === '#8a3f3f' && moved.line === day.line && night.line !== day.line, `and its lines a colour, kept when another changes (${moved.line})`);
await choose('creator-text-size', 'large');
await choose('creator-icon-lines', 'thin');
const large = await page();
await choose('creator-text-size', 'small');
const small = await page();
check(small.row < day.row && day.row < large.row && large.icon === '1.1px' && day.icon === '1.5px', `text of ${small.row.toFixed(1)}, ${day.row.toFixed(1)} and ${large.row.toFixed(1)} px, icons of ${day.icon} and ${large.icon}`);
await choose('creator-text-size', 'normal');
await shot('creator');
await shot('creator-narrow', {width: 720, height: 900});
await save();
const [moss] = await own();
check(moss && /^own-[a-z0-9]{8}$/.test(moss.id) && moss.name === 'Moss' && moss.looks.map(l => `${l.id} ${l.name}`).join() === `${moss.id} Day,${moss.id}-2 Night` && !('made_by' in moss),
      `Save keeps it, as ${moss?.id}, with no maker (${await status()})`);
check(moss.looks[0].line === '#8a3f3f' && moss.looks.map(l => l.heading_font).join() === 'caveat,fredoka' && moss.values.heading_font === '' && moss.values.icon_lines === 'thin', 'each look keeps its font and its lines');
check(moss.looks.every(l => contrast(l.bg, l.on) >= 4.5 && contrast(l.bg, l.dim) >= 4.5 && contrast(l.mark, l.on) >= 4.5 && (luma(l.on) < luma(l.bg)) === l.dark_text), 'and the colours it worked out can be read');
check(await navy() === before, 'worn nowhere yet');
await leave();
check((await text('.theme-choice')).includes('Your themes') && await text(`#theme-${moss.id} .row-label`) === 'Moss' && (await text(`#theme-${moss.id}`)).includes('Made by you.') && await q(`#theme-${moss.id}`, `e.getAttribute('aria-checked')`) === 'false',
      'it is a card under "Your themes", made by you, not chosen');

// --- 2: worn, and changed --------------------------------------------------
console.log('>> worn, and changed while it is');
await go(2);
await sb.eval(`document.querySelector('#space-head').click(), 1`);
await sb.eval(`document.querySelector('#sheet-theme').click(), 1`);
await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.querySelector('.ctx-label').textContent === 'Moss').click(), 1`);
await sleep(200);
await sb.eval(`document.querySelector('#sheet-save').click(), 1`);
check(!!await until(async () => await navy() === moss.looks[0].bg), 'Work wears it, picked in its editor');
await go(1);
check(await navy() === before, 'and Personal doesn\'t');
await click(`#theme-${moss.id}`);
check(!!await until(async () => await navy() === moss.looks[0].bg), 'chosen for everywhere, Personal does');
const old = (await targets()).filter(isSidebar).map(t => t.id);
await br.send('Target.createTarget', {url: 'about:blank', newWindow: true});
const second = await until(async () => (await targets()).find(t => isSidebar(t) && !old.includes(t.id)));
const sb2 = second && await attach(second);
check(!!sb2 && !!await until(async () => await navy(sb2) === moss.looks[0].bg), 'a second window too');
s.close();
s = await openSettingsWindow(PORT, {group: 'look'});
await click(`#edit-${moss.id}`);
check(await until(() => has('#theme-creator')) && await q('#creator-name', 'e.value') === 'Moss' && await q('.creator-start', 'e.hidden'), 'Edit opens it as it was saved');
await choose('creator-pattern', 'plain');
await colour('creator-bg', '#f0c987');
await sleep(300);
check(await navy() === moss.looks[0].bg, 'both stay as they are while it is changed');
await save();
check(!!await until(async () => await navy() === '#f0c987' && await navy(sb2) === '#f0c987'), 'and are on the new colour once it is saved');
if (linux) {
  const colours = await painted();
  check(colours.filter(c => c === '#f0c987').length >= 2, `the windows natively too (${colours.join(', ')})`);
}
check((await own()).length === 1 && (await own())[0].id === moss.id, 'still one theme');
await leave();
sb2?.close();
{
  const [was] = await own();
  const corners = () => sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--loafer-corners').trim()`);
  const shape = await corners();
  await click(`#edit-${was.id}`);
  await until(() => has('#theme-creator'));
  await choose('creator-source', 'space');
  check(await worn('--navy') !== was.looks[0].bg && !await q('#creator-bg', 'e?.getClientRects().length > 0'), `colours from each space: the preview is on a space's (${await worn('--navy')}), with none to pick`);
  await save();
  await leave();
  const personal = !!await until(async () => await navy() === before) && await corners() === shape;
  await go(2);
  check(personal && !!await until(async () => await navy() === '#7a3b52') && await corners() === shape && !(await own())[0].looks.length,
        `saved, Personal and Work are each on their own colour, in the theme's shape (${await corners()})`);
  if (linux) {
    const colours = await painted();
    check(colours.includes('#7a3b52'), `the window natively too (${colours.join(', ')})`);
  }
  // Native colours are kept by a number for each look, of which there are 41.
  const later = i => ({...was, looks: was.looks.map(l => ({...l, bg: `#f0c9${(0x20 + i).toString(16)}`}))});
  await s.eval(`import('./browser_proxy.js').then(async m => { for (const t of ${JSON.stringify(Array.from({length: 60}, (_, i) => later(i)))}) await m.handler.saveTheme('${was.id}', JSON.stringify(t)); return 1; })`);
  const last = later(59).looks[0].bg;
  check(!!await until(async () => await navy() === last), 'changed sixty times while it is worn, the sidebar is on the last');
  if (linux) {
    const colours = await painted();
    check(colours.includes(last), `and so is the window natively (${colours.join(', ')})`);
  }
  await s.eval(`import('./browser_proxy.js').then(m => m.handler.saveTheme('${was.id}', ${JSON.stringify(JSON.stringify(was))})).then(() => 1)`);
  await until(async () => await navy() === was.looks[0].bg);
  await go(1);
}

// --- 3: leaving ------------------------------------------------------------
console.log('>> leaving with something unsaved');
await click(`#edit-${moss.id}`);
await until(() => has('#theme-creator'));
await escape();
check(!await has('#theme-creator'), 'with nothing changed, Escape goes back');
await click(`#edit-${moss.id}`);
await until(() => has('#theme-creator'));
await set('#creator-corners', 3);
await escape();
check(await has('#creator-leave') && await has('#theme-creator'), 'with a change it asks');
await escape();
check(!await has('#creator-leave') && await has('#theme-creator'), 'Escape again stays');
await key('w', 'KeyW', 87, 2);
check(await has('#creator-leave'), 'Ctrl+W asks too');
await click('#creator-leave-cancel');
await click('#creator-back');
await until(() => has('#creator-leave'));
await click('#creator-leave-confirm');
check(await until(async () => !await has('#theme-creator')) && (await own())[0].values.corners === 16, 'Leave leaves, and keeps nothing');

// --- 4: a file -------------------------------------------------------------
console.log('>> to a file, and back');
await click(`#export-${moss.id}`);
await until(async () => (await text('#themes-status')).includes('saved'));
const file = FILE.read();
const [now] = await own();
check(flat(JSON.parse(file)) === flat(now) && file.split('\n').length > 30, `the file is the theme, to be read by a person (${await text('#themes-status')})`);
check(!file.includes(PROFILE_NAME) && !file.includes('made_by') && !file.includes(os.userInfo().username) && !file.includes(TMP), 'and says nothing of who made it');
await click(`#delete-${moss.id}`);
await until(() => has('#delete-theme'));
const asked = await text('#delete-theme .dialog');
check(asked.includes('Delete Moss?') && asked.includes('Work uses it') && asked.includes('everywhere'), `deleting it asks: ${asked}`);
await shot('delete', {width: 1000, height: 760});
await click('#delete-theme-cancel');
await sleep(200);
check((await own()).length === 1, 'Cancel keeps it');
await click(`#delete-${moss.id}`);
await until(() => has('#delete-theme'));
await click('#delete-theme-confirm');
check(!!await until(async () => (await own()).length === 0 && await navy() === before), `deleted, Personal is Loafer's again (${await navy()})`);
await go(2);
check(await navy() === '#7a3b52', 'and Work is on its own colour, as everywhere');
check(await q('#theme-loafer', `e.getAttribute('aria-checked')`) === 'true', 'with Loafer chosen for everywhere');

const add = async content => {
  if (content !== undefined) FILE.write(typeof content === 'string' ? content : JSON.stringify(content));
  await s.eval(`document.querySelector('#themes-status').textContent = '', 1`);
  await click('#add-theme');
  return until(async () => await has('#add-theme-dialog') ? 'asks' : await text('#themes-status'), 5000);
};
const yes = async () => { await click('#add-theme-yes'); await until(async () => /added|limit|couldn/.test(await text('#themes-status'))); await sleep(200); };
check(await add() === 'asks' && await s.eval(`document.querySelectorAll('#add-theme-dialog .theme-pic').length`) === 2 && !await has('#add-theme-unknown') && (await text('#add-theme-dialog')).includes('Day and Night'), 'added from the file, it is shown first, a picture for each look');
await shot('import', {width: 1000, height: 760});
check((await own()).length === 0, 'and only shown');
await escape();
check(!await has('#add-theme-dialog') && (await own()).length === 0, 'Escape adds nothing');
await add();
await yes();
check(flat(await own()) === flat([now]), 'Add theme brings back the same one');
check(await add({...now, name: 'Moss again', made_by: 'A friend'}) === 'asks' && await text('#add-theme-yes') === 'Replace' && (await text('#add-theme-replaces')).includes('Moss'), 'the same theme again: it asks to replace it');
await yes();
check((await own()).length === 1 && (await own())[0].name === 'Moss again' && (await text(`#theme-${moss.id}`)).includes('Made by A friend.'), 'and does, with who made it on its card');
{
  const newer = structuredClone(POSTER);
  newer.name = 'From a newer Loafer';
  newer.parts.fields = 'floating';
  await add(newer);
  const warned = await text('#add-theme-unknown');
  check(/style for the address that this version of Loafer doesn't have/.test(warned || ''), `a part it doesn't have is said: ${warned}`);
  await shot('import-warning', {width: 1000, height: 760});
  await yes();
  const theirs = (await own()).find(t => t.name === newer.name);
  check(theirs?.id === 'own-poster' && theirs.parts.fields === 'filled' && flat((await themes()).find(t => t.id === 'poster')) === flat(POSTER), `a built-in's id is another here (${theirs?.id}), and Clog is as it was`);
}
{
  const bad = '<img src=x onerror="window.hacked=1">';
  await add({...now, id: 'code', name: bad, made_by: '<b>me</b>', looks: now.looks.map((l, i) => ({...l, id: `code${i ? '-2' : ''}`, name: '<i>x</i>'}))});
  check((await text('#add-theme-dialog')).includes(bad) && await s.eval(`!document.querySelector('#add-theme-dialog img, #add-theme-dialog b, #add-theme-dialog i')`), 'a name that is code is only a name');
  await yes();
  await sleep(300);
  check(!await s.eval('window.hacked') && !await sb.eval('window.hacked') && await text('#theme-own-code .row-label') === bad, 'on its card as well');
}
{
  const wrong = [['not a theme', 'hello'], ['another file', '{"a": 1}'], ['a newer format', {...now, loafer_theme: 2}], ['a wrong colour', {...now, looks: [{...now.looks[0], bg: 'url(x)'}]}],
                 ['a large file', JSON.stringify({...now, x: 'x'.repeat(70000)})], ['an empty file', ''], ['bytes', '\u0000\u0001']];
  const taken = [], said = [];
  for (const [what, content] of wrong) {
    const r = await add(content);
    if (r === 'asks' || !r?.startsWith('This isn\'t a theme Loafer can add. ')) { taken.push(`${what} (${r})`); await escape(); }
    else said.push(r.slice(35));
  }
  FILE.remove();
  const gone = await add();
  check(!taken.length && gone?.includes('couldn\'t be read'), `${wrong.length} wrong files are refused, and one that isn't there${taken.length ? `, but not ${taken.join(', ')}` : ''}: ${said.join(' ')} ${gone}`);
}

// --- 5: as many as fit -----------------------------------------------------
console.log('>> as many as fit');
await s.eval(`import('./browser_proxy.js').then(async m => { for (let i = ${(await own()).length}; i < 24; i++) await m.handler.saveTheme('', JSON.stringify({...${JSON.stringify(now)}, name: 'Number ' + i})); return 1; })`);
await until(async () => (await own()).length === 24);
await sleep(300);
check(await q('#make-theme', 'e.disabled') && await q('#add-theme', 'e.disabled') && (await text('#themes-status')).startsWith('You have 24 themes of your own'), `24, and no more: ${await text('#themes-status')}`);
check((await s.eval(`import('./browser_proxy.js').then(m => m.handler.saveTheme('', ${JSON.stringify(JSON.stringify(now))}).then(r => r.error))`)) === 'limit', 'the browser itself says so');
await go(3);
check(await s.eval(`document.querySelectorAll('.own-theme').length`) === 24, 'a card for each');
await click('#theme-own-code');
await until(async () => await navy() === now.looks[0].bg);

console.log('>> a theme that isn\'t here');
await go(4);
await sb.eval(`document.querySelector('#space-head').click(), 1`);
check(await sb.eval(`document.querySelector('#sheet-theme .val').textContent`) === 'Not on this device' && await sb.eval(`document.querySelector('#sheet-theme-away').getClientRects().length > 0`), 'its space says so, under Theme');
await sb.eval(`document.querySelector('#sheet-cancel').click(), 1`);

// --- 6: a restart ----------------------------------------------------------
console.log('>> after a restart');
await closeSettingsWindow(s);
sb.close();
await quitCleanly(child, LOG, check, 'the first run', quit);
{
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const kept = state.loafer.shell.own_themes;
  check(Object.keys(kept).length === 24, `all are on disk (${Object.keys(kept).length})`);
  kept['own-broken00'] = {loafer_theme: 1, id: 'own-broken00', name: 'Broken', looks: 'none'};
  fs.writeFileSync(stateFile, JSON.stringify(state));
}
await start();
await go(1);
check(!!await until(async () => await navy() === now.looks[0].bg), 'everywhere is in it from the start');
s = await openSettingsWindow(PORT, {group: 'look'});
check((await own()).length === 24 && !await has('#theme-own-broken00'), 'they are all there, but for one that doesn\'t read');
await closeSettingsWindow(s);
sb.close();
await quitCleanly(child, LOG, check, 'the second run', quit);
check(!!JSON.parse(fs.readFileSync(stateFile, 'utf8')).loafer.shell.own_themes['own-broken00'], 'which is kept');
const space = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'))).loafer.spaces.spaces.find(x => x.id === 4);
check(space.theme === 'own-notheree' && space.look === 'own-notheree-2', 'as is the theme of the space whose theme isn\'t here');
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
