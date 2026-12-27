#!/usr/bin/env node
// Where someone is never goes to Google (LOAF-630). Chromium posted the wifi
// networks nearby to www.googleapis.com once a site was allowed the location;
// Loafer has no key for it, so each was sent for nothing.
//
// Every address in the world is answered by a stand-in here (the host
// resolver, on a throwaway certificate), so whatever is asked for shows and
// nothing leaves the machine.
//
//   - A site allowed the location, asking once, asking exactly and watching:
//     each time "not available" (code 2) at once, and nothing in the message
//     names Loafer.
//   - A site that isn't allowed hears it was denied (code 1).
//   - The stand-in was asked for nothing at Google, nor was a name of its
//     looked up or contacted, by the browser's own net log.
//
//   node scripts/verify-location.mjs <chrome binary> <port>
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1, SITE = PORT + 2, OTHER = PORT + 3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-location-'));
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
  '-days', '2', '-subj', '/CN=stand-in'], {stdio: 'ignore'});
const asked = [];
const standIn = https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  let body = ''; req.on('data', d => { body += d; });
  req.on('end', () => { asked.push(`${req.method} ${req.headers.host}${req.url} ${body.slice(0, 200)}`); res.writeHead(403); res.end('{}'); });
});
await new Promise(r => standIn.listen(SP, '127.0.0.1', r));
const page = (req, res) => { res.writeHead(200, {'content-type': 'text/html'}); res.end('<!doctype html><link rel="icon" href="data:,"><title>site</title>'); };
for (const p of [SITE, OTHER]) await new Promise(r => http.createServer(page).listen(p, '127.0.0.1', r));

// The location allowed for one site and refused for the other, as a person's
// own answers are kept -- DevTools' grant is another path.
const profile = path.join(TMP, 'profile'), when = String(BigInt(Date.now() + 11644473600000) * 1000n);
const site = p => `http://127.0.0.1:${p},*`;
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({profile: {content_settings: {exceptions: {
  geolocation: {[site(SITE)]: {last_modified: when, setting: 1}, [site(OTHER)]: {last_modified: when, setting: 2}},
  geolocation_with_options: {[site(SITE)]: {last_modified: when, setting: {approximate: 1, precise: 1}},
                             [site(OTHER)]: {last_modified: when, setting: {approximate: 2, precise: 2}}},
}}}}));
fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({dns_over_https: {mode: 'off', templates: ''}}));
const log = path.join(TMP, 'chrome.log'), net = path.join(TMP, 'net.json');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', '--disable-audio-output',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${SP}, EXCLUDE 127.0.0.1`,
  `--log-net-log=${net}`, 'about:blank',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false; child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); fs.rmSync(TMP, {recursive: true, force: true}); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, 'the browser came up'); process.exit(1); }

const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); pending.get(m.id)?.(m); pending.delete(m.id); });
const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
async function open(p) {
  const {targetId} = (await send('Target.createTarget', {url: `http://127.0.0.1:${p}/`})).result;
  const {sessionId} = (await send('Target.attachToTarget', {targetId, flatten: true})).result;
  const ev = async expression => (await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}, sessionId)).result?.result?.value;
  await until(() => ev(`document.title === 'site'`));
  return ev;
}
const ask = (how, options) => `new Promise(r => { const t = Date.now();
  navigator.geolocation.${how}(p => r({found: true}), e => r({code: e.code, message: e.message, ms: Date.now() - t}), ${JSON.stringify({timeout: 20000, ...options})}); })`;

const ev = await open(SITE);
check(await ev(`navigator.permissions.query({name: 'geolocation'}).then(p => p.state)`) === 'granted', 'the site is allowed the location');
for (const [what, how, options] of [['asked once', 'getCurrentPosition', {}],
                                    ['asked exactly', 'getCurrentPosition', {enableHighAccuracy: true}],
                                    ['watched', 'watchPosition', {}]]) {
  const r = await ev(ask(how, options));
  check(r?.code === 2 && r.ms < 3000 && !/loafer/i.test(r.message), `${what}: not available, at once, nothing of Loafer's in it (${JSON.stringify(r)})`);
}
const no = await (await open(OTHER))(ask('getCurrentPosition', {}));
check(no?.code === 1, `a site that isn't allowed: denied (${JSON.stringify(no)})`);
// The watch goes on: nothing is asked later either.
await sleep(5000);
const google = /google|gstatic|gvt1/i;
check(!asked.some(a => google.test(a)), `nothing asked of Google (${JSON.stringify(asked)})`);
await quitCleanly(child, log, check, 'the browser', () => send('Browser.close'));
const text = fs.readFileSync(net, 'utf8');
const hosts = [...new Set([...text.matchAll(/"(?:url|host|original_url)":"(?:[a-z]+:\/\/)?([^/":]+)/g)].map(m => m[1]))].filter(h => /\.[a-z]{2,}$/i.test(h));
check(text.length > 1000 && !hosts.some(h => google.test(h)), `and none of its names in the net log (${JSON.stringify(hosts)})`);
standIn.close();
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
