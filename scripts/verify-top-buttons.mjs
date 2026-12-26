#!/usr/bin/env node
// Platforms: linux win
// The sidebar's menu row beside the window's buttons or under them (LOAF-597):
// one setting for every space, in Settings > Look and feel, no theme's.
//
//   - on a new profile it is on two lines, and the address is at one height in
//     every theme, so nothing moves with a switch between two;
//   - "One line" in Settings takes it up in every window at once, the address
//     again at one height in every theme, higher than before;
//   - Settings shows which it is, and after a restart it still is, from the
//     first paint on;
//   - making a theme shows it as it is set, and has no choice for it.
//
//   node scripts/verify-top-buttons.mjs <chrome binary> <port>
//
// Its own browser, twice.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {THEMES} from './lib/themes.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, linux = !/loafer-vm\.mjs$|\.exe$/.test(BIN);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(80); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-top-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 90, favorites: [],
  spaces: THEMES.map((t, i) => ({id: i + 1, name: 'Studio', emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', theme: t.id, look: t.looks[0]?.id || '', folders: [], pins: []}))}}}));
let child, br, sb;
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
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const list = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.target = t.id; return c; };
const isSidebar = x => (x.url || '').startsWith('chrome://loafer-sidebar');
async function start() {
  child = spawn(BIN, [
    ...(linux ? ['--ozone-platform=headless'] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  const version = await until(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(), 30000);
  if (!version) { check(false, 'the browser came up'); process.exit(1); }
  br = cdp(version.webSocketDebuggerUrl); await br.ready;
  sb = await attach(await until(async () => (await list()).find(isSidebar), 15000));
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${THEMES.length}`));
}
// Where the address starts, and whether the menu is beside the window's
// buttons; those are the frame's own on Windows.
const TOP = `(() => { const box = s => document.querySelector(s).getBoundingClientRect(), r = document.documentElement;
  const wc = box('#wincontrols'), menu = box('#menu');
  return {address: Math.round(box('.urlchip').top * 2) / 2, text: Math.round((box('.urlchip .host').top + box('.urlchip .host').bottom)) / 2, one: r.classList.contains('top-one'),
          beside: wc.width ? menu.top < wc.bottom - 8 : null}; })()`;
async function everywhere(one, said) {
  const seen = [];
  for (const [i, theme] of THEMES.entries()) {
    await sb.eval(`document.querySelector('.sp[data-space="${i + 1}"]').click(), 1`);
    await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${i + 1}'`));
    await sb.eval('document.fonts.ready.then(() => 1)');
    await sleep(200);
    seen.push({name: theme.name, ...await sb.eval(TOP)});
  }
  const at = seen.map(s => s.address);
  check(seen.every(s => s.one === one && (s.beside === null || s.beside === one)) && Math.max(...at) - Math.min(...at) <= .5,
        `${said}: the address at one height in every theme (${seen.map(s => `${s.name} ${s.address}`).join(', ')})`);
  return at[0];
}
const chosen = s => s.eval(`document.querySelector('#top-buttons .on')?.textContent`);

await start();
console.log('>> two lines to start');
const two = await everywhere(false, 'under the window\'s buttons');
let settings = await openSettingsWindow(PORT, {group: 'look'});
check(await until(() => chosen(settings)) === 'Two lines', `Settings says "${await chosen(settings)}"`);

console.log('>> one line');
const had = (await list()).filter(isSidebar).map(t => t.id);
await br.send('Target.createTarget', {url: 'about:blank', newWindow: true});
const second = await attach(await until(async () => (await list()).find(t => isSidebar(t) && !had.includes(t.id))));
await until(() => second.eval(`!!document.querySelector('.urlchip')?.getClientRects().length`));
await settings.eval(`document.querySelector('#top-buttons [data-value="one"]').click(), 1`);
check(!!await until(async () => (await sb.eval(TOP)).one && (await second.eval(TOP)).one, 3000), 'chosen in Settings, it goes up in both windows at once');
second.close();
const one = await everywhere(true, linux ? 'beside the window\'s buttons' : 'in the window\'s buttons\' row');
check(linux ? one < two - 15 : one <= two, `with more room under it (${one}, not ${two})`);
await settings.eval(`document.querySelector('#make-theme').click(), 1`);
const preview = `document.querySelector('.theme-preview')?.shadowRoot.querySelector('html')`;
check(await until(() => settings.eval(`${preview}?.classList.contains('top-one')`)) && !await settings.eval(`!!document.querySelector('#creator-top')`),
      'making a theme shows it on one line, and has no choice for it');
await settings.eval(`document.querySelector('#creator-back').click(), 1`);
await closeSettingsWindow(settings);
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));

console.log('>> after a restart');
await start();
check(await sb.eval(`import('chrome://resources/js/load_time_data.js').then(m => m.loadTimeData.getBoolean('loaferTopOneLine'))`) === true && (await sb.eval(TOP)).one, 'still one line, known before the first paint');
settings = await openSettingsWindow(PORT, {group: 'look'});
check(await until(() => chosen(settings)) === 'One line', `Settings says "${await chosen(settings)}"`);
await settings.eval(`document.querySelector('#top-buttons [data-value="two"]').click(), 1`);
check(!!await until(async () => !(await sb.eval(TOP)).one, 3000), 'and back to two');
await closeSettingsWindow(settings);
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
