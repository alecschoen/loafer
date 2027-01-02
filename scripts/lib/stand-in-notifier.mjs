// A session bus of its own with a stand-in for the desktop's notification
// service on it (LOAF-696), so a check sees each notification a browser shows
// and presses it, and none reaches the desktop:
//   const notifier = await startNotifier(TMP);
//   spawn(BIN, [...], {env: {...process.env, ...notifier.env}});
//   const n = await notifier.shown('A title');  // {id, title, buttons, replaces}
//   notifier.press(n.id); notifier.press(n.id, n.buttons.Reply); notifier.close(n.id);
//   notifier.stop();
// Needs dbus-daemon, and Python with dbus and GLib. Linux only.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Nothing on this bus is started by asking for it: no KWallet, no portal.
const BUS = `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><auth>EXTERNAL</auth>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(50); }
  return null;
}

// |dir|: a throwaway folder; its path short enough for a socket's (107 bytes).
export async function startNotifier(dir) {
  const conf = path.join(dir, 'bus.conf'), socket = path.join(dir, 'bus');
  fs.writeFileSync(conf, BUS);
  const address = `unix:path=${socket}`;
  const env = {DBUS_SESSION_BUS_ADDRESS: address, DBUS_SYSTEM_BUS_ADDRESS: `unix:path=${dir}/no-system-bus`};
  const bus = spawn('dbus-daemon', [`--config-file=${conf}`, `--address=${address}`, '--nofork'], {stdio: ['ignore', 'ignore', 'inherit']});
  let service = null;
  const stop = () => { service?.kill(); bus.kill(); };
  process.on('exit', stop);
  if (!await until(() => fs.existsSync(socket), 5000)) throw new Error('no bus of its own came up');
  service = spawn('python3', ['-I', path.join(import.meta.dirname, 'stand-in-notifier.py')],
                  {env: {...process.env, ...env}, stdio: ['pipe', 'pipe', 'inherit']});
  const calls = [];
  let rest = '';
  service.stdout.on('data', d => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    calls.push(...lines.map(l => JSON.parse(l)));
  });
  if (!await until(() => calls.some(c => c.ready), 10000)) throw new Error('the stand-in notifier never came up');
  const one = c => c && {id: c.shown, title: c.title, buttons: c.buttons, replaces: c.replaces};
  return {
    env, stop,
    // All shown so far with |title|, and the last of them once there is one.
    all: title => calls.filter(c => c.shown && c.title === title).map(one),
    shown: (title, ms = 5000) => until(() => one(calls.findLast(c => c.shown && c.title === title)), ms),
    // The browser took it off the screen itself.
    takenOff: (id, ms = 5000) => until(() => calls.some(c => c.taken_off === id), ms),
    press: (id, key = 'default') => service.stdin.write(`press ${id} ${key}\n`),
    close: id => service.stdin.write(`close ${id}\n`),
  };
}
