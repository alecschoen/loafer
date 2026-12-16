#!/usr/bin/env node
// Platforms: linux win
// Third-party cookies on one site (LOAF-199). Loafer blocks them by default
// (ungoogled's default prefs); the site-controls panel lets one site through.
// A page on top.test embeds a frame from embed.test, which sets a cookie and
// reports what it has. Blocked: the frame keeps none, and the panel shows
// "Third-party cookies" off, with the blocked site counted. Allowed on this
// site: after a reload the frame keeps its cookie -- under top.test only;
// other.test embedding the same frame still gets none. Switched back:
// blocked again. With third-party cookies allowed everywhere (Settings >
// Privacy), no switch.
//
//   node scripts/verify-third-party-cookies.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the three https sites, mapped by the
// host resolver, on a throwaway openssl certificate). Its own browser.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const base = `http://127.0.0.1:${PORT}`;
const TOP = 'https://top.test/', OTHER = 'https://other.test/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-3pc-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// The sites. A top page embeds embed.test's frame and records what it says;
// the frame sets its cookie (SameSite=None; Secure, as a third-party cookie
// must be) and tells the page what it has.
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
                         '-days', '1', '-subj', '/CN=top.test',
                         '-addext', 'subjectAltName=DNS:top.test,DNS:other.test,DNS:embed.test'], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  res.writeHead(200, {'content-type': 'text/html'});
  if (host === 'embed.test') {
    return res.end(`<!doctype html><script>
      const had = document.cookie;
      document.cookie = 'tp=1; SameSite=None; Secure; Max-Age=3600; Path=/';
      parent.postMessage({had, now: document.cookie}, '*');
    </script>`);
  }
  res.end(`<!doctype html><title>${host}</title><p>${host}
    <script>window.frameSaid = null; addEventListener('message', e => window.frameSaid = e.data);</script>
    <iframe src="https://embed.test/frame"></iframe>`);
}).listen(SITE_PORT, '127.0.0.1');

const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
const logPath = path.join(profile, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000', '--ignore-certificate-errors',
  `--host-resolver-rules=MAP top.test 127.0.0.1:${SITE_PORT}, MAP other.test 127.0.0.1:${SITE_PORT}, MAP embed.test 127.0.0.1:${SITE_PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  TOP,
], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
process.on('exit', () => child?.kill('SIGKILL'));
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no DevTools connection to ${wsUrl}`)), 10000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
  });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
async function attach(match, ms = 8000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}

const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'), 10000);
if (!sidebar) { check(false, 'the sidebar is there'); process.exit(1); }
const pageFor = url => attach(t => t.type === 'page' && (t.url || '').startsWith(url));
// What the frame said on this load: the cookie it had, and what it has now.
async function frameSays(url) {
  const p = await pageFor(url);
  const said = p && await until(() => p.eval('window.frameSaid'), 8000);
  p?.close();
  return said || null;
}
async function load(url) {
  const p = await attach(t => t.type === 'page' && /^https:\/\/(top|other)\.test/.test(t.url || ''));
  await p.send('Page.navigate', {url});
  await sleep(300);
  await until(async () => { const q = await pageFor(url); const ok = q && await q.eval(`document.readyState === 'complete'`); q?.close(); return ok; }, 8000);
  await sleep(600);
  p.close();
}

