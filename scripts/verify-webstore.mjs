#!/usr/bin/env node
// Platforms: linux win
// The Chrome Web Store behind a choice (LOAF-91). Off by default: the first
// "Add to Chrome" asks, in the store's tab, how the store may be used --
// automatic updates, or updates only when asked -- and Cancel leaves it off.
// Hermetic: the store is a stand-in page on 127.0.0.1 that calls
// chrome.webstorePrivate as the real one does (--apps-gallery-url opens the
// API to it, and makes the test publisher key count as the store's), the
// install download is served from there too (--apps-gallery-download-url),
// and the store's update URL is the one baked into the test extension,
// omaha-qa.sandbox.google.com, pointed at a local https stand-in (it is made
// the store's with --apps-gallery-update-url). Every other host fails to
// resolve, and a net log of the whole run is searched for Google hosts.
//
// The block in the Settings window's Privacy (LOAF-191) is where the mode is
// switched. The install prompt asks where the extension may run, a store
// install too: "Ask on each site" is chosen and installs it held back, "On
// all sites" doesn't (LOAF-94).
//
//   node scripts/verify-webstore.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (UI DevTools, which reads and clicks the
// dialogs), <port>+2 (the store), <port>+3 (the update service) and <port>+4
// (a site hosting its own .crx). Runs its
// own browsers, several launches on two throwaway profiles:
//   1. off: begin-install asks; Cancel answers user_cancelled, and nothing is
//      downloaded or installed, and the store stays off;
//   2. "Update when I ask": the install prompt, the extension installed from
//      the store; Settings shows the mode, "not checked yet" and the note;
//      the next launch checks nothing on its own; Settings' Check for updates
//      does -- no cookies, no pings, a refused download not retried with
//      cookies -- and clears a month-old note; switching there to automatic
//      checks at once, to off stops even the extensions page's Update; and a
//      check that can't connect says so and leaves "last checked";
//   3. "Automatic updates": an open Settings page follows the dialog's
//      choice; the next launch checks at once, on its own;
//   4. switched back off: no check at launch, none when asked, the installed
//      extension kept, and begin-install asks again.
//   5. .crx links (LOAF-93): one from the store, with the store off, asks
//      first -- Cancel installs nothing and leaves no file, a choice sets the
//      mode and goes on to the install prompt -- and once it's on, just the
//      prompt; one from another site (self.test, a stand-in of its own) no
//      asking, the prompt saying it isn't from the store; one that comes by
//      both says so too, whichever sent it on (LOAF-699), while the store's
//      own file server is the store; and with ungoogled's
//      flag on "Download as regular file", a plain download.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1, STORE_PORT = PORT + 2, UPDATE_PORT = PORT + 3, SELF_PORT = PORT + 4;
const SELF_HOST = 'self.test';
const CHROMIUM = process.env.CHROMIUM_SRC || path.join(os.homedir(), 'src/chromium/src');
const CRX = fs.readFileSync(path.join(CHROMIUM, 'components/test/data/crx_file/valid_test_publisher.crx3'));
const ID = 'jlnmailbicnpnbggmhfebbomaddckncf';
const UPDATE_HOST = 'omaha-qa.sandbox.google.com';
// Where the store's downloads really come from: its update address sends
// there. Here, the other site's stand-in.
const FILES_HOST = 'clients2.googleusercontent.com';
const FILES_URL = `https://${FILES_HOST}/crx/blobs/x/ext.crx`;
const UPDATE_URL = `https://${UPDATE_HOST}/service/update2/crx`;
const STORE = `http://127.0.0.1:${STORE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-webstore-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// The CRX's own manifest: begin-install must be handed the one the download
// will turn out to have.
function crxManifest(buf) {
  const zip = buf.subarray(12 + buf.readUInt32LE(8));
  // Sizes are in the central directory (the local headers leave them to a
  // data descriptor).
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10), csize = zip.readUInt32LE(at + 20);
    const nlen = zip.readUInt16LE(at + 28), xlen = zip.readUInt16LE(at + 30), clen = zip.readUInt16LE(at + 32);
    const name = zip.subarray(at + 46, at + 46 + nlen).toString(), local = zip.readUInt32LE(at + 42);
    at += 46 + nlen + xlen + clen;
    if (name !== 'manifest.json') continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + csize);
    return (method === 8 ? zlib.inflateRawSync(data) : data).toString();
  }
  throw new Error('no manifest.json in the CRX');
}
const MANIFEST = crxManifest(CRX);

// --- The stand-ins -------------------------------------------------------
// Every request, with whether it carried cookies.
const requests = [];
const STORE_PAGE = `<!doctype html><title>Store stand-in</title><p>The Chrome Web Store, standing in.
<script>
  document.cookie = 'store_session=1; path=/';
  const lastError = () => (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : null;
  window.begin = details => new Promise(r =>
    chrome.webstorePrivate.beginInstallWithManifest3(details, result => r({result, error: lastError()})));
  window.complete = id => new Promise(r =>
    chrome.webstorePrivate.completeInstall(id, () => r({error: lastError()})));
</script>`;
http.createServer((req, res) => {
  requests.push({host: 'store', url: req.url, cookie: req.headers.cookie || ''});
  const on = {'/crx/on-to-self': `https://${SELF_HOST}/ext.crx`, '/crx/on-to-files': FILES_URL,
              '/crx/on-to-files-page': `https://${FILES_HOST}/ext.crx`}[req.url];
  if (on) {
    res.writeHead(302, {location: on});
    return res.end();
  }
  if (req.url.startsWith('/crx/')) {
    res.writeHead(200, {'content-type': 'application/x-chrome-extension'});
    return res.end(CRX);
  }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(req.url === '/' ? STORE_PAGE : '');
}).listen(STORE_PORT, '127.0.0.1');


