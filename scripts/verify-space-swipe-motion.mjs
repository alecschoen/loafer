#!/usr/bin/env node
// How a two-finger swipe through the spaces moves, animations on (LOAF-500).
// verify-space-swipe.mjs checks where swipes end; here every frame on the way:
//
//   - each swipe moves one space, the way it was made, also when the next one
//     comes while the last is still landing;
//   - against the last space nothing changes, and the next swipe back goes
//     back;
//   - the space never moves against the swipe (it jolted back as it settled),
//     nor past its place;
//   - the footer's drop glides from the one icon to the other, not at once.
//
// Headless; DevTools' synthesizeScrollGesture with its mouse source, as in
// verify-space-swipe.mjs: each swipe begins, moves and ends, which is how the
// browser knows new fingers. (gpuBenchmarking.swipe's don't begin anew within
// half a second of the last: it leaves out the touchpad's fingers-down.)
//
// Not covered: the glide Windows sends after the fingers are lifted, up to two
// seconds of it. Here none reaches the sidebar, which takes the swipe's
// events; it needs a touchpad, or Windows' own imitated one.
//
//   node scripts/verify-space-swipe-motion.mjs <chrome binary> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [bin, port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-space-swipe-motion.mjs <chrome binary> <port>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
function cdp(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)),
    send: (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); setTimeout(() => pending.delete(i) && r({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}

const NAMES = ['One', 'Two', 'Three', 'Four'];
const COLORS = ['#2f6fda', '#c0504d', '#2e8b57', '#7b52ab'];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-swipe-motion-'));
fs.mkdirSync(path.join(profile, 'Default'));
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, favorites: [], next_id: 30,
  spaces: NAMES.map((name, i) => ({id: i + 1, name, emoji: '', color: COLORS[i], text: 'light', folders: [], pins: []}))}}}));
const logPath = path.join(profile, 'chrome.log'), log = fs.openSync(logPath, 'w');
const child = spawn(bin, ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1200', '--enable-features=LoaferShell',
  '--disable-features=OptimizationHints,MediaRouter', '--no-sandbox', '--disable-gpu', '--password-store=basic', '--disable-audio-output', '--test-type',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000', 'about:blank'],
  {stdio: ['ignore', log, log]});
process.on('exit', () => { child.kill('SIGKILL'); fs.rmSync(profile, {recursive: true, force: true}); });
process.on('SIGTERM', () => process.exit(1));

const target = await until(async () => (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 30000);
if (!target) { check(false, 'the sidebar is up'); process.exit(1); }
const c = cdp(target.webSocketDebuggerUrl); await c.ready; await sleep(2500);

const name = () => c.eval(`document.querySelector('.space-head')?.innerText.trim().split('\\n')[0]`);
// Every frame: where the space is, where the footer's drop is while on, and
// the space's name.
await c.eval(`window.__f = []; (function f() {
  const v = document.body.style.getPropertyValue('--swipe-x'), d = document.querySelector('.foot-drop');
  window.__f.push([performance.now(), v === '' ? null : parseFloat(v), d?.classList.contains('on') ? d.getBoundingClientRect().left : null,
                   document.querySelector('.space-head')?.innerText.trim().split('\\n')[0]]);
  requestAnimationFrame(f); })(); 1`);
const W = await c.eval('innerWidth');
// 'left' is the fingers moving left, the next space. Resolves once it's done,
// to when it began by the sidebar's own clock, or NaN if it wasn't sent: one
// too soon after the last is refused. |times| over, 50 ms apart, isn't.
const swipe = async (dir, {px, speed, times = 1}) => {
  const [x, y, t] = await c.eval(`(() => { const r = document.querySelector('body > .lists').getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - 60, performance.now()]; })()`);
  const r = await c.send('Input.synthesizeScrollGesture', {x, y, xDistance: dir === 'left' ? -px : px, yDistance: 0, gestureSourceType: 'mouse', speed,
                                                               repeatCount: times - 1, repeatDelayMs: 50});
  return r?.result ? t : NaN;
};

// The gap is from one swipe's end to the next one's start; |times|, each is
// made that often in a row.
const PLANS = [
  ['quick swipes', 'LLLRRR', {px: 200, speed: 1600}, 500],
  ['to and fro', 'LRLRLR', {px: 200, speed: 1600}, 500],
  ['slow swipes', 'LLLRRR', {px: 160, speed: 500}, 500],
  ['past the last space and back', 'LLLLLRRR', {px: 200, speed: 1600}, 500],
  ['each while the last still lands', 'LR', {px: 200, speed: 1600, times: 3}, 1500],
];
for (const [what, dirs, how, gap] of PLANS) {
  if (await name() !== 'One') { check(false, `${what}: starts on One (on ${await name()})`); break; }
  await c.eval('window.__f = []; 1');
  const starts = [];
  for (const d of dirs) {
    starts.push(await swipe(d === 'L' ? 'left' : 'right', how));
    await sleep(gap);
  }
  await sleep(1500);
  let at = 0;
  check(starts.every(Number.isFinite), `${what}: every swipe was sent`);
  const want = [...dirs].flatMap(d => Array(how.times ?? 1).fill(d)).map(d => NAMES[at = Math.max(0, Math.min(NAMES.length - 1, at + (d === 'L' ? 1 : -1)))]);
  const steps = list => list.filter((n, i) => n && n !== list[i - 1]).join(' ');
  const frames = JSON.parse(await c.eval('JSON.stringify(window.__f)'));
  const seen = steps(frames.map(f => f[3])), due = steps(['One', ...want]);
  check(seen === due, `${what}: each moves one space, its way (${seen}${seen === due ? '' : `, want ${due}`})`);
  const far = Math.max(...frames.map(f => Math.abs(f[1] ?? 0)));
  check(far <= W + 1, `${what}: never past its place (${Math.round(far)} of ${W} px)`);
  if (how.times) continue;  // the rest needs each swipe's own frames
  let back = 0, moves = 0, few = Infinity;
  [...dirs].forEach((d, i) => {
    if (want[i] === (want[i - 1] ?? 'One')) return;
    const mine = frames.filter(([t]) => t > starts[i] && t < (starts[i + 1] ?? Infinity));
    const sign = d === 'L' ? -1 : 1;
    let drops = 0;
    for (let k = 1; k < mine.length; k++) {
      const a = mine[k - 1], b = mine[k];
      if (a[1] !== null && b[1] !== null) back = Math.max(back, (a[1] - b[1]) * sign);
      if (a[2] !== null && b[2] !== null && a[2] !== b[2]) drops++;
    }
    moves++; few = Math.min(few, drops);
  });
  check(back < 2, `${what}: never against the swipe (${back.toFixed(1)} px at most)`);
  check(few >= 3, `${what}: the footer's drop glides each time (${moves} switches, ${few} steps at the fewest)`);
}
const v = await (await fetch(`${base}/json/version`)).json();
const b = cdp(v.webSocketDebuggerUrl); await b.ready;
await quitCleanly(child, logPath, check, '', () => b.send('Browser.close'));
process.exit(failures ? 1 : 0);
