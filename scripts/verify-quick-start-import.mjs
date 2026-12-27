#!/usr/bin/env node
// Platforms: linux win
// The quick start's "Moving in" (LOAF-527): Loafer as the default browser,
// and bringing things over from the browser the user had.
//
// The default browser goes through a stand-in, --loafer-default-browser, so
// the machine's own is never touched: "ask" behaves as Windows does -- Make
// default says to pick Loafer in Windows' settings, with "Open again", and
// the step finds it done on its own a look later; "policy" says an
// administrator decides, with no button.
//
// The other browsers are a fake "computer" under --loafer-import-root: a
// Chrome with two profiles, its own icon and the system's default, and a
// Brave with one, no icon. The cards, the default's first and chosen, its
// "Your default" badge, each Chrome card naming its profile and Brave's
// none, as it has one; Chrome's icon and Brave's letter tile; the pills,
// Bookmarks and History on; Passwords on shows Chrome's export steps, and
// its Choose file… takes a Chrome passwords CSV
// (--loafer-import-passwords-file stands in for the picker) through
// Chromium's password importer. Bring over with search engines and autofill
// too: what came, counted -- bookmarks, history, an engine, autofill
// entries and the passwords -- and the old bookmarks bar pinned in the
// space as "From Chrome", its folder inside, collapsed. Then "Bring things
// from another browser too", Brave, and a tally of its own. After the quit,
// Loafer's own profile holds it all: the bookmarks in BookmarkModel, the
// pages in History, the engine and autofill in Web Data, the passwords in
// Login Data; Chromium's bookmarks bar not switched on.
//
// The fake computer: <dir>/<key> is a browser's user-data folder (chrome,
// edge, brave, vivaldi, chromium), <dir>/<key>/icon.png its icon,
// <dir>/default the default browser's key; nothing else on the machine is
// looked at. --loafer-default-browser takes no, ask, yes, policy or none;
// --loafer-import-file stands in for the picker of a bookmarks file.
//
//   node scripts/verify-quick-start-import.mjs <chrome binary> <port>
//
// Uses <port> (DevTools). Its own browser, twice, throwaway profiles; the
// fake browsers' databases written with node:sqlite.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-qs-import-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- The fake computer ---------------------------------------------------------
// Chromium's times: microseconds since 1601.
const chromiumTime = ms => BigInt(ms) * 1000n + 11644473600000000n;
const NOW = Date.now();
const ROOT = path.join(TMP, 'computer');

function writeLocalState(userData, profiles) {
  fs.mkdirSync(userData, {recursive: true});
  const cache = {};
  for (const [dir, name] of profiles) cache[dir] = {name};
  fs.writeFileSync(path.join(userData, 'Local State'), JSON.stringify({
    profile: {info_cache: cache, profiles_order: profiles.map(([dir]) => dir)},
  }));
}
let nextId = 10;
const url = (name, u) => ({date_added: String(chromiumTime(NOW - 86400000)), date_last_used: '0',
                           id: String(nextId++), name, type: 'url', url: u});
const folder = (name, children) => ({children, date_added: String(chromiumTime(NOW - 86400000)),
                                     date_modified: '0', id: String(nextId++), name, type: 'folder'});
function writeBookmarks(dir, bar, other) {
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({checksum: '', version: 1, roots: {
    bookmark_bar: {...folder('Bookmarks bar', bar), id: '1'},
    other: {...folder('Other bookmarks', other), id: '2'},
    synced: {...folder('Mobile bookmarks', []), id: '3'},
  }}, null, 1));
}

// Chrome: Default with everything, "Profile 1" with bookmarks alone.
const CHROME = path.join(ROOT, 'chrome');
writeLocalState(CHROME, [['Default', 'Person 1'], ['Profile 1', 'Work']]);
const chromeDefault = path.join(CHROME, 'Default');
writeBookmarks(chromeDefault,
    [url('Alpha', 'http://alpha.test/'), folder('Reading', [url('Beta', 'http://beta.test/')])],
    [url('Gamma', 'http://gamma.test/')]);
