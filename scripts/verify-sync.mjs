#!/usr/bin/env node
// Timeout: 900
// Sync between your devices (LOAF-428 to LOAF-431), end to end: the meeting
// point (server/sync, built here and run on loopback) and real browsers.
//
//  - Set up from Settings > Your data > Sync: a meeting point and its
//    password; a wrong password is refused by the meeting point. A has an
//    extension watching every request, which once aborted Connect.
//  - Pairing: a code on A, typed on B, six digits the same on both; "They
//    don't match" stops it on both; a code no one shows fails; then paired,
//    each lists the other.
//  - Pairing's lock-in (LOAF-639), A against a stand-in for the other
//    device that speaks the protocol page's messages: done right, A shows the
//    digits it works out itself; a number that doesn't fit its seal, a second
//    seal and an older Loafer's hello each end the pairing, with no digits.
//  - Spaces: A's reach B as they pair; spaces made on each apart reach the
//    other live; one deleted on A goes on B; a pin added on B reaches A.
//  - Settings: one changed on A reaches B; the ad blocker switched off on B
//    stays on A (only towards stronger).
//  - Site settings: a site blocked on A is blocked on B; one allowed on A
//    isn't allowed on B.
//  - Site searches (LOAF-691, LOAF-693, LOAF-701): one added, changed or
//    removed reaches the other by itself, the newest change winning, and then
//    both are quiet; one Chromium picked up from a site visited stays on its
//    own device, unless it's the default.
//  - Open tabs: A's tab in B's @tabs under "On Laptop", opened as a copy.
//  - The same tabs everywhere (LOAF-437), off to start: switched on on
//    both, a tab opened on one opens on the other asleep, never loaded
//    there; closed, it closes there; the one on screen there waits, with
//    its note, and closes once it's left.
//  - History, off to start: A's pages not on B; switched on on both, they
//    are, and a page removed on A goes on B. It stays out when a device
//    that hadn't heard sends its list, also with three devices, and when
//    only one day's visits were removed (LOAF-703). A page sent before its
//    title was known gets it with a later sync (LOAF-704).
//  - An unpaired device C on the same meeting point gets nothing; A
//    removing B stops their sync.
//  - The order of a space's pins and folders stays each device's own (LOAF-628):
//    through each of pairing's three setups, and a pin renamed on the other
//    device.
//  - Relay only (with Docker: coturn on loopback): A and B relaunched with
//    --loafer-sync-relay-only still sync. The meeting point's relay passes last
//    40 s here: past that the link still works, and once the relay restarts it
//    comes back, with new passes (LOAF-640).
//  - Home network (LOAF-431), no meeting point running: D and E pair and
//    sync on their own.
//
// Also:
//   - after the code, the device that typed it asks whose setup to keep,
//     each choice listing the spaces that come and go; "Use this device's"
//     makes the other like it, and Undo there puts its spaces back
//     (LOAF-433);
//   - a device's row says what arrived, and lists it (LOAF-436);
//   - a site A keeps from clearing on quit is offered in B's Privacy, and
//     kept on Keep (LOAF-434);
//   - a pin's icon comes over, and B never fetches it (LOAF-435);
//   - the sidebar's width stays each device's own, and a private window's
//     tab is never sent.
// VERIFY_SYNC_ONLY=lan, order, history or relay runs that part alone, VERIFY_SYNC_DEBUG=1
// logs more. Skipped without Go; the relay part without Docker.
//
//   node scripts/verify-sync.mjs <loafer binary> <port>
//
// Ports: <port>..+4 the browsers' DevTools, +5 the meeting point, +6 the
// test pages, +7 TURN, +8 the home network's group (on the loopback
// interface, --loafer-sync-lan-loopback). Headless has no file
// dialog: --loafer-transfer-file, as verify-profile-transfer's, is how the
// check reads each browser's state back -- its own plain export.
import {execFileSync, spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {blank, encodePng} from './lib/png-write.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const MEET = PORT + 5, SITE = `http://127.0.0.1:${PORT + 6}`, TURN = PORT + 7, LAN = PORT + 8;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-sync-'));
const PASSWORD = crypto.randomBytes(16).toString('hex');
const TURN_SECRET = crypto.randomBytes(24).toString('hex');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(250); }
  return false;
}

// Every page links a solid red icon (LOAF-435): a synced pin should show it
// on a device that never visited the page, and never fetch it there.
const ICON = encodePng(blank(16, 16, [255, 0, 0, 255]));
let iconFetches = 0;
const pageHits = new Map();
let lateDone = () => {};
http.createServer((req, res) => {
  pageHits.set(req.url, (pageHits.get(req.url) || 0) + 1);
  if (req.url === '/icon.png') {
    iconFetches++;
    res.writeHead(200, {'content-type': 'image/png'});
    res.end(ICON);
    return;
  }
  // The site's own search, for Chromium to pick up from its front page.
  if (req.url === '/search.xml') {
    res.writeHead(200, {'content-type': 'application/opensearchdescription+xml'});
    res.end(`<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>Picked up</ShortName>
        <Url type="text/html" template="${SITE}/find?q={searchTerms}"/></OpenSearchDescription>`);
    return;
  }
  res.writeHead(200, {'content-type': 'text/html'});
  // Loading until lateDone(): the history takes a title only until 5 s after.
  if (req.url === '/late') {
    res.write(`<!doctype html><p>${req.url}${' '.repeat(2048)}`);
    lateDone = () => res.end();
    return;
  }
  res.end(`<!doctype html><title>Page ${req.url.slice(1)}</title>${req.url === '/' ? '<link rel="search" type="application/opensearchdescription+xml" href="/search.xml">' : ''}<link rel="icon" href="/icon.png"><p>${req.url}`);
}).listen(PORT + 6, '127.0.0.1');

// --- the meeting point, and the relay -------------------------------------------------
const children = [];
process.on('exit', () => { for (const c of children) try { c.kill('SIGKILL'); } catch {} });
process.on('SIGTERM', () => process.exit(1));
const docker = (() => { try { execFileSync('docker', ['info'], {stdio: 'ignore'}); return true; } catch { return false; } })();
const TURN_NAME = `loafer-sync-verify-${PORT}`;
// The relay the server runs (server/sync/compose.yaml), with its config: a
// test pinned to its own coturn drifted from both (4.7 refused 4.18's conf).
const TURN_IMAGE = fs.readFileSync(path.join(REPO, 'server/sync/compose.yaml'), 'utf8')
  .match(/image:\s*(coturn\/coturn:\S+)/)[1];
if (docker) {
  try { execFileSync('docker', ['rm', '-f', TURN_NAME], {stdio: 'ignore'}); } catch {}
  execFileSync('docker', ['run', '--rm', '-d', '--name', TURN_NAME, '--network', 'host',
    '-v', `${REPO}/server/sync/turnserver.conf:/etc/coturn/turnserver.conf:ro`, TURN_IMAGE,
    '-c', '/etc/coturn/turnserver.conf', `--static-auth-secret=${TURN_SECRET}`, '--realm=127.0.0.1',
    // No certificate: no TLS (DTLS is off unless asked for, since 4.10).
    '--no-tls', '--listening-ip=127.0.0.1', '--relay-ip=127.0.0.1',
    // Ports of its own: a real relay on this machine has 3478 and
    // 49160-49200 (the ones docs/sync-server.md suggests).
    `--listening-port=${TURN}`, '--min-port=49350', '--max-port=49390',
    // Both browsers' relays are on this computer: let them reach each other.
    '--allowed-peer-ip=127.0.0.1', '--allow-loopback-peers'], {stdio: 'ignore'});
  process.on('exit', () => { try { execFileSync('docker', ['rm', '-f', TURN_NAME], {stdio: 'ignore'}); } catch {} });
}
try { execFileSync('go', ['version'], {stdio: 'ignore'}); } catch {
  console.log('  skip verify-sync: no Go to build the meeting point'); process.exit(0);
}
const syncd = path.join(TMP, 'syncd');
execFileSync('go', ['build', '-o', syncd, '.'], {cwd: path.join(REPO, 'server/sync'), stdio: 'inherit'});
let meeting = null;
function startMeeting(env = {}) {
  const log = fs.openSync(path.join(TMP, 'syncd.log'), 'a');
  meeting = spawn(syncd, [], {stdio: ['ignore', log, log], env: {...process.env,
    SYNC_HOST: `127.0.0.1:${MEET}`, SYNC_LISTEN: `127.0.0.1:${MEET}`, SYNC_PASSWORD: PASSWORD,
    ...(process.env.VERIFY_SYNC_DEBUG ? {SYNC_LOG: 'debug'} : {}),
    ...(docker ? {SYNC_TURN_SECRET: TURN_SECRET, SYNC_TURN_URLS: `turn:127.0.0.1:${TURN}?transport=udp`} : {}), ...env}});
  children.push(meeting);
}
startMeeting();
if (!await until(() => fetch(`http://127.0.0.1:${MEET}/healthz`).then(r => r.ok), 20000)) {
  console.log('  FAIL the meeting point never came up'); process.exit(1);
}

// --- the browsers -------------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
const targets = async port => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

