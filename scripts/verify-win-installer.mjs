#!/usr/bin/env node
// Platforms: win
// Timeout: 3600
// The installer's card, LOAF-512, in the win11 VM (LOAF-473): the out dir's
// mini_installer.exe run in loafer-test's desktop session, as a person
// double-clicking it would, and the card read as it goes -- its window
// (class LoaferSetupCard) says what it shows, "Loafer Setup: Installing
// Loafer 0.8.75, Unpacking… 62%" and then how it ended:
// - a first install: the card is up within seconds, in Loafer's navy, its
//   steps in order and its percentage never going back; it ends "Loafer X
//   is installed. Opening Loafer…", closes by itself and Loafer opens;
// - the same version again (a repair): "Open Loafer", pressed with the real
//   pointer, opens it and the installer ends;
// - an update while Loafer runs: "Restart Loafer", pressed, restarts it on
//   the new loafer.exe (the running Loafer takes --loafer-restart-for-update
//   and restarts as its own menu would; Windows swaps new_loafer.exe in);
// - a newer Loafer installed: "A newer Loafer is installed", closed with its
//   ×, the installer ending with setup's code (4) and nothing opened;
// - --silent: no card at all;
// - over a Loafer whose folder was deleted by hand, its registry left
//   behind (LOAF-571): the install goes through, as every update used to
//   run the old version's own setup.exe first and failed with it gone.
// The "older" and "newer" installs are the real one with its version in the
// registry (pv) changed, and loafer.exe a byte longer, so the update has
// something to swap. Screenshots of each in $LOAFER_LOG_DIR (default $HOME/src/.logs)/win-installer/.
//
// Then uninstalling, by Windows' own uninstall command (LOAF-496): Loafer's
// card asks; pressed with the real pointer, Cancel keeps Loafer, Uninstall
// keeps the profile, and with "Also delete them" ticked the profile goes
// too.
//
//   node scripts/verify-win-installer.mjs <loafer-vm stand-in> <port>
//
// The stand-in and port aren't used: the installer is LOAFER_VM_BUILD's
// (scripts/verify-win.sh sets it). Leaves no Loafer installed.
import {execSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ssh, ensureMaster, sessionRun, lastJson} from './win/vm-ssh.mjs';

const BUILD = process.env.LOAFER_VM_BUILD;
if (!BUILD) { console.error('verify-win-installer: needs LOAFER_VM_BUILD, the out dir (scripts/verify-win.sh sets it)'); process.exit(2); }
const INSTALLER = path.join(BUILD, 'mini_installer.exe');
// The version folder's assembly manifest names the build's four numbers:
// 0.8.96.0, or after a Release of LOAF-418's versions 1.0.1.0 and 1.0.1.47 --
// the last shown as "1.0.1+47", as About and the installer's card write it.
const FULL = fs.readdirSync(BUILD).map(f => /^(\d+\.\d+\.\d+\.\d+)\.manifest$/.exec(f)?.[1]).find(Boolean);
const VERSION = FULL && FULL.replace(/^(\d+\.\d+\.\d+)\.(\d+)$/, (_, v, n) => n === '0' ? v : `${v}+${n}`);
if (!fs.existsSync(INSTALLER) || !VERSION) { console.error(`verify-win-installer: no mini_installer.exe or version manifest in ${BUILD}`); process.exit(2); }
const SHOTS = path.join(process.env.LOAFER_LOG_DIR || path.join(os.homedir(), 'src/.logs'), 'win-installer');
fs.mkdirSync(SHOTS, {recursive: true});
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
const shot = name => {
  const f = path.join(SHOTS, name);
  try {
    execSync(`virsh -c qemu:///system screenshot win11 ${f}.ppm >/dev/null && ffmpeg -loglevel error -y -i ${f}.ppm ${f}.png && rm ${f}.ppm`);
  } catch { console.log(`   (no screenshot ${name})`); }
};

