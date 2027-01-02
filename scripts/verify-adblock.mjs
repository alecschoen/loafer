#!/usr/bin/env node
// Platforms: linux win
// Loafer's ad and tracker blocker (LOAF-381), from what really reaches the
// network. A local page asks for an ad image (ad.doubleclick.net, EasyList's
// ||ad.doubleclick.net^), a tracker's script (r42tag.com, EasyPrivacy's
// ||r42tag.com^) and an image of its own; those hosts are mapped to a local
// server with --host-resolver-rules, which counts what arrives. Nothing goes
// to the internet.
//
//   - by default: the ad and the tracker never arrive, the page's own image
//     does, and the page is told ERR_BLOCKED_BY_CLIENT (its <img> fails);
//   - in a private window the same;
//   - the site set to "Allow ads": the tracker is still blocked, the ad comes;
//   - "Allow both": both come;
//   - the switch off in Settings (loafer.adblock.enabled): both come;
//   - the very first page after launch is blocked too, the lists being
//     loaded as the browser starts;
//   - hiding (LOAF-383), sites' own ad boxes hidden, the default: on
//     firstpost.com its own EasyList
//     rule's element and a generic rule's are hidden, a near-miss class
//     stays, an ad added after load is caught by a rescan, a frame's too; on
//     another site only the generic rule; "Allow ads" and the switch off
//     hide nothing;
//   - names that aren't text (LOAF-684): a page, and a frame from another
//     site, with a class and an id holding half a character. The browser
//     goes on, and the page's ordinary names are still looked at;
//   - sites' own ad boxes left (LOAF-396, Brave's Standard), on
//     canyoublockit-style bait: generic rules hide first, then an empty
//     first-party .ad-widget, an empty div[id^="dfp-ad-"] (a rule not keyed
//     by a class or id), a box with the page's own image and one with six
//     words show again; a box with an ad server's image, a div-gpt-ad slot
//     and the site's own rule's element stay hidden. Hide, the default,
//     hides all of them; one site's own choice either way round the
//     setting;
//   - LOAF-421, the warning before a tracker's site: the tab going to the
//     tracker's host, or to the ad server's, or through the tracker on a
//     redirect, gets Loafer's warning page and the host gets nothing; Go
//     back goes back; Open it anyway opens it, and that tab isn't asked
//     again; "Don't warn me" lists it in Settings, Warn again takes it off;
//     the switch off in Settings, no warning;
//   - "Preload pages" on (LOAF-694), a site with that warning against an
//     ordinary one: opened, its link pressed, named in a page's preconnect
//     hint, and fetched ahead by a page the blocker is off for. The ordinary
//     one gets a connection each time, the other none before Open it anyway.
//     Nor with it off, for a page that names both in a 103 answer;
//   - the files a 103 answer names (LOAF-702): an ad's and a tracker's path on
//     sites that aren't listed themselves aren't fetched, an ordinary one is;
//     the same in a private window; the choice of the site being opened
//     counts, and so does whether the file is its own;
//   - frames (LOAF-647): a page with a frame from another site, one from the
//     tracker, one that reaches the tracker by a redirect, one from the ad
//     server and an ad server's frame inside the other site's. By default
//     only the other site's arrives and keeps its box, the listed ones'
//     boxes are gone, and the site controls count all four; a private window
//     and the very first page after launch the same; "Allow ads" on the site
//     in the address bar lets the ad server's in, inside the other site's
//     frame too; "Allow both" and the switch off, all of them. With "Preload
//     pages" on, the tracker doesn't even get a connection;
//   - the site controls panel (step 3, option D): one row, "Ads and
//     trackers blocked" and the count; opened, "1 ad · 1 tracker", Block
//     both chosen and the two hosts by list; "Allow ads" chosen, "Reload to
//     apply", and the reload lets the ad through while the tracker stays
//     blocked; Settings > Privacy's one switch, the panel saying when it's
//     off and its row opening Settings on it; the site's choice saved and
//     still applied after a restart. LOAF-396: Settings' "Sites' own ad
//     boxes", Hide / Leave, and the panel's "Leave this site's own ad
//     boxes" switch (only while ads are blocked), following Settings until
//     the site has its own; both kept across the restart.
//
// Each case is its own browser, its choice seeded in Preferences; the last
// sets them as a person does, from the panel and Settings. The lists are built on
// a worker as the browser starts; each browser still loads one page and
// waits a moment first, so a slow machine doesn't fail the checks.
//
//   node scripts/verify-adblock.mjs <chrome binary> <port>
import {execFileSync, spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
// One exit listener per browser (withBrowser), and LOAF-396 made them a dozen.
process.setMaxListeners(30);
const SITE = 'news.example', AD = 'ad.doubleclick.net', TRACKER = 'r42tag.com';
// Phase 2 (LOAF-383): a site with a hiding rule of its own in EasyList
// (firstpost.com##.newadd), and a generic one (##.ad-slot).
const RULED = 'firstpost.com';
// LOAF-396: a third site, for what the setting alone does after a restart.
const OTHER = 'recipes.example';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- The server: the page, and a count of what reaches each host --------------
let hits = {};
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  if (req.url.startsWith('/page')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>news</title><body>
      <img id="ad" src="http://${AD}:${SITE_PORT}/ad.gif?${req.url}">
      <img id="own" src="http://${SITE}:${SITE_PORT}/own.gif?${req.url}">
      <script>window.__tracker = 'pending';</script>
      <script src="http://${TRACKER}:${SITE_PORT}/tag.js?${req.url}" onload="__tracker='loaded'" onerror="__tracker='failed'"></script>`);
    return;
  }
  // Phase 2's page: an element for the site's own rule, one for a generic
  // rule, a near-miss that must stay, a generic one added after load (a
  // rescan's), and a frame with one of its own.
  if (req.url.startsWith('/hide')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>hide</title><body>
      <div id="site" class="newadd">site rule</div>
      <div id="gen" class="ad-slot">generic rule</div>
      <div id="keep" class="ad-slots">not an ad</div>
      ${req.url.startsWith('/hide-frame') ? '' : '<iframe id="frame" src="/hide-frame"></iframe>'}
      <script>setTimeout(() => { const d = document.createElement('div');
        d.id = 'late'; d.className = 'sponsored-ad'; d.textContent = 'late';
        document.body.append(d); }, 300);</script>`);
    return;
  }
  // LOAF-684: names holding half a character, and one ordinary ad.
  if (req.url.startsWith('/names')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>names</title><body>
      <div id="gen" class="ad-slot">generic rule</div><div class="odd">odd</div>
      ${req.url.startsWith('/names-frame') ? '' : `<iframe src="http://${OTHER}:${SITE_PORT}/names-frame"></iframe>`}
      <script>const odd = document.querySelector('.odd');
        odd.className = 'x' + String.fromCharCode(0xD800) + 'y'; odd.id = 'i' + String.fromCharCode(0xDC00);</script>`);
    return;
  }
  // LOAF-396's bait, as canyoublockit's detector has it and more: each box
  // caught by a generic rule of its own (Leave shows a rule again for the
  // whole page), but the site's own rule's (firstpost.com##.newadd).
  if (req.url.startsWith('/bait')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>bait</title><body>
      <div id="bait" class="ad-widget"></div>
      <div id="dfp-ad-bait"></div>
      <div id="ownimg" class="textad"><img src="/own.gif?bait"></div>
      <div id="words" class="sponsored-ad">Our own bread recipe, baked fresh daily</div>
      <div id="third" class="ad-leaderboard"><img src="http://${AD}:${SITE_PORT}/ad.gif?bait"></div>
      <div id="slot" class="advert-box"><div id="div-gpt-ad-1"></div></div>
      <div id="site" class="newadd"></div>`);
    return;
  }
  if (req.url === '/favicon.ico') { res.writeHead(404); res.end(); return; }  // the browser's own
  // LOAF-421: a page to land on, on any host, counted; and a link's
  // redirect through the tracker.
  if (req.url.startsWith('/landing')) {
    hits[host] = (hits[host] || 0) + 1;
    res.writeHead(200, {'content-type': 'text/html'}); res.end(`<title>landing ${host}</title>`); return;
  }
  if (req.url.startsWith('/go')) {
    res.writeHead(302, {location: `http://${TRACKER}:${SITE_PORT}/landing?via`}); res.end(); return;
  }
  // LOAF-647: a page with frames, and the one inside another site's.
  if (req.url.startsWith('/frames')) {
    res.writeHead(200, {'content-type': 'text/html'});
    const frame = (id, host, to) => `<iframe id="${id}" src="http://${host}:${SITE_PORT}${to}"></iframe>`;
    res.end(`<!doctype html><title>frames</title><body>
      ${frame('other', OTHER, '/landing?own')}
      ${frame('tracker', TRACKER, '/landing?direct')}
      ${frame('via', OTHER, '/go')}
      ${frame('ad', AD, '/landing?direct')}
      ${frame('nest', OTHER, '/nest')}`);
    return;
  }
  if (req.url.startsWith('/nest')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>nest</title><body><iframe src="http://${AD}:${SITE_PORT}/landing?nested"></iframe>`);
    return;
  }
  // LOAF-694: a page that names a site ahead of anyone going there.
  if (req.url.startsWith('/ahead')) {
    const q = new URL(req.url, 'http://x').searchParams, to = `http://${q.get('to')}`;
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>ahead</title><body>
      <a href="${to}/landing" style="display:block;width:300px;height:200px">there</a>
      ${q.get('how') === 'hint' ? `<link rel="preconnect" href="${to}">` : ''}
      ${q.get('how') === 'fetch' ? `<script type="speculationrules">{"prefetch": [{"source": "list", "eagerness": "immediate", "urls": ["${to}/landing"]}]}</script>` : ''}`);
    return;
  }
  if (req.url.startsWith('/warm')) { res.writeHead(200, {'content-type': 'text/html'}); res.end('<title>warm</title>'); return; }
  hits[host] = (hits[host] || 0) + 1;
  if (req.url.startsWith('/tag.js')) { res.writeHead(200, {'content-type': 'text/javascript'}); res.end('1;'); return; }
  res.writeHead(200, {'content-type': 'image/gif'}); res.end(GIF);
}).listen(SITE_PORT, '127.0.0.1');

// --- DevTools ------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  // Opened, or given up on after 30 s: a socket that never opened held the
  // suite's run for its whole 15 minutes once (157, 2026-11-10).
  const ready = new Promise((ok, fail) => {
    ws.addEventListener('open', ok);
    setTimeout(() => fail(new Error(`DevTools socket never opened: ${wsUrl}`)), 30000);
  });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, ...(sessionId ? {sessionId} : {})})); })};
  return c;
}

// One browser, its profile seeded with `prefs`; `cases` run in it.
// `profile`: a profile of the caller's, used as it is and kept after.
async function withBrowser(label, prefs, body, {warm = true, start = 'about:blank', profile: given = null, trackerPort = null, rules = '', args = []} = {}) {
  const profile = given ?? fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-adblock-'));
  if (!given) {
    fs.mkdirSync(path.join(profile, 'Default'));
    fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(prefs));
  }
  const log = path.join(profile, 'chrome.log');
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    `--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP ${AD} 127.0.0.1, MAP ${TRACKER} 127.0.0.1${trackerPort ? `:${trackerPort}` : ''}, MAP ${RULED} 127.0.0.1, MAP ${OTHER} 127.0.0.1${rules}`,
    ...args, start,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false; child.on('exit', () => { exited = true; });
  const kill = () => { if (!exited) child.kill('SIGKILL'); };
  process.on('exit', kill);
  try {
    if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), BIN.endsWith('loafer-vm.mjs') ? 90000 : 30000)) {
      check(false, `${label}: the browser came up`); return;
    }
    const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    await br.ready;
    // A page in `context` (a private window's when given): navigated, loaded,
    // its result read back.
    const visit = async (url, context) => {
      const t = (await br.send('Target.createTarget', {url: 'about:blank', ...(context ? {browserContextId: context} : {})})).result?.targetId;
      const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
      await br.send('Page.enable', {}, s);
      await br.send('Page.navigate', {url}, s);
      const done = await until(async () => {
        const r = await br.send('Runtime.evaluate', {returnByValue: true, expression:
          `document.readyState === 'complete' && window.__tracker !== 'pending' ? JSON.stringify({
             ad: document.getElementById('ad')?.naturalWidth ?? null,
             own: document.getElementById('own')?.naturalWidth ?? null,
             tracker: window.__tracker ?? null}) : ''`}, s);
        return r.result?.result?.value;
      });
      await br.send('Target.closeTarget', {targetId: t});
      return done ? JSON.parse(done) : null;
    };
    // The lists load as the browser starts: a page and a moment for them,
    // but for the first-page case, which is the point of loading them then.
    if (warm) {
      await visit(`http://${SITE}:${SITE_PORT}/warm`);
      await sleep(4000);
    }
    // The page the browser was launched on, read as it is.
    const first = async () => {
      const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
        .find(x => x.type === 'page' && x.url.startsWith(start)));
      if (!t) return null;
      const s = (await br.send('Target.attachToTarget', {targetId: t.id, flatten: true})).result?.sessionId;
      const done = await until(async () => (await br.send('Runtime.evaluate', {returnByValue: true, expression:
        `location.protocol === 'http:' && document.readyState === 'complete' && window.__tracker !== 'pending' ? JSON.stringify({
           ad: document.getElementById('ad')?.naturalWidth ?? null,
           own: document.getElementById('own')?.naturalWidth ?? null,
           tracker: window.__tracker ?? null}) : ''`}, s)).result?.result?.value);
      return done ? JSON.parse(done) : null;
    };
    await body(visit, br, first);
    await quitCleanly(child, log, check, label, () => br.send('Browser.close'));
  } finally {
    kill();
    if (!given) {
      try { fs.rmSync(profile, {recursive: true, force: true}); } catch {}
    }
  }
}