// An extension that watches every request, as Proton Pass does: with one,
// every WebSocket goes through extensions' webRequest proxy, which aborted
// the Dev build on the sync page's (LOAF-428, 2026-11-04). A loads it.
const WATCHER = path.join(TMP, 'watcher');
fs.mkdirSync(WATCHER);
fs.writeFileSync(path.join(WATCHER, 'manifest.json'), JSON.stringify({
  manifest_version: 3, name: 'Request watcher', version: '1', permissions: ['webRequest'],
  host_permissions: ['<all_urls>'], background: {service_worker: 'bg.js'}}));
fs.writeFileSync(path.join(WATCHER, 'bg.js'),
                 `chrome.webRequest.onBeforeRequest.addListener(() => {}, {urls: ['<all_urls>']});`);

async function launch(name, port, prefs, extra = []) {
  const profile = path.join(TMP, name);
  if (!fs.existsSync(profile)) {
    fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
    fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(prefs));
    fs.writeFileSync(path.join(profile, 'Local State'), '{}');
  }
  const file = path.join(TMP, `${name}.loafer`);
  const logPath = path.join(profile, 'chrome.log');
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--loafer-transfer-file=${file}`, `--loafer-sync-lan-port=${LAN}`,
    // The group on the loopback interface: off the real network, and through
    // a firewall that drops multicast from it (firewalld's default).
    '--loafer-sync-lan-loopback', ...(name === 'a' ? [`--load-extension=${WATCHER}`] : []),
    ...(process.env.VERIFY_SYNC_DEBUG ? ['--enable-logging=stderr', '--log-level=0'] : []), ...extra, `${SITE}/start-${name}`,
  ], {stdio: ['ignore', fs.openSync(logPath, 'a'), fs.openSync(logPath, 'a')]});
  children.push(child);
  if (!await until(() => fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.ok), 30000)) {
    console.log(`  FAIL ${name}'s browser never came up`); process.exit(1);
  }
  await sleep(2000);
  const b = {name, child, logPath, file, port};
  b.settings = await openSettingsWindow(port, {group: 'data'});
  const sb = (await targets(port)).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  b.sidebar = cdp(sb.webSocketDebuggerUrl); await b.sidebar.ready;
  b.sheet = spaceSheet(expr => b.sidebar.eval(expr));
  return b;
}
async function quit(b) {
  await closeSettingsWindow(b.settings).catch(() => {});
  b.sidebar.close();
  const br = cdp((await (await fetch(`http://127.0.0.1:${b.port}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await quitCleanly(b.child, b.logPath, check, b.name, () => br.send('Browser.close'));
}

const space = (name, color, pins = []) => ({id: 0, name, emoji: '', color, color2: '', text: 'auto', folders: [],
                                             pins: pins.map((p, i) => ({id: 100 + i, url: `${SITE}/${p}`, title: p, folder: 0, pos: i}))});
const seed = spaces => ({loafer: {spaces: {folders_v2: true, next_id: 200, favorites: [],
                                           spaces: spaces.map((s, i) => ({...s, id: i + 1}))}}});

// Settings > Your data > Sync, as a person drives it.
const ev = (b, expr) => b.settings.eval(expr);
const text = (b, sel) => ev(b, `document.querySelector('${sel}')?.textContent || ''`);
const shown = (b, sel) => ev(b, `(() => { const e = document.querySelector('${sel}'); return !!e && !e.closest('[hidden]'); })()`);
const click = (b, sel) => ev(b, `(() => { const e = document.querySelector('${sel}'); if (!e) return false; e.click(); return true; })()`);
const setValue = (b, sel, v) => ev(b, `(() => { const i = document.querySelector('${sel}'); i.value = ${JSON.stringify(v)};
    i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()`);
const stage = b => ev(b, `document.querySelector('#sync-pairing')?.dataset.stage || ''`);
const devices = b => ev(b, `[...document.querySelectorAll('#sync-devices .sync-device')].map(d => d.querySelector('.row-label').textContent)`);
const part = (b, name) => ev(b, `document.querySelector('#sync-part-${name}').classList.contains('on')`);

async function setUp(b, {server = `ws://127.0.0.1:${MEET}`, password = PASSWORD, name}) {
  await until(() => shown(b, '#sync-server'));
  await setValue(b, '#sync-server', server);
  await setValue(b, '#sync-password', password);
  await click(b, '#sync-connect');
  await until(() => shown(b, '#sync-card'));
  if (name) await setValue(b, '#sync-name', name);
}
const connected = b => until(async () => /^Connected to /.test(await text(b, '#sync-status')), 20000);

async function pair(a, b, {match = true, setup = 'both'} = {}) {
  await until(() => ev(a, `!document.querySelector('#sync-pair').disabled`));
  await click(a, '#sync-pair');
  const code = await until(async () => { const c = await text(a, '#sync-pair-big'); return /^[a-z]+-[a-z]+-\d\d$/.test(c) && c; });
  await click(b, '#sync-enter-code');
  await setValue(b, '#sync-code-input', code);
  await click(b, '#sync-code-go');
  const da = await until(async () => await stage(a) === 'compare' && text(a, '#sync-pair-big'));
  const db = await until(async () => await stage(b) === 'compare' && text(b, '#sync-pair-big'));
  if (!match) {
    await click(b, '#sync-nomatch');
    return {code, da, db, a: await until(async () => await stage(a) === 'failed' && text(a, '#sync-pairing')),
            b: await until(async () => await stage(b) === 'failed' && text(b, '#sync-pairing'))};
  }
  await click(a, '#sync-match');
  await click(b, '#sync-match');
  // Whose setup (LOAF-433): asked on the device that typed the code; the
  // other waits.
  const asked = await until(async () => await stage(b) === 'setup' &&
                                        await ev(b, `document.querySelectorAll('#sync-choices .sync-choice').length === 3`), 20000);
  const waiting = await stage(a) === 'setup-wait';
  const choices = asked && await setupChoices(b);
  if (asked) {
    await ev(b, `document.querySelector('#sync-choices .sync-choice[data-id="${setup}"]').click(), 1`);
    await click(b, '#sync-setup-go');
  }
  return {code, da, db, asked: !!asked, waiting, choices,
          a: await until(async () => await stage(a) === 'done', 20000),
          b: await until(async () => await stage(b) === 'done', 20000)};
}
// The other device's part of pairing, as server/sync/PROTOCOL.md has it, with
// a key of its own (LOAF-639). |how|: 'right', or the one thing it does
// otherwise: 'number' (one that doesn't fit its seal), 'seals' (two of them),
// 'old' (a Loafer from before the lock-in). What A then shows.
async function pairWithStandIn(a, how) {
  await until(() => ev(a, `!document.querySelector('#sync-pair').disabled`));
  await click(a, '#sync-pair');
  const code = await until(async () => { const c = await text(a, '#sync-pair-big'); return /^[a-z]+-[a-z]+-\d\d$/.test(c) && c; });
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  const mine = publicKey.export({type: 'spki', format: 'der'}).subarray(-32);
  const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map(p => Buffer.from(p)))).digest();
  const sign = (...parts) => crypto.sign(null, Buffer.concat(parts.map(p => Buffer.from(p))), privateKey).toString('base64');
  const room = sha(code).toString('hex');
  const number = crypto.randomBytes(32);
  let theirs, seal, theirSeal, digits = '';
  const ws = new WebSocket(`ws://127.0.0.1:${MEET}/v1/ws`);
  const send = m => ws.send(JSON.stringify(m));
  const say = data => send({t: 'pair-msg', data});
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data), d = m.data || {};
    if (m.t === 'challenge') {
      send({t: 'hello', key: mine.toString('base64'), password: PASSWORD,
            sig: sign('loafer-sync-v1\0', `127.0.0.1:${MEET}`, '\0', Buffer.from(m.nonce, 'base64'))});
    } else if (m.t === 'welcome') {
      send({t: 'pair-join', room});
    } else if (m.t === 'pair-peer') {
      theirs = Buffer.from(m.key, 'base64');
      seal = sha('loafer-commit-v1\0', mine, theirs, '\0', room, '\0', number);
      if (how === 'old') {
        say({t: 'hello', name: 'Stand-in', sig: sign('loafer-pair-v1\0', mine, theirs, '\0', room)});
        return;
      }
      say({t: 'commit', commit: seal.toString('base64')});
      if (how === 'seals') say({t: 'commit', commit: crypto.randomBytes(32).toString('base64')});
    } else if (m.t === 'pair-msg' && d.t === 'commit') {
      theirSeal = Buffer.from(d.commit, 'base64');
      if (how === 'old' || how === 'seals') return;
      say({t: 'hello', name: 'Stand-in', nonce: (how === 'number' ? crypto.randomBytes(32) : number).toString('base64'),
           sig: sign('loafer-pair-v2\0', mine, theirs, '\0', room, '\0', seal, theirSeal)});
    } else if (m.t === 'pair-msg' && d.t === 'hello') {
      const n = Buffer.from(d.nonce, 'base64');
      if (!sha('loafer-commit-v1\0', theirs, mine, '\0', room, '\0', n).equals(theirSeal)) return;
      const both = [Buffer.concat([mine, number]), Buffer.concat([theirs, n])].sort(Buffer.compare);
      const six = String(sha('loafer-sas-v2\0', ...both, '\0', code).readUInt32BE(0) % 1000000).padStart(6, '0');
      digits = `${six.slice(0, 3)} · ${six.slice(3)}`;
    }
  });
  const end = await until(async () => { const s = await stage(a); return (s === 'compare' || s === 'failed') && s; });
  const out = {end, digits, big: end === 'compare' ? await text(a, '#sync-pair-big') : '', says: await text(a, '#sync-pairing'),
               hint: await shown(a, '#sync-pair-hint')};
  if (end === 'compare') {
    await click(a, '#sync-nomatch');
    await until(async () => await stage(a) === 'failed');
  }
  ws.close();
  return out;
}
// The setup step's choices, each with what it says it changes.
async function setupChoices(b) {
  const out = {initial: await ev(b, `document.querySelector('.sync-choice.on')?.dataset.id`)};
  for (const id of ['theirs', 'mine', 'both']) {
    await ev(b, `document.querySelector('#sync-choices .sync-choice[data-id="${id}"]').click(), 1`);
    await sleep(150);
    out[id] = await ev(b, `({selected: document.querySelector('.sync-choice.on')?.dataset.id,
        go: document.querySelector('#sync-setup-go').textContent,
        lines: [...document.querySelectorAll('#sync-setup-preview .sync-preview-line')].map(l => l.dataset.sign + l.textContent.slice(1))})`);
  }
  await ev(b, `document.querySelector('#sync-choices .sync-choice[data-id="theirs"]').click(), 1`);
  return out;
}

// Its state, from its own plain export (Settings > Your data > Export).
async function state(b) {
  const locked = await ev(b, `document.querySelector('#data-lock').classList.contains('on')`);
  if (locked) await click(b, '#data-lock-row');
  try { fs.unlinkSync(b.file); } catch {}
  await click(b, '#data-export');
  await until(async () => /^Saved/.test(await text(b, '#data-export-result')) && fs.existsSync(b.file), 30000);
  await ev(b, `document.querySelector('#data-export-result').textContent = '', 1`);
  return JSON.parse(fs.readFileSync(b.file, 'utf8'));
}
const spaceNames = st => (st.spaces?.spaces || []).map(s => s.name).sort();
const pinsOf = (st, name) => ((st.spaces?.spaces || []).find(s => s.name === name)?.pins || []).map(p => p.url.replace(SITE, ''));
async function waitState(b, fn, ms = 20000) {
  let last = null;
  const ok = await until(async () => { last = await state(b); return fn(last); }, ms);
  return {ok: !!ok, st: last};
}
// An import that changes this device: a file of its own, merged.
async function importMerge(b, data) {
  fs.writeFileSync(b.file, JSON.stringify({format: 'loafer-profile', version: 1, created: Date.now(),
                                           made_by: '0.0.0', ...data}));
  await click(b, '#data-import');
  await until(() => shown(b, '#data-preview-what'), 20000);
  await click(b, '#data-mode-merge');
  // What it changes of the privacy here is wanted too: left off, the check
  // would set nothing up, and what must not sync couldn't fail (LOAF-685).
  await ev(b, `document.querySelectorAll('[id^="data-privacy-"].toggle').forEach(x => x.click()), 1`);
  await click(b, '#data-apply');
  const r = await until(async () => { const t = await text(b, '#data-import-result'); return /^(Imported|Nothing)/.test(t) && t; }, 20000);
  await ev(b, `document.querySelector('#data-import-result').textContent = '', 1`);
  return r;
}
// The command bar's @scope, typed, and its rows.
async function scopeRows(b, scope, typed) {
  await b.sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
  const t = await until(async () => (await targets(b.port)).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
  const bar = cdp(t.webSocketDebuggerUrl); await bar.ready;
  await until(() => bar.eval(`document.visibilityState === 'visible'`));
  await sleep(700);
  const type = v => bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(v)};
      i.setSelectionRange(i.value.length, i.value.length); i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await type(`@${scope.slice(0, 2)}`);
  await sleep(400);
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true})), 1`);
  await sleep(400);
  await type(typed);
  await sleep(1200);
  const rows = await bar.eval(`[...document.querySelectorAll('#results > *')].map(r => r.classList.contains('device-head') ?
      {head: r.textContent} : {main: r.querySelector('.main')?.textContent, desc: r.querySelector('.desc')?.textContent,
                                kind: r.querySelector('.kind')?.textContent})`);
  return {bar, rows};
}
const escBar = async bar => {
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  await sleep(400);
  bar.close();
};
async function openPage(b, url) {
  // The whole address encoded: /json/new reads it as one query parameter.
  const t = await (await fetch(`http://127.0.0.1:${b.port}/json/new?${encodeURIComponent(url)}`, {method: 'PUT'})).json();
  await sleep(1500);
  return t;
}

