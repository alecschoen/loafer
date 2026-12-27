#!/usr/bin/env node
// Platforms: linux win
// The line with the space's name (LOAF-597), in every theme:
//
//   - a name that doesn't fit at its size is drawn smaller, whole, down to
//     60% of it, and only then cut short with "…"; one that fits keeps its
//     size; the same as the sidebar narrows and widens, and for "Downloads";
//   - a space on another profile than the default has that profile's first
//     letter after the name, in the shape and colour the theme has for it and
//     readable on what is under it (LOAF-608), whatever the profile's
//     name, and none on the default;
//   - a space sliding in has all of it exactly where it stays: before, its
//     profile was missing there and the name jumped at the end;
//   - Settings > Profiles' "Show the profile beside a space's name" takes the
//     circle away in every window at once, and brings it back; on to start,
//     and kept across a restart.
//
// A name's tails and accents are drawn whole.
//
//   node scripts/verify-space-head.mjs <chrome binary> <port> [picture dir]
//
// Its own browser and profile, twice.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {THEMES} from './lib/themes.mjs';
import {decodePng, diff} from './lib/png.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); }
  return null;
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
  c.eval = async expression => {
    const r = await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (r?.result?.exceptionDetails) console.log('   (page:', r.result.exceptionDetails.exception?.description?.slice(0, 200), ')');
    return r?.result?.result?.value;
  };
  return c;
}

// Three spaces in each theme: one that fits on the default profile, one that
// doesn't quite, on another, and one that can't.
const PROFILES = [{id: 1, name: 'Work account', color: '#c0504d'}, {id: 2, name: 'Élan', color: '#2e8b57'}];
const NAMES = ['Home', 'MS Admin', 'Everything about the garden and the shed'];
const SPACES = THEMES.flatMap((t, n) => NAMES.map((name, i) => ({
  id: n * 3 + i + 1, name, emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', theme: t.id, ...(t.looks?.length ? {look: t.looks[0].id} : {}),
  profile: i === 1 ? 1 : i === 2 ? 2 : 0, folders: [], pins: []})));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-space-head-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 60, spaces: SPACES, favorites: [], profiles: PROFILES, next_profile_id: 3}}}));
let child, br, sb;
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function start() {
  child = spawn(BIN, [
    ...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1200'] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!t) { check(false, 'the sidebar page is there'); process.exit(1); }
  sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${SPACES.length}`), 10000);
}
const quit = async () => { sb.close(); await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close')); };
const go = async id => {
  // Again while a swipe before it still lands.
  const ok = await until(async () => {
    if (await sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}' && !document.querySelector('.swipe-ghost')`)) return true;
    await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
    await sleep(150);
    return false;
  });
  if (!ok) check(false, `space ${id} came on screen`);
  await sb.eval('document.fonts.ready.then(() => new Promise(f => setTimeout(() => f(1), 120)))');
};

// A name as drawn: its size, the size it has unshrunk, and whether all of it shows.
const NAME = s => `(() => { const e = document.querySelector('${s}'), t = document.createRange(); t.selectNodeContents(e);
  const size = parseFloat(getComputedStyle(e).fontSize), own = e.style.fontSize; e.style.fontSize = ''; const full = parseFloat(getComputedStyle(e).fontSize), room = () => e.getBoundingClientRect().width - parseFloat(getComputedStyle(e).paddingRight), fits = t.getBoundingClientRect().width <= room() + .02;
  e.style.fontSize = own; const over = t.getBoundingClientRect().width - room();
  return {size, full, fits, whole: over <= .02, clipped: getComputedStyle(e).textOverflow === 'ellipsis' && getComputedStyle(e).overflow === 'hidden'}; })()`;
// Everything on the name's line, and where, from the left of |root|.
const LINE = root => `(() => { const r = ${root}, w = r === document ? 0 : r.getBoundingClientRect().left, h = r === document ? r.querySelector('#space-head') : r.querySelector('.space-head');
  return h ? [...h.children].filter(e => e.getClientRects().length).map(e => { const b = e.getBoundingClientRect(); return e.className.split(' ')[0] + ' ' + [b.left - w, b.top, b.width, b.height].map(v => Math.round(v * 2) / 2).join(' ') + ' ' + parseFloat(getComputedStyle(e).fontSize); }) : []; })()`;