const run = async (visit, n, context) => {
  hits = {};
  const page = await visit(`http://${SITE}:${SITE_PORT}/page${n}`, context);
  await sleep(300);
  return {page, hits: {...hits}};
};
const show = r => JSON.stringify(r);

console.log('>> the first page after launch');
hits = {};
await withBrowser('first page', {}, async (visit, br, first) => {
  const r = {page: await first(), hits: {...hits}};
  check(r.page && !r.hits[AD] && !r.hits[TRACKER] && r.hits[SITE] === 1,
        `the page the browser opens with is blocked too (${show(r)})`);
}, {warm: false, start: `http://${SITE}:${SITE_PORT}/page0`});

// The lists aren't read yet when that page is asked for (LOAF-686): a
// tracker's site warns there too, and an ordinary one just opens.
for (const [host, want] of [[TRACKER, `Warning: ${TRACKER}`], [OTHER, `landing ${OTHER}`]]) {
  hits = {};
  await withBrowser(`first page, ${host}`, {}, async (visit, br) => {
    const seen = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json())
        .then(l => l.filter(t => t.type === 'page' && !/loafer-/.test(t.url)).map(t => t.title));
    const got = await until(async () => { const l = await seen(); return l.includes(want) && l; }, 12000);
    check(!!got && (hits[host] ?? 0) === (host === TRACKER ? 0 : 1),
          `Loafer started on ${host}: ${host === TRACKER ? 'the warning first, and it got nothing' : 'opens'} (${JSON.stringify(got || await seen())}, ${JSON.stringify(hits)})`);
  }, {warm: false, start: `http://${host}:${SITE_PORT}/landing`});
}