writeBookmarks(path.join(CHROME, 'Profile 1'), [url('Work page', 'http://work.test/')], []);
{
  const db = new DatabaseSync(path.join(chromeDefault, 'History'));
  db.exec(`CREATE TABLE urls(id INTEGER PRIMARY KEY AUTOINCREMENT, url LONGVARCHAR, title LONGVARCHAR,
           visit_count INTEGER DEFAULT 0 NOT NULL, typed_count INTEGER DEFAULT 0 NOT NULL,
           last_visit_time INTEGER NOT NULL, hidden INTEGER DEFAULT 0 NOT NULL)`);
  const add = db.prepare('INSERT INTO urls(url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?, 0)');
  add.run('http://history-one.test/', 'History one', 3, 1, chromiumTime(NOW - 3600000));
  add.run('http://history-two.test/page', 'History two', 1, 0, chromiumTime(NOW - 7200000));
  // Not a page: left behind.
  add.run('chrome://settings/', 'Settings', 2, 0, chromiumTime(NOW - 7200000));
  db.close();
}
{
  const db = new DatabaseSync(path.join(chromeDefault, 'Web Data'));
  db.exec(`CREATE TABLE keywords(id INTEGER PRIMARY KEY, short_name VARCHAR NOT NULL, keyword VARCHAR NOT NULL,
           url VARCHAR NOT NULL, safe_for_autoreplace INTEGER DEFAULT 0, prepopulate_id INTEGER DEFAULT 0,
           created_by_policy INTEGER DEFAULT 0)`);
  const kw = db.prepare('INSERT INTO keywords(short_name, keyword, url, safe_for_autoreplace, prepopulate_id) VALUES (?, ?, ?, ?, ?)');
  kw.run('Wiki Search', 'wk', 'https://wiki.test/search?q={searchTerms}', 0, 0);
  // Chrome's own, and one it made from a visit: neither comes.
  kw.run('Google', 'google.com', '{google:baseURL}search?q={searchTerms}', 0, 1);
  kw.run('visited.test', 'visited.test', 'https://visited.test/?q={searchTerms}', 1, 0);
  db.exec(`CREATE TABLE autofill(name VARCHAR, value VARCHAR, value_lower VARCHAR, date_created INTEGER DEFAULT 0,
           date_last_used INTEGER DEFAULT 0, count INTEGER DEFAULT 1)`);
  const af = db.prepare('INSERT INTO autofill(name, value, value_lower, date_created, date_last_used, count) VALUES (?, ?, ?, ?, ?, ?)');
  const t = Math.floor(NOW / 1000);
  af.run('email', 'someone@example.test', 'someone@example.test', t - 86400, t, 4);
  af.run('city', 'Ghent', 'ghent', t - 86400, t, 2);
  db.close();
}
// Chrome's icon, as the theme or the .exe gives it: a 1x1 PNG.
fs.writeFileSync(path.join(CHROME, 'icon.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
// Brave: one profile, bookmarks alone, no icon.
const BRAVE = path.join(ROOT, 'brave');
writeLocalState(BRAVE, [['Default', 'Person 1']]);
writeBookmarks(path.join(BRAVE, 'Default'), [url('Brave bar page', 'http://brave-bar.test/')], []);
// Chrome is the system's default browser.
fs.writeFileSync(path.join(ROOT, 'default'), 'chrome\n');
// Chrome's passwords export.
const CSV = path.join(TMP, 'Chrome Passwords.csv');
fs.writeFileSync(CSV, 'name,url,username,password,note\n' +
    'login.test,https://login.test/,ann,correct-horse,\n' +
    'mail.test,https://mail.test/login,ann@mail.test,battery-staple,\n');

// --- The browser ---------------------------------------------------------------
let child = null, current = '';
async function launch(tag, profile, extra = []) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--disable-features=OptimizationHints,MediaRouter', '--disable-audio-output',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,900',
    '--ozone-override-screen-size=1920,1200', '--loafer-quick-start',
    `--loafer-import-root=${ROOT}`, `--loafer-import-passwords-file=${CSV}`,
    ...extra,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    console.log(`  FAIL the browser never came up (${tag})`); process.exit(1);
  }
}
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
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
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(prefix) {
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith(prefix)), 15000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}
const click = (bar, sel) => bar.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || e.disabled) return false; e.click(); return true; })()`);
const title = bar => bar.eval(`document.querySelector('.qs-title')?.textContent`);
const row = bar => bar.eval(`(() => { const r = document.querySelector('#qs-mi-default-row');
    return r && {state: r.dataset.state, title: r.querySelector('.qs-row-title')?.textContent,
                 note: r.querySelector('.qs-row-note')?.textContent,
                 button: document.querySelector('#qs-mi-default')?.textContent || ''}; })()`);
// The guide's "Moving in", from its first step.
async function movingIn(bar) {
  await until(() => bar.eval(`document.body.classList.contains('guide') && !!document.querySelector('#qs-next')`), 10000);
  await click(bar, '#qs-next');
  await until(async () => await title(bar) === 'Make your first space', 5000);
  await click(bar, '#qs-next');
  return until(async () => await title(bar) === 'Moving in', 5000);
}

// --- 1. Everything, from Chrome --------------------------------------------------
console.log('>> 1. a new profile: the default browser as Windows asks, and Chrome brought over');
const profile = path.join(TMP, 'profile');
await launch('ask', profile, ['--loafer-default-browser=ask']);
let bar = await attach('chrome://loafer-commandbar');
check(bar && await movingIn(bar), 'the guide\'s third step is "Moving in"');

// The default browser, as on Windows.
const before = await until(async () => { const r = await row(bar); return r?.state ? r : null; });
check(before?.state === 'not-default' && before.button === 'Make default',
      `not the default yet: "Make default" (${JSON.stringify(before)})`);
await click(bar, '#qs-mi-default');
const asked = await until(async () => { const r = await row(bar); return r?.state === 'asked' ? r : null; }, 4000);
check(asked?.title === 'Pick Loafer in Windows\' settings' && /Set default/.test(asked.note) && asked.button === 'Open again',
      `Make default as on Windows: pick Loafer in Windows' settings, "Open again" (${JSON.stringify(asked || await row(bar))})`);
