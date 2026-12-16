#!/usr/bin/env node
// Platforms: linux win
// Unloading tabs nobody is looking at (LOAF-233), all of it off by default.
//
//   1. Settings > Performance: Memory Saver off, its timing hidden; spaces
//      "Never"; restarts loading everything. Memory Saver's switch and its
//      2/4/6-hour choice set Chromium's own prefs; the spaces choice and the
//      restart switch are kept (the page reloaded shows them).
//   2. Idle spaces, with --loafer-space-unload-seconds=5 standing in for the
//      15 minutes chosen: space 1 holds a plain tab, a tab playing sound, a
//      tab with something typed in, and the tab it shows. Away in space 2
//      long enough, back: the plain tab is unloaded -- dimmed in the
//      sidebar -- the others not (Chromium's own rules keep them); the
//      space on screen meanwhile kept its background tab. Opened, the plain
//      tab loads again (document.wasDiscarded) and the dim goes.
//   LOAF-248: the keep-loaded list in Settings -- added, an invalid one
//      refused, a suggestion from the open tabs, removed -- and a tab's
//      right-click "Keep this site loaded" only while something unloads,
//      "Stop keeping this site loaded" once listed; a listed site's tab
//      stays loaded in an idle space.
//   3. Restarts, with "load tabs only when you open them" on: after a
//      restart only the tab on screen runs, the rest of its space dimmed;
//      opening one loads it; another space shows its own tab, loaded. Off
//      again: after a restart Chromium loads them in the background.
//   4. Unloading on demand (LOAF-401), in space 3 of that last browser,
//      nothing timed on: a tab's menu offers "Unload tab" only on a loaded
//      tab not on screen, playing nothing and with nothing typed in, and
//      "Unload other tabs" while another would go; chosen, the row dims and
//      a renderer process ends, and opened again the page reloads
//      (document.wasDiscarded). An open pin's menu too. A space's footer
//      icon offers "Unload this space" while its tabs have one to go, and
//      it keeps the tab on screen, the playing one and the typed one. The
//      command bar's "unload" offers "Unload other tabs" and "Unload this
//      space" only while each would unload something, with no key; Settings >
//      Shortcuts lists both, and one bound there runs from the page.
//
//   node scripts/verify-memory-saver.mjs <chrome binary> <port>
//
// Uses <port> and <port>+1 (the pages). Its own browser, three times, on a
// throwaway profile with three spaces; silent (--disable-audio-output).
// DevTools attached to a page keeps it loaded (Chromium's rule), so pages
// are let go of before anything is unloaded.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-memsaver-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [1, 2, 3].map(id => ({id, name: `Space ${id}`, emoji: '', color: '#5b8def', folders: [], pins: []}))}}}));

// Pages, each its own site (a.test, b.test, ...), titled by name.
http.createServer((req, res) => {
  const name = (req.headers.host || '').split('.')[0];
  res.writeHead(200, {'content-type': 'text/html'});
  if (req.url.startsWith('/audio')) {
    res.end(`<!doctype html><title>${name}</title><p>tone<script>
      const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain();
      g.gain.value = 0.2; o.connect(g); g.connect(ctx.destination); o.start();</script>`);
  } else if (req.url.startsWith('/form')) {
    res.end(`<!doctype html><title>${name}</title><input id=i autofocus>`);
  } else {
    res.end(`<!doctype html><title>${name}</title><p>${name}`);
  }
}).listen(PAGE_PORT, '127.0.0.1');
const site = (name, p = '') => `http://${name}.test:${PAGE_PORT}/${p}`;

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; };

