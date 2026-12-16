#!/usr/bin/env node
// The names the desktop sees (LOAF-179). A Linux process is named after its
// executable, and Chromium's was "chrome", so every Loafer process was; and
// Chromium gave systemd's scope and the desktop portals the app id
// org.chromium.Chromium, for which no desktop file exists. Checked: every
// process of a launch -- the browser, zygotes, GPU, utilities, renderers and
// the crash handler -- is named loafer (loafer_crashpad: the kernel keeps 15
// characters), none chrome; the crash database under ~/.config/loafer, not
// ~/.config/chromium (LOAF-180); the browser's systemd scope is
// app-shoes.alec.Loafer-<pid>.scope (skipped, saying so, where no scope is
// made); a second launch on the same profile hands its URL to the running
// browser rather than starting another; and, given a build from before 0.2
// (named chrome), the same with that one holding the profile. That goes
// through the lock's socket, which never looks at names: the name only
// matters when the socket doesn't answer -- the holder still starting or
// going -- where a holder of another name was taken for a stale lock and a
// second browser started on the profile. process_singleton_posix.cc takes
// both names for that race, which this can't stage; it checks the handover
// between the two builds works at all.
//
//   node scripts/verify-identity.mjs <loafer binary> <port> [<pre-0.2 chrome binary>]
//
// Uses <port> (DevTools) and <port>+1 (a page). Its own browsers, headless,
// on throwaway profiles.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg, OLD] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SITE = `http://127.0.0.1:${PAGE_PORT}`;
const APP_ID = 'shoes.alec.Loafer';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-identity-'));
http.createServer((req, res) => {
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${name}</title><p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

const children = [];
process.on('exit', () => { for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function launch(bin, profile, extra = [], log = path.join(profile, '..', `${path.basename(profile)}.log`)) {
  const c = spawn(bin, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', ...extra,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  children.push(c);
  c.log = log;
  return c;
}
const exited = c => new Promise(r => c.exitCode !== null || c.signalCode !== null ? r({code: c.exitCode, signal: c.signalCode}) : c.on('exit', (code, signal) => r({code, signal})));
const devtools = () => until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  return {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function browserCdp() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  return b;
}

// Every process of the browser: its descendants, and the crash handler,
// which is re-parented -- found by the --crashpad-handler-pid they carry.
function processesOf(rootPid) {
  const all = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)).map(Number);
  const info = new Map();
  for (const pid of all) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const ppid = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
      info.set(pid, {pid, ppid, cmd, comm: fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim()});
    } catch {}
  }
  const mine = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of info.values()) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); grew = true; }
  }
  for (const pid of [...mine]) {
    const m = (info.get(pid)?.cmd || '').match(/--crashpad-handler-pid=(\d+)/);
    if (m) mine.add(+m[1]);
  }
  return [...mine].map(pid => info.get(pid)).filter(Boolean);
}
const role = p => (p.cmd.match(/--type=([a-z-]+)/) || [, p.comm.includes('crashpad') ? 'crash handler' : 'browser'])[1];

// --- the names ---------------------------------------------------------------
console.log('the names');
const PROFILE = path.join(TMP, 'profile');
const browser = launch(BIN, PROFILE, [`--remote-debugging-port=${PORT}`, `${SITE}/first`]);
if (!await devtools()) { check(false, 'the browser came up'); process.exit(1); }
const br = await browserCdp();
await until(async () => (await targets()).some(t => t.url === `${SITE}/first`), 10000);
await sleep(2000);  // the GPU, network and storage utilities up
{
  const procs = processesOf(browser.pid);
  const roles = [...new Set(procs.map(role))].sort();
  const bad = procs.filter(p => !(p.comm === 'loafer' || (p.comm === 'loafer_crashpad' && role(p) === 'crash handler')));
  check(procs.length >= 5 && bad.length === 0,
        `${procs.length} processes (${roles.join(', ')}), every one named loafer${bad.length ? ` -- not: ${bad.map(p => `${p.comm} (${role(p)})`).join(', ')}` : ''}`);
  check(procs.some(p => p.comm === 'loafer_crashpad'), 'the crash handler loafer_crashpad');
  check(!procs.some(p => /^chrome/.test(p.comm)), 'none named chrome');
  check(path.basename(fs.readlinkSync(`/proc/${browser.pid}/exe`)) === 'loafer', 'the executable is loafer');

  // The crash database: under Loafer's default folder, not Chromium's
  // (LOAF-180) -- every launch passes --user-data-dir, but this doesn't
  // follow it.
  const db = procs.map(p => (p.cmd.match(/--database=(.*?) --/) || [])[1]).find(Boolean);
  const want = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'loafer', 'Crash Reports');
  check(db === want, `the crash database in Loafer's folder, not ~/.config/chromium (${db})`);

  const cgroup = fs.readFileSync(`/proc/${browser.pid}/cgroup`, 'utf8').trim();
  const scope = (cgroup.match(/app-[^/]*\.scope/) || [])[0];
  if (!scope) console.log(`  skip no systemd scope here (${cgroup}): the app id is not checked`);
  else check(scope.startsWith(`app-${APP_ID}-`) && scope.endsWith(`-${browser.pid}.scope`),
             `its systemd scope is named after the app id, ${APP_ID} (${scope})`);
}

// --- one browser to a profile ------------------------------------------------
console.log('one browser to a profile');
async function handsOver(holderWhat) {
  const second = launch(BIN, PROFILE, [`${SITE}/second`], path.join(TMP, 'second.log'));
  const end = await Promise.race([exited(second), sleep(20000).then(() => null)]);
  check(!!end && end.code === 0, `a second launch on its profile goes, handing over (${end ? `exit ${end.code}` : 'still running after 20 s'})`);
  check(!!await until(async () => (await targets()).some(t => t.url === `${SITE}/second`), 10000),
        `${holderWhat} opens the second launch's page`);
}
await handsOver('the running browser');
await quitCleanly(browser, browser.log, check, 'identity', () => br.send('Browser.close'));
br.close();

if (!OLD) {
  console.log('  skip no pre-0.2 build given: a "chrome" holding the profile is not checked');
} else {
  console.log('a pre-0.2 build, named chrome, holding the profile');
  check(path.basename(OLD) === 'chrome', `the old build is named chrome (${OLD})`);
  const old = launch(OLD, PROFILE, [`--remote-debugging-port=${PORT}`, `${SITE}/first`], path.join(TMP, 'old.log'));
  if (!await devtools()) check(false, 'the old build came up');
  else {
    const ob = await browserCdp();
    await until(async () => (await targets()).some(t => t.url === `${SITE}/first`), 10000);
    await handsOver('the old build');
    await ob.send('Browser.close');
    ob.close();
    await exited(old);
  }
}

console.log(failures ? `\n${failures} identity check(s) failed` : '\nall identity checks passed');
process.exit(failures ? 1 : 0);