const done = await until(async () => { const r = await row(bar); return r?.state === 'default' ? r : null; }, 8000);
check(done?.title === 'Loafer opens your links' && /Settings › Startup/.test(done.note) && !done.button,
      `the step looks again by itself and finds it done (${JSON.stringify(done || await row(bar))})`);

// The cards.
const cards = await until(() => bar.eval(`(() => { const s = [...document.querySelectorAll('#qs-mi-sources .qs-source')];
    return s.length && s.map(c => ({source: c.dataset.source, on: c.classList.contains('on'),
        name: c.querySelector('.qs-engine-name')?.textContent, profile: c.querySelector('.qs-engine-desc')?.textContent || '',
        badge: c.querySelector('.qs-privacy')?.textContent || '',
        icon: (c.querySelector('img')?.src || '').slice(0, 22), tile: c.querySelector('.qs-tile')?.textContent || ''})); })()`), 15000);
const sum = (cards || []).map(c => `${c.source}${c.on ? '*' : ''}:${c.profile}`).join(', ');
check(cards?.length === 4 && cards[0].source === 'chrome' && cards[1].source === 'chrome' && cards[2].source === 'brave' &&
      cards[3].source === 'file', `a card per profile, Chrome's -- the default's -- first, then "A file" (${sum})`);
check(cards?.[0]?.on && !cards.slice(1).some(c => c.on) && cards[0].profile === 'Person 1' && cards[1].profile === 'Work',
      `the default's first profile chosen, each of Chrome's two cards with its profile's name (${sum})`);
