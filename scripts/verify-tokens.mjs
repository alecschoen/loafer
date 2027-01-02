#!/usr/bin/env node
// Platforms: linux win
// Loafer's shared look values (LOAF-586, LOAF-587), the groundwork of themes
// (LOAF-585): chrome://resources/css/loafer_tokens.css.
//
//   - the source: every corner Loafer's pages draw -- the sidebar, the
//     command bar, site controls, Settings and history -- is a shared value,
//     a size scaled by --loafer-corners, or a round shape (0, 50%, 999px,
//     inherit) or a thin bar's 1-2px end -- never a size written in;
//   - the sidebar loads the sheet, and each value comes to today's size --
//     rows 10, the address field and favourites 11, 30 px buttons 8, small
//     ones 7, cards 12, chips 6, a site's icon 5, the page's own card 10;
//   - real rows wear them: New Tab 10, the address field 11, the top bar's
//     buttons 8, the footer's space 8;
//   - --loafer-corners reaches every corner: at 0 nothing in the sidebar is
//     rounded but its round shapes, at 2 New Tab is 20 and the field 22 --
//     and the peek's card, which follows the page's own, doesn't move;
//   - text sizes, lines and shadows (LOAF-587): in the source every text
//     size is a shared one or scaled by --loafer-text-scale (but a letter or
//     symbol drawn as a picture), every 1 px line is --loafer-line-width and
//     every soft shadow a shared one; in the sidebar each text value is
//     today's size and the scale doubles it, the heading font reaches the
//     space's name and not the rows, the line width reaches the divider, and
//     --loafer-shadows at 0 leaves the chosen space's lift with no darkness;
//   - the Settings window loads the sheet too, its card 12 px -- square on
//     Windows, whose own frame rounds the window (LOAF-669) -- and its title
//     takes the heading font.
//
//   node scripts/verify-tokens.mjs <chrome binary> <port>
//
// Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// --- 1: the source ----------------------------------------------------------------------
console.log('>> Loafer\'s pages take their corners from the shared values');
const PAGES = ['loafer_sidebar/sidebar.css', 'loafer_commandbar/commandbar.css', 'loafer_sitecontrols/sitecontrols.css',
               'loafer_settings/settings.css', 'loafer_settings/creator.css', 'loafer_settings/preview.css',
               'loafer_history/history.css', '../../../ui/webui/resources/css/loafer_theme_pic.css'];
const ROUND = new Set(['0', '50%', '999px', '1px', '2px', 'inherit']);
const SHARED = /^(var\(--loafer-radius-[a-z]+\)|calc\(\d+(\.\d+)?px \* var\(--loafer-corners, 1\)\)|calc\(var\(--loafer-radius-page\) \+ (1px|var\(--peek-grow(, 1px)?\))\))$/;
// A value can be several corners, `0 var(--loafer-radius-page) ...`: each part
// on its own, calc() kept whole.
const parts = v => v.trim().match(/calc\([^()]*(?:\([^()]*\)[^()]*)*\)|var\([^()]*\)|[^\s]+/g) || [];
// Each page's corners at least as many as it had when they moved here, so a
// file that stopped being read can't pass by finding none.
const AT_LEAST = {sidebar: 80, commandbar: 40, sitecontrols: 14, settings: 55, creator: 2, preview: 2, history: 14, loafer_theme_pic: 5};
for (const page of PAGES) {
  const file = path.join(HERE, '..', 'overrides', 'chrome', 'browser', 'resources', page);
  const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = [...src.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;}]+)/g)];
  const loose = decls.flatMap(m => parts(m[1]).filter(p => !ROUND.has(p) && !SHARED.test(p)));
  const name = path.basename(page, '.css');
  check(decls.length >= AT_LEAST[name] && loose.length === 0,
        `${name}.css: ${decls.length} corners (at least ${AT_LEAST[name]}), none written in as a size${loose.length ? `: ${[...new Set(loose)].join(', ')}` : ''}`);
}