// The update service: an update check is answered with a newer version, and
// the download of it is refused -- which upstream answers by trying again
// with the user's cookies.
// Set to make update checks fail (500), as an unreachable service would.
let refuseChecks = false;
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
                         '-days', '1', '-subj', `/CN=${UPDATE_HOST}`, '-addext', `subjectAltName=DNS:${UPDATE_HOST}`],
             {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  const url = new URL(req.url, UPDATE_URL);
  const x = url.searchParams.getAll('x');
  requests.push({host: 'update', url: req.url, cookie: req.headers.cookie || '', x,
                 kind: x.length ? 'check' : url.searchParams.has('download') ? 'download' : 'other'});
  if (x.length && refuseChecks) {
    res.writeHead(500);
    return res.end();
  }
  if (x.length) {
    res.writeHead(200, {'content-type': 'text/xml'});
    return res.end(`<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${ID}" status="ok">
    <updatecheck status="ok" codebase="${UPDATE_URL}?download=${ID}" version="0.6"/>
  </app>
</gupdate>`);
  }
  res.writeHead(403);
  res.end();
}).listen(UPDATE_PORT, '127.0.0.1');
// A site hosting an extension of its own, not the store (LOAF-93). Over
// https, as such sites are: a download over plain http waits for the user's
// Keep as an insecure one, before any of this.
https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  requests.push({host: 'self', url: req.url, cookie: req.headers.cookie || ''});
  if (req.url === '/on-to-store') {
    res.writeHead(302, {location: `${STORE}/crx/${ID}`});
    return res.end();
  }
  if (req.url === '/ext.crx' || req.url === new URL(FILES_URL).pathname) {
    res.writeHead(200, {'content-type': 'application/x-chrome-extension'});
    return res.end(CRX);
  }
  res.writeHead(200, {'content-type': 'text/html'});
  // /auto sends the file by itself, without a click (LOAF-674).
  res.end(`<!doctype html><title>Self-hosted</title><a href="/ext.crx">Install</a>${req.url === '/auto' ? '<script>location.href = "/ext.crx"</script>' : ''}`);
}).listen(SELF_PORT, '127.0.0.1');
const since = n => requests.slice(n);
const updateRequests = (from, kind) => since(from).filter(r => r.host === 'update' && (!kind || r.kind === kind));

// --- The browser ---------------------------------------------------------
let child = null, logPath = '', launchTag = '';
async function launch(profile, tag, extra = []) {
  logPath = path.join(profile, `chrome-${tag}.log`);
  launchTag = tag;
  const log = fs.openSync(logPath, 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    // Synthetic clicks over UI DevTools are behind a feature; it goes in the
    // one --enable-features (a second would replace the first).
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--disable-audio-output', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--apps-gallery-url=${STORE}`, `--apps-gallery-download-url=${STORE}/crx/%s`,
    `--apps-gallery-update-url=${UPDATE_URL}`,
    `--host-resolver-rules=MAP ${UPDATE_HOST} 127.0.0.1:${UPDATE_PORT}, MAP ${SELF_HOST} 127.0.0.1:${SELF_PORT}, MAP ${FILES_HOST} 127.0.0.1:${SELF_PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    '--ignore-certificate-errors',
    `--log-net-log=${path.join(profile, `netlog-${tag}.json`)}`,
    ...extra,
    'about:blank',
  ], {stdio: ['ignore', log, log]});
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
  WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
}
let WINDOWS = false;
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, logPath, check, launchTag, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
// Stopped by verify-sidebar.sh's time limit: the exit handler above still
// takes the browser down (LOAF-169).
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  // Never waits forever (LOAF-169): a connection that fails or doesn't open
  // in 10 s gives up, and the call using it fails by name.
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no DevTools connection to ${wsUrl}`)), 10000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error(`DevTools connection to ${wsUrl} failed`)); });
  });
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function openTab(url) {
  // Opened blank, then navigated (LOAF-488): with the URL given to
  // /json/new, the first Runtime.evaluate could reach the page while its
  // frame was still provisional, and the Dev build aborts on that
  // (MainThreadDebugger's DCHECK(!frame->IsProvisional())). Page.navigate
  // answers once the navigation has committed.
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async (expression, opts = {}) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, ...opts}))?.result?.result?.value;
  await c.send('Page.navigate', {url});
  // Until the URL's page has loaded.
  await until(() => c.eval(`location.href.startsWith(${JSON.stringify(url.replace(/\/$/, ''))}) && document.readyState === "complete"`));
  return c;
}

