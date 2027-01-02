#!/usr/bin/env node
// Platforms: win
// A tab dragged out of the sidebar on Windows, with the real pointer
// (2026-12-04). Past the sidebar's edge the drag is Windows' own
// (DoDragDrop, LoaferSidebarPageHandler::RunOsDrag).
//
// - Out and back: dragged onto the page and back onto the sidebar, then
//   past the window's edge and back, and let go over Today. It stays in
//   the window, no new window. While it's out the window keeps painting:
//   no row left behind at the sidebar's edge (LOAF-508: Windows' drag loop
//   ran none of Chromium's tasks).
//   Held over Today, the sidebar answers DevTools within 5 s and shows
//   its drop slot: before the fix the browser ran nothing until the drop,
//   so neither.
// - Split: held on the page's right edge and let go: the tab joins the
//   page on screen, one split row in the sidebar. A screenshot of the VM
//   mid-drag and after each, in WIN_DRAG_SHOTS (a folder), to see the
//   drop target.
// - The card that follows the pointer (LOAF-683) is one solid colour, over a
//   page and over the desktop: Windows draws a drag's own picture half
//   see-through, fading out. Read from those screenshots. It keeps up with
//   the pointer, and goes with the drag, also with Esc.
// - Let go over the desktop, the tab gets a window of its own.
//
// WIN_DRAG_GPU=1 runs it with graphics acceleration, on Windows' own software
// device: the way the card reaches the screen on a real computer.
//
//   node scripts/verify-win-tab-drag.mjs <loafer-vm stand-in> <port>
import {spawn, execSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {screenOrigin, probe, toScreen} from './win/pointer.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SITE = `http://127.0.0.1:${PAGE_PORT}`;
let SHOTS = process.env.WIN_DRAG_SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-drag-'));
const PROFILE = path.join(TMP, 'profile');
SHOTS ||= path.join(TMP, 'shots');

http.createServer((req, res) => {
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><body style="background:#fff"><h1>${name}</h1>`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--no-sandbox', '--test-type',
  ...(process.env.WIN_DRAG_GPU ? ['--ignore-gpu-blocklist', '--use-angle=d3d11-warp'] : ['--disable-gpu']),
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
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
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');

function shot(name) {
  fs.mkdirSync(SHOTS, {recursive: true});
  const f = path.join(SHOTS, name);
  try {
    execSync(`virsh -c qemu:///system screenshot win11 ${f}.ppm >/dev/null && ffmpeg -loglevel error -y -i ${f}.ppm ${f}.png && ffmpeg -loglevel error -y -i ${f}.ppm -f rawvideo -pix_fmt rgb24 ${f}.rgb && rm ${f}.ppm`);
    const width = +execSync(`ffprobe -v error -show_entries stream=width -of csv=p=0 ${f}.png`, {encoding: 'utf8'});
    const rgb = fs.readFileSync(`${f}.rgb`);
    fs.unlinkSync(`${f}.rgb`);
    return (x, y) => [...rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  } catch (e) { console.log(`   (no screenshot: ${String(e.message).split('\n')[0]})`); }
  return null;
}
// The card at the pointer in |pixel|'s picture: the same colour between its
// name and its buttons, and the space's blue, not what lies under it.
function cardIs(pixel, [x, y], there, what) {
  const at = pixel ? [50, 80, 110].map(dx => pixel(Math.round(x + dx * o.dpr), Math.round(y))) : [];
  const near = (a, b, by) => a.every((v, i) => Math.abs(v - b[i]) <= by);
  const card = at.length > 0 && at.every(c => near(c, [121, 161, 242], 16) && near(c, at[0], 13));
  check(at.length > 0 && card === there, `${what} (${at.map(c => c.join(',')).join(' ')})`);
}

if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sbT = await until(async () => (await targets()).find(isSidebar), 20000);
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sidebarIds = new Set([sbT.id]);
const main = cdp(sbT.webSocketDebuggerUrl);
await main.ready;

for (const name of ['a', 'b', 'c', 'd']) {
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/${name}`, {method: 'PUT'});
  await until(() => main.eval(`[...document.querySelectorAll('.today-list .tab .t')].some(t => t.textContent.trim() === '${name}')`));
}
{
  const tab = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === `${SITE}/c`), 10000);
  const {windowId} = (tab && (await br.send('Browser.getWindowForTarget', {targetId: tab.id})).result) || {};
  if (windowId) await br.send('Browser.setWindowBounds', {windowId, bounds: {left: 0, top: 0, width: 1400, height: 900}});
}
await sleep(1500);

const rowOf = name => main.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(t => t.textContent.trim() === ${JSON.stringify(name)})?.closest('.tab').getBoundingClientRect();
    return r ? {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)} : null; })()`);
const order = () => main.eval(`[...document.querySelectorAll('.today-list > .tab')].map(r => r.classList.contains('split-pill') ? '[' + [...r.querySelectorAll('.t')].map(t => t.textContent.trim()).join('|') + ']' : r.querySelector('.t')?.textContent.trim()).join(' ')`);
const newSidebars = async () => (await targets()).filter(t => isSidebar(t) && !sidebarIds.has(t.id));
const geom = () => main.eval(`({w: innerWidth, h: innerHeight})`);

// The real pointer, pressed at |from|, through |via| (screen pixels), held
// there, and let go only when |release| -- so a screenshot can be taken
// while it's held.
let cur = [0, 0];
async function press(from) {
  cur = from;
  await probe(`[LoaferProbe]::ScreenMove(${from[0]}, ${from[1]}); Start-Sleep -Milliseconds 100; [LoaferProbe]::Button($true); Start-Sleep -Milliseconds 150; Out-Json @{down = $true}`);
}
async function moveThrough(points, steps = 16, ms = 30) {
  const flat = points.flatMap(([x, y]) => [Math.round(x), Math.round(y)]).join(',');
  const start = cur;
  cur = points[points.length - 1];
  await probe(`$p = @(${flat}); $x = ${Math.round(start[0])}; $y = ${Math.round(start[1])}
    for ($i = 0; $i + 1 -lt $p.Length; $i += 2) { for ($s = 1; $s -le ${steps}; $s++) { [LoaferProbe]::ScreenMove([int]($x + ($p[$i] - $x) * $s / ${steps}), [int]($y + ($p[$i + 1] - $y) * $s / ${steps})); Start-Sleep -Milliseconds ${ms} }; $x = $p[$i]; $y = $p[$i + 1] }
    Out-Json @{moved = $true}`);
}
async function release() {
  await probe(`Start-Sleep -Milliseconds 300; [LoaferProbe]::Button($false); Out-Json @{up = $true}`);
}

const o = await screenOrigin(main);
check(!!o, `the sidebar's place on the screen (${JSON.stringify(o)})`);
if (!o) process.exit(1);
const g = await geom();
console.log(`   sidebar ${g.w}x${g.h} at ${o.x},${o.y} (dpr ${o.dpr}); Today: ${await order()}`);

async function outAndBack(label, name, outTo) {
  const at = await rowOf(name), back = await rowOf('c');
  if (!at || !back) { check(false, `${label}: the rows`); return; }
  const from = toScreen(o, at.x, at.y);
  await press(from);
  await moveThrough([[from[0] + 60, from[1]], outTo]);
  await sleep(300);
  cardIs(shot(`${label}-out`), outTo, true, `${label}: the card under the pointer is one solid colour`);
  await moveThrough([toScreen(o, back.x, back.y + 14)]);
  shot(`${label}-back`);
  // Held over Today: the sidebar's page has had its dragover and shows the
  // slot -- and answers at all, the browser running its tasks mid-drag.
  const slot = await Promise.race([
    until(() => main.eval(`!!document.querySelector('.today-list > .drop-slot')`), 4000),
    sleep(5000).then(() => 'no answer'),
  ]);
  check(slot === true, `${label}: held over Today, the sidebar shows its drop slot (${slot})`);
  await release();
  await sleep(2500);
  const extra = await newSidebars();
  check(extra.length === 0, `${label}: let go over the sidebar, no new window (${extra.length} new)`);
  for (const t of extra) sidebarIds.add(t.id);
  const tabA = (await targets()).find(t => t.type === 'page' && t.url === `${SITE}/${name}`);
  const {windowId: wa} = (tabA && (await br.send('Browser.getWindowForTarget', {targetId: tabA.id})).result) || {};
  const tabC = (await targets()).find(t => t.type === 'page' && t.url === `${SITE}/c`);
  const {windowId: wc} = (tabC && (await br.send('Browser.getWindowForTarget', {targetId: tabC.id})).result) || {};
  check(!!wa && wa === wc, `${label}: ${name} is still in the main window (${wa} / ${wc})`);
  console.log(`   Today now: ${await order()}`);
  shot(`${label}-after`);
  // Back where it was for the next case, if it went.
  if (extra.length) {
    for (const t of extra) {
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      await c.eval(`1`); c.close();
    }
    if (tabA && wa !== wc) {
      const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: tabA.id})).result || {};
      if (windowId) await br.send('Browser.setWindowBounds', {windowId, bounds: {left: 1440, top: 560, width: 470, height: 460}});
    }
  }
}

