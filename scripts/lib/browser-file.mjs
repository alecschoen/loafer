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
import {gzipSync} from 'node:zlib';

// How much of a file's packed text fits in one command, with the rest of it.
const PIECE = 2400;

export async function browserFile(bin, dir, name) {
  const local = path.join(dir, name);
  if (!bin.endsWith('loafer-vm.mjs')) {
    return {path: local, read: () => fs.readFileSync(local, 'utf8'), write: s => fs.writeFileSync(local, s), remove: () => fs.rmSync(local)};
  }
  const {ssh} = await import('../win/vm-ssh.mjs');
  const there = `C:\\lt\\o\\${name}`;
  // As base64 both ways: no shell in between touches a line end or a byte.
  // What is written goes in the command itself, gzipped, never over stdin:
  // Windows' OpenSSH now and then stalls on that, and took the connection
  // DevTools is forwarded on down with it (Loafer 1.1.1's Release, 2026-12-26).
  const ps = script => {
    const cmd = `powershell -NoProfile -EncodedCommand ${Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; ${script}`, 'utf16le').toString('base64')}`;
    // cmd.exe takes 8191 characters.
    if (cmd.length > 8000) throw new Error(`${there}: too much for one command (${cmd.length} characters)`);
    const run = () => ssh(cmd, {timeout: 30000});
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
    write: s => {
      const data = gzipSync(s).toString('base64');
      const unpack = from => `$z=New-Object IO.Compression.GZipStream((New-Object IO.MemoryStream(,[Convert]::FromBase64String(${from}))), [IO.Compression.CompressionMode]::Decompress); ` +
          `$f=[IO.File]::Create('${there}'); $z.CopyTo($f); $f.Close()`;
      if (data.length <= PIECE) return ps(unpack(`'${data}'`));
      // Too much for one command: in numbered pieces, put together there. Each
      // a file of its own, so one sent twice after a drop doesn't double.
      const count = Math.ceil(data.length / PIECE);
      for (let i = 0; i < count; i++) ps(`[IO.File]::WriteAllText('${there}.${i}', '${data.slice(i * PIECE, (i + 1) * PIECE)}')`);
      return ps(unpack(`(-join (0..${count - 1} | ForEach-Object { [IO.File]::ReadAllText('${there}.' + $_) }))`));
    },
    remove: () => ps(`Remove-Item -LiteralPath '${there}' -ErrorAction Stop`),
  };
}
