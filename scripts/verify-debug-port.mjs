#!/usr/bin/env node
// Platforms: linux
// The everyday profile can't be debugged, as in Chrome (LOAF-697):
// --remote-debugging-port and --remote-debugging-pipe do nothing on the
// default folder, whether no folder is named or that one is -- as the Arch
// package's launcher does -- also with a slash after it, as a relative path,
// through a symlink, or with ~/.config itself one. Nor on the folder an
// installed build keeps, ~/.local/share/loafer-dev, also under another HOME.
// Any other folder works.
// Windows: verify-win-identity.mjs.
//
//   node scripts/verify-debug-port.mjs <loafer binary> <port>
//
// Uses <port>. Its own browsers, one after the other, each with a home of its
// own: never the person's.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-debug-port-'));
let failures = 0, child = null;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
process.on('exit', () => {
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  fs.rmSync(TMP, {recursive: true, force: true});
});
process.on('SIGTERM', () => process.exit(1));
process.on('SIGINT', () => process.exit(1));

const REFUSED = 'DevTools remote debugging requires a non-default data directory';
let n = 0;

// |setUp| gets the home and returns {named, cwd}: the folder to name, if any,
// and where to start.
async function attempt(what, setUp, {allowed = false, pipe = false, installed = false} = {}) {
  const home = path.join(TMP, `home${++n}`), config = path.join(home, 'config');
  for (const d of ['', 'data', 'cache', 'state', 'run']) fs.mkdirSync(path.join(home, d), {recursive: true, mode: 0o700});
  const {named = null, cwd = home, homeVar = home} = setUp(home, config) || {};
  fs.mkdirSync(config, {recursive: true});
  const env = {...process.env, HOME: homeVar, XDG_CONFIG_HOME: config, XDG_DATA_HOME: path.join(home, 'data'),
    XDG_CACHE_HOME: path.join(home, 'cache'), XDG_STATE_HOME: path.join(home, 'state'), XDG_RUNTIME_DIR: path.join(home, 'run'),
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent'};
  for (const v of ['CHROME_CONFIG_HOME', 'CHROME_USER_DATA_DIR', 'WAYLAND_DISPLAY', 'DISPLAY']) delete env[v];
  const log = path.join(home, 'log');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--test-type', '--disable-gpu', '--disable-audio-output', '--password-store=basic',
    '--loafer-no-animations', '--no-first-run', '--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ...(named === null ? [] : [`--user-data-dir=${named}`]),
    pipe ? '--remote-debugging-pipe' : `--remote-debugging-port=${PORT}`, 'about:blank',
  ], {cwd, env, stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a'), ...(pipe ? ['pipe', 'pipe'] : [])]});
  let answer = '';
  if (pipe) {
    child.stdio[3].on('error', () => {});
    child.stdio[4].on('error', () => {});
    child.stdio[4].on('data', d => { answer += d; });
    child.stdio[3].write('{"id":1,"method":"Browser.getVersion"}\0');
  }
  const opens = async () => pipe ? answer.includes('"product"')
    : fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok, () => false);
  const refused = () => fs.readFileSync(log, 'utf8').includes(REFUSED);
  const gone = () => child.exitCode !== null || child.signalCode !== null;
  let open = false;
  for (const t0 = Date.now(); Date.now() - t0 < 40000 && !gone();) {
    open = await opens();
    if (open || refused()) break;
    await sleep(200);
  }
  await sleep(2000);  // one that opens after all, and a quit right at the start
  open ||= await opens();
  const running = !gone();
  if (allowed) check(running && open, `${what}: it can be debugged`);
  else check(running && !open && refused(), `${what}: refused, and Loafer runs (${open ? 'open' : 'closed'}, ${running ? 'running' : 'gone'}, ${refused() ? 'said so' : 'said nothing'})`);
  // The folder meant is the one in use, or a refusal says nothing.
  const used = path.join(allowed || installed ? named : path.join(config, 'loafer'), 'Local State');
  let written = false;
  for (let i = 0; i < 50 && !(written = fs.existsSync(used)); i++) await sleep(200);
  if (!written) check(false, `${what}: the folder it uses is the one meant`);
  await quitCleanly(child, log, check, what, () => child.kill('SIGTERM'));
}

const link = (to, at) => { fs.mkdirSync(to, {recursive: true}); fs.symlinkSync(to, at); };

console.log('>> the everyday profile');
await attempt('no folder named', () => {});
await attempt('no folder named, over a pipe', () => {}, {pipe: true});
await attempt('named', (home, config) => ({named: `${config}/loafer`}));
await attempt('named, over a pipe', (home, config) => ({named: `${config}/loafer`}), {pipe: true});
await attempt('named, with a slash after it', (home, config) => ({named: `${config}/loafer/`}));
await attempt('named as a relative path', (home, config) => {
  fs.mkdirSync(`${config}/loafer`, {recursive: true});
  return {named: '../config/./loafer', cwd: path.join(home, 'data')};
});
await attempt('named through a symlink', (home, config) => {
  link(`${config}/loafer`, `${home}/link`);
  return {named: `${home}/link`};
});
await attempt('named, the config folder a symlink', (home, config) => {
  link(`${home}/dotfiles`, config);
  return {named: `${config}/loafer`};
});
await attempt('named, itself a symlink to elsewhere', (home, config) => {
  fs.mkdirSync(config);
  link(`${home}/disk`, `${config}/loafer`);
  return {named: `${config}/loafer`};
});
await attempt('where that symlink leads', (home, config) => {
  fs.mkdirSync(config);
  link(`${home}/disk`, `${config}/loafer`);
  return {named: `${home}/disk`};
});

console.log('>> an installed build\'s own');
const kept = home => `${home}/.local/share/loafer-dev`;
await attempt('the installed one\'s folder', home => ({named: kept(home)}), {installed: true});
await attempt('the installed one\'s folder, over a pipe', home => ({named: kept(home)}), {installed: true, pipe: true});
await attempt('the installed one\'s folder, with another HOME', home => {
  fs.mkdirSync(`${home}/elsewhere`);
  return {named: kept(home), homeVar: `${home}/elsewhere`};
}, {installed: true});
await attempt('where the installed one\'s folder leads', home => {
  fs.mkdirSync(`${home}/.local/share`, {recursive: true});
  link(`${home}/disk`, kept(home));
  return {named: `${home}/disk`};
}, {installed: true});

console.log('>> any other');
await attempt('the Dev build\'s own folder', home => ({named: `${home}/.local/share/loafer-devbuild`}), {allowed: true});
await attempt('a folder of its own', home => ({named: `${home}/other`}), {allowed: true});
await attempt('a folder of its own, over a pipe', home => ({named: `${home}/other`}), {allowed: true, pipe: true});
await attempt('a folder of its own, with an everyday one there', (home, config) => {
  fs.mkdirSync(`${config}/loafer`, {recursive: true});
  return {named: `${config}/loafer-2`};
}, {allowed: true});

console.log(failures ? `\n${failures} debugging check(s) failed` : '\nall debugging checks passed');
process.exit(failures ? 1 : 0);
