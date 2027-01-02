#!/usr/bin/env node
// Loafer itself never talks to Google (LOAF-633), but for what someone
// switched on. verify-network.mjs looks at an idle browser; this one uses
// what asks Google in Chromium, and sees that nothing gets there. The rule is
// services/network/loafer_google_guard.cc.
//
// Every address in the world is answered by a stand-in here (the host
// resolver, on a throwaway certificate), so whatever is asked for shows and
// nothing leaves the machine.
//
//   Kept from Google:
//   - speech recognition a site starts, its microphone allowed: "network" at
//     once, and not a byte of sound;
//   - a saved address filled into a form whose list of states has it under
//     another name: filled in, no address rules fetched;
//   - push messages;
//   - a request of Loafer's own that a server sends on to Google;
//   - DevTools' own page asking for something.
//   Left alone, the website's or the person's:
//   - a site's picture and fetch from Google, a page of Google's opened, its
//     service worker, and a file saved from there;
//   - Widevine switched on: its check reaches Google's update service.
//     (The Web Store's is in verify-webstore.mjs, on a name of Google's too.)
//
//   node scripts/verify-google.mjs <chrome binary> <port>
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// --- The stand-in ------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-google-'));
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
  '-days', '2', '-subj', '/CN=stand-in'], {stdio: 'ignore'});
const FORM = `<!doctype html><title>form</title><form action=/done method=post>
  <input name=name autocomplete=name id=a0><input name=street autocomplete=address-line1>
  <input name=city autocomplete=address-level2><input name=zip autocomplete=postal-code>
  <select name=state autocomplete=address-level1><option value="">-<option value=X1>Kalifornien<option value=X2>CA<option value=X3>Nevada</select>
  <select name=country autocomplete=country><option value=US>United States<option value=NL>Netherlands</select></form>`;
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const asked = [];
const standIn = https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  const host = (req.headers.host || '').split(':')[0], url = new URL(req.url, 'https://x'), a = {host, path: url.pathname, bytes: 0};
  asked.push(a);
  req.on('data', d => { a.bytes += d.length; });
  const say = (type, body, more = {}) => { res.writeHead(200, {'content-type': type, 'access-control-allow-origin': '*', ...more}); res.end(body); };
  if (/speech-api/.test(req.url)) return void setTimeout(() => { res.writeHead(403); res.end(); }, 4000);
  if (host === '127.0.0.1') { res.writeHead(302, {location: `https://www.googleapis.com/moved${url.pathname}`}); return res.end(); }
  if (url.pathname === '/sw.js') return say('text/javascript', 'self.addEventListener("install", () => skipWaiting());');
  if (host === 'site.test') return say('text/html', url.pathname === '/form' ? FORM : '<!doctype html><link rel="icon" href="data:,"><title>site</title>');
  if (url.pathname === '/pixel.gif') return say('image/gif', PIXEL);
  if (url.pathname === '/file.bin') return say('application/octet-stream', 'a file', {'content-disposition': 'attachment'});
  if (host === 'www.google.com' && url.pathname === '/') return say('text/html', '<!doctype html><link rel="icon" href="data:,"><title>opened</title>');
  if (host === 'fonts.googleapis.com') return say('text/plain', 'fetched');
  res.writeHead(403); res.end();
});
standIn.on('tlsClientError', () => {});
await new Promise(r => standIn.listen(SP, '127.0.0.1', r));
const GOOGLE = /(^|\.)(google|googleapis|gstatic|gvt1|gvt2|googleusercontent|appspot|android|chromium)\.[a-z.]+$/i;
const google = from => asked.slice(from).filter(a => GOOGLE.test(a.host)).map(a => `${a.host}${a.path}${a.bytes ? ` (${a.bytes} bytes)` : ''}`);
const kept = (from, what) => { const g = google(from); check(!g.length, `${what}: nothing asked of Google${g.length ? `: ${[...new Set(g)].join(', ')}` : ''}`); };

// --- The browser -------------------------------------------------------------
const when = String(BigInt(Date.now() + 11644473600000) * 1000n);
const allowed = {'https://site.test:443,*': {last_modified: when, setting: 1}};
let child = null, exited = true, log = '';
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); fs.rmSync(TMP, {recursive: true, force: true}); });
process.on('SIGTERM', () => process.exit(1));
async function launch(name, localState, flags) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    download: {default_directory: TMP, prompt_for_download: false},
    profile: {content_settings: {exceptions: {media_stream_mic: allowed, notifications: allowed}}}}));
  fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({dns_over_https: {mode: 'off', templates: ''}, ...localState}));
  log = path.join(TMP, `${name}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--ozone-override-screen-size=1280,900', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', '--disable-audio-output', '--use-fake-device-for-media-stream',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${SP}, EXCLUDE 127.0.0.1`, ...flags, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  exited = false; child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, `${name}: the browser came up`); process.exit(1); }
  const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); pending.get(m.id)?.(m); pending.delete(m.id); });
  const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
  const open = async (url, title) => {
    const {targetId} = (await send('Target.createTarget', {url})).result;
    const {sessionId} = (await send('Target.attachToTarget', {targetId, flatten: true})).result;
    const ev = async expression => { const r = (await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}, sessionId)).result; return r?.result?.value ?? r?.exceptionDetails?.exception?.description?.slice(0, 200); };
    if (title) await until(() => ev(`document.title === ${JSON.stringify(title)}`));
    return {ev, targetId, sessionId};
  };
  return {send, open, quit: () => quitCleanly(child, log, check, name, () => send('Browser.close'))};
}

