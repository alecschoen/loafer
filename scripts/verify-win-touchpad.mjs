#!/usr/bin/env node
// Platforms: win
// Two-finger swipes on Windows' touchpad, with its own glide (LOAF-500),
// from Windows 11's imitated one (win/touchpad.ps1). DevTools' gestures skip
// what went wrong: Windows gives the fingers to the page whose input window
// is on top under the pointer, and over the hidden sidebar's card that was
// the page behind it, which went away as the space switched.
//
// - The sidebar shown, then hidden with its card out: one space per swipe,
//   the way it was made, to and fro and two in a row, a page open in each.
// - The card away again: two fingers up over the same place scroll the page.
//
// Also: a few swipes quickly after each other; and a flick past the last
// space, or past Downloads, gives once and is back in its place, frame by
// frame (LOAF-605, LOAF-606).
//
//   node scripts/verify-win-touchpad.mjs <loafer-vm stand-in> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {screenOrigin, toScreen} from './win/pointer.mjs';
import {sessionRun} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SITE = `http://127.0.0.1:${PAGE_PORT}`;
const PAD = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/touchpad.ps1'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-touchpad-'));
const PROFILE = path.join(TMP, 'profile');

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${req.url.slice(1)}</title><body style="height:9000px;background:#fff"><h1>${req.url.slice(1)}</h1>`);
}).listen(PAGE_PORT, '127.0.0.1');

const NAMES = ['One', 'Two', 'Three', 'Four', 'Five'];
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: NAMES.map((name, i) => ({id: i + 1, name, emoji: '', color: '#5b8def', folders: [], pins: []}))}}}));

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1200,760',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 20000);
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sidebar = cdp(sbT.webSocketDebuggerUrl);
await sidebar.ready;

const space = () => sidebar.eval(`document.querySelector('.space-head .space-name')?.textContent.trim()`);
async function go(name) {
  for (let i = 0; i < 20 && await space() !== name; i++) {
    await sidebar.eval(`document.querySelectorAll('#spaces .sp')[${NAMES.indexOf(name)}]?.click()`);
    await sleep(250);
  }
  return await space() === name;
}
// A page on screen in every space: it is the one that goes as they switch.
for (const name of NAMES) {
  if (!await go(name)) check(false, `space ${name} on screen`);
  await br.send('Target.createTarget', {url: `${SITE}/${name}`});
  await until(() => sidebar.eval(`[...document.querySelectorAll('.today-list .tab .t')].some(t => t.textContent.trim() === '${name}')`));
}
await sidebar.eval(`window.__seen = []; { let last; const f = () => {
  const n = document.querySelector('.space-head .space-name')?.textContent.trim();
  if (n && n !== last) __seen.push(last = n); requestAnimationFrame(f); }; f(); } 1`);

const o = await screenOrigin(sidebar);
check(!!o, `the sidebar's place on the screen (${JSON.stringify(o)})`);
if (!o) process.exit(1);
const g = await sidebar.eval(`({w: innerWidth, h: innerHeight})`);
const over = toScreen(o, Math.round(g.w / 2), Math.round(g.h * 0.6));
const edgeX = o.x + Math.round(9 * o.dpr), pageX = o.x + Math.round((g.w + 250) * o.dpr);
const isOut = () => sidebar.eval(`document.documentElement.classList.contains('peek')`);
const pad = async (body, timeout = 60000) => {
  const r = await sessionRun(`${PAD}\nif ([LoaferPad]::Open()) {\n${body}\n[LoaferPad]::Close() }\n[LoaferPad]::Log()`, {timeout});
  const said = (r.out || r.why || '').trim();
  if (!/refused=0$/.test(said) || /no-touchpad|open-error/.test(said)) check(false, `Windows' imitated touchpad (${said.slice(0, 200)})`);
};
// Onto the card, from the page by way of the hot zone at the window's edge.
const ontoCard = `[LoaferPad]::Point(${pageX}, ${over[1]}); Start-Sleep -Milliseconds 900
  [LoaferPad]::Point(${edgeX}, ${over[1]}); [LoaferPad]::Point(${edgeX}, ${over[1] + 6}); Start-Sleep -Milliseconds 700
  [LoaferPad]::Point(${over[0]}, ${over[1]}); Start-Sleep -Milliseconds 400`;