check(cards?.[2]?.profile === '', `Brave, with one profile, names none (${sum})`);
check(cards?.[0]?.badge === 'Your default' && !cards[2].badge, 'Chrome says it\'s the default browser, Brave doesn\'t');
check(cards?.[0]?.icon === 'data:image/png;base64,' && cards[2].icon === '' && cards[2].tile === 'B',
      `Chrome shows its own icon, Brave its letter (${JSON.stringify(cards?.map(c => c.icon || c.tile))})`);

// The pills.
const pills = () => bar.eval(`[...document.querySelectorAll('#qs-mi-items .qs-choice')].map(p => ({item: p.dataset.item,
    on: p.classList.contains('on'), text: p.textContent}))`);
const p0 = await pills();
check(JSON.stringify(p0.map(p => p.item)) === '["bookmarks","history","search","autofill","passwords"]' &&
      JSON.stringify(p0.map(p => p.on)) === '[true,true,false,false,false]' && p0[0].text === 'Bookmarks ✓',
      `pills: Bookmarks ✓ and History ✓ on, search engines, autofill and passwords off (${p0.map(p => p.text).join(' | ')})`);

// Passwords: Chrome's come as its export.
await click(bar, '.qs-choice[data-item="passwords"]');
const pw = await until(() => bar.eval(`document.querySelector('#qs-mi-passwords')?.textContent`), 3000);
check(/Chrome keeps your passwords locked to itself/.test(pw || '') && /Export passwords/.test(pw || '') &&
      /Delete the file afterwards/.test(pw || ''),
      `Passwords on: Chrome's export, step by step, and to delete the file after (${(pw || '').slice(0, 80)}…)`);
await click(bar, '#qs-mi-passwords-file');
const pwDone = await until(() => bar.eval(`document.querySelector('#qs-mi-passwords-done')?.textContent`), 15000);
check(pwDone === '2 passwords brought over.', `its Choose file… brings the CSV's passwords over, the cards still there (${pwDone})`);

// Bring over, with search engines and autofill.
await click(bar, '.qs-choice[data-item="search"]');
await click(bar, '.qs-choice[data-item="autofill"]');
check(await click(bar, '#qs-mi-bring'), 'Bring over');
const progress = await until(() => bar.eval(`(() => { const p = document.querySelector('#qs-mi-progress');
    return p && {label: p.querySelector('.qs-section')?.textContent, line: p.querySelector('.qs-line')?.textContent}; })()`), 5000);
// Over in moments on a profile this small: seen if caught, not required.
if (progress) {
  check(progress.label === 'Bringing things over from Chrome' && /You can go on with the guide meanwhile/.test(progress.line),
        `while it runs: a bar, "Bringing things over from Chrome" (${JSON.stringify(progress)})`);
}
const result = await until(() => bar.eval(`document.querySelector('#qs-mi-done .qs-line')?.textContent`), 60000);
check(/^Brought over from Chrome: 3 bookmarks, 2 pages of history, 1 search engine, 2 autofill entries and 2 passwords\./.test(result || ''),
      `done: what came, counted (${result})`);
check(/Your bookmarks bar is pinned in Home as "From Chrome"\./.test(result || ''),
      'and where the bookmarks bar went: pinned in Home as "From Chrome"');
const error = await bar.eval(`document.querySelector('#qs-mi-error')?.textContent || ''`);
check(!error, `no error (${error})`);

// Brave too: its own tally.
await click(bar, '#qs-mi-another');
await until(() => bar.eval(`!!document.querySelector('#qs-mi-sources')`), 3000);
await click(bar, '.qs-source[data-source="brave"]');
const bravePills = await pills();
check(JSON.stringify(bravePills.filter(p => p.on).map(p => p.item)) === '["bookmarks","history"]',
      'another card chosen starts again at bookmarks and history');
await click(bar, '#qs-mi-bring');
const brave = await until(async () => {
  const t = await bar.eval(`document.querySelector('#qs-mi-done .qs-line')?.textContent`);
  return /Brave/.test(t || '') ? t : null;
}, 60000);
check(/^Brought over from Brave: 1 bookmark\./.test(brave || '') && /as "From Brave"/.test(brave || ''),
      `"Bring things from another browser too": Brave, counted on its own (${brave})`);