console.log('>> blocking on, by default');
await withBrowser('default', {}, async (visit, br) => {
  const r = await run(visit, 1);
  check(r.page && !r.hits[AD] && r.page.ad === 0, `the ad never reaches the network, its image fails (${show(r)})`);
  check(r.page && !r.hits[TRACKER] && r.page.tracker === 'failed', `the tracker's script neither (${show(r)})`);
  check(r.page && r.hits[SITE] === 1 && r.page.own === 1, `the page's own image loads (${show(r)})`);
  const ctx = (await br.send('Target.createBrowserContext')).result?.browserContextId;
  const p = await run(visit, 2, ctx);
  check(p.page && !p.hits[AD] && !p.hits[TRACKER] && p.hits[SITE] === 1,
        `a private window blocks the same (${show(p)})`);
});

console.log('>> the site set to "Allow ads"');
await withBrowser('allow ads', {loafer: {adblock: {sites: {[SITE]: 1}}}}, async visit => {
  const r = await run(visit, 3);
  check(r.page && r.hits[AD] === 1 && r.page.ad === 1, `the ad comes (${show(r)})`);
  check(r.page && !r.hits[TRACKER] && r.page.tracker === 'failed', `the tracker is still blocked (${show(r)})`);
});

console.log('>> the site set to "Allow both"');
await withBrowser('allow both', {loafer: {adblock: {sites: {[SITE]: 2}}}}, async visit => {
  const r = await run(visit, 4);
  check(r.page && r.hits[AD] === 1 && r.hits[TRACKER] === 1 && r.page.tracker === 'loaded',
        `the ad and the tracker both come (${show(r)})`);
});

console.log('>> the switch off');
await withBrowser('switch off', {loafer: {adblock: {enabled: false}}}, async visit => {
  const r = await run(visit, 5);
  check(r.page && r.hits[AD] === 1 && r.hits[TRACKER] === 1, `nothing is blocked (${show(r)})`);
});

// --- frames (LOAF-647) ----------------------------------------------------------
// The frames' page opened in a tab, in `context` when given: what arrived, by
// host, and which frames still have a box. Settled once every frame that is
// let through has arrived (`want`, by host), and a second more for one that
// shouldn't have.
async function frames(br, want, {context, keep = false} = {}) {
  hits = {};
  const t = (await br.send('Target.createTarget', {url: `http://${SITE}:${SITE_PORT}/frames`, ...(context ? {browserContextId: context} : {})})).result?.targetId;
  const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
  await until(() => Object.entries(want).every(([h, n]) => hits[h] === n), 10000);
  await sleep(1000);
  const boxes = await frameBoxes(br, s);
  if (!keep) await br.send('Target.closeTarget', {targetId: t});
  return {hits: {...hits}, boxes};
}
async function frameBoxes(br, s) {
  const r = await br.send('Runtime.evaluate', {returnByValue: true, expression:
    `[...document.querySelectorAll('iframe')].filter(f => f.getClientRects().length).map(f => f.id).join(' ')`}, s);
  return r.result?.result?.value;
}
const sameHits = (r, want) => [AD, TRACKER, OTHER].every(h => (r.hits[h] ?? 0) === (want[h] ?? 0));
const ONLY_OTHER = {[OTHER]: 1}, ALL = {[OTHER]: 1, [TRACKER]: 2, [AD]: 2};
const ALL_BOXES = 'other tracker via ad nest';

console.log('>> frames, on the first page after launch');
hits = {};
await withBrowser('frames, first page', {}, async (visit, br, first) => {
  await first();
  const arrived = await until(() => hits[OTHER] === 1);
  await sleep(1000);
  check(arrived && sameHits({hits}, ONLY_OTHER),
        `the page the browser opens with: only the other site's frame arrives (${JSON.stringify(hits)})`);
}, {warm: false, start: `http://${SITE}:${SITE_PORT}/frames`});

console.log('>> frames, by default');
await withBrowser('frames', {}, async (visit, br) => {
  const r = await frames(br, ONLY_OTHER, {keep: true});
  check(r.hits[OTHER] === 1 && r.boxes?.split(' ').includes('other'), `another site's frame loads and shows (${show(r)})`);
  check(!r.hits[TRACKER], `the tracker gets nothing, from its own frame or through a redirect (${show(r)})`);
  check(!r.hits[AD], `the ad server nothing, inside the other site's frame either (${show(r)})`);
  check(r.boxes === 'other nest', `the blocked frames' boxes are gone (${r.boxes})`);
  // Counted in the site controls, for the tab still open.
  const side = await connectTo(x => (x.url || '').startsWith('chrome://loafer-sidebar'));
  await side?.eval(`document.querySelector('#site-controls').click(), 1`);
  const panel = await connectTo(x => (x.url || '').startsWith('chrome://loafer-sitecontrols'));
  const sub = () => panel?.eval(`document.querySelector('#adblock').hidden ? '' : document.querySelector('#ab-sub').textContent`);
  await until(async () => (await sub())?.startsWith('4 '), 5000);
  check(await sub() === '4 on this page', `the site controls count the four frames (${await sub()})`);
  side?.close();
  panel?.close();
  const ctx = (await br.send('Target.createBrowserContext')).result?.browserContextId;
  const p = await frames(br, ONLY_OTHER, {context: ctx});
  check(sameHits(p, ONLY_OTHER), `a private window: only the other site's frame arrives (${show(p)})`);
});

