// Left behind by loafer-vm.mjs (LOAF-473): if the stand-in is killed
// outright (SIGKILL, as a verifier's exit handler does, or a check playing a
// crash), Loafer in the VM would run on with nothing to end it. Waits for the
// stand-in to go; unless it said it was done, ends that Loafer. When the
// stand-in owned the profile, the claim on it is taken over ("w<pid>") until
// Loafer has ended and the profile is brought down as it left it, so the next
// launch on it starts from what a crash left, as on Linux.
//   node watchdog.mjs <stand-in pid> <launch id> <done file> [live file <hash> <local profile>]
import fs from 'node:fs';
import path from 'node:path';
import {ssh, fetchProfile, unforward, CTL_DIR} from './vm-ssh.mjs';

const [pidS, id, doneFile, liveFile, hash, local] = process.argv.slice(2);
const alive = () => { try { process.kill(Number(pidS), 0); return true; } catch { return false; } };
while (alive()) await new Promise(r => setTimeout(r, 300));
if (fs.existsSync(doneFile)) { fs.rmSync(doneFile, {force: true}); process.exit(0); }
if (liveFile) fs.writeFileSync(liveFile, `w${process.pid}`);
// Its ports' claims taken over (LOAF-489): the next launch on them waits
// until this Loafer has gone and the forwards below are down, or the
// unforward would take down that launch's own forward.
const ports = (process.env.LOAFER_VM_PORTS || '').split(',').filter(Boolean);
const claim = p => path.join(CTL_DIR, 'ports', p);
for (const p of ports) {
  try { fs.writeFileSync(claim(p), `w${process.pid}`); } catch {}
}
// Its DevTools ports no longer lead to it: a check starting the next launch
// would otherwise find this Loafer up, as it goes.
for (const p of ports) unforward('-L', `127.0.0.1:${p}:127.0.0.1:${p}`);
ssh(`type nul > C:\\lt\\q\\${id}.kill`);
// Until it has ended, whatever the profile: a Loafer still starting would
// take the port from the next one.
{
  const t0 = Date.now();
  while (Date.now() - t0 < 60000 &&
         ssh(`if exist C:\\lt\\q\\${id}.exit (echo yes) else (echo no)`).stdout?.trim() !== 'yes') {
    await new Promise(r => setTimeout(r, 300));
  }
}
for (const p of ports) {
  try { if (fs.readFileSync(claim(p), 'utf8') === `w${process.pid}`) fs.rmSync(claim(p)); } catch {}
}
if (liveFile) {
  if (hash && local) fetchProfile(hash, local);
  ssh(`del /q C:\\lt\\q\\${id}.* 2>nul`);
  fs.rmSync(liveFile, {force: true});
}
