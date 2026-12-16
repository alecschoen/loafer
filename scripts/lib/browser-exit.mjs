// A browser that quits must quit cleanly (LOAF-165): exit code 0, no signal,
// and nothing in its log that a clean exit never prints. The Dev build
// checks at exit, e.g. for dangling pointers (PartitionAlloc), and aborts;
// a verifier that only waits for the process to go never sees it. LOAF-8's
// first version failed that check at every quit and the suite passed.
//
// For a verifier that runs its own browser:
//   import {quitCleanly} from './lib/browser-exit.mjs';
//   await quitCleanly(child, logPath, check, 'tag', () => browserCdp.send('Browser.close'));
// For verify-sidebar.sh, which starts the shared browser in the background:
//   node scripts/lib/browser-exit.mjs <log> <exit status from `wait`> [label]
// prints the ok/FAIL line and exits 1 on an unclean exit.
import fs from 'node:fs';

// What a clean exit never logs: PartitionAlloc's dangling-pointer report,
// the crash handler's banner, and a failed CHECK or DCHECK.
export const UNCLEAN = /dangling pointer|Received signal|Check failed/;

// The verdict on an exit: {ok, why}, `why` naming what was wrong.
export function verdict({code, signal, hung = false}, logText = '') {
  const found = UNCLEAN.exec(logText);
  const status = hung ? 'hung, killed' : signal ? `signal ${signal}` : `exit ${code}`;
  const ok = !hung && !signal && code === 0 && !found;
  return {ok, why: found ? `${status}, "${found[0]}" in its log` : status};
}

function readLog(logPath) {
  try { return fs.readFileSync(logPath, 'utf8'); } catch { return ''; }
}

// Waits for `child` to exit -- or takes the exit it already had -- and
// judges it. `close` (optional) asks it to quit first, as Browser.close over
// DevTools does. After `ms` it is killed, and that counts as unclean.
export async function awaitExit(child, logPath, {close = null, ms = 20000} = {}) {
  let exit;
  if (child.exitCode !== null || child.signalCode !== null) {
    exit = {code: child.exitCode, signal: child.signalCode};
  } else {
    const done = new Promise(r => child.once('exit', (code, signal) => r({code, signal})));
    if (close) { try { await close(); } catch {} }
    exit = await Promise.race([done, new Promise(r => setTimeout(() => r(null), ms))]);
    if (!exit) {
      child.kill('SIGKILL');
      await done;
      exit = {hung: true};
    }
  }
  return verdict(exit, readLog(logPath));
}

// awaitExit, reported through the verifier's own check().
export async function quitCleanly(child, logPath, check, label, close = null) {
  const v = await awaitExit(child, logPath, {close});
  check(v.ok, `${label ? `${label}: ` : ''}the browser quits cleanly (${v.why})`);
  return v.ok;
}

// CLI, for the shell: <log> <status> [label]. `wait` gives 128+N for a
// process that died of signal N.
if (import.meta.url === `file://${process.argv[1]}`) {
  const [logPath, statusArg, label = ''] = process.argv.slice(2);
  if (!logPath || statusArg === undefined) {
    console.error('usage: browser-exit.mjs <log> <exit status> [label]');
    process.exit(2);
  }
  const status = Number(statusArg);
  const exit = status > 128 ? {code: null, signal: `${status - 128}`} : {code: status, signal: null};
  const v = verdict(exit, readLog(logPath));
  console.log(`  ${v.ok ? 'ok  ' : 'FAIL'} ${label ? `${label}: ` : ''}the browser quits cleanly (${v.why})`);
  process.exit(v.ok ? 0 : 1);
}
