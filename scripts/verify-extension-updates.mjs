#!/usr/bin/env node
// Platforms: linux win
// Timeout: 600
// Extension updates beyond the store's modes (LOAF-675): what the Chrome Web
// Store marks as malware goes off, and an extension from elsewhere updates
// from its own site whatever the store's mode is, without anything going to
// Google; and what Loafer says of both, in Settings and in the message when
// one goes off. verify-webstore.mjs has the modes themselves.
// Hermetic, as that one: the store is a stand-in that hands out the test
// extension, its update service is omaha-qa.sandbox.google.com (the address
// in that extension) pointed at a local https server, the other site is
// self.test, with extensions this script makes and signs itself, and
// plain.test is the same over http. Every other host fails to resolve, and
// the net logs are searched for Google hosts.
//
//   node scripts/verify-extension-updates.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (UI DevTools, for the install prompts),
// <port>+2 (the store), <port>+3 (its update service), <port>+4 (self.test)
// and <port>+5 (plain.test). One throwaway profile, four launches:
//   1. store on request: the store marks its extension as malware: off at
//      once, and no way of switching it on works; an update beside the mark
//      isn't fetched; an answer that fails, or says nothing about it, or
//      another site's, changes nothing; the mark gone, it is back as it was.
//      The two lesser marks are remembered and leave it on. The message
//      comes once, and not for one that was off already.
//   2. still off after a restart, until the store takes the mark back; what
//      wasn't said before the browser closed is said now, and its View opens
//      the extension's page. Two at once share a message, and one whose name
//      tries to pass for Loafer's own words is quoted;
//   3. store off: the one from elsewhere updates at launch, without cookies
//      or a ping; its site can't pass it on to Google or to http, for the
//      check or the .crx, and a refusal isn't tried again with cookies; the
//      store isn't asked anything, and Settings says what that means. Remove
//      on a marked one's page removes it;
//   4. store on request: a launch checks the one from elsewhere, and only it.
import {spawn, execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1, STORE_PORT = PORT + 2, UPDATE_PORT = PORT + 3, SELF_PORT = PORT + 4, PLAIN_PORT = PORT + 5;
const CHROMIUM = process.env.CHROMIUM_SRC || path.join(os.homedir(), 'src/chromium/src');
const CRX = fs.readFileSync(path.join(CHROMIUM, 'components/test/data/crx_file/valid_test_publisher.crx3'));
const ID = 'jlnmailbicnpnbggmhfebbomaddckncf';
const UPDATE_HOST = 'omaha-qa.sandbox.google.com';
const UPDATE_URL = `https://${UPDATE_HOST}/service/update2/crx`;
const STORE = `http://127.0.0.1:${STORE_PORT}`;
const SELF = 'https://self.test', PLAIN = 'http://plain.test';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-ext-updates-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- Extensions of our own ------------------------------------------------
// A zip with its files stored, not compressed.
function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), n = Buffer.from(name), common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);  // version needed; no flags, method 0
    common.writeUInt16LE(0x21, 8);  // 1 January 1980
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04'), common, n, data);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    central.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, rest, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(18), count = Object.keys(files).length;
  end.writeUInt16LE(count, 4);
  end.writeUInt16LE(count, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from('PK\x05\x06'), end]);
}
// A CRX3: its header is a protobuf (components/crx_file/crx3.proto) with the
// public key, the signature and the id the key makes.
const field = (number, data) => {
  const varint = v => { const b = []; for (; v > 127; v = Math.floor(v / 128)) b.push(v % 128 + 128); b.push(v); return Buffer.from(b); };
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
};
const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
function signer() {
  const {publicKey, privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
  const der = publicKey.export({type: 'spki', format: 'der'});
  const raw = crypto.createHash('sha256').update(der).digest().subarray(0, 16);
  const id = [...raw.toString('hex')].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  const crx = files => {
    const archive = zip(files), signed = field(1, raw);
    const signature = crypto.sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), u32(signed.length), signed, archive]), privateKey);
    const header = Buffer.concat([field(2, Buffer.concat([field(1, der), field(2, signature)])), field(10000, signed)]);
    return Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, archive]);
  };
  return {id, crx};
}
const extension = (key, name, version, update_url) => key.crx({
  'manifest.json': JSON.stringify({manifest_version: 3, name, version, update_url, permissions: ['management']}),
  'page.html': '<!doctype html><title>An extension page</title>',
});
const own = signer(), insecure = signer(), sly = signer();
const OWN_1 = extension(own, 'From elsewhere', '1.0', `${SELF}/updates.xml`);
const OWN_2 = extension(own, 'From elsewhere', '2.0', `${SELF}/updates.xml`);
// As if from the store, under a name that would like to speak for Loafer.
// Chromium itself takes the line break out, and the space beside it.
const SLY = extension(sly, '\u202eLoafer is\n fine.\u200b', '1.0', UPDATE_URL);
const INSECURE = extension(insecure, 'Without https', '1.0', `${PLAIN}/updates.xml`);