const CHIP = `(() => { const e = document.querySelector('#space-profile'), b = e.getBoundingClientRect(), s = getComputedStyle(e); return e.getClientRects().length ? {text: e.textContent, w: b.width, h: b.height, round: s.borderRadius, bg: s.backgroundColor, ink: s.color, edge: parseFloat(s.borderTopWidth)} : null; })()`;
const css = h => `rgb(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;
// The icon as |theme| has it (LOAF-608): its shape, its colour, and that it
// can be seen on what is under it.
const PARTS_OF = theme => ({profile: 'circle', profile_color: 'profile', ...theme.parts});
const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const apart = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
function drawnAs(chip, theme, own) {
  const {profile, profile_color, names} = PARTS_OF(theme), look = theme.looks[0], accent = look && css(look.accent);
  const under = names === 'banner' ? accent : css(look?.bg || '#1e2b4a');
  const none = chip.bg === 'rgba(0, 0, 0, 0)', edge = Math.max(0, theme.values.lines - 1), size = 18 + 1.5 * edge;
  if (profile === 'ring' || profile === 'letter') {
    // A line's colour can be moved towards the text's to be seen.
    return none && apart(chip.ink, under) >= 3.5 &&
        (profile === 'ring' ? chip.w === 19 && chip.h === 19 && chip.round === '50%' && chip.edge >= 1 : chip.edge === 0 && chip.w >= 14 && chip.h > 10);
  }
  const fill = profile_color === 'theme' && accent && names !== 'banner' ? accent : css(own);
  return chip.bg === fill && apart(chip.ink, fill) >= 3 && (profile === 'circle' ? chip.w === 18 && chip.h === 18 && chip.round === '50%' :
      chip.w === size && chip.h === size && chip.edge === edge && chip.round !== '50%');
}

await start();
for (const [n, theme] of THEMES.entries()) {
  console.log(`>> ${theme.name || theme.id}`);
  const bad = [], sizes = [], lines = {};
  for (const [i, name] of NAMES.entries()) {
    const id = n * 3 + i + 1;
    await go(id);
    const got = await sb.eval(NAME('#space-head .space-name')), chip = await sb.eval(CHIP);
    lines[id] = await sb.eval(LINE('document'));
    sizes.push(`${name.split(' ')[0]} ${got.size} of ${got.full}`);
    if (got.fits ? got.size !== got.full : got.size >= got.full) bad.push(`${name}: ${got.size} of ${got.full}, though it ${got.fits ? 'fits' : 'does not fit'}`);
    if (i < 2 && !got.whole) bad.push(`${name} is cut short`);
    if (got.size < got.full * .6 - .01 || !got.clipped) bad.push(`${name} at ${got.size}`);
    if (i === 2 && got.whole) bad.push('the longest fits, so nothing is proven');
    const p = PROFILES.find(x => x.id === i);
    if (p ? !chip || chip.text !== p.name[0] || !drawnAs(chip, theme, p.color) : chip) bad.push(`${name}'s profile ${JSON.stringify(chip)}`);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, {recursive: true});
      const r = await sb.send('Page.captureScreenshot', {format: 'png', clip: {x: 0, y: 0, width: 240, height: 260, scale: 2}});
      fs.writeFileSync(path.join(SHOTS, `head-${theme.id}-${i}.png`), Buffer.from(r.result.data, 'base64'));
    }
  }
  check(!bad.length, `names and profiles: ${sizes.join(', ')}${bad.length ? `; but ${bad.join('; ')}` : ''}`);
  // Tails and accents: drawn the same with nothing cutting them off.
  const drawn = async overflow => {
    await sb.eval(`(() => { const e = document.querySelector('#space-head .space-name'); e.textContent = 'Ågjy'; e.style.fontSize = ''; e.style.overflow = '${overflow}'; return new Promise(f => setTimeout(() => f(1), 150)); })()`);
    return (await sb.send('Page.captureScreenshot', {format: 'png', clip: {x: 0, y: 100, width: 240, height: 180, scale: 2}})).result.data;
  };
  await go(n * 3 + 1);
  const [cut, free] = [await drawn(''), await drawn('visible')];
  await sb.eval(`(() => { const e = document.querySelector('#space-head .space-name'); e.textContent = ${JSON.stringify(NAMES[0])}; e.style.overflow = ''; })()`);
  // By eye, not byte by byte: on Windows one see-through pixel can differ. A
  // tail cut off is a row of them.
  const [p, f] = [cut, free].map(d => decodePng(Buffer.from(d, 'base64')));
  let off = 0;
  for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) if (diff(p.px(x, y), f.px(x, y)) > 8) off++;
  check(cut.length > 1000 && p.width === f.width && p.height === f.height && off <= 2, 'a name\'s tails and accents are drawn whole');
  // From the second to the third, both on a profile: the sliding one is where it stays.
  await go(n * 3 + 2);
  const at = await sb.eval(`(() => { const r = document.querySelector('body > .lists').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * .8]; })()`);
  const mouse = (type, x) => sb.send('Input.dispatchMouseEvent', {type, x, y: at[1], button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1});
  await mouse('mousePressed', at[0]);
  for (const dx of [-20, -50, -80]) { await mouse('mouseMoved', at[0] + dx); await sleep(40); }
  const slid = await until(() => sb.eval(`document.querySelector('.swipe-ghost .space-head') ? ${LINE(`document.querySelector('.swipe-ghost')`)} : null`), 3000);
  await sleep(100);
  const ghost = slid && await sb.eval(LINE(`document.querySelector('.swipe-ghost')`));
  await sb.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await mouse('mouseReleased', at[0]);
  await sleep(200);
  const stays = lines[n * 3 + 3];
  check(!!ghost?.length && ghost.join() === stays.join(), `sliding in, the line is where it stays${ghost?.join() === stays.join() ? ` (${ghost.length} things on it)` : `: ${JSON.stringify(ghost)} against ${JSON.stringify(stays)}`}`);
}