// --- Kept from Google --------------------------------------------------------
let b = await launch('used', {}, [`--loafer-adblock-lists-url=https://127.0.0.1:${SP}/`, '--loafer-adblock-update-delay=1']);
const site = await b.open('https://site.test/', 'site');
let from = asked.length;
const speech = await site.ev(`new Promise(r => { const said = [], t = Date.now(), s = new webkitSpeechRecognition();
  s.lang = 'en-US'; s.continuous = true;
  s.onerror = e => said.push(e.error); s.onend = () => r({said, ms: Date.now() - t});
  s.start(); setTimeout(() => r({said: [...said, 'no end'], ms: Date.now() - t}), 12000); })`);
check(speech?.said?.join() === 'network' && speech.ms < 3500, `speech recognition: the site hears "network", at once (${JSON.stringify(speech)})`);
kept(from, 'speech recognition');

from = asked.length;
const form = await b.open('https://site.test/form', 'form');
await b.send('Target.activateTarget', {targetId: form.targetId});
await b.send('Autofill.enable', {}, form.sessionId);
await b.send('DOM.enable', {}, form.sessionId);
await form.ev(`document.querySelector('#a0').focus()`);
const fields = [['NAME_FULL', 'Jane Doe'], ['ADDRESS_HOME_LINE1', '1 Main Street'], ['ADDRESS_HOME_CITY', 'Los Angeles'],
  ['ADDRESS_HOME_STATE', 'california state'], ['ADDRESS_HOME_ZIP', '90001'], ['ADDRESS_HOME_COUNTRY', 'US']].map(([name, value]) => ({name, value}));
await b.send('Autofill.setAddresses', {addresses: [{fields}]}, form.sessionId);
const {root} = (await b.send('DOM.getDocument', {}, form.sessionId)).result;
const {nodeId} = (await b.send('DOM.querySelector', {nodeId: root.nodeId, selector: '#a0'}, form.sessionId)).result;
const {backendNodeId} = (await b.send('DOM.describeNode', {nodeId}, form.sessionId)).result.node;
const frameId = (await b.send('Page.getFrameTree', {}, form.sessionId)).result.frameTree.frame.id;
const values = `[...document.querySelectorAll('input,select')].map(i => i.value).join('|')`;
// The browser reads a form a moment after it is there.
const filled = await until(async () => {
  await b.send('Autofill.trigger', {fieldId: backendNodeId, frameId, address: {fields}}, form.sessionId);
  await sleep(500);
  const v = await form.ev(values);
  return v.startsWith('Jane') && v;
});
check(/^Jane Doe\|1 Main Street\|Los Angeles\|90001\|.*\|US$/.test(filled ?? ''), `a saved address: filled in (${filled ?? await form.ev(values)})`);
await sleep(2000);
kept(from, 'a saved address');

from = asked.length;
const push = await site.ev(`(async () => { try { const s = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  const k = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
  await s.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: await crypto.subtle.exportKey('raw', k.publicKey)});
  return 'subscribed'; } catch (e) { return e.name; } })()`);
check(push === 'AbortError' || push === 'NotAllowedError', `push messages: refused (${push})`);
kept(from, 'push messages');

const lists = await until(() => asked.some(a => a.host === '127.0.0.1'), 20000);
await sleep(1500);
check(!!lists && !asked.some(a => a.path.startsWith('/moved')), `a request of Loafer's own, sent on to Google: goes no further (${asked.filter(a => a.host === '127.0.0.1' || a.path.startsWith('/moved')).map(a => a.host + a.path).join(', ') || 'never asked'})`);

from = asked.length;
const tools = await b.open('devtools://devtools/bundled/devtools_app.html');
await sleep(2000);
const tried = await tools.ev(`fetch('https://chromeuxreport.googleapis.com/v1/x').then(r => 'answered ' + r.status, e => e.name)`);
check(tried === 'TypeError', `DevTools' own page: its request fails (${tried})`);
kept(from, `DevTools' own page`);
await b.send('Target.closeTarget', {targetId: tools.targetId});

// --- Left alone --------------------------------------------------------------
from = asked.length;
const picture = await site.ev(`new Promise(r => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('failed'); i.src = 'https://www.gstatic.com/pixel.gif'; })`);
const fetched = await site.ev(`fetch('https://fonts.googleapis.com/css').then(r => r.text(), e => e.name)`);
check(picture === 'loaded' && fetched === 'fetched', `a site's own picture and fetch from Google: there (${picture}, ${fetched})`);
const opened = await b.open('https://www.google.com/', 'opened');
check(await opened.ev('document.title') === 'opened', 'a page of Google\'s: opens');
const worker = await opened.ev(`navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(r => r.active ? 'ready' : 'none', e => String(e))`);
check(worker === 'ready', `its service worker: runs (${worker})`);
await site.ev(`(() => { const a = document.createElement('a'); a.href = 'https://dl.google.com/file.bin'; document.body.append(a); a.click(); })()`);
check(await until(() => fs.existsSync(path.join(TMP, 'file.bin')) && fs.readFileSync(path.join(TMP, 'file.bin'), 'utf8') === 'a file'), 'a file saved from Google: saved');
await b.quit();

// --- Switched on -------------------------------------------------------------
from = asked.length;
b = await launch('widevine', {loafer: {widevine: {mode: 1}}}, ['--component-updater=fast-update,url-source=https://update.googleapis.com/service/update2/json']);
const checkin = await until(() => asked.slice(from).find(a => a.host === 'update.googleapis.com'), 30000);
const others = google(from).filter(g => !g.startsWith('update.googleapis.com'));
check(!!checkin && !others.length, `Widevine switched on: its check goes to Google's update service, and nothing else does (${google(from).join(', ') || 'never asked'})`);
await b.quit();

standIn.close();
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