console.log('>> frames, the site set to "Allow ads", to "Allow both", and the switch off');
await withBrowser('frames, allow ads', {loafer: {adblock: {sites: {[SITE]: 1}}}}, async (visit, br) => {
  const want = {[OTHER]: 1, [AD]: 2};
  const r = await frames(br, want);
  check(sameHits(r, want) && r.boxes === 'other ad nest',
        `"Allow ads": the ad server's frames load, inside the other site's too, the tracker's don't (${show(r)})`);
});
await withBrowser('frames, allow both', {loafer: {adblock: {sites: {[SITE]: 2}}}}, async (visit, br) => {
  const r = await frames(br, ALL);
  check(sameHits(r, ALL) && r.boxes === ALL_BOXES, `"Allow both": every frame loads and shows (${show(r)})`);
});
await withBrowser('frames, off', {loafer: {adblock: {enabled: false}}}, async (visit, br) => {
  const r = await frames(br, ALL);
  check(sameHits(r, ALL) && r.boxes === ALL_BOXES, `switched off: every frame loads and shows (${show(r)})`);
});

// "Preload pages" on: Chromium then connects to a frame's address before the
// blocker is asked. The tracker's host on a port of its own, its connections
// counted, a request or not; the switch off first, to see one is counted.
console.log('>> frames, with "Preload pages" on');
{
  let connections = 0;
  const own = http.createServer((req, res) => server.emit('request', req, res));
  own.on('connection', () => { connections++; });
  await new Promise(r => own.listen(PORT + 3, '127.0.0.1', r));
  const preload = {net: {network_prediction_options: 0}};
  await withBrowser('preload, off', {...preload, loafer: {adblock: {enabled: false}}}, async (visit, br) => {
    const r = await frames(br, ALL);
    check(r.hits[TRACKER] === 2 && connections > 0, `the switch off: the tracker is connected to (${connections}, ${show(r)})`);
  }, {trackerPort: PORT + 3});
  connections = 0;
  await withBrowser('preload', preload, async (visit, br) => {
    const r = await frames(br, ONLY_OTHER);
    check(sameHits(r, ONLY_OTHER) && connections === 0, `blocking on: not even a connection (${connections}, ${show(r)})`);
  }, {trackerPort: PORT + 3});
  own.close();
}

// --- hiding what's left (LOAF-383) -------------------------------------------
// Which of the page's elements are hidden, on `host`, after the late one has
// had time to come and a rescan to find it.
async function hidden(br, host) {
  const t = (await br.send('Target.createTarget', {url: `http://${host}:${SITE_PORT}/hide`})).result?.targetId;
  const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
  const ev = async e => (await br.send('Runtime.evaluate', {returnByValue: true, expression: e}, s)).result?.result?.value;
  await until(() => ev(`location.protocol === 'http:' && document.readyState === 'complete' && !!document.getElementById('late')`));
  await sleep(2500);  // the 1 s rescan, and its answer
  const r = await ev(`(() => {
    const none = el => !!el && getComputedStyle(el).display === 'none';
    const f = document.getElementById('frame')?.contentDocument;
    return JSON.stringify({site: none(document.getElementById('site')), gen: none(document.getElementById('gen')),
      keep: none(document.getElementById('keep')), late: none(document.getElementById('late')),
      frame: f ? none(f.getElementById('gen')) : null});
  })()`);
  await br.send('Target.closeTarget', {targetId: t});
  return r ? JSON.parse(r) : null;
}

console.log('>> hiding what is left of ads');
await withBrowser('hiding', {}, async (visit, br) => {
  const r = await hidden(br, RULED);
  check(r?.site && r?.gen, `${RULED}: its own rule's element and a generic rule's hidden (${JSON.stringify(r)})`);
  check(r && !r.keep, `a near-miss class stays (${JSON.stringify(r)})`);
  check(r?.late, `an ad added after load is hidden by a rescan (${JSON.stringify(r)})`);
  check(r?.frame, `a frame's own ad hidden too (${JSON.stringify(r)})`);
  const o = await hidden(br, SITE);
  check(o && !o.site && o.gen, `on another site the generic rule applies, ${RULED}'s own doesn't (${JSON.stringify(o)})`);
});
await withBrowser('hiding, allow ads', {loafer: {adblock: {sites: {[RULED]: 1}}}}, async (visit, br) => {
  const r = await hidden(br, RULED);
  check(r && !r.site && !r.gen && !r.late, `"Allow ads": nothing hidden (${JSON.stringify(r)})`);
});
await withBrowser('hiding, off', {loafer: {adblock: {enabled: false}}}, async (visit, br) => {
  const r = await hidden(br, RULED);
  check(r && !r.site && !r.gen && !r.late, `switched off: nothing hidden (${JSON.stringify(r)})`);
});

// --- names that aren't text (LOAF-684) -------------------------------------------
console.log('>> names that are not text');
await withBrowser('odd names', {}, async (visit, br) => {
  const t = (await br.send('Target.createTarget', {url: `http://${SITE}:${SITE_PORT}/names`})).result?.targetId;
  const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
  const ev = async e => (await br.send('Runtime.evaluate', {returnByValue: true, expression: e}, s)).result?.result?.value;
  await until(() => ev(`location.protocol === 'http:' && document.readyState === 'complete'`));
  await sleep(2500);  // the rescans too
  const r = await ev(`JSON.stringify({odd: document.querySelector('#gen + div').className.charCodeAt(1).toString(16),
      gen: getComputedStyle(document.getElementById('gen')).display})`);
  const up = (await br.send('Browser.getVersion')).result?.product;
  check(!!up, `the browser goes on (${up})`);
  check(r && JSON.parse(r).odd === 'd800' && JSON.parse(r).gen === 'none', `the page's ordinary ad is still hidden (${r})`);
  await br.send('Target.closeTarget', {targetId: t});
});

// --- sites' own ad boxes, hidden or left (LOAF-396) ----------------------------
const BAIT_IDS = ['bait', 'dfp-ad-bait', 'ownimg', 'words', 'third', 'slot', 'site'];
// Shown again with Leave: nothing remote, the page's own image, six words.
const SHOWN = ['bait', 'dfp-ad-bait', 'ownimg', 'words'];
const baitNone = `JSON.stringify(Object.fromEntries(${JSON.stringify(BAIT_IDS)}.map(id =>
    [id, getComputedStyle(document.getElementById(id)).display === 'none'])))`;
