#!/usr/bin/env node
// Platforms: linux win
// Timeout: 900
// Sites whose certificate was cancelled don't open (LOAF-614), against a
// stand-in for the list's place on GitHub: --loafer-certs-url points Loafer at
// a local server, --loafer-certs-root at a signer made for this run in place
// of Mozilla's, --loafer-certs-update-delay brings the first look forward.
// Nothing goes to the internet. The list is a tiny one in Mozilla's format,
// scripts/lib/cancelled-certs (made by make-test-list, in
// server/cancelled-certificates/reader): of an issuer made here, serial 0x11
// is cancelled in the full file and 0x12 in a later part. That issuer is
// trusted in a certificate database of its own (Linux), or in the VM's.
//
//   - A new profile asks for the index and one file, with no cookie or
//     identifying header, and not for the file of Mozilla's other list.
//     Settings says it's downloaded.
//   - The cancelled site doesn't open: its page in Loafer's words, no way past
//     it, not by typing Chromium's secret word either, and "Go back" does.
//     Others open: a good one, one cancelled only in the later part, and one
//     the list doesn't cover.
//   - Switched off, the site opens at once and the list is deleted; on again,
//     it's fetched again and the site is blocked.
//   - Relaunched the same day: nothing is asked for, and it is still blocked.
//   - A newer index: only the new part is fetched, and its site is blocked.
//   - The last good list stays when the next is signed by someone else, by the
//     right root for another signer, older, damaged, unreadable or not there.
//   - A kept file damaged on disk: not used, and fetched again.
//   - Off from the start: nothing is asked for.
//   - Mozilla's next format (v4) works.
//   - Only a server on this computer stands in (LOAF-698): with another
//     address nothing is asked for, and a list sent on to one isn't used.
//
// Mozilla's other list, OneCRL (LOAF-676), of cancelled authorities in between,
// on root > authority > site chains made here:
//
//   - Not there: nothing is said of it and everything goes on as before.
//   - A site whose authority is on it, by its serial or by its key, gets the
//     same page; one whose authority isn't, and with the switch off, opens.
//   - It is kept: still in use after a relaunch that asks for nothing.
//   - The last good one stays when the next is altered, older, signed by
//     someone else or by the right root for another signer, or not there.
//   - One damaged on disk isn't used, and is fetched again.
//   - It works without the first list.
//
//   node scripts/verify-cancelled-certs.mjs <binary> <port> [folder for pictures]
import {execFileSync, spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {inProfile} from './lib/profile-file.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, LIST_PORT = PORT + 1, TLS_PORT = PORT + 2;
const HERE = path.dirname(new URL(import.meta.url).pathname);
const WINDOWS = BIN.endsWith('loafer-vm.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; return ok; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-certs-'));
const at = name => path.join(TMP, name);
const openssl = (...args) => execFileSync('openssl', args, {stdio: ['ignore', 'pipe', 'pipe']});
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

