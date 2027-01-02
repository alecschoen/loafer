#!/usr/bin/env node
// Platforms: win
// The Settings window's edges and corners, pulled with the real pointer on
// Windows (LOAF-662), and the window dragged to the screen's sides, where
// Windows snaps it (LOAF-669): its border is Windows' own. At 100 % and 150 %:
//
//   - each of the four edges and four corners goes with the pointer, while it
//     is pulled and once it is let go, and the sides not held stay where they
//     are, to the pixel; from just outside the page too, at the sides and the
//     bottom, where Windows' see-through border is;
//   - let go, the window no longer follows the pointer;
//   - pulled past its smallest size it stops there (640 x 420), and the side
//     across doesn't move;
//   - the same corner in the theme maker, which is this window;
//   - its maximise button fills the screen and puts it back, and the edge over
//     the buttons, the top right corner with it, still pulls;
//   - maximised, its edges do nothing; restored, they do again;
//   - dragged by its top to the left or the right side it takes that half of
//     the screen, to the top all of it, and dragged off again it has its size
//     back.
//
//   node scripts/verify-win-settings-resize.mjs <scripts/win/loafer-vm.mjs> <port>
//
// Its own browser and profile, once per scale.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';
import {lastJson, sessionRun} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, base = `http://127.0.0.1:${PORT}`;
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');
const MIN = [640, 420];  // loafer_settings_window: kMinimumSize
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-settings-resize-'));
let child = null, exited = true;
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  return {ready: new Promise(r => ws.addEventListener('open', r)),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}

// The Settings window by its title, its rectangle on the screen, and a pull
// that reads it halfway, with the button still down, after, and once the
// pointer has gone on without it. One call for many pulls: a probe takes
// seconds to start.
const SIZER = `${PROBE}
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class LoaferSizer {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  static IntPtr W() { return FindWindow(null, "Loafer settings"); }
  static void To(int x, int y) { SetCursorPos(x, y); mouse_event(1, 0, 0, 0, IntPtr.Zero); }
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref P p);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, out R r, uint f);
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  public static bool Zoomed() { return IsZoomed(W()); }
  // Windows' border round the page: left, top, right, bottom.
  public static int[] Border() {
    R w, c; P p = new P(); GetWindowRect(W(), out w); GetClientRect(W(), out c); ClientToScreen(W(), ref p);
    return new[] { p.X - w.L, p.Y - w.T, w.Rt - p.X - c.Rt, w.B - p.Y - c.B };
  }
  // The screen without the taskbar.
  public static int[] Work() { R r; SystemParametersInfo(0x30, 0, out r, 0); return new[] { r.L, r.T, r.Rt, r.B }; }
  // Dragged from x,y to X,Y and let go there; its rectangle once it has settled.
  public static int[] Drag(int x, int y, int X, int Y) {
    To(x, y); Thread.Sleep(120);
    mouse_event(2, 0, 0, 0, IntPtr.Zero); Thread.Sleep(120);
    for (int s = 1; s <= 20; s++) { To(x + (X - x) * s / 20, y + (Y - y) * s / 20); Thread.Sleep(20); }
    Thread.Sleep(500);
    mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(1500);
    return Rect();
  }
  public static int[] Rect() { R r; GetWindowRect(W(), out r); return new[] { r.L, r.T, r.Rt, r.B }; }
  public static void Place(int x, int y, int w, int h) { SetWindowPos(W(), IntPtr.Zero, x, y, w, h, 0x14); Thread.Sleep(500); }
  // Pressed at x,y and pulled by dx,dy: before, halfway, at the end, and
  // after the pointer went on with nothing held.
  public static int[][] Pull(int x, int y, int dx, int dy) {
    var o = new int[4][]; o[0] = Rect();
    To(x, y); Thread.Sleep(120);
    mouse_event(2, 0, 0, 0, IntPtr.Zero); Thread.Sleep(120);
    for (int s = 1; s <= 10; s++) {
      To(x + dx * s / 10, y + dy * s / 10); Thread.Sleep(15);
      if (s == 5) { Thread.Sleep(250); o[1] = Rect(); }
    }
    Thread.Sleep(300);
    mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(200);
    o[2] = Rect();
    To(x + dx + 25, y + dy + 25); Thread.Sleep(200);
    o[3] = Rect();
    return o;
  }
}
'@
[void][LoaferProbe]::Info()
`;
async function probe(body, what) {
  const r = await sessionRun(`${SIZER}\r\n${body}`, {timeout: 120000});
  const j = lastJson(r.out);
  if (!j) console.log(`   (probe ${what}: ${r.why}; ${r.out.trim().split('\n').slice(-3).join(' | ')})`);
  return j;
}
const near = (a, b, by) => Math.abs(a - b) <= by;

