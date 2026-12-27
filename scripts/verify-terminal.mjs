#!/usr/bin/env node
// Platforms: linux win
// Brogue, the first theme that is only data (LOAF-594), and with it what
// any such theme needs:
//
//   - its colours can be read: every text, on the background and on the
//     pattern over it, with and without the shade under a row, by contrast;
//   - its fonts are fetched only once something wears it;
//   - its values are worn, in both looks: one typeface, square, thin lines, no
//     shadows, rows closer together; and a space in Loafer's look or Oxford
//     beside it has none of them, nor it theirs, a sliding one too;
//   - the window is painted with its lines, two pixels of four from the
//     window's top, also beside and under the page; halfway a swipe to
//     Loafer's look they are fading with the colour, and a swipe between its
//     two looks keeps them; nothing is left in a space without;
//   - the hidden sidebar's card, the command bar, Settings and history have
//     the same lines at the same height;
//   - the picker: Settings' cards, three to a row, each drawn in its theme
//     with its looks as dots; the space's editor lists every theme with a
//     sample of it, and its looks drawn as they are.
//
//   node scripts/verify-terminal.mjs <chrome binary> <port> [<dir for pictures>]
//
// Its own browser and profile, twice.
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
const TERMINAL = themeById('terminal');
const [GREEN, AMBER] = TERMINAL.looks;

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
const SPACES = [
  {id: 1, name: 'Studio', emoji: 'icon:palette', ...LOAFER, theme: 'loafer', ...pins(10)},
  {id: 2, name: 'Personal', emoji: 'icon:house', ...LOAFER, theme: 'terminal', ...pins(20)},
  {id: 3, name: 'Work', emoji: 'icon:briefcase', ...LOAFER, theme: 'terminal', look: 'terminal-amber', ...pins(30)},
  {id: 4, name: 'Travel', emoji: 'icon:plane', ...LOAFER, theme: 'oxford', ...pins(40)},
];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-terminal-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dumps = path.join(TMP, 'dumps');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 60, spaces: SPACES,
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

const mixed = (a, b, t) => rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t));
// The rows of the window at |x| from |y|: each pixel, and which of the look's
// two colours it is, "m" for the pattern's and "b" for the background.
const strip = (img, x, y, n = 8) => Array.from({length: n}, (_, i) => img.px(x, y + i));
const kinds = (px, look) => px.map(p => diff(p, rgb(look.mark)) <= 2 ? 'm' : diff(p, rgb(look.bg)) <= 2 ? 'b' : '?').join('');
const want = (y, n = 8) => Array.from({length: n}, (_, i) => (y + i) % 4 < 2 ? 'm' : 'b').join('');