// --- the sites' certificates ----------------------------------------------------
// The issuer's key comes from a word, so that the list, made once, is about it.
const ecdh = crypto.createECDH('prime256v1');
const secret = crypto.createHash('sha256').update('loafer cancelled certificates test ca').digest();
ecdh.setPrivateKey(secret);
const point = ecdh.getPublicKey();
const jwk = {kty: 'EC', crv: 'P-256', d: secret.toString('base64url'),
             x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url')};
fs.writeFileSync(at('ca.key'), crypto.createPrivateKey({key: jwk, format: 'jwk'}).export({type: 'pkcs8', format: 'pem'}));
openssl('req', '-x509', '-new', '-key', at('ca.key'), '-sha256', '-days', '30', '-subj', '/CN=Loafer check issuer',
        '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-out', at('ca.pem'));
openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', at('site.key'));
// A timestamp of the one log the list watched, as a log signs them; nobody
// checks its signature.
const stamp = Buffer.concat([Buffer.from([0]), Buffer.alloc(32, 1), Buffer.from('0000018bcfe56800', 'hex'),
                             Buffer.from('000004030008', 'hex'), Buffer.alloc(8, 0x30)]);
const u16 = n => Buffer.from([n >> 8, n & 255]);
const stamps = Buffer.concat([u16(stamp.length + 2), u16(stamp.length), stamp]);
const SITES = {'cancelled.test': [0x11, true], 'later.test': [0x12, true], 'good.test': [0x13, true],
               'uncovered.test': [0x11, false]};
const contexts = {};
const {createSecureContext} = await import('node:tls');
// Sites by way of an authority in between, each with one of its own.
const BETWEEN = {'serial.test': 'serial authority', 'key.test': 'key authority', 'free.test': 'free authority'};
const authorities = {};
for (const [i, [host, name]] of Object.entries(BETWEEN).entries()) {
  const f = part => at(`between-${i}.${part}`);
  openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', f('key'));
  fs.writeFileSync(at('ext'), 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
  openssl('req', '-new', '-key', f('key'), '-subj', `/CN=${name}`, '-out', at('csr'));
  openssl('x509', '-req', '-in', at('csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-set_serial', `${0x80 + i}`,
          '-sha256', '-days', '20', '-extfile', at('ext'), '-out', f('pem'));
  fs.writeFileSync(at('ext'), `subjectAltName=DNS:${host}\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n`);
  openssl('req', '-new', '-key', at('site.key'), '-subj', `/CN=${host}`, '-out', at('csr'));
  openssl('x509', '-req', '-in', at('csr'), '-CA', f('pem'), '-CAkey', f('key'), '-set_serial', '5',
          '-sha256', '-days', '20', '-extfile', at('ext'), '-out', at(`${host}.pem`));
  contexts[host] = createSecureContext({key: fs.readFileSync(at('site.key')),
      cert: Buffer.concat([fs.readFileSync(at(`${host}.pem`)), fs.readFileSync(f('pem'))])});
  authorities[host] = new crypto.X509Certificate(fs.readFileSync(f('pem')));
}
for (const [host, [serial, stamped]] of Object.entries(SITES)) {
  fs.writeFileSync(at('ext'), `subjectAltName=DNS:${host}\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n` +
      (stamped ? `1.3.6.1.4.1.11129.2.4.2=DER:04${Buffer.from([stamps.length]).toString('hex')}${stamps.toString('hex')}\n` : ''));
  openssl('req', '-new', '-key', at('site.key'), '-subj', `/CN=${host}`, '-out', at('csr'));
  openssl('x509', '-req', '-in', at('csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-set_serial', `${serial}`,
          '-sha256', '-days', '20', '-extfile', at('ext'), '-out', at(`${host}.pem`));
  contexts[host] = createSecureContext({key: fs.readFileSync(at('site.key')), cert: fs.readFileSync(at(`${host}.pem`))});
}
https.createServer({SNICallback: (name, done) => done(null, contexts[name] || contexts['good.test']),
                    key: fs.readFileSync(at('site.key')), cert: fs.readFileSync(at('good.test.pem'))}, (req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><link rel="icon" href="data:,"><title>opened</title><p>opened');
}).listen(TLS_PORT, '127.0.0.1');

// --- the list's signer ----------------------------------------------------------
function makeSigner(name, san = 'onecrl.content-signature.mozilla.org') {
  const f = part => at(`${name}-${part}`);
  for (const who of ['root', 'mid', 'leaf']) openssl('ecparam', '-name', 'secp384r1', '-genkey', '-noout', '-out', f(`${who}.key`));
  openssl('req', '-x509', '-new', '-key', f('root.key'), '-sha384', '-days', '30', '-subj', `/CN=${name} root`, '-out', f('root.pem'));
  const issue = (who, by, ext) => {
    fs.writeFileSync(at('ext'), ext);
    openssl('req', '-new', '-key', f(`${who}.key`), '-subj', `/CN=${name} ${who}`, '-out', at('csr'));
    openssl('x509', '-req', '-in', at('csr'), '-CA', f(`${by}.pem`), '-CAkey', f(`${by}.key`), '-set_serial', '7', '-sha384',
            '-days', '20', '-extfile', at('ext'), '-out', f(`${who}.pem`));
  };
  issue('mid', 'root', 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
  issue('leaf', 'mid', `subjectAltName=DNS:${san}\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=codeSigning\n`);
  const pem = who => fs.readFileSync(f(`${who}.pem`), 'utf8');
  return {key: fs.readFileSync(f('leaf.key')), chain: pem('leaf') + pem('mid') + pem('root'),
          root: sha256(new crypto.X509Certificate(pem('root')).raw)};
}
const SIGNER = makeSigner('signer'), STRANGER = makeSigner('stranger');
const canon = v => Array.isArray(v) ? `[${v.map(canon).join(',')}]` :
    v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${canon(k)}:${canon(v[k])}`).join(',')}}` :
    JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const tiny = name => fs.readFileSync(path.join(HERE, 'lib', 'cancelled-certs', name));
const FULL = tiny('full.filter'), PART = tiny('part.filter'), V4 = tiny('full-v4.filter');
const DAY1 = 1798000000000, DAY2 = DAY1 + 43200000;
let served = new Map(), asked = [];
function serve(timestamp, files, {signer = SIGNER, damage = null} = {}) {
  const record = (bytes, i, channel) => ({
    id: `${9 - i}-${channel}`, channel, incremental: i > 0, schema: 1798382829839, last_modified: timestamp - 5000 + i,
    effectiveTimestamp: timestamp - 60000, filter_expression: `"é" < 'ü\u0001/\\' && 1 == 1`, details: {name: `day ${i}`, none: null},
    attachment: {hash: sha256(bytes), size: bytes.length, filename: `${i}.filter`, location: `x/${i}`, mimetype: 'application/x-protobuf'}});
  const changes = [...files.map((f, i) => record(f, i, 'default')), record(Buffer.from('another list'), 0, 'compat')];
  const text = Buffer.concat([Buffer.from('Content-Signature:\0'), Buffer.from(canon(
      {data: [...changes].sort((a, b) => a.id < b.id ? -1 : 1), last_modified: `${timestamp}`}))]);
  const sign = s => crypto.sign('sha384', text, {key: s.key, dsaEncoding: 'ieee-p1363'}).toString('base64url');
  // Two signatures, as while Mozilla changes keys: the first a stranger's.
  served = new Map([['list.json', Buffer.from(JSON.stringify({
    changeset: {timestamp, changes, metadata: {signatures: [{signature: sign(STRANGER)}, {signature: sign(signer)}]}},
    chains: [STRANGER.chain, signer.chain]}))]]);
  for (const f of files) served.set(`${sha256(f)}.filter`, f === damage ? Buffer.alloc(f.length, 1) : f);
}
let headers = [];
let sendOn = false;  // everything is sent on to elsewhere.test, this server too
http.createServer((req, res) => {
  if (sendOn && !req.headers.host.startsWith('elsewhere.test')) {
    res.writeHead(302, {location: `http://elsewhere.test:${LIST_PORT}${req.url}`});
    return res.end();
  }
  const second = req.url === '/list/onecrl.json';
  if (second) askedOneCrl++; else asked.push({url: req.url});
  headers.push(...Object.keys(req.headers));
  const body = second ? oneCrl : served.get(req.url.replace('/list/', ''));
  res.writeHead(body ? 200 : 404);
  res.end(body);
}).listen(LIST_PORT, '127.0.0.1');
// OneCRL, served beside it; null: not there. Its records name an authority by
// its issuer and serial or by its subject and key.
let oneCrl = null, askedOneCrl = 0;
const der = (cert, field) => {  // The names in a certificate, as they are in it.
  const parts = [];
  const step = (b, i) => {  // Where the content at `i` starts and ends.
    let n = b[i + 1], h = 2;
    if (n & 0x80) { h += n & 0x7f; n = parseInt(b.subarray(i + 2, i + h).toString('hex'), 16); }
    return [i + h, i + h + n];
  };
  let [i, end] = step(cert.raw, step(cert.raw, 0)[0]);
  while (i < end) { const next = step(cert.raw, i)[1]; parts.push(cert.raw.subarray(i, next)); i = next; }
  return parts[{issuer: 3, subject: 5}[field]].toString('base64');  // After the version, serial and algorithm; the dates.
};
const BY_SERIAL = {issuerName: der(authorities['serial.test'], 'issuer'),
                   serialNumber: Buffer.from([0, 0x80]).toString('base64')};
const BY_KEY = {subject: der(authorities['key.test'], 'subject'),
                pubKeyHash: crypto.createHash('sha256').update(authorities['key.test'].publicKey.export({type: 'spki', format: 'der'})).digest('base64')};
function makeOneCrl(timestamp, records, {signer = SIGNER, alter = v => v} = {}) {
  // Most of Mozilla's say enabled: false, and one of their names has an accent.
  const changes = records.map((record, i) => ({id: `${9 - i}`, enabled: false, schema: 1552493012878, last_modified: timestamp - 5000 + i,
                                               details: {name: 'Représentación \u{1f600}', bug: '', why: '"\u007f"'}, ...record}));
  const text = Buffer.from(`Content-Signature:\0${canon({data: [...changes].sort((a, b) => a.id < b.id ? -1 : 1), last_modified: `${timestamp}`})}`);
  const signature = crypto.sign('sha384', text, {key: signer.key, dsaEncoding: 'ieee-p1363'}).toString('base64url');
  return Buffer.from(JSON.stringify({changeset: {timestamp, changes: alter(changes), metadata: {signatures: [{signature}]}}, chains: [signer.chain]}));
}
const files = () => asked.filter(a => a.url.endsWith('.filter')).length;

// --- the issuer trusted ---------------------------------------------------------
const HOME = at('home');
let untrust = () => {};
if (WINDOWS) {
  const {ssh} = await import('./win/vm-ssh.mjs');
  const pem = fs.readFileSync(at('ca.pem'), 'utf8');
  ssh('powershell -NoProfile -Command "$input | Set-Content C:\\lt\\check-ca.pem"', {input: pem});
  const r = ssh('certutil -addstore -f Root C:\\lt\\check-ca.pem');
  check(r.status === 0, `the check's issuer is trusted in the VM${r.status ? `: ${r.stdout}` : ''}`);
  untrust = () => ssh('certutil -delstore Root "Loafer check issuer"');
} else {
  const db = path.join(HOME, '.pki', 'nssdb');
  fs.mkdirSync(db, {recursive: true});
  execFileSync('certutil', ['-N', '-d', `sql:${db}`, '--empty-password']);
  execFileSync('certutil', ['-A', '-d', `sql:${db}`, '-n', 'check', '-t', 'C,,', '-i', at('ca.pem')]);
}

// --- Loafer ---------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true})).result?.result?.value;
  return c;
}
let child = null;
process.on('exit', () => { child?.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

const FOLDER = 'Loafer Certificates';
const PAGE = `(() => {
  if (document.readyState !== 'complete') return null;
  if (document.title === 'opened') return {opened: true};
  const q = s => document.querySelector(s)?.innerText?.trim() ?? '';
  if (!document.querySelector('#main-message')) return null;
  return {opened: false, title: document.title, heading: q('h1'), text: q('#main-message p'), button: q('#primary-button'), more: q('#details-button'),
          code: document.querySelector('#error-code')?.textContent, past: !!document.querySelector('#proceed-link'),
          learn: !!document.querySelector('#learn-more-link'), body: document.body.innerText};
})()`;

async function withLoafer(label, profile, body, {forget = false, base = `http://127.0.0.1:${LIST_PORT}/list/`} = {}) {
  console.log(`>> ${label}`);
  if (forget) {  // The last look, so that this launch looks again.
    const p = path.join(profile, 'Local State');
    const state = JSON.parse(fs.readFileSync(p, 'utf8'));
    delete state.loafer.certs.last_look;
    fs.writeFileSync(p, JSON.stringify(state));
  }
  // The page cache is no part of this, and one copied back from the VM can be
  // out of step with itself, which stops a Dev build's network service.
  fs.rmSync(path.join(profile, 'Default', 'Cache'), {recursive: true, force: true});
  asked = [];
  askedOneCrl = 0;
  const log = at(`log-${label.replace(/\W+/g, '-')}.txt`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter', '--password-store=basic',
    '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1200,800', '--disable-crash-reporter',
    '--host-resolver-rules=MAP *.test 127.0.0.1', `--loafer-certs-url=${base}`,
    `--loafer-certs-root=${SIGNER.root}`, '--loafer-certs-update-delay=1', WINDOWS ? '--enable-logging' : '--enable-logging=stderr', '--log-level=0', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')], env: {...process.env, ...(WINDOWS ? {} : {HOME, XDG_DATA_HOME: path.join(HOME, 'data')})}});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, 'Loafer came up'); process.exit(1); }
  const tab = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page' && t.url === 'about:blank'));
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.ready;
  const visit = async host => {
    await c.send('Page.navigate', {url: 'about:blank'});
    await until(() => c.eval(`location.href === 'about:blank'`));
    await c.send('Page.navigate', {url: `https://${host}:${TLS_PORT}/`});
    return await until(() => c.eval(PAGE)) || {};
  };
  const settings = await openSettingsWindow(PORT, {group: 'privacy'});
  const row = () => settings.eval(`(() => { const r = document.querySelector('#cancelled-certs-list'); return r && !r.hidden ? r.querySelector('.row-sub').textContent : ''; })()`);
  // The site blocked once the new list is in, with pages loading all the
  // while: at the lowest priority the download then never ended.
  const blocked = host => until(async () => (await visit(host)).opened === false, 20000);
  const looked = n => until(() => asked.length >= n, 20000);
  const shot = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, {recursive: true});
    // The Settings window has no size of its own on the headless screen.
    await page.send('Emulation.setDeviceMetricsOverride', {width: 924, height: 768, deviceScaleFactor: 1, mobile: false});
    await sleep(400);
    const s = await page.send('Page.captureScreenshot', {format: 'png'});
    await page.send('Emulation.clearDeviceMetricsOverride');
    if (s.result) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(s.result.data, 'base64'));
  };
  await body({c, visit, settings, row, looked, blocked, shot, log});
  await closeSettingsWindow(settings);
  const browser = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await browser.ready;
  await quitCleanly(child, log, check, label, () => browser.send('Browser.close'));
  child = null;
}

const profile = fs.mkdtempSync(at('profile-'));
serve(DAY1, [FULL]);
await withLoafer('a new profile', profile, async ({c, visit, settings, row, blocked, shot, log}) => {
  check(!!await until(async () => /^Updated today at /.test(await row())), `Settings says the list came: "${await row()}"`);
  check(asked.length === 2 && asked[0].url === '/list/list.json' && files() === 1, `the index and its one file were asked for (${asked.map(a => a.url.slice(0, 20))})`);
  const odd = headers.filter(h => /cookie|sec-ch-ua|x-client|authorization|referer|if-/.test(h));
  check(!odd.length, `with nothing that tells Loafers apart (${odd})`);
  await settings.eval(`document.querySelector('#cancelled-certs-row').scrollIntoView(), 1`);
  await sleep(400);
  await shot(settings, 'settings');

  const r = await visit('cancelled.test');
  check(r.opened === false && /^net::ERR_CERT_REVOKED$/i.test(r.code), `the cancelled site doesn't open (${r.opened ? 'it opened' : r.code})`);
  check(r.title === 'Certificate cancelled' && r.heading === 'This site\'s certificate was cancelled', `its page's heading: "${r.heading}"`);
  check(/^The certificate that proves this is the real cancelled\.test(:\d+)? was cancelled, so Loafer didn't open it\. Someone may be posing as the site, or its owner hasn't replaced the certificate yet\.$/.test(r.text || ''), `its text: "${r.text}"`);
  check(r.button === 'Go back' && r.more === 'Details', `its buttons: "${r.button}", "${r.more}"`);
  await shot(c, 'cancelled');
  await c.eval(`document.querySelector('#details-button').click(), 1`);
  const details = await c.eval(`document.querySelector('#details').innerText + '|' + document.querySelector('#details-button').innerText`);
  check(/on your computer, with Mozilla's list\./.test(details) && /Only the site's owner can fix this/.test(details) && /Hide details$/.test(details.trim()), 'its details say who checked and who can fix it');
  check(!r.past && !r.learn && !/Chromium|Google|Chrome/.test(r.body), 'no way past it, no link to Google\'s help, no other browser\'s name');
  await shot(c, 'cancelled-details');
  for (const key of 'thisisunsafe') await c.send('Input.dispatchKeyEvent', {type: 'char', text: key});
  await sleep(1500);
  check((await c.eval(PAGE))?.opened === false, 'typing Chromium\'s secret word doesn\'t open it');
  await c.eval(`document.querySelector('#primary-button').click(), 1`);
  check(!!await until(() => c.eval(`location.href === 'about:blank'`)), '"Go back" goes back');
  for (const [host, why] of [['good.test', 'a good certificate'], ['later.test', 'one not cancelled yet'], ['uncovered.test', 'one the list doesn\'t cover']]) {
    check((await visit(host)).opened === true, `${why} opens`);
  }
  check(askedOneCrl === 1 && (await visit('serial.test')).opened === true && /^Updated today/.test(await row()) &&
        (WINDOWS || !/OneCRL/.test(fs.readFileSync(log, 'utf8'))), `OneCRL was asked for, isn't there, and nothing is said of it (${askedOneCrl})`);

  await settings.eval(`document.querySelector('#cancelled-certs').click(), 1`);
  check((await until(async () => { const v = await visit('cancelled.test'); return v.opened && v; }, 6000))?.opened === true, 'switched off, the cancelled site opens at once');
  check(await row() === '' && !!await until(async () => !await inProfile(PORT, profile, FOLDER)), 'and the list is gone from Settings and from the disk');
  const before = asked.length;
  await settings.eval(`document.querySelector('#cancelled-certs').click(), 1`);
  check(!!await blocked('cancelled.test') && asked.length === before + 2, 'switched on again, it\'s fetched again and the site is blocked');
});

await withLoafer('relaunched the same day', profile, async ({visit, row}) => {
  check((await visit('cancelled.test')).opened === false, 'still blocked, from the kept list');
  await sleep(1500);
  check(asked.length === 0 && /^Updated today/.test(await row()), `nothing is asked for (${asked.length})`);
});

serve(DAY2, [FULL, PART]);
oneCrl = makeOneCrl(DAY1, [BY_SERIAL]);
await withLoafer('a newer list', profile, async ({c, visit, blocked, settings, shot}) => {
  const later = await blocked('later.test');
  check(files() === 1 && asked.some(a => a.url.includes(sha256(PART))), `only the new part is fetched (${files()})`);
  check(!!later && (await visit('cancelled.test')).opened === false, 'its site is blocked, and the first one still');
  check((await visit('good.test')).opened === true, 'the good one opens');

  check(!!await blocked('serial.test'), 'a site whose authority is on OneCRL doesn\'t open');
  const r = await visit('serial.test');
  check(/^net::ERR_CERT_REVOKED$/i.test(r.code) && r.heading === 'This site\'s certificate was cancelled' && r.button === 'Go back' && !r.past && !r.learn,
        `it gets the same page, with no way past it ("${r.heading}", ${r.code})`);
  await shot(c, 'cancelled-authority');
  for (const host of ['key.test', 'free.test']) check((await visit(host)).opened === true, `${BETWEEN[host]} isn't on it: its site opens`);
  await settings.eval(`document.querySelector('#cancelled-certs').click(), 1`);
  check((await until(async () => { const v = await visit('serial.test'); return v.opened && v; }, 6000))?.opened === true, 'switched off, it opens at once');
  check(!!await until(async () => !await inProfile(PORT, profile, FOLDER)), 'and both lists are gone from the disk');
  await settings.eval(`document.querySelector('#cancelled-certs').click(), 1`);
  check(!!await blocked('serial.test') && !!await blocked('later.test'), 'switched on again, both lists are back');
}, {forget: true});

oneCrl = null;
await withLoafer('OneCRL after a relaunch', profile, async ({visit}) => {
  check((await visit('serial.test')).opened === false && (await visit('free.test')).opened === true, 'the kept one is in use');
  await sleep(1500);
  check(asked.length === 0 && askedOneCrl === 0, `nothing is asked for (${asked.length}, ${askedOneCrl})`);
});

oneCrl = makeOneCrl(DAY2, [BY_KEY, BY_SERIAL, {domain: 'a kind of its own'}]);
await withLoafer('a newer OneCRL', profile, async ({visit, blocked}) => {
  check(!!await blocked('key.test'), 'an authority named by its key: its site is blocked');
  check((await visit('serial.test')).opened === false && (await visit('free.test')).opened === true, 'the first one still is, the free one opens');
  check(files() === 0 && askedOneCrl === 1, `only OneCRL was new (${files()}, ${askedOneCrl})`);
}, {forget: true});

// Each a newer list without the part, so a list that got in would let
// later.test open. The OneCRL beside it doesn't name key.test's authority.
const NEXT = DAY2 + 1000, JUNK = Buffer.concat([Buffer.from([9, 0]), crypto.randomBytes(200)]);
const otherName = {...SIGNER, ...(() => {
  // The same root, another name: Mozilla's also signs Firefox's add-ons.
  const f = part => at(`signer-${part}`);
  fs.writeFileSync(at('ext'), 'subjectAltName=DNS:addons.mozilla.org\nkeyUsage=critical,digitalSignature\n');
  openssl('req', '-new', '-key', f('leaf.key'), '-subj', '/CN=signer addons', '-out', at('csr'));
  openssl('x509', '-req', '-in', at('csr'), '-CA', f('mid.pem'), '-CAkey', f('mid.key'), '-set_serial', '9', '-sha384', '-days', '20', '-extfile', at('ext'), '-out', at('addons.pem'));
  return {chain: fs.readFileSync(at('addons.pem'), 'utf8') + ['mid', 'root'].map(w => fs.readFileSync(f(`${w}.pem`), 'utf8')).join('')};
})()};
for (const [label, set, asks, why, second, whySecond] of [
  ['signed by a stranger', () => serve(NEXT, [FULL], {signer: STRANGER}), 1, /new list, not signed by Mozilla/,
   () => makeOneCrl(NEXT, [BY_SERIAL], {signer: STRANGER}), /OneCRL isn't used, not signed by Mozilla/],
  ['signed under the right root for something else', () => serve(NEXT, [FULL], {signer: otherName}), 1, /new list, not signed by Mozilla/,
   () => makeOneCrl(NEXT, [BY_SERIAL], {signer: otherName}), /OneCRL isn't used, not signed by Mozilla/],
  ['an older one', () => serve(DAY1, [FULL]), 1, /new list, an older list/,
   () => makeOneCrl(DAY1, [BY_SERIAL]), /OneCRL isn't used, an older list/],
  ['a damaged file', () => serve(NEXT, [V4], {damage: V4}), 2, /isn't the one Mozilla signed/,
   () => makeOneCrl(NEXT, [BY_KEY, BY_SERIAL], {alter: all => all.slice(1)}), /OneCRL isn't used, not signed by Mozilla/],
  ['a file the reader can\'t read', () => serve(NEXT, [JUNK]), 2, /version/,
   () => makeOneCrl(NEXT, []), /OneCRL isn't used, there are no records/],
  ['not there', () => { served = new Map(); }, 1, /couldn't be reached/, () => null, null],
]) {
  set();
  oneCrl = second();
  let log = '';
  await withLoafer(label, profile, async ({visit, looked, row, log: l}) => {
    log = l;
    await looked(asks);
    // Windows' log comes only once Loafer has quit.
    if (WINDOWS) await sleep(8000); else await until(() => [why, whySecond].every(w => !w || w.test(fs.readFileSync(log, 'utf8'))), 20000);
    check(asked.length === asks, `the look is made (${asked.length} asked for)`);
    const later = (await visit('later.test')).opened, good = (await visit('good.test')).opened, says = await row();
    check(later === false && good === true && /^Updated today/.test(says), `the last good list stays in use (${later}, ${good}, "${says?.slice(0, 40)}")`);
    const key = (await visit('key.test')).opened, free = (await visit('free.test')).opened;
    check(askedOneCrl === 1 && key === false && free === true, `and so does the last good OneCRL (${askedOneCrl}, ${key}, ${free})`);
  }, {forget: true});
  const said = fs.readFileSync(log, 'utf8');
  check(why.test(said), `and it was refused for that: ${why.source}`);
  check(whySecond ? whySecond.test(said) : !/OneCRL/.test(said), whySecond ? `OneCRL too: ${whySecond.source}` : 'nothing is said of a OneCRL that isn\'t there');
}

serve(DAY2, [FULL, PART]);
oneCrl = makeOneCrl(DAY2, [BY_KEY]);
const kept = path.join(profile, FOLDER, `${sha256(FULL)}.filter`);
if (check(fs.existsSync(kept), 'the kept list is in the profile\'s folder')) fs.writeFileSync(kept, 'x');
await withLoafer('a kept file damaged on disk', profile, async ({blocked}) => {
  check(!!await blocked('cancelled.test') && files() === 1, `that file is fetched again and the site is blocked (${files()})`);
});

// The look just now was all right, so only the damage brings another today.
const keptOneCrl = path.join(profile, FOLDER, 'onecrl.json');
if (check(fs.existsSync(keptOneCrl), 'OneCRL is in the profile\'s folder')) fs.writeFileSync(keptOneCrl, 'x');
await withLoafer('OneCRL damaged on disk', profile, async ({visit, blocked}) => {
  check(!!await blocked('key.test') && askedOneCrl === 1 && files() === 0, `it's fetched again the same day (${askedOneCrl}, ${files()})`);
  check((await visit('later.test')).opened === false, 'the first list was in use all along');
});

const off = fs.mkdtempSync(at('off-'));
fs.writeFileSync(path.join(off, 'Local State'), JSON.stringify({loafer: {certs: {block_cancelled: false}}}));
await withLoafer('off from the start', off, async ({visit}) => {
  await sleep(2000);
  check(asked.length === 0 && askedOneCrl === 0 && (await visit('cancelled.test')).opened === true, 'nothing is asked for, and the site opens');
});

serve(DAY1, [V4]);
await withLoafer('the next format', fs.mkdtempSync(at('v4-')), async ({visit, blocked}) => {
  check(!!await blocked('cancelled.test') && (await visit('good.test')).opened === true, 'Mozilla\'s next format (v4) works');
});

serve(DAY1, [FULL]);
await withLoafer('a list at another address', fs.mkdtempSync(at('elsewhere-')), async ({visit}) => {
  await sleep(3000);
  check(asked.length === 0 && askedOneCrl === 0 && (await visit('cancelled.test')).opened === true, `nothing is asked for (${asked.length}, ${askedOneCrl})`);
}, {base: `http://elsewhere.test:${LIST_PORT}/list/`});
sendOn = true;
await withLoafer('a list sent on to another address', fs.mkdtempSync(at('sent-on-')), async ({visit, looked}) => {
  await looked(1);
  await until(() => askedOneCrl > 0);
  await sleep(3000);
  check(asked.length > 0 && askedOneCrl > 0 && (await visit('cancelled.test')).opened === true && (await visit('key.test')).opened === true,
        `it's followed there and not used (${asked.length}, ${askedOneCrl})`);
});
sendOn = false;

served = new Map();
await withLoafer('OneCRL alone', fs.mkdtempSync(at('alone-')), async ({c, visit, blocked}) => {
  check(!!await blocked('key.test') && (await visit('free.test')).opened === true && (await visit('cancelled.test')).opened === true,
        'it works while the first list can\'t be had');
  await visit('key.test');
  check(/with Mozilla's list\./.test(await c.eval(`document.querySelector('#details').textContent`)), 'and the page names Mozilla\'s list');
});

untrust();
if (!failures) fs.rmSync(TMP, {recursive: true, force: true}); else console.log(`  kept: ${TMP}`);
console.log(failures ? `${failures} failed` : 'all right');
process.exit(failures ? 1 : 0);