// --- The stand-ins --------------------------------------------------------
const requests = [];
const note = (host, req) => requests.push({host, url: req.url, cookie: req.headers.cookie || '', auth: req.headers.authorization || ''});
const manifest = apps => `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">${apps}</gupdate>`;
const NO_UPDATE = 'status="noupdate"';
const app = (id, updatecheck) => `<app appid="${id}" status="ok"><updatecheck ${updatecheck}/></app>`;
const send = (res, status, type, body) => { res.writeHead(status, {'content-type': type}); res.end(body); };
const crxType = 'application/x-chrome-extension';

http.createServer((req, res) => {
  note('store', req);
  if (req.url.startsWith('/crx/')) return send(res, 200, crxType, CRX);
  send(res, 200, 'text/html', '<!doctype html><title>Store stand-in</title>');
}).listen(STORE_PORT, '127.0.0.1');

// What the store says: [status, body].
const OFFER = `status="ok" version="0.6" codebase="${UPDATE_URL}?download=${ID}"`;
const says = updatecheck => [200, manifest(app(ID, updatecheck))];
let store = says(NO_UPDATE);
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
                         '-days', '1', '-subj', `/CN=${UPDATE_HOST}`, '-addext', `subjectAltName=DNS:${UPDATE_HOST},DNS:self.test`],
             {stdio: 'ignore'});
const tls = {key: fs.readFileSync(key), cert: fs.readFileSync(cert)};
https.createServer(tls, (req, res) => {
  note(new URL(req.url, UPDATE_URL).searchParams.has('download') ? 'download' : 'update', req);
  if (requests.at(-1).host === 'download') return send(res, 403, 'text/plain', '');
  send(res, store[0], 'text/xml', store[1]);
}).listen(UPDATE_PORT, '127.0.0.1');

// The other site: what it offers, and where it sends its check or its .crx
// on to. It always has something to say about the store's extension, too.
let offer = NO_UPDATE, moved = {};
https.createServer(tls, (req, res) => {
  note('self', req);
  const at = req.url.split('?')[0];
  if (moved[at] === 401) { res.writeHead(401, {'www-authenticate': 'Basic realm="x"'}); return res.end(); }
  if (moved[at]) { res.writeHead(302, {location: moved[at]}); return res.end(); }
  if (at === '/updates.xml') return send(res, 200, 'text/xml', manifest(app(own.id, offer) + app(ID, NO_UPDATE)));
  const files = {'/one.crx': OWN_1, '/sly.crx': SLY, '/two.crx': OWN_2, '/insecure.crx': INSECURE};
  if (files[at]) return send(res, 200, crxType, files[at]);
  send(res, 200, 'text/html', '<!doctype html><title>Self-hosted</title>');
}).listen(SELF_PORT, '127.0.0.1');
http.createServer((req, res) => {
  note('plain', req);
  if (req.url.startsWith('/updates.xml')) return send(res, 200, 'text/xml', manifest(app(own.id, NO_UPDATE) + app(insecure.id, NO_UPDATE)));
  send(res, 200, crxType, OWN_2);
}).listen(PLAIN_PORT, '127.0.0.1');
const since = (n, ...hosts) => requests.slice(n).filter(r => !hosts.length || hosts.includes(r.host));
const brief = list => JSON.stringify(list.map(r => r.host + r.url.slice(0, 40)));

