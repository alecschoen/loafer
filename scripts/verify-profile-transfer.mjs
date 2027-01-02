#!/usr/bin/env node
// Platforms: linux win
// Taking a profile to another device (LOAF-157): Settings > Your data.
// Profile A -- two spaces, a folder, a renamed pin, a favourite, a camera
// permission, a changed setting, two pages in its history -- exports:
// once plain (readable JSON: its spaces and sites, no history, nothing of
// cookies or passwords), once locked with a password and history. The
// locked file is opened here with Node's own scrypt and AES-256-GCM, from
// its header alone: the format is what it says, and the history is in it.
// Profile B -- a space of its own -- imports: a changed byte fails, a wrong
// password fails, the right one shows what's in the file; merged, B keeps
// its space and gains A's; replaced, it has A's alone. A file from a newer
// Loafer is refused. An imported Web Store extension waits under Settings >
// Extensions > From your other device: pressed as a person presses -- a
// 120 ms press, not one synthetic click -- Install opens its store page and
// the x takes it off, the two side by side; the list holds still while
// nothing changes (LOAF-210: it rebuilt itself hundreds of times a second,
// and no press could land). What B ends up with is read back by exporting B.
//
// A file from a stranger (LOAF-685): its DNS server, search engine, blocker
// switched off, permissions and the rest are named in the preview, a switch
// each, all off. Left off, B keeps its own, merged or replaced; switched on,
// it takes the file's. A permission for every site and a search engine
// without a secure address don't come at all.
//
// Merging twice doubles nothing. Favourites kept per profile (LOAF-380): the
// export carries every list, B's shared ones merge them into one, and
// replaced, B has A's switch and lists.
//
// Damaged names and colours (LOAF-699), stored or in a file: a space without
// a name is "Space N" and doesn't stop the start, what isn't a colour is the
// default, and every form Loafer writes itself is kept.
//
// A site search Chromium picked up from a site visited isn't in the file, but
// for the one searched with (LOAF-701).
//
//   node scripts/verify-profile-transfer.mjs <chrome binary> <port>
//
// Uses <port> and <port>+1 for the two browsers' DevTools and <port>+2 for
// the test pages. Headless has no file dialog: --loafer-transfer-file names
// the file both directions use.
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {browserFile} from './lib/browser-file.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE = `http://127.0.0.1:${PORT + 2}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-transfer-'));
const PASSWORD = 'correct-horse-battery-7';

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

http.createServer((req, res) => {
  // The site's own search, for Chromium to pick up from its front page.
  if (req.url === '/search.xml') {
    res.writeHead(200, {'content-type': 'application/opensearchdescription+xml'});
    res.end(`<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>Picked up</ShortName>
        <Url type="text/html" template="${SITE}/find?q={searchTerms}"/></OpenSearchDescription>`);
    return;
  }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>Page ${req.url.slice(1)}</title>${req.url === '/' ? '<link rel="search" type="application/opensearchdescription+xml" href="/search.xml">' : ''}<p>${req.url}`);
}).listen(PORT + 2, '127.0.0.1');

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

// A browser of its own: seeded prefs, the file it exports to and imports from.
async function launch(name, port, prefs, localState, url) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(prefs));
  fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify(localState));
  const file = await browserFile(BIN, TMP, `${name}.loafer`);
  const logPath = path.join(profile, 'chrome.log');
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--loafer-transfer-file=${file.path}`,
    // Install opens the Web Store's page: it goes nowhere.
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', url,
  ], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
  process.on('exit', () => child.kill('SIGKILL'));
  if (!await until(() => fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.ok), 30000)) {
    console.log(`  FAIL ${name}'s browser never came up`); process.exit(1);
  }
  await sleep(2000);
  return {child, logPath, file, port};
}