// A pref, as the browser holds it now (the file is written lazily).
async function pref(name) {
  const t = await openTab('chrome://prefs-internals');
  const text = await t.eval('document.body.innerText');
  t.close();
  return JSON.parse(text)?.loafer?.extensions?.[name]?.value;
}
const mode = async () => (await pref('webstore_mode')) ?? 0;
// The extensions the browser has, from chrome://extensions' own API.
// Where an installed extension may run: developerPrivate's hostAccess --
// ON_CLICK when held back (LOAF-94's "Ask on each site").
async function hostAccess(id) {
  const t = await openTab('chrome://extensions');
  const a = await t.eval(`chrome.developerPrivate.getExtensionsInfo().then(l => l.find(e => e.id === '${id}')?.permissions.runtimeHostPermissions?.hostAccess || null)`);
  t.close();
  return a;
}
async function extensions() {
  const t = await openTab('chrome://extensions');
  const list = await t.eval('chrome.developerPrivate.getExtensionsInfo().then(l => l.map(e => ({id: e.id, state: e.state, version: e.version})))');
  t.close();
  return list || [];
}
// chrome://extensions' "Update" button. Its answer waits on the whole
// update, a refused download too; the requests are what is checked.
async function updateNow() {
  const t = await openTab('chrome://extensions');
  const r = await Promise.race([
    t.eval('chrome.developerPrivate.autoUpdate().then(() => "answered", e => String(e))'),
    sleep(10000).then(() => 'still updating'),
  ]);
  t.close();
  return r;
}

// --- Settings, Privacy (LOAF-191: Loafer's Settings window) ---------------
async function openSettings() {
  const t = await openSettingsWindow(PORT, {group: 'privacy'});
  await until(() => t.eval(`!!document.querySelector('#webstore-mode-0')`), 10000);
  await sleep(1000);  // its state comes from the handler
  return t;
}
// What the block shows: the mode chosen ("0".."2"), and the texts and the
// Check button where they show.
const readSettings = t => t.eval(`(() => {
  const q = s => document.querySelector(s);
  if (!q('#webstore-mode-0')) return null;
  const shown = e => e && !e.closest('[hidden]');
  const text = s => { const e = q(s); return shown(e) ? e.textContent.trim().replace(/\\s+/g, ' ') : ''; };
  const mode = ['0', '1', '2'].find(m => q('#webstore-mode-' + m + ' .radio').classList.contains('on'));
  const button = q('#webstore-check');
  return {mode, lastCheck: text('#webstore-last-check'), result: text('#webstore-result'),
          stale: text('#webstore-stale'), check: !shown(button) ? null : button.disabled ? 'disabled' : 'enabled'};
})()`);
const chooseInSettings = (t, mode) =>
  t.eval(`document.querySelector('#webstore-mode-${mode}').click(), 1`);
const checkInSettings = t => t.eval(`document.querySelector('#webstore-check').click(), 1`);
// A time pref as Chrome stores it: microseconds since 1601, as a string.
const chromeTime = ms => String((ms + 11644473600000) * 1000);

// --- The dialogs, over UI DevTools ---------------------------------------
// A dialog is a window of its own; its buttons are MdTextButtons whose label
// carries a Text property. Returns {title texts, buttons: {label: nodeId}}
// for the first dialog whose text includes `marker`, or null.
// With |seen|, each window's first labels are added to it (for a failure's
// message).
async function dialog(marker, seen = null) {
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
  const windows = [];
  const walk = n => {
    if (n.nodeName === 'Widget') windows.push(n);
    (n.children || []).forEach(walk);
  };
  walk(doc);
  for (const w of windows) {
    const labels = [], buttons = {};
    const inner = async (n, button) => {
      const cls = attr(n, 'class');
      // The install prompt's site choice (LOAF-94) is radio buttons.
      if (cls === 'MdTextButton' || cls === 'RadioButton') button = n;
      if (cls === 'Label' || cls === 'LabelButtonLabel') {
        const t = await text(n);
        if (t) { labels.push(t); if (button && cls === 'LabelButtonLabel') buttons[t] = button.nodeId; }
      }
      for (const c of n.children || []) {
        if (c.nodeName === 'Widget') continue;
        await inner(c, button);
      }
    };
    await inner(w, null);
    if (seen) seen.push(`${attr(w, 'name') || '?'}: ${labels.slice(0, 3).join(' | ').slice(0, 120)}`);
    if (labels.some(l => l.includes(marker))) {
      const bounds = (await ws.send('DOM.getNodeBoundsInScreen', {nodeId: w.nodeId})).result?.boundsInScreen;
      return {labels, buttons, bounds, ws};
    }
  }
  ws.close();
  return null;
}
async function click(d, label) {
  const nodeId = d.buttons[label];
  if (!nodeId) return false;
  // A dialog's own OK and Cancel ignore clicks that come too soon after it
  // shows (InputEventActivationProtector), as a person's would not.
  await sleep(1000);
  const b = (await d.ws.send('DOM.getNodeBoundsInScreen', {nodeId})).result.boundsInScreen;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await d.ws.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: Math.round(b.width / 2), y: Math.round(b.height / 2), button: 'left', wheelDirection: 'none'}});
  }
  d.ws.close();
  return true;
}
const CONSENT = 'Install extensions from the Chrome Web Store?';
// Every window's first labels, for a failure's message.
async function widgetLabels() {
  const seen = [];
  try { const d = await dialog('\u0000never', seen); d?.ws.close(); } catch (e) { seen.push(`threw ${String(e).slice(0, 60)}`); }
  return seen;
}