// The bait page on `host`, read once it has settled: with Leave, once
// the bait was seen hidden first and then shown (or 10 s went by); under
// Hide, 4 s after load, well past Leave's 2.5 s look.
async function baitOn(br, host, leave) {
  const t = (await br.send('Target.createTarget', {url: `http://${host}:${SITE_PORT}/bait`})).result?.targetId;
  const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
  const ev = async e => (await br.send('Runtime.evaluate', {returnByValue: true, expression: e}, s)).result?.result?.value;
  const read = async () => JSON.parse(await ev(`location.protocol === 'http:' && document.getElementById('site') ? ${baitNone} : 'null'`) ?? 'null');
  let first = null;
  if (leave) {
    first = await until(async () => { const r = await read(); return r?.bait ? r : null; }, 10000);
    await until(async () => { const r = await read(); return r && SHOWN.every(id => !r[id]); }, 10000);
  } else {
    await until(() => ev(`document.readyState === 'complete' && !!document.getElementById('site')`));
    await sleep(4000);
  }
  const r = await read();
  await br.send('Target.closeTarget', {targetId: t});
  return r && {...r, hiddenFirst: !!first};
}
const showBait = r => JSON.stringify(r);
const checkLeave = (r, label, siteRule = true) => {
  check(r?.hiddenFirst, `${label}: the generic rules hide first (${showBait(r)})`);
  check(r && SHOWN.every(id => !r[id]),
        `${label}: an empty first-party .ad-widget, an empty dfp-ad div, a box with the page's own image and one with six words show again (${showBait(r)})`);
  check(r?.third && r?.slot, `${label}: a box with an ad server's image and a div-gpt-ad slot stay hidden (${showBait(r)})`);
  if (siteRule) check(r?.site, `${label}: the site's own rule still hides (${showBait(r)})`);
};
const checkHide = (r, label, siteRule = true) =>
  check(r && BAIT_IDS.every(id => r[id] || (!siteRule && id === 'site')),
        `${label}: everything the lists name hidden, the bait too (${showBait(r)})`);

console.log('>> sites\' own ad boxes hidden, by default');
await withBrowser('own boxes hidden', {}, async (visit, br) => {
  checkHide(await baitOn(br, RULED, false), `Hide on ${RULED}`);
});
console.log('>> sites\' own ad boxes left');
await withBrowser('own boxes left', {loafer: {adblock: {leave_own_boxes: true}}}, async (visit, br) => {
  checkLeave(await baitOn(br, RULED, true), `Leave on ${RULED}`);
});
console.log('>> one site\'s own choice');
await withBrowser('site leaves', {loafer: {adblock: {site_own_boxes: {[RULED]: true}}}}, async (visit, br) => {
  checkLeave(await baitOn(br, RULED, true), `${RULED} leaving its own, the setting Hide`);
  checkHide(await baitOn(br, SITE, false), `${SITE} follows the setting, Hide`, false);
});
await withBrowser('site hides', {loafer: {adblock: {leave_own_boxes: true, site_own_boxes: {[RULED]: false}}}}, async (visit, br) => {
  checkHide(await baitOn(br, RULED, false), `${RULED} hiding its own, the setting Leave`);
  checkLeave(await baitOn(br, SITE, true), `${SITE} follows the setting, Leave`, false);
});

