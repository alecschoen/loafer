#!/usr/bin/env node
// Stands in for the loafer binary, running Loafer in the win11 VM instead
// (LOAF-473). A check is given this as its binary and launches it with
// Loafer's arguments, as it would on Linux:
//
//   - the --user-data-dir it made (and seeded) goes up to the VM, and comes
//     back down when Loafer ends, so a check reading the profile between
//     two launches reads what Windows' Loafer wrote; other local paths in
//     the arguments (an extension, a file) go up too;
//   - Loafer starts in loafer-test's desktop session, through the agent
//     (scripts/win/agent.ps1), with --enable-logging; its chrome_debug.log
//     comes out on this process's stdout once it ends, where the check's
//     log is, for browser-exit.mjs to read;
//   - its DevTools and UI DevTools ports are forwarded here, and every port
//     the check's own processes listen on is forwarded there: the VM's
//     127.0.0.1 is its own, and a check's test servers are on this one's;
//   - this process ends as Loafer does, with its exit code (a crash's
//     NTSTATUS, which no exit code holds, as 1, said on stderr); SIGTERM or
//     SIGINT ends Loafer and then this, by that signal; if this is killed
//     outright, a watchdog left behind ends Loafer.
//
// Linux-only arguments -- the Ozone platform and its window dumps, the
// password store -- are dropped. The VM's address and key come from
// scripts/win/vm.sh's defaults (LOAFER_VM_* in the environment override).
import {spawn, spawnSync} from 'node:child_process';
import {CTL_DIR, TARGET, SSH_OPTS, say, debug, ssh, ensureMaster, forward, profileHash, fetchProfile, browserPids} from './vm-ssh.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fs.realpathSync(process.argv[1]));
const EXE = process.env.LOAFER_VM_EXE || 'C:\\lt\\bin\\loafer.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// `--version` alone, as a check asks it on Linux ("Loafer 158.0.8127.88"):
// Windows' loafer.exe, a GUI program, prints nothing, so it's answered here
// from the build the VM runs (LOAFER_VM_BUILD, set by verify-win.sh). It is
// Chromium's version, as Linux prints, read from the header the build made:
// the out dir's <version>.manifest is named by Windows' version, Loafer's own
// since LOAF-418 (1.0.0.0), and read as Chromium's it made the checks take
// Chromium for version 1.
if (process.argv.length === 3 && process.argv[2] === '--version') {
  const dir = process.env.LOAFER_VM_BUILD;
  let m = null;
  try {
    m = /#define CHROME_VERSION_STRING "(\d+\.\d+\.\d+\.\d+)"/.exec(
        fs.readFileSync(path.join(dir, 'gen', 'chrome', 'common', 'chrome_version.h'), 'utf8'));
  } catch {}
  if (!m) { console.error('loafer-vm: --version needs LOAFER_VM_BUILD, the out dir the VM runs, built (gen/chrome/common/chrome_version.h)'); process.exit(1); }
  console.log(`Loafer ${m[1]} `);
  process.exit(0);
}

