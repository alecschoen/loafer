// The win11 VM's SSH, shared by loafer-vm.mjs and its watchdog (LOAF-473):
// one connection (vm.sh's, or one started here), its forwards, commands in
// cmd.exe's syntax.
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CTL_DIR = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'loafer-vm');
const KEY = process.env.LOAFER_VM_KEY || path.join(os.homedir(), '.ssh/loafer_vm');
const USER = process.env.LOAFER_VM_USER || 'loafer-test';
export const VERBOSE = !!process.env.LOAFER_VM_DEBUG;
fs.mkdirSync(path.join(CTL_DIR, 'live'), {recursive: true});

export const say = m => process.stderr.write(`loafer-vm: ${m}\n`);
export const debug = m => VERBOSE && say(m);

function vmIp() {
  if (process.env.LOAFER_VM_IP) return process.env.LOAFER_VM_IP;
  const r = spawnSync('virsh', ['-q', '-c', 'qemu:///system', 'domifaddr', process.env.LOAFER_VM_NAME || 'win11', '--source', 'lease'], {encoding: 'utf8'});
  const m = /ipv4\s+([\d.]+)\//.exec(r.stdout || '');
  return m ? m[1] : '192.168.122.19';
}
export const TARGET = `${USER}@${vmIp()}`;
export const SSH_OPTS = ['-i', KEY, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR',
  '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3',
  '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ControlMaster=no', '-o', `ControlPath=${path.join(CTL_DIR, 'master')}`];

// A command in the VM (cmd.exe's syntax), through the shared connection.
export function ssh(cmd, {input, encoding = 'utf8', timeout} = {}) {
  return spawnSync('ssh', [...SSH_OPTS, TARGET, cmd], {input, encoding, timeout, maxBuffer: 1 << 30});
}
export function ensureMaster() {
  if (spawnSync('ssh', [...SSH_OPTS, '-O', 'check', TARGET], {stdio: 'ignore'}).status === 0) return;
  // Detached, with nothing of ours open: it outlives this process, and a
  // master holding a verifier's stdout would keep `tee` waiting.
  spawnSync('setsid', ['ssh', ...SSH_OPTS.map(o => o === 'ControlMaster=no' ? 'ControlMaster=yes' : o),
    '-o', 'ControlPersist=yes', '-N', '-f', TARGET], {stdio: 'ignore'});
}
// A forward on the shared connection. One already there is fine: forwards
// are port to the same port, so it's the same one; vm.sh reset clears them.
export function forward(flag, spec) {
  const r = spawnSync('ssh', [...SSH_OPTS, '-O', 'forward', flag, spec, TARGET], {encoding: 'utf8'});
  debug(`forward ${flag} ${spec}: ${r.status} ${(r.stderr || '').trim()}`);
  return r.status === 0;
}

// Where a --user-data-dir of this host's is in the VM, as the stand-in puts
// it: C:\lt\p\<hash>. For a check reading the profile while Loafer still
// runs, before the stand-in brings it back down.
export const profileHash = local =>
  crypto.createHash('sha1').update(path.resolve(local)).digest('hex').slice(0, 12);
export const vmProfile = local => `C:\\lt\\p\\${profileHash(local)}`;
// The profile C:\lt\p\<hash> brought down into |local|, as Loafer left it.
export function fetchProfile(hash, local) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-vm-down-'));
  try {
    const down = ssh(`tar -cf - -C C:/lt/p/${hash} .`, {encoding: 'buffer'});
    if (down.status !== 0) { say(`couldn't fetch the profile: ${down.stderr}`); return false; }
    const x = spawnSync('tar', ['-xf', '-', '-C', tmp], {input: down.stdout});
    if (x.status !== 0) { say(`couldn't unpack the profile: ${x.stderr}`); return false; }
    spawnSync('rsync', ['-a', '--delete', '--exclude=/chrome.log', `${tmp}/`, `${local}/`]);
    return true;
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}
// Whether a path in the VM exists (cmd.exe's `if exist`).
export const vmExists = winPath =>
  ssh(`if exist "${winPath}" (echo yes) else (echo no)`).stdout?.trim() === 'yes';

// Loafer's browser processes on the profile C:\lt\p\<hash>, its children
// (--type=...) left out: after the one started has ended, a restart's.
export function browserPids(hash) {
  const ps = `Get-CimInstance Win32_Process -Filter "Name = 'loafer.exe'" | ` +
    `Where-Object { $_.CommandLine -like '*\\lt\\p\\${hash}*' -and $_.CommandLine -notlike '*--type=*' } | ` +
    `ForEach-Object { $_.ProcessId }`;
  const enc = Buffer.from(ps, 'utf16le').toString('base64');
  const r = ssh(`powershell -NoProfile -NonInteractive -EncodedCommand ${enc}`);
  if (r.status !== 0) { say(`browserPids: ${r.status} ${(r.stderr || "").replace(/#< CLIXML[^]*$/, "").slice(0, 300)}`); return null; }
  return (r.stdout || '').split(/\s+/).filter(Boolean).map(Number);
}