// An "Add to Chrome" on the stand-in store: begin-install, which now asks
// first when the store is off. Returns the tab; the call's answer lands in
// window.__begin.
async function addToChrome() {
  const store = await openTab(`${STORE}/`);
  await store.eval(`window.__begin = null;
    begin({id: '${ID}', manifest: ${JSON.stringify(MANIFEST)}}).then(r => window.__begin = r); 1`,
                   {userGesture: true, awaitPromise: false});
  return store;
}
const beginAnswer = store => until(() => store.eval('window.__begin'), 15000);

// The store's install prompt ("Add ...?") and then completeInstall, as the
// store does once begin-install answers.
// The prompt comes after begin-install has parsed the manifest in a utility
// process of its own, and each look for it walks every window's views over
// UI DevTools, one request a label, through the VM's forwarded port: a look
// that starts before the prompt exists can take seconds, so a fixed 10 s
// found none once in a full Windows run (release 1.0.1) while it passed
// alone. Looked for until it shows or begin-install answers without it (a
// refusal or an error), 45 s at most; if it never shows, the windows that
// were there and how long each look took say why.
async function acceptInstall(store) {
  const t0 = Date.now(), looks = [];
  let prompt = null;
  while (Date.now() - t0 < 45000) {
    const t = Date.now();
    try { prompt = await dialog('Add extension'); } catch (e) { looks.push(`threw ${String(e).slice(0, 60)}`); }
    looks.push(Date.now() - t);
    if (prompt) break;
    if (await store.eval('window.__begin')) break;
    await sleep(200);
  }
  let why = '';
  if (!prompt) {
    const begun = await store.eval('window.__begin');
    why = `; begin-install: ${JSON.stringify(begun)}; looks (ms): ${looks.join(' ')}; windows: ${JSON.stringify(await widgetLabels())}`;
  }
  check(!!prompt, `then the install prompt of its own (${prompt ? JSON.stringify(prompt.labels.slice(0, 2)) + `, after ${Date.now() - t0} ms, looks ${looks.join(' ')}` : 'none' + why})`);
  if (prompt) await click(prompt, 'Add extension');
  const begun = await beginAnswer(store);
  check(begun && begun.result === '' && !begun.error, `begin-install answers success (${JSON.stringify(begun)})`);
  const done = await store.eval(`complete('${ID}')`);
  check(done && !done.error, `completeInstall downloads and installs it (${JSON.stringify(done)})`);
}

// Update-service requests after `from` that carried cookies.
const cookied = from => since(from).filter(r => r.host === 'update' && r.cookie);
// Cookies the stand-ins could be sent: the store's own (set by its page) and
// one for the update host, as a signed-in Google account would have.
async function seedCookies() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await b.send('Storage.setCookies', {cookies: [
    {name: 'SID', value: 'signed-in', domain: UPDATE_HOST, path: '/', secure: true},
    {name: 'SID', value: 'signed-in', domain: '127.0.0.1', path: '/'},
  ]});
  b.close();
}

// ==========================================================================
const A = fs.mkdtempSync(path.join(TMP, 'a-')), B = fs.mkdtempSync(path.join(TMP, 'b-'));

console.log('   off: the first "Add to Chrome" asks');
await launch(A, '1');
await seedCookies();
let n = requests.length;
let store = await addToChrome();
let d = await until(() => dialog(CONSENT), 10000);
check(!!d, `begin-install asks how the store may be used (${d ? d.labels[0] : 'no dialog'})`);
check(d && ['Automatic updates', 'Update when I ask', 'Cancel'].every(l => d.buttons[l]),
      `with Automatic updates, Update when I ask and Cancel (${d ? Object.keys(d.buttons).join(', ') : '-'})`);
// Tab-modal, over the store's page: inside the 1600x1000 window.
check(d && d.bounds && d.bounds.x > 0 && d.bounds.y >= 0 && d.bounds.x + d.bounds.width < 1600 && d.bounds.y + d.bounds.height < 1000,
      `it sits inside the window (${JSON.stringify(d?.bounds)})`);
if (d) await click(d, 'Cancel');
let begun = await beginAnswer(store);
check(begun && begun.result === 'user_cancelled', `Cancel answers user_cancelled (${JSON.stringify(begun)})`);
await sleep(1000);
check(since(n).every(r => r.host === 'store' && !r.url.startsWith('/crx/')),
      `and nothing is downloaded or checked (${JSON.stringify(since(n).map(r => r.host + r.url.slice(0, 40)))})`);
check(await mode() === 0, 'the store stays off');
check(!(await extensions()).some(e => e.id === ID), 'nothing is installed');
store.close();