async function launch(label) {
  const log = path.join(TMP, `${label}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    '--loafer-space-unload-seconds=5',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  if (!sbT) { check(false, `${label}: the sidebar`); process.exit(1); }
  const sb = await attach(sbT);
  await sleep(2000);
  const quit = () => quitCleanly(child, log, check, `memory saver (${label})`, () => br.send('Browser.close'));
  return {br, sb, quit};
}

// The sidebar's rows in the space on screen: title, dimmed, active.
const rows = sb => sb.eval(`[...document.querySelectorAll('.today-list .tab:not(.drop-slot)')].map(r => ({
    t: r.querySelector('.t')?.textContent.trim(), unloaded: r.classList.contains('unloaded'),
    active: r.classList.contains('active')}))`);
const rowOf = async (sb, t) => (await rows(sb)).find(r => r.t === t || r.t?.startsWith(`${t}.test:`));
const toSpace = async (sb, id) => { await sb.eval(`document.querySelector('#spaces .sp[data-space="${id}"]')?.click(), 1`); await sleep(1200); };
async function open(br, url, title) {
  await br.send('Target.createTarget', {url});
  return until(async () => (await targets()).find(t => t.type === 'page' && t.title === title), 10000);
}
const activate = async (br, title) => {
  const t = (await targets()).find(x => x.type === 'page' && (x.title === title || (x.url || '').startsWith(`http://${title}.test:`)));
  if (t) await br.send('Target.activateTarget', {targetId: t.id});
  return t;
};
// A sidebar row's right-click menu: its items' labels, closed again; or one
// clicked.
async function menuItems(sb, title) {
  await sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(x => x.querySelector('.t')?.textContent.trim() === ${JSON.stringify(title)});
      const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return 1; })()`);
  await sleep(200);
  const items = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(x => x.textContent.trim())`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  await sleep(150);
  return items || [];
}
async function menuClick(sb, title, label) {
  await sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(x => x.querySelector('.t')?.textContent.trim() === ${JSON.stringify(title)});
      const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return 1; })()`);
  await sleep(200);
  return sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
      if (!b) { document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); return false; } b.click(); return true; })()`);
}

async function key(page, k, code, vk, modifiers = 0, text = '') {
  // Typed text goes as keyDown with its text; a shortcut as rawKeyDown.
  await page.send('Input.dispatchKeyEvent', {type: text ? 'keyDown' : 'rawKeyDown', modifiers, key: k, code,
                                             windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? {text} : {})});
  await page.send('Input.dispatchKeyEvent', {type: 'keyUp', modifiers, key: k, code, windowsVirtualKeyCode: vk});
}

// ---------------------------------------------------------------------------
console.log('1. Settings > Performance');
let b = await launch('first');
await toSpace(b.sb, 1);
const anchor = await open(b.br, site('a'), 'a');
const pa = await attach(anchor);
await key(pa, ',', 'Comma', 188, 2);
const stT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 10000);
let st = stT && await attach(stT);
const showPerf = async () => {
  await until(() => st.eval(`document.documentElement.classList.contains('ready')`));
  await st.eval(`document.querySelector('.group[data-group="performance"]').click(), 1`);
  await until(() => st.eval(`!!document.querySelector('#memory-saver')`));
  await sleep(600);
};
await showPerf();
const ui = () => st.eval(`(() => ({
  saver: document.querySelector('#memory-saver').classList.contains('on'),
  afterShown: !document.querySelector('#memory-saver-after-row').hidden,
  spaces: document.querySelector('#space-unload button.on')?.dataset.value,
  restart: document.querySelector('#pref-loadTabsWhenOpened').classList.contains('on')}))()`);
const pref = k => st.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
let u = await ui();
check(u.saver === false && u.afterShown === false && u.spaces === '0' && u.restart === false,
      `all off by default: Memory Saver off, its timing hidden, spaces "Never", restarts load everything (${JSON.stringify(u)})`);
let items = await menuItems(b.sb, 'a');
check(items.length > 0 && !items.some(x => /site loaded/.test(x)),
      `nothing unloads yet: a tab's menu has no "keep loaded" item (${JSON.stringify(items)})`);
await st.eval(`document.querySelector('#memory-saver').click(), 1`);
await sleep(500);
check(await pref('performance_tuning.high_efficiency_mode.state') === 2 && (await ui()).afterShown,
      'Memory Saver on: Chromium\'s pref is on, and its timing shows');