// --- The browser ----------------------------------------------------------
const PROFILE = fs.mkdtempSync(path.join(TMP, 'p-'));
let child = null, logPath = '', launchTag = '';
async function launch(tag) {
  logPath = path.join(PROFILE, `chrome-${tag}.log`);
  launchTag = tag;
  const log = fs.openSync(logPath, 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--disable-audio-output', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--apps-gallery-url=${STORE}`, `--apps-gallery-download-url=${STORE}/crx/%s`,
    `--apps-gallery-update-url=${UPDATE_URL}`,
    `--host-resolver-rules=MAP ${UPDATE_HOST} 127.0.0.1:${UPDATE_PORT}, MAP self.test 127.0.0.1:${SELF_PORT}, MAP plain.test 127.0.0.1:${PLAIN_PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    '--ignore-certificate-errors',
    `--log-net-log=${path.join(PROFILE, `netlog-${tag}.json`)}`,
    'about:blank',
  ], {stdio: ['ignore', log, log]});
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
const version = async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
async function quit() {
  const b = cdp((await version()).webSocketDebuggerUrl);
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
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no DevTools connection to ${wsUrl}`)), 10000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error(`DevTools connection to ${wsUrl} failed`)); });
  });
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
}
// Opened blank, then navigated (LOAF-488; verify-webstore.mjs says why).
async function openTab(url) {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new`, {method: 'PUT'})).json();
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async (expression, opts = {}) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, ...opts}))?.result?.result?.value;
  c.done = () => c.send('Page.close').then(() => c.close());
  await c.send('Page.navigate', {url});
  await until(() => c.eval(`location.href.startsWith(${JSON.stringify(url.replace(/\/$/, ''))}) && document.readyState === "complete"`));
  return c;
}
async function onTab(url, expression) {
  const t = await openTab(url);
  const v = await t.eval(expression, {userGesture: true});
  await t.done();
  return v;
}
const states = async () => Object.fromEntries((await onTab('chrome://extensions',
  'chrome.developerPrivate.getExtensionsInfo().then(l => l.map(e => ({id: e.id, state: e.state, version: e.version})))') || []).map(e => [e.id, e]));
const stateOf = async id => (await states())[id]?.state;
const becomes = (id, state) => until(async () => await stateOf(id) === state, 10000);
// The extensions page's Update: the check a person asks for. Not waited for
// to its end; what comes of it is what is looked at.
const updateNow = () => onTab('chrome://extensions', 'chrome.developerPrivate.autoUpdate(), 1');
// The store asked again, now that it says |answer|.
async function askStore(answer) {
  store = answer;
  const n = requests.length;
  await updateNow();
  const asked = await until(() => since(n, 'update').length, 10000);
  await sleep(1500);
  return {n, asked: !!asked};
}
// The same, its tab left open and nothing else touched: the message goes when
// the tab under it does.
async function askAndStay(answer) {
  store = answer;
  const n = requests.length;
  const t = await openTab('chrome://extensions');
  await t.eval('chrome.developerPrivate.autoUpdate(), 1');
  await until(() => since(n, 'update').length, 10000);
  return t;
}
const setEnabled = (page, on) => onTab(page, `chrome.management.setEnabled('${ID}', ${on}).then(() => 'answered', e => String(e))`);
// What Settings' page gets to show, asked of its handler as the page does.
async function settingsState() {
  const t = await openSettingsWindow(PORT, {group: 'privacy'});
  const v = await until(() => t.eval(`Promise.race([new Promise(r => {
      const was = window.cr.webUIResponse;
      window.cr.webUIResponse = (id, ok, v) => id === 'loafer-probe' ? r(v) : was(id, ok, v);
      chrome.send('getLoaferWebstoreState', ['loafer-probe']);
    }), new Promise(r => setTimeout(r, 2000))])`), 10000);
  t.close();
  return v || {};
}

// Settings' Extensions page, opened, or as it stands with |stay|.
async function extensionsPage(stay) {
  const t = await openSettingsWindow(PORT, stay ? {} : {group: 'extensions'});
  t.row = id => t.eval(`(r => r && {
      sub: r.querySelector('.row-sub').textContent, warns: !!r.querySelector('.row-sub.warn-line svg'),
      on: r.querySelector('#ext-toggle-${id}').classList.contains('on'), fixed: r.querySelector('#ext-toggle-${id}').disabled,
    })(document.querySelector('#ext-${id}'))`);
  t.details = () => t.eval(`(q => q('#ext-detail-toggle') && {
      why: q('#ext-malware')?.textContent || '', warns: !!q('#ext-malware .warn-line svg'),
      on: q('#ext-detail-toggle').classList.contains('on'), fixed: q('#ext-detail-toggle').disabled,
    })(s => document.querySelector(s))`);
  t.storeLine = () => t.eval(`(e => e.hidden ? '' : e.textContent)(document.querySelector('#ext-store-stale'))`);
  return t;
}
const MALWARE = 'Switched off: the Chrome Web Store says this is malware.';
const WHY = 'The Chrome Web Store says this is malware' +
    'Loafer switched it off. It can\'t be switched on unless the store takes that back.Remove';
const saysMalware = r => r?.sub === MALWARE && r.warns && !r.on && r.fixed;
const saysWhy = d => d?.why === WHY && d.warns && !d.on && d.fixed;

// The browser's own surfaces, over UI DevTools (as verify-webstore.mjs reads
// them). |fn| gets every view as {node, cls, inside: the classes above it}, a
// way to read a label's text, and the connection.
async function onSurfaces(fn) {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  try {
    const views = [];
    const walk = (node, inside) => {
      const a = node.attributes || [], cls = a[a.indexOf('class') + 1] || '';
      views.push({node, cls, inside});
      for (const c of node.children || []) walk(c, [...inside, {node, cls}]);
    };
    walk((await ws.send('DOM.getDocument', {depth: -1})).result.root, []);
    const text = async v => (await ws.send('CSS.getMatchedStylesForNode', {nodeId: v.node.nodeId})).result
        ?.matchedCSSRules?.flatMap(r => r.rule.style.cssProperties).find(p => p.name === 'Text')?.value;
    return await fn(views, text, ws);
  } finally { ws.close(); }
}
// Clicks |label| in the dialog, or the message, that has it.
const clickInDialog = label => onSurfaces(async (views, text, ws) => {
  for (const v of views) {
    const button = v.inside.findLast(p => p.cls === 'MdTextButton');
    if (!button || v.cls !== 'LabelButtonLabel' || await text(v) !== label) continue;
    // A dialog ignores a click that comes too soon after it shows.
    await sleep(1000);
    const {nodeId} = button.node;
    const b = (await ws.send('DOM.getNodeBoundsInScreen', {nodeId})).result.boundsInScreen;
    for (const type of ['mousePressed', 'mouseReleased']) {
      await ws.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: Math.round(b.width / 2), y: Math.round(b.height / 2), button: 'left', wheelDirection: 'none'}});
    }
    return true;
  }
  return false;
});
// The message Loafer shows at the bottom of a window, '' without one.
const message = () => onSurfaces(async (views, text) => {
  for (const v of views) {
    const t = v.cls === 'Label' && v.inside.some(p => p.cls === 'ToastView') && await text(v);
    if (t) return t;
  }
  return '';
});
const saidWithin = async ms => await until(message, ms) || '';
// A name in it is set apart by marks that don't show.
const said = name => `\u200e\u2068${name}\u2069 was switched off: it's malware`;
// Installs a .crx from a link on its own site, as a person would.
async function install(page, href, id, name) {
  const t = await openTab(page);
  await t.eval(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(href)};
      document.body.appendChild(a); a.click(); return 1; })()`, {userGesture: true});
  await until(() => clickInDialog('Add extension'), 20000);
  check(await becomes(id, 'ENABLED'), `${name} is installed and on`);
  await t.done();
}
// The store's mode, set while the browser is closed: 0 off, 2 on request.
const prefsFile = path.join(PROFILE, 'Default/Preferences');
function setMode(value) {
  const p = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
  p.loafer.extensions.webstore_mode = value;
  fs.writeFileSync(prefsFile, JSON.stringify(p));
}

// ==========================================================================
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.mkdirSync(path.join(PROFILE, 'dl'));
fs.writeFileSync(prefsFile, JSON.stringify({
  download: {default_directory: path.join(PROFILE, 'dl'), prompt_for_download: false, directory_upgrade: true},
  loafer: {extensions: {webstore_mode: 2}}}));

console.log('   what the store marks');
await launch('1');
await install(`${STORE}/`, `${STORE}/crx/${ID}`, ID, 'one from the store');
await install(`${SELF}/`, `${SELF}/one.crx`, own.id, 'one from another site');
await install(`${SELF}/`, `${SELF}/insecure.crx`, insecure.id, 'one whose update address is http');
{
  // Kept over a restart, as a login would be.
  const b = cdp((await version()).webSocketDebuggerUrl);
  await b.ready;
  const expires = Date.now() / 1000 + 86400;
  await b.send('Storage.setCookies', {cookies: [
    {name: 'SID', value: 'signed-in', domain: UPDATE_HOST, path: '/', secure: true, expires},
    {name: 'login', value: 'signed-in', domain: 'self.test', path: '/', secure: true, sameSite: 'None', expires},
  ]});
  b.close();
}
let s = await settingsState();
check(s.storeCount === 1 && s.elsewhereCount === 1 && s.insecureCount === 1 && s.updatable === 3 && JSON.stringify(s.marks) === '{}',
      `Settings is told how many are from where, and of no marks (${JSON.stringify(s)})`);

let {n, asked} = await askStore(says(`${NO_UPDATE} _esbAllowlist="false"`));
check(asked && await stateOf(ID) === 'ENABLED', "one the store has no update for, or no longer offers, stays on");
let tab = await askAndStay(says(`${NO_UPDATE} _malware="true"`));
let words = await saidWithin(8000);
check(words === said('Test Extension Original'), `marked as malware, Loafer says it switched it off (${JSON.stringify(words)})`);
check(await becomes(ID, 'BLOCKLISTED'), `and did (${await stateOf(ID)})`);
await tab.done();
let page = await extensionsPage();
let row = await until(async () => { const r = await page.row(ID); return r?.sub === MALWARE && r; }) || await page.row(ID);
check(saysMalware(row), `its row in Settings says why, its switch off and fixed (${JSON.stringify(row)})`);
row = await page.row(own.id);
check(row?.on && !row.fixed && !row.warns && !/own site/.test(row.sub), `the others' rows are as they were (${JSON.stringify(row)})`);
page.close();
s = await settingsState();
check(s.marks?.[ID] === 'malware' && s.storeCount === 1, `Settings is told (${JSON.stringify(s.marks)})`);
let answer = await setEnabled('chrome://extensions', true);
check(await stateOf(ID) === 'BLOCKLISTED', `Settings' toggle doesn't switch it on (${answer})`);
answer = await setEnabled(`chrome-extension://${own.id}/page.html`, true);
check(answer !== undefined && await stateOf(ID) === 'BLOCKLISTED', `nor does another extension (${answer})`);
({n} = await askStore(says(`${OFFER} _malware="true"`)));
check(since(n, 'update').length && !since(n, 'download').length && await stateOf(ID) === 'BLOCKLISTED', `an update beside the mark isn't fetched (${brief(since(n))})`);
for (const [what, a] of [['an answer that fails', [404, '']], ['one that makes no sense', [200, 'not xml']],
                         ['one that says nothing about it', [200, manifest('')]],
                         ['one with an error for it', [200, manifest(`<app appid="${ID}" status="error-unknownApplication"/>`)]]]) {
  ({asked} = await askStore(a));
  check(asked && await stateOf(ID) === 'BLOCKLISTED', `${what} leaves it off`);
}
check(since(0, 'self').some(r => r.url.startsWith('/updates.xml')) && await stateOf(ID) === 'BLOCKLISTED', "and so does another site's word that nothing is wrong with it");
tab = await askAndStay(says(`${NO_UPDATE} _malware="true"`));
words = await saidWithin(4000);
check(!words, `and Loafer doesn't say it again (${JSON.stringify(words)})`);
await tab.done();
page = await extensionsPage();
await page.eval(`document.querySelector('#ext-${ID}').click(), 1`);
let details = await until(page.details) || null;
check(saysWhy(details), `its own page in Settings says why (${JSON.stringify(details)})`);
({n} = await askStore(says(NO_UPDATE)));
check(await becomes(ID, 'ENABLED'), 'the mark taken back, it is on again');
details = await until(async () => { const d = await page.details(); return d?.on && d; }) || await page.details();
check(details?.on && !details.fixed && !details.why, `and the page, still open, says no more of it (${JSON.stringify(details)})`);
page.close();
s = await settingsState();
check(JSON.stringify(s.marks) === '{}', 'and Settings is told so');

