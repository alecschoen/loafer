#!/usr/bin/env node
// Platforms: linux win
// A space's colour becomes its shades by one rule, written twice (LOAF-588):
// for Loafer's pages in chrome://resources/js/loafer_space_colors.js, and in
// C++ for native menus, prompts and Chromium's own pages (GlowShades() and the
// page mixer in loafer_space_color_mixer.cc, SpacesService::SidebarDarkText()).
// This feeds both the same spaces and compares them, so one changed without
// the other fails:
//
//   - solid colours dark, mid, light and nearly white; gradients whose ends
//     agree and disagree about the text; and the text forced light and dark;
//   - the sidebar wears exactly what the shared module works out;
//   - Chromium's history page, coloured natively in each space, has the same
//     text colour, and the same field, pill, hover and line, laid over the
//     page's shade (the space 7% towards black) -- or, on a gradient, the same
//     see-through overlays;
//   - every theme's looks (LOAF-589, LOAF-594) the same, over the space's own
//     colour, each with its text's own light or dark;
//   - in the source, no page has a copy of the rule again.
//
// Known and left alone: natively, second-line text on a page is the text at
// 70%, 62% in Loafer's pages; and a nearly white space's native menus tint
// the chosen row 9% dark, where a page draws a white card with a shadow.
//
//   node scripts/verify-space-colors.mjs <chrome binary> <port>
//
// Its own browser, one throwaway profile with all the spaces.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {LOOKS} from './lib/themes.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}

// --- the source: one copy ---------------------------------------------------------------
console.log('>> the rule is in one place for Loafer\'s pages');
{
  const dir = path.join(HERE, '..', 'overrides', 'chrome', 'browser', 'resources');
  const ts = fs.readdirSync(dir, {recursive: true}).map(String).filter(f => f.startsWith('loafer_') && f.endsWith('.ts'));
  // The gamma curve, the 0.45 line and the near-white test: what a copy can't
  // do without. (Site controls weighs plain channels, to tell whether the text
  // it was given is light: a question about the text, not a space's shades.)
  const copies = ts.filter(f => /1\.055|> 0?\.45\b|>= 240\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  const users = ts.filter(f => fs.readFileSync(path.join(dir, f), 'utf8').includes('//resources/js/loafer_space_colors.js'));
  check(ts.length > 20 && copies.length === 0, `${ts.length} scripts, none with its own copy${copies.length ? `: ${copies.join(', ')}` : ''}`);
  check(['loafer_sidebar', 'loafer_settings', 'loafer_history'].every(p => users.some(u => u.startsWith(p))),
        `the sidebar, Settings and history use the shared one (${users.join(', ')})`);
}

// --- the browser ------------------------------------------------------------------------
const SPACES = [
  ['navy', '#1e2b4a', 'auto', ''], ['blue', '#5b8def', 'auto', ''], ['green', '#4fb286', 'auto', ''],
  ['lemon', '#ffff99', 'auto', ''], ['sand', '#f3f2ee', 'auto', ''], ['white', '#ffffff', 'auto', ''],
  ['black', '#000000', 'auto', ''],
  ['blue, dark text', '#5b8def', 'dark', ''], ['lemon, light text', '#ffff99', 'light', ''],
  ['two dark ends', '#1c314e', 'auto', '#6b3a4a'], ['two light ends', '#ffe0b0', 'auto', '#cfe8d0'],
  ['ends that disagree', '#1c314e', 'auto', '#f2d479'], ['ends that disagree, light text', '#5b8def', 'light', '#ffff99'],
].map(([name, color, text, color2], i) => ({id: i + 1, name, color, text, color2}));
// The themes' looks (LOAF-589), on spaces whose own colours are another's.
for (const {theme, look} of LOOKS) {
  SPACES.push({id: SPACES.length + 1, name: `${theme.name}, ${look.name}`, color: look.bg, text: look.id, color2: look.bg2 || '', look,
               saved: {color: '#5b8def', color2: '#ffe0b0', text: 'light', theme: theme.id, look: look.id, oxford_gold: look.id === 'oxford-gold'}});
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-space-colors-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, favorites: [], next_id: SPACES.length + 1,
  spaces: SPACES.map(s => ({id: s.id, name: s.name, emoji: '', color: s.color, color2: s.color2, text: s.text, folders: [], pins: [], ...s.saved}))}}}));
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

