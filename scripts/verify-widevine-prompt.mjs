#!/usr/bin/env node
// Platforms: linux win
// Widevine's prompts (LOAF-8, phases 2 and 3): a page asking for Widevine
// may get one prompt under the search bar. While Widevine is off, it offers
// the download -- with automatic updates, or updating when asked -- not now,
// or never on this site. On request, with Widevine installed and unchecked
// for 30 days, it offers a check.
// Hermetic, as verify-widevine.mjs: a stand-in update service on 127.0.0.1
// refuses every check and records it; the pages that ask are served from
// two more ports, two sites. The prompt is read and clicked over UI
// DevTools. The restart prompt that follows a download landing needs a real
// download, and is checked by hand (docs/widevine.md).
//
//   node scripts/verify-widevine-prompt.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), +1 (UI DevTools), +2 (the update service), +3 and
// +4 (site A and site B). Launched with --loafer-headless-prompts (headless
// Chromium otherwise answers every request unasked). On throwaway profiles:
//   1. off: site A asks; the page's own answer is a refusal, not held up by
//      the prompt; the prompt has its four buttons; asking again on the same
//      page doesn't prompt twice; Not now, and a reload asks again;
//   2. Never on this site: A doesn't ask again; B still does; Settings says
//      one site won't ask, and "Let them ask" brings A's prompt back;
//   3. "Download, update when I ask": on request, and one foreground check
//      for Widevine; no prompt while on;
//   4. off again (Settings), then B's "Download, with automatic updates":
//      automatic;
//   5. on request, installed (a test version), last checked 31 days ago:
//      "Check for updates" and "Not now"; Check sends one foreground check;
//      once per session; at 29 days, no prompt.
// LOAF-168, when a module in use may be why protected content won't play:
//   6. a module that no longer fits (a fake one whose manifest claims an
//      unsupported interface version, and Chromium's hint file naming it):
//      the browser starts, Settings says it needs an update, a site asking
//      gets "no longer works", Not now asks again on reload, Update now
//      sends a foreground check; on, with nothing downloaded: "hasn't
//      finished downloading";
//   7. a licence the module turns down, with Clear Key standing in for
//      Widevine (--loafer-widevine-test-key-system): nothing for a session
//      the page closes itself; at 8 days unchecked, "couldn't play" and its
//      check; once per session; at 3 days, nothing;
//   8. a licence asked for and never answered: the prompt after the
//      (shortened) timeout.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1, UPDATE_PORT = PORT + 2, A_PORT = PORT + 3, B_PORT = PORT + 4;
const SITE_A = `http://127.0.0.1:${A_PORT}/`, SITE_B = `http://127.0.0.1:${B_PORT}/`;
const WIDEVINE = 'oimompecagnajdejgnnjijobebaeigek';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-widevine-prompt-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- The stand-ins -------------------------------------------------------------
const checks = [];
http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    let apps = (req.headers['x-goog-update-appid'] || '').split(',').filter(Boolean);
    try { apps = JSON.parse(body.replace(/^\)\]\}'\n?/, '')).request.apps.map(a => a.appid); } catch {}
    checks.push({apps, interactivity: req.headers['x-goog-update-interactivity'] || ''});
    res.writeHead(500);
    res.end();
  });
}).listen(UPDATE_PORT, '127.0.0.1');
const checksSince = n => checks.slice(n);
const describe = list => list.map(c => `${c.interactivity || '?'}:${c.apps.join('+')}`).join(', ') || 'none';

// A page that asks for Widevine as a streaming site does; ask() asks again.
const PAGE = `<!doctype html><title>DRM stand-in</title><p>Protected video, standing in.
<script>
  window.ask = () => navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"'}]}])
    .then(() => 'granted', e => 'refused: ' + e.name);
  window.answer = null;
  ask().then(a => window.answer = a);
</script>`;
// A page that plays with Clear Key, the tests' stand-in for Widevine's
// licence exchange: run('reject') feeds the session a licence the module
// turns down, run('close') closes it itself, run('wait') never answers.
const CLEARKEY_PAGE = `<!doctype html><title>Clear Key stand-in</title><p>Protected video, standing in.
<script>
  window.run = async how => {
    const access = await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [{
        initDataTypes: ['keyids'],
        videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"'}]}]);
    const keys = await access.createMediaKeys();
    const session = keys.createSession();
    const message = new Promise(r => session.addEventListener('message', r, {once: true}));
    await session.generateRequest('keyids',
        new TextEncoder().encode(JSON.stringify({kids: ['AAAAAAAAAAAAAAAAAAAAAA']})));
    await message;
    window.session = session;
    if (how === 'reject') return session.update(new Uint8Array([1, 2, 3])).then(() => 'accepted', e => 'rejected: ' + e.name);
    if (how === 'close') { await session.close(); return 'closed'; }
    return 'waiting';
  };
</script>`;
for (const port of [A_PORT, B_PORT]) {
  http.createServer((req, res) => {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(req.url.startsWith('/clearkey') ? CLEARKEY_PAGE : PAGE);
  }).listen(port, '127.0.0.1');
}