// The guide goes on meanwhile, and its last word.
await click(bar, '#qs-next');
check(await until(async () => await title(bar) === 'Pick your search', 3000), 'Next goes on to the search');
bar.close();
await sleep(1500);
await quit();

// What Loafer's profile holds now.
const prefs = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8'));
const space = prefs?.loafer?.spaces?.spaces?.[0] || {};
const folders = space.folders || [];
const fromChrome = folders.find(f => f.name === 'From Chrome' && !f.parent);
const reading = fromChrome && folders.find(f => f.name === 'Reading' && f.parent === fromChrome.id);
const pinsIn = id => (space.pins || []).filter(p => p.folder === id).map(p => p.url);
check(fromChrome && fromChrome.collapsed && JSON.stringify(pinsIn(fromChrome.id)) === '["http://alpha.test/"]',
      `"From Chrome" is pinned in the space, collapsed, with the bar's page (${JSON.stringify(fromChrome)}: ${pinsIn(fromChrome?.id)})`);
check(reading && JSON.stringify(pinsIn(reading.id)) === '["http://beta.test/"]',
      `and the bar's folder inside it, with its page (${JSON.stringify(reading)})`);
check(!(space.pins || []).some(p => p.url === 'http://gamma.test/'), 'other bookmarks aren\'t pinned');
check(folders.some(f => f.name === 'From Brave'), 'Brave\'s bar pinned too, as "From Brave"');
check(prefs?.bookmark_bar?.show_on_all_tabs !== true, 'Chromium\'s bookmarks bar isn\'t switched on');
const bookmarks = fs.readFileSync(path.join(profile, 'Default', 'Bookmarks'), 'utf8');
check(['alpha', 'beta', 'gamma', 'brave-bar'].every(h => bookmarks.includes(`http://${h}.test/`)),
      'every bookmark is in Loafer\'s bookmarks, where the command bar finds them');
const read = (file, sql) => { const db = new DatabaseSync(path.join(profile, 'Default', file), {readOnly: true});
                              try { return db.prepare(sql).all(); } finally { db.close(); } };
const pages = read('History', 'SELECT url FROM urls').map(r => r.url);
check(pages.includes('http://history-one.test/') && pages.includes('http://history-two.test/page') &&
      !pages.includes('chrome://settings/'), `the pages are in Loafer's history, not Chrome's own (${pages.length} pages)`);
const keywords = read('Web Data', 'SELECT keyword, url FROM keywords').map(r => r.keyword);
check(keywords.includes('wk') && !keywords.includes('visited.test'),
      `Wiki Search came, the engine Chrome made from a visit didn't (${keywords.join(', ')})`);
const autofill = read('Web Data', 'SELECT name, value FROM autofill').map(r => `${r.name}=${r.value}`);
check(autofill.includes('email=someone@example.test') && autofill.includes('city=Ghent'),
      `autofill's entries came (${autofill.join(', ')})`);
const logins = read('Login Data', 'SELECT origin_url, username_value FROM logins').map(r => r.username_value);
check(logins.length === 2 && logins.includes('ann') && logins.includes('ann@mail.test'),
      `the passwords are in Loafer's (${logins.join(', ')})`);

// --- 2. Set by an administrator -----------------------------------------------
console.log('>> 2. the default browser set by policy');
await launch('policy', path.join(TMP, 'policy'), ['--loafer-default-browser=policy']);
bar = await attach('chrome://loafer-commandbar');
check(bar && await movingIn(bar), 'Moving in');
const policy = await until(async () => { const r = await row(bar); return r?.state ? r : null; });
check(policy?.state === 'policy' && /administrator/.test(policy.note) && !policy.button,
      `the row says an administrator decides, and offers no button (${JSON.stringify(policy)})`);
bar.close();
await quit();

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `FAILED: ${failures}` : 'PASS');
process.exit(failures ? 1 : 0);