// Settings > Your data, driven as a person would.
const input = (s, sel, value) => s.eval(`(() => { const i = document.querySelector('${sel}'); i.value = ${JSON.stringify(value)};
    i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
const shown = (s, sel) => s.eval(`(() => { const e = document.querySelector('${sel}'); return !!e && !e.closest('[hidden]'); })()`);
const text = (s, sel) => s.eval(`document.querySelector('${sel}')?.textContent || ''`);
async function exportFrom(s, {password = '', history = false}) {
  const locked = await s.eval(`document.querySelector('#data-lock').classList.contains('on')`);
  if (locked !== !!password) await s.eval(`document.querySelector('#data-lock-row').click(), 1`);
  if (password) {
    await input(s, '#data-pw', password);
    await input(s, '#data-pw2', password);
    const on = await s.eval(`document.querySelector('#data-history').classList.contains('on')`);
    if (on !== history) await s.eval(`document.querySelector('#data-history-row').click(), 1`);
  }
  await s.eval(`document.querySelector('#data-export').click(), 1`);
  return until(async () => { const t = await text(s, '#data-export-result'); return /^(Saved|Couldn)/.test(t) && t; }, 60000);
}
// The import's state once it settles: the unlock card, the preview, or a message.
async function importState(s) {
  return until(async () => {
    const unlock = await shown(s, '#data-unlock');
    const preview = await shown(s, '#data-preview-what');
    const message = await text(s, '#data-import-result');
    const busy = /Decrypting/.test(message);
    return !busy && (unlock || preview || message) ? {unlock, preview, message, list: await text(s, '#data-preview-list')} : null;
  }, 60000) || {};
}
async function chooseImport(s) {
  // Clear what the last choice left on the page first -- the unlock card,
  // the preview, the message -- so importState waits for this choice's
  // answer: show() sets all three again for every answer. Without it,
  // after a wrong password the old unlock card and "doesn't open it" were
  // taken as this choice's, and its needs_password answer, landing after
  // unlock() had typed and clicked, emptied the message the check reads.
  await s.eval(`(() => {
    for (const id of ['#data-unlock', '#data-preview-what']) document.querySelector(id).parentElement.hidden = true;
    const r = document.querySelector('#data-import-result'); r.textContent = ''; r.hidden = true;
    document.querySelector('#data-import').click(); return 1; })()`);
  return importState(s);
}
async function unlock(s, password) {
  await input(s, '#data-unlock-pw', password);
  await s.eval(`document.querySelector('#data-unlock-go').click(), 1`);
  await sleep(300);
  return importState(s);
}
// |privacy|: the changes to privacy to switch on (LOAF-685).
async function apply(s, mode, privacy = []) {
  await s.eval(`document.querySelector('#data-mode-${mode}').click(), 1`);
  for (const id of privacy) await s.eval(`document.querySelector('#data-privacy-${id}')?.click(), 1`);
  await s.eval(`document.querySelector('#data-apply').click(), 1`);
  return until(async () => { const t = await text(s, '#data-import-result'); return /^(Imported|Nothing)/.test(t) && t; }, 20000);
}

// Opens a locked file the way its header says: Node's scrypt and GCM.
function openSealed(bytes, password) {
  const [headerLine, body] = bytes.split('\n');
  const header = JSON.parse(headerLine);
  const {n, r, p, salt} = header.kdf;
  const key = crypto.scryptSync(password, Buffer.from(salt, 'base64'), 32,
                                {N: n, r, p, maxmem: 256 * n * r + (64 << 20)});
  const sealed = Buffer.from(body.trim(), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(header.cipher.nonce, 'base64'));
  decipher.setAAD(Buffer.from(headerLine));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  return {header, data: JSON.parse(plain.toString('utf8'))};
}

// A theme of one's own (LOAF-592), and what a file could say it is.
const MOSS = {loafer_theme: 1, id: 'own-aaaaaaaa', name: 'Moss', values: {corners: 16}, looks: [
  {id: 'own-aaaaaaaa', name: 'Day', bg: '#dfe8d4', on: '#111111', dim: '#444444', line: '#99a08f', accent: '#2f6b4a', dark_text: true}]};
// --- Profile A ---------------------------------------------------------------------
const A = await launch('a', PORT, {
  // Favourites of each profile's own (LOAF-380): Work's list beside the
  // default's.
  loafer: {spaces: {folders_v2: true, next_id: 20, favorites: [{url: `${SITE}/fav`, title: 'Fav'}],
    separate_favorites: true, favorites_by_profile: {1: [{url: `${SITE}/workfav`, title: 'Work fav'}]},
    next_profile_id: 2, profiles: [{id: 1, name: 'Work', color: '#4ea6dc'}], spaces: [
    // Home's theme as a Loafer from before looks had names saved it, Work's
    // one this Loafer doesn't have (LOAF-594).
    {id: 1, name: 'Home', emoji: '', color: '#2fda85', color2: '', text: 'auto', theme: 'oxford', oxford_gold: true,
     folders: [{id: 5, name: 'Reading', parent: 0, color: '', collapsed: false, pos: 0}],
     pins: [{id: 6, url: `${SITE}/pinned`, title: 'Pinned', folder: 5, pos: 0, name: 'My renamed pin'}]},
    {id: 2, name: 'Work', emoji: '', color: '#1e2b4a', color2: '', text: 'auto', theme: 'terminal', look: 'terminal-amber', profile: 1, folders: [], pins: []}]},
    pip_when_covered: true},
  profile: {content_settings: {exceptions: {media_stream_camera: {'https://camera.test:443,*': {setting: 1}}}}},
}, {loafer: {shell: {theme: 'own-aaaaaaaa', own_themes: {'own-aaaaaaaa': MOSS}}}}, `${SITE}/one`);
{
  // Two pages in A's history.
  const page = cdp((await (await fetch(`http://127.0.0.1:${A.port}/json/list`)).json())
      .find(t => t.type === 'page' && t.url.startsWith(SITE)).webSocketDebuggerUrl);
  await page.ready;
  await page.send('Page.navigate', {url: `${SITE}/two`});
  await sleep(1500);
  // And a site whose search Chromium picks up (LOAF-701).
  await page.send('Page.navigate', {url: `${SITE}/`});
  await sleep(1500);
  page.close();
  // The command bar, once: Loafer's site searches are added then (LOAF-16),
  // search engines of A's own to carry over.
  const sb = cdp((await (await fetch(`http://127.0.0.1:${A.port}/json/list`)).json())
      .find(t => (t.url || '').startsWith('chrome://loafer-sidebar')).webSocketDebuggerUrl);
  await sb.ready;
  await sb.eval(`document.querySelector('#urlopen').click(), 1`);
  await sleep(2500);
  sb.close();
}
let s = await openSettingsWindow(A.port, {group: 'data'});
const PICKED = '127.0.0.1';
const engines = async () => JSON.parse(await s.eval(`import('chrome://resources/js/cr.js').then(m => m.sendWithPromise('getSearchEnginesList'))
    .then(l => JSON.stringify([...l.defaults, ...l.actives, ...l.others]))`));