// ---- the arguments ----
const LINUX_ONLY = [/^--ozone-/, /^--password-store(=|$)/];
const args = process.argv.slice(2).filter(a => !LINUX_ONLY.some(re => re.test(a)));
const id = crypto.randomBytes(6).toString('hex');
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const uploads = [];          // [local path, VM-relative path under C:\lt]
let profile = null;          // {local, vm, hash}
const winPath = rel => 'C:\\lt\\' + rel.replace(/\//g, '\\');

function mapPath(p) {
  if (!path.isAbsolute(p) || !fs.existsSync(p)) return null;
  const rel = `f/${hash(p)}/${path.basename(p)}`;
  uploads.push([p, rel]);
  return winPath(rel);
}
// Files Loafer writes for the check (a net log): written in the VM, under
// C:\lt\o, and brought back to the path asked for once Loafer ends.
const OUTPUT_FLAGS = /^(--log-net-log)=(\/.+)$/;
const outputs = [];          // [local path, VM-relative path under C:\lt]
const out = [];
for (const a of args) {
  let m;
  if ((m = OUTPUT_FLAGS.exec(a)) && fs.existsSync(path.dirname(m[2]))) {
    const rel = `o/${hash(m[2])}/${path.basename(m[2])}`;
    outputs.push([m[2], rel]);
    out.push(`${m[1]}=${winPath(rel)}`);
  } else if ((m = /^--user-data-dir=(.*)$/.exec(a))) {
    const local = path.resolve(m[1]);
    profile = {local, hash: profileHash(local), vm: `p/${profileHash(local)}`};
    out.push(`--user-data-dir=${winPath(profile.vm)}`);
  } else if ((m = /^(--[^=]+)=(.+)$/.exec(a)) && m[2].split(',').some(v => path.isAbsolute(v) && fs.existsSync(v))) {
    out.push(`${m[1]}=${m[2].split(',').map(v => mapPath(v) || v).join(',')}`);
  } else if (a.startsWith('file:///') && fs.existsSync(decodeURIComponent(new URL(a).pathname))) {
    const u = new URL(a);
    out.push('file:///' + mapPath(decodeURIComponent(u.pathname)).replace(/\\/g, '/') + u.search + u.hash);
  } else if (!a.startsWith('-') && path.isAbsolute(a) && fs.existsSync(a)) {
    out.push(mapPath(a));
  } else {
    out.push(a);
  }
}
if (!out.some(a => a === '--enable-logging' || a.startsWith('--enable-logging='))) out.push('--enable-logging');
if (!out.some(a => a.startsWith('--v='))) out.push('--v=0');
const ports = out.flatMap(a => {
  const m = /^--(?:remote-debugging-port|enable-ui-devtools)=(\d+)$/.exec(a);
  return m ? [Number(m[1])] : [];
});

// Windows' command-line quoting, as CommandLineToArgvW reads it.
function quote(a) {
  if (a !== '' && !/[\s"]/.test(a)) return a;
  let r = '"', bs = 0;
  for (const c of a) {
    if (c === '\\') { bs++; continue; }
    if (c === '"') { r += '\\'.repeat(bs * 2 + 1) + '"'; bs = 0; continue; }
    r += '\\'.repeat(bs) + c; bs = 0;
  }
  return r + '\\'.repeat(bs * 2) + '"';
}

// Another launch on this profile still running hands over to it, as on
// Linux: then the profile is that one's, and isn't sent or fetched again.
const liveFile = profile && path.join(CTL_DIR, 'live', profile.hash);
function profileLive() {
  try { process.kill(Number(fs.readFileSync(liveFile, 'utf8')), 0); return true; } catch { return false; }
}
// A watchdog's claim ("w<pid>"): the last launch on it was killed outright,
// and its Loafer is still being ended, its profile brought down as it left
// it (a crash's, for a check that kills on purpose). Waited for: the profile
// sent up now would be the one from before that launch.
if (liveFile) {
  const t0 = Date.now();
  for (;;) {
    let claim = '';
    try { claim = fs.readFileSync(liveFile, 'utf8'); } catch {}
    const w = /^w(\d+)$/.exec(claim);
    if (!w) break;
    try { process.kill(Number(w[1]), 0); } catch { fs.rmSync(liveFile, {force: true}); break; }
    if (Date.now() - t0 > 90000) { say('a watchdog still holds the profile after 90 s; going on'); break; }
    await sleep(300);
  }
}
const ownsProfile = profile && !profileLive();
if (ownsProfile) fs.writeFileSync(liveFile, String(process.pid));

// The same for its DevTools ports (LOAF-489): a launch killed outright
// (a check giving up on a slow start) leaves its Loafer starting in the VM,
// and its watchdog ends it and takes the port's forward down. Starting now
// would race both: the old Loafer could still take the port, and the
// watchdog's unforward, landing after this launch's forward, left every
// later launch of the check with "connection refused". So a port's claim,
// "<launch> <pid>" while a stand-in runs on it, "w<pid>" while a watchdog
// ends one, is waited for until it's let go.
const portClaim = p => path.join(CTL_DIR, 'ports', String(p));
fs.mkdirSync(path.join(CTL_DIR, 'ports'), {recursive: true});
for (const p of ports) {
  const t0 = Date.now();
  for (;;) {
    let claim = '';
    try { claim = fs.readFileSync(portClaim(p), 'utf8'); } catch {}
    const m = /^(w)?(\d+)$/.exec(claim.split(' ').pop() || '');
    if (!m) break;
    let alive = true;
    try { process.kill(Number(m[2]), 0); } catch { alive = false; }
    // A stand-in still running: another launch on the port, as before.
    if (!m[1] && alive) break;
    // A watchdog done, or gone.
    if (m[1] && !alive) { fs.rmSync(portClaim(p), {force: true}); break; }
    // A stand-in gone without letting go: its watchdog takes over within a
    // moment; a stand-in that ended as it should has let go already.
    if (!m[1] && Date.now() - t0 > 5000) { fs.rmSync(portClaim(p), {force: true}); break; }
    if (Date.now() - t0 > 90000) { say(`port ${p} is still held after 90 s; going on`); break; }
    await sleep(300);
  }
  fs.writeFileSync(portClaim(p), `${id} ${process.pid}`);
}
const letPortsGo = () => {
  for (const p of ports) {
    try { if (fs.readFileSync(portClaim(p), 'utf8') === `${id} ${process.pid}`) fs.rmSync(portClaim(p)); } catch {}
  }
};

// ---- up: the profile, the files and the request, in one tar ----
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-vm-'));
fs.mkdirSync(path.join(stage, 'q'));
fs.writeFileSync(path.join(stage, 'q', `${id}.tmp`), `${EXE}\r\n${out.map(quote).join(' ')}\r\n`);
const link = (local, rel) => {
  fs.mkdirSync(path.join(stage, path.dirname(rel)), {recursive: true});
  fs.symlinkSync(local, path.join(stage, rel));
};
let clearVm = '';
if (ownsProfile) {
  fs.mkdirSync(profile.local, {recursive: true});
  link(profile.local, profile.vm);
  clearVm = `(if exist C:\\lt\\p\\${profile.hash} rmdir /s /q C:\\lt\\p\\${profile.hash})`;
}
for (const [local, rel] of uploads) if (!fs.existsSync(path.join(stage, rel))) link(local, rel);
for (const [, rel] of outputs) fs.mkdirSync(path.join(stage, path.dirname(rel)), {recursive: true});

ensureMaster();
const tar = spawnSync('tar', ['-C', stage, '-chf', '-', '--exclude=Singleton*', '--exclude=./p/*/chrome.log', '.'],
  {maxBuffer: 1 << 30});
if (tar.status !== 0) { say(`tar failed: ${tar.stderr}`); process.exit(1); }
const up = ssh(`${clearVm ? clearVm + ' & ' : ''}tar -xf - -C C:/lt && move /y C:\\lt\\q\\${id}.tmp C:\\lt\\q\\${id}.req >nul && schtasks /run /tn LoaferAgent >nul`,
  {input: tar.stdout});
fs.rmSync(stage, {recursive: true, force: true});
if (up.status !== 0) { say(`couldn't queue the launch: ${up.stderr || up.status}`); process.exit(1); }
debug(`queued ${id}: ${out.join(' ')}`);
for (const p of ports) forward('-L', `127.0.0.1:${p}:127.0.0.1:${p}`);

// ---- the check's own servers, forwarded to the VM ----
// Every TCP port listened on by a process under the check (LOAFER_VM_ROOT,
// or this process's parent), but ssh's own and Loafer's ports.
const ROOT = Number(process.env.LOAFER_VM_ROOT || process.ppid);
const reversed = new Set(ports);
function descendants(root) {
  const kids = new Map();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
      const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(d));
    } catch {}
  }
  const all = new Set([root]), todo = [root];
  while (todo.length) for (const k of kids.get(todo.pop()) || []) if (!all.has(k)) { all.add(k); todo.push(k); }
  return all;
}
function forwardServers() {
  const tree = descendants(ROOT);
  const r = spawnSync('ss', ['-ltnpH'], {encoding: 'utf8'});
  for (const line of (r.stdout || '').split('\n')) {
    const m = /^\S+\s+\d+\s+\d+\s+(\S+):(\d+)\s+\S+\s+users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    if (!m) continue;
    const [, addr, portS, name, pid] = m;
    const port = Number(portS);
    if (name === 'ssh' || !tree.has(Number(pid)) || reversed.has(port)) continue;
    const to = addr === '[::1]' ? '[::1]' : '127.0.0.1';
    if (!['127.0.0.1', '0.0.0.0', '*', '[::]', '[::1]'].includes(addr)) continue;
    reversed.add(port);
    // Colons: through the master (-O forward), ssh reads the slash form as
    // a Unix socket's path and refuses it.
    forward('-R', `127.0.0.1:${port}:${to}:${port}`);
  }
}
forwardServers();