// --- The browser ---------------------------------------------------------------
let child = null, current = '', profile = '';
function newProfile(localState) {
  profile = fs.mkdtempSync(path.join(TMP, 'profile-'));
  if (localState) fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify(localState));
}
async function launch(tag, extra = []) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--ozone-override-screen-size=1920,1200', '--loafer-headless-prompts',
    `--component-updater=fast-update,url-source=http://127.0.0.1:${UPDATE_PORT}/service/update2/json`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ...extra,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
  WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
}
// The win11 VM (LOAF-473): no hint file there (LOAF-474), so a module that
// stopped fitting reads as one never downloaded.
let WINDOWS = false;
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
// Stopped by verify-sidebar.sh's time limit: the exit handler above still
// takes the browser down (LOAF-169).
process.on('SIGTERM', () => process.exit(1));
const savedMode = () => {
  try { return JSON.parse(fs.readFileSync(path.join(profile, 'Local State'), 'utf8'))?.loafer?.widevine?.mode ?? 0; }
  catch { return null; }
};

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
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  const targetId = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === targetId));
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async (expression, opts = {}) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, ...opts}))?.result?.result?.value;
  // A prompt shows only in the tab in front: bring it there first.
  c.front = () => c.send('Page.bringToFront');
  c.reload = async () => {
    await c.front();
    await c.send('Page.reload');
    await sleep(300);
    await until(() => c.eval('document.readyState === "complete" && "answer" in window'));
  };
  await until(() => c.eval(`location.href.startsWith(${JSON.stringify(url)}) && document.readyState === "complete"`));
  return c;
}

// --- The prompt, over UI DevTools ----------------------------------------------
// {texts: every label's text, buttons: {label: nodeId}, ws} for the
// permission prompt's widget, or null. A label's text is its Text property.
async function prompt() {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  const doc = (await ws.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const text = async n => {
    const s = (await ws.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result;
    for (const rule of s?.matchedCSSRules || []) {
      const p = rule.rule.style.cssProperties.find(p => p.name === 'Text');
      if (p) return p.value;
    }
    return null;
  };
  let widget = null;
  const find = n => {
    if (!widget && n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || '')) widget = n;
    (n.children || []).forEach(find);
  };
  find(doc);
  if (!widget) { ws.close(); return null; }
  const texts = [], buttons = {};
  const walk = async (n, button) => {
    const cls = attr(n, 'class');
    if (cls === 'MdTextButton') button = n;
    if (/Label/.test(cls || '')) {
      const t = await text(n);
      if (t) { texts.push(t); if (button) buttons[t] = button.nodeId; }
    }
    for (const c of n.children || []) await walk(c, button);
  };
  await walk(widget, null);
  return {texts, buttons, ws};
}
async function promptShown(ms = 6000) {
  const p = await until(async () => { const p = await prompt(); if (p) p.ws.close(); return p; }, ms);
  return p || null;
}
const promptGone = async (ms = 6000) => !!await until(async () => { const p = await prompt(); if (p) { p.ws.close(); return false; } return true; }, ms);
async function click(label) {
  // The bubble ignores clicks in its first moments (InputEventActivationProtector).
  await sleep(1000);
  const p = await prompt();
  const nodeId = p?.buttons[label];
  if (!nodeId) { p?.ws.close(); return false; }
  for (const type of ['mousePressed', 'mouseReleased']) {
    await p.ws.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: 5, y: 5, button: 'left', wheelDirection: 'none'}});
  }
  p.ws.close();
  return true;
}