check(await shown(s, '#data-export-row') && await shown(s, '#data-import-row'),
      'Settings has Your data, with Export and Import');
check(await s.eval(`document.querySelector('#data-lock').classList.contains('on') && document.querySelector('#data-export').disabled`),
      'locked by default, and Export waits for a password');
await input(s, '#data-pw', 'short');
check(/Too short/.test(await text(s, '#data-strength')) && await s.eval(`document.querySelector('#data-export').disabled`),
      `a short password isn't taken (${await text(s, '#data-strength')})`);
await s.eval(`document.querySelector('#data-suggest').click(), 1`);
const suggested = await s.eval(`document.querySelector('#data-pw').value`);
check(/^([a-km-np-z2-9]{4}-){4}[a-km-np-z2-9]{4}$/.test(suggested) && !(await s.eval(`document.querySelector('#data-export').disabled`)),
      `"Suggest one" fills in a strong one (${suggested.replace(/./g, '•')})`);

// Plain.
let result = await exportFrom(s, {});
const plainText = A.file.read();
const plain = JSON.parse(plainText);
const home = plain.spaces?.spaces?.find(x => x.name === 'Home');
check(/^Saved to/.test(result) && plain.format === 'loafer-profile' && plain.version === 1,
      `unlocked, the export is readable JSON (${result})`);
check(home?.pins?.some(p => p.name === 'My renamed pin') && home?.folders?.some(f => f.name === 'Reading') &&
      plain.spaces.favorites?.length === 1 && plain.settings?.profile?.pip_when_covered === true,
      'with the spaces, the folder, the renamed pin, the favourite and the settings');
check(plain.sites?.some(x => x.type === 'media-stream-camera' && x.primary.includes('camera.test')),
      'and the camera permission');
check(plain.spaces.separate_favorites === true &&
      plain.spaces.favorites_by_profile?.['1']?.some(f => f.url === `${SITE}/workfav`),
      'and separate favourites, with Work\'s own list (LOAF-380)');
check(plain.search?.engines?.some(e => e.name === 'YouTube') && plain.search.default,
      `and the search engines -- Loafer's site searches -- and the default (${plain.search?.engines?.length} engines, default ${plain.search?.default})`);
{
  const all = await engines(), picked = all.find(e => e.keyword === PICKED), before = all.find(e => e.default);
  check(!!picked && !plain.search.engines.some(e => e.keyword === PICKED),
        `but not one Chromium picked up from a site visited (LOAF-701; A has ${picked?.name}, the file ${plain.search.engines.map(e => e.keyword)})`);
  // Unless A searches with it: the default has to be there on the other side.
  const setDefault = e => s.eval(`chrome.send('setDefaultSearchEngine', [${JSON.stringify(e.id)}, 1, null]), 1`);
  if (picked) await setDefault(picked);
  await sleep(500);
  await exportFrom(s, {});
  const {search} = JSON.parse(A.file.read());
  check(search.default === PICKED && search.engines.some(e => e.keyword === PICKED), `that one as the default is in it (${search.default})`);
  await setDefault(before);
  await sleep(500);
}
check(plain.themes?.length === 1 && plain.themes[0].name === 'Moss' && plain.themes[0].values.corners === 16 && !('made_by' in plain.themes[0]),
      'and the theme A made (LOAF-592)');
check(!('history' in plain) && !/"(cookies|passwords|password_value|encrypted_value)"/.test(plainText),
      'no history (not asked for, and not unlocked), nothing of cookies or passwords');

// Locked, with history.
result = await exportFrom(s, {password: PASSWORD, history: true});
const sealedText = A.file.read();
let opened = null;
try { opened = openSealed(sealedText, PASSWORD); } catch (e) { opened = {error: String(e)}; }
check(/^Saved to/.test(result) && opened?.header?.format === 'loafer-profile-encrypted' &&
      opened.header.kdf.name === 'scrypt' && opened.header.kdf.n === 2 ** 20 && opened.header.kdf.r === 8 &&
      opened.header.cipher.name === 'aes-256-gcm',
      `locked: scrypt (N 2^20, r 8) and AES-256-GCM, as its header says (${result})`);
check(!sealedText.includes('camera.test') && !sealedText.includes('Home'), 'none of it readable in the file');
check(opened?.data?.format === 'loafer-profile' &&
      ['/one', '/two'].every(p => opened.data.history?.some(h => h.url === `${SITE}${p}`)),
      `opened independently (Node's scrypt and GCM), the history is in it (${opened?.error || opened?.data?.history?.length + ' entries'})`);