console.log('   "Update when I ask"');
n = requests.length;
store = await addToChrome();
d = await until(() => dialog(CONSENT), 10000);
check(!!d, 'the next "Add to Chrome" asks again');
if (d) await click(d, 'Update when I ask');
await acceptInstall(store);
let ext = await until(async () => (await extensions()).find(e => e.id === ID), 10000);
check(ext && ext.state === 'ENABLED', `the extension is installed and on (${JSON.stringify(ext)})`);
check(await mode() === 2, 'the store is on, updates when asked');
const downloads = since(n).filter(r => r.host === 'store' && r.url.startsWith(`/crx/${ID}`));
// It keeps the store's cookies: the download manager fetches as a
// navigation, which must carry them, straight from the store's page.
check(downloads.length === 1, `downloaded once, from the store (${JSON.stringify(downloads.map(r => r.url))})`);
check(updateRequests(n).length === 0, 'installing checks for no updates');
store.close();
let settings = await openSettings();
let seen = await readSettings(settings);
check(seen && seen.mode === '2' && seen.check === 'enabled',
      `Settings shows "Update when I ask", with Check for updates (${JSON.stringify(seen)})`);
check(seen && /not checked for updates yet/i.test(seen.lastCheck) && /haven't been checked for updates yet/.test(seen.stale),
      'with "not checked yet", and the note that says so');
settings.close();
await quit();

// A month without a check, as if the last one was 31 days ago.
{
  const file = path.join(A, 'Default/Preferences');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  p.loafer.extensions.last_update_check = chromeTime(Date.now() - 31 * 24 * 3600 * 1000);
  fs.writeFileSync(file, JSON.stringify(p));
}

await launch(A, '2');
n = requests.length;
await sleep(8000);
check(updateRequests(n).length === 0, `a launch checks for nothing on its own (${updateRequests(n).length} requests)`);
await seedCookies();
settings = await openSettings();
seen = await readSettings(settings);
check(seen && /31 days ago/.test(seen.lastCheck) && /haven't been checked for updates in 31 days/.test(seen.stale),
      `a month on, Settings says when, and warns (${JSON.stringify(seen)})`);
await checkInSettings(settings);
const checks = await until(() => updateRequests(n, 'check').length && updateRequests(n, 'download').length ? updateRequests(n) : null, 15000);
check(!!checks && updateRequests(n, 'check').length === 1,
      `Settings' Check for updates does check (${JSON.stringify(updateRequests(n).map(r => r.kind))})`);
seen = await until(async () => { const v = await readSettings(settings); return v && v.check === 'enabled' && /today/.test(v.lastCheck) ? v : null; }, 10000);
check(seen && !seen.stale && !seen.result, `and then says "today", with the note gone (${JSON.stringify(seen || await readSettings(settings))})`);
const x = decodeURIComponent((updateRequests(n, 'check')[0]?.x || []).join('&'));
check(x.includes(`id=${ID}`) && !/ping=/.test(x), `for the store extension, with no ping (x=${x})`);
await sleep(3000);
check(updateRequests(n, 'download').length === 1,
      `a refused download of the update is not tried again with cookies (${updateRequests(n, 'download').length} tries)`);
check(cookied(n).length === 0, `no request to the update service carries cookies (${JSON.stringify(cookied(n))})`);

// Automatic, chosen in Settings: a check at once, not hours later.
n = requests.length;
await chooseInSettings(settings, 1);
check(await until(async () => await mode() === 1, 5000), 'choosing Automatic updates in Settings sets it');
check(!!await until(() => updateRequests(n, 'check').length, 15000), 'and checks at once, without a relaunch');
// Off, chosen in Settings: not even the extensions page's Update.
await chooseInSettings(settings, 0);
check(await until(async () => await mode() === 0, 5000), 'choosing Off in Settings sets it');
seen = await readSettings(settings);
check(seen && seen.check === null && !seen.lastCheck, `and hides the last check and the button (${JSON.stringify(seen)})`);
await sleep(3000);
n = requests.length;
await updateNow();
await sleep(3000);
check(updateRequests(n).length === 0, `then the extensions page's Update sends nothing (${updateRequests(n).length} requests)`);
ext = (await extensions()).find(e => e.id === ID);
check(ext && ext.state === 'ENABLED', 'and the extension stays, and on');
// A check that can't connect says so, and "last checked" stays.
await chooseInSettings(settings, 2);
await until(async () => await mode() === 2, 5000);
refuseChecks = true;
const lastBefore = await pref('last_update_check');
n = requests.length;
await checkInSettings(settings);
seen = await until(async () => { const v = await readSettings(settings); return v && v.result ? v : null; }, 40000);
check(seen && /couldn't reach the chrome web store/i.test(seen.result) && seen.check === 'enabled',
      `a check that can't connect says it couldn't reach the store (${JSON.stringify(seen)})`);
check(updateRequests(n, 'check').length >= 1 && await pref('last_update_check') === lastBefore,
      `and doesn't count as checked (${updateRequests(n, 'check').length} refused)`);
refuseChecks = false;
settings.close();
await quit();

console.log('   "Automatic updates"');
await launch(B, '1');
settings = await openSettings();
seen = await readSettings(settings);
check(seen && seen.mode === '0' && seen.check === null, `Settings shows Off to begin with (${JSON.stringify(seen)})`);
store = await addToChrome();
d = await until(() => dialog(CONSENT), 10000);
if (d) await click(d, 'Automatic updates');
await acceptInstall(store);
check(await mode() === 1, 'the store is on, with automatic updates');
seen = await until(async () => { const v = await readSettings(settings); return v && v.mode === '1' ? v : null; }, 5000);
check(seen && seen.check === null && seen.lastCheck,
      `an open Settings page follows the dialog's choice, without a reload (${JSON.stringify(seen || await readSettings(settings))})`);