// The panel.
const buttonOn = () => sidebar.eval(`document.querySelector('#site-controls').classList.contains('on')`);
let panel = null;
async function openPanel() {
  if (!(await buttonOn())) await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
  await until(buttonOn, 5000);
  panel = await attach(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
  if (panel) await until(() => panel.eval(`document.querySelector('#conn-text')?.textContent.length > 0`), 5000);
  await sleep(400);
  return panel;
}
async function closePanel() {
  if (await buttonOn()) await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
  await until(async () => !(await buttonOn()), 4000);
  await sleep(400);
}
const switchNow = () => panel.eval(`(() => { const b = document.querySelector('#third-party');
    return {shown: !b.hidden, on: b.getAttribute('aria-checked') === 'true', sub: document.querySelector('#third-party-sub').textContent,
            reload: !document.querySelector('#reload').hidden}; })()`);

// Blocked by default.
await sleep(1500);
let said = await frameSays(TOP);
check(said && !said.had.includes('tp=1') && !said.now.includes('tp=1'),
      `by default the embedded frame keeps no cookie: third-party cookies are blocked (${JSON.stringify(said)})`);
await openPanel();
let sw = await switchNow();
check(sw.shown && !sw.on && /Blocked: \d+ sites? on this page/.test(sw.sub),
      `the panel shows "Third-party cookies" off, the blocked site counted (${JSON.stringify(sw)})`);

// Allowed on this site.
await panel.eval(`document.querySelector('#third-party').click(), 1`);
sw = await until(async () => { const v = await switchNow(); return v.on ? v : null; }, 5000) || await switchNow();
check(sw.on && sw.sub === 'Allowed on this site' && sw.reload,
      `switched on: "Allowed on this site", and "Reload to apply" (${JSON.stringify(sw)})`);
await closePanel();
await load(TOP);
await load(TOP);
said = await frameSays(TOP);
check(said && said.had.includes('tp=1'), `after a reload the frame keeps its cookie on top.test (${JSON.stringify(said)})`);
await load(OTHER);
said = await frameSays(OTHER);
check(said && !said.had.includes('tp=1') && !said.now.includes('tp=1'),
      `only there: other.test embedding the same frame still gets none (${JSON.stringify(said)})`);

// Switched back.
await load(TOP);
await openPanel();
await panel.eval(`document.querySelector('#third-party').click(), 1`);
sw = await until(async () => { const v = await switchNow(); return !v.on ? v : null; }, 5000) || await switchNow();
check(!sw.on && sw.shown, `switched off again: blocked (${JSON.stringify(sw)})`);
await closePanel();
await load(TOP);
said = await frameSays(TOP);
check(said && !said.had.includes('tp=1'), `and reloaded, the frame has no cookie again (${JSON.stringify(said)})`);

// Settings' own choices really do what they say (LOAF-277: "Block" wrote
// Chromium's 2, kIncognitoOnly, and let them through in normal windows).
{
  const s = await openSettingsWindow(PORT, {group: 'privacy'});
  // Picked by the words on screen, not by value: the bug was the words
  // sitting on the wrong values.
  const pick = async label => {
    await s.eval(`[...document.querySelectorAll('#cookies .radio-row')].find(r => r.textContent.includes(${JSON.stringify(label)})).click(), 1`);
    await sleep(500);
  };
  await pick('Block them in private windows');
  await load(TOP);
  await load(TOP);
  said = await frameSays(TOP);
  check(said && said.had.includes('tp=1'), `"Block them in private windows": a normal window's frame keeps its cookie (${JSON.stringify(said)})`);
  await pick('Block third-party cookies');
  await load(TOP);
  said = await frameSays(TOP);
  check(said && !said.had.includes('tp=1'), `"Block third-party cookies" in Settings: the frame has no cookie in a normal window (${JSON.stringify(said)})`);
  await closeSettingsWindow(s);
}

// Allowed everywhere: no switch.
{
  const s = await openSettingsWindow(PORT, {group: 'privacy'});
  await s.eval(`chrome.settingsPrivate.setPref('profile.cookie_controls_mode', 0).then(() => 1)`);
  await closeSettingsWindow(s);
  await load(TOP);
  await openPanel();
  sw = await switchNow();
  check(!sw.shown, `with third-party cookies allowed everywhere, no switch (${JSON.stringify(sw)})`);
  await closePanel();
}

{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(child, logPath, check, 'the browser', () => br.send('Browser.close'));
}
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