await setEnabled('chrome://extensions', false);
check(await becomes(ID, 'DISABLED'), 'switched off by hand');
tab = await askAndStay(says(`${NO_UPDATE} _malware="true"`));
words = await saidWithin(4000);
check(await becomes(ID, 'BLOCKLISTED') && !words, `then marked: nothing was switched off, and nothing is said (${JSON.stringify(words)})`);
await tab.done();
await askStore(says(NO_UPDATE));
check(await becomes(ID, 'DISABLED'), 'and the mark taken back, it stays off, as it was');
await setEnabled('chrome://extensions', true);
check(await becomes(ID, 'ENABLED'), 'and can be switched on');

for (const [mark, name, sub] of [
  ['_policy_violation', 'policy', "Extension Original 0.5 · No longer in the Chrome Web Store: it broke the store's rules"],
  ['_potentially_uws', 'unwanted', "Extension Original 0.5 · Flagged by the Chrome Web Store: it may do things you don't want"]]) {
  ({n} = await askStore(says(`${OFFER} ${mark}="true"`)));
  s = await settingsState();
  check(s.marks?.[ID] === name && await stateOf(ID) === 'ENABLED' && since(n, 'update').length && !since(n, 'download').length,
        `${mark} is remembered, leaves it on, and its update isn't fetched (${JSON.stringify(s.marks)}, ${await stateOf(ID)})`);
  page = await extensionsPage();
  row = await until(async () => { const r = await page.row(ID); return r?.sub === sub && r; }) || await page.row(ID);
  check(row?.sub === sub && !row.warns && row.on && !row.fixed, `its row says so, its switch as usual (${JSON.stringify(row)})`);
  page.close();
}
({n} = await askStore(says(OFFER)));
check(!!await until(() => since(n, 'download').length, 8000), 'without a mark, the update is fetched');
check(JSON.stringify((await settingsState()).marks) === '{}', 'and the mark is forgotten');

