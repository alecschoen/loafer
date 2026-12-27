#!/usr/bin/env node
// Platforms: linux win
// Widevine behind a choice (LOAF-8). Off by default: nothing registered,
// nothing checked, nothing sent. On, it is checked for -- automatically on
// Loafer's own schedule, or only when the user asks -- and every other
// component stays blocked, as ungoogled's block-requests has it.
// Hermetic: the component updater is pointed at a stand-in update service on
// 127.0.0.1 (--component-updater=url-source), which records each check and
// refuses it (CUP signs Google's answers, so a stand-in can't give a real
// one); every other host fails to resolve, and each launch's net log is
// searched for Google hosts. The real download is checked by hand: see
// docs/widevine.md.
//
//   node scripts/verify-widevine.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the update service). The launches run
// with --component-updater=fast-update: the component updater's own first
// check comes within seconds, and so does Loafer's in Automatic. On one
// throwaway profile:
//   1. off, with a downloaded CDM left from before: no check, the CDM
//      removed and a restart asked for; Settings shows Off;
//   2. "On, update when I ask", chosen in Settings: one check at once, for
//      Widevine alone, in the foreground; it can't connect and says so;
//   3. relaunched: no check on its own; Settings' Check for updates sends one;
//   4. "Automatic", chosen there: a check on Loafer's schedule, in the
//      background, and again on the next launch;
//   5. off again: no check at launch, none when asked.
// No check ever names another component, or says more than Google needs to
// pick the file (LOAF-634): every field and header is on the short list below.
import {inProfile} from './lib/profile-file.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UPDATE_PORT = PORT + 1;
const WIDEVINE = 'oimompecagnajdejgnnjijobebaeigek';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-widevine-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(PROFILE);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- The stand-in update service -------------------------------------------
// Every update check: the components it names and whether the user started
// it. Each is refused, as an unreachable service would be.
const checks = [];
http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    let apps = (req.headers['x-goog-update-appid'] || '').split(',').filter(Boolean);
    try { apps = JSON.parse(body.replace(/^\)\]\}'\n?/, '')).request.apps.map(a => a.appid); } catch {}
    let request = null;
    try { request = JSON.parse(body.replace(/^\)\]\}'\n?/, '')).request; } catch {}
    checks.push({apps, request, headers: req.headers, interactivity: req.headers['x-goog-update-interactivity'] || '', url: req.url});
    res.writeHead(500);
    res.end();
  });
}).listen(UPDATE_PORT, '127.0.0.1');
const checksSince = n => checks.slice(n);
const describe = list => list.map(c => `${c.interactivity || '?'}:${c.apps.join('+')}`).join(', ') || 'none';

