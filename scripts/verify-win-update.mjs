#!/usr/bin/env node
// Platforms: win
// Timeout: 2400
// Loafer updating itself on Windows (LOAF-498), in the win11 VM (LOAF-473):
// the out dir's mini_installer.exe installed for the test account, then
// made "older" as verify-win-installer.mjs makes it (its version in the
// registry lowered, loafer.exe a byte longer, so the update has something
// to swap). Installed Loafer, started from the session as from the Start
// menu, is pointed at a stand-in release on this host with
// --loafer-update-url and a key made for the run with --loafer-update-key
// (scripts/sign-update.mjs), the stand-in's latest.json naming a newer
// Windows version and this installer:
//
//   - soon after launch it asks for latest.json, its signature and the
//     installer, and runs the installer hidden while it runs: setup leaves
//     the new loafer.exe beside the running one;
//   - the sidebar's "Update ready" card says "Restart for Loafer <v>";
//   - the card pressed restarts Loafer on the new loafer.exe, swapped in,
//     the registry at the new version, the page that was open still open;
//   - nothing waits after: no card, no new_*.exe, and "Loafer Update" gone.
//
// A screenshot of the card in $LOAFER_LOG_DIR (default $HOME/src/.logs)/win-update/.
//
//   node scripts/verify-win-update.mjs <loafer-vm stand-in> <port>
//
// The stand-in isn't used: the installer is LOAFER_VM_BUILD's (scripts/
// verify-win.sh sets it), and installed Loafer is started here. Leaves no
// Loafer installed.
import {execSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ssh, ensureMaster, forward, unforward, sessionRun, lastJson} from './win/vm-ssh.mjs';
import {fileEntry, makeKeyPair, manifestText, signManifest} from './sign-update.mjs';
// LoaferProbe, for Loafer's window (closeLoafer).
const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'win/probe.ps1'), 'utf8');

const [, portArg] = process.argv.slice(2);
const BUILD = process.env.LOAFER_VM_BUILD;
if (!BUILD || !portArg) { console.error('verify-win-update: needs LOAFER_VM_BUILD and a port (scripts/verify-win.sh gives both)'); process.exit(2); }
const PORT = +portArg, SP = PORT + 7;
const INSTALLER = path.join(BUILD, 'mini_installer.exe');
// The version folder's assembly manifest names the build's four numbers:
// 0.8.96.0, or after a Release of LOAF-418's versions 1.0.1.0 and 1.0.1.47 --
// the last shown as "1.0.1+47", as About and the installer's card write it.
const FULL = fs.readdirSync(BUILD).map(f => /^(\d+\.\d+\.\d+\.\d+)\.manifest$/.exec(f)?.[1]).find(Boolean);
const VERSION = FULL && FULL.replace(/^(\d+\.\d+\.\d+)\.(\d+)$/, (_, v, n) => n === '0' ? v : `${v}+${n}`);
if (!fs.existsSync(INSTALLER) || !VERSION) { console.error(`verify-win-update: no mini_installer.exe or version manifest in ${BUILD}`); process.exit(2); }
// What the stand-in release calls itself: newer than what runs, by its
// Windows version, which is what Loafer compares.
const [ma, mi, bu] = FULL.split('.').map(Number);
const NEXT = `${ma}.${mi}.${bu + 1}`;
const SHOTS = path.join(process.env.LOAFER_LOG_DIR || path.join(os.homedir(), 'src/.logs'), 'win-update');
fs.mkdirSync(SHOTS, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000, every = 500) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(every); }
  return null;
}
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
  const r = ssh(`powershell -NoProfile -NonInteractive -EncodedCommand ${enc}`, {timeout: 600000});
  return lastJson(r.stdout || '') ?? {error: `${r.status}: ${(r.stderr || r.stdout || '').trim().slice(-300)}`};
}
const APP = `(Join-Path $env:LOCALAPPDATA 'Loafer\\Application')`;
// A profile of its own: Chromium takes no DevTools port on the default one.
const DATA = `'C:\\lt\\p\\win-update'`;
const loafer = () => ps(`
$app = ${APP}
$procs = @(Get-CimInstance Win32_Process -Filter "Name = 'loafer.exe'" | Where-Object { $_.ExecutablePath -like "$app\\*" -and $_.CommandLine -notmatch '--type=' })
$exe = Join-Path $app 'loafer.exe'
Out-Json @{
  browsers = @($procs | ForEach-Object { $_.ProcessId })
  exe = $(if (Test-Path $exe) { (Get-Item $exe).Length } else { 0 })
  newExe = @(Get-ChildItem $app -Filter 'new_*.exe' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
  pv = (Get-ItemProperty 'HKCU:\\Software\\Loafer' -ErrorAction SilentlyContinue).pv
  download = Test-Path (Join-Path ${DATA} 'Loafer Update')
}`);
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
// takes minutes in the VM (190 s watched: the component build's ~490 DLLs,
// Windows scanning each as new; verify-win-installer.mjs has the rest),
// and a close asked before reached no window. So the wait is 300 s, and
// the time it took is in the line. Still there after, it's a FAIL, then
// killed.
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

