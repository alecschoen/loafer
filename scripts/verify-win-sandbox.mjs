#!/usr/bin/env node
// Platforms: win
// Web pages are really locked in on Windows (LOAF-615), the Windows side of
// verify-sandbox.mjs: a Loafer started as a person does, with nothing that
// weakens or watches it, and Windows itself asked about each process:
//
//   - every process that runs pages has the lowest integrity there is
//     (untrusted), a restricted token, and may start no process of its own;
//   - the browser listens on no port;
//   - the same questions put to a browser started with --no-sandbox get the
//     other answer.
//
//   node scripts/verify-win-sandbox.mjs <loafer-vm stand-in> <port>
//
// <port> is not used by a browser: none has a debugging port.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {lastJson, profileHash, sessionRun} from './win/vm-ssh.mjs';

const [BIN] = process.argv.slice(2);
if (!BIN) { console.error('usage: see the header'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-win-sandbox-'));
const running = new Set();
process.on('exit', () => { for (const c of running) if (c.exitCode === null) c.kill('SIGTERM'); });
process.on('SIGTERM', () => process.exit(1));

// The page says when its script has run, in a frame of another site too.
const seen = new Set();
const server = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), who = u.searchParams.get('who') || 'page';
  if (u.pathname === '/ran') { seen.add(who); s.writeHead(204); s.end(); return; }
  s.writeHead(200, {'content-type': 'text/html'});
  s.end(`<!doctype html><title>${who}</title><script>fetch('/ran?who=${who}')</script>` +
        (who.endsWith('page') ? `<iframe src="http://localhost:${server.address().port}/?who=${who.replace('page', 'frame')}"></iframe>` : ''));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

// What Windows says of the Loafer on a profile, asked in its own session.
// Per process: the integrity level, how many SIDs restrict its token, and
// whether it is refused child processes.
const ASK = hash => `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Tok {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint a, bool i, uint p);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr t, int c, IntPtr b, int n, out int r);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr s, uint i);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr s);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessMitigationPolicy(IntPtr p, int k, out uint f, IntPtr n);
  static IntPtr Info(IntPtr t, int c) {
    int n; GetTokenInformation(t, c, IntPtr.Zero, 0, out n);
    IntPtr b = Marshal.AllocHGlobal(Math.Max(n, 8));
    return GetTokenInformation(t, c, b, n, out n) ? b : IntPtr.Zero;
  }
  public static string Of(uint pid) {
    IntPtr p = OpenProcess(0x400, false, pid), t;
    if (p == IntPtr.Zero) return "closed " + Marshal.GetLastWin32Error();
    try {
      if (!OpenProcessToken(p, 8, out t)) return "token " + Marshal.GetLastWin32Error();
      IntPtr l = Info(t, 25), r = Info(t, 11);
      CloseHandle(t);
      if (l == IntPtr.Zero || r == IntPtr.Zero) return "info " + Marshal.GetLastWin32Error();
      IntPtr sid = Marshal.ReadIntPtr(l);
      int level = Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1)));
      uint child; bool k = GetProcessMitigationPolicy(p, 13, out child, (IntPtr)4);
      return level + " " + Marshal.ReadInt32(r) + " " + (k ? (child & 1).ToString() : "?");
    } finally { CloseHandle(p); }
  }
}
'@
$all = Get-CimInstance Win32_Process -Filter "Name = 'loafer.exe'"
$top = @($all | Where-Object { $_.CommandLine -like '*\\lt\\p\\${hash}*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { $_.ProcessId })
$mine = @($all | Where-Object { $top -contains $_.ProcessId -or $top -contains $_.ParentProcessId })
$ids = @($mine | ForEach-Object { $_.ProcessId })
$ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { $_.LocalPort })
$rows = @($mine | ForEach-Object { $k = 'browser'; if ($_.CommandLine -match '--type=([\\w-]+)') { $k = $Matches[1] }; @{ kind = $k; pid = $_.ProcessId; says = [Tok]::Of($_.ProcessId) } })
ConvertTo-Json -Compress -Depth 4 @{ rows = $rows; ports = $ports }
`;
async function ask(profile) {
  const r = await sessionRun(ASK(profileHash(profile)));
  const j = lastJson(r.out);
  if (!j) console.log(`   (${r.why}: ${r.out.trim().slice(0, 300)})`);
  return j || {rows: [], ports: [-1]};
}
// Untrusted is 0, low 4096, a person's own 8192.
const read = says => { const m = /^(\d+) (\d+) (\d)$/.exec(says); return m && {level: +m[1], restricted: +m[2] > 0, noChildren: m[3] === '1'}; };
const confined = says => { const c = read(says); return !!c && c.level === 0 && c.restricted && c.noChildren; };

async function start(tag, extra) {
  const profile = path.join(TMP, tag), log = path.join(TMP, `${tag}.log`), out = fs.openSync(log, 'w');
  const child = spawn(BIN, ['--disable-audio-output', '--password-store=basic', '--loafer-no-animations', '--no-first-run',
    `--user-data-dir=${profile}`, '--proxy-server=127.0.0.1:9', ...extra, `http://127.0.0.1:${server.address().port}/?who=${tag}-page`],
    {stdio: ['ignore', out, out]});
  running.add(child);
  await until(() => child.exitCode !== null || (seen.has(`${tag}-page`) && seen.has(`${tag}-frame`)));
  await sleep(1500);
  return {child, log, profile};
}

for (const [tag, extra] of [['normal', []], ['open', ['--no-sandbox']]]) {
  const b = await start(tag, extra), {rows, ports} = await ask(b.profile);
  const pages = rows.filter(r => r.kind === 'renderer');
  if (tag === 'normal') {
    check(seen.has('normal-page') && seen.has('normal-frame'), 'started as a person does, a page and a frame of another site run');
    check(pages.length >= 2 && pages.every(r => confined(r.says)), `every process that runs pages is locked in (${pages.length}: ${pages.map(r => r.says).join('; ')})`);
    check(rows.length > 0 && !ports.length, `it listens on no port (${ports.join(', ') || 'none'})`);
    console.log(`       ${rows.map(r => `${r.kind} ${r.says}`).sort().join(', ')}`);
  } else {
    check(pages.length > 0 && pages.every(r => read(r.says) && !confined(r.says)), `with --no-sandbox the same questions say none is (${pages.map(r => r.says).join('; ')})`);
  }
  // Closed as a person does: its window.
  await quitCleanly(b.child, b.log, check, tag, async () => {
    const pid = rows.find(r => r.kind === 'browser')?.pid;
    await sessionRun(`(Get-Process -Id ${pid}).CloseMainWindow()`);
  });
  running.delete(b.child);
}
server.close();
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
