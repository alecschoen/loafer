#!/usr/bin/env node
// Platforms: linux win
// loafer:// pages that don't open in a tab, and loafer://newtab as Loafer's
// empty tab (LOAF-302).
//
// Six of Chromium's sign-in pages crashed the whole browser when opened in
// a tab (a chrome.send nothing answers is fatal); they go first, and the
// browser must still be there after each. sync-confirmation, removed in
// Chromium 159 and so off Loafer's list (LOAF-569), only has to leave it
// there: were the page to come back unblocked, the browser would go. Then the dead and Google-only
// pages and Loafer's own top-chrome pieces: in a tab, each gets the
// "blocked by Loafer" page (ERR_BLOCKED_BY_CLIENT) -- typed as loafer:// or
// chrome://, in a new tab or the current one. Where they belong they still
// load: the sidebar is whole. loafer://newtab, and a new tab an extension
// opens with tabs.create({}), are about:blank; an extension's own new tab
// page still wins. A first launch opens no ungoogled welcome page.
//
//   node scripts/verify-blocked-pages.mjs <chrome binary> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-blocked-'));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

const CRASHERS = ['history-sync-optin', 'managed-user-profile-notice', 'profile-customization',
                  'signin-dice-web-intercept.top-chrome', 'signout-confirmation'];
// Crashers Chromium has since removed: no page at all now, so nothing for the
// block to answer -- Chromium's own "can't be reached", the browser still
// there. sync-confirmation went in 159 (its WebUI and resources are gone).
const GONE = ['sync-confirmation'];
const DEAD = ['batch-upload', 'browser-switch', 'default-browser-modal', 'extensions-zero-state', 'feedback',
              'intro', 'signin-email-confirmation', 'terms', 'ungoogled-first-run'];
const OWN = ['loafer-commandbar.top-chrome', 'loafer-settings.top-chrome', 'loafer-sidebar.top-chrome',
             'loafer-sitecontrols.top-chrome'];

// Two test extensions: one opens a tab with tabs.create({}); one sets its
// own new tab page, which must still win.
function extension(name, files) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir);
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body);
  return dir;
}
const OPENER = extension('opener', {
  'manifest.json': JSON.stringify({manifest_version: 3, name: 'Opener', version: '1',
                                   background: {service_worker: 'sw.js'}, permissions: ['tabs']}),
  'sw.js': 'self.openBlank = () => chrome.tabs.create({}).then(t => t.id);',
});

