#!/usr/bin/env node
// Platforms: linux win
// Clear cookies and site data when Loafer quits, but for the sites you keep
// (LOAF-69). Off to start. Switched on in the Settings window's Privacy, a
// site kept from its site-controls panel or typed into Settings' list, each
// showing the other's change; what isn't a site (".com", "co.uk") is
// refused (LOAF-699); after a clean quit and a relaunch the kept
// site still has its cookie and local storage, the other has neither -- not
// even as its restored tab first loads -- both tabs come back and history
// keeps both. A restart (chrome::AttemptRestart, as an update's relaunch --
// sent from Chromium's settings page) keeps everything; switched off,
// nothing is cleared.
//
//   node scripts/verify-clear-on-quit.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the sites: a.test and b.test, mapped
// to a local server). Its own browser, one throwaway profile over four
// launches.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly, UNCLEAN} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const base = `http://127.0.0.1:${PORT}`;
const A = 'http://a.test/', B = 'http://b.test/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-clear-'));
const PROFILE = path.join(TMP, 'profile');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// The sites: one page, which notes what it found stored the moment it loads
// -- a restored tab reads its storage before anything is asked of it.
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${req.headers.host}</title><p>${req.headers.host}
<script>window.atLoad = {cookie: document.cookie, stored: localStorage.getItem('k')};</script>`);
}).listen(SITE_PORT, '127.0.0.1');

// --- the browser ------------------------------------------------------------
let child = null, logPath = '', launchTag = '';
async function launch(tag) {
  logPath = path.join(TMP, `chrome-${tag}.log`);
  launchTag = tag;
  const log = fs.openSync(logPath, 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--host-resolver-rules=MAP a.test 127.0.0.1:${SITE_PORT}, MAP b.test 127.0.0.1:${SITE_PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  ], {stdio: ['ignore', log, log]});
  const up = await until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
  await until(async () => (await targets()).some(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
  await sleep(1000);
}
async function quit() {
  const b = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, logPath, check, launchTag, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const pageOf = async url => {
  const t = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === url), 10000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  c.id = t.id;
  await until(() => c.eval(`document.readyState === 'complete' && !!window.atLoad`));
  return c;
};
// Opens a site in a tab of its own and stores a cookie (a persistent one,
// a day long) and local storage there.
async function openAndStore(url) {
  await fetch(`${base}/json/new?${url}`, {method: 'PUT'});
  const c = await pageOf(url);
  await c.eval(`document.cookie = 'k=1; max-age=86400; path=/'; localStorage.setItem('k', '1'); 1`);
  return c;
}
const stored = c => c.eval(`({cookie: document.cookie, stored: localStorage.getItem('k')})`);
const has = s => s && s.cookie.includes('k=1') && s.stored === '1';
const none = s => s && !s.cookie.includes('k=1') && s.stored === null;

// The site-controls panel, over the tab on screen.
let sidebar = null;
async function sidebarPage() {
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  sidebar = cdp(t.webSocketDebuggerUrl); await sidebar.ready;
}
async function openPanel(page) {
  await fetch(`${base}/json/activate/${page.id}`);
  await sleep(600);
  await sidebar.eval(`document.querySelector('#site-controls').classList.contains('on') || document.querySelector('#site-controls').click(), 1`);
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sitecontrols')));
  if (!t) return null;
  const p = cdp(t.webSocketDebuggerUrl); await p.ready;
  await until(() => p.eval(`document.querySelector('#conn-text')?.textContent.length > 0`), 5000);
  await sleep(400);
  return p;
}
async function closePanel(p) {
  p.close();
  await sidebar.eval(`document.querySelector('#site-controls').classList.contains('on') && document.querySelector('#site-controls').click(), 1`);
  await sleep(600);
}
const keepState = p => p.eval(`(() => { const k = document.querySelector('#keep');
    return {shown: !k.hidden, on: k.getAttribute('aria-checked') === 'true',
            host: document.querySelector('#host').textContent}; })()`);

// Settings > Privacy's block.
const readBlock = s => s.eval(`(() => {
  const q = x => document.querySelector(x);
  const shown = e => !!e && !e.closest('[hidden]');
  return {on: q('#clear-on-quit').getAttribute('aria-checked') === 'true',
          list: shown(q('#kept-sites')), add: shown(q('#kept-add-input')),
          sites: [...document.querySelectorAll('#kept-sites .kept-site')].map(r => r.dataset.pattern)};
})()`);
const removeInSettings = (s, pattern) => s.eval(`(() => {
  const r = [...document.querySelectorAll('#kept-sites .kept-site')].find(r => r.dataset.pattern === ${JSON.stringify(pattern)});
  r?.querySelector('button').click(); return !!r; })()`);

// ============================================================================
console.log('   switched on, a site kept');
await launch('1');
await sidebarPage();
let a = await openAndStore(A), b = await openAndStore(B);
let s = await openSettingsWindow(PORT, {group: 'privacy'});
await until(() => s.eval(`!!document.querySelector('#clear-on-quit')`));
let block = await readBlock(s);
check(block && !block.on && !block.list && !block.add, `off to start, the kept sites hidden (${JSON.stringify(block)})`);
let p = await openPanel(a);
let k = await keepState(p);
check(k && !k.shown, `with it off, the panel has no "Keep this site's data" (${JSON.stringify(k)})`);
await closePanel(p);

await s.eval(`document.querySelector('#clear-on-quit-row').click(), 1`);
block = await until(async () => { const v = await readBlock(s); return v?.on && v; });
check(block && block.list && block.add && block.sites.length === 0,
      `switched on in Settings, the kept sites show, none yet (${JSON.stringify(block)})`);

p = await openPanel(a);
k = await keepState(p);
check(k && k.shown && !k.on && k.host.includes('a.test'), `on, a.test's panel has "Keep this site's data", off (${JSON.stringify(k)})`);
await p.eval(`document.querySelector('#keep').click(), 1`);
k = await until(async () => { const v = await keepState(p); return v?.on && v; });
check(!!k, 'the panel\'s switch keeps it');
await closePanel(p);
block = await until(async () => { const v = await readBlock(s); return v?.sites.includes('[*.]a.test') && v; });
check(!!block, `Settings lists it at once, as [*.]a.test (${JSON.stringify(block || await readBlock(s))})`);

