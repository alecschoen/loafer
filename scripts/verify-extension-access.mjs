#!/usr/bin/env node
// Platforms: linux win
// Extensions' site access in the site-controls panel (LOAF-94, part 1). Under
// each extension that wants the page's site, its access in Chrome's words --
// "Always on this site", "Ask on every visit" -- and, clicked, the choices
// Chrome allows it; "No access needed" for one that wants nothing; nothing on
// a Loafer page. A change the page only takes on reload shows "Reload to
// apply", and then really changes whether its content script runs. One held
// back, or asking (chrome.permissions.addHostAccessRequest), shows "wants
// access" with Allow, and Dismiss for a request. Its link opens the
// extension's page in the Settings window, where its sites are listed. And
// Settings > Extensions > Sites (part 3) lists the site it was given, by
// site, with a search and Remove. Part 4: held back, it asks under the search
// bar -- "Sites wants to run on this site": Allow on this site, Not now (the
// dot on the site-controls button stays, and it asks again after a reload),
// Never on this site (no asking there, no dot, listed in Settings with an
// Undo on the Sites page and its own); no disc on its icon.
//
// Loaded unpacked, an extension starts held back, "Ask on each site" being
// the default. Run while held back, Chromium's "reload this page" dialog
// opens below the search bar, inside the window (LOAF-201).
//
//   node scripts/verify-extension-access.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the test page) and <port>+2 (UI DevTools,
// for the prompt). Its own browser, with two extensions it writes itself;
// --loafer-headless-prompts, as headless Chromium turns every permission
// request down unasked -- which would count as Never here.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const base = `http://127.0.0.1:${PORT}`;
const PAGE = `http://127.0.0.1:${PAGE_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-ext-access-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

function extension(dir, manifest, files = {}) {
  const d = path.join(TMP, dir);
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({manifest_version: 3, version: '1.0', ...manifest}));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(d, name), text);
  return d;
}
// Sites: wants the test page's site, and marks the page when its script runs.
const SITES = extension('sites', {
  name: 'Sites', action: {default_title: 'Sites'},
  host_permissions: ['http://127.0.0.1/*'],
  content_scripts: [{matches: ['http://127.0.0.1/*'], js: ['cs.js'], run_at: 'document_start'}],
  background: {service_worker: 'bg.js'},
}, {
  'cs.js': `document.documentElement.dataset.sites = 'ran';`,
  'bg.js': '// asks for access when told to, over DevTools',
});
// Quiet: an action, no host permissions -- no access needed anywhere.
const QUIET = extension('quiet', {name: 'Quiet', action: {default_title: 'Quiet'}});

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Test page</title><p>A page for site access.');
}).listen(PAGE_PORT, '127.0.0.1');

const profile = path.join(TMP, 'profile');
fs.mkdirSync(profile);
const logPath = path.join(profile, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
  '--disable-features=OptimizationHints,MediaRouter,DisableLoadExtensionCommandLineSwitch',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--loafer-headless-prompts',
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  `--load-extension=${SITES},${QUIET}`,
  PAGE,
], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
process.on('exit', () => child?.kill('SIGKILL'));
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no DevTools connection to ${wsUrl}`)), 10000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
  });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
async function attach(match, ms = 8000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.target = t;
  return c;
}

// --- The prompt, over UI DevTools (as verify-webstore reads its dialogs) ---
// The first window whose labels include |marker|: its labels and buttons.
// UI DevTools takes one client at a time: a found dialog keeps its
// connection for click(); let go of it (d.ws.close()) before anything else.
async function dialog(marker) {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  const doc = (await ws.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const text = async n => {
    const s = (await ws.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result;
    for (const rule of s?.matchedCSSRules || []) {
      const p = rule.rule.style.cssProperties.find(p => p.name === 'Text');
      if (p) return p.value;
    }
    return null;
  };
  const windows = [];
  const walk = n => { if (n.nodeName === 'Widget') windows.push(n); (n.children || []).forEach(walk); };
  walk(doc);
  for (const w of windows) {
    const labels = [], buttons = {};
    const inner = async (n, button) => {
      const cls = attr(n, 'class');
      if (cls === 'MdTextButton') button = n;
      if (cls === 'Label' || cls === 'LabelButtonLabel' || cls === 'StyledLabel') {
        const t = await text(n);
        if (t) { labels.push(t); if (button && cls === 'LabelButtonLabel') buttons[t] = button.nodeId; }
      }
      for (const c of n.children || []) { if (c.nodeName !== 'Widget') await inner(c, button); }
    };
    await inner(w, null);
    if (labels.some(l => l.includes(marker))) return {labels, buttons, ws, node: w.nodeId};
  }
  ws.close();
  return null;
}
async function click(d, label) {
  const nodeId = d.buttons[label];
  if (!nodeId) { d.ws.close(); return false; }
  await sleep(1000);  // a dialog's buttons ignore clicks right after it shows
  const b = (await d.ws.send('DOM.getNodeBoundsInScreen', {nodeId})).result.boundsInScreen;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await d.ws.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: Math.round(b.width / 2), y: Math.round(b.height / 2), button: 'left', wheelDirection: 'none'}});
  }
  d.ws.close();
  return true;
}
const PROMPT = 'wants to run on this site';
const promptUp = async () => { const d = await dialog(PROMPT); d?.ws.close(); return !!d; };