// --- the stand-in release, on this host, reached from the VM through SSH ----------
const KEY = makeKeyPair();
const entry = await fileEntry(INSTALLER);
let serve = 'newer';  // 'newer' | 'same'
const asked = [];
const server = http.createServer((req, res) => {
  asked.push(req.url);
  const v = serve === 'newer' ? NEXT : VERSION;
  const body = manifestText({version: v, windowsVersion: serve === 'newer' ? `${NEXT}.0` : FULL, tag: `v${v}`, files: {'win-x64': entry}});
  if (req.url === '/latest/download/latest.json') {
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(body);
  } else if (req.url === '/latest/download/latest.json.sig') {
    res.writeHead(200, {'content-type': 'text/plain'});
    res.end(signManifest(body, KEY.privatePem) + '\n');
  } else if (req.url === `/download/v${NEXT}/${entry.name}`) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': entry.size});
    fs.createReadStream(INSTALLER).pipe(res);
  } else if (req.url === '/page') {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end('<!doctype html><title>Kept across the update</title><p>kept');
  } else {
    res.writeHead(404);
    res.end();
  }
}).listen(SP, '127.0.0.1');

// --- DevTools, forwarded down -------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
    eval: async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})).result?.result?.value};
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function sidebar() {
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')), 60000);
  if (!t) return null;
  const sb = cdp(t.webSocketDebuggerUrl);
  await sb.ready;
  return sb;
}
const card = sb => sb.eval(`JSON.stringify((() => { const c = document.querySelector('#up-card');
    const r = c.getBoundingClientRect();
    return {shown: !c.hidden && r.width > 0 && r.height > 0 && r.bottom <= innerHeight && r.top >= 0, title: c.querySelector('.wn-title').textContent, sub: c.querySelector('.wn-sub').textContent}; })())`)
  .then(v => v === undefined ? null : JSON.parse(v));  // the page gone: no card

ensureMaster();
// ================================================================================
console.log(`>> Loafer ${VERSION} installed, made "older"`);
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
const inst = ps(`$p = Start-Process 'C:\\lt\\inst\\mini_installer.exe' -ArgumentList '--silent','--do-not-launch-chrome' -PassThru -Wait
Out-Json @{code = $p.ExitCode}`);
let st = loafer();
check(inst.code === 0 && st.pv === FULL && st.exe > 0, `installed silently (${JSON.stringify(inst)}, pv ${st.pv})`);
const exeSize = st.exe;
// Older, as far as setup can tell.
ps(`$exe = Join-Path ${APP} 'loafer.exe'
for ($i = 0; $i -lt 30 -and (Get-Item $exe).Length -eq ${exeSize}; $i++) {
  try { $f = [IO.File]::Open($exe, 'Append', 'Write'); $f.WriteByte(0); $f.Close() } catch { Start-Sleep -Milliseconds 500 }
}
Set-ItemProperty 'HKCU:\\Software\\Loafer' -Name pv -Value '0.8.1.0'
Out-Json @{ok = $true}`);
st = loafer();
check(st.exe === exeSize + 1 && st.pv === '0.8.1.0', `made older (${st.exe} bytes, pv ${st.pv})`);

// ================================================================================
console.log(`>> updated to "${NEXT}" while it runs`);
forward('-L', `${PORT}:127.0.0.1:${PORT}`);
forward('-R', `${SP}:127.0.0.1:${SP}`);
ps(`Remove-Item -Recurse -Force -ErrorAction SilentlyContinue ${DATA}; Out-Json @{ok = $true}`);
const args = ['--user-data-dir=C:\\lt\\p\\win-update', '--no-first-run', '--no-default-browser-check', '--disable-audio-output', '--loafer-no-animations',
  '--enable-logging', '--log-level=0', `--remote-debugging-port=${PORT}`, `--loafer-update-url=http://127.0.0.1:${SP}/`,
  `--loafer-update-key=${KEY.publicBase64}`, '--loafer-update-delay=3', `http://127.0.0.1:${SP}/page`];