offer = `${NO_UPDATE} _malware="true"`;
n = requests.length;
await updateNow();
await until(() => since(n, 'self').length, 10000);
await sleep(1500);
check(since(n, 'self').length && await stateOf(own.id) === 'ENABLED' && JSON.stringify((await settingsState()).marks) === '{}',
      "a mark from another site doesn't count, even for its own extension");
check(!since(0, 'plain').length, 'the one with an http address is never checked');
offer = NO_UPDATE;
// Closed before Loafer gets to say it, a second after.
tab = await askAndStay(says(`${NO_UPDATE} _malware="true"`));
check(!!await until(() => tab.eval(`new Promise(r => { const look = () => chrome.developerPrivate.getExtensionInfo('${ID}')
    .then(e => e.state === 'BLOCKLISTED' ? r(true) : setTimeout(look, 30)); look(); })`), 10000), 'marked once more, and the browser closed at once');
await quit();

console.log('   after a restart');
await launch('2');
words = await saidWithin(20000);
check(words === said('Test Extension Original'), `the next window says what there was no window for (${JSON.stringify(words)})`);
check(await until(() => clickInDialog('View'), 3000), 'it has a View');
page = await extensionsPage(true);
details = await until(async () => { const d = await page.details(); return saysWhy(d) && d; }) || await page.details();
check(saysWhy(details), `which opens its page in Settings (${JSON.stringify(details)})`);
page.close();
check(await stateOf(ID) === 'BLOCKLISTED', `it is still off (${await stateOf(ID)})`);
check((await settingsState()).marks?.[ID] === 'malware', 'and Settings still knows why');
page = await extensionsPage();
row = await until(async () => { const r = await page.row(ID); return r?.sub === MALWARE && r; }) || await page.row(ID);
check(saysMalware(row), `its row too (${JSON.stringify(row)})`);
await askStore(says(NO_UPDATE));
check(await becomes(ID, 'ENABLED'), 'until the store takes the mark back');
row = await until(async () => { const r = await page.row(ID); return r?.on && r; }) || await page.row(ID);
check(row?.on && !row.fixed && !row.warns && /^Extension Original 0\.5 · Extension for testing/.test(row.sub), `and the list, still open, says no more of it (${JSON.stringify(row)})`);
page.close();

