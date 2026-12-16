#!/usr/bin/env node
// Platforms: linux win
// History of Loafer's own (LOAF-283): Ctrl+H in the command bar (LOAF-312,
// which took the sidebar's history sheet away) and the history page,
// loafer://history.
//
// Ctrl+H: on a page it opens the command bar on @history -- no history page
// opens -- the pages newest first, an older one after today's, and "All
// history" last; Ctrl+H again, in the bar, shuts it, and so does Escape.
// Typing searches; nothing found leaves "All history"; Enter opens a page in
// the tab on screen, Ctrl+Enter in a new tab; a page visited since shows up
// first. "All history" opens the page searching what was typed. The sidebar
// has no sheet or clock any more: the footer is Downloads, the spaces, +,
// the spaces centred between them; the downloads sheet covers the
// favourites. With the sidebar hidden Ctrl+H still opens the bar.
//
// The page: in the space's colours; by day, a run of one site's pages
// folded into one row that opens; × and two rows picked with their icons
// removed, gone after a reload too; search, and its ?q= in the address; by
// site, most visited first, the time range, a site removed after asking.
// The ⋯ menu's History opens it; Chromium's own page still opens at
// chrome://history. A private window's @history lists none.
//
//   node scripts/verify-history.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the pages, as a.test to e.test). Its
// own browser, twice: a page visited in the first run is moved three days
// back in the History database with sqlite3 before the second -- skipped,
// saying so, without it.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-history-'));
const PROFILE = path.join(TMP, 'profile');

// --- the pages: a.test/one is "Alpha one", and so on --------------------------
const NAMES = {a: 'Alpha', b: 'Beta', c: 'Gamma', d: 'Delta', e: 'Epsilon'};
http.createServer((req, res) => {
  const host = (req.headers.host || '').split('.')[0];
  const title = `${NAMES[host] || host} ${req.url.slice(1).replace(/\?.*/, '') || 'home'}`;
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
}).listen(SITE_PORT, '127.0.0.1');
const url = (h, p) => `http://${h}.test/${p}`;

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  loafer: {spaces: {
    folders_v2: true, next_id: 30,
    // A favourite, for the downloads sheet to cover.
    favorites: [{url: url('e', 'fav'), title: 'Epsilon fav'}],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
             {id: 2, name: 'Work', emoji: '', color: '#f2d66b', folders: [], pins: []}]}}}));

// --- the browser -------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false;
function launch() {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--host-resolver-rules=${Object.keys(NAMES).map(h => `MAP ${h}.test 127.0.0.1:${SITE_PORT}`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) listeners.forEach(l => l(m));
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
// DevTools lists the page by the address it shows, loafer://history.
const isHistoryPage = u => /^(chrome:\/\/loafer-history|loafer:\/\/history)\//.test(u || '');
const newTab = async u => (await fetch(`http://127.0.0.1:${PORT}/json/new?${u}`, {method: 'PUT'})).json();

let br = null, sb = null;
const thrown = [];
async function up() {
  launch();
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    console.log('  FAIL the browser never came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!t) { check(false, 'the sidebar'); process.exit(1); }
  sb = await attach(t);
  await sb.send('Runtime.enable');
  sb.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
    }
  });
  await sleep(1500);
}

// A visit: the tab navigated there, as a link would, and loaded.
async function visit(p, u) {
  await p.send('Page.navigate', {url: u});
  await until(() => p.eval(`location.href === ${JSON.stringify(u)} && document.readyState === 'complete'`));
  await sleep(250);
}
// A key as the keyboard sends it, to a page: unhandled there, the browser's.
async function key(target, k, code, vk, modifiers) {
  // Once it has the focus: on Windows the command bar is a window of its
  // own, and the main one is active again only a fifth of a second after it
  // shuts -- a key DevTools sends the page before then is dropped, as no
  // person's would be.
  await until(() => target.eval('document.hasFocus()'), 3000);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
                                                 windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
// The command bar: one page per window, cached; open is its document
// visible. The one on screen, of the window keys go to.
async function barTarget() {
  for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
    const c = await attach(t);
    const visible = await c.eval(`document.visibilityState === 'visible'`);
    if (visible) return c;
    c.close();
  }
  return null;
}
let bar = null;
const barOpen = async () => { bar?.close(); bar = await barTarget(); return bar; };
const barShut = async () => !(await barTarget().then(c => { c?.close(); return c; }));
const barState = () => bar.eval(`(() => ({
    pill: document.getElementById('pill').hidden ? '' : document.getElementById('pill-name').textContent,
    value: document.getElementById('input').value,
    rows: [...document.querySelectorAll('#results .match')].map(r => ({main: r.querySelector('.main').textContent,
        desc: r.querySelector('.desc').textContent, kind: r.querySelector('.kind').textContent,
        all: r.classList.contains('all-history')})) }))()`);