const N = -1, P = 1;  // fingers to the left bring the next space
const PLANS = [
  ['to and fro', 'Three', [N, P, N, P], 700],
  ['two on, two back', 'Three', [N, N, P, P], 700],
  ['quickly', 'Two', [N, N, N, P], 350],
];
async function swipes(where, onto) {
  // The first gesture of a new touchpad may go unseen: not one of ours.
  await pad(`${onto}; [LoaferPad]::Swipe(0, 900, 100); Start-Sleep -Milliseconds 600`);
  for (const [what, from, plan, gap] of PLANS) {
    await go(from);
    const want = [from];
    for (const d of plan) want.push(NAMES[NAMES.indexOf(want.at(-1)) - d]);
    await sidebar.eval(`__seen.length = 0, __seen.push(${JSON.stringify(from)}), 1`);
    await pad(`${onto}\n${plan.map(d => `[LoaferPad]::Swipe(${d * 1500}, 0, 80); Start-Sleep -Milliseconds ${gap}`).join('\n')}\nStart-Sleep -Milliseconds 1500`);
    const seen = JSON.parse(await sidebar.eval('JSON.stringify(__seen)') || '[]');
    check(seen.join() === want.join(), `${where}, ${what}: one space per swipe, the way it was made (${seen.join(' > ')}; want ${want.join(' > ')})`);
  }
}

// The two ends, frame by frame (LOAF-605, 606): what is left of the glide held
// the last space off its place, or moved the space again after Downloads shut.
async function ends(where, onto) {
  await sidebar.eval(`window.__at ||= (() => { const out = []; let last; const f = () => {
    const x = document.body.style.getPropertyValue('--swipe-x'), v = document.body.classList.contains('swiping') ? Math.round(parseFloat(x) || 0) : null;
    if (v !== last) out.push(last = v); requestAnimationFrame(f); }; f(); return out; })(); 1`);
  const downloads = () => sidebar.eval(`document.body.classList.contains('dl-open')`);
  const flick = async (d, ms) => {
    await sidebar.eval('__at.length = 0, 1');
    await pad(`${onto}; [LoaferPad]::Swipe(${d}, 0, ${ms}); Start-Sleep -Milliseconds 2500`);
    const at = JSON.parse(await sidebar.eval('JSON.stringify(__at)') || '[]');
    // How often it left its place, and whether it is back there.
    return {at, moves: at.filter((v, i) => v !== null && (i === 0 || at[i - 1] === null)).length, home: at.length > 0 && at.at(-1) === null};
  };
  await go('Five');
  for (const [d, ms] of [[-2500, 80], [-3000, 60]]) {
    const r = await flick(d, ms);
    check(r.home && r.moves === 1 && await space() === 'Five', `${where}, a flick past the last space: it gives and is back in its place (${r.at.slice(-6).join(' ')})`);
  }
  await go('One');
  let r = await flick(2500, 80);
  check(r.home && r.moves === 1 && await downloads(), `${where}, a flick past the first opens Downloads, in one move (${r.moves})`);
  for (const [d, ms] of [[2500, 80], [3500, 60]]) {
    r = await flick(d, ms);
    check(r.home && r.moves <= 1 && await downloads(), `${where}, one past Downloads: it gives once and stays (${r.moves}: ${r.at.slice(0, 40).join(' ')})`);
  }
  r = await flick(-2500, 80);
  check(r.home && !await downloads() && await space() === 'One', `${where}, one back shuts it, on One (${await space()})`);
}

await swipes('the sidebar shown', `[LoaferPad]::Point(${over[0]}, ${over[1]}); Start-Sleep -Milliseconds 300`);
await ends('the sidebar shown', `[LoaferPad]::Point(${over[0]}, ${over[1]}); Start-Sleep -Milliseconds 300`);

await sidebar.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
await sleep(800);
await pad(ontoCard);
check(await isOut(), 'hidden, the pointer at the edge brings the card out');
await swipes('on the card', ontoCard);
await ends('on the card', ontoCard);

await go('Three');
await pad(`[LoaferPad]::Point(${pageX}, ${over[1]}); Start-Sleep -Milliseconds 1500`);
check(!await isOut(), 'the pointer on the page, the card is away');
const pageT = (await targets()).find(t => t.url === `${SITE}/Three`);
const page = pageT && cdp(pageT.webSocketDebuggerUrl);
if (page) await page.ready;
await pad(`[LoaferPad]::Point(${over[0]}, ${over[1]}); Start-Sleep -Milliseconds 300; [LoaferPad]::Swipe(0, -1500, 120); Start-Sleep -Milliseconds 1500`);
const y = page && await page.eval('scrollY');
check(y > 100 && !await isOut(), `where the card was, two fingers up scroll the page (${y} px)`);

await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