const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'), 10000);
if (!sidebar) { check(false, 'the sidebar is there'); process.exit(1); }
let page = await attach(t => t.type === 'page' && t.url === PAGE);
await sleep(1500);
const marked = async () => {
  page = await attach(t => t.type === 'page' && t.url === PAGE);
  return page && await page.eval(`document.documentElement.dataset.sites === 'ran'`);
};
const reloadPage = async () => {
  await page.send('Page.reload', {});
  await sleep(300);
  await until(async () => { const p = await attach(t => t.type === 'page' && t.url === PAGE, 2000);
                            return p && await p.eval(`document.readyState === 'complete'`); }, 8000);
  await sleep(500);
};

// --- The panel -----------------------------------------------------------------------
const buttonOn = () => sidebar.eval(`document.querySelector('#site-controls').classList.contains('on')`);
let panel = null;
async function openPanel() {
  if (!(await buttonOn())) await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
  await until(buttonOn, 5000);
  panel = await attach(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
  if (panel) await until(() => panel.eval(`document.querySelectorAll('#exts .ext-row').length > 0`), 5000);
  return panel;
}
async function closePanel() {
  if (await buttonOn()) await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
  await until(async () => !(await buttonOn()), 4000);
  await sleep(400);
}
// Each extension's access line and "wants access" row, as the panel shows them.
const read = () => panel.eval(`(() => {
  const byName = {};
  for (const r of document.querySelectorAll('#exts .ext-row')) {
    const line = r.nextElementSibling?.classList.contains('access-line') ? r.nextElementSibling : null;
    const seg = line?.nextElementSibling?.classList.contains('access-seg') ? line.nextElementSibling : null;
    byName[r.querySelector('.grow').textContent] = {
      id: r.dataset.id,
      access: line ? line.querySelector('.state').textContent : null,
      changeable: line ? !line.disabled : false,
      choices: seg ? [...seg.querySelectorAll('button')].map(b => (b.classList.contains('on') ? '*' : '') + b.dataset.value + (b.disabled ? '(off)' : '')) : null,
    };
  }
  const wants = [...document.querySelectorAll('#exts .want-row')].map(w => ({
    text: w.querySelector('.grow').textContent, buttons: [...w.querySelectorAll('.chip')].map(b => b.textContent)}));
  return {byName, wants, reload: !document.querySelector('#reload').hidden};
})()`);
const clickLine = name => panel.eval(`(() => { const r = [...document.querySelectorAll('#exts .ext-row')].find(r => r.querySelector('.grow').textContent === ${JSON.stringify(name)});
    r.nextElementSibling.click(); return 1; })()`);
const choose = value => panel.eval(`document.querySelector('.access-seg button[data-value="${value}"]').click(), 1`);
// Its choices open: the panel is kept between openings and remembers.
const openChoices = async name => {
  if (!(await read()).byName[name]?.choices) await clickLine(name);
  return until(async () => (await read()).byName[name]?.choices, 3000);
};
const wantButton = label => panel.eval(`(() => { const b = [...document.querySelectorAll('#exts .want-row .chip')].find(b => b.textContent === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);

// Held from the start: Chromium stops an extension's worker after 30 s with
// nothing to do, and on a slow machine that is before it's asked for below.
const worker = await attach(t => t.type === 'service_worker' && (t.url || '').endsWith('/bg.js'), 10000);
await openPanel();
check(!!panel, 'the site-controls panel opens');
if (!panel) process.exit(1);
let v = await read();
check(v.byName.Quiet?.access === 'No access needed' && !v.byName.Quiet.changeable,
      `an extension that wants nothing here: "No access needed", nothing to change (${JSON.stringify(v.byName.Quiet)})`);
// Loaded unpacked, it starts held back: "Ask on each site" is the default
// (LOAF-94, part 2), and an unpacked one gets no prompt to change it.
check(v.byName.Sites?.access === 'Ask on every visit' && v.byName.Sites.changeable,
      `one that wants the site shows its access; loaded unpacked, "Ask on every visit" (${JSON.stringify(v.byName.Sites)})`);
check(!(await marked()), 'and its content script is held back from the page');
check(v.wants.length === 1 && v.wants[0].text === 'Sites wants access to this site' && v.wants[0].buttons.join() === 'Allow',
      `held back, it "wants access", with Allow (${JSON.stringify(v.wants)})`);
await openChoices('Sites');
v = await read();
check(JSON.stringify(v.byName.Sites?.choices) === JSON.stringify(['*on_click', 'on_site', 'all_sites(off)']),
      `clicked, its choices, as Chrome allows them: Ask (on), This site, no All sites for a one-site extension (${JSON.stringify(v.byName.Sites?.choices)})`);

// Allow: the site for good.
await wantButton('Allow');
v = await until(async () => { const x = await read(); return x.byName.Sites?.access === 'Always on this site' ? x : null; }, 4000) || await read();
check(v.byName.Sites?.access === 'Always on this site' && v.wants.length === 0,
      `Allow gives it the site for good, and it no longer waits (${JSON.stringify({access: v.byName.Sites?.access, wants: v.wants})})`);
check(v.reload, 'the page needs a reload for it, and says so');
await closePanel();
await reloadPage();
check(await marked(), 'reloaded, its content script runs there');
await openPanel();

// "Ask": held back, after a reload.
await openChoices('Sites');
await choose('on_click');
v = await until(async () => { const x = await read(); return x.byName.Sites?.access === 'Ask on every visit' ? x : null; }, 4000) || await read();
check(v.byName.Sites?.access === 'Ask on every visit', `"Ask" sets it to "Ask on every visit" (${v.byName.Sites?.access})`);
check(v.reload, 'and says the page needs a reload');
await closePanel();
await reloadPage();
check(!(await marked()), 'reloaded, its content script no longer runs there');
await openPanel();
v = await until(async () => { const x = await read(); return x.wants.length ? x : null; }, 4000) || await read();
check(v.wants.length === 1 && v.wants[0].text === 'Sites wants access to this site' && v.wants[0].buttons.join() === 'Allow',
      `held back, it "wants access", with Allow (${JSON.stringify(v.wants)})`);

// Allow again, for the Sites view.
await wantButton('Allow');
await until(async () => (await read()).byName.Sites?.access === 'Always on this site', 4000);
await closePanel();
await reloadPage();
check(await marked(), 'allowed again, its content script runs again');

// Settings > Extensions > Sites: the site it was given, by site.
{
  const s = await openSettingsWindow(PORT, {group: 'extensions'});
  await s.eval(`document.querySelector('#ext-sites-open').click(), 1`);
  const sites = () => s.eval(`(() => ({
      cards: [...document.querySelectorAll('#ext-sites-view .site-card')].map(c => c.dataset.site + ':' +
          [...c.querySelectorAll('.site-ext')].map(r => r.querySelector('.row-label')?.textContent).join('+')),
      none: !!document.querySelector('#ext-sites-none')}))()`);
  let got = await until(async () => { const x = await sites(); return x.cards.length ? x : null; }, 5000) || await sites();
  check(got.cards.some(c => /^127\.0\.0\.1(:\d+)?:Sites$/.test(c)), `Settings > Extensions > Sites lists the site, with the extension on it (${JSON.stringify(got)})`);
  await s.eval(`(() => { const i = document.querySelector('#ext-sites-search'); i.value = 'nothing-like-this'; i.dispatchEvent(new Event('input')); return 1; })()`);
  got = await sites();
  check(!got.cards.length && got.none, `a search that matches nothing lists nothing (${JSON.stringify(got)})`);
  await s.eval(`(() => { const i = document.querySelector('#ext-sites-search'); i.value = '127'; i.dispatchEvent(new Event('input')); return 1; })()`);
  got = await sites();
  check(got.cards.some(c => /^127\.0\.0\.1(:\d+)?:Sites$/.test(c)), `and one that matches the site finds it (${JSON.stringify(got)})`);
  await s.eval(`document.querySelector('#ext-sites-view .site-card .icon-btn').click(), 1`);
  got = await until(async () => { const x = await sites(); return !x.cards.length ? x : null; }, 5000) || await sites();
  check(!got.cards.length, `Remove takes the site from it (${JSON.stringify(got)})`);
  await closeSettingsWindow(s);
  await reloadPage();
  check(!(await marked()), 'and reloaded, its content script no longer runs there');
  // Back to the site for the rest.
  await openPanel();
  await openChoices('Sites');
  await choose('on_site');
  await until(async () => (await read()).byName.Sites?.access === 'Always on this site', 4000);
  await closePanel();
  await reloadPage();
}

// A request from the extension itself: Allow and Dismiss.
await openPanel();
await openChoices('Sites');
await choose('on_click');
await until(async () => (await read()).byName.Sites?.access === 'Ask on every visit', 4000);
await closePanel();
await reloadPage();
const asked = worker && await worker.eval(`(async () => {
  // Held back, it can't see the page's address: the active tab.
  const [tab] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
  try { await chrome.permissions.addHostAccessRequest({tabId: tab.id}); return 'asked'; } catch (e) { return String(e); }
})()`);
check(asked === 'asked', `the extension asks for the site itself (${asked})`);
await openPanel();
v = await until(async () => { const x = await read(); return x.wants[0]?.buttons.includes('Dismiss') ? x : null; }, 4000) || await read();
check(v.wants.length === 1 && v.wants[0].buttons.join() === 'Allow,Dismiss',
      `a request shows Allow and Dismiss (${JSON.stringify(v.wants)})`);
await wantButton('Dismiss');
v = await until(async () => { const x = await read(); return !x.wants[0]?.buttons.includes('Dismiss') ? x : null; }, 4000) || await read();
check(!v.wants.some(w => w.buttons.includes('Dismiss')) && v.byName.Sites?.access === 'Ask on every visit',
      `Dismiss drops the request; its access stays "Ask on every visit" (${JSON.stringify({wants: v.wants, access: v.byName.Sites?.access})})`);

// The link to its page in Settings, where its sites are listed.
await openChoices('Sites');
await panel.eval(`document.querySelector('.access-sites').click(), 1`);
const settings = await attach(t => (t.url || '').startsWith('chrome://loafer-settings'), 10000);
const onDetails = settings && await until(() => settings.eval(`(() => { const p = document.querySelector('.group-page[data-group="extensions"]');
    return !!p && !p.closest('[hidden]') && p.textContent.includes('Site access') && p.textContent.includes('Sites'); })()`), 8000);
check(!!onDetails, "its link opens its page in the Settings window, with its Site access");
settings?.close();

// --- Part 4: the prompt under the search bar --------------------------------
{
  const dot = () => sidebar.eval(`document.querySelector('#site-controls').classList.contains('wants')`);
  const iconNow = () => panel.eval(`[...document.querySelectorAll('#exts .ext-row')].find(r => r.querySelector('.grow').textContent === 'Sites')?.querySelector('img').src`);
  await closePanel();
  await reloadPage();
  let d = await until(() => dialog(PROMPT), 10000);
  check(!!d && d.labels.some(l => l === 'Sites wants to run on this site'),
        `held back, it asks under the search bar: "Sites wants to run on this site" (${JSON.stringify(d?.labels.slice(0, 3))})`);
  check(!!d && ['Allow on this site', 'Never on this site', 'Not now'].every(b => d.buttons[b]) && !d.buttons['Allow this time'],
        `with Allow on this site, Never on this site and Not now, nothing else (${JSON.stringify(d && Object.keys(d.buttons))})`);
  if (d) await click(d, 'Not now');
  check(!!await until(async () => !(await promptUp()), 5000), 'Not now closes it');
  check(!!await until(dot, 4000), 'and the site-controls button keeps a dot while it wants the page');
  await openPanel();
  const heldIcon = await iconNow();
  await closePanel();
  await reloadPage();
  d = await until(() => dialog(PROMPT), 10000);
  check(!!d, 'reloaded, it asks again');
  if (d) await click(d, 'Never on this site');
  await until(async () => !(await promptUp()), 5000);
  await reloadPage();
  await sleep(2500);
  check(!(await promptUp()), 'after Never on this site, a reload asks nothing');
  check(!(await dot()), 'and no dot');
  await openPanel();
  v = await read();
  check(v.wants.length === 0 && v.byName.Sites?.access === 'Ask on every visit',
        `the panel lists no request either, and it stays held back there (${JSON.stringify({wants: v.wants, access: v.byName.Sites?.access})})`);
  await closePanel();

  // In Settings: on the Sites page and on its own, each with Undo.
  const s = await openSettingsWindow(PORT, {group: 'extensions'});
  await s.eval(`document.querySelector('#ext-sites-open').click(), 1`);
  const neverRows = () => s.eval(`[...document.querySelectorAll('#ext-sites-never .never-row')].map(r => r.dataset.site + ':' + r.querySelector('.row-label').textContent)`);
  let rows = await until(async () => { const x = await neverRows(); return x.length ? x : null; }, 5000) || await neverRows();
  check(rows.some(r => /^127\.0\.0\.1(:\d+)?:Sites$/.test(r)), `Settings > Extensions > Sites lists it under "Never on this site" (${JSON.stringify(rows)})`);
  await s.eval(`document.querySelector('#ext-sites-never .never-row').click(), 1`);
  const own = await until(() => s.eval(`[...document.querySelectorAll('#ext-never-sites .never-row')].map(r => r.querySelector('.row-label').textContent)`).then(x => x?.length ? x : null), 5000);
  check(own && own.some(r => /^127\.0\.0\.1(:\d+)?$/.test(r)), `and its own page lists the site under "Never asks on" (${JSON.stringify(own)})`);
  await s.eval(`document.querySelector('#ext-never-sites .never-undo').click(), 1`);
  check(!!await until(() => s.eval(`!document.querySelector('#ext-never-sites')`), 5000), 'Undo there takes it off');
  await closeSettingsWindow(s);
  await reloadPage();
  d = await until(() => dialog(PROMPT), 10000);
  check(!!d, 'undone, a reload asks again');
  if (d) await click(d, 'Allow on this site');
  check(!!await until(marked, 10000), 'Allow on this site: the page reloads by itself, and its content script runs');
  await openPanel();
  v = await read();
  check(v.byName.Sites?.access === 'Always on this site' && !(await dot()),
        `"Always on this site" now, and no dot (${v.byName.Sites?.access})`);
  const allowedIcon = await iconNow();
  check(heldIcon && heldIcon === allowedIcon, 'its icon is the same held back as allowed: no disc around it');
}

// Run from the panel, held back: Chromium's "reload this page" dialog. It
// hung off the hidden toolbar and stuck out on the left (LOAF-201); now it
// opens as the prompts do, below the search bar, inside the window.
// (Headless keeps windows on the display, so the old fault can't show here;
// its placement is checked by hand.) Last on the page: running it grants the
// tab until the page's origin changes, so it would ask nothing after.
{
  await openChoices('Sites');
  await choose('on_click');
  await until(async () => (await read()).byName.Sites?.access === 'Ask on every visit', 4000);
  await closePanel();
  await reloadPage();
  let d = await until(() => dialog(PROMPT), 10000);
  if (d) await click(d, 'Not now');
  await until(async () => !(await promptUp()), 5000);
  await openPanel();
  await panel.eval(`[...document.querySelectorAll('#exts .ext-row')].find(r => r.querySelector('.grow').textContent === 'Sites').querySelector('.item').click(), 1`);
  const RELOAD = 'Reload this page';
  d = await until(() => dialog(RELOAD), 8000);
  let where = null;
  if (d) {
    const b = (await d.ws.send('DOM.getNodeBoundsInScreen', {nodeId: d.node})).result?.boundsInScreen;
    d.ws.close();
    const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
    const win = (await br.send('Browser.getWindowForTarget', {targetId: page.target.id})).result?.bounds;
    br.close();
    where = {b, win, barWidth: await sidebar.eval(`innerWidth`)};
    d = await dialog(RELOAD);
  }
  const {b, win, barWidth} = where || {};
  check(!!b && !!win && b.x >= win.left && b.x + b.width <= win.left + win.width && b.y > win.top &&
        b.x < win.left + barWidth,
        `run while held back, Chromium's reload dialog opens below the search bar, inside the window (${JSON.stringify(where)})`);
  if (d) await click(d, 'Cancel');
  await until(async () => { const x = await dialog(RELOAD); x?.ws.close(); return !x; }, 5000);
}

// A Loafer page: no access lines at all.
await closePanel();
await page.send('Page.navigate', {url: 'chrome://version/'});
await sleep(1200);
await openPanel();
v = await read();
check(Object.values(v.byName).every(x => x.access === null) && v.wants.length === 0,
      `on a Loafer page no extension shows site access (${JSON.stringify(v.byName)})`);

{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await quitCleanly(child, logPath, check, 'the browser', () => br.send('Browser.close'));
}
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
