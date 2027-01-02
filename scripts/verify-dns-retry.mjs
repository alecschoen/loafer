#!/usr/bin/env node
// Platforms: linux win
// Retry without private DNS (LOAF-9). Loafer resolves names with DoH in
// secure mode; a name only the local network knows fails, and its error page
// offers to ask the network instead, for that host, until Loafer quits.
//
// A DoH server of its own (https on 127.0.0.1, a throwaway certificate)
// answers every query NXDOMAIN and counts them per name; Local State points
// secure DNS at it. Then:
//   - nas.home.arpa fails: DoH was asked, and the error page has the button
//     and the line saying why. A refused connection's error page has neither.
//   - The button pressed: the page reloads without asking DoH -- its count
//     for the name stays -- and the new error page, an ordinary failure now
//     (the network's resolver doesn't know the name either), has no button.
//     A second visit skips DoH too; another name still asks it.
//   - LOAF-689: only that name. A page of nas.home.arpa -- answered here,
//     over DevTools, as nothing on the network has it -- asks for a file of
//     another name, and DoH is asked for that one; for one of its own it
//     isn't.
//   - A retry from another browser context (as a private window is) holds
//     until that context goes, and then DoH is asked for its name again.
//   - After a restart the list is empty: DoH is asked again.
//   - LOAF-360: a name whose A query answers and whose AAAA gets a server
//     failure (SERVFAIL, as Quad9 gives *.plex.direct) resolves -- its page
//     fails to connect, not to resolve -- and so does the other way round;
//     both failing, or A empty and AAAA failing, still don't resolve.
//   - LOAF-412, names that skip secure DNS: a page whose name DoH couldn't
//     find is offered in its site controls, "Use normal DNS for it", which
//     lists it and reloads without asking DoH; Settings > Privacy lists it,
//     takes "*.skip.home.arpa" and refuses a non-name; a name under it, a
//     page's or a fetch()'s, never reaches DoH, while skip.home.arpa itself
//     and other names still do; a private context the same; Remove takes
//     one off; and the list survives a restart.
//
// The DoH server does answer Chromium's own probe name, www.gstatic.com:
// unresolved, the network service DCHECKs. The error page's button is
// pressed with element.click(): headless, DevTools' mouse doesn't reach
// error pages.
//
//   node scripts/verify-dns-retry.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the DoH server). Its own browser,
// twice, on a throwaway profile. home.arpa names are local by definition
// (RFC 8375): the retries' lookups go no further than the local network.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, DOH_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-dns-retry-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Local State'), JSON.stringify({dns_over_https: {
  mode: 'secure', templates: `https://127.0.0.1:${DOH_PORT}/dns-query`}}));

// --- The DoH server: NXDOMAIN for everything, counted per name --------------------
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
                         '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
const asked = new Map();
const askedFor = name => asked.get(name) || 0;
function qname(msg) {
  const labels = []; let i = 12;
  while (i < msg.length && msg[i]) { labels.push(msg.subarray(i + 1, i + 1 + msg[i]).toString()); i += msg[i] + 1; }
  return {name: labels.join('.').toLowerCase(), end: i + 5};  // the root byte, QTYPE, QCLASS
}
// NXDOMAIN, but for the name Chromium probes a DoH server with
// (net's kDohProbeHostname): that one resolves, or the network service takes
// the server for a broken one (and, in a Dev build, DCHECKs).
const PROBE = 'www.gstatic.com';
// LOAF-360: names whose A and AAAA queries get different answers: an
// address, nothing, or a server failure. HTTPS queries for them: nothing.
const SPLIT = {
  'v4.split.example': {1: 'addr', 28: 'servfail'},
  'v6.split.example': {1: 'servfail', 28: 'addr'},
  'both.split.example': {1: 'servfail', 28: 'servfail'},
  'none.split.example': {1: 'empty', 28: 'servfail'},
};
function splitAnswer(msg, name, end) {
  const qtype = msg.readUInt16BE(end - 4);
  const act = SPLIT[name][qtype] || 'empty';
  const head = Buffer.from(msg.subarray(0, end));
  head[2] = 0x81 | (msg[2] & 0x01);
  head[3] = act === 'servfail' ? 0x82 : 0x80;       // RA; SERVFAIL or NOERROR
  head.writeUInt16BE(1, 4); head.writeUInt16BE(act === 'addr' ? 1 : 0, 6);
  head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
  if (act !== 'addr') return head;
  // 127.0.0.1 or ::1, its name a pointer to the question's.
  const rdata = qtype === 1 ? [127, 0, 0, 1] : [...new Array(15).fill(0), 1];
  return Buffer.concat([head, Buffer.from([0xc0, 0x0c, 0, qtype, 0, 1, 0, 0, 0, 60, 0, rdata.length, ...rdata])]);
}
function answer(msg) {
  const {name, end} = qname(msg);
  asked.set(name, askedFor(name) + 1);
  if (SPLIT[name]) return splitAnswer(msg, name, end);
  const isA = msg.readUInt16BE(end - 4) === 1;
  const head = Buffer.from(msg.subarray(0, end));
  head[2] = 0x81 | (msg[2] & 0x01);                 // QR, opcode 0, RD copied
  head[3] = name === PROBE ? 0x80 : 0x83;           // RA; NOERROR or NXDOMAIN
  head.writeUInt16BE(1, 4); head.writeUInt16BE(name === PROBE && isA ? 1 : 0, 6);
  head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
  if (name !== PROBE || !isA) return head;
  // One A record, 127.0.0.1, its name a pointer to the question's.
  return Buffer.concat([head, Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1])]);
}
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))}, (req, res) => {
  const reply = msg => { res.writeHead(200, {'content-type': 'application/dns-message'}); res.end(answer(msg)); };
  if (req.method === 'GET') {
    const q = new URL(req.url, 'https://x').searchParams.get('dns') || '';
    reply(Buffer.from(q.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
  } else {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => reply(Buffer.concat(chunks)));
  }
}).listen(DOH_PORT, '127.0.0.1');

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) c.onEvent?.(m);
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