// Typed into Settings, and removed there.
await s.eval(`(() => { const i = document.querySelector('#kept-add-input'); i.value = 'https://www.c.test/inbox';
    document.querySelector('#kept-add').click(); return 1; })()`);
block = await until(async () => { const v = await readBlock(s); return v?.sites.includes('[*.]c.test') && v; });
check(!!block, `a site typed in is kept, its subdomains too ([*.]c.test from https://www.c.test/inbox: ${JSON.stringify(block || await readBlock(s))})`);
await removeInSettings(s, '[*.]c.test');
block = await until(async () => { const v = await readBlock(s); return v && !v.sites.includes('[*.]c.test') && v; });
check(!!block, 'Remove takes it off the list');
// What isn't a site is refused, by the field and by the browser behind it: it
// stays in the field, as anything wrong does (LOAF-699).
const type = async typed => {
  await s.eval(`(() => { const i = document.querySelector('#kept-add-input'); i.value = ${JSON.stringify(typed)};
      document.querySelector('#kept-add').click(); return 1; })()`);
  const kept = await until(async () => (await readBlock(s))?.sites.find(x => x !== '[*.]a.test'), 1500);
  if (kept) { await removeInSettings(s, kept); await until(async () => !(await readBlock(s))?.sites.includes(kept)); }
  return {kept: kept || '', left: await s.eval(`document.querySelector('#kept-add-input').value`)};
};
const REFUSED = ['co.uk', 'gov.uk', 'com', '.com', '.example.com', 'a..com', '*.com'];
const KEPT = [['loafer.co.uk', '[*.]loafer.co.uk'], ['localhost', '[*.]localhost'], ['192.168.1.5', '192.168.1.5'],
              ['www.gov.uk', '[*.]www.gov.uk'], ['me.github.io', '[*.]me.github.io'],
              // A page of its own, but the sites under it are other people's.
              ['github.io', 'github.io']];