// --- The browser -------------------------------------------------------------
let child = null, launches = 0, current = '';
async function launch(tag) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--component-updater=fast-update,url-source=http://127.0.0.1:${UPDATE_PORT}/service/update2/json`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--log-net-log=${path.join(TMP, `netlog-${tag}.json`)}`,
  ], {stdio: ['ignore', log, log]});
  launches++;
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
async function quit() {
  const tag = current;
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${tag}.log`), check, tag, () => b.send('Browser.close'));
  child = null;
  noGoogle(tag);
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
// Stopped by verify-sidebar.sh's time limit: the exit handler above still
// takes the browser down (LOAF-169).
process.on('SIGTERM', () => process.exit(1));

// No Google host in a launch's net log: the stand-in is the only update
// service, and nothing else looks one up.
const GOOGLE = /(^|\.)(google|googleapis|gstatic|gvt1|gvt2|googleusercontent|chromium)\.[a-z.]+$/i;
function noGoogle(tag) {
  const raw = fs.readFileSync(path.join(TMP, `netlog-${tag}.json`), 'utf8');
  const hosts = new Set();
  for (const m of raw.matchAll(/"(?:host|url|original_url|hostname)":"(?:[a-z][a-z0-9+.-]*:\/\/)?\[?([^/:\]"\s]+)/gi)) hosts.add(m[1].toLowerCase());
  const google = [...hosts].filter(h => GOOGLE.test(h));
  check(google.length === 0, `${tag}: no Google host in the net log${google.length ? `: ${google.join(', ')}` : ''}`);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function openTab(url) {
  // Loafer opens no start URL; a target is made instead (as screenshots.mjs).
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  const targetId = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === targetId));
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async (expression, opts = {}) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, ...opts}))?.result?.result?.value;
  await until(() => c.eval(`location.href.startsWith(${JSON.stringify(url)}) && document.readyState === "complete"`));
  return c;
}

// --- Settings, Privacy (LOAF-191: Loafer's Settings window) ------------------
async function openSettings() {
  const t = await openSettingsWindow(PORT, {group: 'privacy'});
  await until(() => t.eval(`!!document.querySelector('#widevine-mode-0')`), 10000);
  await sleep(1000);  // its state comes from the handler
  return t;
}
// What the block shows: the mode chosen ("0".."2"), and what else shows.
const readSettings = t => t.eval(`(() => {
  const q = s => document.querySelector(s);
  if (!q('#widevine-mode-0')) return null;
  const shown = e => e && !e.closest('[hidden]');
  const text = s => { const e = q(s); return shown(e) ? e.textContent.trim().replace(/\\s+/g, ' ') : ''; };
  const mode = ['0', '1', '2'].find(m => q('#widevine-mode-' + m + ' .radio').classList.contains('on'));
  const button = q('#widevine-check');
  return {mode, version: text('#widevine-version'), lastCheck: text('#widevine-last-check'),
          result: text('#widevine-result'), restart: text('#widevine-restart-row'), terms: text('#widevine-terms'),
          check: !shown(button) ? null : button.disabled ? 'disabled' : 'enabled'};
})()`);
const choose = (t, mode) => t.eval(`document.querySelector('#widevine-mode-${mode}').click(), 1`);
const checkNow = t => t.eval(`document.querySelector('#widevine-check').click(), 1`);
// The handler's own answer to a check, bypassing the page's button.
const askHandler = t => t.eval(
  `import('chrome://resources/js/cr.js').then(m => m.sendWithPromise('checkLoaferWidevine'))`);
// The saved mode, from Local State once the browser has quit.
function savedMode() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PROFILE, 'Local State'), 'utf8'))?.loafer?.widevine?.mode ?? 0;
  } catch { return null; }
}
const onlyWidevine = list => list.every(c => c.apps.length === 1 && c.apps[0] === WIDEVINE);
// Long enough for the component updater's own fast first check, and
// Loafer's, to have gone out.
const IDLE_MS = 25000;

// --- 1. Off, with a CDM left from before --------------------------------------
console.log('>> 1. off (the default), with a downloaded CDM left from before');
const CDM = path.join(PROFILE, 'WidevineCdm', '4.10.0.0');
fs.mkdirSync(CDM, {recursive: true});
let n = checks.length;
await launch('off');
await sleep(IDLE_MS);
check(checksSince(n).length === 0, `no update check while off (${describe(checksSince(n))})`);
check(!await inProfile(PORT, PROFILE, 'WidevineCdm'), 'the CDM left from before is removed');
let s = await openSettings();
let view = await readSettings(s);
check(view?.mode === '0', `Settings shows Off (${view?.mode})`);
check(view && view.check === null, 'no Check for updates while off');
check(/Restart/.test(view?.restart || ''), `a restart is asked for, to finish the removal ("${view?.restart}")`);
check(/Google's terms/.test(view?.terms || ''), 'the note on Google\'s terms');

// --- 2. On request, chosen in Settings ----------------------------------------
console.log('>> 2. "On, update when I ask", chosen in Settings');
n = checks.length;
await choose(s, 2);
await until(() => checksSince(n).length > 0, 15000);
await sleep(3000);  // the retries, if any, and the answer
let got = checksSince(n);
check(got.length >= 1, `choosing it checks at once (${describe(got)})`);
check(onlyWidevine(got), 'for Widevine alone');
check(got.every(c => c.interactivity === 'fg'), 'in the foreground, as the user\'s own');
check(await until(async () => /Couldn't reach/.test((await readSettings(s))?.result || ''), 100000),
      `an unreachable service is said so ("${(await readSettings(s))?.result}")`);
view = await readSettings(s);
check(/isn't downloaded yet/.test(view?.version || ''), `nothing installed ("${view?.version}")`);
check(/Not checked/.test(view?.lastCheck || ''), `"last checked" left alone ("${view?.lastCheck}")`);
check(view?.check === 'enabled', 'Check for updates shown');
s.close();
await quit();
check(savedMode() === 2, `the mode is saved (${savedMode()})`);

// --- 3. On request, relaunched ------------------------------------------------
console.log('>> 3. relaunched: nothing on its own, a check when asked');
n = checks.length;
await launch('on-request-2');
await sleep(IDLE_MS);
check(checksSince(n).length === 0, `no check on its own (${describe(checksSince(n))})`);
s = await openSettings();
n = checks.length;
await checkNow(s);
await until(() => checksSince(n).length > 0, 15000);
got = checksSince(n);
check(got.length >= 1 && onlyWidevine(got) && got.every(c => c.interactivity === 'fg'),
      `Check for updates sends one, for Widevine, in the foreground (${describe(got)})`);

// --- 4. Automatic --------------------------------------------------------------
console.log('>> 4. "Automatic", chosen in Settings');
await until(async () => (await readSettings(s))?.check === 'enabled', 100000);
n = checks.length;
await choose(s, 1);
await until(() => checksSince(n).length > 0, IDLE_MS);
got = checksSince(n);
check(got.length >= 1 && onlyWidevine(got) && got.every(c => c.interactivity === 'bg'),
      `a check on Loafer's schedule, for Widevine, in the background (${describe(got)})`);
s.close();
await quit();
n = checks.length;
await launch('automatic-2');
await until(() => checksSince(n).length > 0, IDLE_MS);
got = checksSince(n);
check(got.length >= 1 && onlyWidevine(got) && got.every(c => c.interactivity === 'bg'),
      `and again at the next launch (${describe(got)})`);

// --- 5. Off again ----------------------------------------------------------------
console.log('>> 5. off again');
s = await openSettings();
await choose(s, 0);
await sleep(1000);
n = checks.length;
check(await askHandler(s) === 'off', 'a check asked for answers "off"');
s.close();
await quit();
check(savedMode() === 0, `off is saved (${savedMode()})`);
await launch('off-again-2');
await sleep(IDLE_MS);
check(checksSince(n).length === 0, `no check at launch, none when asked (${describe(checksSince(n))})`);
await quit();

// --- What a check says (LOAF-634) ---------------------------------------------
console.log('>> what a check says');
{
  // Every field there is, as path=value.
  const fields = (v, at = '') => Array.isArray(v) ? v.flatMap(x => fields(x, `${at}[]`)) :
      v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => fields(x, at ? `${at}.${k}` : k)) : [`${at}=${v}`];
  const MAY = [
    /^protocol=4\.0$/, /^ismachine=(true|false)$/, /^dedup=cr$/, /^acceptformat=/, /^(sessionid|requestid)=\{[0-9a-f-]+\}$/,
    /^@updater=/, /^(prodversion|updaterversion)=\d+\.0\.0\.0$/, /^(updaterchannel|prodchannel)=/, /^@os=(linux|win)$/, /^arch=\w+$/,
    /^os\.(platform|arch)=[\w ]+$/, /^apps\[\]\.appid=oimompecagnajdejgnnjijobebaeigek$/, /^apps\[\]\.version=[\d.]+$/,
    /^apps\[\]\.installsource=ondemand$/, /^apps\[\]\.enabled=true$/, /^apps\[\]\.updatecheck\.sameversionupdate=/,
  ];
  const said = new Set(checks.flatMap(c => c.request ? fields(c.request) : ['(not read)']));
  const more = [...said].filter(f => !MAY.some(m => m.test(f)));
  check(checks.length > 0 && !more.length, `only what is on the list${more.length ? `, but: ${more.join(', ')}` : ''}`);
  console.log(`       ${[...said].filter(f => !/^(sessionid|requestid)/.test(f)).join(', ')}`);
  const KNOWN = /^(host|connection|content-length|content-type|user-agent|accept-encoding|accept|accept-language|pragma|cache-control|sec-fetch-(site|mode|dest)|x-goog-update-(appid|interactivity|updater))$/;
  const headers = new Map(checks.flatMap(c => Object.entries(c.headers)));
  const odd = [...headers.keys()].filter(h => !KNOWN.test(h));
  check(!odd.length && /-\d+\.0\.0\.0$/.test(headers.get('x-goog-update-updater') || ''), `its headers too, the version without its details (${headers.get('x-goog-update-updater')}${odd.length ? `; also ${odd.join(', ')}` : ''})`);
  console.log(`       ${[...headers].filter(([h]) => /agent|language|updater/.test(h)).map(h => h.join(': ')).join(' | ')}`);
}

check(onlyWidevine(checks), `no check ever named another component (${checks.length} checks in ${launches} launches)`);
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
