// A file the browser under test reads and writes while the check does too (a
// theme exported and added back). On Linux it's a file in |dir|; in the win11
// VM (LOAF-473) the browser's disk is the VM's, so it's in C:\lt\o there,
// which vm.sh's reset clears, and read and written over SSH.
//
//   const f = await browserFile(BIN, dir, 'A theme.loafer-theme');
//   `--loafer-theme-file=${f.path}`   f.read()   f.write('text')   f.remove()
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function browserFile(bin, dir, name) {
  const local = path.join(dir, name);
  if (!bin.endsWith('loafer-vm.mjs')) {
    return {path: local, read: () => fs.readFileSync(local, 'utf8'), write: s => fs.writeFileSync(local, s), remove: () => fs.rmSync(local)};
  }
  const {ssh} = await import('../win/vm-ssh.mjs');
  const there = `C:\\lt\\o\\${name}`;
  // As base64 both ways: no shell in between touches a line end or a byte.
  const ps = (script, input) => {
    const run = () => ssh(`powershell -NoProfile -EncodedCommand ${Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')}`, {input, timeout: 30000});
    let r = run();
    // 255 is ssh's own: the connection dropped, before or while it ran. Every
    // script here can run twice but Remove-Item, which is the last one then.
    for (let i = 0; i < 3 && r.status === 255; i++) {
      spawnSync('sleep', ['1']);
      r = run();
    }
    if (r.status !== 0) throw new Error(`${there}: ${(r.stderr || '').trim().slice(0, 300) || `exit ${r.status}`}`);
    return r.stdout;
  };
  return {
    path: there,
    read: () => Buffer.from(ps(`[Convert]::ToBase64String([IO.File]::ReadAllBytes('${there}'))`).trim(), 'base64').toString('utf8'),
    write: s => ps(`[IO.File]::WriteAllBytes('${there}', [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))`, Buffer.from(s).toString('base64') + '\n'),
    remove: () => ps(`Remove-Item -LiteralPath '${there}' -ErrorAction Stop`),
  };
}