for (const typed of REFUSED) {
  const r = await type(typed);
  check(!r.kept && r.left === typed, `"${typed}" isn't kept, and stays in the field (${JSON.stringify(r)})`);
}
for (const [typed, want] of KEPT) {
  const r = await type(typed);
  check(r.kept === want && r.left === '', `"${typed}" is kept as ${want} (${JSON.stringify(r)})`);
}
await s.eval(`document.querySelector('#kept-add-input').value = '', 1`);
// Removed in Settings, the panel follows; kept again from the panel.
await removeInSettings(s, '[*.]a.test');
await until(async () => !(await readBlock(s))?.sites.includes('[*.]a.test'));
p = await openPanel(a);
k = await keepState(p);
check(k && k.shown && !k.on, `removed in Settings, the panel shows it not kept (${JSON.stringify(k)})`);
await p.eval(`document.querySelector('#keep').click(), 1`);
await until(async () => (await keepState(p))?.on);
await closePanel(p);
check(!!await until(async () => (await readBlock(s))?.sites.includes('[*.]a.test')), 'kept again from the panel');
await closeSettingsWindow(s);
check(has(await stored(a)) && has(await stored(b)), 'both sites have their cookie and local storage before the quit');
a.close(); b.close();
await quit();

console.log('   after a quit');
await launch('2');
await sidebarPage();
a = await pageOf(A); b = await pageOf(B);
check(!!a && !!b, 'both tabs come back');
const aLoad = a && await a.eval('window.atLoad'), bLoad = b && await b.eval('window.atLoad');
check(has(aLoad), `the kept site, a.test, has its cookie and local storage as its tab loads (${JSON.stringify(aLoad)})`);
check(none(bLoad), `b.test has neither, even as its restored tab first loads (${JSON.stringify(bLoad)})`);
check(none(b && await stored(b)), 'nor a moment later');

// A restart, as an update's relaunch, keeps everything.
console.log('   a restart');
await b.eval(`document.cookie = 'k=1; max-age=86400; path=/'; localStorage.setItem('k', '1'); 1`);
a.close(); b.close();
const first = child;
{
  // The Settings window's restart (its Relaunch and Restart buttons):
  // AttemptRestart, as Chromium's settings page's was, which LOAF-215 sends
  // to the window now.
  const c = await openSettingsWindow(PORT);
  c.send('Runtime.evaluate', {expression: `chrome.send('restartLoafer')`});
  await sleep(500);
  c.close();
}
const exited = await until(() => first.exitCode !== null || first.signalCode !== null, 30000);
check(exited && first.exitCode === 0, `a restart ends the first process cleanly (exit ${first.exitCode}, signal ${first.signalCode})`);
child = null;
await until(async () => (await targets()).some(t => t.type === 'page' && t.url === B), 30000);
b = await pageOf(B);
const bRestart = b && await b.eval('window.atLoad');
check(has(bRestart), `after the restart b.test keeps its cookie and local storage (${JSON.stringify(bRestart)})`);

// Switched off: nothing is cleared.
console.log('   switched off');
s = await openSettingsWindow(PORT, {group: 'privacy'});
await until(() => s.eval(`!!document.querySelector('#clear-on-quit')`));
await s.eval(`document.querySelector('#clear-on-quit-row').click(), 1`);
block = await until(async () => { const v = await readBlock(s); return v && !v.on && v; });
check(block && !block.list, `switched off, the kept sites hide (${JSON.stringify(block)})`);
await closeSettingsWindow(s);
b.close();
// The relaunched browser isn't this script's child: closed by DevTools, its
// log (the same file) checked for an unclean end.
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  br.send('Browser.close');
  const gone = await until(async () => !(await fetch(`${base}/json/version`).then(r => r.ok, () => false)), 30000);
  await sleep(1500);
  const text = fs.readFileSync(logPath, 'utf8');
  check(gone && !UNCLEAN.test(text), `the restarted browser quits cleanly (${gone ? 'gone' : 'still up'}${UNCLEAN.test(text) ? ', ' + text.match(UNCLEAN)[0] : ''})`);
}
await launch('3');
b = await pageOf(B);
const bOff = b && await b.eval('window.atLoad');
check(has(bOff), `with it off, b.test keeps everything across a quit (${JSON.stringify(bOff)})`);
b.close();
await quit();

// History keeps both, cleared or not.
try {
  const rows = execFileSync('sqlite3', [path.join(PROFILE, 'Default/History'), 'select url from urls'], {encoding: 'utf8'});
  check(rows.includes('a.test') && rows.includes('b.test'), 'history still lists both sites');
} catch {
  console.log('       (no sqlite3: history not checked)');
}

if (failures) console.log(`  (profile and logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