await st.eval(`document.querySelector('#memory-saver-after button[data-value="2"]').click(), 1`);
await sleep(400);
check(await pref('performance_tuning.high_efficiency_mode.aggressiveness') === 2, '"2 hours" sets its timing (aggressive)');
await st.eval(`document.querySelector('#memory-saver').click(), 1`);
await sleep(400);
check(await pref('performance_tuning.high_efficiency_mode.state') === 0, 'and off again');
await st.eval(`document.querySelector('#space-unload button[data-value="15"]').click(), 1`);
await st.eval(`document.querySelector('#pref-loadTabsWhenOpened').click(), 1`);
await sleep(600);
await st.send('Page.reload');
await sleep(1500);
await showPerf();
u = await ui();
check(u.spaces === '15' && u.restart === true, `"15 minutes" and the restart switch are kept: the page reloaded shows them (${JSON.stringify(u)})`);

console.log('   always keep these sites loaded (LOAF-248)');
const KEEP = 'performance_tuning.tab_discarding.exceptions_with_time';
const listedNow = () => st.eval(`[...document.querySelectorAll('#keep-loaded-sites .keep-site')].map(r => r.dataset.rule)`);
const typeAdd = async text => {
  await st.eval(`(() => { const i = document.getElementById('keep-loaded-input'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); document.getElementById('keep-loaded-add').click(); return 1; })()`);
  await sleep(700);
};
check(!!await st.eval(`!!document.getElementById('keep-loaded-none')`), 'the list starts empty ("None yet.")');
await typeAdd('keep.test');
check((await listedNow()).includes('keep.test') && Object.keys(await pref(KEEP) || {}).includes('keep.test'),
      `"keep.test" added: listed, and in Chromium's own list (${JSON.stringify(await listedNow())})`);
// Chromium's check is lenient -- any pattern with a host passes -- so the
// invalid one has none.
const before = Object.keys(await pref(KEEP) || {}).length;
await typeAdd('http://');
const err = await st.eval(`(() => { const e = document.getElementById('keep-loaded-error'); return e.hidden ? '' : e.textContent; })()`);
check(!!err && Object.keys(await pref(KEEP) || {}).length === before, `one with no site in it is refused, saying so ("${err.slice(0, 50)}…")`);
const sugg = await st.eval(`[...document.querySelectorAll('#keep-loaded-suggest .keep-suggestion')].map(b => b.dataset.site)`);
check(sugg.includes('a.test'), `the open tabs' sites are offered (${JSON.stringify(sugg)})`);
await st.eval(`document.querySelector('#keep-loaded-suggest .keep-suggestion[data-site="a.test"]').click(), 1`);
await sleep(700);
check((await listedNow()).includes('a.test'), 'one click on a suggestion adds it');
await st.eval(`[...document.querySelectorAll('#keep-loaded-sites .keep-site')].find(r => r.dataset.rule === 'a.test').querySelector('button').click(), 1`);
await sleep(700);
check(!(await listedNow()).includes('a.test') && !Object.keys(await pref(KEEP) || {}).includes('a.test'), 'Remove takes it off');

items = await menuItems(b.sb, 'a');
check(items.includes('Keep this site loaded'), `idle spaces on: a tab's menu offers "Keep this site loaded" (${JSON.stringify(items)})`);
await menuClick(b.sb, 'a', 'Keep this site loaded');
await sleep(600);
check(Object.keys(await pref(KEEP) || {}).includes('a.test') && (await listedNow()).includes('a.test'), 'chosen, its site is on the list, shown in Settings too');
items = await menuItems(b.sb, 'a');
check(items.includes('Stop keeping this site loaded'), `then the opposite (${JSON.stringify(items)})`);
await menuClick(b.sb, 'a', 'Stop keeping this site loaded');
await sleep(600);
check(!Object.keys(await pref(KEEP) || {}).includes('a.test'), 'chosen, it\'s off the list again');
await key(st, 'w', 'KeyW', 87, 2);
await sleep(500);
st.close();
// DevTools on a page keeps Chromium from unloading it, so the pages this
// test reached into are let go before they're left.
pa.close();

