#!/usr/bin/env node
// Platforms: linux win
// A site is offered once in the command bar (LOAF-222). After a visit,
// Chromium adds a site's own search engine (keyword "github.com", from its
// OpenSearch description) beside Loafer's ready-made one ("gh"), and "git"
// offered GitHub twice -- YouTube the same.
//
// A first launch opens the command bar, which seeds the ready-made site
// searches, and quits. Then the profile's search engines get what a visit
// would have added: a copy of GitHub's and YouTube's, keyword the site's
// host, marked auto-added (safe_for_autoreplace), as Chromium marks them --
// written into Web Data with sqlite3 between the launches. A second launch:
// "git" and "you" offer GitHub and YouTube once each, the ready-made entry
// (Tab searches with "gh" / "yt"); "github.com" typed exactly offers its
// own entry, once; a different site of the same name (YouTube Music) keeps
// its own row.
//
//   node scripts/verify-site-dupes.mjs <chrome binary> <port>
//
// Its own browser, twice, on a throwaway profile. Needs sqlite3; without it,
// says so and skips. In the win11 VM (LOAF-473), a launch before those
// visits the three sites instead, served here (see addByVisits): Windows
// drops rows written from outside.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
try { execFileSync('sqlite3', ['-version'], {stdio: 'ignore'}); } catch {
  console.log('  ok   skipped: no sqlite3 to add the auto-added engines with'); process.exit(0);
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-dupes-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

async function launch(label, extra = []) {
  const log = path.join(TMP, `${label}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', ...extra, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await sleep(1500);
  const page = cdp((await until(async () => (await targets()).find(t => t.type === 'page' && t.url === 'about:blank'))).webSocketDebuggerUrl);
  await page.ready;
  // Ctrl+L on the page opens the command bar; its page, attached.
  const openBar = async () => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await page.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, nativeVirtualKeyCode: 76});
    }
    const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
    const bar = cdp(t.webSocketDebuggerUrl); await bar.ready;
    await until(() => bar.eval(`document.visibilityState === 'visible'`));
    await sleep(600);
    return bar;
  };
  const quit = () => quitCleanly(child, log, check, `site dupes (${label})`, () => br.send('Browser.close'));
  const windows = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
  return {openBar, quit, page, windows};
}

// The offered sites for what's typed: each site row's name and address.
async function offered(bar, text) {
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(700);
  return bar.eval(`[...document.querySelectorAll('#results .match.offer')].map(r =>
      r.querySelector('.main')?.textContent.trim() + ' ' + (r.querySelector('.desc')?.textContent.trim() || ''))`);
}

// ---------------------------------------------------------------------------
// In the win11 VM (LOAF-473) the auto-added ones come from visits instead.
// Windows signs each row of the table (Chromium's url_hash, encrypted with
// the profile's key; keyword_table.cc) and drops on load any whose signature
// doesn't match: rows written with sqlite3 would be gone. So each site's
// front page is served here, naming its OpenSearch description as GitHub's
// and YouTube's do, and visited -- first, on the fresh profile: Chromium
// adds none for a host that already has a search of the user's (the
// ready-made gh, yt), so these duplicates are a profile's that met the sites
// before it had Loafer's own.
const WINDOWS = path.basename(BIN) === 'loafer-vm.mjs';
async function addByVisits() {
  const SITES = {
    'github.com': ['GitHub', 'https://github.com/search?q={searchTerms}'],
    'youtube.com': ['YouTube', 'https://www.youtube.com/results?search_query={searchTerms}'],
    'music.youtube.com': ['YouTube Music', 'https://music.youtube.com/search?q={searchTerms}'],
  };
  const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1',
                           '-subj', '/CN=github.com', '-addext', `subjectAltName=${Object.keys(SITES).map(h => `DNS:${h}`).join(',')}`],
               {stdio: 'ignore'});
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const server = https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
    const [name, url] = SITES[(req.headers.host || '').replace(/:\d+$/, '')] || [];
    if (!name) { res.writeHead(404); res.end(); return; }
    if (req.url === '/osd.xml') {
      res.writeHead(200, {'Content-Type': 'application/opensearchdescription+xml'});
      res.end(`<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">` +
              `<ShortName>${esc(name)}</ShortName><Url type="text/html" template="${esc(url)}"/></OpenSearchDescription>`);
    } else {
      res.writeHead(200, {'Content-Type': 'text/html'});
      res.end(`<title>${esc(name)}</title><link rel="search" type="application/opensearchdescription+xml" title="${esc(name)}" href="/osd.xml">${esc(name)}`);
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const b = await launch('visits', ['--ignore-certificate-errors',
    `--host-resolver-rules=${Object.keys(SITES).map(h => `MAP ${h} 127.0.0.1:${port}`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`]);
  for (const host of Object.keys(SITES)) {
    await b.page.send('Page.navigate', {url: `https://${host}/`, transitionType: 'typed'});
    await until(() => b.page.eval(`location.host === ${JSON.stringify(host)} && document.readyState === 'complete'`));
    await sleep(2500);  // its description fetched, the row added
  }
  await b.quit();
  server.close();
}
if (WINDOWS) await addByVisits();

// 1. The ready-made site searches, seeded.
console.log('the ready-made site searches');
{
  const b = await launch('seed');
  const bar = await b.openBar();
  const o = await offered(bar, 'git');
  check(o.length === 1 && /GitHub/.test(o[0]), `${WINDOWS ? 'after the visits' : 'before any visit'}, "git" offers GitHub once (${JSON.stringify(o)})`);
  await b.quit();
}

// 2. What a visit to GitHub, YouTube and YouTube Music adds.
const DB = path.join(PROFILE, 'Default', 'Web Data');
const sql = q => execFileSync('sqlite3', [DB, q], {encoding: 'utf8'}).trim();
const auto = (from, keyword, name, url) => sql(`CREATE TEMP TABLE t AS SELECT * FROM keywords WHERE keyword = '${from}';
    UPDATE t SET id = (SELECT MAX(id) + 1 FROM keywords), keyword = '${keyword}', safe_for_autoreplace = 1, prepopulate_id = 0,
      sync_guid = lower(hex(randomblob(16)))${name ? `, short_name = '${name}'` : ''}${url ? `, url = '${url}'` : ''};
    INSERT INTO keywords SELECT * FROM t; DROP TABLE t;`);
const ready = sql(`SELECT keyword FROM keywords WHERE keyword IN ('gh', 'yt') ORDER BY keyword`).split('\n');
check(ready.join() === 'gh,yt', `the ready-made GitHub and YouTube are in Web Data (${ready.join()})`);
if (!WINDOWS) {
  auto('gh', 'github.com');
  auto('yt', 'youtube.com');
  auto('yt', 'music.youtube.com', 'YouTube Music', 'https://music.youtube.com/search?q={searchTerms}');
}
const autos = sql(`SELECT keyword FROM keywords WHERE safe_for_autoreplace = 1
    AND keyword IN ('github.com', 'youtube.com', 'music.youtube.com') ORDER BY keyword`).split('\n');
check(autos.join() === 'github.com,music.youtube.com,youtube.com', `and the auto-added ones beside them (${autos.join()})`);

// 3. Each site once.
console.log('each site offered once');
{
  const b = await launch('dupes');
  const bar = await b.openBar();
  let o = await offered(bar, 'git');
  check(o.length === 1 && /^GitHub/.test(o[0]), `"git": GitHub once, not twice (${JSON.stringify(o)})`);
  const tab = await bar.eval(`(() => { const i = document.getElementById('input');
      i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true})); return document.querySelector('.pill, #pill, [data-keyword]')?.textContent?.trim() || document.body.dataset['mode'] || ''; })()`);
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  o = await offered(bar, 'you');
  const yt = o.filter(r => /^YouTube(?! Music)/.test(r)), music = o.filter(r => /^YouTube Music/.test(r));
  check(yt.length === 1, `"you": YouTube once, not twice (${JSON.stringify(o)})`);
  check(music.length === 1, `and YouTube Music, another site, keeps its own row (${JSON.stringify(music)})`);
  o = await offered(bar, 'gh');
  check(o.length === 1 && /^GitHub/.test(o[0]), `"gh", the ready-made keyword: GitHub once (${JSON.stringify(o)})`);
  o = await offered(bar, 'github.com');
  check(o.length === 1 && /^GitHub/.test(o[0]), `"github.com", the auto-added one's keyword typed exactly: GitHub once (${JSON.stringify(o)})`);
  console.log(`  (Tab on "git": ${tab || 'n/a'})`);
  await b.quit();
}

console.log(failures ? `\n${failures} site-dupes check(s) failed` : '\nall site-dupes checks passed');
fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