// --- 1: its colours --------------------------------------------------------
console.log('>> its colours can be read');
const luma = c => { const [r, g, b] = c.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = luma(a), y = luma(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
for (const look of TERMINAL.looks) {
  // On the bare background, on the pattern, and either under a hovered row or
  // a filled button (themeShades()).
  const under = [look.bg, look.mark].flatMap(c => [0, .09, .16].map(t => mixed(c, look.on, t)));
  const least = c => Math.min(...under.map(u => contrast(rgb(c), u)));
  check(least(look.on) >= 7 && least(look.dim) >= 4.5, `${look.name}: text ${least(look.on).toFixed(1)}, quiet text ${least(look.dim).toFixed(1)} at the least`);
  check(contrast(rgb(look.bg), rgb(look.on)) >= 7, `  the chosen row, turned round, ${contrast(rgb(look.bg), rgb(look.on)).toFixed(1)}`);
  check(least(look.accent) >= 4.5 && contrast(rgb(look.line), rgb(look.bg)) >= 2, `  its lines ${contrast(rgb(look.line), rgb(look.bg)).toFixed(1)}`);
}

// --- 2: its values ---------------------------------------------------------
const WORN = `(() => { const at = root => { const q = s => root.querySelector(s); const face = e => getComputedStyle(e).fontFamily.split(',')[0].replaceAll('"', '');
    const c = (e, p) => getComputedStyle(e)[p]; const v = n => getComputedStyle(root).getPropertyValue(n).trim();
    return {text: face(q('.pin-slot .t')), name: face(q('.space-name')), px: parseFloat(c(q('.pin-slot .t'), 'fontSize')), round: c(q('.pin-slot'), 'borderTopLeftRadius'),
      row: q('.pin-slot').getBoundingClientRect().height, line: v('--loafer-line-width'), shadows: v('--loafer-shadows'), scale: v('--loafer-heading-scale'), inset: v('--row-inset'), gap: c(q('.tabs'), 'rowGap')}; };
  return at(ROOT); })()`;
const wornBy = root => WORN.replace('ROOT', root);
const same = (a, b) => Object.keys(b).filter(k => a?.[k] !== b[k]).map(k => `${k} ${a?.[k]}`);
const FACES = `[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')).join(', ')`;
await start();
await go(1);
const loafer = await sb.eval(wornBy('document.documentElement'));
const before = await sb.eval(FACES);
check(!/JetBrains|Archivo|Fredoka|Caveat|Inter|DM Serif/.test(before), `in Loafer's look, only the chosen font is fetched (${before})`);
await go(4);
const oxford = await sb.eval(wornBy('document.documentElement'));
let term;
for (const [id, look] of [[2, GREEN], [3, AMBER]]) {
  console.log(`>> ${look.name}`);
  await go(id);
  await sb.eval('document.fonts.ready.then(() => 1)');
  const s = term = await sb.eval(wornBy('document.documentElement'));
  check(s.text === 'JetBrains Mono' && s.name === 'JetBrains Mono' && (await sb.eval(FACES)).includes('JetBrains Mono'), `names in ${s.name}, the rest in ${s.text}`);
  check(s.round === '0px' && s.row === 30 && s.line === '1px' && s.shadows === '0', `square, rows of ${s.row}, lines of ${s.line}, shadows ${s.shadows}`);
  const parts = (await sb.eval('document.documentElement.dataset.parts')).split(' ').sort().join(' ');
  check(parts === [...Object.entries(TERMINAL.parts).map(p => p.join('-')), 'spacing-tight'].sort().join(' '), `its parts and spacing (${parts})`);
  const past = await sb.eval(`[...document.querySelectorAll('.urlchip, .favs, .lists .tab, .lists .folder')].filter(e => e.getClientRects().length && (e.getBoundingClientRect().right > innerWidth + 1 || e.scrollHeight > e.clientHeight + 3)).map(e => e.className).join()`);
  check(past === '', `everything fits${past ? `, but: ${past}` : ''}`);
  if (linux) {
    const img = await frame();
    const w = await sb.eval('innerWidth');
    const y = Math.round(img.height * .6);
    // Inside the frame, which has a border of its own where there is no shadow.
    const at = {'the sidebar': [6, y], 'the top edge': [w + 60, 0], 'under the page': [w + 200, img.height - 10]};
    for (const [where, [x, y0]] of Object.entries(at)) {
      const n = where === 'the sidebar' ? 8 : 4, k = kinds(strip(img, x, y0, n), look);
      check(k === want(y0, n), `the window's lines at ${where} (${k} from ${y0})`);
    }
  }
  await shot(look.id);
  await shot(`sidebar-${look.id}`, sb);
}
await go(1);
check(!same(await sb.eval(wornBy('document.documentElement')), loafer).length, 'Loafer\'s look beside it is as before');
await go(4);
check(!same(await sb.eval(wornBy('document.documentElement')), oxford).length, 'and so is Oxford');

// --- 3: swipes -------------------------------------------------------------
// Held |part| of the way for |fn|, then let go.
async function held(from, dir, part, fn) {
  await go(from);
  const [w, y] = await sb.eval('[innerWidth, Math.round(innerHeight * .6)]');
  const x = Math.round(w * (dir > 0 ? .8 : .2)), far = Math.round(w * part * -dir);
  const mouse = (type, x, buttons) => sb.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', buttons, clickCount: 1});
  await mouse('mousePressed', x, 1);
  for (let i = 1; i <= 12; i++) { await mouse('mouseMoved', x + Math.round(far * i / 12), 1); await sleep(25); }
  await sleep(700);
  const got = await fn();
  await mouse('mouseReleased', x + far, 0);
  await sleep(800);
  return got;
}
const latest = () => {
  const [f] = fs.readdirSync(dumps).filter(x => x.endsWith('.png')).map(x => path.join(dumps, x)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  const img = decodePng(fs.readFileSync(f)); img.file = f; return img;
};
// From the window's own margin, where no page draws.
const during = (name) => async () => ({ghost: await sb.eval(`(() => { const g = document.querySelector('.swipe-ghost'); return g && ${wornBy('g')}; })()`),
  navy: await sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--navy').trim()`),
  px: linux ? await until(async () => { const img = latest(); if (SHOTS) fs.copyFileSync(img.file, path.join(SHOTS, `${name}.png`)); return strip(img, await sb.eval('innerWidth') + 60, 0, 4); }) : null});
console.log('>> swipes');
const pairs = [[1, 1, 'Loafer to Green', LOAFER.color, GREEN.bg, null, GREEN.mark, 'term'], [2, -1, 'Green to Loafer', GREEN.bg, LOAFER.color, GREEN.mark, null, 'loafer'],
               [2, 1, 'Green to Amber', GREEN.bg, AMBER.bg, GREEN.mark, AMBER.mark, 'term'], [3, 1, 'Amber to Oxford', AMBER.bg, '#0b0b0c', AMBER.mark, null, 'oxford']];
for (const [from, dir, name, a, b, ma, mb, whose] of pairs) {
  const g = await held(from, dir, .5, during(`swipe-${name.toLowerCase().replaceAll(' ', '-')}`));
  const wrong = same(g?.ghost, {term, loafer, oxford}[whose]);
  check(g?.ghost && !wrong.length, `${name}: the one sliding in wears its own${wrong.length ? `, but: ${wrong.join(', ')}` : ''}`);
  if (!linux) continue;
  // How far it is, from the colour between the lines; the lines' own then
  // follow, laid over it.
  const far = g.px[2].map((v, i) => [v - rgb(a)[i], rgb(b)[i] - rgb(a)[i]]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0];
  const t = far[0] / far[1];
  const ground = mixed(a, b, t);
  const line = ma && mb ? mixed(ma, mb, t) : ground.map((v, i) => Math.round(v + (rgb(ma || mb)[i] - v) * (ma ? 1 - t : t)));
  check(t > .1 && t < .95 && diff(g.px[3], ground) <= 4 && diff(g.px[0], line) <= 5 && diff(g.px[1], line) <= 5,
        `  the window is ${(t * 100).toFixed(0)}% there, its lines too (${g.px.map(hex).join(' ')}, lines wanted ${hex(line)})`);
}
if (linux) {
  await go(1);
  const px = strip(await frame(), await sb.eval('innerWidth') + 60, 0, 4);
  check(px.every(p => diff(p, rgb(LOAFER.color)) <= 1), `none are left in Loafer's look (${px.map(hex).join(' ')})`);
}

// --- 4: what floats over it, and the other pages ---------------------------
console.log('>> the other pages');
await go(2);
const rows = async (c, x, y, n = 8) => {
  const r = await c.send('Page.captureScreenshot', {format: 'png'});
  return r?.result?.data ? strip(decodePng(Buffer.from(r.result.data, 'base64')), Math.round(x), Math.round(y), n) : [];
};
await sb.eval(`document.querySelector('#urlopen').click(), 1`);
const bar = await page(x => (x.url || '').startsWith('chrome://loafer-commandbar'));
if (bar && await until(() => bar.eval(`document.documentElement.classList.contains('patterned')`))) {
  await sleep(400);
  const y = await bar.eval(`-parseFloat(getComputedStyle(document.body).backgroundPosition.split(', ')[0].split(' ')[1])`);
  const k = kinds(await rows(bar, 2, 0), GREEN);
  check(k === want(y), `the command bar's lines meet the window's (${k}, ${y} down)`);
  await shot('bar', bar);
  await bar.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  bar.close();
} else check(false, 'the command bar is in it');
await br.send('Target.createTarget', {url: 'chrome://loafer-history'});
const history = await page(x => (x.url || '').startsWith('chrome://loafer-history'));
if (history && await until(() => history.eval(`document.documentElement.classList.contains('patterned') && !!document.querySelector('.row')`))) {
  await sleep(300);
  const k = kinds(await rows(history, 2, 0), GREEN);
  check(k === want(0), `history's lines (${k})`);
  await shot('history', history); await shot('history-window');
} else check(false, 'history is in it');
history?.close();

// --- 5: the picker ---------------------------------------------------------
console.log('>> the picker, in Settings');
const settings = await openSettingsWindow(PORT, {group: 'look'});
await settings.send('Emulation.setDeviceMetricsOverride', {width: 1000, height: 760, deviceScaleFactor: 1, mobile: false});
await until(() => settings.eval(`document.querySelectorAll('.themes .row').length === ${THEMES.length}`));
await settings.eval(`document.querySelector('#theme-terminal').click(), 1`);
await until(() => settings.eval(`document.querySelector('#theme-terminal').getAttribute('aria-checked') === 'true'`));
await settings.eval('document.fonts.ready.then(() => 1)');
const cards = await settings.eval(`[...document.querySelectorAll('.themes .row')].map(r => { const q = s => r.querySelector(s), p = q('.theme-pic'), b = p.getBoundingClientRect(), cs = getComputedStyle;
    return {id: r.id, label: q('.row-label').textContent, sub: q('.row-sub').textContent, dots: r.querySelectorAll('.theme-dots > span').length, top: Math.round(b.top), left: Math.round(b.left), h: b.height,
      name: cs(q('.pic-name')).fontFamily.split(',')[0].replaceAll('"', ''), text: cs(p).fontFamily.split(',')[0].replaceAll('"', ''), on: cs(q('.pic-on')).backgroundColor, round: cs(q('.pic-on')).borderTopLeftRadius,
      bg: cs(p).backgroundColor, lines: cs(p).backgroundImage.includes('repeating')}; })`);
check(cards.map(c => c.label).join() === THEMES.map(t => t.name).join() && cards.every((c, i) => c.sub === THEMES[i].description), `a card each: ${cards.map(c => `${c.label}, "${c.sub}"`).join('; ')}`);
check(cards.every((c, i) => c.dots === (THEMES[i].looks.length || 3)), `its looks as dots (${cards.map(c => c.dots).join(', ')})`);
check(cards.every((c, i) => c.top === cards[i - i % 3].top && (i % 3 ? c.left > cards[i - 1].left : c.left === cards[0].left)), 'three to a row');
const [L, O, T] = ['loafer', 'oxford', 'terminal'].map(id => cards[THEMES.findIndex(t => t.id === id)]);
// The faces as CSS has them.
const FONT = {'dm-serif-display': 'DM Serif Display', 'instrument-serif': 'Instrument Serif', 'jetbrains-mono': 'JetBrains Mono',
              'archivo-black': 'Archivo Black', fredoka: 'Fredoka', caveat: 'Caveat'};
const css = h => `rgb(${rgb(h).join(', ')})`;
check(L.bg === css('#1e2b4a') && L.name === 'Open Sans' && L.text === 'Open Sans' && !L.lines && L.round !== '0px', `Loafer's is in its own look inside a page in Brogue (${L.bg}, ${L.name})`);
check(O.bg === css(themeById('oxford').looks[0].bg) && O.name === 'DM Serif Display' && O.text === 'Inter Tight' && !O.lines && O.on === css(themeById('oxford').looks[0].on), `Oxford's in its (${O.name})`);
check(T.bg === css(GREEN.bg) && T.name === 'JetBrains Mono' && T.lines && T.round === '0px' && T.on === css(GREEN.on), `Brogue's in its (${T.name}, lines)`);
// Chosen, pointed at, reached with Tab: a ring round the drawing in the page's
// own text colour, and nothing round or behind the card (LOAF-644).
{
  const RING = id => `(() => { const r = document.querySelector('#theme-${id}'), p = getComputedStyle(r.querySelector('.theme-pic')), c = getComputedStyle(r), probe = document.createElement('i');
      probe.style.color = 'var(--text)'; r.append(probe); const text = getComputedStyle(probe).color; probe.remove();
      return {ring: p.outlineStyle === 'none' ? 'none' : p.outlineWidth + ' ' + (p.outlineColor === text ? 'text' : p.outlineColor), halo: p.boxShadow.includes('9px'), row: c.outlineStyle, fill: c.backgroundColor}; })()`;
  const bare = r => r.row === 'none' && r.fill === 'rgba(0, 0, 0, 0)';
  const chosen = await settings.eval(RING('terminal')), rest = await settings.eval(RING('oxford'));
  check(chosen.ring === '2px text' && !chosen.halo && bare(chosen) && rest.ring === 'none', `the chosen drawing has a ring in the page's text colour, another none (${JSON.stringify(chosen)}, ${rest.ring})`);
  const [hx, hy] = await settings.eval(`(() => { const b = document.querySelector('#theme-oxford .theme-pic').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  await settings.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: hx, y: hy});
  await sleep(300);
  const over = await settings.eval(RING('oxford'));
  check(/^2px color/.test(over.ring) && bare(over), `pointed at, a fainter ring round the drawing and nothing behind the card (${JSON.stringify(over)})`);
  await settings.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 2, y: 2});
  await settings.eval(`document.querySelector('#theme-oxford').focus({focusVisible: true}), 1`);
  await sleep(200);
  const tab = await settings.eval(RING('oxford'));
  check(tab.ring === '2px text' && tab.halo && bare(tab), `reached with Tab, a ring and a halo round the drawing (${JSON.stringify(tab)})`);
  await settings.eval(`document.activeElement.blur(), 1`);
}
const y = await settings.eval(`document.querySelector('.win').getBoundingClientRect().top`);
const k = kinds(await rows(settings, await settings.eval(`document.querySelector('.win').getBoundingClientRect().left + 3`), y + 40), GREEN);
check(k === want(40), `the Settings window has the lines too (${k})`);
await shot('settings', settings, {width: 1000, height: 760});
await settings.eval(`document.querySelector('#theme-loafer').click(), 1`);
await closeSettingsWindow(settings);

console.log('>> the picker, in a space\'s editor');
await go(2);
await sb.eval(`document.querySelector('#space-head').click(), 1`);
await sb.eval(`document.querySelector('#sheet-theme').click(), 1`);
await sb.eval('document.fonts.ready.then(() => 1)');
const menu = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(b => { const a = b.querySelector('.ctx-aa'), cs = getComputedStyle(a);
    return {label: b.querySelector('.ctx-label').textContent, also: b.querySelector('.ctx-also')?.textContent || '', on: b.classList.contains('ctx-on'), face: cs.fontFamily.split(',')[0].replaceAll('"', ''), bg: cs.backgroundColor, w: a.offsetWidth, h: a.offsetHeight}; })`);
check(menu.map(m => m.label).join() === ['Same as everywhere', ...THEMES.map(t => t.name)].join() && menu[0].also === 'Loafer' && menu.slice(1).every(m => !m.also),
      `it lists ${menu.map(m => m.label + (m.also ? ` (${m.also})` : '')).join(', ')}`);
check(menu.filter(m => m.on).map(m => m.label).join() === 'Brogue', 'Brogue is the one chosen');
check(menu.map(m => m.face).join() === ['Open Sans', ...THEMES.map(t => FONT[t.looks[0]?.heading_font] || 'Open Sans')].join() && menu[1 + THEMES.findIndex(t => t.id === 'terminal')].bg === css(GREEN.bg) && menu.every(m => m.w === 30 && m.h === 24), `each beside a sample of it (${menu.map(m => m.face).join(', ')})`);
await shot('menu', sb); await shot('menu-window');
const pick = async label => {
  if (!await sb.eval(`!!document.querySelector('.ctx .ctx-aa')`)) await sb.eval(`document.querySelector('#sheet-theme').click(), 1`);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.querySelector('.ctx-label').textContent === ${JSON.stringify(label)}).click(), 1`);
  await sleep(200);
};
const looks = `[...document.querySelectorAll('#sheet-looks button')].filter(b => b.getClientRects().length).map(b => { const a = getComputedStyle(b.querySelector('.aa'));
    return [b.dataset.look, b.textContent.replace('Aa', ''), a.backgroundColor, a.fontFamily.split(',')[0].replaceAll('"', ''), a.backgroundImage.includes('repeating') ? 'lines' : ''].join(' ').trim(); }).join('; ')`;
const drawn = theme => theme.looks.map(l => `${l.id} ${l.name} ${css(l.bg)} ${FONT[l.heading_font]}${l.mark ? ' lines' : ''}`).join('; ');
await pick('Brogue');
let is = await sb.eval(looks);
check(is === drawn(TERMINAL), `its looks as they are: ${is}`);
await shot('editor', sb);
await pick('Oxford');
is = await sb.eval(looks);
check(is === drawn(themeById('oxford')), `and Oxford's: ${is}`);
await pick('Loafer');
check(await sb.eval(looks) === '' && await sb.eval(`document.documentElement.className.includes('patterned')`) === false, 'none for Loafer, and the lines go');
await sb.eval(`document.querySelector('#sheet-cancel').click(), 1`);
check(!!await until(() => sb.eval(`getComputedStyle(document.documentElement).getPropertyValue('--navy').trim() === '${GREEN.bg}'`)), 'Cancel puts Brogue back');

// --- 6: the hidden sidebar -------------------------------------------------
console.log('>> its own paint, for the hidden sidebar\'s card');
const peek = await sb.eval(`(() => { document.documentElement.classList.add('peek'); document.documentElement.style.setProperty('--navy', '${GREEN.bg}');
    return import('chrome://resources/js/loafer_space_colors.js').then(m => [m.spacePattern('terminal'), m.spacePattern('light', 'terminal', .5), m.spacePattern('terminal', 'terminal-amber', .5), m.spacePattern('light')]); })()`);
await sb.eval(`document.documentElement.classList.remove('peek'), 1`);
check(peek[0].includes(GREEN.mark + 'ff') && peek[1].includes(GREEN.mark + '80') && peek[2].includes(hex(mixed(GREEN.mark, AMBER.mark, .5)) + 'ff') && peek[3] === '', `whole, coming in, between two looks, and none (${peek.map(p => p.slice(26, 35) || 'none').join(', ')})`);


// --- 7: after a restart, with the sidebar hidden ---------------------------
// An empty window's peek stays out by itself.
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
if (linux) {
  const file = path.join(profile, 'Local State'), state = JSON.parse(fs.readFileSync(file));
  state.loafer = {...state.loafer, shell: {...state.loafer?.shell, sidebar_hidden: true}};
  fs.writeFileSync(file, JSON.stringify(state));
  await start();
  await go(3);
  const out = await until(() => sb.eval(`document.documentElement.classList.contains('peek')`));
  const img = await frame();
  const y = Math.round(img.height * .6);
  const k = kinds(strip(img, 40, y), AMBER), beside = kinds(strip(img, img.width - 8, y), AMBER);
  check(out && k === want(y) && beside === want(y), `the hidden sidebar's card has the window's lines, in one with them (${k}, beside it ${beside}, from ${y})`);
  if (SHOTS) fs.copyFileSync(img.file, path.join(SHOTS, 'peek.png'));
  sb.close();
  await quitCleanly(child, LOG, check, 'the browser, started again', () => br.send('Browser.close'));
}
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