// VERIFY_SYNC_ONLY=lan, order, history or relay runs that section alone.
const only = process.env.VERIFY_SYNC_ONLY || '';
let p, w, st;
if (!only) {
  // ===== A and B: set up, pair ==============================================================
  console.log('>> setting up');
  const A = await launch('a', PORT, seed([space('Home', '#2fda85', ['home-pin'])]));
  const B = await launch('b', PORT + 1, seed([space('Work', '#4ea6dc', ['work-pin'])]));
  check(await shown(A, '#sync-server') && !(await shown(A, '#sync-enabled')),
        'with no meeting point set, Settings asks for one and nothing else');
  check(await shown(A, '#sync-lan-only'), 'and offers the home network alone');
  await setUp(A, {password: 'not-the-password-0000', name: 'Laptop'});
  check(!!await until(async () => /password/.test(await text(A, '#sync-status')), 15000),
        `a wrong password is refused by the meeting point (${await text(A, '#sync-status')})`);
  await click(A, '#sync-change');
  await setUp(A, {name: 'Laptop'});
  await setUp(B, {name: 'Desktop'});
  check(!!await connected(A) && !!await connected(B), 'both connect to the meeting point');
  {
    const on = [];
    for (const name of ['spaces', 'favorites', 'settings', 'sites', 'tabs', 'extensions', 'history']) {
      if (await part(A, name)) on.push(name);
    }
    check(on.join() === 'spaces,favorites,settings,sites,tabs,extensions', `every part on to start but History (${on})`);
  }

  console.log('>> pairing');
  p = await pair(A, B, {match: false});
  check(/^\d{3} · \d{3}$/.test(p.da) && p.da === p.db, `the same six digits on both (${p.da} / ${p.db})`);
  check(/didn.t match|don.t match/.test(p.a) && /didn.t match/.test(p.b),
        `"They don't match" stops it on both (A: ${p.a.slice(0, 60)}, B: ${p.b.slice(0, 60)})`);
  await click(B, '#sync-enter-code');
  await setValue(B, '#sync-code-input', 'acorn-acorn-00');
  await click(B, '#sync-code-go');
  check(!!await until(async () => await stage(B) === 'failed' && /No device is showing/.test(await text(B, '#sync-pairing'))),
        'a code no one shows fails');
  {
    let r = await pairWithStandIn(A, 'right');
    check(r.end === 'compare' && !!r.digits && r.big === r.digits, `the digits are the protocol page's (${r.big} / ${r.digits})`);
    check(r.hint && /No digits on your other device\? Then click They don't match\./.test(r.says), 'with what to do when the other device shows none');
    r = await pairWithStandIn(A, 'number');
    check(r.end === 'failed' && /couldn't prove its key/.test(r.says) && !r.hint, `a number that doesn't fit its seal ends the pairing (${r.end}: ${r.says.slice(0, 70)})`);
    r = await pairWithStandIn(A, 'seals');
    check(r.end === 'failed' && /couldn't prove its key/.test(r.says), `a second seal ends it (${r.end}: ${r.says.slice(0, 70)})`);
    r = await pairWithStandIn(A, 'old');
    check(r.end === 'failed' && /older Loafer\. Update it, then pair again/.test(r.says), `an older Loafer is refused, saying to update it (${r.end}: ${r.says.slice(0, 80)})`);
  }
  p = await pair(A, B);
  check(p.asked && p.waiting, 'then the device that typed the code asks whose setup to keep, and the other waits');
  check(p.choices?.initial === 'theirs', `"Use Laptop's" chosen to start (${p.choices?.initial})`);
  {
    const t = p.choices?.theirs?.lines || [], m = p.choices?.mine?.lines || [], b = p.choices?.both?.lines || [];
    check(t.includes('+Home, with 1 pin') && t.includes('-Work, with 1 pin') && /Laptop/.test(p.choices.theirs.go),
          `"Use Laptop's" lists Home arriving and Work going here (${t.join(' | ')})`);
    check(m.includes('+Work, with 1 pin') && m.includes('-Home, with 1 pin'),
          `"Use this device's" lists Work arriving and Home going on Laptop (${m.join(' | ')})`);
    check(b.includes('+Home, with 1 pin') && !b.some(l => l.startsWith('-')),
          `"Combine both" adds Home and takes nothing away (${b.join(' | ')})`);
  }
  check(p.a && p.b && p.da === p.db, `combined: paired, both saying so (${p.da})`);
  check(!!await until(async () => (await devices(A)).includes('Desktop') && (await devices(B)).includes('Laptop')),
        `each lists the other (${await devices(A)} / ${await devices(B)})`);

  console.log('>> spaces');
  w = await waitState(B, st => spaceNames(st).includes('Home'));
  check(w.ok && pinsOf(w.st, 'Home').includes('/home-pin'), `A's space and its pin reach B as they pair (${spaceNames(w.st)})`);
  w = await waitState(A, st => spaceNames(st).includes('Work'));
  check(w.ok && pinsOf(w.st, 'Work').includes('/work-pin'), `and B's reach A (${spaceNames(w.st)})`);
  await A.sheet.create('Garden', {color: '#e0a458'});
  await B.sheet.create('Office', {color: '#232E3E'});
  w = await waitState(B, st => spaceNames(st).includes('Garden'));
  check(w.ok, `a space made on A reaches B live (${spaceNames(w.st)})`);
  {
    const sub = await text(B, '#sync-devices .sync-device .row-sub');
    await click(B, '#sync-devices .sync-more');
    const lines = await ev(B, `[...document.querySelectorAll('.sync-got-line')].map(l => l.textContent)`);
    check(/changed/.test(sub) && lines?.some(l => /Space Garden/.test(l)),
          `B's row for Laptop says what arrived, and lists it (${sub} | ${lines?.join(', ')})`);
  }
  w = await waitState(A, st => spaceNames(st).includes('Office'));
  check(w.ok, `and one made on B reaches A (${spaceNames(w.st)})`);
  await A.sidebar.eval(`document.querySelector('#spaces .sp[title="Office"]').click(), 1`);
  await A.sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Office'`);
  await A.sheet.remove();
  w = await waitState(B, st => !spaceNames(st).includes('Office'));
  check(w.ok, `deleted on A, it goes on B (${spaceNames(w.st)})`);
  await importMerge(B, {spaces: {spaces: [space('Home', '#2fda85', ['home-pin', 'from-b'])], favorites: []}});
  w = await waitState(A, st => pinsOf(st, 'Home').includes('/from-b'));
  check(w.ok, `a pin added on B reaches A (${pinsOf(w.st, 'Home')})`);
  w = await waitState(B, st => !spaceNames(st).includes('Office'), 3000);
  check(w.ok, 'and the deleted space stays deleted');
  {
    // Themes (LOAF-594): Oxford's look as an older Loafer's file has it, and a
    // theme neither device has, which is passed on as it is. A space A makes.
    const themed = (name, more) => ({...space(name, '#5b8def'), ...more});
    await importMerge(A, {spaces: {favorites: [], spaces: [
      themed('Velvet', {theme: 'oxford', oxford_gold: true}), themed('Glow', {theme: 'terminal', look: 'terminal-amber'})]}});
    const worn = (st, name) => { const x = (st.spaces?.spaces || []).find(s => s.name === name) || {}; return [x.theme, x.look, x.oxford_gold].join(' ').trim(); };
    w = await waitState(B, st => worn(st, 'Velvet') === 'oxford oxford-gold true' && worn(st, 'Glow') === 'terminal terminal-amber');
    check(w.ok, `a space's theme and look reach B, a newer Loafer's too (${worn(w.st, 'Velvet')}, ${worn(w.st, 'Glow')})`);
    await B.sidebar.eval(`document.querySelector('#spaces .sp[title="Velvet"]').click(), 1`);
    await B.sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Velvet'`);
    await B.sidebar.eval(`document.querySelector('#space-head').click(), 1`);
    await B.sidebar.eval(`document.querySelector('[data-look="oxford"]').click(), 1`);
    await B.sidebar.eval(`document.querySelector('#sheet-save').click(), 1`);
    w = await waitState(A, st => /^oxford( oxford)?$/.test(worn(st, 'Velvet')));
    check(w.ok, `the other look picked on B reaches A (${worn(w.st, 'Velvet')})`);
    check(worn(w.st, 'Glow') === 'terminal terminal-amber', 'and the unknown one is still as it was');
  }

  {
    // Themes of one's own (LOAF-592), each device's its own until they meet.
    const look = (id, bg) => ({id, name: 'Day', bg, on: '#111111', dim: '#444444', line: '#999999', accent: '#2f6b4a', dark_text: true});
    const mine = (id, name, bg = '#dfe8d4') => ({loafer_theme: 1, id, name, looks: [look(id, bg)]});
    const names = st => (st.themes || []).map(t => t.name).sort().join();
    // What the Settings window asks the browser, as its own buttons do.
    const ask = (d, code) => ev(d, `import('./browser_proxy.js').then(async m => { const h = m.handler; ${code} })`);
    await importMerge(A, {themes: [mine('own-aaaaaaaa', 'Moss')]});
    await importMerge(B, {themes: [mine('own-bbbbbbbb', 'Brick')]});
    w = await waitState(A, st => names(st) === 'Brick,Moss');
    const both = await waitState(B, st => names(st) === 'Brick,Moss');
    check(w.ok && both.ok, `a theme made on each is on both (${names(w.st)} / ${names(both.st)})`);
    // On a space without a theme of its own, which would keep it.
    await B.sidebar.eval(`document.querySelector('#spaces .sp[title="Home"]').click(), 1`);
    await B.sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Home'`);
    await ask(A, `h.setTheme('own-aaaaaaaa'); return 1;`);
    const wears = d => d.sidebar.eval(`document.documentElement.className`);
    check(!!await until(async () => (await wears(B)).includes('wears-own-aaaaaaaa')), 'chosen for everywhere on A, B wears it too');
    await ask(B, `return h.saveTheme('own-aaaaaaaa', ${JSON.stringify(JSON.stringify(mine('own-aaaaaaaa', 'Moss, later', '#c0d8f0')))});`);
    w = await waitState(A, st => names(st) === 'Brick,Moss, later');
    check(w.ok && !!await until(() => A.sidebar.eval(`getComputedStyle(document.documentElement).getPropertyValue('--navy').trim() === '#c0d8f0'`)), `changed on B, A is in its new colour (${names(w.st)})`);
    await ask(A, `h.deleteTheme('own-aaaaaaaa'); return 1;`);
    w = await waitState(B, st => names(st) === 'Brick');
    check(w.ok && !!await until(async () => !(await wears(B)).includes('wears-')), `deleted on A, it goes on B, which is in Loafer's look (${names(w.st)})`);
    w = await waitState(A, st => names(st) !== 'Brick', 3000);
    check(!w.ok, 'and it stays gone');
  }

  console.log('>> settings');
  await importMerge(A, {settings: {profile: {pip_when_covered: true, sidebar_width: 333}}});
  w = await waitState(B, st => st.settings?.profile?.pip_when_covered === true);
  check(w.ok, 'a setting changed on A reaches B');
  check(w.st?.settings?.profile?.sidebar_width !== 333,
        `the sidebar's width stays each device's own (B: ${w.st?.settings?.profile?.sidebar_width})`);
  await importMerge(A, {spaces: {profiles: [{id: 7, name: 'Studio', color: '#4ea6dc'}], spaces: [], favorites: []}});
  w = await waitState(B, st => (st.spaces?.profiles || []).some(x => x.name === 'Studio'));
  check(w.ok, `a profile made on A reaches B (${(w.st?.spaces?.profiles || []).map(x => x.name)})`);
  await importMerge(B, {settings: {profile: {adblock_enabled: false}}});
  await sleep(4000);
  st = await state(A);
  check(st.settings?.profile?.adblock_enabled === true, 'the ad blocker switched off on B stays on on A: only towards stronger');
  await importMerge(B, {settings: {profile: {adblock_enabled: true}}});

  console.log('>> site searches');
  // Settings' own fields can't make such a keyword (LOAF-691): sent past them.
  // Not a zero, which the import check has: removing it again, as a later step
  // here does on A, stops a Dev build.
  for (const [name, keyword] of [['Bell', 'bell\x07'], ['Fine', 'fine.test']]) {
    await ev(A, `chrome.send('searchEngineEditStarted', [null]), chrome.send('searchEngineEditCompleted',
        ${JSON.stringify([name, keyword, 'https://search.test/?q=%s', ''])}), 1`);
  }
  const searches = st => (st.search?.engines || []).map(e => e.name);
  w = await waitState(A, st => searches(st).includes('Bell') && searches(st).includes('Fine'));
  check(w.ok, 'A has two site searches more');
  await click(A, '#sync-now');  // by itself it waits for the next setting changed
  w = await waitState(B, st => searches(st).includes('Fine'));
  check(w.ok && !searches(w.st).includes('Bell'), `the one whose keyword nobody can type doesn't reach B, the other does (${searches(w.st).filter(n => /Bell|Fine/.test(n))})`);

  // By themselves (LOAF-693): nothing else changes and Sync now isn't pressed.
  // Added and changed the way Settings' own form does, removed by its button.
  const engineList = st => (st.search?.engines || []).map(e => e.name);
  const saveSearch = (b, name, keyword) => ev(b, `chrome.send('searchEngineEditStarted', [null]), chrome.send('searchEngineEditCompleted',
      ${JSON.stringify([name, keyword, 'https://search.test/?q=%s', ''])}), 1`);
  await sleep(4000);  // what came before has gone out
  await saveSearch(A, 'Alone', 'alone.test');
  w = await waitState(B, st => engineList(st).includes('Alone'));
  check(w.ok, 'a site search added on A reaches B by itself');
  await ev(B, `document.querySelector('.group[data-group="search"]').click(), 1`);
  const removed = await until(() => ev(B, `(() => { const x = [...document.querySelectorAll('.search-remove')]
      .find(x => /Alone/.test(x.title + x.ariaLabel)); if (!x) return false; x.click(); return true; })()`));
  await ev(B, `document.querySelector('.group[data-group="data"]').click(), 1`);
  w = await waitState(A, st => !engineList(st).includes('Alone'));
  check(removed && w.ok, 'removed on B, it goes on A by itself');
  await sleep(4000);
  const [onA, onB] = [engineList(await state(A)), engineList(await state(B))];
  check(!onA.includes('Alone') && !onB.includes('Alone'), 'and it stays gone on both');

  // Changed, its keyword kept (LOAF-701). All of a device's searches, as
  // Settings has them: the export leaves out the ones picked up.
  const all = async b => JSON.parse(await ev(b, `import('chrome://resources/js/cr.js').then(m => m.sendWithPromise('getSearchEnginesList'))
      .then(l => JSON.stringify([...l.defaults, ...l.actives, ...l.others]))`));
  const one = async (b, keyword) => (await all(b)).find(e => e.keyword === keyword);
  const says = e => e ? `${e.name} ${e.url}` : 'none';
  const change = async (b, keyword, name, url) => {
    const {id} = await one(b, keyword);
    await ev(b, `chrome.send('searchEngineEditStarted', [${JSON.stringify(id)}]), chrome.send('searchEngineEditCompleted',
        ${JSON.stringify([name, keyword, url, ''])}), 1`);
  };
  const both = (name, url) => until(async () => (await Promise.all([A, B].map(b => one(b, 'fine.test')))).every(e => says(e) === `${name} ${url}`), 20000);
  const now = async () => (await Promise.all([A, B].map(async b => says(await one(b, 'fine.test'))))).join(' | ');
  await change(A, 'fine.test', 'Finer', 'https://search.test/?q=%s');
  check(!!await both('Finer', 'https://search.test/?q=%s'), `a new name given on A reaches B (${await now()})`);
  await change(B, 'fine.test', 'Finer', 'https://new.search.test/find?q=%s');
  check(!!await both('Finer', 'https://new.search.test/find?q=%s'), `a new address given on B reaches A (${await now()})`);
  // On both before either hears of the other's: the later one, on both.
  await Promise.all([change(A, 'fine.test', 'From A', 'https://a.search.test/?q=%s'),
                     sleep(150).then(() => change(B, 'fine.test', 'From B', 'https://b.search.test/?q=%s'))]);
  check(!!await both('From B', 'https://b.search.test/?q=%s'), `changed on both, the later change is on both (${await now()})`);
  // And then nothing more goes back and forth: what each notes of the change
  // is the same, and stays.
  const noted = b => { try { return JSON.parse(fs.readFileSync(path.join(TMP, b.name, 'Default', 'Preferences'), 'utf8')).loafer.sync.engines['fine.test']; } catch { return null; } };
  await sleep(12000);  // Preferences are written every 10 seconds: until then they still say the change before
  const same = await until(() => { const [a, b] = [noted(A), noted(B)]; return a?.t && Math.abs(a.t - b?.t) < 1 && a.h === b.h && a.t; }, 30000);
  await sleep(12000);
  check(!!same && [A, B].every(b => Math.abs(noted(b)?.t - same) < 1), `and both are quiet (${same || 'never the same'}, then ${JSON.stringify([noted(A), noted(B)])})`);

  // Picked up from a site visited on A.
  const PICKED = '127.0.0.1';
  const front = await openPage(A, `${SITE}/`);
  const picked = await until(() => one(A, PICKED), 10000);
  await fetch(`http://127.0.0.1:${A.port}/json/close/${front.id}`);
  await click(A, '#sync-now');
  await sleep(5000);
  check(!!picked && !await one(B, PICKED), `a site's search Chromium picked up on A stays there (A: ${says(picked)}, B: ${says(await one(B, PICKED))})`);
  check(!(await state(A)).search.engines.some(e => e.keyword === PICKED), 'and out of the exported file');
  // Searching with it, it's wanted: B needs it to search with it too.
  const before = (await all(A)).find(e => e.default);
  const setDefault = e => ev(A, `chrome.send('setDefaultSearchEngine', [${JSON.stringify(e.id)}, 1, null]), 1`);
  if (picked) await setDefault(picked);
  await click(A, '#sync-now');  // a default alone waits for the next change
  check(!!await until(async () => (await one(B, PICKED))?.default, 20000), `made A's default, it is B's too (${says(await one(B, PICKED))})`);
  await setDefault(before);
  await click(A, '#sync-now');
  check(!!await until(async () => (await all(B)).find(e => e.default)?.keyword === before.keyword, 20000) && !!await one(A, PICKED),
        `${before.keyword} the default again, on both, and A keeps the other`);

  console.log('>> site settings');
  await importMerge(A, {sites: [
    {type: 'notifications', primary: 'https://blocked.test:443', secondary: '*', setting: 2},
    {type: 'media-stream-camera', primary: 'https://allowed.test:443', secondary: '*', setting: 1}]});
  w = await waitState(B, st => (st.sites || []).some(x => x.primary.includes('blocked.test')));
  check(w.ok && w.st.sites.find(x => x.primary.includes('blocked.test')).setting === 2,
        'a site blocked on A is blocked on B');
  check(!(w.st?.sites || []).some(x => x.primary.includes('allowed.test')), 'one allowed on A isn\'t allowed on B');

  console.log('>> sites you keep');
  await importMerge(A, {settings: {profile: {clear_on_quit: true}},
                        sites: [{type: 'cookies', primary: 'https://kept.test:443', secondary: '*', setting: 1}]});
  await click(A, '#sync-now');
  await ev(B, `document.querySelector('.group[data-group="privacy"]').click(), 1`);
  const offered = await until(() => ev(B, `!!document.querySelector('#kept-suggested .kept-offered[data-pattern*="kept.test"]')`), 20000);
  check(!!offered, 'a site A keeps from clearing on quit is offered in B\'s Privacy, not kept by itself');
  await ev(B, `[...document.querySelectorAll('#kept-suggested .kept-offered')].find(r => r.dataset.pattern.includes('kept.test'))
      .querySelector('.btn').click(), 1`);
  check(!!await until(() => ev(B, `!!document.querySelector('#kept-sites .kept-site[data-pattern*="kept.test"]')`), 10000),
        'Keep keeps it on B');
  await ev(B, `document.querySelector('.group[data-group="data"]').click(), 1`);

  console.log('>> icons');
  await openPage(A, `${SITE}/home-pin`);
  await until(() => iconFetches > 0, 10000);
  await sleep(1500);
  const fetchesBefore = iconFetches;
  await click(A, '#sync-now');
  // B's own favicon for the pin's page, read in its own image document.
  const redOnB = async () => {
    const t = await openPage(B, `chrome://favicon2/?size=16&scaleFactor=1x&pageUrl=${encodeURIComponent(`${SITE}/home-pin`)}`);
    const c = cdp(t.webSocketDebuggerUrl); await c.ready;
    const red = await c.eval(`(() => { const i = document.querySelector('img'); if (!i || !i.complete) return false;
        const cv = document.createElement('canvas'); cv.width = cv.height = 16; const x = cv.getContext('2d');
        x.drawImage(i, 0, 0, 16, 16); const d = x.getImageData(8, 8, 1, 1).data; return d[0] > 200 && d[1] < 60 && d[2] < 60; })()`);
    c.close();
    await fetch(`http://127.0.0.1:${B.port}/json/close/${t.id}`);
    return red;
  };
  check(!!await until(redOnB, 20000), "A's pin's icon shows on B, which never visited the page");
  check(iconFetches === fetchesBefore, `and B never fetched it (${iconFetches - fetchesBefore} fetches)`);

  console.log('>> open tabs');
  // B's own tabs fill the list first; A's still get their rows, and come
  // without Sync now -- a tab opened is a change (LOAF-430).
  for (let i = 0; i < 8; i++) await openPage(B, `${SITE}/b-tab-${i}`);
  await openPage(A, `${SITE}/tab-on-a`);
  let bar, rows;
  const listed = await until(async () => {
    const r = await scopeRows(B, 'tabs', '');
    const ok = r.rows.some(x => /^On Laptop/.test(x.head || '')) && r.rows.some(x => x.main === 'Page tab-on-a');
    await escBar(r.bar);
    return ok ? r.rows : null;
  }, 30000);
  check(!!listed, `with B's own tabs filling @tabs, A's new tab is still listed under "On Laptop", no Sync now pressed (${
        JSON.stringify((listed || []).map(x => x.head || x.main))})`);
  ({bar, rows} = await scopeRows(B, 'tabs', 'tab-on-a'));
  const head = rows.findIndex(r => /^On Laptop/.test(r.head || ''));
  check(head >= 0 && rows.slice(head + 1).some(r => r.main === 'Page tab-on-a' && r.kind === 'open here'),
        `A's tab is in B's @tabs under "On Laptop" (${JSON.stringify(rows)})`);
  await bar.eval(`[...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === 'Page tab-on-a')?.click(), 1`);
  check(!!await until(async () => (await targets(B.port)).some(t => t.type === 'page' && t.url === `${SITE}/tab-on-a`)),
        'chosen, it opens on B as a copy');
  bar.close();

  console.log('>> the same tabs everywhere');
  check(!await part(A, 'sametabs') && !await part(B, 'sametabs'), 'the same tabs everywhere is off to start, on both');
  for (const b of [A, B]) await click(b, '#sync-part-sametabs-row');
  check(await part(A, 'sametabs') && await part(B, 'sametabs'), 'switched on on both');
  {
    const page = (b, url) => until(async () => (await targets(b.port)).find(t => t.type === 'page' && t.url === url), 30000);
    const gone = (b, url) => until(async () => !(await targets(b.port)).some(t => t.url === url), 30000);
    const closeOn = async (b, url) => {
      const t = (await targets(b.port)).find(t => t.url === url);
      await fetch(`http://127.0.0.1:${b.port}/json/close/${t.id}`);
    };
    await openPage(A, `${SITE}/mirror-a`);
    check(!!await page(B, `${SITE}/mirror-a`), 'a tab opened on A opens on B, no Sync now pressed');
    await sleep(2000);
    check(pageHits.get('/mirror-a') === 1, `asleep: B didn't load it (${pageHits.get('/mirror-a')} loads in all)`);
    await closeOn(A, `${SITE}/mirror-a`);
    check(!!await gone(B, `${SITE}/mirror-a`), 'closed on A, it closes on B');
    await openPage(B, `${SITE}/mirror-b`);
    check(!!await page(A, `${SITE}/mirror-b`), 'and one opened on B opens on A');
    // On screen on B when A closes it: it stays, with its note, until left.
    await openPage(A, `${SITE}/mirror-c`);
    const onB = await page(B, `${SITE}/mirror-c`);
    await fetch(`http://127.0.0.1:${B.port}/json/activate/${onB.id}`);
    await until(() => pageHits.get('/mirror-c') === 2, 10000);
    await closeOn(A, `${SITE}/mirror-c`);
    const note = await until(() => B.sidebar.eval(`(() => { const n = [...document.querySelectorAll('.tab .closed-note')].find(n => !n.hidden);
        return n && n.querySelector('.closed-text').textContent; })()`), 30000);
    check(/^Closed on Laptop\. It closes here when you leave it\.$/.test(note || ''), `the tab on screen on B stays, with its note (${note})`);
    check((await targets(B.port)).some(t => t.url === `${SITE}/mirror-c`), 'and it is still open');
    const other = (await targets(B.port)).find(t => t.type === 'page' && t.url === `${SITE}/mirror-b`);
    await fetch(`http://127.0.0.1:${B.port}/json/activate/${other.id}`);
    check(!!await gone(B, `${SITE}/mirror-c`), 'left, it closes');
    check(!(await targets(A.port)).some(t => t.url === `${SITE}/mirror-c`), 'and stays closed on A');

    // The note's two buttons, on B's tab on screen that A closed.
    const shownNote = () => B.sidebar.eval(`!![...document.querySelectorAll('.tab .closed-note')].find(n => !n.hidden)`);
    const pressNote = sel => B.sidebar.eval(`[...document.querySelectorAll('.tab .closed-note')].find(n => !n.hidden)
        ?.querySelector('${sel}')?.click(), 1`);
    const onScreenOnB = async name => {
      await openPage(A, `${SITE}/${name}`);
      const t = await page(B, `${SITE}/${name}`);
      await fetch(`http://127.0.0.1:${B.port}/json/activate/${t.id}`);
      await until(() => pageHits.get(`/${name}`) === 2, 10000);
      await closeOn(A, `${SITE}/${name}`);
      return until(shownNote, 30000);
    };
    check(!!await onScreenOnB('mirror-d'), 'again on screen on B, closed on A: the note');
    await pressNote('.keep');
    check(!!await page(A, `${SITE}/mirror-d`), '"Keep it open": it opens on A again');
    await fetch(`http://127.0.0.1:${B.port}/json/activate/${other.id}`);
    await sleep(7000);
    check((await targets(B.port)).some(t => t.url === `${SITE}/mirror-d`) && !await shownNote(),
          'and on B it stays, left or not, its note gone');
    check(!!await onScreenOnB('mirror-e'), 'another, on screen on B and closed on A');
    await pressNote('button:not(.keep)');
    check(!!await gone(B, `${SITE}/mirror-e`), '"Close now" closes it on B');
    check(!(await targets(A.port)).some(t => t.url === `${SITE}/mirror-e`), 'and it stays closed on A');

    // A tab that moves to another page: the other device follows.
    await openPage(A, `${SITE}/mirror-f`);
    await page(B, `${SITE}/mirror-f`);
    {
      const t = (await targets(A.port)).find(t => t.url === `${SITE}/mirror-f`);
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      await c.send('Page.navigate', {url: `${SITE}/mirror-g`});
      c.close();
    }
    check(!!await page(B, `${SITE}/mirror-g`) && !!await gone(B, `${SITE}/mirror-f`),
          'a tab on A going to another page: B\'s copy follows');

    // A private window's tabs never travel.
    {
      const br = cdp((await (await fetch(`http://127.0.0.1:${A.port}/json/version`)).json()).webSocketDebuggerUrl);
      await br.ready;
      const ctx = (await br.send('Target.createBrowserContext')).result?.browserContextId;
      await br.send('Target.createTarget', {url: `${SITE}/mirror-private`, browserContextId: ctx});
      await sleep(12000);
      check(!(await targets(B.port)).some(t => t.url === `${SITE}/mirror-private`), 'a private window\'s tab on A never reaches B');
      await br.send('Target.disposeBrowserContext', {browserContextId: ctx});
      br.close();
    }

    // Off on one device: nothing mirrors; on again, they meet.
    await click(B, '#sync-part-sametabs-row');
    check(!await part(B, 'sametabs'), 'switched off on B');
    await openPage(A, `${SITE}/mirror-h`);
    await sleep(12000);
    check(!(await targets(B.port)).some(t => t.url === `${SITE}/mirror-h`), 'then a tab opened on A doesn\'t reach B');
    await click(B, '#sync-part-sametabs-row');
    check(!!await page(B, `${SITE}/mirror-h`), 'on again, A\'s tabs arrive');
  }

  console.log('>> history');
  await openPage(A, `${SITE}/history-on-a`);
  await click(A, '#sync-now');
  await sleep(3000);
  ({bar, rows} = await scopeRows(B, 'history', 'history-on-a'));
  // "All history", last, names what was typed: not a page.
  const pageRows = rows => rows.filter(r => r.main && r.main !== 'All history');
  check(!pageRows(rows).some(r => (r.desc || '').includes('history-on-a')), 'history is off to start: A\'s pages aren\'t on B');
  await escBar(bar);
  for (const b of [A, B]) await click(b, '#sync-part-history-row');
  check(await part(A, 'history') && await part(B, 'history'), 'History switched on on both');
  await click(A, '#sync-now');
  const histOnB = async () => { const r = await scopeRows(B, 'history', 'history-on-a'); await escBar(r.bar);
                                return pageRows(r.rows).some(x => (x.desc || '').includes('history-on-a')); };
  check(!!await until(histOnB, 20000), 'then A\'s pages are in B\'s @history');
  {
    const t = await openPage(A, 'chrome://loafer-history');
    const hp = cdp(t.webSocketDebuggerUrl); await hp.ready;
    await until(() => hp.eval(`[...document.querySelectorAll('.row')].some(r => r.querySelector('.t').textContent === 'Page history-on-a')`));
    await hp.eval(`(() => { const r = [...document.querySelectorAll('.row')].find(r => r.querySelector('.t').textContent === 'Page history-on-a');
        [...r.querySelectorAll('.acts .x')].find(b => b.title === 'Remove from history').click(); })()`);
    hp.close();
    await sleep(1000);
    await click(A, '#sync-now');
    check(!!await until(async () => !(await histOnB()), 20000), 'a page removed from A\'s history goes from B\'s');
  }

  console.log('>> an unpaired device, and Remove');
  const C = await launch('c', PORT + 2, seed([space('Elsewhere', '#aa3344')]));
  await setUp(C, {name: 'Stranger'});
  check(!!await connected(C), 'C connects to the same meeting point');
  await sleep(5000);
  st = await state(C);
  check(!spaceNames(st).includes('Home') && (await devices(C)).length === 0, `C gets nothing of A's or B's (${spaceNames(st)})`);
  st = await state(A);
  check(!spaceNames(st).includes('Elsewhere') && (await devices(A)).length === 1, 'nor do they get C\'s');
  await quit(C);
  await ev(A, `document.querySelector('#sync-devices .sync-device .btn').click(), 1`);
  await until(() => shown(A, '#sync-remove-dialog'));
  await click(A, '#sync-remove-dialog-confirm');
  check(!!await until(async () => (await devices(A)).length === 0), 'A removes B: its list is empty');
  await B.sheet.create('After', {color: '#232E3E'});
  await sleep(5000);
  st = await state(A);
  check(!spaceNames(st).includes('After'), 'and what B makes next doesn\'t reach A');

  // Pair again, B choosing its own setup: A becomes B's, and Undo on A.
  await A.sheet.create('OnlyA', {color: '#e0a458'});
  p = await pair(A, B, {setup: 'mine'});
  check(p.a && p.b, 'paired again, B choosing "Use this device\'s"');
  w = await waitState(A, st => spaceNames(st).includes('After') && !spaceNames(st).includes('OnlyA'), 30000);
  check(w.ok, `A became set up like B: After arrived, OnlyA went (${spaceNames(w.st)})`);
  check(!!await until(() => shown(A, '#sync-undo-row')), 'A offers Undo');
  await click(A, '#sync-undo');
  w = await waitState(A, st => spaceNames(st).includes('OnlyA'), 20000);
  check(w.ok, `Undo puts OnlyA back on A (${spaceNames(w.st)})`);
  await quit(A);
  await quit(B);
}

if (!only || only === 'order') {
  console.log('>> each device\'s own order');
  // The same pins on both, in another order: a folder between them on one, and
  // last on the other.
  const mix = (...items) => ({id: 0, name: 'Mix', emoji: '', color: '#2fda85', color2: '', text: 'auto',
    folders: [{id: 90, name: 'Trip', color: '', parent: 0, collapsed: false, pos: items.indexOf('Trip')}],
    pins: items.flatMap((x, pos) => x === 'Trip' ? [] : Array.isArray(x) ?
        x.map((y, i) => ({id: 110 + i, url: `${SITE}/${y}`, title: y, folder: 90, pos: i})) :
        [{id: 100 + pos, url: `${SITE}/${x}`, title: x, folder: 0, pos}])});
  const orderOf = st => {
    const s = (st.spaces?.spaces || []).find(s => s.name === 'Mix');
    const inside = id => [...(s.pins || []).filter(p => p.folder === id).map(p => ({pos: p.pos, t: p.url.replace(`${SITE}/`, '')})),
                          ...(s.folders || []).filter(f => f.parent === id).map(f => ({pos: f.pos, t: `${f.name}(${inside(f.id)})`}))]
        .sort((a, b) => a.pos - b.pos).map(x => x.t).join(' ');
    return s ? inside(0) : '';
  };
  const pinRow = name => `[...document.querySelectorAll('.pin-slot, .tab')].find(r => r.querySelector('.t')?.textContent === '${name}')`;
  for (const [setup, label] of [['both', 'combined'], ['theirs', "B taking A's"], ['mine', "A taking B's"]]) {
    const [F, G] = await Promise.all([
      launch(`${setup}-f`, PORT, seed([mix('one', 'two', 'Trip', 'five', ['three', 'four'])])),
      launch(`${setup}-g`, PORT + 1, seed([mix('five', 'two', 'one', 'Trip', ['four', 'three'])]))]);
    await Promise.all([setUp(F, {name: 'Laptop'}), setUp(G, {name: 'Desktop'})]);
    await connected(F); await connected(G);
    const f = orderOf(await state(F)), g = orderOf(await state(G));
    check(f === 'one two Trip(three four) five' && g === 'five two one Trip(four three)', `${label}: to start, A has ${f}, B ${g}`);
    const r = await pair(F, G, {setup});
    check(r.a && r.b, `${label}: paired`);
    // A space made on each has gone over: both have taken the other's state.
    await F.sheet.create('FromA', {color: '#e0a458'});
    await G.sheet.create('FromB', {color: '#232E3E'});
    const fa = await waitState(F, st => spaceNames(st).includes('FromB')), gb = await waitState(G, st => spaceNames(st).includes('FromA'));
    check(fa.ok && gb.ok && orderOf(fa.st) === f, `${label}: A's order is as it was (${orderOf(fa.st)})`);
    check(fa.ok && gb.ok && orderOf(gb.st) === g, `${label}: and B's (${orderOf(gb.st)})`);
    if (setup === 'both') {
      const on = async b => {
        await b.sidebar.eval(`document.querySelector('#spaces .sp[title="Mix"]').click(), 1`);
        await b.sheet.until(`document.querySelector('#space-head .space-name')?.textContent.trim() === 'Mix'`);
      };
      const rename = async (b, name, to) => {
        await on(b);
        await until(() => b.sidebar.eval(`!!(${pinRow(name)})`));
        await b.sidebar.eval(`(() => { const r = ${pinRow(name)}; r.querySelector('.t').dispatchEvent(new MouseEvent('dblclick', {bubbles: true}));
            const i = document.querySelector('#pinned input, .pin-slot input, .tab input'); i.value = '${to}';
            i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})); })(), 1`);
      };
      const named = (st, name) => (st.spaces?.spaces || []).find(s => s.name === 'Mix')?.pins.some(p => p.name === name);
      await rename(G, 'one', 'Uno');
      w = await waitState(F, st => named(st, 'Uno'));
      check(w.ok && orderOf(w.st) === f, `a pin renamed on B is renamed on A, in its place (${orderOf(w.st)})`);
      await rename(G, 'four', 'Vier');
      w = await waitState(F, st => named(st, 'Vier'));
      check(w.ok && orderOf(w.st) === f, `and one inside the folder (${orderOf(w.st)})`);
      // One really dragged into the folder goes into it there too, and the
      // rest stays as it was.
      const [from, to] = await Promise.all([pinRow('two'), `[...document.querySelectorAll('.folder')].find(r => r.querySelector('.fname')?.textContent === 'Trip')`]
          .map(r => G.sidebar.eval(`(() => { const b = (${r}).getBoundingClientRect(); return [b.left + b.width / 3, b.top + b.height / 2]; })()`)));
      const mouse = (type, [x, y], buttons) => G.sidebar.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', buttons, clickCount: 1});
      await mouse('mousePressed', from, 1);
      for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', from.map((v, k) => v + (to[k] - v) * i / 8), 1); await sleep(40); }
      await mouse('mouseMoved', to, 1);
      await mouse('mouseReleased', to, 0);
      w = await waitState(F, st => /Trip\([^)]*two/.test(orderOf(st)));
      check(w.ok && orderOf(w.st) === 'one Trip(three four two) five', `a pin dragged into the folder on B goes into it on A (${orderOf(w.st)})`);
    }
    await quit(F);
    await quit(G);
  }
}

if (!only || only === 'history') {
  console.log('>> what was removed from the history stays out');
  // Each device sends its list as it comes on, before it can have heard of a
  // removal (LOAF-703): so they are started one after the other.
  const names = ['h1', 'h2', 'h3'], homes = names.map(n => seed([space(n, '#2fda85')]));
  const start = i => launch(names[i], PORT + i, homes[i]);
  let [H1, H2, H3] = await Promise.all([0, 1, 2].map(start));
  await Promise.all([[H1, 'One'], [H2, 'Two'], [H3, 'Three']].map(([b, name]) => setUp(b, {name})));
  for (const b of [H1, H2, H3]) await connected(b);
  for (const [x, y] of [[H1, H2], [H1, H3], [H2, H3]]) {
    const r = await pair(x, y);
    check(r.a && r.b, `${x.name} and ${y.name} paired (${r.code} ${r.da}/${r.db}, ${r.asked}, ${r.a}/${r.b})`);
    await sleep(3000);
  }
  for (const b of [H1, H2, H3]) await click(b, '#sync-part-history-row');
  // The titles on the History page, one for each day a page was visited; not a
  // fold's own row, which repeats its first.
  const ROWS = `[...document.querySelectorAll('.row:not(.folded)')].map(r => r.querySelector('.t')?.textContent)`;
  const history = async (b, then = async () => {}) => {
    const t = await openPage(b, 'chrome://loafer-history'), hp = cdp(t.webSocketDebuggerUrl); await hp.ready;
    await until(async () => (await hp.eval(ROWS))?.length);
    // One site's pages in a row are folded into one.
    await until(async () => { await hp.eval(`document.querySelectorAll('.fold[aria-expanded="false"]').forEach(f => f.click()), 1`);
                              return !await hp.eval(`!!document.querySelector('.fold[aria-expanded="false"]')`); });
    const rows = await hp.eval(ROWS) || [];
    await then(hp);
    hp.close();
    await fetch(`http://127.0.0.1:${b.port}/json/close/${t.id}`);
    return rows;
  };
  const count = (rows, name) => rows.filter(r => r === `Page ${name}`).length;
  const has = (b, ...pages) => until(async () => { const r = await history(b); return pages.every(p => count(r, p)); }, 40000);
  const says = rows => `gone ${count(rows, 'gone')}, twice ${count(rows, 'twice')}`;
  await openPage(H1, `${SITE}/gone`);
  await openPage(H1, `${SITE}/twice`);
  await click(H1, '#sync-now');
  // Sent once more: a page goes out as it opens, which can be before its title
  // is known, and the title then comes with the next sync (LOAF-704).
  await sleep(3000);
  await click(H1, '#sync-now');
  for (const b of [H2, H3]) check(!!await has(b, 'gone', 'twice'), `both pages reach ${b.name} (${await history(b)})`);
  {
    const late = await openPage(H1, `${SITE}/late`), page = cdp(late.webSocketDebuggerUrl); await page.ready;
    const reads = (b, text) => until(async () => (await history(b)).includes(text), 20000);
    const said = async b => (await history(b)).filter(r => /late|Late/.test(r)).join() || 'nothing';
    await click(H1, '#sync-now');
    check(!!await reads(H2, `${SITE}/late`), `a page without a title yet reaches h2 by its address (${await said(H2)})`);
    await page.eval(`document.title = 'Late title', 1`);
    check(!!await reads(H1, 'Late title'), `it gets one here (${await said(H1)})`);
    await click(H1, '#sync-now');
    check(!!await reads(H2, 'Late title'), `and gets its title once it has one (${await said(H2)})`);
    await page.eval(`document.title = 'Later title', 1`);
    check(!!await reads(H1, 'Later title'), `and another (${await said(H1)})`);
    await click(H1, '#sync-now');
    await sleep(4000);
    check(await said(H2) === 'Late title', `a title that is there stays (${await said(H2)})`);
    lateDone();
    page.close();
  }
  for (const b of [H3, H2, H1]) await quit(b);
  // "twice" was visited two days earlier as well, on the first alone.
  {
    const {DatabaseSync} = await import('node:sqlite');
    const db = new DatabaseSync(path.join(TMP, 'h1', 'Default', 'History'));
    const cols = db.prepare("SELECT name FROM pragma_table_info('visits')").all().map(c => c.name);
    const from = cols.map(c => c === 'id' ? '(SELECT MAX(id) + 1 FROM visits)' : c === 'visit_time' ? 'visit_time - 172800000000' : c);
    db.prepare(`INSERT INTO visits (${cols.join()}) SELECT ${from.join()} FROM visits
        WHERE url = (SELECT id FROM urls WHERE url = ?) ORDER BY visit_time DESC LIMIT 1`).run(`${SITE}/twice`);
    db.close();
  }
  H1 = await start(0);
  let rows = await history(H1);
  check(count(rows, 'gone') === 1 && count(rows, 'twice') === 2, `on the first, before: ${says(rows)}`);
  await history(H1, async hp => {
    for (const name of ['gone', 'twice']) {
      await hp.eval(`(() => { const r = [...document.querySelectorAll('.row')].find(r => r.querySelector('.t').textContent === 'Page ${name}');
          [...r.querySelectorAll('.acts .x')].find(b => b.title === 'Remove from history').click(); })()`);
      await sleep(1000);
    }
  });
  rows = await history(H1);
  check(count(rows, 'gone') === 0 && count(rows, 'twice') === 1, `removed there, today's visits only: ${says(rows)}`);
  H2 = await start(1);
  await connected(H2);
  await openPage(H2, `${SITE}/from-two`);
  await click(H2, '#sync-now');
  check(!!await has(H1, 'from-two'), 'the second comes on, and its list reaches the first');
  rows = await history(H1);
  check(count(rows, 'gone') === 0 && count(rows, 'twice') === 1, `the removed ones stay out on the first: ${says(rows)}`);
  rows = await until(async () => { const r = await history(H2); return count(r, 'gone') + count(r, 'twice') === 0 && r; }) || await history(H2);
  check(count(rows, 'gone') === 0 && count(rows, 'twice') === 0, `and go from the second: ${says(rows)}`);
  await quit(H1);
  H3 = await start(2);
  await connected(H3);
  await openPage(H3, `${SITE}/from-three`);
  await click(H3, '#sync-now');
  check(!!await has(H2, 'from-three'), 'the first off, the third comes on: its list reaches the second');
  rows = await history(H2);
  check(count(rows, 'gone') === 0 && count(rows, 'twice') === 0, `which keeps them out too: ${says(rows)}`);
  // Visited again, it's a new visit.
  await openPage(H3, `${SITE}/gone`);
  await click(H3, '#sync-now');
  check(!!await has(H2, 'gone'), 'a visit after the removal does come over');
  await quit(H2);
  await quit(H3);
}

if (docker && (!only || only === 'relay')) {
  console.log('>> relay only');
  meeting.kill('SIGTERM');
  await sleep(500);
  const PASS = 40;
  startMeeting({SYNC_TURN_TTL: `${PASS}s`});
  await until(() => fetch(`http://127.0.0.1:${MEET}/healthz`).then(r => r.ok));
  const relayed = ['--loafer-sync-relay-only'];
  const [A2, B2] = await Promise.all([launch('a', PORT, seed([space('Home', '#2fda85')]), relayed),
                                      launch('b', PORT + 1, seed([space('Work', '#4ea6dc')]), relayed)]);
  if (only) {
    await Promise.all([setUp(A2, {name: 'Laptop'}), setUp(B2, {name: 'Desktop'})]);
    p = await pair(A2, B2);
    check(p.a && p.b, 'paired, with only the relay allowed');
  }
  await connected(A2); await connected(B2);
  const passes = Date.now();
  await A2.sheet.create('Relayed', {color: '#e0a458'});
  w = await waitState(B2, st => spaceNames(st).includes('Relayed'), 30000);
  check(w.ok, 'with only the relay allowed, a space made on A still reaches B');
  await sleep(Math.max(0, passes + (PASS + 3) * 1000 - Date.now()));
  await A2.sheet.create('Later', {color: '#e0a458'});
  w = await waitState(B2, st => spaceNames(st).includes('Later'), 30000);
  check(w.ok, `the relay passes run out (${PASS} s), the link still works`);
  // The relay forgets its links; the meeting point stays, so neither device
  // gets a pass unless it asks.
  execFileSync('docker', ['restart', '-t', '1', TURN_NAME], {stdio: 'ignore'});
  const cut = Date.now();
  await A2.sheet.create('Again', {color: '#e0a458'});
  w = await waitState(B2, st => spaceNames(st).includes('Again'), 120000);
  check(w.ok, `the link cut, it comes back with new passes (${w.ok ? Math.round((Date.now() - cut) / 1000) + ' s' : 'not in 120 s'})`);
  await quit(A2);
  await quit(B2);
} else if (!docker) {
  console.log('  skip relay only: no Docker for coturn');
}

if (only && only !== 'lan') {
  console.log(failures ? `verify-sync: ${failures} FAILED` : 'verify-sync: all passed');
  process.exit(failures ? 1 : 0);
}

console.log('>> home network');
meeting.kill('SIGTERM');
const D = await launch('d', PORT + 3, seed([space('Den', '#2fda85', ['den-pin'])]));
const E = await launch('e', PORT + 4, seed([space('Easel', '#4ea6dc')]));
for (const [b, name] of [[D, 'Den PC'], [E, 'Easel PC']]) {
  await until(() => shown(b, '#sync-lan-only'));
  await click(b, '#sync-lan-only');
  await until(() => shown(b, '#sync-name'));
  await setValue(b, '#sync-name', name);
}
check(!!await until(async () => /On your home network\./.test(await text(D, '#sync-status')) &&
                                /On your home network\./.test(await text(E, '#sync-status')) &&
                                /home network only/.test(await text(D, '#sync-server-row'))),
      `on the home network alone, both: no meeting point (${await text(D, '#sync-status')} / ${await text(E, '#sync-status')})`);
await importMerge(D, {settings: {profile: {pip_when_covered: true}}});
p = await pair(D, E, {setup: 'theirs'});
check(p.a && p.b && p.da === p.db, `paired on the home network, the same digits (${p.da}), E taking D's setup`);
if (!(p.a && p.b)) {
  for (const b of [D, E]) {
    console.log(`    ${b.name}: stage "${await stage(b)}", ${(await text(b, '#sync-pairing')).slice(0, 120)}`);
  }
}
w = await waitState(E, st => pinsOf(st, 'Den').includes('/den-pin') && !spaceNames(st).includes('Easel'), 30000);
check(w.ok, `E is set up like D: Den arrived, its own Easel went, no meeting point running (${spaceNames(w.st)})`);
check(w.st?.settings?.profile?.pip_when_covered === true, 'and D\'s settings with it');
await E.sheet.create('Echo', {color: '#e0a458'});
w = await waitState(D, st => spaceNames(st).includes('Echo'));
check(w.ok, 'and a space made on E reaches D live');
await click(D, '#sync-lan-row');
check(!!await until(async () => !(await ev(D, `document.querySelector('#sync-lan').classList.contains('on')`))),
      'switched off, the home network stops');
await quit(D);
await quit(E);

console.log(failures ? `verify-sync: ${failures} FAILED` : 'verify-sync: all passed');
process.exit(failures ? 1 : 0);