// Which sides each place holds: left, top, right, bottom.
const PLACES = {left: [1, 0, 0, 0], top: [0, 1, 0, 0], right: [0, 0, 1, 0], bottom: [0, 0, 0, 1],
                'top left': [1, 1, 0, 0], 'top right': [0, 1, 1, 0], 'bottom left': [1, 0, 0, 1], 'bottom right': [0, 0, 1, 1]};
// A pull's point: the page's side less |inside|, its middle where no side is held.
let border = [0, 0, 0, 0];
function grip(r, sides, scale, inside) {
  const i = inside * scale;
  const [l, t, rt, b] = [r[0] + border[0], r[1] + border[1], r[2] - border[2], r[3] - border[3]];
  return [Math.round(sides[0] ? l + i : sides[2] ? rt - i - 1 : (l + rt) / 2),
          Math.round(sides[1] ? t + i : sides[3] ? b - i - 1 : (t + b) / 2)];
}
// The rectangle a pull of dx,dy should leave.
const pulled = (r, s, dx, dy) => [r[0] + (s[0] ? dx : 0), r[1] + (s[1] ? dy : 0), r[2] + (s[2] ? dx : 0), r[3] + (s[3] ? dy : 0)];
const sideOk = (got, want, sides) => !!got && got.every((v, i) => near(v, want[i], sides[i] ? 2 : 0));