// ---------------------------------------------------------------------------
console.log('2. Idle spaces (5 s standing in for 15 minutes)');
await open(b.br, site('keep'), 'keep');
await open(b.br, site('tone', 'audio'), 'tone');
const formT = await open(b.br, site('typed', 'form'), 'typed');
await open(b.br, site('shown'), 'shown');
// Something typed into the form tab, as a person types.
await activate(b.br, 'typed');
await sleep(600);
const pf = await attach(formT);
for (const ch of 'hello') await key(pf, ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), 0, ch);
check(await pf.eval(`document.getElementById('i').value`) === 'hello', 'something typed into the form tab');
pf.close();
await activate(b.br, 'shown');
await sleep(800);
// Space 2: a shown tab and one behind it, kept while space 2 is on screen.
await toSpace(b.sb, 2);
await open(b.br, site('behind'), 'behind');
await open(b.br, site('front'), 'front');
await sleep(9000);
let r2 = await rows(b.sb);
check(r2.some(r => r.t === 'behind') && !r2.find(r => r.t === 'behind')?.unloaded,
      `the space on screen keeps its background tab loaded (${JSON.stringify(r2.map(r => r.t + (r.unloaded ? '*' : '')))})`);
await toSpace(b.sb, 1);
await sleep(800);
let r1 = await rows(b.sb);
const s1 = t => r1.find(r => r.t === t);
check(s1('a')?.unloaded === true, `away longer than its time, space 1's plain tab is unloaded, dimmed (${JSON.stringify(r1)})`);
check(s1('tone') && !s1('tone').unloaded, 'the tab playing sound is kept');
check(s1('typed') && !s1('typed').unloaded, 'the tab with something typed in is kept');
check(s1('keep') && !s1('keep').unloaded, 'the tab of a site on the keep-loaded list is kept');
check(s1('shown')?.active && !s1('shown').unloaded, 'the tab the space shows is loaded');
const aT = await activate(b.br, 'a');
const back = await until(async () => { const r = await rowOf(b.sb, 'a'); return r && r.active && !r.unloaded ? r : null; }, 10000);
let discarded = false;
if (back) { const pa2 = await attach((await targets()).find(t => t.type === 'page' && t.title === 'a') || aT); discarded = await until(() => pa2.eval(`document.wasDiscarded`), 5000); pa2.close(); }
check(!!back && discarded === true, `opened, it loads again (document.wasDiscarded ${discarded}) and the dim goes`);
await activate(b.br, 'shown');
await sleep(500);
await b.quit();

// ---------------------------------------------------------------------------
console.log('3. After a restart, tabs load only when opened');
b = await launch('second');
await sleep(6000);
r1 = await rows(b.sb);
const loaded = r1.filter(r => !r.unloaded);
check(r1.length >= 4 && loaded.length === 1 && loaded[0].active,
      `only the tab on screen runs; the rest of its space waits, dimmed (${JSON.stringify(r1.map(r => r.t + (r.unloaded ? '*' : '') + (r.active ? '!' : '')))})`);
await activate(b.br, 'tone');
check(!!await until(async () => { const r = await rowOf(b.sb, 'tone'); return r && !r.unloaded ? r : null; }, 10000), 'opening one loads it');
await toSpace(b.sb, 2);
await sleep(2500);
r2 = await rows(b.sb);
check(r2.find(r => r.active) && !r2.find(r => r.active).unloaded && r2.filter(r => !r.active).every(r => r.unloaded),
      `another space: its own tab loads, the other waits (${JSON.stringify(r2.map(r => r.t + (r.unloaded ? '*' : '') + (r.active ? '!' : '')))})`);
// Off again, through Settings.
await toSpace(b.sb, 1);
const anyT = (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith(`http://tone.test:`));
const pt = await attach(anyT);
await key(pt, ',', 'Comma', 188, 2);
st = await attach(await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 10000));
await showPerf();
await st.eval(`document.querySelector('#pref-loadTabsWhenOpened').click(), 1`);
await st.eval(`document.querySelector('#space-unload button[data-value="0"]').click(), 1`);
await sleep(600);
await key(st, 'w', 'KeyW', 87, 2);
await sleep(500);
await b.quit();