// --- the interface (LOAF-381's step 3) --------------------------------------
// The site controls panel, as the maintainer chose it (option D): one row with the
// count, opened for this site's choice and what was blocked; Settings >
// Privacy's one switch; the choice kept across a restart.
async function targetsOf() { return (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); }
async function connectTo(pred) {
  const t = await until(async () => (await targetsOf()).find(pred));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

const uiProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-adblock-ui-'));
fs.mkdirSync(path.join(uiProfile, 'Default'));
fs.writeFileSync(path.join(uiProfile, 'Default', 'Preferences'), '{}');

console.log('>> the site controls panel and Settings');
await withBrowser('interface', {}, async (visit, br) => {
  // The page stays open, on screen, as a person would have it.
  const url = n => `http://${SITE}:${SITE_PORT}/page${n}`;
  const t = (await br.send('Target.createTarget', {url: 'about:blank'})).result?.targetId;
  const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
  const onPage = async expression =>
    (await br.send('Runtime.evaluate', {expression, returnByValue: true}, s)).result?.result?.value;
  const loaded = () => until(() => onPage(`location.protocol === 'http:' && !window.__old &&
      document.readyState === 'complete' && window.__tracker !== 'pending'`));
  hits = {};
  await br.send('Page.navigate', {url: url(20)}, s);
  await loaded();
  await sleep(400);  // the panel's counts are sent 150 ms after a change

  const side = await connectTo(x => (x.url || '').startsWith('chrome://loafer-sidebar'));
  if (!side) { check(false, 'the sidebar is there'); return; }
  const buttonOn = () => side.eval(`document.querySelector('#site-controls').classList.contains('on')`);
  let panel = null;
  const openPanel = async () => {
    if (!(await buttonOn())) await side.eval(`document.querySelector('#site-controls').click(), 1`);
    await until(buttonOn, 5000);
    panel = panel ?? await connectTo(x => (x.url || '').startsWith('chrome://loafer-sitecontrols'));
    await until(() => panel.eval(`!document.querySelector('#adblock').hidden`), 5000);
    await sleep(300);
  };
  const closePanel = async () => {
    if (await buttonOn()) {
      await side.eval(`document.querySelector('#site-controls').click(), 1`);
      await until(async () => !(await buttonOn()), 4000);
    }
    await sleep(400);
  };
  const read = () => panel.eval(`JSON.stringify({
      shown: !document.querySelector('#adblock').hidden,
      title: document.querySelector('#ab-title').textContent,
      sub: document.querySelector('#ab-sub').textContent,
      open: !document.querySelector('#ab-box').hidden,
      level: document.querySelector('#ab-seg button.on')?.dataset.value ?? '',
      leaveShown: !document.querySelector('#ab-leave').hidden,
      leave: document.querySelector('#ab-leave').getAttribute('aria-checked') === 'true',
      hosts: [...document.querySelectorAll('#ab-list .ab-host')].map(r => r.textContent.trim().replace(/\\s+/g, ' ')),
      reload: !document.querySelector('#reload').hidden})`).then(JSON.parse);

  await openPanel();
  let p = await read();
  check(p.shown && p.title === 'Ads and trackers blocked' && p.sub === '2 on this page' && !p.open,
        `folded: one row, "Ads and trackers blocked", "2 on this page" (${JSON.stringify(p)})`);
  await panel.eval(`document.querySelector('#ab-row').click(), 1`);
  await sleep(300);
  p = await read();
  check(p.open && p.sub === '1 ad · 1 tracker on this page' && p.level === 'block_both',
        `opened: "1 ad · 1 tracker", Block both chosen (${JSON.stringify(p)})`);
  check(p.leaveShown && !p.leave,
        `"Leave this site's own ad boxes": off, as Settings' default (${JSON.stringify(p)})`);
  check(p.hosts.some(h => h.startsWith(AD) && h.endsWith('ad · 1')) &&
        p.hosts.some(h => h.startsWith(TRACKER) && h.endsWith('tracker · 1')) && p.hosts.length === 2,
        `what was blocked: the ad's host and the tracker's, by list (${JSON.stringify(p.hosts)})`);

  await panel.eval(`document.querySelector('#ab-seg [data-value="allow_ads"]').click(), 1`);
  await until(async () => (await read()).level === 'allow_ads', 3000);
  p = await read();
  check(p.level === 'allow_ads' && p.reload, `"Allow ads" chosen, "Reload to apply" shows (${JSON.stringify(p)})`);
  check(!p.leaveShown, `with ads allowed there are no boxes to leave (${JSON.stringify(p)})`);
  hits = {};
  await onPage(`window.__old = 1`);
  await panel.eval(`document.querySelector('#reload-btn').click(), 1`);
  await loaded();
  await sleep(400);
  check(hits[AD] === 1 && !hits[TRACKER], `reloaded: the ad comes, the tracker is still blocked (${JSON.stringify(hits)})`);
  await openPanel();
  p = await read();
  check(p.title === 'Trackers blocked' && p.sub === '1 on this page · ads allowed',
        `the row: "Trackers blocked", "1 on this page · ads allowed" (${JSON.stringify(p)})`);
  await closePanel();

  // Settings > Privacy: the one switch.
  const set = await openSettingsWindow(PORT, {group: 'privacy'});
  check(await set.eval(`document.querySelector('#adblock').getAttribute('aria-checked') === 'true' &&
                        document.querySelector('#adblock-row').closest('.group-page').dataset.group === 'privacy'`),
        'Settings > Privacy: "Block ads and trackers", on');
  await set.eval(`document.querySelector('#adblock').click(), 1`);
  await sleep(500);
  await openPanel();
  p = await read();
  check(p.title === 'Ads and trackers allowed' && p.sub === 'Blocking is off in Settings',
        `switched off: the panel says so (${JSON.stringify(p)})`);
  hits = {};
  await onPage(`window.__old = 1`);
  await onPage(`location.reload(), 1`);
  await loaded();
  await sleep(400);
  check(hits[AD] === 1 && hits[TRACKER] === 1, `switched off: nothing blocked (${JSON.stringify(hits)})`);
  // The row, switched off, is the way to the switch.
  await set.eval(`document.querySelector('#adblock-row').classList.remove('found'), 1`);
  await openPanel();
  await panel.eval(`document.querySelector('#ab-row').click(), 1`);
  check(await until(() => set.eval(`document.querySelector('#adblock-row').classList.contains('found')`), 5000),
        'its row opens Settings on the switch, ringed');
  await set.eval(`document.querySelector('#adblock').click(), 1`);
  await sleep(500);
  check(await set.eval(`document.querySelector('#adblock').getAttribute('aria-checked') === 'true'`),
        'switched on again');

  // LOAF-396: "Sites' own ad boxes", Hide / Leave, under the switch.
  const boxes = () => set.eval(`JSON.stringify({
      on: document.querySelector('#adblock-own-boxes button.on')?.dataset.value ?? '',
      pills: [...document.querySelectorAll('#adblock-own-boxes button')].map(b => b.textContent).join('/'),
      label: document.querySelector('#adblock-own-boxes-row .row-label').textContent,
      sub: document.querySelector('#adblock-own-boxes-row .row-sub').textContent,
      card: document.querySelector('#adblock-own-boxes-row').parentElement === document.querySelector('#adblock-row').parentElement})`).then(JSON.parse);
  let b = await boxes();
  check(b.card && b.label === 'Sites\' own ad boxes' && b.pills === 'Hide/Leave' && b.on === 'hide' &&
        b.sub === 'Hidden, for the cleanest pages. Ads from other sites are blocked either way.',
        `"Sites' own ad boxes": Hide / Leave beside the switch, Hide chosen (${JSON.stringify(b)})`);
  await set.eval(`document.querySelector('#adblock-own-boxes [data-value="leave"]').click(), 1`);
  await until(async () => (await boxes()).on === 'leave', 3000);
  b = await boxes();
  check(b.on === 'leave' &&
        b.sub === 'Left in place, so sites are less likely to notice the blocker. Ads from other sites are still blocked.',
        `Leave chosen for every site, its line under it (${JSON.stringify(b)})`);
  await closeSettingsWindow(set);
  await closePanel();
  await onPage(`window.__old = 1`);
  await br.send('Page.navigate', {url: `http://${RULED}:${SITE_PORT}/bait`}, s);
  await until(() => onPage(`location.host.startsWith('${RULED}') && document.readyState === 'complete'`));
  await sleep(400);
  await openPanel();
  if (!(await read()).open) await panel.eval(`document.querySelector('#ab-row').click(), 1`);
  await sleep(300);
  p = await read();
  check(p.leaveShown && p.leave, `${RULED}'s panel: "Leave this site's own ad boxes" on, as Settings says (${JSON.stringify(p)})`);
  check(await panel.eval(`document.querySelector('#ab-leave .sub').textContent`) === 'Try this if the site says you use an ad blocker.',
        'its line: "Try this if the site says you use an ad blocker."');
  await panel.eval(`document.querySelector('#ab-leave').click(), 1`);
  await until(async () => !(await read()).leave, 3000);
  p = await read();
  check(!p.leave && p.reload, `switched off for ${RULED}, "Reload to apply" shows (${JSON.stringify(p)})`);
  await onPage(`window.__old = 1`);
  await panel.eval(`document.querySelector('#reload-btn').click(), 1`);
  await until(() => onPage(`!window.__old && location.host.startsWith('${RULED}') && document.readyState === 'complete'`));
  await sleep(4000);  // past Leave's 2.5 s look, had it been on
  check(await onPage(`['bait', 'words', 'third'].every(id => getComputedStyle(document.getElementById(id)).display === 'none')`),
        `reloaded: ${RULED}'s own boxes hidden again, the bait too`);
  await closePanel();
  side.close();
  panel?.close();
}, {profile: uiProfile});

console.log('>> the warning before a tracker\'s site (LOAF-421)');
await withBrowser('tracker warning', {}, async (visit, br) => {
  // A tab of its own, its session; |go| navigates it and waits for the page.
  const tab = async () => {
    const t = (await br.send('Target.createTarget', {url: 'about:blank'})).result?.targetId;
    const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
    await br.send('Page.enable', {}, s);
    const ev = async e => (await br.send('Runtime.evaluate', {expression: e, returnByValue: true}, s)).result?.result?.value;
    const page = () => until(async () => await ev(`document.readyState === 'complete' && document.title ? document.title : ''`));
    const go = async url => { await br.send('Page.navigate', {url}, s); await sleep(300); return page(); };
    return {t, s, ev, page, go, close: () => br.send('Target.closeTarget', {targetId: t})};
  };
  const warning = async x => x.ev(`document.getElementById('open') && document.querySelector('h1')?.textContent`);
  const landing = `http://${TRACKER}:${SITE_PORT}/landing`;

  let a = await tab();
  hits = {};
  await a.go(`http://${SITE}:${SITE_PORT}/warm`);
  const title = await a.go(landing);
  check(title === `Warning: ${TRACKER}` && await warning(a) === `${TRACKER} follows people across the web`,
        `the tab going to the tracker's site gets the warning (${title}, ${await warning(a)})`);
  check(!hits[TRACKER], `and the tracker got nothing (${JSON.stringify(hits)})`);
  // In the space's colours, as the error pages are (TintErrorPage's
  // --loafer-* properties): the heading in the space's text colour.
  let tinted = '';
  await until(async () => (tinted = await a.ev(`(() => { if (!document.documentElement.classList.contains('loafer-space')) return 'no loafer-space';
      const p = document.createElement('i'); p.style.color = 'var(--loafer-text)'; document.body.append(p);
      const want = getComputedStyle(p).color, got = getComputedStyle(document.querySelector('h1')).color; p.remove();
      return want === got ? 'ok' : want + ' vs ' + got; })()`)) === 'ok', 5000);
  check(tinted === 'ok', `the warning is in the space's colours, as the error pages are (${tinted})`);
  await a.ev(`document.getElementById('back').click(), 1`);
  check(!!await until(async () => (await a.ev('location.href')) === `http://${SITE}:${SITE_PORT}/warm`),
        `Go back goes back (${await a.ev('location.href')})`);
  await a.go(landing);
  await until(() => warning(a));
  await a.ev(`document.getElementById('open').click(), 1`);
  check(!!await until(async () => (await a.ev('document.title')) === `landing ${TRACKER}`) && hits[TRACKER] === 1,
        `Open it anyway opens it (${await a.ev('document.title')}, ${JSON.stringify(hits)})`);
  await a.go(`http://${SITE}:${SITE_PORT}/warm`);
  check(await a.go(landing) === `landing ${TRACKER}`, 'and that tab isn\'t asked again');
  await a.close();

  let b = await tab();
  check(await b.go(`http://${AD}:${SITE_PORT}/landing`) === `Warning: ${AD}` && await warning(b) === `${AD} is an ad server`,
        `the ad server's site warns too (${await warning(b)})`);
  await b.go(`http://${SITE}:${SITE_PORT}/go`);
  check(await warning(b) === `${TRACKER} follows people across the web`, 'a redirect through the tracker warns, a new tab not let through');
  await b.ev(`document.getElementById('remember').click(), 1`);
  await b.ev(`document.getElementById('open').click(), 1`);
  check(!!await until(async () => (await b.ev('document.title')) === `landing ${TRACKER}`), 'with the box ticked, it opens');
  await b.close();
  const c = await tab();
  check(await c.go(landing) === `landing ${TRACKER}`, 'and another tab opens it without asking');
  await c.close();

  const set = await openSettingsWindow(PORT, {group: 'privacy'});
  const listed = await until(() => set.eval(`!!document.querySelector('#tracker-skips .tracker-skip[data-host="${TRACKER}"]') &&
      !document.querySelector('#tracker-skips').hidden`));
  check(!!listed, `Settings lists it under "Trackers' sites you open without a warning"`);
  await set.eval(`document.querySelector('#tracker-skips .tracker-skip[data-host="${TRACKER}"] button').click(), 1`);
  check(!!await until(() => set.eval(`!document.querySelector('#tracker-skips .tracker-skip') && document.querySelector('#tracker-skips').hidden`)),
        'Warn again takes it off');
  let d = await tab();
  check(await d.go(landing) === `Warning: ${TRACKER}`, 'and it warns again');
  await d.close();
  check(await set.eval(`document.querySelector('#adblock-warn').classList.contains('on')`) === true,
        'Settings > Privacy: "Warn before a tracker\'s site", on');
  await set.eval(`document.querySelector('#adblock-warn-row').click(), 1`);
  await sleep(500);
  d = await tab();
  check(await d.go(landing) === `landing ${TRACKER}`, 'switched off, no warning');
  await d.close();
  await closeSettingsWindow(set);
});

// "Preload pages" on: Chromium connects to a site before the warning's turn.
// Each way on a name of its own, so none finds a connection left by another;
// the names of either site come in on a port of its own, connections counted.
console.log('>> the warning, with "Preload pages" on (LOAF-694)');
{
  const made = {}, ways = ['open', 'press', 'hint', 'fetch'];
  const counted = async (site, port) => {
    made[site] = 0;
    const s = http.createServer((req, res) => server.emit('request', req, res));
    s.on('connection', () => { made[site]++; });
    await new Promise(r => s.listen(port, '127.0.0.1', r));
    return s;
  };
  const servers = [await counted(TRACKER, PORT + 3), await counted(OTHER, PORT + 4)];
  const at = (way, site) => `${way}.${site}:${SITE_PORT}`;
  // Only a secure address is fetched ahead: these count as one.
  const secure = [`${SITE}:${SITE_PORT}`, at('fetch', TRACKER), at('fetch', OTHER)].map(h => `http://${h}`).join();
  await withBrowser('preload, warning', {net: {network_prediction_options: 0}, loafer: {adblock: {sites: {[SITE]: 2}}}}, async (visit, br) => {
    const got = {[TRACKER]: {}, [OTHER]: {}};
    let opened = '';
    for (const site of [OTHER, TRACKER]) {
      for (const way of ways) {
        const t = (await br.send('Target.createTarget', {url: 'about:blank'})).result?.targetId;
        const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
        await br.send('Page.enable', {}, s);
        await br.send('Page.bringToFront', {}, s);
        const ev = async e => (await br.send('Runtime.evaluate', {expression: e, returnByValue: true}, s)).result?.result?.value;
        const before = made[site];
        await br.send('Page.navigate', {url: way === 'open' ? `http://${at(way, site)}/landing`
          : `http://${SITE}:${SITE_PORT}/ahead?how=${way}&to=${at(way, site)}`}, s);
        await until(() => ev(`document.readyState === 'complete' && !!document.title`));
        if (way === 'press') {
          await sleep(900);  // the page knows its links a moment after it loads
          await br.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 100, y: 100}, s);
          await br.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: 100, y: 100, button: 'left', clickCount: 1}, s);
        }
        // Long enough for one that shouldn't come; the control says so.
        await sleep(2000);
        got[site][way] = made[site] - before;
        if (way === 'open' && site === TRACKER) {
          await ev(`document.getElementById('open').click(), 1`);
          await until(async () => (opened = await ev('document.title')) === `landing open.${TRACKER}`);
        }
        await br.send('Target.closeTarget', {targetId: t});
      }
    }
    check(ways.every(w => got[OTHER][w] > 0), `an ordinary site is connected to ahead, each way (${JSON.stringify(got[OTHER])})`);
    check(ways.every(w => got[TRACKER][w] === 0), `a site with a warning isn't, any way (${JSON.stringify(got[TRACKER])})`);
    check(opened === `landing open.${TRACKER}`, `Open it anyway opens it (${opened})`);
  }, {rules: `, MAP *.${TRACKER} 127.0.0.1:${PORT + 3}, MAP *.${OTHER} 127.0.0.1:${PORT + 4}`,
      args: ['--window-size=1400,900', `--unsafely-treat-insecure-origin-as-secure=${secure}`]});
  // A 103 answer's hints are followed with "Preload pages" off as well.
  const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-adblock-tls-'));
  const [key, cert] = [path.join(keys, 'key.pem'), path.join(keys, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${SITE}`,
    '-addext', `subjectAltName=DNS:${SITE}`, '-keyout', key, '-out', cert], {stdio: 'ignore'});
  const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(fs.readFileSync(cert)).publicKey
    .export({type: 'spki', format: 'der'})).digest('base64');
  const files = [];  // the scripts asked of this server
  const hinting = http2.createSecureServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
    const at = new URL(req.url, `https://${req.headers[':authority']}`), to = at.searchParams.get('to');
    if (at.pathname.endsWith('.js')) {
      files.push(at.hostname + at.pathname);
      res.writeHead(200, {'content-type': 'text/javascript'}); res.end('1;'); return;
    }
    const link = to ? [`<https://hint.${to}>; rel=preconnect`, `<https://load.${to}/tag.js>; rel=preload; as=script`]
                    : at.searchParams.getAll('file').map(f => `<https://${f}>; rel=preload; as=script`);
    if (link.length) {
      res.stream.additionalHeaders({':status': 103, link});
    }
    setTimeout(() => { res.writeHead(200, {'content-type': 'text/html'}); res.end('<title>hinted</title>'); }, 600);
  });
  await new Promise(r => hinting.listen(PORT + 5, '127.0.0.1', r));
  await withBrowser('103, warning', {}, async (visit, br) => {
    for (const site of [OTHER, TRACKER]) {
      made[site] = 0;
      await visit(`https://${SITE}:${PORT + 5}/?to=${site}`);
      await sleep(1500);
    }
    check(made[OTHER] >= 2 && made[TRACKER] === 0,
          `a 103 answer's hints: the ordinary site is connected to, the other isn't (${JSON.stringify(made)})`);
  }, {rules: `, MAP *.${TRACKER} 127.0.0.1:${PORT + 3}, MAP *.${OTHER} 127.0.0.1:${PORT + 4}`,
      args: [`--ignore-certificate-errors-spki-list=${spki}`]});
  // A file a 103 answer names is checked as one the page asks for (LOAF-702).
  const AD_FILE = `${OTHER}:${PORT + 5}/pogoadkit.js`, OWN_FILE = `${OTHER}:${PORT + 5}/bread.js`,
        THIRD = 'swiftypecdn.com', THIRD_FILE = `${THIRD}/cc.js`;  // no port: its rule has the path right after the host
  await withBrowser('103, files', {loafer: {adblock: {sites: {[OTHER]: 2, [RULED]: 1}}}}, async (visit, br) => {
    const open = async (host, names, context) => {
      files.length = 0;
      await visit(`https://${host}:${PORT + 5}/?${names.map(f => `file=${f}`).join('&')}`, context);
      await sleep(1200);  // for one that shouldn't come; the ordinary file says so
      return files.map(f => f.split('/').pop()).sort().join();
    };
    const ALL_FILES = [AD_FILE, THIRD_FILE, OWN_FILE];
    let got = await open(SITE, ALL_FILES);
    check(got === 'bread.js', `a 103 answer's files: the ordinary one is fetched, an ad's and a tracker's aren't (${got})`);
    const ctx = (await br.send('Target.createBrowserContext')).result?.browserContextId;
    got = await open(SITE, ALL_FILES, ctx);
    check(got === 'bread.js', `a private window the same (${got})`);
    got = await open(RULED, ALL_FILES);
    check(got === 'bread.js,pogoadkit.js', `"Allow ads" on the site opened: the ad's too (${got})`);
    got = await open(OTHER, ALL_FILES);
    check(got === 'bread.js,cc.js,pogoadkit.js', `"Allow both": all of them (${got})`);
    got = await open(`www.${THIRD}`, ALL_FILES);
    check(got === 'bread.js,cc.js', `a rule for other sites' pages leaves the site's own alone (${got})`);
  }, {rules: `, MAP ${THIRD} 127.0.0.1:${PORT + 5}, MAP *.${THIRD} 127.0.0.1`,
      args: [`--ignore-certificate-errors-spki-list=${spki}`]});
  hinting.close();
  fs.rmSync(keys, {recursive: true, force: true});
  servers.forEach(s => s.close());
}

