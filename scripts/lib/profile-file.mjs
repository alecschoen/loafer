// Whether a file is in a profile while its browser runs. On Linux, the
// profile folder itself; in the win11 VM (LOAF-473) the profile is the VM's
// while Loafer runs, and comes back down only once it ends
// (scripts/win/loafer-vm.mjs), so it's looked for there.
//
//   await inProfile(port, profileDir, 'WidevineCdm')
import fs from 'node:fs';
import path from 'node:path';

const windows = new Map();
async function isWindows(port) {
  if (!windows.has(port)) {
    const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    windows.set(port, /Windows/.test(v['User-Agent'] || ''));
  }
  return windows.get(port);
}

export async function inProfile(port, profile, rel) {
  if (!await isWindows(port)) return fs.existsSync(path.join(profile, rel));
  const {vmProfile, vmExists} = await import('../win/vm-ssh.mjs');
  return vmExists(`${vmProfile(profile)}\\${rel.replace(/\//g, '\\')}`);
}