b = await launch('third');
await sleep(10000);
// Chromium loads a few in the background, whichever space they're in (the
// spaces compete for those loads): at least one tab here besides the shown
// one, where with the switch on there were none.
r1 = await rows(b.sb);
check(r1.some(r => !r.active && !r.unloaded),
      `the switch off: after a restart Chromium loads tabs in the background again (${JSON.stringify(r1.map(r => r.t + (r.unloaded ? '*' : '') + (r.active ? '!' : '')))})`);

// ---------------------------------------------------------------------------
console.log('4. Unloading on demand (LOAF-401)');
{
  const {br, sb} = b;
  const renderers = async () => new Set(((await br.send('SystemInfo.getProcessInfo'))?.result?.processInfo || [])
      .filter(p => p.type === 'renderer').map(p => p.id));
  // A renderer that was there before has ended.
  const ended = async before => !!await until(async () => { const now = await renderers(); return [...before].some(p => !now.has(p)); }, 6000);
  const dimmed = async t => (await rowOf(sb, t))?.unloaded === true;
  const show = rs => JSON.stringify(rs.map(r => r.t + (r.unloaded ? '*' : '') + (r.active ? '!' : '')));
  // A space's footer icon right-clicked: its menu's items, closed again, or
  // one clicked.
  async function spaceMenu(id, label = '') {
    await sb.eval(`(() => { const b = document.querySelector('#spaces .sp[data-space="${id}"]'); const r = b.getBoundingClientRect();
        b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4})); return 1; })()`);
    await sleep(200);
    const got = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(x => x.textContent.trim())`) || [];
    const clicked = label && await sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);
    if (!clicked) {
      await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
    }
    await sleep(150);
    return got;
  }
  // Reopened: loaded again, from a discard.
  async function reopen(t) {
    await activate(br, t);
    const r = await until(async () => { const x = await rowOf(sb, t); return x && x.active && !x.unloaded ? x : null; }, 10000);
    const tt = (await targets()).find(x => x.type === 'page' && x.title === t);
    let was = null;
    if (r && tt) { const pg = await attach(tt); was = await until(() => pg.eval(`document.wasDiscarded`), 5000); pg.close(); }
    await sleep(300);
    return !!r && was === true;
  }

  await toSpace(sb, 3);
  for (const n of ['p1', 'p2', 'p3']) await open(br, site(n), n);
  await open(br, site('loud', 'audio'), 'loud');
  const draftT = await open(br, site('draft', 'form'), 'draft');
  await open(br, site('here'), 'here');
  await activate(br, 'draft');
  await sleep(600);
  const pd = await attach(draftT);
  for (const ch of 'note') await key(pd, ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), 0, ch);
  check(await pd.eval(`document.getElementById('i').value`) === 'note', 'space 3: something typed into the form tab');
  pd.close();
  await sleep(300);
  // Shown last, after letting go of the form tab: the sidebar's state is
  // the browser's from then.
  await activate(br, 'here');
  await sleep(1500);

  items = await menuItems(sb, 'p1');
  check(items.includes('Unload tab') && items.includes('Unload other tabs'),
        `a loaded tab behind: "Unload tab" and "Unload other tabs" (${JSON.stringify(items)})`);
  items = await menuItems(sb, 'loud');
  check(!items.includes('Unload tab') && items.includes('Unload other tabs'), `the tab playing sound: no "Unload tab" (${JSON.stringify(items)})`);
  items = await menuItems(sb, 'draft');
  check(!items.includes('Unload tab'), `the tab with something typed in: no "Unload tab" (${JSON.stringify(items)})`);
  items = await menuItems(sb, 'here');
  check(!items.includes('Unload tab') && items.includes('Unload other tabs'),
        `the tab on screen: no "Unload tab", but "Unload other tabs" (${JSON.stringify(items)})`);

  let before = await renderers();
  await menuClick(sb, 'p1', 'Unload tab');
  check(await until(() => dimmed('p1'), 5000) && await ended(before),
        `"Unload tab": its row dims and its renderer process ends (${show(await rows(sb))})`);
  items = await menuItems(sb, 'p1');
  check(!items.includes('Unload tab'), `unloaded, it offers "Unload tab" no more (${JSON.stringify(items)})`);

  // An open pin's tab: the same, from the pin's menu.
  await menuClick(sb, 'p2', 'Pin to this space');
  const LIVE_PIN = `[...document.querySelectorAll('.pinned-list .pin-slot')].find(r => r.querySelector('.t')?.textContent.trim() === 'p2')`;
  const pinMenu = async (label = '') => {
    await sb.eval(`(() => { const r = ${LIVE_PIN}; const b = r.getBoundingClientRect();
        r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return 1; })()`);
    await sleep(200);
    const got = await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].map(x => x.textContent.trim())`) || [];
    const clicked = label && await sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);
    if (!clicked) await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
    await sleep(150);
    return got;
  };
  await until(() => sb.eval(`!!${LIVE_PIN}`), 4000);
  items = await pinMenu();
  check(items.includes('Unload tab'), `an open pin's menu offers "Unload tab" (${JSON.stringify(items)})`);
  before = await renderers();
  await pinMenu('Unload tab');
  const pinGone = await ended(before);
  items = await pinMenu();
  check(pinGone && !items.includes('Unload tab'), `chosen, the pin's tab is unloaded (renderer ended ${pinGone}; ${JSON.stringify(items)})`);

  items = await spaceMenu(3);
  check(items.includes('Unload this space'), `space 3's icon offers "Unload this space" (${JSON.stringify(items)})`);
  before = await renderers();
  await spaceMenu(3, 'Unload this space');
  await until(() => dimmed('p3'), 5000);
  let rs = await rows(sb);
  const at = t => rs.find(r => r.t === t);
  check(at('p3')?.unloaded && await ended(before), `chosen, its loaded tab is unloaded (${show(rs)})`);
  check(at('here')?.active && !at('here').unloaded && at('loud') && !at('loud').unloaded && at('draft') && !at('draft').unloaded,
        'the tab on screen, the one playing and the one with typed input are kept');
  items = await spaceMenu(3);
  check(!items.length, `nothing left to unload: its icon opens no menu (${JSON.stringify(items)})`);

  check(await reopen('p1'), 'p1 opened again loads, from a discard (document.wasDiscarded)');
  // "here" is behind now, so it can go.
  items = await menuItems(sb, 'draft');
  check(items.includes('Unload other tabs'), `"Unload other tabs" on the typed tab (${JSON.stringify(items)})`);
  await menuClick(sb, 'draft', 'Unload other tabs');
  await until(() => dimmed('here'), 5000);
  rs = await rows(sb);
  check(at('here')?.unloaded && !at('p1')?.unloaded && !at('draft')?.unloaded && !at('loud')?.unloaded,
        `chosen: "here" is unloaded; the tab on screen, the playing one and the typed one itself kept (${show(rs)})`);

  // The command bar: in space 2 a fresh tab, so "Unload other tabs" has one.
  await toSpace(sb, 2);
  await open(br, site('q1'), 'q1');
  await toSpace(sb, 3);
  await activate(br, 'p1');
  await sleep(1200);
  async function barUnload() {
    await sb.eval(`document.querySelector('#urlopen').click(), 1`);
    const bar = await until(async () => {
      for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
        const c = await attach(t);
        if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
        c.close();
      }
      return null;
    }, 6000);
    if (!bar) return {bar: null, offered: []};
    await sleep(500);  // its counts, asked as it shows
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = 'unload'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await sleep(600);
    const offered = await bar.eval(`[...document.querySelectorAll('#results .match')].map(r => ({main: r.querySelector('.main').textContent, kind: r.querySelector('.kind').textContent}))
        .filter(r => r.main.startsWith('Unload'))`) || [];
    return {bar, offered};
  }
  const closeBar = async bar => {
    await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
    bar.close();
    await sleep(600);
  };
  const pick = (bar, title) => bar.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === ${JSON.stringify(title)});
      r?.click(); return !!r; })()`);
  let {bar, offered} = await barUnload();
  let names = offered.map(r => r.main);
  check(names.includes('Unload other tabs') && !names.includes('Unload this space'),
        `"unload" in the bar: "Unload other tabs" (space 2's tab) but not "Unload this space", which has nothing left (${JSON.stringify(offered)})`);
  check(offered.length > 0 && offered.every(r => r.kind === 'command'), 'with no key of their own ("command" where a key would be)');
  if (bar) { await pick(bar, 'Unload other tabs'); bar.close(); await sleep(1000); }
  await reopen('here');
  await activate(br, 'p1');
  await sleep(1200);
  ({bar, offered} = await barUnload());
  names = offered.map(r => r.main);
  check(names.includes('Unload this space'), `"here" loaded behind again: "Unload this space" offered (${JSON.stringify(names)})`);
  if (bar) { await pick(bar, 'Unload this space'); bar.close(); await sleep(1000); }
  check(!!await until(() => dimmed('here'), 5000), 'chosen, it unloads "here"');
  ({bar, offered} = await barUnload());
  check(bar && !offered.length, `nothing left to unload: neither offered (${JSON.stringify(offered)})`);
  if (bar) await closeBar(bar);
  // Space 2 shows q1 again, so it reloads: from a discard.
  await toSpace(sb, 2);
  const qT = await until(async () => (await targets()).find(x => x.type === 'page' && x.title === 'q1'), 5000);
  let qWas = null;
  if (qT) { const pg = await attach(qT); qWas = await until(() => pg.eval(`document.wasDiscarded`), 5000); pg.close(); }
  check(qWas === true, `space 2's tab was unloaded by the bar's "Unload other tabs": shown again, it reloads from a discard (${show(await rows(sb))})`);

  // Settings > Shortcuts lists both with no key, and one bound there runs.
  await toSpace(sb, 3);
  await reopen('here');
  await activate(br, 'p1');
  await sleep(1200);
  const p1 = await attach((await targets()).find(x => x.type === 'page' && x.title === 'p1'));
  await key(p1, ',', 'Comma', 188, 2);
  const sc = await attach(await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 10000));
  await until(() => sc.eval(`document.documentElement.classList.contains('ready')`));
  await sc.eval(`document.querySelector('.group[data-group="shortcuts"]').click(), 1`);
  await until(() => sc.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
  const scRow = name => sc.eval(`(() => { const r = [...document.querySelectorAll('#shortcuts .row')].find(r => r.querySelector('.row-label').textContent === ${JSON.stringify(name)});
      return r ? {id: r.id, keys: r.querySelector('.chord').textContent} : null; })()`);
  const others = await scRow('Unload other tabs'), spaceRow = await scRow('Unload this space');
  check(others?.keys === '—' && spaceRow?.keys === '—',
        `Settings > Shortcuts lists "Unload other tabs" and "Unload this space", no key (${JSON.stringify([others, spaceRow])})`);
  if (spaceRow) {
    await sc.eval(`document.querySelector('#${spaceRow.id} .chord').focus(), document.querySelector('#${spaceRow.id} .chord').click(), 1`);
    await sleep(200);
    for (const type of ['rawKeyDown', 'keyUp']) {
      await sc.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 1, key: 'U', code: 'KeyU', windowsVirtualKeyCode: 85, nativeVirtualKeyCode: 85});
    }
    const bound = await until(async () => { const r = await scRow('Unload this space'); return r && /U/.test(r.keys) && r; });
    check(!!bound, `"Unload this space" given Ctrl+Alt+U (${JSON.stringify(bound)})`);
  }
  await key(sc, 'w', 'KeyW', 87, 2);
  await sleep(600);
  sc.close();
  await key(p1, 'u', 'KeyU', 85, 2 | 1);
  check(!!await until(() => dimmed('here'), 5000), `Ctrl+Alt+U on the page unloads the space's tab behind (${show(await rows(sb))})`);
  p1.close();
}
await b.quit();

console.log(failures ? `\n${failures} memory-saver check(s) failed` : '\nall memory-saver checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