const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
const log = path.join(TMP, 'chrome.log');
let child = null;
async function launch(extensions) {
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,820',
    '--host-resolver-rules=MAP * ~NOTFOUND', `--load-extension=${extensions.join(',')}`,
    '--disable-extensions-except=' + extensions.join(','),
  ], {stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')]});
  return until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
const alive = () => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({}), 20000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const browser = async () => { const c = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await c.ready; return c; };
async function openTab(url) {
  const b = await browser();
  const id = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  return id;
}
// What a tab shows: its committed URL and, on an error page, the error code.
// With want, it waits for that address: a new tab is complete on its first
// about:blank before the navigation commits, and was read there once.
async function look(id, want) {
  const t = await until(async () => (await targets()).find(x => x.id === id));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  const at = want ? ` && location.href === ${JSON.stringify(want)}` : '';
  const got = await until(() => c.eval(`document.readyState === 'complete'${at} ? {url: location.href, text: document.body ? document.body.innerText : ''} : null`), 8000);
  c.close();
  return got;
}
const blocked = got => !!got && got.url.startsWith('chrome-error://') && /ERR_BLOCKED_BY_CLIENT/.test(got.text);

if (!await launch([OPENER])) { console.log('  FAIL the browser never came up'); process.exit(1); }
await sleep(1500);

console.log('>> 1. the pages that crashed the browser: blocked in a tab, the browser still there');
for (const host of CRASHERS) {
  const id = await openTab(`chrome://${host}/`);
  await sleep(1200);
  const up = await alive();
  check(up, `chrome://${host}: the browser is still running`);
  if (!up) { console.log(fs.readFileSync(log, 'utf8').split('\n').filter(l => /FATAL|NOTREACHED/.test(l)).slice(0, 3).join('\n')); process.exit(1); }
  const got = await look(id);
  check(blocked(got), `chrome://${host}: "blocked" (${got ? got.url + ' ' + got.text.replace(/\s+/g, ' ').slice(0, 50) : 'no tab'})`);
}
for (const host of GONE) {
  const id = await openTab(`chrome://${host}/`);
  await sleep(1200);
  const up = await alive();
  check(up, `chrome://${host}: the browser is still running`);
  if (!up) { console.log(fs.readFileSync(log, 'utf8').split('\n').filter(l => /FATAL|NOTREACHED/.test(l)).slice(0, 3).join('\n')); process.exit(1); }
  const got = await look(id);
  check(!!got && got.url.startsWith('chrome-error://'),
        `chrome://${host}: no page since Chromium removed it, an error page (${got ? got.url + ' ' + got.text.replace(/\s+/g, ' ').slice(0, 50) : 'no tab'})`);
}

console.log('>> 2. dead pages and Loafer\'s own pieces: blocked in a tab');
for (const host of [...DEAD, ...OWN]) {
  const got = await look(await openTab(`chrome://${host}/`));
  check(blocked(got), `chrome://${host}: "blocked" (${got ? got.url : 'no tab'})`);
}
// Typed as loafer://, and in the tab already open.
{
  const got = await look(await openTab('loafer://history-sync-optin/'));
  check(blocked(got) && await alive(), `loafer://history-sync-optin: "blocked" too (${got ? got.url : 'no tab'})`);
  const id = await openTab('about:blank');
  const t = await until(async () => (await targets()).find(x => x.id === id));
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  await c.send('Page.navigate', {url: 'chrome://signout-confirmation/'});
  await sleep(1500);
  c.close();
  const now = await look(id);
  check(blocked(now) && await alive(), `a tab already open, sent to chrome://signout-confirmation: "blocked" (${now ? now.url : '?'})`);
}

console.log('>> 3. where they belong, they still load');
{
  const sb = (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar.top-chrome'));
  let whole = false;
  if (sb) {
    const c = cdp(sb.webSocketDebuggerUrl); await c.ready;
    whole = await until(() => c.eval(`document.body && document.body.innerText.length > 5`), 5000);
    c.close();
  }
  check(!!whole, 'the sidebar (loafer-sidebar.top-chrome) is there and whole');
  const ok = await look(await openTab('chrome://version/'), 'chrome://version/');
  check(!!ok && ok.url === 'chrome://version/', `a page not on the list opens as before (${ok ? ok.url : '?'})`);
}

console.log('>> 4. loafer://newtab is Loafer\'s empty tab');
for (const url of ['chrome://newtab/', 'loafer://newtab/', 'chrome://new-tab-page/', 'chrome://new-tab-page-third-party/']) {
  const got = await look(await openTab(url));
  check(!!got && got.url === 'about:blank', `${url}: about:blank (${got ? got.url : 'no tab'})`);
}
{
  const sw = await until(async () => (await targets()).find(t => t.type === 'service_worker' && /sw\.js$/.test(t.url)), 10000);
  check(!!sw, 'the test extension\'s worker is running');
  if (sw) {
    const before = new Set((await targets()).filter(t => t.type === 'page').map(t => t.id));
    const c = cdp(sw.webSocketDebuggerUrl); await c.ready;
    await c.eval('self.openBlank()');
    c.close();
    const fresh = await until(async () => (await targets()).find(t => t.type === 'page' && !before.has(t.id)), 8000);
    const got = fresh && await look(fresh.id);
    check(!!got && got.url === 'about:blank', `an extension's tabs.create({}): about:blank (${got ? got.url : 'no tab'})`);
  }
}

console.log('>> 5. an extension\'s own new tab page still wins');
{
  const b = await browser();
  await quitCleanly(child, log, check, 'first run', () => b.send('Browser.close'));
  const NTP = extension('ntp', {
    'manifest.json': JSON.stringify({manifest_version: 3, name: 'My new tab', version: '1',
                                     chrome_url_overrides: {newtab: 'ntp.html'}}),
    'ntp.html': '<!doctype html><title>Mine</title><p>my new tab',
  });
  if (!await launch([OPENER, NTP])) { console.log('  FAIL the browser never came up again'); process.exit(1); }
  await sleep(1500);
  const got = await look(await openTab('chrome://newtab/'));
  check(!!got && got.url.startsWith('chrome-extension://') && /my new tab/.test(got.text),
        `chrome://newtab with a new tab page extension: the extension's page (${got ? got.url : 'no tab'})`);
  const b2 = await browser();
  await quitCleanly(child, log, check, 'second run', () => b2.send('Browser.close'));
  child = null;
}

console.log('>> 6. a first launch opens no ungoogled welcome page');
{
  const fresh = path.join(TMP, 'fresh');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${fresh}`, `--remote-debugging-port=${PORT}`,
    '--no-default-browser-check', '--window-size=1280,820', '--host-resolver-rules=MAP * ~NOTFOUND',
  ], {stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')]});
  await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  await sleep(4000);
  const pages = (await targets()).filter(t => t.type === 'page').map(t => t.url);
  check(!pages.some(u => /ungoogled-first-run/.test(u)), `no welcome tab on a first launch (${pages.join(', ') || 'no page tabs'})`);
  const b3 = await browser();
  await quitCleanly(child, log, check, 'first launch', () => b3.send('Browser.close'));
  child = null;
}

console.log(failures ? `\n${failures} blocked-page check(s) FAILED` : '\nall blocked-page checks passed');
process.exit(failures ? 1 : 0);
