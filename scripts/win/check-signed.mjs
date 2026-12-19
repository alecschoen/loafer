#!/usr/bin/env node
// A signed Windows build as Windows sees it (LOAF-522), in the win11 VM
// (scripts/win/vm.sh up first; scripts/win/sign.sh --vm does it all):
//
//   node scripts/win/check-signed.mjs <out dir> <the signer's subject>
//
// - the out dir's mini_installer.exe: Get-AuthenticodeSignature says Valid,
//   signed by the subject, with a timestamp;
// - installed with --silent in the test account's desktop session, as a
//   person's double-click would run it: loafer.exe, chrome.dll and setup.exe
//   in the installed folder the same;
// - the installed Loafer starts, and closes when asked as a person closes
//   it, with nothing forced.
// Leaves no Loafer installed. The VM's clock is vm.sh's: a snapshot's own
// clock would put the certificate in the future.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ssh, ensureMaster, sessionRun, lastJson} from './vm-ssh.mjs';

const [OUT, SUBJECT] = process.argv.slice(2);
const INSTALLER = OUT && path.join(OUT, 'mini_installer.exe');
if (!SUBJECT || !fs.existsSync(INSTALLER)) {
  console.error('check-signed: node scripts/win/check-signed.mjs <out dir> <signer subject>');
  process.exit(2);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

function ps(script) {
  const enc = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\nfunction Out-Json($o) { $o | ConvertTo-Json -Compress -Depth 5 }\n${script}`,
    'utf16le').toString('base64');
  const r = ssh(`powershell -NoProfile -NonInteractive -EncodedCommand ${enc}`, {timeout: 180000});
  return lastJson(r.stdout || '') ?? {error: `${r.status}: ${(r.stderr || r.stdout || '').trim().slice(-300)}`};
}
const APP = `(Join-Path $env:LOCALAPPDATA 'Loafer\\Application')`;
// Windows' own reading of a file's signature: the status, the signer's
// subject (Windows writes it as "CN=..., O=..."), the timestamper's.
function signature(file) {
  return ps(`$s = Get-AuthenticodeSignature ${file}
Out-Json @{status = "$($s.Status)"; message = $s.StatusMessage;
  signer = $(if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' });
  stamp = $(if ($s.TimeStamperCertificate) { $s.TimeStamperCertificate.Subject } else { '' })}`);
}
// The subject openssl prints (RFC 2253, "CN=a,O=b") against Windows' ("CN=a, O=b").
const norm = s => (s || '').split(/,\s*(?=[A-Z]+=)/).map(x => x.trim().replace(/^ST=/, 'S=')).sort().join(',');
function signedRight(file, what) {
  const s = signature(file);
  check(s.status === 'Valid' && norm(s.signer) === norm(SUBJECT) && !!s.stamp,
        `${what}: ${s.status ?? s.error} -- ${s.message ?? ''} (signer "${s.signer ?? ''}", timestamp "${s.stamp ?? ''}")`);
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
const browsers = () => ps(`$app = ${APP}
Out-Json @{pids = @(Get-CimInstance Win32_Process -Filter "Name = 'loafer.exe'" |
  Where-Object { $_.ExecutablePath -like "$app\\*" -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId })}`).pids ?? [];
async function until(pred, ms) {
  const t0 = Date.now(); let v;
  while (Date.now() - t0 < ms) { v = browsers(); if (pred(v)) return v; await sleep(1000); }
  return v;
}

ensureMaster();
console.log(`>> ${INSTALLER} into the VM`);
{
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-signed-'));
  fs.symlinkSync(INSTALLER, path.join(stage, 'mini_installer.exe'));
  const tar = spawnSync('tar', ['-C', stage, '-chf', '-', 'mini_installer.exe'], {maxBuffer: 1 << 30});
  const up = ssh('(if not exist C:\\lt\\inst mkdir C:\\lt\\inst) & tar -xf - -C C:/lt/inst', {input: tar.stdout, timeout: 300000});
  fs.rmSync(stage, {recursive: true, force: true});
  check(up.status === 0, 'the installer copied in');
  if (up.status !== 0) process.exit(1);
}
check(uninstall().gone, 'no Loafer installed to begin with');

console.log('>> the installer');
signedRight('C:\\lt\\inst\\mini_installer.exe', 'mini_installer.exe');

console.log('>> installed');
const run = await sessionRun(`$p = Start-Process 'C:\\lt\\inst\\mini_installer.exe' -ArgumentList '--silent','--do-not-launch-chrome' -PassThru -Wait
Write-Output (@{code = $p.ExitCode} | ConvertTo-Json -Compress)`, {timeout: 600000});
const code = lastJson(run.out)?.code;
check(code === 0, `the installer ran and ended with 0 (${code ?? run.why})`);
const where = ps(`$app = ${APP}
$v = Get-ChildItem $app -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' } | Select-Object -First 1
Out-Json @{app = $app; version = $(if ($v) { $v.Name } else { '' })}`);
check(!!where.version, `installed in its version folder (${where.version || 'none'})`);
if (where.version) {
  signedRight(`"${where.app}\\loafer.exe"`, 'the installed loafer.exe');
  signedRight(`"${where.app}\\${where.version}\\chrome.dll"`, 'the installed chrome.dll');
  signedRight(`"${where.app}\\${where.version}\\Installer\\setup.exe"`, 'the installed setup.exe');
}

console.log('>> Loafer starts and closes');
await sessionRun(`Start-Process (Join-Path ${APP} 'loafer.exe') -ArgumentList '--no-first-run','--no-default-browser-check','--disable-audio-output','--password-store=basic','about:blank'
Write-Output '{"started":true}'`, {timeout: 30000});
const up = await until(p => p.length > 0, 60000);
check(up.length > 0, 'the installed Loafer started');
if (up.length) {
  await sleep(3000);
  // From the desktop session: a close sent over SSH comes from another
  // session, whose messages never reach Loafer's windows.
  await sessionRun(`taskkill /im loafer.exe | Out-Null
Write-Output '{"asked":true}'`, {timeout: 30000});
  const down = await until(p => p.length === 0, 30000);
  check(down.length === 0, 'it closed when asked, nothing forced');
}

check(uninstall().gone, 'uninstalled after');
console.log(failures ? `check-signed: ${failures} FAILED` : 'check-signed: all ok');
process.exit(failures ? 1 : 0);
