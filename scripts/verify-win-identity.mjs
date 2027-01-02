#!/usr/bin/env node
// Platforms: win
// The names Windows sees, LOAF-475, in the win11 VM (LOAF-473) -- the
// Windows side of verify-identity.mjs:
// - every process of a launch is loafer.exe, none chrome.exe;
// - its registry key is HKCU\Software\Loafer, never Chromium's;
// - the window's AppUserModelID is Loafer's, shoes.alec.Loafer (the
//   taskbar groups and pins by it);
// - with no --user-data-dir, the profile is %LOCALAPPDATA%\Loafer\User Data,
//   and nothing appears under %LOCALAPPDATA%\Chromium; that one can't be
//   debugged (LOAF-697; Linux: verify-debug-port.mjs).
// Windows' side read by PowerShell in loafer-test's session, through the
// agent (scripts/win/probe.ps1).
//
//   node scripts/verify-win-identity.mjs <loafer-vm stand-in> <port>
//
// Uses <port> (DevTools). Its own browser, twice; the second on the VM
// user's own default profile, removed before and after.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {sessionRun, lastJson} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-identity-'));
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  return null;
}
async function probe(body, what) {
  const r = await sessionRun(`${PROBE}\r\n${body}`, {timeout: 60000});
  const j = lastJson(r.out);
  if (!j) console.log(`   (probe ${what}: ${r.why}; ${r.out.trim().split('\n').slice(-3).join(' | ')})`);
  return j;
}

let child = null, exited = false;
process.on('exit', () => { if (child && !exited) child.kill('SIGTERM'); });
process.on('SIGTERM', () => process.exit(1));
async function launch(profileArgs, logName, {debugged = true} = {}) {
  const log = path.join(TMP, logName);
  exited = false;
  child = spawn(BIN, [
    '--test-type', '--disable-audio-output', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', ...profileArgs, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1100,760',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
  // Closed by its window: there is no DevTools to ask.
  if (!debugged) return {log, quit: tag => quitCleanly(child, log, check, tag, () => probe(CLOSE, 'close'))};
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 120000, 500);
  check(!!up, 'the browser came up in the VM');
  if (!up) process.exit(1);
  const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  const close = () => new Promise(r => { ws.send(JSON.stringify({id: 1, method: 'Browser.close'})); setTimeout(r, 200); });
  return {log, quit: (tag) => quitCleanly(child, log, check, tag, close)};
}

// What's running from the build, the registry, and the folders.
const STATE = `
$procs = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like 'C:\\lt\\bin\\*' })
$types = @($procs | ForEach-Object { if ($_.CommandLine -match '--type=([\\w-]+)') { $Matches[1] } else { 'browser' } })
Out-Json @{
  names = @($procs | ForEach-Object { $_.Name } | Sort-Object -Unique)
  types = @($types | Sort-Object -Unique)
  chrome = @(Get-Process -Name chrome, chromium -ErrorAction SilentlyContinue).Count
  loaferKey = Test-Path 'HKCU:\\Software\\Loafer'
  loaferKeys = @(if (Test-Path 'HKCU:\\Software\\Loafer') { Get-ChildItem 'HKCU:\\Software\\Loafer' | ForEach-Object { $_.PSChildName } })
  chromiumKey = Test-Path 'HKCU:\\Software\\Chromium'
  loaferData = Test-Path (Join-Path $env:LOCALAPPDATA 'Loafer\\User Data\\Default')
  chromiumData = Test-Path (Join-Path $env:LOCALAPPDATA 'Chromium')
  window = [LoaferProbe]::Info()
}`;
const CLOSE = `
$p = Get-Process -Name loafer | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
Out-Json @{closed = [bool]($p -and $p.CloseMainWindow())}`;
const CLEAN = `
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue 'HKCU:\\Software\\Chromium', 'HKCU:\\Software\\Loafer',
  (Join-Path $env:LOCALAPPDATA 'Loafer\\User Data'), (Join-Path $env:LOCALAPPDATA 'Chromium')
Out-Json @{cleaned = $true}`;

const clean = await probe(CLEAN, 'clean');
check(!!clean, 'the registry keys and folders cleared before the launch');

// ================================================================================
console.log('>> a launch with a profile of its own');
let b = await launch([`--user-data-dir=${path.join(TMP, 'profile')}`], 'chrome.log');
await sleep(3000);
let st = await until(() => probe(STATE, 'state').then(j => j?.window?.found ? j : null), 20000, 1000);
console.log(`   (${JSON.stringify(st)})`);
check(!!st, 'its window and processes read in the session');
if (st) {
  check(st.names.length === 1 && st.names[0] === 'loafer.exe', `every process is loafer.exe (${st.names.join(', ')}; ${st.types.join(', ')})`);
  check(st.chrome === 0, `no chrome.exe or chromium.exe running (${st.chrome})`);
  check(st.loaferKey, `HKCU\\Software\\Loafer is written (${st.loaferKeys.join(', ') || 'no subkeys'})`);
  check(!st.chromiumKey, 'HKCU\\Software\\Chromium isn\'t');
  // With a profile of its own the ID has the profile in it, and Chromium
  // cuts a long component in its middle (ShellUtil::BuildAppUserModelId):
  // shoes.alec.Loaf<user hash's end>.<dir hash>.Default.
  check(/^shoes\.alec\.Loaf/.test(st.window.aumid || ''), `the window's AppUserModelID is Loafer's (${st.window.aumid})`);
  check(!st.loaferData && !st.chromiumData, 'nothing in %LOCALAPPDATA% with a profile of its own');
  // The agent brings it forward, as a person starting it would have it:
  // the focus checks rely on that (scripts/win/agent.ps1).
  check(st.window.foreground, 'its window is the foreground one');
}
await b.quit('identity-profile');

// ================================================================================
console.log('>> a launch on the default profile');
b = await launch([], 'chrome-default.log', {debugged: false});
st = await until(() => probe(STATE, 'state').then(j => j?.window?.found && j.loaferData ? j : null), 120000, 1000);
console.log(`   (${JSON.stringify(st)})`);
if (st) {
  check(st.loaferData, 'the profile is %LOCALAPPDATA%\\Loafer\\User Data\\Default');
  check(!st.chromiumData, 'nothing under %LOCALAPPDATA%\\Chromium');
  check(/^shoes\.alec\.Loafer/.test(st.window.aumid || ''), `the window's AppUserModelID on the default profile (${st.window.aumid})`);
  const port = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok, () => false);
  check(!port, `it can't be debugged (the port is ${port ? 'open' : 'closed'})`);
} else check(false, 'its state read in the session');
await b.quit('identity-default');
await probe(CLEAN, 'clean after');

console.log(failures ? `\n${failures} Windows identity check(s) failed` : '\nall Windows identity checks passed');
process.exit(failures ? 1 : 0);