console.log('>> 1. out onto the page and back onto the sidebar');
await outAndBack('page', 'a', toScreen(o, g.w + 500, 450));

console.log('>> 2. out past the window\'s edge and back onto the sidebar');
await outAndBack('window', 'd', toScreen(o, 1400 + 80, 450));

async function split(label, name, x) {
  const at = await rowOf(name);
  if (!at) { check(false, `${label}: ${name}'s row`); return; }
  const from = toScreen(o, at.x, at.y);
  await press(from);
  await moveThrough([[from[0] + 60, from[1]], toScreen(o, x, 450)]);
  await probe(`Start-Sleep -Milliseconds 900; Out-Json @{held = $true}`);
  shot(`${label}-held`);
  await release();
  await sleep(2000);
  const extra = await newSidebars();
  for (const t of extra) sidebarIds.add(t.id);
  const ord = await order();
  check(extra.length === 0 && /\[/.test(ord), `${label}: let go on the edge, a split in this window (${ord}; ${extra.length} new windows)`);
  shot(`${label}-after`);
}

console.log('>> 3. onto the page\'s right edge');
await split('split-right', 'b', 1400 - 40);

console.log('>> 4. the card keeps up, and Esc');
{
  const at = await rowOf('c');
  const from = toScreen(o, at.x, at.y), out = toScreen(o, 700, 450);
  await press(from);
  await moveThrough([[from[0] + 60, from[1]], out]);
  // Its window: the one the mouse goes through, on top, of its size.
  const r = await probe(`Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Ghost {
  delegate bool Each(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct P { public int x, y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  public static IntPtr Find() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      var s = new System.Text.StringBuilder(64); GetClassName(h, s, 64);
      if (IsWindowVisible(h) && (GetWindowLong(h, -20) & 0x80028) == 0x80028 && s.ToString().StartsWith("Chrome_WidgetWin")) found = h;
      return true; }, IntPtr.Zero);
    return found;
  }
  public static int[] Off(IntPtr h) { R r; P p; GetCursorPos(out p); GetWindowRect(h, out r); return new[] {p.x - r.l, p.y - r.t}; }
}
'@
    $h = [Ghost]::Find(); $rest = [Ghost]::Off($h); $worst = 0; $sum = 0; $n = 0
    for ($i = 1; $i -le 60; $i++) {
      $x = ${out[0]} + 400 * [Math]::Sin($i / 60 * 2 * [Math]::PI)
      [LoaferProbe]::ScreenMove([int]$x, ${out[1]}); Start-Sleep -Milliseconds 15
      $off = [Ghost]::Off($h); $d = [Math]::Abs($off[0] - $rest[0]); $worst = [Math]::Max($worst, $d); $sum += $d; $n++ }
    [LoaferProbe]::ScreenMove(${out[0]}, ${out[1]}); Start-Sleep -Milliseconds 200; $end = [Ghost]::Off($h)
    Out-Json @{found = ($h -ne [IntPtr]::Zero); rest = $rest; worst = $worst; mean = [Math]::Round($sum / $n, 1); end = $end}`);
  check(!!r?.found, 'the card has a window of its own, that the mouse goes through');
  check(r?.found && r.mean <= 45 && Math.abs(r.end[0] - r.rest[0]) <= 2 && Math.abs(r.end[1] - r.rest[1]) <= 2,
        `it keeps up with a pointer going 40 px a step (behind by ${r?.mean} px on average, ${r?.worst} at most), and stands right after`);
  await probe(`[LoaferProbe]::Key(0x1B); Start-Sleep -Milliseconds 500; Out-Json @{esc = $true}`);
  cardIs(shot('esc'), out, false, 'Esc: the card is gone');
  await release();
  await sleep(1500);
  const extra = await newSidebars();
  check(extra.length === 0 && /\bc\b/.test(await order()), `Esc: the tab stays in its window (${extra.length} new; Today: ${await order()})`);
  for (const t of extra) sidebarIds.add(t.id);
}

console.log('>> 5. let go over the desktop');
{
  const at = await rowOf('a');
  const from = toScreen(o, at.x, at.y), to = toScreen(o, 1400 + 120, 560);
  await press(from);
  await moveThrough([[from[0] + 60, from[1]], to]);
  await release();
  const extra = await until(async () => { const s = await newSidebars(); return s.length && s; }, 8000) || [];
  check(extra.length === 1, `the tab gets a window of its own (${extra.length} new; Today: ${await order()})`);
  await sleep(1000);
  shot('desktop-after');
}
if (process.env.WIN_DRAG_GPU) {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://gpu`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl); await c.ready; await sleep(4000);
  const all = await c.eval(`(() => { const walk = n => [n.shadowRoot, ...n.children].filter(Boolean).map(walk).join(' ') + ' ' + [...n.childNodes].filter(x => x.nodeType === 3).map(x => x.data).join(' '); return walk(document.body); })()`);
  console.log('   ' + (all || '').replace(/\s+/g, ' ').match(/(GPU compositing|Compositing|Direct composition|GL_RENDERER)[^.]{0,90}/gi)?.slice(0, 6).join('\n   '));
}

console.log(`\n(chrome log: ${LOG})`);
await quitCleanly(child, LOG, check, 'win tab drag', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} win-tab-drag check(s) failed` : '\nall win-tab-drag checks passed');
process.exit(failures ? 1 : 0);