// ---- a watchdog, should this process be killed outright ----
const doneFile = path.join(CTL_DIR, 'live', `${id}.done`);
spawn('setsid', [process.execPath, path.join(HERE, 'watchdog.mjs'), String(process.pid), id, doneFile,
  ...(liveFile && ownsProfile ? [liveFile, profile.hash, profile.local] : [])],
  {stdio: 'ignore', detached: true, env: {...process.env, LOAFER_VM_PORTS: ports.join(',')}}).unref();

// ---- wait for it to end ----
let ending = null;
function endLoafer(sig) {
  if (ending) return;
  ending = sig;
  debug(`${sig}: ending Loafer`);
  ssh(`type nul > C:\\lt\\q\\${id}.kill`);
}
process.on('SIGTERM', () => endLoafer('SIGTERM'));
process.on('SIGINT', () => endLoafer('SIGINT'));
process.on('SIGHUP', () => endLoafer('SIGHUP'));

let exitText = null;
const serverScan = setInterval(forwardServers, 1000);
// One session in the VM waits for the exit file; polling from here would
// cost an SSH round trip a time.
const waiter = spawn('ssh', [...SSH_OPTS, TARGET,
  `powershell -NoProfile -NonInteractive -Command "$f='C:\\lt\\q\\${id}.exit'; while (-not (Test-Path $f)) { Start-Sleep -Milliseconds 100 }; Start-Sleep -Milliseconds 50; Get-Content $f -Raw"`],
  {stdio: ['ignore', 'pipe', 'pipe']});