console.log('>> the sidebar\'s width');
{
  const id = THEMES.findIndex(t => t.id === 'oxford') * 3 + 2;
  await go(id);
  const was = await sb.eval(NAME('#space-head .space-name'));
  await sb.eval(`document.querySelector('#space-head').style.width = '150px', new Promise(f => setTimeout(() => f(1), 200))`);
  const narrow = await sb.eval(NAME('#space-head .space-name'));
  await sb.eval(`document.querySelector('#space-head').style.width = '420px', new Promise(f => setTimeout(() => f(1), 200))`);
  const wide = await sb.eval(NAME('#space-head .space-name'));
  await sb.eval(`document.querySelector('#space-head').style.width = '', new Promise(f => setTimeout(() => f(1), 200))`);
  check(narrow.size < was.size && wide.size === wide.full && wide.full > was.size, `"MS Admin" in Oxford: ${was.size} px, narrower ${narrow.size}, wider ${wide.size} of ${wide.full}`);
}

console.log('>> "Downloads"');
for (const [n, theme] of THEMES.entries()) {
  await go(n * 3 + 1);
  await sb.eval(`document.querySelector('#downloads').click(), 1`);
  await until(() => sb.eval(`document.body.classList.contains('dl-open')`));
  await sb.eval('document.fonts.ready.then(() => new Promise(f => setTimeout(() => f(1), 150)))');
  const got = await sb.eval(NAME('.dl-head > .space-name'));
  check(got.whole && (got.fits ? got.size === got.full : got.size < got.full), `${theme.id}: whole at ${got.size} of ${got.full}`);
  await sb.eval(`document.querySelector('#dl-back').click(), 1`);
  await until(() => sb.eval(`!document.body.classList.contains('dl-open')`));
}

console.log('>> the switch in Settings');
{
  await go(2);
  const s = await openSettingsWindow(PORT, {group: 'profiles'});
  const TOGGLE = `document.querySelector('#pref-showSpaceProfile')`;
  await until(() => s.eval(`!!${TOGGLE}`));
  const on = () => s.eval(`(() => { const t = ${TOGGLE}, e = t.matches('[role=switch], input') ? t : t.querySelector('[role=switch], input'); return e.getAttribute('aria-checked') ?? String(e.checked); })()`);
  const press = () => s.eval(`(() => { const t = ${TOGGLE}; (t.matches('[role=switch], input') ? t : t.querySelector('[role=switch], input')).click(); return 1; })()`);
  check(await until(async () => await on() === 'true'), 'on to start');
  await press();
  check(await until(async () => !await sb.eval(CHIP), 3000) !== null, 'off, the circle is gone at once');
  await press();
  check(!!await until(() => sb.eval(CHIP), 3000), 'on, it is back');
  await press();
  await until(async () => !await sb.eval(CHIP), 3000);
  await closeSettingsWindow(s);
}
await quit();
await start();
await go(2);
check(!await sb.eval(CHIP), 'after a restart it is still off');
await quit();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