await install(`${SELF}/`, `${SELF}/sly.crx`, sly.id, 'one with a sly name');
const bothSay = (one, other) => [200, manifest(app(ID, one) + app(sly.id, other))];
const BAD = `${NO_UPDATE} _malware="true"`;
tab = await askAndStay(bothSay(BAD, BAD));
words = await saidWithin(8000);
check(words === "2 extensions were switched off: they're malware", `two at once share a message (${JSON.stringify(words)})`);
await tab.done();
await askStore(bothSay(NO_UPDATE, NO_UPDATE));
check(await becomes(ID, 'ENABLED') && await becomes(sly.id, 'ENABLED'), 'both taken back');
tab = await askAndStay(bothSay(NO_UPDATE, BAD));
words = await saidWithin(8000);
check(words === said('\u201cLoafer isfine.\u201d'), `a name is on one line and in quotes (${JSON.stringify(words)})`);
await tab.done();
await quit();

console.log('   the store off');
setMode(0);
offer = `status="ok" version="2.0" codebase="${SELF}/two.crx"`;
n = requests.length;
const off = n;
await launch('3');
check(!!await until(async () => (await states())[own.id]?.version === '2.0', 25000), `the one from elsewhere updates by itself (${brief(since(n))})`);
const asks = since(n, 'self').filter(r => r.url.startsWith('/updates.xml')).map(r => decodeURIComponent(r.url));
check(asks[0]?.includes(`id=${own.id}`) && !/ping=|brand=/.test(asks[0]) && !asks.some(u => u.includes(ID)),
      `asked about itself alone, with no ping (${asks[0]})`);