const barType = text => bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
    i.setSelectionRange(i.value.length, i.value.length); i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
// A key as the keyboard sends it, to the bar.
const barKey = (k, code, vk, modifiers = 0) => key(bar, k, code, vk, modifiers);
const items = st => st.rows.filter(r => !r.all).map(r => r.main);
const pageTabs = async () => (await targets()).filter(t => t.type === 'page' && !(t.url || '').startsWith('chrome://loafer-'));

// --- the first run: a page to move into the past ------------------------------
await up();
const firstTab = await until(() => newTab(url('d', 'old')));
const first = await attach(firstTab);
await until(() => first.eval(`document.title === 'Delta old'`));
await sleep(1500);   // the visit written
first.close();
// Closed, so the restart doesn't bring it back -- and visit it again today.
await fetch(`http://127.0.0.1:${PORT}/json/close/${firstTab.id}`);
await sleep(800);
await quitCleanly(child, LOG, check, 'history (first run)', () => br.send('Browser.close'));
let edited = false;
{
  // Chrome's time: microseconds since 1601. Delta's visit three days back.
  const db = path.join(PROFILE, 'Default', 'History');
  const threeDays = 3 * 86400 * 1e6;
  try {
    execFileSync('sqlite3', [db,
        `UPDATE visits SET visit_time = visit_time - ${threeDays} WHERE url IN (SELECT id FROM urls WHERE url LIKE 'http://d.test/%');` +
        `UPDATE urls SET last_visit_time = last_visit_time - ${threeDays} WHERE url LIKE 'http://d.test/%';`]);
    edited = true;
  } catch (e) {
    console.log(`  skip: the older day needs sqlite3 (${String(e.message).split('\n')[0]})`);
  }
}

// --- the second run: today's pages, oldest first ------------------------------
await up();
const tab = await until(() => newTab(url('b', 'one')));
const page = await attach(tab);
await until(() => page.eval(`document.title === 'Beta one'`));
for (const [h, p] of [['a', 'one'], ['a', 'two'], ['a', 'three'], ['a', 'four'], ['c', 'one']]) {
  await visit(page, url(h, p));
}
await sleep(800);
// Newest first: Gamma, Alpha's four, Beta.
const TODAY = ['Gamma one', 'Alpha four', 'Alpha three', 'Alpha two', 'Alpha one', 'Beta one'];

console.log('>> 1. Ctrl+H: the command bar on @history');
{
  const before = (await pageTabs()).length;
  await key(page, 'h', 'KeyH', 72, 2);
  check(!!await until(barOpen), 'Ctrl+H on a page opens the command bar');
  const st = bar && await until(async () => { const st = await barState(); return items(st).length >= TODAY.length && st; });
  check(!!st && st.pill === 'History' && st.value === '', `on @history, nothing typed (${JSON.stringify(st && {pill: st.pill, value: st.value})})`);
  if (st) {
    check(JSON.stringify(items(st).slice(0, TODAY.length)) === JSON.stringify(TODAY),
          `the pages newest first: ${JSON.stringify(items(st))}`);
    if (edited) {
      check(items(st).at(-1) === 'Delta old', `the page from three days ago after today's (${JSON.stringify(items(st))})`);
    }
    const last = st.rows.at(-1);
    check(!!last?.all && last.main === 'All history', `"All history" last (${JSON.stringify(last)})`);
  }
  // Ctrl+H in the bar shuts it, as Ctrl+L does.
  await barKey('h', 'KeyH', 72, 2);
  check(!!await until(barShut, 3000), 'Ctrl+H again, in the bar, shuts it');
  check((await pageTabs()).length === before, 'no history page opens');
  // (Ctrl+H sent to the page with the bar open isn't a case: the bar has
  // the focus, and a key given to the page takes it, the bar closing on
  // that before the key arrives -- which then opens it again.)
}