console.log('>> and their text sizes, lines and shadows');
// Letters and symbols drawn as pictures: sized to their box.
const PICTURE = /(\.fi|\.ic|\.pill-ic|\.pav|\.fav|\.is-emoji|\.pick|\.pg|\.wl-pg|\.profile-av|\.big|\.end|\.wl-end|\.qs-tile|\.qs-space-preview\.themed)$/;
// A theme shown where it is picked: a picture of it, its edge a swatch's.
const SAMPLE = /(\.aa|\.ctx-aa|\.theme-pic|\.pic-name|\.theme-dots > span|\.theme-preview|\.colour-sample|\.qs-look-dot)$/;
const TEXT = /^(var\(--loafer-text-[a-z]+\)|calc\(\d+(\.\d+)?px \* var\(--loafer-text-scale, 1\)\)|inherit)$/;
// history's #more is what its list watches to load more, not a line.
const NOT_A_LINE = new Set(['#more']);
const TEXT_AT_LEAST = {sidebar: 42, commandbar: 30, sitecontrols: 20, settings: 30, creator: 3, preview: 0, history: 14, loafer_theme_pic: 0};
for (const page of PAGES) {
  const file = path.join(HERE, '..', 'overrides', 'chrome', 'browser', 'resources', page);
  const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const name = path.basename(page, '.css');
  let texts = 0;
  const loose = [];
  for (const [, selectors, body] of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = selectors.trim().replace(/\s+/g, ' ').split(', ');
    for (const [, prop, raw] of body.matchAll(/(?<![\w-])([\w-]+)\s*:\s*([^;]+);/g)) {
      const v = raw.trim().replace(/\s+/g, ' ');
      const bad = () => loose.push(`${sels[0]} {${prop}: ${v}}`);
      if (prop === 'font-size') {
        if (sels.every(x => PICTURE.test(x) || SAMPLE.test(x))) continue;
        texts++;
        if (!TEXT.test(v)) bad();
      } else if (prop === 'font') {
        if (v !== 'inherit') bad();
      } else if (/^(border(-(top|right|bottom|left))?(-width)?|outline(-width)?)$/.test(prop)) {
        // A scrollbar thumb's border is see-through: the air round it.
        if (/(^| )1px( |$)/.test(v) && !selectors.trim().endsWith('::-webkit-scrollbar-thumb')) bad();
      } else if ((prop === 'height' || prop === 'width') && v === '1px') {
        if (!NOT_A_LINE.has(sels[0])) bad();
      } else if (prop === 'box-shadow' || prop === '--lift') {
        if (sels.every(x => SAMPLE.test(x))) continue;
        // Each layer's lengths: x, y, blur, spread. A blur, or a 1 px spread.
        const layers = v.split(/,(?![^(]*\))/).map(l => l.trim().replace(/^inset /, '').split(' '));
        if (layers.some(l => parseFloat(l[2]) > 0 || l[3] === '1px')) bad();
      }
    }
  }
  check(texts >= TEXT_AT_LEAST[name] && loose.length === 0,
        `${name}.css: ${texts} text sizes (at least ${TEXT_AT_LEAST[name]}), no size, line or shadow written in${loose.length ? `: ${loose.slice(0, 6).join('; ')}` : ''}`);
}

// --- 2: the browser ---------------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-tokens-'));
const LOG = path.join(TMP, 'chrome.log');
const profile = path.join(TMP, 'p');
fs.mkdirSync(profile);
let exited = false;
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,900', 'about:blank',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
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
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 15000);
if (!t) { check(false, 'the sidebar page is there'); process.exit(1); }
const sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
await until(() => sb.eval(`!!document.querySelector('.sp') && !!document.querySelector('.newtab')`), 10000);

console.log('>> the sidebar loads the sheet, and each value is today\'s size');
check(await sb.eval(`[...document.styleSheets].some(s => (s.href || '').endsWith('/css/loafer_tokens.css') && s.cssRules.length > 0)`),
      'chrome://resources/css/loafer_tokens.css is loaded, with its rules');