settings.close();
store.close();
await quit();
n = requests.length;
await launch(B, '2');
await seedCookies();
const auto = await until(() => updateRequests(n, 'check').length, 15000);
check(!!auto, 'the next launch checks for updates on its own');
const xa = decodeURIComponent((updateRequests(n, 'check')[0]?.x || []).join('&'));
check(!/ping=/.test(xa) && cookied(n).length === 0, `with no ping and no cookies (x=${xa})`);
await quit();

console.log('   switched back off');
const prefsFile = path.join(B, 'Default/Preferences');
const prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
prefs.loafer.extensions.webstore_mode = 0;
fs.writeFileSync(prefsFile, JSON.stringify(prefs));
n = requests.length;
await launch(B, '3');
await sleep(6000);
check(updateRequests(n).length === 0, 'a launch checks for nothing');
await updateNow();
await sleep(4000);
check(updateRequests(n).length === 0, `nor does the Update button (${updateRequests(n).length} requests)`);
ext = (await extensions()).find(e => e.id === ID);
check(ext && ext.state === 'ENABLED', 'the extension installed from the store is kept, and on');
store = await addToChrome();
d = await until(() => dialog(CONSENT), 10000);
check(!!d, 'and "Add to Chrome" asks again');
if (d) await click(d, 'Cancel');
begun = await beginAnswer(store);
check(begun && begun.result === 'user_cancelled', `Cancel still answers user_cancelled (${JSON.stringify(begun)})`);
store.close();
await quit();

console.log('   .crx links (LOAF-93)');
// Profiles whose downloads land in a folder of their own, not ~/Downloads.
// |webstoreMode| seeds the store's mode (0 off, 1 automatic, 2 on request).
// In the win11 VM (LOAF-473) the folder is the profile's own there: a path of
// this host's means nothing to Windows, and while Loafer runs the profile is
// the VM's, so it's listed there.
const VM = WINDOWS ? await import('./win/vm-ssh.mjs') : null;
function crxProfile(name, webstoreMode = 0) {
  const dir = fs.mkdtempSync(path.join(TMP, `${name}-`));
  fs.mkdirSync(path.join(dir, 'Default'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'dl'));
  fs.writeFileSync(path.join(dir, 'Default/Preferences'), JSON.stringify({
    download: {default_directory: VM ? `${VM.vmProfile(dir)}\\dl` : path.join(dir, 'dl'),
               prompt_for_download: false, directory_upgrade: true},
    loafer: {extensions: {webstore_mode: webstoreMode}}}));
  return dir;
}
const dlFiles = dir => (VM
  ? (VM.ssh(`if exist ${VM.vmProfile(dir)}\\dl dir /b ${VM.vmProfile(dir)}\\dl`).stdout || '').split(/\r?\n/).filter(Boolean)
  : fs.readdirSync(path.join(dir, 'dl'))).filter(f => !f.endsWith('.crdownload'));
// Opens a .crx link from a page of its site, as a click would.
async function openCrx(page, href) {
  const t = await openTab(page);
  await t.eval(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(href)};
      document.body.appendChild(a); a.click(); return 1; })()`, {userGesture: true});
  return t;
}
const NOT_STORE = 'Not from the Chrome Web Store';

const C = crxProfile('c');
await launch(C, '1');
n = requests.length;
let tab = await openCrx(`${STORE}/`, `${STORE}/crx/${ID}`);
d = await until(() => dialog(CONSENT), 15000);
check(!!d, `a .crx link from the store, with the store off, asks first (${d ? d.labels[0] : 'no dialog'})`);
check(since(n).every(r => r.host === 'store') && updateRequests(n).length === 0, 'asking reaches nothing beyond the store page');
if (d) await click(d, 'Cancel');
await sleep(2500);
check(!(await extensions()).some(e => e.id === ID), 'Cancel installs nothing');
check(dlFiles(C).length === 0, `and leaves no file behind (${dlFiles(C).join(', ') || 'none'})`);
check(await mode() === 0, 'and the store stays off');
tab.close();

tab = await openCrx(`${STORE}/`, `${STORE}/crx/${ID}`);
d = await until(() => dialog(CONSENT), 15000);
if (d) await click(d, 'Update when I ask');
let prompt = await until(() => dialog('Add extension'), 15000);
check(!!prompt, `a choice goes on to the install prompt (${prompt ? JSON.stringify(prompt.labels.slice(0, 2)) : 'none'})`);
check(prompt && !prompt.labels.some(l => l.includes(NOT_STORE)), 'which says nothing about the source: it is the store');
check(prompt && ['Where may it run?', 'Ask on each site', 'On all sites'].every(l => prompt.labels.includes(l)),
      `it asks where the extension may run, a store install too (LOAF-94) (${JSON.stringify(prompt?.labels.filter(l => /run|site/i.test(l)))})`);
check(await mode() === 2, 'the choice set the store to "Update when I ask"');
if (prompt) await click(prompt, 'Add extension');
ext = await until(async () => (await extensions()).find(e => e.id === ID), 15000);
check(ext && ext.state === 'ENABLED', `and it installs (${JSON.stringify(ext)})`);
{
  const access = await hostAccess(ID);
  check(access === 'ON_CLICK', `with "Ask on each site", as the prompt had it chosen: its site access held back (${access})`);
}
tab.close();
await quit();

// With the store on from the start (a profile of its own, so the extension
// isn't there yet): no asking, the prompt alone.
const C2 = crxProfile('c2', 2);
await launch(C2, '1');
tab = await openCrx(`${STORE}/`, `${STORE}/crx/${ID}`);
prompt = await until(() => dialog('Add extension'), 15000);
// UI DevTools takes one client at a time: let go of the prompt's before
// asking anything else, and find it again to click.
if (prompt) prompt.ws.close();
check(prompt && !(await dialog(CONSENT)), 'with the store on, a store .crx goes straight to the install prompt');
prompt = await dialog('Add extension');
if (prompt) await click(prompt, 'On all sites');
prompt = await dialog('Add extension');
if (prompt) await click(prompt, 'Add extension');
ext = await until(async () => (await extensions()).find(e => e.id === ID), 15000);
check(!!ext, 'and installs');
check(await mode() === 2, 'the store stays as it was');
{
  const access = await hostAccess(ID);
  check(access && access !== 'ON_CLICK', `with "On all sites" chosen in the prompt, its access isn't held back (${access})`);
}
tab.close();
await quit();