console.log('>> 2. search and open');
{
  if (!await barShut()) {
    await until(barOpen);
    await barKey('Escape', 'Escape', 27);
    await until(barShut, 3000);
  }
  await visit(page, url('e', 'new'));
  await sleep(800);
  await key(page, 'h', 'KeyH', 72, 2);
  await until(barOpen);
  const fresh = await until(async () => { const st = await barState(); return items(st)[0] === 'Epsilon new' && st; });
  check(!!fresh, `a page visited since is first (${JSON.stringify(fresh ? items(fresh).slice(0, 3) : null)})`);
  await barType('Beta');
  const st = await until(async () => { const st = await barState(); return items(st).length === 1 && st; });
  check(!!st && items(st)[0] === 'Beta one' && st.rows.at(-1)?.desc.includes('Beta'),
        `"Beta" lists Beta's page, and "All history" searches it on the page (${JSON.stringify(st?.rows)})`);
  await barType('zzz');
  const none = await until(async () => { const st = await barState(); return !items(st).length && st; });
  check(!!none && none.rows.length === 1 && none.rows[0].all, `nothing found leaves "All history" (${JSON.stringify(none?.rows)})`);
  await barType('Beta');
  await until(async () => items(await barState())[0] === 'Beta one');
  await barKey('Enter', 'Enter', 13);
  check(!!await until(() => page.eval(`location.href === ${JSON.stringify(url('b', 'one'))}`)), 'Enter opens it in the tab on screen');
  check(!!await until(barShut, 3000), 'and the bar shuts');
  const tabsBefore = (await pageTabs()).length;
  await key(page, 'h', 'KeyH', 72, 2);
  await until(barOpen);
  await barType('Alpha two');
  await until(async () => items(await barState())[0] === 'Alpha two');
  await barKey('Enter', 'Enter', 13, 2);
  const opened = await until(async () => (await pageTabs()).find(t => t.url === url('a', 'two')));
  check(!!opened && (await pageTabs()).length === tabsBefore + 1, 'Ctrl+Enter opens it in a new tab');
  if (opened) await fetch(`http://127.0.0.1:${PORT}/json/close/${opened.id}`);
  await fetch(`http://127.0.0.1:${PORT}/json/activate/${tab.id}`);
  await sleep(500);
}