// What a value comes to on an element that uses it.
const RESOLVE = token => `(() => {
  const el = document.createElement('div');
  el.style.borderTopLeftRadius = 'var(${token})';
  document.body.append(el);
  const v = getComputedStyle(el).borderTopLeftRadius;
  el.remove();
  return v;
})()`;
const SIZES = {md: 10, field: 11, button: 8, sm: 7, lg: 12, xs: 6, icon: 5, page: 10};
for (const [name, px] of Object.entries(SIZES)) {
  const v = await sb.eval(RESOLVE(`--loafer-radius-${name}`));
  check(v === `${px}px`, `--loafer-radius-${name} is ${px}px (${v})`);
}

console.log('>> real rows wear them');
const RADIUS = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e).borderTopLeftRadius : 'none'; })()`;
const ROWS = {'.newtab': 10, '#urlchip': 11, '#menu': 8, '.sp': 8};
const at = async () => Object.fromEntries(await Promise.all(Object.keys(ROWS).map(async s => [s, await sb.eval(RADIUS(s))])));
let now = await at();
for (const [sel, px] of Object.entries(ROWS)) check(now[sel] === `${px}px`, `${sel} is ${px}px (${now[sel]})`);
const PEEK = `getComputedStyle(document.body, '::before').borderTopRightRadius`;
const peek1 = await sb.eval(`(() => { document.documentElement.classList.add('peek'); const v = ${PEEK}; document.documentElement.classList.remove('peek'); return v; })()`);
check(peek1 === '10px', `the peek's card follows the page's own 10px (${peek1})`);

console.log('>> --loafer-corners reaches every corner');
// Every element's four corners, but the round shapes and thin ends a scale
// never touches.
const LEFT = `(() => {
  const keep = new Set(['0px', '50%', '999px', '1px', '2px']);
  const out = [];
  for (const el of document.querySelectorAll('*')) {
    if (el.closest('.aa')) continue;  // a theme's sample has its own
    const cs = getComputedStyle(el);
    for (const c of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) {
      const v = cs['border' + c + 'Radius'].split(' ')[0];
      if (!keep.has(v)) { out.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) + ' ' + v); break; }
    }
  }
  return out;
})()`;
await sb.eval(`document.documentElement.style.setProperty('--loafer-corners', '0')`);
const left = await sb.eval(LEFT);
check(Array.isArray(left) && left.length === 0, `at 0 nothing is rounded but its round shapes${left?.length ? `: ${left.slice(0, 8).join('; ')}` : ''}`);
await sb.eval(`document.documentElement.style.setProperty('--loafer-corners', '2')`);
now = await at();
check(now['.newtab'] === '20px' && now['#urlchip'] === '22px', `at 2 New Tab is 20px and the field 22px (${now['.newtab']}, ${now['#urlchip']})`);
const peek2 = await sb.eval(`(() => { document.documentElement.classList.add('peek'); const v = ${PEEK}; document.documentElement.classList.remove('peek'); return v; })()`);
check(peek2 === '10px', `the peek's card stays on the page's own 10px (${peek2})`);
await sb.eval(`document.documentElement.style.removeProperty('--loafer-corners')`);
now = await at();
check(now['.newtab'] === '10px', `back to 1, New Tab is 10px again (${now['.newtab']})`);

console.log('>> text sizes, the heading font, lines and shadows');
const STYLE = (sel, prop) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e)[${JSON.stringify(prop)}] : 'none'; })()`;
const set = (name, value) => sb.eval(`document.documentElement.style.setProperty(${JSON.stringify(name)}, ${JSON.stringify(value)}), 1`);
const unset = name => sb.eval(`document.documentElement.style.removeProperty(${JSON.stringify(name)}), 1`);
const TEXTS = {tiny: 10, caption: 11, note: 11.5, small: 12, menu: 12.5, row: 13, large: 14, title: 15, input: 16};
const textAt = async name => sb.eval(`(() => { const el = document.createElement('div'); el.style.fontSize = 'var(--loafer-text-${name})';
  document.body.append(el); const v = getComputedStyle(el).fontSize; el.remove(); return v; })()`);