console.log('>> after a restart');
{
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(path.join(uiProfile, 'Default', 'Preferences'), 'utf8')); } catch {}
  check(saved.loafer?.adblock?.sites?.[SITE] === 1, `the site's choice is saved (${JSON.stringify(saved.loafer?.adblock)})`);
  check(saved.loafer?.adblock?.leave_own_boxes === true && saved.loafer?.adblock?.site_own_boxes?.[RULED] === false,
        `Leave, and ${RULED}'s own Hide, saved (${JSON.stringify(saved.loafer?.adblock)})`);
  await withBrowser('restarted', {}, async (visit, br) => {
    const r = await run(visit, 30);
    check(r.page && r.hits[AD] === 1 && !r.hits[TRACKER], `still "Allow ads" on the site (${show(r)})`);
    checkHide(await baitOn(br, RULED, false), `${RULED} still hides its own`);
    checkLeave(await baitOn(br, OTHER, true), `${OTHER} still leaves its own, as Settings says`, false);
    const set = await openSettingsWindow(PORT, {group: 'privacy'});
    check(await set.eval(`document.querySelector('#adblock-own-boxes button.on')?.dataset.value`) === 'leave',
          'Settings still shows Leave');
    await closeSettingsWindow(set);
  }, {profile: uiProfile});
  try { fs.rmSync(uiProfile, {recursive: true, force: true}); } catch {}
}

server.close();
console.log(failures ? `\n${failures} ad blocker check(s) failed` : '\nall ad blocker checks passed');
process.exit(failures ? 1 : 0);