// Another site's .crx: not Google, so no asking; the prompt says where it's from.
const D = crxProfile('d');
await launch(D, '1');
n = requests.length;
tab = await openCrx(`https://${SELF_HOST}/`, `https://${SELF_HOST}/ext.crx`);
prompt = await until(() => dialog('Add extension'), 15000);
check(!!prompt, `a .crx from another site gets the install prompt (${prompt ? JSON.stringify(prompt.labels.slice(0, 2)) : 'none'}), not "can't be added from this website"`);
check(prompt && prompt.labels.some(l => l.includes(NOT_STORE)),
      `the prompt says it isn't from the store (${prompt ? JSON.stringify(prompt.labels.filter(l => l.length > 30)) : '-'})`);
if (prompt) prompt.ws.close();  // one UI DevTools client at a time
// Its place, over the page just below its top (2026-09-30), is
// checked by hand: headless moves a dialog back onto the display, and UI
// DevTools gives a dialog window's bounds in its own coordinates.
check(!(await dialog(CONSENT)), 'with no question about the store');
prompt = await dialog('Add extension');
if (prompt) await click(prompt, 'Cancel');
await sleep(2000);
check(!(await extensions()).some(e => e.id === ID), "the prompt's Cancel installs nothing");
tab.close();
tab = await openCrx(`https://${SELF_HOST}/`, `https://${SELF_HOST}/ext.crx`);
prompt = await until(() => dialog('Add extension'), 15000);
if (prompt) await click(prompt, 'Add extension');
ext = await until(async () => (await extensions()).find(e => e.id === ID), 15000);
check(ext && ext.state === 'ENABLED', `Add extension installs it (${JSON.stringify(ext)})`);
check(await mode() === 0, 'and the store stays off');
check(since(n).every(r => r.host === 'self'), `nothing but the site was reached (${JSON.stringify([...new Set(since(n).map(r => r.host))])})`);
tab.close();
await quit();

// A page that sends the file by itself, no one having clicked (LOAF-674): no
// prompt over whatever is on screen, just a file in the downloads. Opened
// from there, the prompt; Cancel leaves the file where it is.
const F = crxProfile('f');
await launch(F, '1');
tab = await openTab(`https://${SELF_HOST}/auto`);
{
  const byItself = await until(() => dialog('Add extension'), 6000);
  check(!byItself, `a .crx a page sends by itself brings no prompt (${byItself ? JSON.stringify(byItself.labels.slice(0, 2)) : 'none'})`);
  if (byItself) await click(byItself, 'Cancel');
  const side = await (async () => {
    const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.url.startsWith('chrome://loafer-sidebar')));
    const c = cdp(t.webSocketDebuggerUrl); await c.ready;
    c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}))?.result?.result?.value;
    return c;
  })();
  await side.eval(`document.querySelector('#downloads').click(), 1`);
  const row = () => side.eval(`(() => { const r = document.querySelector('#dl-list .dl'); return r && {name: r.querySelector('.dl-name').textContent, status: r.querySelector('.dl-status').textContent,
      acts: [...r.querySelectorAll('.dl-acts button')].map(b => b.title || b.textContent)}; })()`);
  let r = await until(row, 6000);
  console.log(`   (in the downloads: ${JSON.stringify(r)})`);
  if (r?.acts.includes('Keep')) {
    await side.eval(`[...document.querySelectorAll('#dl-list .dl .dl-acts button')].find(b => b.textContent === 'Keep').click(), 1`);
    await sleep(1500);
    check(!(await dialog('Add extension')), 'kept, it still asks nothing');
  }
  const kept = await until(() => dlFiles(F).length === 1 && dlFiles(F), 6000);
  check(!!kept && kept[0].endsWith('.crx') && !(await extensions()).some(e => e.id === ID), `it's a file in the downloads, not installed (${kept ? kept[0] : 'no file'})`);
  const openIt = () => side.eval(`document.querySelector('#dl-list .dl')?.click(), 1`);
  await until(async () => (await row())?.acts.includes('Show in folder'));
  await openIt();
  prompt = await until(() => dialog('Add extension'), 15000);
  check(!!prompt && prompt.labels.some(l => l.includes(NOT_STORE)), `opened from there, the install prompt comes (${prompt ? JSON.stringify(prompt.labels.slice(0, 2)) : 'none'})`);
  if (prompt) await click(prompt, 'Cancel');
  await sleep(1500);
  check(dlFiles(F).length === 1 && !(await extensions()).some(e => e.id === ID), 'Cancel installs nothing and leaves the file');
  await openIt();
  prompt = await until(() => dialog('Add extension'), 15000);
  if (prompt) await click(prompt, 'Add extension');
  ext = await until(async () => (await extensions()).find(e => e.id === ID), 15000);
  check(ext && ext.state === 'ENABLED' && dlFiles(F).length === 1, `Add extension installs it, the file still there (${JSON.stringify(ext)}, ${dlFiles(F).join(', ') || 'no file'})`);
  side.close();
}
tab.close();
await quit();