for (const [name, px] of Object.entries(TEXTS)) {
  const v = await textAt(name);
  check(v === `${px}px`, `--loafer-text-${name} is ${px}px (${v})`);
}
const row1 = await sb.eval(STYLE('.newtab', 'fontSize'));
await set('--loafer-text-scale', '2');
const row2 = await sb.eval(STYLE('.newtab', 'fontSize'));
await unset('--loafer-text-scale');
check(row1 === '13px' && row2 === '26px', `New Tab's text is 13px, and 26 at a scale of 2 (${row1}, ${row2})`);

const same = await sb.eval(`getComputedStyle(document.querySelector('.space-name')).fontFamily === getComputedStyle(document.body).fontFamily`);
check(same === true, 'the space\'s name is in the interface font');
await set('--loafer-heading-font', 'monospace');
const head = await sb.eval(STYLE('.space-name', 'fontFamily')), rowFont = await sb.eval(STYLE('.newtab', 'fontFamily'));
await unset('--loafer-heading-font');
check(head === 'monospace' && rowFont !== 'monospace', `a heading font reaches the space's name, not New Tab (${head}; ${rowFont})`);

const line1 = await sb.eval(STYLE('.divider .rule', 'height'));
await set('--loafer-line-width', '3px');
const line3 = await sb.eval(STYLE('.divider .rule', 'height'));
await unset('--loafer-line-width');
check(line1 === '1px' && line3 === '3px', `the divider is 1px, and 3 with the line width at 3 (${line1}, ${line3})`);

const lift1 = await sb.eval(STYLE('.sp.on', 'boxShadow'));
await set('--loafer-shadows', '0');
const lift0 = await sb.eval(STYLE('.sp.on', 'boxShadow'));
await unset('--loafer-shadows');
check(lift1 === 'rgba(0, 0, 0, 0.4) 0px 1px 2px 0px' && lift0 === 'rgba(0, 0, 0, 0) 0px 1px 2px 0px',
      `the chosen space's lift is today's, and has no darkness at 0 (${lift1}; ${lift0})`);
sb.close();

console.log('>> the Settings window loads them too');
const st = await openSettingsWindow(PORT, {});
if (!st) check(false, 'the Settings window opened');
else {
  check(await st.eval(`[...document.styleSheets].some(s => (s.href || '').endsWith('/css/loafer_tokens.css') && s.cssRules.length > 0)`),
        'the Settings page has loafer_tokens.css, with its rules');
  if (BIN.endsWith('loafer-vm.mjs')) {
    // Windows' own frame has the corners and the shadow (LOAF-669): the page
    // is square in it, once told so (html.flat), and its card's own corner,
    // which 'flat' covers, is still the shared one.
    await until(() => st.eval(`document.documentElement.classList.contains('flat')`));
    const [flat, own] = await st.eval(`(() => { const h = document.documentElement, was = h.classList.contains('flat');
      const r = () => getComputedStyle(document.querySelector('.win')).borderTopLeftRadius;
      const flat = was ? r() : 'not flat'; h.classList.remove('flat'); const own = r(); h.classList.toggle('flat', was); return [flat, own]; })()`) || [];
    check(flat === '0px', `its card is square in Windows' own frame (${flat})`);
    check(own === '12px', `its card's own corner, without that, is 12px (${own})`);
  } else {
    const card = await st.eval(RADIUS('.win'));
    check(card === '12px', `its card is 12px (${card})`);
  }
  const title = await st.eval(`(() => { document.documentElement.style.setProperty('--loafer-heading-font', 'monospace');
    const v = getComputedStyle(document.querySelector('.title')).fontFamily; document.documentElement.style.removeProperty('--loafer-heading-font'); return v; })()`);
  check(title === 'monospace', `its title takes the heading font (${title})`);
  await closeSettingsWindow(st);
}

const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
