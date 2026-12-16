#!/usr/bin/env node
// The Settings window's keys with a real keyboard (LOAF-408). Settings' key
// pressed in the window closes it -- but on a real KWin it mostly didn't:
// the window took the keyboard with nothing in it focused, so a key reached
// nothing until a click in the page focused it, and a press on the drag
// strip focused nothing. verify-settings.mjs sends its keys over DevTools,
// straight to the page, focused or not, and never saw it. So this runs on a
// nested KWin, as verify-peek-pointer.mjs does, with keys and the pointer
// through KWin's fake-input protocol (lib/fake-pointer.c, built here):
//
//   - Ctrl+, pressed on a page opens Settings, its page focused, and Ctrl+,
//     closes it -- three times over;
//   - Alt+Tab to the browser and back: its page focused again, and Ctrl+,
//     closes it;
//   - a press on its drag strip (the card's place from a KWin script's
//     print): its page still focused, and Ctrl+, closes it;
//   - Ctrl+W closes it too, a key of the page's own.
//
//   node scripts/verify-settings-keys.mjs <chrome binary> <port>
//
// Uses <port> (DevTools). Skipped, and says so, without kwin_wayland, gcc,
// wayland-scanner, wayland-client or qdbus6.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SOCKET = `loafer-settings-keys-${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const have = cmd => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], {stdio: 'ignore'}); return true; } catch { return false; } };
const missing = ['kwin_wayland', 'dbus-run-session', 'gcc', 'wayland-scanner', 'pkg-config', 'qdbus6'].filter(c => !have(c));
if (missing.length) { console.log(`  skip the Settings window's real keys: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-settings-keys-'));

// --- The keyboard and pointer -----------------------------------------------
const XML = path.resolve(BIN, '../../../third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml');
const DRIVE = path.join(TMP, 'fake-pointer');
execFileSync('wayland-scanner', ['client-header', XML, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', XML, path.join(TMP, 'fake-input.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);

// --- The compositor ------------------------------------------------------------
const CFG = path.join(TMP, 'config');
fs.mkdirSync(CFG);
const BUS = path.join(TMP, 'bus');
const KWIN_LOG = path.join(TMP, 'kwin.log');
const kwin = spawn('dbus-run-session', ['--', 'sh', '-c', 'echo "$DBUS_SESSION_BUS_ADDRESS" > "$0"; exec kwin_wayland "$@"', BUS,
                                        '--virtual', '--socket', SOCKET,
                                        '--width', '1600', '--height', '1000', '--no-lockscreen'], {
  detached: true,
  env: {...process.env, XDG_CONFIG_HOME: CFG, XDG_DATA_HOME: path.join(TMP, 'data'),
        KWIN_WAYLAND_NO_PERMISSION_CHECKS: '1', WAYLAND_DISPLAY: '', DISPLAY: '',
        // A script's print() reaches the log only with its category on, and
        // on stderr, not the journal.
        QT_LOGGING_RULES: 'kwin_scripting=true;js=true', QT_FORCE_STDERR_LOGGING: '1'},
  stdio: ['ignore', fs.openSync(KWIN_LOG, 'w'), fs.openSync(KWIN_LOG, 'a')],
});
const stopKwin = () => { try { process.kill(-kwin.pid, 'SIGTERM'); } catch {} };
const RUNTIME = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
if (!await until(() => fs.existsSync(path.join(RUNTIME, SOCKET)), 15000)) {
  check(false, 'a nested KWin came up');
  stopKwin(); process.exit(1);
}

// --- The browser, on it ----------------------------------------------------------
const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', 'data:text/html,<title>page</title><p>page',
], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
    stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); stopKwin(); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up on the nested KWin'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true}))?.result?.result?.value;
  return c;
}
const list = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
// Not the hidden copy the command bar's @settings asks (?index, LOAF-315).
const settingsT = async () => (await list()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && !(t.url || '').includes('?index'));
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await sleep(3000);
const pageT = (await list()).find(t => t.type === 'page' && (t.url || '').startsWith('data:'));
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;

const drive = spawn(DRIVE, [], {env: {...process.env, WAYLAND_DISPLAY: SOCKET}, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 40) => { drive.stdin.write(line + '\n'); await sleep(ms); };
// Evdev codes: left Ctrl 29, left Alt 56, Tab 15, comma 51, W 17.
const chord = async (...keys) => {
  for (const k of keys) await say(`kdown ${k}`);
  for (const k of [...keys].reverse()) await say(`kup ${k}`);
};
const ctrlComma = () => chord(29, 51);
const click = async (x, y) => { await say(`abs ${x} ${y}`); await say('down'); await say('up', 400); };
// Whose page has the keys: the Settings window's, the browser's.
const focus = async () => {
  const t = await settingsT();
  let settings = null;
  if (t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; settings = await c.eval('document.hasFocus()'); c.close(); }
  return {open: !!t, settings, page: await page.eval('document.hasFocus()')};
};
// Shut by its own button over DevTools, whatever the keys did: each round
// starts with no Settings window, whose card is in the middle of the screen,
// over the browser's page.
async function shut() {
  const t = await settingsT();
  if (t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; await c.eval(`document.querySelector('#wc-close').click(), 1`); c.close(); }
  await until(async () => !(await settingsT()), 3000);
}
// Opened by the key on the browser's page, as a person opens it: open, and
// its page the focused one.
async function open(what) {
  await shut();
  await click(1000, 500);
  await ctrlComma();
  const ok = await until(async () => { const f = await focus(); return f.open && f.settings && f; }, 5000);
  check(!!ok, `${what}: Ctrl+, on a page opens Settings, its page with the keys (${JSON.stringify(ok || await focus())})`);
  if (!ok) await shut();
  return !!ok;
}
async function closesOn(keys, what) {
  await chord(...keys);
  const gone = await until(async () => !(await settingsT()), 3000);
  check(!!gone, what);
  if (!gone) await shut();
}

console.log('>> 1. Ctrl+, opens Settings with the keys, and closes it');
for (let i = 1; i <= 3; i++) {
  if (await open(`round ${i}`)) await closesOn([29, 51], `round ${i}: Ctrl+, in it closes it`);
}

console.log('>> 2. Alt+Tab away and back');
if (await open('Alt+Tab')) {
  await chord(56, 15);
  const away = await until(async () => { const f = await focus(); return f.page && !f.settings && f; }, 3000);
  check(!!away, `Alt+Tab: the browser's page has the keys (${JSON.stringify(away || await focus())})`);
  await chord(56, 15);
  const back = await until(async () => { const f = await focus(); return f.settings && f; }, 3000);
  check(!!back, `Alt+Tab again: Settings' page has them back (${JSON.stringify(back || await focus())})`);
  await closesOn([29, 51], 'and Ctrl+, closes it');
}

console.log('>> 3. a press on its drag strip');
if (await open('drag strip')) {
  // The card's place on the screen, as KWin has it: a script's print,
  // which KWin writes to its log.
  const script = path.join(TMP, 'where.js');
  fs.writeFileSync(script, `for (const w of workspace.windowList()) { const g = w.frameGeometry; print('LOAFER-WINDOW ' + g.x + ' ' + g.y + ' ' + g.width + ' ' + g.height + ' ' + w.caption); }\n`);
  const bus = {...process.env, DBUS_SESSION_BUS_ADDRESS: fs.readFileSync(BUS, 'utf8').trim()};
  execFileSync('qdbus6', ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.loadScript', script, 'loafer-where'], {env: bus});
  execFileSync('qdbus6', ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.start'], {env: bus});
  const at = await until(() => {
    const m = /LOAFER-WINDOW (-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+) .*settings/i.exec(fs.readFileSync(KWIN_LOG, 'utf8'));
    return m && m.slice(1).map(Number);
  }, 5000);
  check(!!at, `KWin places the card (${JSON.stringify(at)}; ${(fs.readFileSync(KWIN_LOG, 'utf8').match(/LOAFER-WINDOW.*/g) || []).join(' | ')})`);
  if (at) {
    // The content's drag strip: its top 12 px, past the column of groups.
    await click(at[0] + at[2] * 0.6, at[1] + 12);
    const f = await until(async () => { const v = await focus(); return v.open && v.settings && v; }, 3000);
    check(!!f, `pressed on its drag strip, its page still has the keys (${JSON.stringify(f || await focus())})`);
  }
  await closesOn([29, 51], 'and Ctrl+, closes it');
}

console.log('>> 4. Ctrl+W, the page\'s own key');
if (await open('Ctrl+W')) await closesOn([29, 17], 'Ctrl+W in it closes it');

drive.stdin.end();
page.close();
await quitCleanly(child, LOG, check, 'settings keys', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} settings key check(s) failed` : '\nall settings key checks passed');
process.exit(failures ? 1 : 0);