// --- colours ----------------------------------------------------------------------------
// [r, g, b, a] of "#rrggbb", "#rrggbbaa" and "rgba(r, g, b, a)".
function parse(v) {
  const h = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v || '');
  if (h) return [...[0, 2, 4].map(i => parseInt(h[1].slice(i, i + 2), 16)), h[2] ? parseInt(h[2], 16) / 255 : 1];
  const mix = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, transparent\)$/i.exec(v || '');
  if (mix) return [...parse(mix[1]).slice(0, 3), +mix[2] / 100];
  const m = /^rgba?\(([^)]+)\)$/.exec(v || '');
  if (!m) return null;
  const n = m[1].split(',').map(Number);
  return [n[0], n[1], n[2], n[3] ?? 1];
}
const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
const near = (a, b, by) => !!a && !!b && [0, 1, 2].every(i => Math.abs(a[i] - b[i]) <= by);
const hex = c => c ? '#' + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('') + (c[3] !== undefined && c[3] < 1 ? ` at ${c[3].toFixed(2)}` : '') : 'none';

// The shared module's shades for a colour, as the page itself works them out.
const shades = (color, text, color2) => sb.eval(`import('chrome://resources/js/loafer_space_colors.js').then(m =>
    Object.fromEntries(m.spaceShades(${JSON.stringify(color)}, ${JSON.stringify(text)}, ${JSON.stringify(color2)})))`);
const NATIVE = {field: '--color-sys-base', pill: '--color-sys-tonal-container', hover: '--color-sys-state-header-hover', line: '--color-sys-divider'};
for (const s of SPACES) {
  console.log(`>> ${s.name}: ${s.color}${s.color2 ? ` to ${s.color2}` : ''}, text ${s.text}`);
  await sb.eval(`document.querySelector('.sp[data-space="${s.id}"]').click(), 1`);
  const want = await shades(s.color, s.text, s.color2);
  if (!want) { check(false, 'the shared module answers'); continue; }
  if (s.look) {
    check(want['--text'] === s.look.on && want['--text-dim'] === s.look.dim && want['--line'] === s.look.line,
          `the shared module has the look's own colours (${want['--text']}, ${want['--text-dim']}, ${want['--line']})`);
  }
  const wears = await until(() => sb.eval(`(() => { const st = document.documentElement.style; const w = ${JSON.stringify(want)};
      return Object.keys(w).every(k => st.getPropertyValue(k).trim() === w[k]); })()`), 5000);
  check(wears === true, `the sidebar wears the shared module's ${Object.keys(want).length} shades`);

  const made = await br.send('Target.createTarget', {url: 'chrome://history'});
  const id = made?.result?.targetId;
  const target = await until(async () => (await targets()).find(x => x.id === id), 8000);
  const page = target ? cdp(target.webSocketDebuggerUrl) : null;
  if (page) await page.ready;
  const got = page && await until(() => page.eval(`(() => { const s = getComputedStyle(document.documentElement);
      const v = k => s.getPropertyValue(k).trim();
      return v('--color-sys-on-surface') && ${JSON.stringify(NATIVE)} && {text: v('--color-sys-on-surface'),
        ...Object.fromEntries(Object.entries(${JSON.stringify(NATIVE)}).map(([n, k]) => [n, v(k)]))}; })()`), 10000);
  if (!got) { check(false, 'Chromium\'s history page has its colours'); page?.close(); continue; }
  check(near(parse(got.text), parse(want['--text']), 1), `the native text colour is the same (${got.text}, ${want['--text']})`);

  // Natively the shades are laid over the page, the space 7% towards black, and
  // the rule asked about that colour with the text already settled.
  // A theme's page is the space's own colour, set off by a line.
  const text = s.look ? s.text : want['--text'] === '#0E1621' ? 'dark' : 'light';
  const under = parse(want['--navy']).slice(0, 3).map(v => s.look ? v : v * 0.93);
  const pageHex = '#' + under.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const rule = await shades(pageHex, text, '');
  for (const name of Object.keys(NATIVE)) {
    const mine = parse(rule[`--${name}`]), theirs = parse(got[name]);
    // On a gradient the page's shades are see-through, as Loafer's own are.
    const ok = theirs && theirs[3] < 1 ? near(theirs, mine, 1) && Math.abs(theirs[3] - mine[3]) <= 0.01
                                       : near(theirs, over(mine, under), 2);
    check(ok, `the native ${name} is the same (${hex(theirs)}, want ${theirs && theirs[3] < 1 ? hex(mine) : hex(over(mine, under))})`);
  }
  page.close();
  await br.send('Target.closeTarget', {targetId: id});
}
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