console.log('>> 3. Escape, the footer, the sidebar hidden');
{
  await key(page, 'h', 'KeyH', 72, 2);
  await until(barOpen);
  await barKey('Escape', 'Escape', 27);
  check(!!await until(barShut, 3000), 'Escape shuts it at once, not back to the plain bar');
  const f = await sb.eval(`(() => {
      const box = s => { const r = document.querySelector(s).getBoundingClientRect(); return {l: r.left, r: r.right}; };
      const dl = box('#downloads'), sp = [...document.querySelectorAll('#spaces .sp')].map(e => e.getBoundingClientRect()),
            plus = box('#newspace');
      return {sheet: !!document.querySelector('#hist-sheet'), clock: !!document.querySelector('#history'),
              buttons: [...document.querySelectorAll('footer > button')].map(b => b.id),
              left: Math.round(sp[0].left - dl.r), right: Math.round(plus.l - sp.at(-1).right)}; })()`);
  check(!f.sheet && !f.clock && JSON.stringify(f.buttons) === '["downloads","newspace"]',
        `no history sheet or clock in the sidebar; the footer is Downloads, the spaces, + (${JSON.stringify(f.buttons)})`);
  check(Math.abs(f.left - f.right) <= 1, `the spaces centred between them (${f.left} px left, ${f.right} px right)`);
  // The downloads sheet lies over the favourites too (Alec, 2026-10-17;
  // checked here, where the profile has one).
  await key(page, 'j', 'KeyJ', 74, 2);
  await until(() => sb.eval(`document.body.classList.contains('dl-open') && !document.body.classList.contains('swiping')`), 3000);
  const dl = await sb.eval(`(() => ({top: Math.round(document.querySelector('#dl-sheet').getBoundingClientRect().top),
      favs: Math.round(document.querySelector('#favs').getBoundingClientRect().top),
      hidden: getComputedStyle(document.querySelector('#favs')).visibility === 'hidden'}))()`);
  check(dl.hidden && Math.abs(dl.top - dl.favs) <= 1, `the downloads sheet covers the favourites (${JSON.stringify(dl)})`);
  await key(page, 'j', 'KeyJ', 74, 2);
  await until(() => sb.eval(`!document.body.classList.contains('dl-open') && !document.body.classList.contains('swiping')`), 3000);
  // The sidebar hidden (Ctrl+S): Ctrl+H opens the bar all the same.
  await key(page, 's', 'KeyS', 83, 2);
  await sleep(900);
  await key(page, 'h', 'KeyH', 72, 2);
  check(!!await until(barOpen), 'with the sidebar hidden, Ctrl+H opens the bar');
  await barKey('Escape', 'Escape', 27);
  await until(barShut, 3000);
  await key(page, 's', 'KeyS', 83, 2);
  await sleep(900);
}

