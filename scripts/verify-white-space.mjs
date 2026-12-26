#!/usr/bin/env node
// Platforms: linux win
// On a white space the see-through parts show (LOAF-356). They are white laid
// over the space's colour, which on white is white over white: the search
// field, the switches, hover and the tab on screen disappeared. A space whose
// every channel is 240 or more -- by channel, not brightness: a lemon yellow
// is bright but its blue has room for the glow -- takes a faint dark tint for
// the field and hover, and keeps the pill a white card with Zen's shadow.
//
//   - White #ffffff and #fafafa: --field and --hover the dark tint, --pill
//     solid white, --lift Zen's shadow; the search field painted that tint.
//   - Off-white #f3f2ee (238) and lemon #ffff99 (153): today's white glow.
//   - The same on Loafer's Settings window and loafer://history, which use the
//     same rule (loafer_space_colors.js), on the white space.
//
//   node scripts/verify-white-space.mjs <chrome binary> <port>
//
// Its own browser, one throwaway profile with the four spaces.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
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
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res);
               setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

const SPACES = [
  {id: 1, name: 'White', color: '#ffffff', tinted: true},
  {id: 2, name: 'Paper', color: '#fafafa', tinted: true},
  {id: 3, name: 'Off-white', color: '#f3f2ee', tinted: false},
  {id: 4, name: 'Lemon', color: '#ffff99', tinted: false},
];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-white-space-'));
const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, favorites: [], next_id: 5,
  spaces: SPACES.map(s => ({id: s.id, name: s.name, emoji: '', color: s.color, text: 'auto', folders: [], pins: []}))}}}));

const logPath = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
  'about:blank',
], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await until(() => sb.eval(`!!document.querySelector('.sp[data-space="4"]')`), 10000);

const TINT = {field: 'rgba(14, 22, 33, 0.06)', hover: 'rgba(14, 22, 33, 0.05)', pill: '#ffffff'};
// The page's own variables and the search field's painted background.
const read = page => page.eval(`(() => { const s = getComputedStyle(document.documentElement);
    const v = n => s.getPropertyValue(n).trim().replace(/\\s+/g, ' ');
    const chip = document.querySelector('#urlchip');
    return {field: v('--field'), hover: v('--hover'), pill: v('--pill'), lift: v('--lift'),
            chip: chip ? getComputedStyle(chip).backgroundColor : ''}; })()`);
const isTint = v => v.field.includes('14, 22, 33') && v.hover.includes('14, 22, 33') &&
  /^(#ffffff|#fff|rgb\(255, 255, 255\))$/i.test(v.pill) && v.lift.includes('.18');
const isGlow = v => v.field.includes('255, 255, 255') && v.hover.includes('255, 255, 255') && v.pill.includes('255, 255, 255, .72');

for (const s of SPACES) {
  await sb.eval(`document.querySelector('.sp[data-space="${s.id}"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp[data-space="${s.id}"]').classList.contains('on')`), 4000);
  await sleep(300);
  const v = await read(sb);
  if (s.tinted) {
    check(isTint(v) && /14, 22, 33/.test(v.chip),
          `${s.name} ${s.color}: the field and hover a faint dark tint, the pill a white card with a shadow, the search field painted with it (${JSON.stringify(v)})`);
  } else {
    check(isGlow(v), `${s.name} ${s.color}: today's white glow (${JSON.stringify(v)})`);
  }
}

// The other two pages that use the rule, on the white space.
await sb.eval(`document.querySelector('.sp[data-space="1"]').click(), 1`);
await sleep(400);
{
  const st = await openSettingsWindow(PORT, {});
  const v = st ? await read(st) : null;
  check(!!v && isTint(v), `Loafer's Settings window on the white space: the same (${JSON.stringify(v)})`);
  if (st) await closeSettingsWindow(st);
}
{
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await br.send('Target.createTarget', {url: 'chrome://loafer-history'});
  const hT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-history')), 8000);
  const h = hT ? cdp(hT.webSocketDebuggerUrl) : null;
  if (h) await h.ready;
  // Its colours arrive after its first paint, the page's own defaults first.
  let v = null;
  if (h) await until(async () => { v = await read(h); return isTint(v); }, 8000);
  check(!!v && isTint(v), `loafer://history on the white space: the same (${JSON.stringify(v)})`);
  h?.close();
  await quitCleanly(child, logPath, check, 'white space', () => br.send('Browser.close'));
}
sb.close();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} white space check(s) failed` : '\nall white space checks passed');
process.exit(failures ? 1 : 0);