// One that is sent on, on its way (LOAF-699): the store's only if every
// address was.
const G = crxProfile('g', 2);
await launch(G, '1');
for (const [what, page, href, store] of [
  ["the store's address, sent on to another site", `${STORE}/`, `${STORE}/crx/on-to-self`, false],
  ["another site's, sent on to the store", `https://${SELF_HOST}/`, `https://${SELF_HOST}/on-to-store`, false],
  ["the store's, sent on to where its files are", `${STORE}/`, `${STORE}/crx/on-to-files`, true],
  ["the store's, sent on to something else there", `${STORE}/`, `${STORE}/crx/on-to-files-page`, false]]) {
  tab = await openCrx(page, href);
  prompt = await until(() => dialog('Add extension'), 15000);
  check(prompt && prompt.labels.some(l => l.includes(NOT_STORE)) !== store,
        `${what}: the prompt ${store ? "doesn't say" : 'says'} it isn't from the store (${prompt ? JSON.stringify(prompt.labels.filter(l => l.length > 30)) : 'no prompt'})`);
  if (prompt) await click(prompt, 'Cancel');
  await sleep(1500);
  tab.close();
}
await quit();

// ungoogled's flag, set on purpose: a plain download.
const E = crxProfile('e');
await launch(E, '1', ['--extension-mime-request-handling=download-as-regular-file']);
tab = await openCrx(`https://${SELF_HOST}/`, `https://${SELF_HOST}/ext.crx`);
const file = await until(() => dlFiles(E).length && dlFiles(E), 15000);
await sleep(2000);
check(file && file.some(f => f.endsWith('.crx')) && !(await dialog('Add extension')) && !(await dialog(CONSENT)),
      `with the flag on "Download as regular file", the .crx is just downloaded (${file ? file.join(', ') : 'nothing'})`);
check(!(await extensions()).some(e => e.id === ID), 'and not installed');
tab.close();
await quit();

// What reached for Google, launch by launch: every other host was made
// unresolvable, so any request shows in the net logs as an attempt. The
// stand-ins under Google's names are left out. With the store on, extension update
// checks are what it allows -- this machine's own external extensions
// (/usr/share/chromium/extensions, say) are checked too; with it off
// throughout (b/3), nothing at all.
const google = /^https?:\/\/[a-z0-9.-]*(?:google|gstatic|gvt1|youtube|doubleclick)[a-z0-9.-]*(?::\d+)?\//;
const reached = {};
for (const p of [A, B, C, C2, D, E, F, G]) {
  for (const f of fs.readdirSync(p).filter(f => f.startsWith('netlog-'))) {
    const tag = `${path.basename(p)[0]}/${f.slice(7, -5)}`;
    const log = fs.readFileSync(path.join(p, f), 'utf8');
    for (const m of log.matchAll(/"url":"([^"]+)"/g)) {
      if (google.test(m[1]) && ![UPDATE_HOST, FILES_HOST].includes(new URL(m[1]).host)) (reached[tag] ||= new Set()).add(m[1]);
    }
  }
}
const summary = Object.entries(reached).map(([tag, urls]) => `${tag}: ${[...urls].map(u => u.split('?')[0]).join(', ')}`).join('; ') || 'none';
check(!reached['b/3'], `a launch with the store off reaches for no Google host (${[...(reached['b/3'] || [])].join(', ') || 'none'})`);
const other = Object.values(reached).flatMap(u => [...u]).filter(u => new URL(u).pathname !== '/service/update2/crx');
check(other.length === 0, `with it on, nothing but extension update checks (${summary})`);
const external = [...new Set(Object.values(reached).flatMap(u => [...u]).map(u => /installedby%3Dexternal/.test(u) && decodeURIComponent(u).match(/id=([a-p]{32})/)?.[1]).filter(Boolean))];
if (external.length) console.log(`       (this machine's external extensions, checked with the store on: ${external.join(', ')})`);

// Kept on a failure, with the browsers' logs and net logs.
if (failures) console.log(`  (profiles, logs and net logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