export function unforward(flag, spec) {
  const r = spawnSync('ssh', [...SSH_OPTS, '-O', 'cancel', flag, spec, TARGET], {encoding: 'utf8'});
  debug(`cancel ${flag} ${spec}: ${r.status} ${(r.stderr || '').trim()}`);
  return r.status === 0;
}

// A PowerShell script run in loafer-test's desktop session (LOAF-473), where
// SSH's own can't reach windows, the pointer or the keyboard: queued for the
// agent as the stand-in queues Loafer, its output -- everything the script
// writes, as text -- returned once it ends. For a check's probes (hit tests,
// real clicks, what the window says), not for anything that must run long:
// it gives up after `timeout` ms, asking the agent to end it.
export async function sessionRun(script, {timeout = 60000} = {}) {
  const {spawn} = await import('node:child_process');
  const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const ps1 = `C:\\lt\\s\\${id}.ps1`, out = `C:\\lt\\s\\${id}.out`;
  // Out-File, as the script's own `exit` would lose the pipeline: scripts
  // end by writing what they found, never with exit.
  const body = `$ErrorActionPreference = 'Continue'\r\n$ProgressPreference = 'SilentlyContinue'\r\n` +
      `& {\r\n${script}\r\n} *>&1 | Out-File -Encoding utf8 -Width 4096 '${out}'\r\n`;
  const exe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const args = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File ${ps1}`;
  // Read to its length, not to the end: Windows' OpenSSH now and then never
  // passes stdin's end on, and ReadToEnd() waited for ever (2026-12-02).
  const bytes = Buffer.from(body, 'utf8');
  const put = ssh(`powershell -NoProfile -NonInteractive -Command "New-Item C:\\lt\\s -ItemType Directory -Force | Out-Null; ` +
      `$n=${bytes.length}; $b=New-Object byte[] $n; $in=[Console]::OpenStandardInput(); $r=0; ` +
      `while ($r -lt $n) { $k=$in.Read($b, $r, $n - $r); if ($k -le 0) { break }; $r+=$k }; ` +
      `[IO.File]::WriteAllBytes('${ps1}', $b[0..($r - 1)]); ` +
      `[IO.File]::WriteAllText('C:\\lt\\q\\${id}.tmp', '${exe}' + [char]10 + '${args}'); ` +
      `Move-Item -Force 'C:\\lt\\q\\${id}.tmp' 'C:\\lt\\q\\${id}.req'; schtasks /run /tn LoaferAgent | Out-Null"`,
      {input: bytes, timeout: 60000});
  if (put.status !== 0) return {ok: false, out: '', why: `couldn't queue it: ${(put.stderr || '').trim() || put.status}`};
  // One waiter in the VM, as the stand-in's; on the timeout the kill file.
  const secs = Math.ceil(timeout / 1000);
  const wait = spawn('ssh', [...SSH_OPTS, TARGET,
    `powershell -NoProfile -NonInteractive -Command "$f='C:\\lt\\q\\${id}.exit'; $t=[DateTime]::Now.AddSeconds(${secs}); ` +
    `while (-not (Test-Path $f) -and [DateTime]::Now -lt $t) { Start-Sleep -Milliseconds 100 }; ` +
    `if (-not (Test-Path $f)) { [IO.File]::WriteAllText('C:\\lt\\q\\${id}.kill', ''); 'timed-out'; ` +
    `while (-not (Test-Path $f)) { Start-Sleep -Milliseconds 100 } }; Start-Sleep -Milliseconds 50; ` +
    `'exit=' + (Get-Content $f -Raw); '----'; if (Test-Path '${out}') { Get-Content '${out}' -Raw -Encoding UTF8 }; ` +
    `Remove-Item -Force -ErrorAction SilentlyContinue 'C:\\lt\\q\\${id}.*', '${ps1}', '${out}'"`],
    {stdio: ['ignore', 'pipe', 'pipe']});
  let text = '';
  wait.stdout.on('data', d => { text += d; });
  await new Promise(r => wait.on('exit', r));
  const [head, ...rest] = text.split('----');
  const output = rest.join('----').replace(/^\r?\n/, '').replace(/^\uFEFF/, '');
  const timedOut = /timed-out/.test(head);
  const code = /exit=(.*)/.exec(head)?.[1]?.trim();
  return {ok: !timedOut && code === '0', out: output, why: timedOut ? 'timed out' : `exit ${code}`};
}

// The last line of a session script's output that is JSON, parsed; null if
// none is.
export function lastJson(text) {
  for (const line of text.split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (t.startsWith('{') || t.startsWith('[')) { try { return JSON.parse(t); } catch {} }
  }
  return null;
}