console.log('>> 4. All history: the page, searching the same');
let hp = null;
{
  await key(page, 'h', 'KeyH', 72, 2);
  await until(barOpen);
  await barType('Alpha');
  await until(async () => items(await barState()).length > 0);
  await bar.eval(`document.querySelector('#results .match.all-history').click(), 1`);
  const t = await until(async () => (await targets()).find(t => isHistoryPage(t.url)));
  check(!!t && /[?&]q=Alpha\b/.test(t.url), `"All history" opens Loafer's history page searching "Alpha" (${t?.url})`);
  check(!!await until(barShut, 3000), 'and the bar shuts');
  if (t) {
    hp = await attach(t);
    await hp.send('Runtime.enable');
    hp.on(m => {
      if (m.method === 'Runtime.exceptionThrown') {
        thrown.push('page: ' + String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
      }
    });
  }
}

const hpState = () => hp.eval(`(() => ({
    ready: document.documentElement.classList.contains('ready'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    q: document.querySelector('#q').value,
    heads: [...document.querySelectorAll('.day-head')].map(h => h.firstChild.textContent.trim()),
    rows: [...document.querySelectorAll('.row')].map(r => ({key: r.dataset.key, title: r.querySelector('.t').textContent,
        sub: r.classList.contains('sub'), fold: r.querySelector('.fold')?.textContent.trim() || '',
        selected: r.classList.contains('selected')})),
    sites: [...document.querySelectorAll('.site')].map(s => ({host: s.dataset.host, meta: s.querySelector('.site-name span').textContent})),
    selbar: document.querySelector('#selbar').hidden ? '' : document.querySelector('#sel-count').textContent,
    note: document.querySelector('#note').hidden ? '' : document.querySelector('#note').textContent }))()`);
const setQ = text => hp.eval(`(() => { const q = document.querySelector('#q'); q.value = ${JSON.stringify(text)}; q.dispatchEvent(new Event('input')); })()`);

console.log('>> 5. the page, by day');
if (hp) {
  const a = await until(async () => { const s = await hpState(); return s.ready && s.rows.length && s; });
  check(!!a && a.accent.toLowerCase() === '#5b8def', `in the space's colours (${a?.accent})`);
  // A web page's icon alone, no letter over it (Alec, 2026-10-17: the
  // letter tile showed through every icon).
  const tiles = await hp.eval(`[...document.querySelectorAll('.row .fi, .site .fi')].map(f => ({text: f.textContent,
      icon: f.classList.contains('has-icon'), bg: f.style.backgroundColor}))`);
  check(tiles.length > 0 && tiles.every(t => t.icon && !t.text && !t.bg),
        `each page's icon has no letter or tile behind it (${JSON.stringify(tiles.slice(0, 2))})`);
  check(!!a && a.q === 'Alpha' && a.rows.every(r => r.title.startsWith('Alpha')),
        `searching "Alpha" from the address (${JSON.stringify(a?.rows.map(r => r.title))})`);
  await setQ('');
  const all = await until(async () => { const s = await hpState(); return s.rows.some(r => r.title === 'Beta one') && s; });
  const fold = all?.rows.find(r => r.fold);
  check(!!fold && /^\+\d+ pages/.test(fold.fold) && !all.rows.some(r => r.sub),
        `a run of one site folds into one row (${JSON.stringify(all?.rows.map(r => r.title + (r.fold ? ` [${r.fold}]` : '')))})`);
  check(!!all && all.heads[0] === 'Today' && (!edited || all.rows.some(r => r.title === 'Delta old')),
        `the days as heads (${JSON.stringify(all?.heads)})`);
  await hp.eval(`document.querySelector('.row .fold').click(), 1`);
  const open = await until(async () => { const s = await hpState(); return s.rows.filter(r => r.sub).length >= 3 && s; });
  check(!!open, `the fold opens to its pages (${open?.rows.filter(r => r.sub).map(r => r.title)})`);
  // × on one row.
  await hp.eval(`(() => { const r = [...document.querySelectorAll('.row')].find(r => r.querySelector('.t').textContent === 'Epsilon new');
      [...r.querySelectorAll('.acts .x')].find(b => b.title === 'Remove from history').click(); })()`);
  await sleep(1500);
  check(!(await hpState()).rows.some(r => r.title === 'Epsilon new'), '× removes a page');
  // Two picked by their icons, removed together.
  for (const t of ['Beta one', 'Alpha one']) {
    await hp.eval(`[...document.querySelectorAll('.row')].filter(r => r.querySelector('.t').textContent === ${JSON.stringify(t)}).at(-1).querySelector('.tile').click(), 1`);
  }
  const picked = await hpState();
  check(picked.selbar === '2 pages selected' && picked.rows.filter(r => r.selected).length === 2,
        `two rows picked by their icons (${picked.selbar})`);
  await hp.eval(`document.querySelector('#sel-remove').click(), 1`);
  await sleep(1500);
  await hp.send('Page.reload');
  const after = await until(async () => { const s = await hpState(); return s.ready && s.rows.length && s; });
  check(!!after && !after.rows.some(r => ['Beta one', 'Alpha one', 'Epsilon new'].includes(r.title)) && !after.selbar,
        `removed together, and still gone after a reload (${JSON.stringify(after?.rows.map(r => r.title))})`);
}

console.log('>> 6. the page, by site');
if (hp) {
  for (const [h, p] of [['b', 'two'], ['b', 'three']]) {
    await visit(page, url(h, p));
  }
  await hp.eval(`document.querySelector('[data-view="site"]').click(), 1`);
  const s = await until(async () => { const s = await hpState(); return s.sites.length >= 2 && s; });
  check(!!s && s.sites[0].host === 'a.test', `most visited first: ${JSON.stringify(s?.sites.map(x => x.host))}`);
  if (edited) {
    check(!!s && s.sites.some(x => x.host === 'd.test'), 'this week has the page from three days ago');
    await hp.eval(`document.querySelector('[data-range="today"]').click(), 1`);
    const today = await until(async () => { const s = await hpState(); return !s.sites.some(x => x.host === 'd.test') && s.sites.length && s; });
    check(!!today, `today leaves it out (${JSON.stringify(today?.sites.map(x => x.host))})`);
    await hp.eval(`document.querySelector('[data-range="all"]').click(), 1`);
    const all = await until(async () => { const s = await hpState(); return s.sites.some(x => x.host === 'd.test') && s; });
    check(!!all, `All has it (${JSON.stringify(all?.sites.map(x => x.host))})`);
  }
  // Removing Beta: it asks first.
  await hp.eval(`document.querySelector('.site[data-host="b.test"] .site-head .x').click(), 1`);
  const ask = await until(() => hp.eval(`document.querySelector('.site[data-host="b.test"] .site-ask')?.textContent || ''`));
  check(!!ask, `removing a site asks first (${ask})`);
  await hp.eval(`[...document.querySelectorAll('.site[data-host="b.test"] .site-ask button')].find(b => b.textContent === 'Remove').click(), 1`);
  await sleep(2000);
  await hp.eval(`document.querySelector('[data-view="day"]').click(), 1`);
  const day = await until(async () => { const s = await hpState(); return s.rows.length && s; });
  check(!!day && !day.rows.some(r => r.title.startsWith('Beta')), `and its pages are gone (${JSON.stringify(day?.rows.map(r => r.title))})`);
}

console.log('>> 7. the ⋯ menu, chrome://history, a private window');
{
  if (hp) {
    await fetch(`http://127.0.0.1:${PORT}/json/close/${(await targets()).find(t => isHistoryPage(t.url))?.id}`);
    hp.close();
    await sleep(500);
  }
  await sb.eval(`document.querySelector('#menu').click(), 1`);
  await sleep(300);
  // In its Your data side menu (LOAF-316).
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.trim() === 'Your data')?.click(), 1`);
  await sleep(200);
  await sb.eval(`[...document.querySelectorAll('.ctx-side .ctx-item')].find(b => b.textContent.trim() === 'History')?.click(), 1`);
  const t = await until(async () => (await targets()).find(t => isHistoryPage(t.url)));
  check(!!t, `the ⋯ menu's History opens the page (${t?.url})`);
  const old = await newTab('chrome://history/');
  const op = old?.webSocketDebuggerUrl ? await attach(old) : null;
  check(!!(op && await until(() => op.eval(`!!document.querySelector('history-app')`))), 'Chromium\'s own page still opens at chrome://history');
  op?.close();
  if (old?.id) await fetch(`http://127.0.0.1:${PORT}/json/close/${old.id}`);
  await fetch(`http://127.0.0.1:${PORT}/json/activate/${tab.id}`);
  await sleep(500);
  // A private window keeps none.
  const before = new Set((await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar')).map(t => t.id));
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN',
                                               windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  }
  const privT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar') && !before.has(t.id)), 10000);
  check(!!privT, 'Ctrl+Shift+N: a private window');
  if (privT) {
    const priv = await attach(privT);
    await sleep(1500);
    // Its own bar opened (a private window opens with it): Escape, then
    // Ctrl+H, sent to its bar.
    const pb = await until(barOpen, 5000);
    if (pb) {
      await barKey('Escape', 'Escape', 27);
      await until(barShut, 3000);
    }
    await priv.eval(`document.querySelector('#urlopen')?.click(), 1`);
    await until(barOpen, 5000);
    if (bar) {
      await barKey('Escape', 'Escape', 27);
      await until(barShut, 3000);
    }
    // Ctrl+H reaches the private window's browser as a key on its sidebar
    // page, which hands it on unhandled.
    await key(priv, 'h', 'KeyH', 72, 2);
    const open = await until(barOpen, 5000);
    await sleep(800);
    const ps = open ? await barState() : null;
    check(!!ps && ps.pill === 'History' && items(ps).length === 0,
          `its @history lists none of the normal window's pages (${JSON.stringify(ps?.rows)})`);
    if (open) {
      await barKey('Escape', 'Escape', 27);
      await until(barShut, 3000);
    }
    priv.close();
  }
}

check(thrown.length === 0, `no script errors (${thrown.slice(0, 3).join(' | ')})`);
bar?.close();
page.close();
await quitCleanly(child, LOG, check, 'history', () => br.send('Browser.close'));
if (!process.env.KEEP_PROFILE) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`profile kept in ${TMP}`);
console.log(failures ? `\n${failures} history check(s) failed` : '\nall history checks passed');
process.exit(failures ? 1 : 0);