let wrongOpens = true;
try { openSealed(sealedText, 'not-the-password'); } catch { wrongOpens = false; }
check(!wrongOpens, 'a wrong password doesn\'t open it');
fs.writeFileSync(path.join(TMP, 'sealed.loafer'), sealedText);
// As an older Loafer would have written it: no look by name.
const older = JSON.parse(plainText);
for (const x of older.spaces.spaces) if (x.name === 'Home') delete x.look;
fs.writeFileSync(path.join(TMP, 'plain.loafer'), JSON.stringify(older));
await closeSettingsWindow(s);
{
  const br = cdp((await (await fetch(`http://127.0.0.1:${A.port}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(A.child, A.logPath, check, 'A', () => br.send('Browser.close'));
}

// --- Profile B -----------------------------------------------------------------------
const B = await launch('b', PORT + 1, {
  loafer: {spaces: {folders_v2: true, next_id: 10, favorites: [], spaces: [
    {id: 1, name: 'Mine', emoji: '', color: '#f2d479', color2: '', text: 'auto', folders: [],
     pins: [{id: 3, url: `${SITE}/mine`, title: 'Mine', folder: 0, pos: 0}]}]}},
  // For LOAF-685: cookies cleared on quit, a site allowed the camera here and
  // one kept from the microphone.
  profile: {default_content_setting_values: {cookies: 4}, content_settings: {exceptions: {
    media_stream_camera: {'https://own.test:443,*': {setting: 1}},
    media_stream_mic: {'https://blocked.test:443,*': {setting: 2}}}}},
}, {}, `${SITE}/b`);
s = await openSettingsWindow(B.port, {group: 'data'});
const readBack = async () => {  // B's state: its own plain export
  await exportFrom(s, {});
  return JSON.parse(B.file.read());
};

// A changed byte.
const tampered = sealedText.split('\n');
const body = Buffer.from(tampered[1], 'base64'); body[20] ^= 1; tampered[1] = body.toString('base64');
B.file.write(tampered.join('\n'));
let st = await chooseImport(s);
check(st.unlock, 'a locked file asks for its password');
st = await unlock(s, PASSWORD);
check(/doesn't open it|was changed/.test(st.message) && !st.preview,
      `one changed byte and it won't open, even with the right password (${st.message})`);

// One that asks for far more memory than Loafer's own files do (LOAF-688):
// not opened at all, and at once.
for (const [what, kdf] of [['16 times the memory', {n: 2 ** 22, r: 32}], ['a number no computer has', {n: 1e300}]]) {
  const greedy = sealedText.split('\n');
  const h = JSON.parse(greedy[0]);
  Object.assign(h.kdf, kdf);
  greedy[0] = JSON.stringify(h);
  B.file.write(greedy.join('\n'));
  const t0 = Date.now();
  st = await chooseImport(s);
  check(!!st.message && !st.unlock && !st.preview && Date.now() - t0 < 5000,
        `a locked file that asks for ${what} is refused, no password asked for (${st.message || JSON.stringify(st)})`);
}

// Wrong, then right.
B.file.write(fs.readFileSync(path.join(TMP, 'sealed.loafer'), 'utf8'));
st = await chooseImport(s);
st = await unlock(s, 'not-the-password');
check(/doesn't open it/.test(st.message) && !st.preview, 'a wrong password doesn\'t open it');
st = await unlock(s, PASSWORD);
check(st.preview && /2 spaces/.test(st.list) && /1 pin\b/.test(st.list) && /history entr/.test(st.list),
      `the right one shows what's in it (${st.list})`);
const privacyRows = () => s.eval(`JSON.stringify([...document.querySelectorAll('[id^="data-privacy-"][id$="-row"]')].map(r => ({
    id: r.id.slice(13, -4), label: r.querySelector('.row-label').textContent, sub: r.querySelector('.row-sub').textContent,
    on: r.querySelector('.toggle').classList.contains('on')})))`).then(JSON.parse);
let rows = await privacyRows();
check(await shown(s, '#data-privacy') && rows.map(r => r.id).join() === 'site_permissions,clear_on_quit' && !rows[0].on &&
      /^Give 1 site more/.test(rows[0].label) && /^camera\.test: the camera\./.test(rows[0].sub),
      `and that it gives a site the camera and keeps B's cookies on quit, switches that are off (${JSON.stringify(rows)})`);
result = await apply(s, 'merge', ['site_permissions']);
let b = await readBack();
let names = (b.spaces?.spaces || []).map(x => x.name);
check(/^Imported/.test(result) && names.includes('Mine') && names.includes('Home') && names.includes('Work'),
      `merged: B keeps Mine and gains Home and Work (${names.join(', ')}; ${result})`);
const bHome = b.spaces.spaces.find(x => x.name === 'Home');
check(bHome?.pins?.some(p => p.name === 'My renamed pin' && p.url === `${SITE}/pinned`) &&
      bHome?.folders?.some(f => f.name === 'Reading') && b.spaces.favorites?.some(f => f.url === `${SITE}/fav`),
      'with the folder, the renamed pin in it, and the favourite');
check(b.themes?.length === 1 && b.themes[0].name === 'Moss' && /1 theme\b/.test(st.list) && /1 theme\b/.test(result), `and the theme A made, which the preview names too (${b.themes?.map(t => t.name)})`);
const themes = st => ['Home', 'Work'].map(n => { const x = st.spaces?.spaces?.find(s => s.name === n) || {}; return [x.theme, x.look, x.oxford_gold].join(' ').trim(); }).join(', ');
const THEMED = 'oxford oxford-gold true, terminal terminal-amber';
check(themes(b) === THEMED, `their themes and looks, the one B doesn't have too (${themes(b)})`);
check(b.sites?.some(x => x.type === 'media-stream-camera' && x.primary.includes('camera.test')) &&
      b.settings?.profile?.pip_when_covered === true,
      'the camera permission and the setting');
check(b.search?.engines?.some(e => e.name === 'YouTube'), `and A's search engines (${b.search?.engines?.length})`);
// B's favourites are shared: Work's list merges into the one (LOAF-380).
const favPaths = l => (l || []).map(f => new URL(f.url).pathname).join();
check(!b.spaces.separate_favorites && favPaths(b.spaces.favorites) === '/fav,/workfav',
      `into shared favourites, Work's merge into the one list (${favPaths(b.spaces.favorites)})`);
st = await chooseImport(s);
if (st.unlock) st = await unlock(s, PASSWORD);
await apply(s, 'merge');
b = await readBack();
check((b.spaces?.spaces || []).filter(x => x.name === 'Home').length === 1 &&
      b.spaces.spaces.find(x => x.name === 'Home').pins.length === 1 &&
      favPaths(b.spaces.favorites) === '/fav,/workfav',
      'imported again, nothing doubles: spaces by name, pins and favourites by address');

// Replace, from the plain file.
B.file.write(fs.readFileSync(path.join(TMP, 'plain.loafer'), 'utf8'));
st = await chooseImport(s);
check(st.preview && !st.unlock, 'an unlocked file goes straight to what\'s in it');
await apply(s, 'replace');
b = await readBack();
names = (b.spaces?.spaces || []).map(x => x.name);
check(names.join() === 'Home,Work', `replaced: A's spaces alone (${names.join(', ')})`);
check(themes(b) === THEMED, `their looks from an older Loafer's file as well (${themes(b)})`);
{
  const work = (b.spaces?.profiles || []).find(p => p.name === 'Work');
  const own = work && b.spaces.favorites_by_profile?.[String(work.id)];
  check(b.spaces?.separate_favorites === true && favPaths(b.spaces.favorites) === '/fav' && favPaths(own) === '/workfav',
        `replaced: A's separate favourites, the default's and Work's each its own (${favPaths(b.spaces?.favorites)} / ${favPaths(own)})`);
}

// A stranger's file (LOAF-685).
{
  const own = await readBack();
  const o = own.settings;
  const evil = {...plain, themes: [], history: undefined, extensions: [], settings: {
    local: {doh_mode: 'secure', doh_templates: 'https://dns.evil.test/dns-query'},
    profile: {suggest: true, adblock_enabled: false, adblock_sites: {'ads.test': 2, 'more.test': 1}, cookie_controls_mode: 0,
              webstore_mode: 1, clear_on_quit: false, copy_clean_links: false, middle_click_autoscroll: !o.profile.middle_click_autoscroll}},
    search: {default: 'evil.test', engines: [
      {name: 'Duck\u202eDuckGo\n', keyword: 'evil.test', url: 'https://search.evil.test/?q={searchTerms}', suggest: 'http://search.evil.test/s?q={searchTerms}'},
      {name: 'Zero', keyword: 'zero\0.test', url: 'https://zero.test/?q={searchTerms}'},
      {name: 'Bell', keyword: 'bell\x07', url: 'https://bell.test/?q={searchTerms}'},
      {name: 'Blank', keyword: ' \u3000', url: 'https://blank.test/?q={searchTerms}'},
      {name: 'Open', keyword: 'open.test', url: 'http://open.test/?q={searchTerms}'},
      {name: 'Code', keyword: 'code.test', url: 'javascript:alert({searchTerms})'},
      {name: 'At home', keyword: 'home.test', url: 'http://192.168.1.5/?q={searchTerms}'}]},
    sites: [
      {type: 'media-stream-camera', primary: 'https://meet.evil.test:443', secondary: '*', setting: 1},
      {type: 'media-stream-mic', primary: 'https://meet.evil.test:443', secondary: '*', setting: 1},
      {type: 'media-stream-mic', primary: 'https://blocked.test:443', secondary: '*', setting: 1},
      {type: 'geolocation', primary: '*', secondary: '*', setting: 1},
      {type: 'notifications', primary: '[*.]com', secondary: '*', setting: 1},
      {type: 'popups', primary: 'https://*', secondary: '*', setting: 1}]};
  const offer = async () => { B.file.write(JSON.stringify(evil)); return chooseImport(s); };
  // What of B's is at stake, as an export has it.
  const stake = x => { const {local: l, profile: p} = x.settings; return JSON.stringify([l.doh_mode, l.doh_templates, x.search.default, p.suggest,
    p.adblock_enabled, p.adblock_sites, p.cookie_controls_mode, p.webstore_mode, p.clear_on_quit, p.copy_clean_links]); };
  const rule = (x, type, host) => x.sites.find(r => r.type === type && r.primary.includes(host))?.setting;
  const wide = x => x.sites.filter(r => /^(\*|https:\/\/\*|\[\*\.\]com)$/.test(r.primary) && r.secondary === '*').length;
  const IDS = ['secure_dns', 'search', 'suggest', 'adblock', 'copy_clean_links', 'adblock_sites', 'site_permissions', 'cookies', 'webstore', 'clear_on_quit'];
  st = await offer();
  rows = await privacyRows();
  const line = id => { const r = rows.find(x => x.id === id); return r ? `${r.label} | ${r.sub}` : ''; };
  // Of these, the ones B's own settings aren't already as loose as.
  const loose = {cookies: o.profile.cookie_controls_mode === 0, webstore: o.profile.webstore_mode === 1};
  const expected = IDS.filter(id => !loose[id]);
  check(rows.map(r => r.id).join() === expected.join() && rows.every(r => !r.on),
        `a stranger's file: each change to your privacy is named, all of them off (${rows.map(r => r.id + (r.on ? ' ON' : ''))})`);
  check(/through dns\.evil\.test \| Now: \S/.test(line('secure_dns')) && /go to search\.evil\.test/.test(line('search')),
        `the server and the search engine by their address (${line('secure_dns')} / ${line('search')})`);
  check(/^Search with DuckDuckGo \|/.test(line('search')), 'a name that turns its letters round is shown plain');
  check(/^Give 2 sites more/.test(line('site_permissions')) && /meet\.evil\.test: the camera, the microphone/.test(line('site_permissions')) &&
        /blocked\.test: the microphone/.test(line('site_permissions')), `the sites, and what they'd get (${line('site_permissions')})`);
  check(/2 search engines/.test(st.list) && /3 site settings/.test(st.list), `permissions for every site and unsafe search engines aren't even counted (${st.list})`);
  await apply(s, 'merge');
  b = await readBack();
  check(stake(b) === stake(own), `all left off, merged: B keeps its own (${stake(b)})`);
  check(b.settings.profile.middle_click_autoscroll === evil.settings.profile.middle_click_autoscroll, 'while its other settings take the file\'s');
  check(!rule(b, 'media-stream-camera', 'evil') && !rule(b, 'media-stream-mic', 'evil') && rule(b, 'media-stream-mic', 'blocked.test') === 2,
        'no site got a permission, and the one kept from the microphone still is');
  const e = k => b.search.engines.find(x => x.keyword === k);
  check(e('evil.test') && !e('evil.test').suggest && e('home.test') && !e('open.test') && !e('code.test'),
        `search engines come only with a secure address, or one on your own network (${b.search.engines.map(x => x.keyword).filter(k => /^(evil|home|open|code)/.test(k))})`);
  check(!b.search.engines.some(x => /zero|bell|blank/.test(x.url)), 'and not with a keyword nobody can type (LOAF-691)');
  await offer();
  await apply(s, 'replace');
  b = await readBack();
  check(stake(b) === stake(own) && rule(b, 'media-stream-camera', 'own.test') === 1 && rule(b, 'media-stream-mic', 'blocked.test') === 2 &&
        !rule(b, 'media-stream-camera', 'evil'), `replaced: the same, and the sites B allowed and blocked stay so (${stake(b)})`);
  await offer();
  await apply(s, 'merge', ['adblock']);
  b = await readBack();
  check(b.settings.profile.adblock_enabled === false && b.search.default === own.search.default && b.settings.local.doh_templates === own.settings.local.doh_templates,
        'one switched on: that one alone');
  st = await offer();
  rows = await privacyRows();
  check(!rows.some(r => r.id === 'adblock' || r.on), `and next time it isn't a change any more, the rest off again (${rows.map(r => r.id)})`);
  await apply(s, 'merge', rows.map(r => r.id));
  b = await readBack();
  check(b.settings.local.doh_templates === evil.settings.local.doh_templates && b.search.default === 'evil.test' && b.settings.profile.suggest &&
        b.settings.profile.cookie_controls_mode === 0 && b.settings.profile.webstore_mode === 1 && !b.settings.profile.clear_on_quit && b.settings.profile.copy_clean_links === false &&
        rule(b, 'media-stream-camera', 'evil') === 1 && rule(b, 'media-stream-mic', 'blocked.test') === 1,
        `all switched on: the file's (${stake(b)})`);
  check(!wide(b), `but never a permission for every site (${wide(b)})`);
  // B's own export, read again.
  fs.writeFileSync(path.join(TMP, 'own.loafer'), B.file.read());
  st = await chooseImport(s);
  check(st.preview && !(await shown(s, '#data-privacy')) && !(await privacyRows()).length, 'a file with nothing of the kind doesn\'t mention it');
  // Back to how B was, for what follows.
  B.file.write(JSON.stringify({...own, spaces: undefined}));
  st = await chooseImport(s);
  await apply(s, 'merge', (await privacyRows()).map(r => r.id));
}

// Themes in a file anyone could have made.
B.file.write(JSON.stringify({...plain, themes: [
  {...MOSS, name: 'Not Moss'}, {...MOSS, id: 'poster', looks: []}, {...MOSS, id: 'meadow', looks: []}, 'x', {...MOSS, id: 'own-bbbbbbbb'},
  {...MOSS, id: 'own-cccccccc', looks: [], css: 'a{}'}]}));
st = await chooseImport(s);
await apply(s, 'merge');
b = await readBack();
check(b.themes?.map(t => `${t.id} ${t.name}`).sort().join() === 'own-aaaaaaaa Moss,own-cccccccc Moss' && !JSON.stringify(b.themes).includes('css'),
      `one that is here stays as it is, and a wrong one or a built-in's id doesn't come (${b.themes?.map(t => t.id)})`);

// Too new, and not an export.
B.file.write(JSON.stringify({...plain, version: 99}));
st = await chooseImport(s);
check(/newer Loafer/.test(st.message) && !st.preview, `a file from a newer Loafer is refused (${st.message})`);
B.file.write('{"hello": "world"}');
st = await chooseImport(s);
check(/isn't a Loafer export/.test(st.message), `and a file that isn't an export (${st.message})`);

// A permission with a second site, for a kind that has none (LOAF-692): stored,
// it ended the browser. It's left out, and the others come.
B.file.write(JSON.stringify({format: 'loafer-profile', version: 1, created: Date.now(), made_by: '0.0.0', sites: [
  {type: 'notifications', primary: 'https://inside.test:443', secondary: 'https://second.test:443', setting: 2},
  {type: 'notifications', primary: 'https://plain.test:443', secondary: '*', setting: 2},
  {type: 'cookies', primary: 'https://embed.test:443', secondary: 'https://second.test:443', setting: 2}]}));
st = await chooseImport(s);
result = await apply(s, 'merge');
check(/^Imported 2 site settings/.test(result), `a permission with a second site it can't have is left out, and Loafer goes on (${result})`);
b = await readBack();
const theirs = b.sites.filter(r => /(inside|plain|embed)\.test/.test(r.primary)).map(r => `${r.type} ${r.primary} ${r.secondary}`).sort();
check(theirs.length === 2 && /^cookies .*embed\.test.* .*second\.test/.test(theirs[0]) && /^notifications .*plain\.test.* \*$/.test(theirs[1]),
      `the two others are there, one of a kind that may have a second site (${theirs.join(' | ')})`);

// Web Store extensions of A's, waiting in B's Extensions.
const FARAWAY = 'abcdefghijklmnopabcdefghijklmnop', SECOND = 'bcdefghijklmnopabcdefghijklmnopa';
B.file.write(JSON.stringify({...plain, extensions: [
  {id: FARAWAY, name: 'Faraway Extension', enabled: true, store: true},
  {id: SECOND, name: 'Second Extension', enabled: true, store: true},
  {id: 'ponmlkjihgfedcbaponmlkjihgfedcba', name: 'Unpacked One', enabled: true, store: false}]}));
st = await chooseImport(s);
result = await apply(s, 'merge');
check(/2 extensions to install/.test(result), `two Web Store extensions to install (${result})`);
await s.eval(`document.querySelector('.group[data-group="extensions"]').click(), 1`);
const labels = () => s.eval(`(() => { const w = document.querySelector('#ext-pending');
    return w && !w.hidden ? [...w.querySelectorAll('.pending-row .row-label')].map(r => r.textContent) : null; })()`);
const pending = await until(labels);
check(pending && pending.join() === 'Faraway Extension,Second Extension',
      `Settings > Extensions lists them under "From your other device", not the unpacked one (${JSON.stringify(pending)})`);
const rebuilds = await s.eval(`new Promise(r => { let n = 0; const o = new MutationObserver(() => n++);
    o.observe(document.querySelector('#ext-pending'), {childList: true, subtree: true});
    setTimeout(() => { o.disconnect(); r(n); }, 2000); })`);
check(rebuilds === 0, `the list holds still while nothing changes (${rebuilds} rebuilds in 2 s)`);
// Headless gives the Settings window's page no size of its own: a viewport
// for the presses to land in.
await s.send('Emulation.setDeviceMetricsOverride', {width: 1000, height: 700, deviceScaleFactor: 1, mobile: false});
await sleep(300);
const buttons = id => until(async () => JSON.parse(await s.eval(`(() => {
    const row = document.querySelector('#ext-pending .pending-row[data-id="${id}"]');
    if (!row) return 'null';
    row.scrollIntoView({block: 'center'});
    const at = e => { const q = e.getBoundingClientRect(); return {x: q.x + q.width / 2, y: q.y + q.height / 2, left: q.left, right: q.right}; };
    return JSON.stringify({install: at(row.querySelector('.btn')), dismiss: at(row.querySelector('.icon-btn'))}); })()`) || 'null'));
async function press({x, y}) {
  await s.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'none'});
  await s.send('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'left', clickCount: 1});
  await sleep(120);  // a person's press
  await s.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'left', clickCount: 1});
}
let at = await buttons(FARAWAY);
check(Math.abs(at.install.y - at.dismiss.y) <= 2 && at.dismiss.left >= at.install.right,
      `Install and the x side by side (Install at ${Math.round(at.install.x)},${Math.round(at.install.y)}, ` +
      `x at ${Math.round(at.dismiss.x)},${Math.round(at.dismiss.y)})`);
const storeTab = id => fetch(`http://127.0.0.1:${B.port}/json/list`).then(r => r.json())
    .then(l => l.some(t => t.type === 'page' && t.url.startsWith(`https://chromewebstore.google.com/detail/${id}`)));
await press(at.install);
check(!!await until(() => storeTab(FARAWAY)), 'Install, pressed, opens its Chrome Web Store page');
at = await buttons(FARAWAY);
await press(at.dismiss);
check((await until(async () => { const l = await labels(); return l && l.join() === 'Second Extension' && l; })) !== false,
      `the x, pressed, takes it off the list (${JSON.stringify(await labels())})`);
await s.eval(`document.querySelector('#ext-pending .pending-row .icon-btn').click(), 1`);
check(!!await until(() => s.eval(`document.querySelector('#ext-pending').hidden`)), 'the last dismissed, the section goes');

await closeSettingsWindow(s);
{
  const br = cdp((await (await fetch(`http://127.0.0.1:${B.port}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(B.child, B.logPath, check, 'B', () => br.send('Browser.close'));
}

// --- Profile C: damaged names and colours (LOAF-699) -------------------------------
{
  const BAD = {word: 'red', address: `url(${SITE}/leak)`, sign: '#-12345', hex: '#0x1234', short: '#fff', kind: 7};
  const GOOD = {none: '', lower: '#4ea6dc', upper: '#2FDA85'};
  const folders = Object.entries({...BAD, ...GOOD}).map(([name, color], i) => ({id: 50 + i, name, parent: 0, color, collapsed: false, pos: i}));
  const C = await launch('c', PORT, {loafer: {spaces: {folders_v2: true, next_id: 100, favorites: [], next_profile_id: 2,
    default_profile: {name: 'Mine', color: 'red'}, profiles: [{id: 1, name: 'Other', color: 'red'}], spaces: [
      {id: 1, color: '#2FDA85', folders, pins: []}, {id: 2, name: 5, color: 'red', color2: '#-12345', folders: [], pins: []},
      {id: 3, name: '', color: BAD.address, folders: [], pins: []}, {id: 4, name: 'Good', color: '#1e2b4a', color2: '#4EA6DC', folders: [], pins: []}]}}}, {}, `${SITE}/c`);
  s = await openSettingsWindow(C.port, {group: 'data'});
  // Into the same browser from a file, beside what it had stored.
  C.file.write(JSON.stringify({format: 'loafer-profile', version: 1, created: Date.now(), spaces: {default_profile: {name: 'Mine', color: '#0x1234'}, favorites: [], spaces: [
    {name: 'From a file', color: BAD.address, color2: 'red', folders, pins: []}, {name: 'Good file', color: '#1E2B4A', color2: '#4ea6dc', folders: [], pins: []}]}}));
  await chooseImport(s);
  result = await apply(s, 'merge');
  await exportFrom(s, {});
  const {spaces: c} = JSON.parse(C.file.read());
  const HEX = /^#[0-9a-fA-F]{6}$/, by = Object.fromEntries(c.spaces.map(x => [x.name, x]));
  check(c.spaces.map(x => x.name).join() === 'Space 1,Space 2,Space 3,Good,From a file,Good file',
        `stored spaces without a name, or with a number for one, are Space N (${c.spaces.map(x => x.name)}; ${result})`);
  check(c.spaces.every(x => HEX.test(x.color)) && !by['Space 2']?.color2 && !by['From a file']?.color2,
        `every space has a colour that is one (${c.spaces.map(x => x.color)})`);
  check(by['Space 1']?.color === '#2FDA85' && by.Good?.color === '#1e2b4a' && by.Good.color2 === '#4EA6DC' && by['Good file']?.color === '#1E2B4A' && by['Good file'].color2 === '#4ea6dc',
        'good ones are kept as they are');
  for (const name of ['Space 1', 'From a file']) {
    const got = Object.fromEntries((by[name]?.folders || []).map(f => [f.name, f.color || '']));
    check(Object.keys(BAD).every(k => got[k] === '') && Object.entries(GOOD).every(([k, v]) => got[k] === v),
          `the folders of ${name}: the good colours, the others the space's own (${JSON.stringify(got)})`);
  }
  check(!c.default_profile?.color && HEX.test(c.profiles?.[0]?.color), `and the profiles' (${c.default_profile?.color || 'none'}, ${c.profiles?.[0]?.color})`);
  await closeSettingsWindow(s);
  const br = cdp((await (await fetch(`http://127.0.0.1:${C.port}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(C.child, C.logPath, check, 'C', () => br.send('Browser.close'));
}
if (failures) console.log(`  (profiles and files kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