for (const scale of [1, 1.5]) {
  console.log(`>> at ${scale * 100} %`);
  const profile = path.join(TMP, `profile-${scale}`), LOG = path.join(TMP, `chrome-${scale}.log`);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 40, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', folders: [], pins: []}]}}}));
  child = spawn(BIN, [
    '--no-sandbox', '--test-type', '--disable-audio-output', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--force-device-scale-factor=${scale}`, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=700,500', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 180000)) { check(false, 'the browser came up'); process.exit(1); }
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  const s = await openSettingsWindow(PORT, {group: 'look'});
  await sleep(1200);

  // A size with room to pull every way, the page 700 x 470: not up to the
  // screen's top, where Windows makes the window as tall as the screen.
  const W = Math.round(700 * scale), H = Math.round(470 * scale);
  const start = await probe(`$c = [LoaferProbe]::Client(); $b = [LoaferSizer]::Border(); [LoaferSizer]::Place(60, 90, ${W} + $b[0] + $b[2], ${H} + $b[1] + $b[3]); Out-Json @{r = [LoaferSizer]::Rect(); b = [LoaferSizer]::Border(); work = [LoaferSizer]::Work(); screen = @($c[4], $c[5])}`, 'place');
  if (!start?.r) { check(false, 'the Settings window found on the screen'); process.exit(1); }
  console.log(`   (screen ${start.screen}, window ${start.r}, border ${start.b})`);
  const R0 = start.r;
  border = start.b;
  check(border[1] === 0 && [0, 2, 3].every(i => border[i] >= 4), `Windows' border is round the page, but for its top (${border})`);

  // Out by 24, each from inside the card's edge; put back before the next.
  const N = Math.round(24 * scale), names = Object.keys(PLACES);
  const place = `[LoaferSizer]::Place(${R0[0]}, ${R0[1]}, ${R0[2] - R0[0]}, ${R0[3] - R0[1]})`;
  const pull = (sides, dx, dy, inside, from = R0) => `[LoaferSizer]::Pull(${[...grip(from, sides, scale, inside), dx, dy].join(', ')})`;
  const OUTSIDE = ['left', 'right', 'bottom', 'bottom right'];
  const outward = s => [(s[2] - s[0]) * N, (s[3] - s[1]) * N];
  const all = await probe(`$o = @{}; ${names.map(n => `${place}; $o['${n}'] = ${pull(PLACES[n], ...outward(PLACES[n]), 2)}`).join('; ')}; ` +
      `${OUTSIDE.map(n => `${place}; $o['outside ${n}'] = ${pull(PLACES[n], ...outward(PLACES[n]), -3)}`).join('; ')}; Out-Json $o`, 'pulls');
  for (const n of names) {
    const sides = PLACES[n], [dx, dy] = outward(sides), g = all?.[n] || [];
    const want = pulled(R0, sides, dx, dy), half = pulled(R0, sides, dx / 2, dy / 2);
    check(sideOk(g[1], half, sides) && sideOk(g[2], want, sides), `the ${n}, pulled ${N} px out, goes with the pointer (halfway ${g[1]}, then ${g[2]}; from ${g[0]})`);
    check(!!g[2] && `${g[3]}` === `${g[2]}`, `and stays there once let go (${g[3]})`);
  }
  for (const n of OUTSIDE) {
    const got = all?.[`outside ${n}`]?.[2];
    check(sideOk(got, pulled(R0, PLACES[n], ...outward(PLACES[n])), PLACES[n]), `the ${n}, taken hold of just outside the page, the same (${got})`);
  }

  // Past the smallest size, from two corners.
  const min = MIN.map((v, i) => Math.round(v * scale) + border[i] + border[i + 2]), far = Math.round(300 * scale);
  const small = await probe(`${place}; $a = ${pull(PLACES['bottom right'], -far, -far, 2)}; ${place}; $b = ${pull(PLACES['top left'], far, far, 2)}; Out-Json @{a = $a; b = $b}`, 'smallest');
  const [a, b] = [small?.a?.[2], small?.b?.[2]];
  check(!!a && near(a[2] - a[0], min[0], 1) && near(a[3] - a[1], min[1], 1) && a[0] === R0[0] && a[1] === R0[1],
        `pulled in past it, the window stops at its smallest (${a && [a[2] - a[0], a[3] - a[1]]}, wanted ${min}), its top left in place`);
  check(!!b && near(b[2] - b[0], min[0], 1) && near(b[3] - b[1], min[1], 1) && b[2] === R0[2] && b[3] === R0[3],
        `and from the top left, its bottom right in place (${b}, wanted ${min} up to ${R0.slice(2)})`);

  // The page is as big as its window again.
  await probe(`${place}; Out-Json @{ok = $true}`, 'back');
  const card = await until(() => s.eval(`(() => { const w = document.querySelector('.win').getBoundingClientRect(); return Math.abs(w.width - 700) <= 1 && Math.abs(w.height - 470) <= 1 && [w.width, w.height]; })()`), 5000);
  check(!!card, `the page fills it at its size (${card})`);

  // The theme maker, in the same window.
  await s.eval(`document.getElementById('make-theme')?.click(), 1`);
  const maker = await until(() => s.eval(`!!document.querySelector('.creator')`), 5000);
  const m = maker && await probe(`$o = ${pull(PLACES['bottom right'], N, N, 2)}; ${place}; Out-Json @{o = $o}`, 'the theme maker');
  check(sideOk(m?.o?.[2], pulled(R0, [0, 0, 1, 1], N, N), [0, 0, 1, 1]), `the theme maker's corner too (${maker ? m?.o?.[2] : 'the maker did not open'})`);

  // Maximised, nothing to pull; and back.
  await s.eval(`document.querySelector('#wc-max').click(), 1`); await sleep(1200);
  const z = await probe(`$z = [LoaferSizer]::Zoomed(); $c = [LoaferSizer]::Rect(); $o = [LoaferSizer]::Pull($c[0] + 12, [int](($c[1] + $c[3]) / 2), 60, 0); Out-Json @{z = $z; o = $o; after = [LoaferSizer]::Zoomed()}`, 'maximised');
  check(z?.z === true && z.after === true && `${z.o[2]}` === `${z.o[0]}`, `maximised, its side does nothing (${z?.o?.[0]}, then ${z?.o?.[2]})`);
  await s.eval(`document.querySelector('#wc-max').click(), 1`); await sleep(1200);
  const back = await probe(`$r = [LoaferSizer]::Rect(); ${place}; Out-Json @{r = $r; o = ${pull(PLACES.right, N, 0, 2)}}`, 'restored');
  check(`${back?.r}` === `${R0}` && sideOk(back?.o?.[2], pulled(R0, PLACES.right, N, 0), PLACES.right), `restored, where it was (${back?.r}), and its side goes again (${back?.o?.[2]})`);

  // Snapped (LOAF-669), each from where it was, and Snap's other windows put away.
  const [wl, wt, wr, wb] = start.work, mid = (wl + wr) / 2;
  const top = [Math.round(R0[0] + border[0] + 330 * scale), Math.round(R0[1] + 10 * scale)];
  const inner = r => r && [r[0] + border[0], r[1] + border[1], r[2] - border[2], r[3] - border[3]];
  const middle = Math.round((wt + wb) / 2);
  const snaps = await probe(`$o = @{}; ${[['left', wl, middle], ['right', start.screen[0] - 1, middle], ['top', Math.round(mid), 0]].map(([n, x, y]) =>
      `${place}; $o['${n}'] = [LoaferSizer]::Drag(${[...top, x, y].join(', ')}); $o['${n} zoomed'] = [LoaferSizer]::Zoomed(); [LoaferProbe]::Key(0x1B); Start-Sleep -Milliseconds 500; ` +
      `$r = [LoaferSizer]::Rect(); $o['${n} off'] = [LoaferSizer]::Drag([int](($r[0] + $r[2]) / 2), [Math]::Max($r[1], 0) + ${Math.round(12 * scale)}, ${Math.round(mid)}, ${Math.round(middle / 2)})`).join('; ')}; Out-Json $o`, 'snaps');
  // The scale is Loafer's own (--force-device-scale-factor): Windows still
  // counts with the border of its real one, 8 px at 100 %.
  const edges = (r, want) => !!r && r.every((v, i) => near(v, want[i], 2 + Math.abs(border[0] - 8)));
  // Halves no smaller than its smallest size.
  const half = Math.max((wr - wl) / 2, MIN[0] * scale);
  check(edges(inner(snaps?.left), [wl, wt, wl + half, wb]) && snaps['left zoomed'] === false, `dragged to the left side it takes that half (${inner(snaps?.left)}, of ${start.work})`);
  check(edges(inner(snaps?.right), [wr - half, wt, wr, wb]) && snaps['right zoomed'] === false, `to the right side, that one (${inner(snaps?.right)})`);
  check(snaps?.['top zoomed'] === true, `to the top, the whole screen (${snaps?.top})`);
  const sizeOf = r => r && [r[2] - r[0], r[3] - r[1]];
  for (const n of ['left', 'right', 'top']) {
    check(`${sizeOf(snaps?.[`${n} off`])}` === `${sizeOf(R0)}`, `dragged off the ${n} again, its own size (${sizeOf(snaps?.[`${n} off`])})`);
  }

  // Its own maximise button, pressed with the pointer: the middle of the
  // three, 46 wide and 32 tall, and the top edge over it still resizes.
  const inMax = [Math.round(R0[2] - border[2] - 69 * scale), Math.round(R0[1] + 18 * scale)];
  const pressed = await probe(`${place}; [void][LoaferSizer]::Pull(${inMax.join(', ')}, 0, 0); Start-Sleep -Milliseconds 900; $z = [LoaferSizer]::Zoomed(); ` +
      `[void][LoaferSizer]::Pull(${Math.round(wr - 69 * scale)}, ${Math.round(wt + 18 * scale)}, 0, 0); Start-Sleep -Milliseconds 900; $b = [LoaferSizer]::Rect(); ` +
      `${place}; Out-Json @{z = $z; b = $b; edge = [LoaferSizer]::Pull(${inMax[0]}, ${R0[1] + Math.round(2 * scale)}, 0, ${-N})}`, 'maximise');
  check(pressed?.z === true && `${pressed.b}` === `${R0}`, `its maximise button, pressed, fills the screen and puts it back (${pressed?.z}, ${pressed?.b})`);
  check(sideOk(pressed?.edge?.[2], pulled(R0, PLACES.top, 0, -N), PLACES.top), `the top edge over it resizes (${pressed?.edge?.[2]})`);

  await quitCleanly(child, LOG, check, `the browser at ${scale * 100} %`, () => br.send('Browser.close'));
  await until(() => exited, 60000);
}
if (failures) console.log(`  (profiles and logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