const startLoafer = () => sessionRun(`Start-Process (Join-Path ${APP} 'loafer.exe') -ArgumentList ${args.map(a => `'${a}'`).join(',')}
Out-Json @{started = $true}`, {timeout: 300000});
// The first start of a freshly installed loafer.exe waits on Windows'
// first look at it -- Defender's, minutes in the VM -- before Start-Process
// even returns (2026-12-14: past 30 s, and the request's timeout then took
// the starting browser down with it); a second start takes half a second.
const started = await startLoafer();
check(started.ok, `installed Loafer started from the session (${started.why})`);
st = await untilLoafer(s => s.browsers?.length > 0, 600000);
const before = st.browsers || [];
check(before.length > 0, `installed Loafer runs (${before})`);
let sb = await sidebar();
check(!!sb, 'its sidebar over DevTools');
check(!!await until(() => asked.some(u => u.startsWith('/download/')), 120000),
      `latest.json, its signature and the installer asked for (${asked.join(', ')})`);
st = await untilLoafer(s => s.newExe?.includes('new_chrome.exe'), 600000);
check(st.newExe?.includes('new_chrome.exe') && st.pv === FULL,
      `installed beside the running one: new_chrome.exe waits, the registry at ${FULL} (${JSON.stringify(st)})`);
const shown = sb && await until(async () => { const c = await card(sb); return c.shown && c; }, 60000);
check(shown?.title === 'Update ready' && shown?.sub === `Restart for Loafer ${NEXT}`,
      `the sidebar's card: "Update ready", "Restart for Loafer ${NEXT}" (${JSON.stringify(shown ?? (sb && await card(sb)))})`);
await sleep(1500);  // the frame on screen, not only the DOM
shot('card');

// ================================================================================
console.log('>> the card pressed: restarted on the new loafer.exe');
serve = 'same';  // after it, nothing newer
if (sb) {
  await sb.eval(`document.querySelector('#up-card').click(), 1`);
  sb.close();
}
st = await untilLoafer(s => s.browsers?.length > 0 && !s.browsers.some(p => before.includes(p)) && !s.newExe?.length, 600000);
check(st.browsers?.length > 0 && !st.browsers.some(p => before.includes(p)), `Loafer restarted (${before} → ${st.browsers})`);
check(!st.newExe?.length && st.exe === exeSize, `on the new loafer.exe, swapped in (${st.exe} bytes, ${st.newExe?.join(', ') || 'no new_*.exe'})`);
check(!st.download, 'nothing left in "Loafer Update"');
const kept = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === `http://127.0.0.1:${SP}/page`), 180000);
check(!!kept, 'the page that was open is open again');
sb = await sidebar();
await sleep(8000);  // its first check after the restart, answered "same"
const after = sb && await card(sb);
check(after && !after.shown, `no card after the restart (${JSON.stringify(after)})`);
sb?.close();
await closeLoafer();
// Nothing fatal through the whole update: a Dev build's DCHECK took the
// browser down as setup ran, waiting on it on a worker without
// WithBaseSyncPrimitives (2026-12-14).
const fatal = ps(`$f = Join-Path ${DATA} 'chrome_debug.log'
Out-Json @{lines = @(Get-Content $f -ErrorAction SilentlyContinue | Select-String -Pattern ':FATAL:|Check failed|DCHECK failed' | Select-Object -First 3 | ForEach-Object { $_.Line.Substring(0, [math]::Min(240, $_.Line.Length)) })}`);
check(Array.isArray(fatal.lines) && fatal.lines.length === 0, `nothing fatal in Loafer's log (${JSON.stringify(fatal.lines ?? fatal)})`);
if (failures) {
  // What the updater saw, for a failure's reading: its requests, its prefs
  // and its own lines in the browser's log (the profile's chrome_debug.log).
  console.log(`   asked: ${asked.join(', ') || 'nothing'}`);
  const diag = ps(`$d = ${DATA}
$ls = Get-Content (Join-Path $d 'Local State') -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
$log = @(Get-Content (Join-Path $d 'chrome_debug.log') -ErrorAction SilentlyContinue | Select-String -SimpleMatch 'update' | Select-Object -Last 15 | ForEach-Object { $_.Line })
Out-Json @{update = $ls.loafer.update; log = $log}`);
  console.log(`   the updater: ${JSON.stringify(diag)}`);
}

unforward('-L', `${PORT}:127.0.0.1:${PORT}`);
unforward('-R', `${SP}:127.0.0.1:${SP}`);
server.close();
check(uninstall().gone, 'no Loafer left installed');
ps(`Remove-Item -Recurse -Force -ErrorAction SilentlyContinue ${DATA}; Out-Json @{ok = $true}`);
console.log(`   (screenshots: ${SHOTS})`);
console.log(failures ? `\n${failures} Windows update check(s) failed` : '\nall Windows update checks passed');
process.exit(failures ? 1 : 0);