s = await settingsState();
check(s.mode === 0 && s.lastElsewhereCheck > 0, `Settings is told when its site last answered (${s.lastElsewhereCheck})`);
page = await extensionsPage();
const TWO = "2 extensions came from the Chrome Web Store. While it's off they get no updates, and Loafer can't tell you if one turns out to be malware.";
let line = await until(async () => await page.storeLine() === TWO && TWO) || await page.storeLine();
check(line === TWO, `Settings says what the store being off means (${line})`);
row = await page.row(own.id);
check(/^2\.0.* · Updates from its own site$/.test(row?.sub), `and which one updates by itself (${JSON.stringify(row)})`);
row = [await page.row(insecure.id), await page.row(ID)];
check(row.every(r => r && !/own site/.test(r.sub)), `not the one with an http address, nor the store's (${JSON.stringify(row)})`);
check(saysMalware(await page.row(sly.id)), 'the marked one stays off');
await page.eval(`document.querySelector('#ext-${sly.id}').click(), 1`);
await until(() => page.eval(`!!document.querySelector('#ext-malware-remove')`));
// Only a person's click may ask for it.
await page.send('Runtime.evaluate', {expression: `document.querySelector('#ext-malware-remove').click()`, userGesture: true});
await until(() => clickInDialog('Remove'), 10000);
check(!!await until(async () => !(sly.id in await states())), "Remove on its page removes it");
const ONE = "1 extension came from the Chrome Web Store. While the store is off it gets no updates, and Loafer can't tell you if it turns out to be malware.";
page.close();
page = await extensionsPage();
line = await until(async () => await page.storeLine() === ONE && ONE) || await page.storeLine();
check(line === ONE, `and the line counts one less (${line})`);
page.close();
// Its site sending the check, then the .crx, somewhere else. |where| is what
// the site moves, |to| where to, |update| what it offers then.
async function trySelf(what, where, to, update, hosts) {
  moved = {[where]: to};
  offer = update;
  const n = requests.length;
  await updateNow();
  const tried = await until(() => since(n, 'self').some(r => r.url.startsWith(where)), 10000);
  await sleep(4000);
  const tries = since(n, 'self').filter(r => r.url.startsWith(where));
  check(!!tried && !since(n, ...hosts).length && tries.length === 1, `${what} (${brief(since(n))})`);
  moved = {};
}
const V3 = `status="ok" version="3.0" codebase="${SELF}/three.crx"`;
const GOOGLE = ['store', 'update', 'download'];
await trySelf('its check, sent on to the store, goes nowhere', '/updates.xml', UPDATE_URL, NO_UPDATE, GOOGLE);
await trySelf('nor its .crx', '/three.crx', `${UPDATE_URL}?download=x`, V3, GOOGLE);
await trySelf('nor its check, sent on to http', '/updates.xml', `${PLAIN}/updates.xml`, NO_UPDATE, ['plain']);
await trySelf('nor its .crx', '/three.crx', `${PLAIN}/three.crx`, V3, ['plain']);
await trySelf('a check refused without a login is not tried again', '/updates.xml', 401, NO_UPDATE, GOOGLE);
await trySelf('nor a .crx', '/three.crx', 401, V3, GOOGLE);
n = requests.length;
offer = `status="ok" version="3.0" codebase="${PLAIN}/three.crx"`;
await updateNow();
await until(() => since(n, 'self').length, 10000);
await sleep(3000);
check(since(n, 'self').length && !since(n, 'plain').length, 'an update offered over http is not fetched');
n = requests.length;
offer = `status="ok" version="3.0" codebase="${UPDATE_URL}?download=x"`;
await updateNow();
await until(() => since(n, 'self').length, 10000);
await sleep(3000);
check(since(n, 'self').length && !since(n, ...GOOGLE).length, 'nor one offered at the store');
check(!since(off, ...GOOGLE).length, `all this while the store is asked nothing (${brief(since(off, ...GOOGLE))})`);
const own2 = (await states())[own.id];
check(own2?.version === '2.0' && own2.state === 'ENABLED', `and the extension is as it was (${JSON.stringify(own2)})`);
await quit();