// --- Settings, Privacy (LOAF-191: Loafer's Settings window) ------------------------
async function openSettings() {
  const t = await openSettingsWindow(PORT, {group: 'privacy'});
  await until(() => t.eval(`!!document.querySelector('#widevine-mode-0')`), 10000);
  await sleep(1000);
  return t;
}
const settingsText = (t, sel) => t.eval(`(() => { const e = document.querySelector('${sel}');
  return e && !e.closest('[hidden]') ? e.textContent.trim().replace(/\\s+/g, ' ') : ''; })()`);
const settingsMode = t => t.eval(`['0', '1', '2'].find(m =>
  document.querySelector('#widevine-mode-' + m + ' .radio').classList.contains('on'))`);
// A time pref as Chrome stores it: microseconds since 1601, as a string.
const chromeTime = ms => String((ms + 11644473600000) * 1000);
const DAY = 24 * 60 * 60 * 1000;

const OFFER = ['Download, with automatic updates', 'Download, update when I ask', 'Never on this site', 'Not now'];

// --- 1. Off: site A asks ----------------------------------------------------------
console.log('>> 1. off: a site that needs Widevine asks');
newProfile();
await launch('offer');
let a = await openTab(SITE_A);
let p = await promptShown();
check(!!p, 'the prompt appears when a page asks for Widevine');
check(p && OFFER.every(l => p.buttons[l]), `with its four buttons (${p ? Object.keys(p.buttons).join(' / ') : 'none'})`);
check(p && p.texts.some(t => /Widevine/.test(t)), `and says what it is for (${p ? p.texts.find(t => /Widevine/.test(t)) : ''})`);
check(/^refused: NotSupportedError/.test(await until(() => a.eval('window.answer'), 5000) || ''),
      `the page's own answer isn't held up: refused while off (${await a.eval('window.answer')})`);
let n = checks.length;
await a.eval('ask(), 1');
await sleep(1500);
check(checksSince(n).length === 0, 'nothing is sent to Google by asking');
check(await click('Not now'), 'Not now');
check(await promptGone(), 'closes the prompt');
await a.eval('ask(), 1');
check(await promptGone(3000) && !(await promptShown(3000)), 'the same page doesn\'t ask twice');
await a.reload();
check(!!await promptShown(), 'a reload asks again');