let waitOut = '';
waiter.stdout.on('data', d => { waitOut += d; });
const waitCode = await new Promise(r => waiter.on('exit', r));
clearInterval(serverScan);
exitText = waitOut.trim();
if (waitCode !== 0 || exitText === '') say(`lost the VM while Loafer ran (ssh ${waitCode})`);

// ---- down: its log, then the profile ----
if (profile) {
  const log = ssh(`if exist C:\\lt\\p\\${profile.hash}\\chrome_debug.log type C:\\lt\\p\\${profile.hash}\\chrome_debug.log`,
    {encoding: 'buffer'});
  if (log.stdout?.length) process.stdout.write(log.stdout);
}
// A restart ends the Loafer started here with Chromium's relaunched one
// already up on the profile, the profile its own until it ends: brought
// down then, by a helper holding the claim on it (relaunched.mjs). Asked
// twice, as the first PowerShell after a while can fail.
const relaunched = ownsProfile && (browserPids(profile.hash) ?? browserPids(profile.hash));
if (relaunched?.length) {
  debug(`relaunched as ${relaunched.join(', ')}: the profile comes down once it ends`);
  const h = spawn(process.execPath, [path.join(HERE, 'relaunched.mjs'), liveFile, profile.hash, profile.local],
    {detached: true, stdio: 'ignore'});
  h.unref();
  fs.writeFileSync(liveFile, `w${h.pid}`);
} else if (ownsProfile) {
  fetchProfile(profile.hash, profile.local);
  try { fs.unlinkSync(liveFile); } catch {}
}
// After the profile: one kept in it would go with its --delete.
for (const [local, rel] of outputs) {
  const r = ssh(`if exist ${winPath(rel)} type ${winPath(rel)}`, {encoding: 'buffer'});
  if (r.status === 0 && r.stdout?.length) fs.writeFileSync(local, r.stdout);
  else say(`no ${path.basename(local)} written in the VM`);
}
ssh(`del /q C:\\lt\\q\\${id}.* 2>nul`);
fs.writeFileSync(doneFile, '');
letPortsGo();

let code = 1;
if (/^-?\d+$/.test(exitText)) {
  const n = Number(exitText);
  code = n === 0 ? 0 : (n >>> 0) <= 255 ? n : 1;
  if (n !== 0) say(`loafer.exe exited with ${n} (0x${(n >>> 0).toString(16)})`);
} else if (exitText) say(`loafer.exe: ${exitText}`);
if (ending) {
  process.removeAllListeners(ending);
  process.kill(process.pid, ending);
  await sleep(1000);
}
process.exit(code);
