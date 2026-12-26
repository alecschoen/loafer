#!/usr/bin/env node
// Platforms: win
// Where Windows can take hold of the Settings window (LOAF-609). In Oxford the
// settings start 32 px down, under Windows' buttons, and the strip that moves
// the window had gone down with them: its top, where one takes hold of a
// window, did nothing. In every theme:
//
//   - WM_NCHITTEST along the top, from the list to beside Windows' buttons:
//     HTCAPTION from 8 px down to 24, and the page's own further down;
//   - and in Oxford, pulled there with the real pointer, the window moves.
//
//   node scripts/verify-win-settings-drag.mjs <scripts/win/loafer-vm.mjs> <port>
//
// Its own browser and profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';
import {THEMES} from './lib/themes.mjs';
import {sessionRun} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, base = `http://127.0.0.1:${PORT}`;
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-settings-drag-')), profile = path.join(TMP, 'profile'), LOG = path.join(TMP, 'chrome.log');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 40, favorites: [],
  spaces: THEMES.map((t, i) => ({id: i + 1, name: t.name, emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', theme: t.id,
                                 ...(t.looks.length ? {look: t.looks[0].id} : {}), folders: [], pins: []}))}}}));
const child = spawn(BIN, [
  '--no-sandbox', '--test-type', '--disable-audio-output', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1200,760', 'about:blank',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 60000)) { check(false, 'the browser came up'); process.exit(1); }
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const sbT = await until(async () => (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await until(() => sb.eval(`document.querySelectorAll('.sp').length === ${THEMES.length}`));
const s = await openSettingsWindow(PORT, {group: 'privacy'});
await sleep(1500);

// The window at a point, whichever of Loafer's it is, and what it says is there.
const HITS = `${PROBE}
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class LoaferHits {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  static IntPtr Top(int x, int y) { return GetAncestor(WindowFromPoint(new P { X = x, Y = y }), 2); }
  public static string At(int[] xy) {
    var b = new StringBuilder();
    for (int i = 0; i + 1 < xy.Length; i += 2) {
      long l = ((long)(ushort)(short)xy[i + 1] << 16) | (ushort)(short)xy[i];
      b.Append((int)SendMessage(Top(xy[i], xy[i + 1]), 0x84, IntPtr.Zero, new IntPtr(l))).Append(' ');
    }
    return b.ToString().Trim();
  }
  public static string Place(int x, int y) { R r; GetWindowRect(Top(x, y), out r); return r.L + "," + r.T; }
}
'@
[void][LoaferProbe]::Info()
`;
const CAPTION = 2;
const geo = () => s.eval(`(() => { const w = document.querySelector('.win').getBoundingClientRect(), c = document.querySelector('.content').getBoundingClientRect();
  return {x: screenX + w.left, y: screenY + w.top, w: w.width, page: c.left - w.left, down: c.top - w.top, dpr: devicePixelRatio}; })()`);
const DRAGS = [8, 12, 16, 20, 24], NOT = [60, 80];
for (const [i, theme] of THEMES.entries()) {
  await sb.eval(`document.querySelector('.sp[data-space="${i + 1}"]').click(), 1`);
  await until(() => s.eval(`document.documentElement.dataset.parts?.includes('rows-${theme.parts.rows}')`), 3000);
  await sleep(700);
  const g = await geo();
  const xs = [g.page + 30, g.page + (g.w - g.page) / 2, g.w - 150];
  const ys = [...DRAGS, ...NOT];
  const pts = xs.flatMap(x => ys.flatMap(y => [Math.round((g.x + x) * g.dpr), Math.round((g.y + y) * g.dpr)]));
  const r = await sessionRun(`${HITS}\n"HITS " + [LoaferHits]::At(@(${pts.join(',')}))`, {timeout: 30000});
  const hits = ((r.out || '').match(/HITS ([\d -]+)/)?.[1] || '').trim().split(' ').map(Number);
  const bad = hits.length !== xs.length * ys.length ? [`read ${(r.out || r.why || '').slice(0, 200)}`] :
      hits.flatMap((h, k) => (h === CAPTION) === (k % ys.length < DRAGS.length) ? [] : [`${ys[k % ys.length]} px down, ${Math.round(xs[Math.floor(k / ys.length)])} across: ${h}`]);
  check(!bad.length, `${theme.name}: the window's top moves it, all the way to Windows' buttons, and nothing further down does (the settings start ${g.down} px down)${bad.length ? `; but ${bad.join('; ')}` : ''}`);
  if (theme.id === 'oxford') {
    const X = Math.round((g.x + g.page + 200) * g.dpr), Y = Math.round((g.y + 16) * g.dpr);
    const d = await sessionRun(`${HITS}\n$a = [LoaferHits]::Place(${X}, ${Y}); [LoaferProbe]::Drag(@(${X}, ${Y}, ${X + 60}, ${Y + 40}), 12, 12); Start-Sleep -Milliseconds 300; "MOVED " + $a + " " + [LoaferHits]::Place(${X + 60}, ${Y + 60})`, {timeout: 30000});
    const m = (d.out || '').match(/MOVED (-?\d+),(-?\d+) (-?\d+),(-?\d+)/)?.slice(1).map(Number);
    check(m && m[2] - m[0] >= 40 && m[2] - m[0] <= 70 && m[3] - m[1] >= 25 && m[3] - m[1] <= 50, `${theme.name}: pulled there with the pointer, it moves (${m ? `${m[2] - m[0]},${m[3] - m[1]}` : (d.out || d.why || '').slice(0, 200)}, the pointer 60,40)`);
  }
}
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `${failures} failed` : 'all ok');
process.exit(failures ? 1 : 0);