// --- 2. Never on this site ---------------------------------------------------------
console.log('>> 2. Never on this site');
check(await click('Never on this site'), 'Never on this site');
check(await promptGone(), 'closes the prompt');
await a.reload();
check(!(await promptShown(4000)), 'site A doesn\'t ask again');
let b = await openTab(SITE_B);
check(!!await promptShown(), 'site B still asks');
await click('Not now');
await promptGone();
let s = await openSettings();
check(/1 site won't ask/.test(await settingsText(s, '#widevine-never-row')), `Settings: "${await settingsText(s, '#widevine-never-row')}"`);
await s.eval(`document.querySelector('#widevine-clear-never').click(), 1`);
check(await until(async () => (await settingsText(s, '#widevine-never-row')) === ''), '"Let them ask" clears the list');
s.close();
await a.reload();
check(!!await promptShown(), 'and site A asks again');

// --- 3. Download, update when I ask --------------------------------------------------
console.log('>> 3. "Download, update when I ask"');
n = checks.length;
check(await click('Download, update when I ask'), 'Download, update when I ask');
check(await promptGone(), 'closes the prompt');
await until(() => checksSince(n).length > 0, 15000);
let got = checksSince(n);
check(got.length >= 1 && got.every(c => c.apps.length === 1 && c.apps[0] === WIDEVINE && c.interactivity === 'fg'),
      `downloads at once: a foreground check for Widevine (${describe(got)})`);
s = await openSettings();
check(await settingsMode(s) === '2', 'Settings shows On request');
// The stand-in refuses every check, so the download never lands: on, with
// nothing downloaded, a site asking is told so (LOAF-168).
await b.reload();
p = await promptShown();
check(p && p.texts.some(t => /hasn't finished downloading/.test(t)),
      `the download refused: "hasn't finished downloading" (${p ? p.texts.find(t => /Widevine/.test(t)) : 'no prompt'})`);
await click('Not now');
await promptGone();

// --- 4. Off again, then automatic from the prompt --------------------------------------
console.log('>> 4. off again, then "Download, with automatic updates"');
await s.eval(`document.querySelector('#widevine-mode-0').click(), 1`);
await sleep(1000);
s.close();
await b.reload();
check(!!await promptShown(), 'off again: site B asks');
check(await click('Download, with automatic updates'), 'Download, with automatic updates');
await promptGone();
a.close(); b.close();
await quit();
check(savedMode() === 1, `automatic is saved (${savedMode()})`);

// --- 5. On request, and old ---------------------------------------------------------------
console.log('>> 5. on request, installed, last checked 31 days ago');
newProfile({loafer: {widevine: {mode: 2, last_check: chromeTime(Date.now() - 31 * DAY)}}});
await launch('stale', ['--loafer-widevine-test-version=4.10.0.0']);
a = await openTab(SITE_A);
p = await promptShown();
check(p && p.buttons['Check for updates'] && p.buttons['Not now'], `"Check for updates" and "Not now" (${p ? Object.keys(p.buttons).join(' / ') : 'no prompt'})`);
check(p && p.texts.some(t => /31 days/.test(t)), `says how old (${p ? p.texts.find(t => /days/.test(t)) : ''})`);
n = checks.length;
check(await click('Check for updates'), 'Check for updates');
await until(() => checksSince(n).length > 0, 15000);
got = checksSince(n);
check(got.length >= 1 && got.every(c => c.apps[0] === WIDEVINE && c.interactivity === 'fg'),
      `sends a foreground check for Widevine (${describe(got)})`);
b = await openTab(SITE_B);
check(!(await promptShown(4000)), 'once per session: site B isn\'t asked');
a.close(); b.close();
await quit();

newProfile({loafer: {widevine: {mode: 2, last_check: chromeTime(Date.now() - 29 * DAY)}}});
await launch('fresh', ['--loafer-widevine-test-version=4.10.0.0']);
a = await openTab(SITE_A);
check(!(await promptShown(4000)), 'at 29 days, no prompt');
a.close();
await quit();

// --- 6. A module that no longer fits, and one never downloaded (LOAF-168) ------
console.log('>> 6. a module that no longer fits this Loafer');
newProfile({loafer: {widevine: {mode: 2}}});
{
  // A module Chromium turns down: its manifest claims an interface version
  // no Chromium supports, so it's rejected before its library would load.
  const dir = path.join(profile, 'WidevineCdm', '4.10.0.0');
  fs.mkdirSync(path.join(dir, '_platform_specific', 'linux_x64'), {recursive: true});
  fs.writeFileSync(path.join(dir, '_platform_specific', 'linux_x64', 'libwidevinecdm.so'), '');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    manifest_version: 2, name: 'WidevineCdm', version: '4.10.0.0',
    'x-cdm-module-versions': '4', 'x-cdm-interface-versions': '1', 'x-cdm-host-versions': '1',
    'x-cdm-codecs': 'vp8,vp09,avc1', 'x-cdm-persistent-license-support': false,
    'x-cdm-supported-encryption-schemes': 'cenc,cbcs'}));
  fs.writeFileSync(path.join(profile, 'WidevineCdm', 'latest-component-updated-widevine-cdm'),
                   JSON.stringify({Path: dir}));
}
await launch('lost');
check(true, 'the browser starts with a module that no longer fits');
if (WINDOWS) {
  // Only Linux keeps Chromium's hint file (LOAF-474): elsewhere the module
  // turned down is gone without a trace, and Loafer offers it afresh.
  s = await openSettings();
  check(await until(async () => /hasn't finished downloading|isn't downloaded/.test(await settingsText(s, '#widevine-version')), 8000),
        `Windows, no hint file: Settings reads it as not downloaded ("${await settingsText(s, '#widevine-version')}")`);
  s.close();
  a = await openTab(SITE_A);
  p = await promptShown();
  check(p && p.texts.some(t => /hasn't finished downloading/.test(t)) && p.buttons['Download now'] && p.buttons['Not now'],
        `a site asking is offered the download (${p ? Object.keys(p.buttons).join(' / ') : 'no prompt'})`);
  n = checks.length;
  check(await click('Download now'), 'Download now');
  await until(() => checksSince(n).length > 0, 15000);
  got = checksSince(n);
  check(got.length >= 1 && got.every(c => c.apps[0] === WIDEVINE && c.interactivity === 'fg'),
        `sends a foreground check for Widevine (${describe(got)})`);
  a.close();
  await quit();
} else {
s = await openSettings();
check(await until(async () => /needs an update/.test(await settingsText(s, '#widevine-version')), 8000),
      `Settings: "${await settingsText(s, '#widevine-version')}"`);
s.close();
a = await openTab(SITE_A);
p = await promptShown();
check(p && p.texts.some(t => /4\.10\.0\.0 no longer works/.test(t)), `a site asking is told (${p ? p.texts.find(t => /Widevine/.test(t)) : 'no prompt'})`);
check(p && p.buttons['Update now'] && p.buttons['Not now'], `"Update now" and "Not now" (${p ? Object.keys(p.buttons).join(' / ') : ''})`);
await click('Not now');
await promptGone();
await a.reload();
check(!!await promptShown(), 'Not now: the next page that needs it asks again');
n = checks.length;
check(await click('Update now'), 'Update now');
await until(() => checksSince(n).length > 0, 15000);
got = checksSince(n);
check(got.length >= 1 && got.every(c => c.apps[0] === WIDEVINE && c.interactivity === 'fg'),
      `sends a foreground check for Widevine (${describe(got)})`);
a.close();
await quit();
}

newProfile({loafer: {widevine: {mode: 2}}});
await launch('undownloaded');
a = await openTab(SITE_A);
p = await promptShown();
check(p && p.texts.some(t => /hasn't finished downloading/.test(t)) && p.buttons['Download now'],
      `on with nothing downloaded: "hasn't finished downloading", "Download now" (${p ? Object.keys(p.buttons).join(' / ') : 'no prompt'})`);
a.close();
await quit();

// --- 7. A licence the module turns down (LOAF-168) -------------------------------
console.log('>> 7. a licence turned down, 8 days unchecked');
const STANDIN = ['--loafer-widevine-test-version=4.10.0.0', '--loafer-widevine-test-key-system=org.w3.clearkey'];
newProfile({loafer: {widevine: {mode: 2, last_check: chromeTime(Date.now() - 8 * DAY)}}});
await launch('refused', STANDIN);
a = await openTab(SITE_A + 'clearkey');
check(await a.eval('run("close")') === 'closed' && !(await promptShown(4000)), 'a session the page closes itself: nothing');
await a.reload();
const answer = await a.eval('run("reject")');
check(/^rejected/.test(answer || ''), `the module turns the licence down (${answer})`);
p = await promptShown();
check(p && p.texts.some(t => /couldn't play.*8 days ago/.test(t)), `"couldn't play … 8 days ago" (${p ? p.texts.find(t => /couldn/.test(t)) : 'no prompt'})`);
check(p && p.buttons['Check for updates'] && p.buttons['Not now'], `"Check for updates" and "Not now" (${p ? Object.keys(p.buttons).join(' / ') : ''})`);
n = checks.length;
check(await click('Check for updates'), 'Check for updates');
await until(() => checksSince(n).length > 0, 15000);
got = checksSince(n);
check(got.length >= 1 && got.every(c => c.apps[0] === WIDEVINE && c.interactivity === 'fg'),
      `sends a foreground check for Widevine (${describe(got)})`);
await promptGone();
await a.reload();
await a.eval('run("reject")');
check(!(await promptShown(4000)), 'once per session');
a.close();
await quit();

newProfile({loafer: {widevine: {mode: 2, last_check: chromeTime(Date.now() - 3 * DAY)}}});
await launch('refused-fresh', STANDIN);
a = await openTab(SITE_A + 'clearkey');
await a.eval('run("reject")');
check(!(await promptShown(4000)), 'checked 3 days ago: nothing, the site is the likelier cause');
a.close();
await quit();

// --- 8. A licence asked for and never answered (LOAF-168) ------------------------
console.log('>> 8. a licence never answered');
newProfile({loafer: {widevine: {mode: 2, last_check: chromeTime(Date.now() - 8 * DAY)}}});
await launch('unanswered', [...STANDIN, '--loafer-widevine-licence-timeout-secs=3']);
a = await openTab(SITE_A + 'clearkey');
check(await a.eval('run("wait")') === 'waiting', 'the licence is asked for, and not answered');
p = await promptShown(10000);
check(p && p.texts.some(t => /couldn't play/.test(t)), `the prompt after the timeout (${p ? p.texts.find(t => /couldn/.test(t)) : 'no prompt'})`);
a.close();
await quit();

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