async function launch(label) {
  const log = path.join(TMP, `${label}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
    // The DoH server's throwaway certificate; and no resolver rules, which
    // would answer before DNS is ever asked.
    '--ignore-certificate-errors', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await sleep(1500);
  const quit = () => quitCleanly(child, log, check, `dns retry (${label})`, () => br.send('Browser.close'));
  return {br, quit};
}

// A tab of its own (in |browserContextId|'s context if given), at |url|.
async function openTab(br, url, browserContextId) {
  const {result} = await br.send('Target.createTarget', {url: 'about:blank', ...(browserContextId ? {browserContextId} : {})});
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === result.targetId));
  const page = cdp(t.webSocketDebuggerUrl); await page.ready;
  await page.send('Page.enable');
  page.go = async u => { await page.send('Page.navigate', {url: u}); await sleep(300); };
  await page.go(url);
  return page;
}
// What the page shows: an error page's button and line, and its error code.
const state = page => page.eval(`(() => ({
  title: document.title, error: !!document.getElementById('main-frame-error'),
  button: document.getElementById('secure-dns-retry-button')?.textContent.trim() || '',
  note: document.getElementById('secure-dns-retry-note')?.textContent.trim() || '',
  code: document.querySelector('.error-code')?.textContent.trim() || ''}))()`);
const errorPage = (page, host) => until(async () => {
  const s = await state(page);
  return s?.error && s.title === host && s.code ? s : null;
}, 15000);

const NAS = 'nas.home.arpa', OTHER = 'printer.home.arpa';

// ---------------------------------------------------------------------------
console.log('a name secure DNS can\'t find');
let b = await launch('first');
let page = await openTab(b.br, `http://${NAS}/`);
let s = await errorPage(page, NAS);
check(askedFor(NAS) > 0, `DoH was asked for ${NAS} (${askedFor(NAS)} queries)`);
check(s?.button === 'Retry without private DNS', `its error page offers "Retry without private DNS" (${JSON.stringify(s?.button)}, ${s?.code})`);
check(/secure DNS provider/.test(s?.note || '') && /your own network/.test(s?.note || ''), `and says why (${JSON.stringify((s?.note || '').slice(0, 60))}…)`);

const refused = await openTab(b.br, `http://127.0.0.1:${DOH_PORT + 1}/`);  // nothing listens
const r = await until(async () => { const x = await state(refused); return x?.error && x.code ? x : null; }, 15000);
check(!!r && !r.button && !r.note, `a refused connection's error page has neither (${r?.code})`);

// LOAF-360: one address query's server failure. Resolved, the page is
// refused (nothing listens on that port); not, it's not resolved.
for (const [host, resolves, what] of [
  ['v4.split.example', true, 'A answered, AAAA a server failure'],
  ['v6.split.example', true, 'AAAA answered, A a server failure'],
  ['both.split.example', false, 'both a server failure'],
  ['none.split.example', false, 'A empty, AAAA a server failure'],
]) {
  const p = await openTab(b.br, `http://${host}:${DOH_PORT + 1}/`);
  const x = await errorPage(p, host);
  const code = x?.code || '';
  check(resolves ? /CONNECTION_REFUSED/.test(code) : /NAME_NOT_RESOLVED/.test(code),
        `${what}: the name ${resolves ? 'resolves, and the page is refused' : "still doesn't resolve"} (${code || 'no error page'}; DoH asked ${askedFor(host)} times)`);
  await b.br.send('Target.closeTarget', {targetId: (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes(host))?.id});
  p.close();
}
refused.close();

console.log('the retry');
const before = askedFor(NAS);
// The button itself clicked: its handler, through the page's controller.
// Not a DevTools mouse press: headless, those don't reach an error page --
// Chromium's own Reload button ignores them the same way.
await page.eval(`document.getElementById('secure-dns-retry-button').click(), 1`);
// The reload: a new error page, an ordinary failure now.
s = await until(async () => { const x = await state(page); return x?.error && x.code && !x.button ? x : null; }, 20000);
check(!!s, `pressed, the page reloads to an ordinary failure, no button (${s?.code})`);
await sleep(1000);
check(askedFor(NAS) === before, `and DoH wasn't asked for ${NAS} again (${before} -> ${askedFor(NAS)})`);
await page.go('about:blank');
await page.go(`http://${NAS}/`);
s = await errorPage(page, NAS);
await sleep(500);
check(askedFor(NAS) === before && !s?.button, `a second visit skips DoH too (${askedFor(NAS)} queries; button ${JSON.stringify(s?.button)})`);
await page.go(`http://${OTHER}/`);
s = await errorPage(page, OTHER);
check(askedFor(OTHER) > 0 && s?.button === 'Retry without private DNS', `another name still asks DoH, and gets the button (${askedFor(OTHER)} queries)`);

console.log('that name alone (LOAF-689)');
{
  page.onEvent = m => {
    if (m.method !== 'Fetch.requestPaused') return;
    page.send('Fetch.fulfillRequest', {requestId: m.params.requestId, responseCode: 200,
      responseHeaders: [{name: 'content-type', value: 'text/html'}], body: Buffer.from('<!doctype html><title>the nas</title>nas').toString('base64')});
  };
  // https too: that is tried first.
  await page.send('Fetch.enable', {patterns: [{urlPattern: `*://${NAS}/`}]});
  await page.go(`http://${NAS}/`);
  check(!!await until(async () => (await state(page))?.title === 'the nas'), `a page of ${NAS} is there`);
  const nasBefore = askedFor(NAS);
  await page.eval(`Promise.all(['https://stranger.home.arpa/x', 'https://${NAS}:${DOH_PORT + 1}/y'].map(u => fetch(u, {mode: 'no-cors'}).catch(() => 0))).then(() => 1)`);
  await sleep(1000);
  check(askedFor('stranger.home.arpa') > 0, `another name its page loads from is still asked over DoH (${askedFor('stranger.home.arpa')} queries)`);
  check(askedFor(NAS) === nasBefore, `its own isn't (${nasBefore} -> ${askedFor(NAS)})`);
  await page.send('Fetch.disable');
  await page.go('about:blank');
}

console.log('the list is for this session');
const {result: ctx} = await b.br.send('Target.createBrowserContext');
const AWAY = 'camera.home.arpa';
const otr = await openTab(b.br, `http://${AWAY}/`, ctx.browserContextId);
s = await errorPage(otr, AWAY);
const awayBefore = askedFor(AWAY);
check(awayBefore > 0 && s?.button === 'Retry without private DNS', `another browser context: DoH is asked for ${AWAY}, and its page has the button (${awayBefore} queries)`);
await otr.eval(`document.getElementById('secure-dns-retry-button').click(), 1`);
s = await until(async () => { const x = await state(otr); return x?.error && x.code && !x.button ? x : null; }, 20000);
await sleep(800);
check(!!s && askedFor(AWAY) === awayBefore, `pressed there, DoH isn't asked again (${awayBefore} -> ${askedFor(AWAY)})`);
otr.close();
await b.br.send('Target.disposeBrowserContext', {browserContextId: ctx.browserContextId});
await sleep(1000);
await page.go(`http://${AWAY}/`);
s = await errorPage(page, AWAY);
check(askedFor(AWAY) > awayBefore && s?.button === 'Retry without private DNS', `once that context is gone, so is its retry: DoH is asked for ${AWAY} again (${awayBefore} -> ${askedFor(AWAY)})`);
page.close();
await b.quit();

const atRestart = askedFor(NAS);
b = await launch('second');
page = await openTab(b.br, `http://${NAS}/`);
s = await errorPage(page, NAS);
check(askedFor(NAS) > atRestart && s?.button === 'Retry without private DNS', `after a restart DoH is asked again, and the button is back (${atRestart} -> ${askedFor(NAS)})`);

console.log('names that skip secure DNS (LOAF-412)');
{
  const connectTo = async pred => {
    const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(pred));
    if (!t) return null;
    const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c;
  };
  // The site controls of the tab on screen, NAS's error page.
  const side = await connectTo(x => (x.url || '').startsWith('chrome://loafer-sidebar'));
  await side.eval(`document.querySelector('#site-controls').click(), 1`);
  const panel = await connectTo(x => (x.url || '').startsWith('chrome://loafer-sitecontrols'));
  const offered = await until(() => panel?.eval(`!document.querySelector('#dns').hidden &&
      [...document.querySelectorAll('#dns .dns-name')].map(n => n.dataset.name).join(',')`), 8000);
  check(offered === NAS, `the site controls offer ${NAS}, which secure DNS couldn't find (${offered})`);
  const atUse = askedFor(NAS);
  await panel?.eval(`document.querySelector('#dns .dns-name[data-name="${NAS}"] .dns-use').click(), 1`);
  s = await until(async () => { const x = await state(page); return x?.error && x.code && !x.button ? x : null; }, 20000);
  await sleep(1000);
  check(!!s && askedFor(NAS) === atUse, `"Use normal DNS for it" reloads it without asking DoH (${s?.code}; ${atUse} -> ${askedFor(NAS)})`);
  panel?.close();

  const set = await openSettingsWindow(PORT, {group: 'privacy'});
  const names = () => set.eval(`[...document.querySelectorAll('#dns-skips .dns-skip')].map(r => r.dataset.name).join(',')`);
  check(await until(async () => (await names()) === NAS), `Settings > Privacy lists it (${await names()})`);
  const typeName = async v => {
    await set.eval(`(() => { const i = document.getElementById('dns-skip-input'); i.value = ${JSON.stringify(v)};
        document.getElementById('dns-skip-add').click(); return 1; })()`);
    await sleep(500);
  };
  await typeName('http://not a name/');
  check(await set.eval(`!document.getElementById('dns-skip-error').hidden`) && (await names()) === NAS,
        'something that isn\'t a name is refused, with a line why');
  await typeName('*.Skip.home.arpa');
  check(!!await until(async () => (await names()) === `${NAS},*.skip.home.arpa`), `"*.skip.home.arpa" added, in lower case (${await names()})`);

  for (const n of ['a.skip.home.arpa', 'f.skip.home.arpa', 'skip.home.arpa', 'g.other.home.arpa']) asked.delete(n);
  await page.go('http://a.skip.home.arpa/');
  await errorPage(page, 'a.skip.home.arpa');
  await page.go('about:blank');
  await page.eval(`Promise.all(['http://f.skip.home.arpa/', 'http://g.other.home.arpa/', 'http://skip.home.arpa/']
      .map(u => fetch(u, {mode: 'no-cors'}).catch(() => 0))).then(() => 1)`);
  await sleep(1500);
  check(!askedFor('a.skip.home.arpa') && !askedFor('f.skip.home.arpa'),
        `a page and a fetch() under *.skip.home.arpa never ask DoH (${askedFor('a.skip.home.arpa')}, ${askedFor('f.skip.home.arpa')})`);
  check(askedFor('g.other.home.arpa') > 0 && askedFor('skip.home.arpa') > 0,
        `another name's fetch() does, and so does skip.home.arpa itself (${askedFor('g.other.home.arpa')}, ${askedFor('skip.home.arpa')})`);
  const {result: ctx2} = await b.br.send('Target.createBrowserContext');
  const otr2 = await openTab(b.br, 'http://p.skip.home.arpa/', ctx2.browserContextId);
  await errorPage(otr2, 'p.skip.home.arpa');
  check(!askedFor('p.skip.home.arpa'), 'a private context skips it too: the list is the browser\'s');
  otr2.close();
  await b.br.send('Target.disposeBrowserContext', {browserContextId: ctx2.browserContextId});
  await set.eval(`document.querySelector('#dns-skips .dns-skip[data-name="${NAS}"] button').click(), 1`);
  check(!!await until(async () => (await names()) === '*.skip.home.arpa'), `Remove takes ${NAS} off (${await names()})`);
  await closeSettingsWindow(set);
  side?.close();
}
page.close();
await b.quit();

b = await launch('third');
asked.delete('r.skip.home.arpa');
page = await openTab(b.br, 'http://r.skip.home.arpa/');
await errorPage(page, 'r.skip.home.arpa');
check(!askedFor('r.skip.home.arpa'), 'after a restart "*.skip.home.arpa" still skips DoH');
page.close();
await b.quit();

console.log(failures ? `\n${failures} dns-retry check(s) failed` : '\nall dns-retry checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
