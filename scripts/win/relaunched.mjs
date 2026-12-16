// Left behind by loafer-vm.mjs (LOAF-473) when the Loafer it started ended
// in a restart -- Settings' relaunch, an update's -- with Chromium's
// relaunched browser already up on the profile. That one isn't the agent's
// to report on, and the profile is its own until it ends: this holds the
// claim on it ("w<pid>", written by the stand-in, as the watchdog's), waits
// for it to go, brings the profile down as it left it and lets go. The next
// launch on the profile waits for the claim, so it starts from the
// relaunched browser's profile, as on Linux, not the one from before.
//   node relaunched.mjs <live file> <hash> <local profile>
import fs from 'node:fs';
import {browserPids, fetchProfile} from './vm-ssh.mjs';

const [liveFile, hash, local] = process.argv.slice(2);
const t0 = Date.now();
// Given up on after 30 minutes, or when the VM stops answering (vm.sh reset
// between verifiers ends every Loafer anyway).
for (let misses = 0; Date.now() - t0 < 30 * 60000;) {
  const pids = browserPids(hash);
  if (pids === null ? ++misses >= 5 : (misses = 0, !pids.length)) break;
  await new Promise(r => setTimeout(r, 1000));
}
fetchProfile(hash, local);
fs.rmSync(liveFile, {force: true});