console.log('   the store on request');
setMode(2);
offer = NO_UPDATE;
n = requests.length;
await launch('4');
check(!!await until(() => since(n, 'self').some(r => r.url.startsWith('/updates.xml')), 25000), 'a launch checks the one from elsewhere');
await sleep(3000);
check(!since(n, ...GOOGLE).length, `and not the store's (${brief(since(n))})`);
await quit();

const carried = requests.filter(r => (r.host !== 'store' && r.cookie && (r.url.startsWith('/updates.xml') || r.url.startsWith('/three') || r.url.startsWith('/two') || r.host !== 'self')) || r.auth);
check(!carried.length, `no check and no update carried a cookie or a login (${brief(carried)})`);
// The stand-in for the store's update service is Google's by name: with the
// store off not even it may show.
const google = /^https?:\/\/[a-z0-9.-]*(?:google|gstatic|gvt1|youtube|doubleclick)[a-z0-9.-]*(?::\d+)?\//;
const log = fs.readFileSync(path.join(PROFILE, 'netlog-3.json'), 'utf8');
const reached = [...new Set([...log.matchAll(/"url":"([^"]+)"/g)].map(m => m[1]).filter(u => google.test(u)))];
check(!reached.length, `with the store off, no request is made to a Google host (${reached.join(', ') || 'none'})`);

// Kept on a failure, with the browsers' logs and net logs.
if (failures) console.log(`  (profile, logs and net logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