// What SSH's session sees (files, the registry, processes): PowerShell.
function ps(script) {
  const enc = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\nfunction Out-Json($o) { $o | ConvertTo-Json -Compress -Depth 5 }\n${script}`,
    'utf16le').toString('base64');
  const r = ssh(`powershell -NoProfile -NonInteractive -EncodedCommand ${enc}`, {timeout: 180000});
  return lastJson(r.stdout || '') ?? {error: `${r.status}: ${(r.stderr || r.stdout || '').trim().slice(-300)}`};
}
// The card, and the real pointer, in the desktop session.
const CARD = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class LoaferCard {
  // The installer's card, or the uninstall card (LOAF-496).
  public static string Cls = "LoaferSetupCard";
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr dc, int x, int y);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  static bool aware = false;
  // "text|left|top|right|bottom|dpi", or "" with no card on screen. Its
  // "…" as "...": SSH's code page would make it something else. (The
  // escape stays an escape here: Windows PowerShell reads a script file
  // with no BOM as ANSI, so a "…" in it would be three other characters.)
  public static string State() {
    if (!aware) { aware = true; try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }
    var h = FindWindow(Cls, null);
    if (h == IntPtr.Zero || !IsWindowVisible(h)) return "";
    var s = new StringBuilder(256); GetWindowText(h, s, 256);
    R r; GetWindowRect(h, out r);
    return s.ToString().Replace("\\u2026", "...") + "|" + r.L + "|" + r.T + "|" + r.Rt + "|" + r.B + "|" + GetDpiForWindow(h);
  }
  // Whether the card is what's on top at a point of the screen.
  public static bool OnTop(int x, int y) {
    State();
    var h = FindWindow(Cls, null);
    var p = new P(); p.X = x; p.Y = y;
    var w = WindowFromPoint(p);
    return h != IntPtr.Zero && w != IntPtr.Zero && GetAncestor(w, 2) == h;
  }
  public static string Pixel(int x, int y) {
    var dc = GetDC(IntPtr.Zero); uint c = GetPixel(dc, x, y); ReleaseDC(IntPtr.Zero, dc);
    return String.Format("#{0:x2}{1:x2}{2:x2}", c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF);
  }
}
'@
`;
const APP = `(Join-Path $env:LOCALAPPDATA 'Loafer\\Application')`;

// The card's geometry, as loafer_setup_card.cc lays it out: a 32 DIP margin
// for the shadow all round, the card 360 DIP wide with 22 DIP padding; the
// button along the bottom, 36 tall; the × at the top right.
function parse(s) {
  if (!s) return null;
  const [text, l, t, r, b, dpi] = s.split('|');
  return {text: text.replace(/^Loafer Setup: /, ''), l: +l, t: +t, r: +r, b: +b, k: (+dpi || 96) / 96};
}
const buttonAt = c => [Math.round(c.l + c.k * (32 + 180)), Math.round(c.b - c.k * (32 + 22 + 18))];
const closeAt = c => [Math.round(c.l + c.k * (32 + 360 - 22 - 12)), Math.round(c.t + c.k * (32 + 36))];

// Runs the installer with |args| in the session and watches its card until
// the installer ends -- or, with |untilEnding|, until the card says how it
// ended (an ending with a button waits for a person). Every change of the
// card, timed; the colour inside the card and in its margin while it shows
// the bar.
async function runInstaller(tag, {args = '', untilEnding = false, limit = 480} = {}) {
  const script = `${CARD}
$a = @{FilePath = 'C:\\lt\\inst\\mini_installer.exe'; PassThru = $true}
${args ? `$a.ArgumentList = '${args}'` : ''}
$p = Start-Process @a
$null = $p.Handle
$sw = [Diagnostics.Stopwatch]::StartNew(); $seen = New-Object System.Collections.ArrayList; $last = '<none>'; $px = $null
while ($sw.ElapsedMilliseconds -lt ${limit * 1000}) {
  $s = [LoaferCard]::State()
  if ($s -ne $last) { [void]$seen.Add(@{t = $sw.ElapsedMilliseconds; s = $s}); $last = $s }
  $f = $s.Split('|')
  if (-not $px -and $s -match '%[|]' -and $sw.ElapsedMilliseconds -gt 1500) {
    $k = [double]$f[5] / 96
    $px = @{inside = [LoaferCard]::Pixel([int]$f[1] + [int](38 * $k), [int]$f[2] + [int](92 * $k));
            margin = [LoaferCard]::Pixel([int]$f[1] + [int](6 * $k), [int]$f[2] + [int](6 * $k))}
  }
  if ($p.HasExited) { break }
  if (${untilEnding ? '$true' : '$false'} -and $s -and $s -notmatch '%[|]') { Start-Sleep -Milliseconds 400; [void]$seen.Add(@{t = $sw.ElapsedMilliseconds; s = [LoaferCard]::State()}); break }
  Start-Sleep -Milliseconds 100
}
$exited = $p.HasExited
if (-not $exited -and -not ${untilEnding ? '$true' : '$false'}) {
  Stop-Process -Force -ErrorAction SilentlyContinue -Name mini_installer, setup
}
Out-Json @{pid = $p.Id; exited = $exited; code = $(if ($exited) { $p.ExitCode } else { $null }); seen = $seen; px = $px}`;
  // Screenshots as it goes, from here.
  let shooting = true, n = 0;
  const shots = (async () => {
    await sleep(4000);
    while (shooting && n < 6) { shot(`${tag}-${++n}`); await sleep(5000); }
  })();
  const r = await sessionRun(`${PROBE}\r\n${script}`, {timeout: (limit + 60) * 1000});
  shooting = false; await shots;
  const j = lastJson(r.out);
  if (!j) { console.log(`   (installer run ${tag}: ${r.why}; ${r.out.trim().split('\n').slice(-4).join(' | ')})`); return null; }
  j.cards = (j.seen || []).map(x => ({t: x.t, c: parse(x.s)}));
  for (const x of j.cards) console.log(`   ${String(x.t).padStart(6)} ms  ${x.c ? x.c.text : '(no card)'}`);
  return j;
}
// The installer, still waiting on its card, until it ends.
async function waitExit(pid, ms = 60000) {
  return ps(`$t = [DateTime]::Now.AddMilliseconds(${ms})
while ((Get-Process -Id ${pid} -ErrorAction SilentlyContinue) -and [DateTime]::Now -lt $t) { Start-Sleep -Milliseconds 200 }
Out-Json @{gone = -not (Get-Process -Id ${pid} -ErrorAction SilentlyContinue); card = $null}`);
}
async function cardNow() {
  const r = await sessionRun(`${PROBE}\r\n${CARD}\r\nOut-Json @{s = [LoaferCard]::State()}`, {timeout: 30000});
  return parse(lastJson(r.out)?.s || '');
}
// A real click at a point of the screen, if the card is what's there: a
// click on a window over it would press something else.
async function realClick([x, y], what, cls = 'LoaferSetupCard') {
  const r = await sessionRun(`${PROBE}\r\n${CARD}\r\n[LoaferCard]::Cls = '${cls}'\r\n$top = [LoaferCard]::OnTop(${x}, ${y})
if ($top) {
  [LoaferProbe]::ScreenMove(${x - 4}, ${y - 4}); Start-Sleep -Milliseconds 120
  [LoaferProbe]::ScreenMove(${x}, ${y}); Start-Sleep -Milliseconds 150
  [LoaferProbe]::Button($true); Start-Sleep -Milliseconds 110; [LoaferProbe]::Button($false)
}
Out-Json @{top = $top}`, {timeout: 30000});
  const top = !!lastJson(r.out)?.top;
  check(top, `the card is on top at ${what}, which is pressed with the pointer`);
  return top;
}

// Installed Loafer's processes and its files.
const LOAFER = `
$app = ${APP}
$procs = @(Get-CimInstance Win32_Process -Filter "Name = 'loafer.exe'" | Where-Object { $_.ExecutablePath -like "$app\\*" -and $_.CommandLine -notmatch '--type=' })
$exe = Join-Path $app 'loafer.exe'
Out-Json @{
  browsers = @($procs | ForEach-Object { $_.ProcessId })
  exe = $(if (Test-Path $exe) { (Get-Item $exe).Length } else { 0 })
  newExe = @(Get-ChildItem $app -Filter 'new_*.exe' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
  pv = (Get-ItemProperty 'HKCU:\\Software\\Loafer' -ErrorAction SilentlyContinue).pv
  version = Test-Path (Join-Path $app '${FULL}')
}`;
const loafer = () => ps(LOAFER);
async function untilLoafer(pred, ms = 60000) {
  const t0 = Date.now(); let s;
  while (Date.now() - t0 < ms) { s = loafer(); if (pred(s)) return s; await sleep(1000); }
  return s;
}
// Closed as a person closes it, and it has to go (LOAF-551): the close is
// sent from the desktop session -- one sent over SSH comes from another
// session, whose messages never reach Loafer's windows, so every close was
// the wait and then a silent kill. And only once its window is up, as a
// person can only close what they see: a first start after an install
// takes minutes in the VM -- 190 s watched on 0.8.96's Win-Dev, one process
// paging in the component build's ~490 DLLs, Windows scanning each as new,
// then every process and the window at once -- and a close asked before
// reached no window: taskkill said it "can only be terminated forcefully",
// and Loafer came up after and stayed. So the wait is 300 s, and the time
// it took is in the line. Still there after, it's a FAIL, then killed.
async function closeLoafer() {
  // Nothing running, nothing to close: the cleanup at the end runs after the
  // uninstall, and waiting for a window there was two minutes of nothing.
  if (!loafer().browsers?.length) return;
  const r = await sessionRun(`${PROBE}
$sw = [Diagnostics.Stopwatch]::StartNew()
while ([LoaferProbe]::Window() -eq [IntPtr]::Zero -and $sw.ElapsedMilliseconds -lt 300000) { Start-Sleep -Milliseconds 250 }
$up = [LoaferProbe]::Window() -ne [IntPtr]::Zero
$ms = $sw.ElapsedMilliseconds
$said = (taskkill /im loafer.exe 2>&1 | Out-String).Trim() -replace '\\s+', ' '
Out-Json @{up = $up; ms = $ms; said = $said}`, {timeout: 340000});
  const a = lastJson(r.out) || {};
  check(a.up, `its window is up to be closed (${a.up ? `${a.ms} ms` : r.why || 'none in 300 s'})`);
  const s = await untilLoafer(s => !s.browsers?.length, 20000);
  check(!s.browsers?.length, `Loafer closes when asked, nothing forced${s.browsers?.length ? ` (taskkill: ${(a.said || '').slice(0, 160)})` : ''}`);
  if (s.browsers?.length) ssh('taskkill /f /t /im loafer.exe >nul 2>&1');
  await sleep(1500);
}
// Started from the session, as from the Start menu.
async function openLoafer() {
  await sessionRun(`Start-Process (Join-Path ${APP} 'loafer.exe') -ArgumentList '--no-first-run','--no-default-browser-check','--disable-audio-output','about:blank'
Out-Json @{started = $true}`, {timeout: 30000});
  return untilLoafer(s => s.browsers?.length > 0, 60000);
}
function uninstall() {
  ssh('taskkill /f /t /im loafer.exe >nul 2>&1 & taskkill /f /im mini_installer.exe >nul 2>&1 & taskkill /f /im setup.exe >nul 2>&1');
  return ps(`$app = ${APP}
Get-ChildItem $app -Directory -ErrorAction SilentlyContinue | ForEach-Object {
  $setup = Join-Path $_.FullName 'Installer\\setup.exe'
  if (Test-Path $setup) { Start-Process $setup -ArgumentList '--uninstall','--force-uninstall' -Wait }
}
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $env:LOCALAPPDATA 'Loafer'), 'HKCU:\\Software\\Loafer',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Loafer',
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Loafer.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Loafer.lnk')
Out-Json @{gone = -not (Test-Path $app)}`);
}
const setPv = v => ps(`Set-ItemProperty 'HKCU:\\Software\\Loafer' -Name pv -Value '${v}'; Out-Json @{pv = (Get-ItemProperty 'HKCU:\\Software\\Loafer').pv}`);
const near = (a, b, d = 24) => a && b && [1, 3, 5].every(i => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= d);
const endingOf = run => [...(run?.cards || [])].reverse().find(x => x.c && !/%$/.test(x.c.text))?.c;

ensureMaster();
// ================================================================================
console.log(`>> ${INSTALLER} (Loafer ${VERSION}) into the VM`);
{
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-inst-'));
  fs.symlinkSync(INSTALLER, path.join(stage, 'mini_installer.exe'));
  const tar = spawnSync('tar', ['-C', stage, '-chf', '-', 'mini_installer.exe'], {maxBuffer: 1 << 30});
  const up = ssh('(if not exist C:\\lt\\inst mkdir C:\\lt\\inst) & tar -xf - -C C:/lt/inst', {input: tar.stdout, timeout: 300000});
  fs.rmSync(stage, {recursive: true, force: true});
  check(up.status === 0, 'the installer copied in');
  if (up.status !== 0) process.exit(1);
}
check(uninstall().gone, 'no Loafer installed to begin with');

// ================================================================================
console.log('>> a first install');
let run = await runInstaller('first', {limit: 600});
let first = run?.cards.find(x => x.c);
// Windows' own scan of a new installer comes before any of it runs.
check(!!first && first.t < 10000, `the card is up within 10 s (${first?.t} ms)`);
check(first?.c.text.startsWith(`Installing Loafer ${VERSION}, `), `it says "Installing Loafer ${VERSION}" (${first?.c.text})`);
const progress = (run?.cards || []).filter(x => x.c && /%$/.test(x.c.text)).map(x => ({step: x.c.text.replace(/^.*?, (.*) \d+%$/, '$1'), pct: +/(\d+)%$/.exec(x.c.text)[1]}));
const steps = [...new Set(progress.map(p => p.step))];
check(steps.length >= 3, `it goes through its steps (${steps.join(' → ')})`);
check(progress.every((p, i) => !i || p.pct >= progress[i - 1].pct), `its percentage never goes back (${progress.map(p => p.pct).join(' ')})`);
check(near(run?.px?.inside, '#1e2b4a', 12), `the card is Loafer's navy (${run?.px?.inside})`);
// Not the card's navy, nor the black of an unlayered window: whatever is
// behind, darkened by the shadow. 40 off navy read a dark wallpaper as the
// card (Windows Spotlight's grey rock, #3c444e, 2026-12-14).
check(run?.px?.margin && !near(run.px.margin, '#1e2b4a', 12) && !near(run.px.margin, '#000000', 8),
      `its margin shows what's behind it, not the card (${run?.px?.margin})`);
let end = endingOf(run);
check(end?.text === `Loafer ${VERSION} is installed. Opening Loafer...`, `it ends "Loafer ${VERSION} is installed. Opening Loafer..." (${end?.text})`);
check(run?.exited && run.code === 0, `the card closes by itself and the installer ends, 0 (${run?.exited ? run.code : 'still running'})`);
let st = await untilLoafer(s => s.browsers?.length > 0, 30000);
check(st.browsers?.length > 0 && st.version, `Loafer opens, installed (${JSON.stringify(st)})`);
const exeSize = st.exe;
check(!!st.pv, `its version is in the registry (pv ${st.pv})`);
await closeLoafer();

// ================================================================================
console.log('>> the same version again, Loafer closed');
run = await runInstaller('repair', {untilEnding: true});
end = endingOf(run);
check(end?.text === `Loafer ${VERSION} is installed. Open it now, or later from the Start menu.`, `it ends with the choice to open it (${end?.text})`);
shot('repair-ending');
if (end && run.pid) {
  await realClick(buttonAt(end), '"Open Loafer"');
  check((await waitExit(run.pid)).gone, 'the card goes and the installer ends');
  st = await untilLoafer(s => s.browsers?.length > 0, 30000);
  check(st.browsers?.length > 0, 'Loafer opens');
}
await closeLoafer();

// ================================================================================
console.log('>> an update while Loafer runs');
// An older Loafer, as far as setup can tell: its version lower, its
// loafer.exe not this one.
// Just closed, loafer.exe may be held a moment longer (Windows' own scan).
ps(`$exe = Join-Path ${APP} 'loafer.exe'
for ($i = 0; $i -lt 30 -and (Get-Item $exe).Length -eq ${exeSize}; $i++) {
  try { $f = [IO.File]::Open($exe, 'Append', 'Write'); $f.WriteByte(0); $f.Close() } catch { Start-Sleep -Milliseconds 500 }
}
Out-Json @{size = (Get-Item $exe).Length}`);
check(setPv('0.8.1.0').pv === '0.8.1.0', 'the installed Loafer made "older"');
st = await openLoafer();
const before = st.browsers || [];
check(before.length > 0 && st.exe === exeSize + 1, `it runs (${JSON.stringify(st)})`);
await sleep(3000);
run = await runInstaller('in-use', {untilEnding: true});
end = endingOf(run);
check(end?.text === `Loafer ${VERSION} is installed. Restart Loafer to use it.`, `it asks for a restart (${end?.text})`);
st = loafer();
// Chromium's own name for it: only setup and the swap see it.
check(st.newExe?.includes('new_chrome.exe'), `the new loafer.exe waits beside the running one (${st.newExe?.join(', ')})`);
shot('in-use-ending');
if (end && run.pid) {
  await realClick(buttonAt(end), '"Restart Loafer"');
  check((await waitExit(run.pid)).gone, 'the card goes and the installer ends');
  st = await untilLoafer(s => s.browsers?.length > 0 && !s.browsers.some(p => before.includes(p)) && !s.newExe?.length, 60000);
  check(st.browsers?.length > 0 && !st.browsers.some(p => before.includes(p)), `Loafer restarted (${before} → ${st.browsers})`);
  check(!st.newExe?.length && st.exe === exeSize, `on the new loafer.exe, swapped in (${st.exe} bytes, ${st.newExe?.join(', ') || 'no new_*.exe'})`);
  check(st.pv === FULL, `the registry has the new version (${st.pv})`);
}
await closeLoafer();

// ================================================================================
console.log('>> a newer Loafer installed');
check(setPv('9.0.0.0').pv === '9.0.0.0', 'the installed Loafer made "newer"');
run = await runInstaller('newer', {untilEnding: true});
end = endingOf(run);
check(end?.text === `A newer Loafer is installed. This installer has ${VERSION}, an older one.`, `it says a newer one is there (${end?.text})`);
shot('newer-ending');
if (end && run.pid) {
  await realClick(closeAt(end), 'its ×');
  const gone = await waitExit(run.pid);
  check(gone.gone, 'the card goes and the installer ends');
  st = loafer();
  check(!st.browsers?.length, 'nothing opens');
}
setPv(FULL);

// ================================================================================
console.log('>> --silent');
run = await runInstaller('silent', {args: '--silent --do-not-launch-chrome'});
check(run?.exited && run.code === 0, `the install ends, 0 (${run?.exited ? run.code : 'still running'})`);
check(run && !run.cards.some(x => x.c), 'with no card');

// ================================================================================
console.log('>> over a Loafer whose folder was deleted, LOAF-571');
// An older Loafer as its registry tells it, its folder gone: what deleting
// %LOCALAPPDATA%\Loafer\Application by hand leaves behind. The registry
// still names the old version's setup.exe for a downgrade's cleanup, and
// the breaking version above every Loafer one that made setup run it.
check(setPv('0.8.1.0').pv === '0.8.1.0', 'the installed Loafer made "older"');
// That cleanup command names the version folder of the install that wrote
// it, the old one's -- this install's own would be put back before the step
// runs, and find its setup.exe there.
const left = ps(`$k = Get-ItemProperty 'HKCU:\\Software\\Loafer'
$cmd = ([string]$k.DowngradeCleanupCommand).Replace('\\${FULL}\\', '\\0.8.1.0\\')
Set-ItemProperty 'HKCU:\\Software\\Loafer' -Name DowngradeCleanupCommand -Value $cmd
Remove-Item -Recurse -Force ${APP}
$m = [regex]::Match([string]$cmd, '^\\s*"([^"]+)"')
Out-Json @{gone = -not (Test-Path ${APP}); cmd = $cmd; target = $m.Groups[1].Value; there = $(if ($m.Success) { Test-Path $m.Groups[1].Value } else { $null }); breaking = $k.CleanInstallRequiredForVersionBelow}`);
check(left?.gone, 'its folder deleted, its registry left');
console.log(`   (the registry's downgrade cleanup: ${left?.cmd}; breaking version ${left?.breaking})`);
check(!!left?.cmd && left.there === false, `the registry names an old setup.exe that isn't there (${left?.target})`);
run = await runInstaller('over-deleted', {args: '--silent --do-not-launch-chrome'});
check(run?.exited && run.code === 0, `the install goes through, 0 (${run?.exited ? run.code : 'still running'})`);
st = loafer();
check(st.pv === FULL && st.exe > 0, `Loafer is installed again, at ${FULL} (pv ${st.pv}, loafer.exe ${st.exe} bytes)`);
if (!(st.pv === FULL && st.exe > 0)) {
  // Failed, it leaves no Loafer: a clean one for the uninstall's cases, so
  // they test the uninstall rather than fail after this.
  uninstall();
  run = await runInstaller('over-deleted-clean', {args: '--silent --do-not-launch-chrome'});
  console.log(`   (installed afresh for what follows: ${run?.exited ? run.code : 'still running'})`);
}

// ================================================================================
// LOAF-496: uninstalling from Windows' Apps list -- its UninstallString, as
// Settings runs it -- asks with Loafer's own card. Cancel keeps Loafer;
// Uninstall removes it and keeps the profile; with "Also delete them"
// ticked, the profile goes too. Every button pressed with the real pointer.
const UNI = 'LoaferUninstallCard';
const DATA = `(Join-Path $env:LOCALAPPDATA 'Loafer\\User Data')`;
const dataThere = () => ps(`Out-Json @{data = Test-Path (Join-Path ${DATA} 'Local State'); app = Test-Path (Join-Path ${APP} 'loafer.exe')}`);
// The card's geometry, as loafer_uninstall_card_win.cc lays it out: the
// 32 DIP shadow margin, 22 DIP padding, the two 36 DIP buttons side by side
// along the bottom with a 10 DIP gap, the box 38 DIP above their top.
const half = (360 - 2 * 22 - 10) / 2;
const cancelAt = c => [Math.round(c.l + c.k * (32 + 22 + half / 2)), Math.round(c.b - c.k * (32 + 22 + 18))];
const uninstallAt = c => [Math.round(c.l + c.k * (32 + 360 - 22 - half / 2)), Math.round(c.b - c.k * (32 + 22 + 18))];
const boxAt = c => [Math.round(c.l + c.k * (32 + 22 + 8)), Math.round(c.b - c.k * (32 + 22 + 36 + 28))];
// Starts the uninstall in the session and waits for the card.
async function startUninstall() {
  const r = await sessionRun(`${PROBE}\r\n${CARD}\r\n[LoaferCard]::Cls = '${UNI}'
$u = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Loafer').UninstallString
$m = [regex]::Match($u, '^\\s*"([^"]+)"\\s*(.*)$')
$p = Start-Process -FilePath $m.Groups[1].Value -ArgumentList $m.Groups[2].Value -PassThru
$sw = [Diagnostics.Stopwatch]::StartNew(); $s = ''
while ($sw.ElapsedMilliseconds -lt 60000 -and -not $p.HasExited) { $s = [LoaferCard]::State(); if ($s) { break }; Start-Sleep -Milliseconds 200 }
Start-Sleep -Milliseconds 600
Out-Json @{pid = $p.Id; cmd = $u; s = [LoaferCard]::State(); exited = $p.HasExited}`, {timeout: 120000});
  const j = lastJson(r.out) || {};
  j.card = parse(j.s || '');
  return j;
}
async function uninstallCard() {
  const r = await sessionRun(`${PROBE}\r\n${CARD}\r\n[LoaferCard]::Cls = '${UNI}'\r\nOut-Json @{s = [LoaferCard]::State()}`, {timeout: 30000});
  return parse(lastJson(r.out)?.s || '');
}

console.log('>> uninstalling, LOAF-496');
await openLoafer();
await closeLoafer();
check(dataThere().data, 'the profile is there to keep');

let u = await startUninstall();
check(/--uninstall/.test(u.cmd || ''), `Windows' uninstall command is setup's --uninstall (${u.cmd})`);
check(u.card?.text === 'Uninstall Loafer? Also delete them: off', `Loafer's card asks, the box clear ("${u.card?.text}")`);
shot('uninstall-card');
if (u.card) {
  await realClick(cancelAt(u.card), 'Cancel', UNI);
  check((await waitExit(u.pid, 60000)).gone, 'Cancel: the card goes and setup ends');
  const d = dataThere();
  check(d.app && d.data, 'Loafer and its profile are still there');
}

u = await startUninstall();
if (u.card) {
  await realClick(uninstallAt(u.card), 'Uninstall', UNI);
  check((await waitExit(u.pid, 180000)).gone, 'Uninstall: setup ends');
  const d = dataThere();
  check(!d.app, 'Loafer is uninstalled');
  check(d.data, 'its profile stays');
} else check(false, 'the card asks a second time');

run = await runInstaller('reinstall', {args: '--silent --do-not-launch-chrome'});
check(run?.exited && run.code === 0, 'installed again, on the kept profile');
u = await startUninstall();
if (u.card) {
  await realClick(boxAt(u.card), 'the box', UNI);
  const c = await uninstallCard();
  check(c?.text === 'Uninstall Loafer? Also delete them: on', `the box is ticked ("${c?.text}")`);
  shot('uninstall-card-ticked');
  await realClick(uninstallAt(c || u.card), 'Uninstall', UNI);
  check((await waitExit(u.pid, 180000)).gone, 'Uninstall, ticked: setup ends');
  const d = dataThere();
  check(!d.app, 'Loafer is uninstalled');
  check(!d.data, 'and its profile is deleted');
} else check(false, 'the card asks a third time');

await closeLoafer();
check(uninstall().gone, 'Loafer uninstalled again');
console.log(`   (screenshots: ${SHOTS})`);
console.log(failures ? `\n${failures} Windows installer check(s) failed` : '\nall Windows installer checks passed');
process.exit(failures ? 1 : 0);
