#!/usr/bin/env node
// Platforms: linux win
// Copied links leave out what only tracks where they came from (LOAF-601):
// utm_source, fbclid and the like, by each command that copies one --
// Ctrl+Shift+C, the sidebar's ⋯ > This page > Copy link, and "Copy link
// address" and "Copy link to highlight" in a page's right-click menu. The
// rest of the address stays byte for byte: its order, repeated names, empty
// values, encoding and everything after the #. The message says "Link copied
// without tracking" when something was left out, "Link copied" otherwise.
// The page's own address never changes, nor does text selected and copied.
// Settings > Privacy > Tracking has the switch, its first row, on by default
// and found by the search; off, a link is copied as it is.
//
//   node scripts/verify-copy-link.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), +1 (a site of its own) and +2 (UI DevTools, for the
// message and the right-click menu). Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const CLEAN = 'Link copied without tracking', PLAIN = 'Link copied';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-copy-link-'));
const LOG = path.join(TMP, 'chrome.log');
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// Every page has |link| filling its top part, and a sentence below.
let link = '';
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>Links</title><style>body{margin:0;font:16px sans-serif}a{display:block;height:300px}</style>
<a href="${link.replace(/&/g, '&amp;')}">a link</a><p id="t">${SITE}/text?utm_source=selected</p>`);
}).listen(SITE_PORT, '127.0.0.1');

const PROFILE = path.join(TMP, 'p');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 9,
  favorites: [], spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
  `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,900', '--ozone-override-screen-size=1920,1200', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `${SITE}/start`,
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => { ws.addEventListener('open', r); ws.addEventListener('error', r); setTimeout(r, 15000); }), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
const pageT = await until(async () => (await targets()).find(t => t.type === 'page' && t.url === `${SITE}/start`), 15000);
if (!sbT || !pageT) { check(false, 'the sidebar and a page are up'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;
await sleep(1500);

// UI DevTools: a node's id belongs to the connection that read it.
async function ui(fn) {
  const c = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await c.ready;
  try {
    const nodes = [];
    const walk = (n, up) => {
      const a = n.attributes || [], k = a.indexOf('class');
      const node = {id: n.nodeId, cls: k >= 0 ? a[k + 1] : '', up};
      nodes.push(node);
      (n.children || []).forEach(x => walk(x, node));
    };
    walk((await c.send('DOM.getDocument', {depth: -1})).result.root, null);
    const props = async n => ((await c.send('CSS.getMatchedStylesForNode', {nodeId: n.id})).result?.matchedCSSRules || [])
        .flatMap(m => m.rule.style.cssProperties);
    const bounds = async n => (await c.send('DOM.getNodeBoundsInScreen', {nodeId: n.id})).result?.boundsInScreen;
    const inside = (n, cls) => { for (let x = n.up; x; x = x.up) if (x.cls === cls) return x; return null; };
    return await fn({c, nodes, props, bounds, inside});
  } finally { c.close(); }
}
const toast = () => ui(async ({nodes, props, inside}) => {
  for (const n of nodes.filter(n => n.cls === 'Label' && inside(n, 'ToastView'))) {
    const text = (await props(n)).find(p => p.name === 'Text')?.value;
    if (text) return text;
  }
  return '';
});

await br.send('Browser.grantPermissions', {origin: SITE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']});
await page.send('Emulation.setFocusEmulationEnabled', {enabled: true});
const clip = () => page.eval(`navigator.clipboard.readText().catch(e => 'error: ' + e.message)`);
const clear = async () => {
  await page.eval(`navigator.clipboard.writeText('-')`);
  await until(async () => !(await toast()), 15000);  // the last one gone
};
const copied = async () => ({got: await until(async () => { const v = await clip(); return v && v !== '-' && v; }, 4000),
                             said: await until(toast, 4000)});
const key = async (k, vk, modifiers) => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code: `Key${k.toUpperCase()}`, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
};
async function go(address, linkTo = '') {
  link = linkTo;
  await page.send('Page.navigate', {url: 'about:blank'});
  await page.send('Page.navigate', {url: SITE + address});
  await until(() => page.eval(`document.readyState === 'complete' && location.origin === '${SITE}'`));
  await sleep(300);
}
const expect = (what, {got, said}, want, message) => check(got === SITE + want && (!message || said === message),
    `${what}: ${got === SITE + want ? want : `${got}, not ${want}`}${message ? `, "${said}"` : ''}`);

// The page right-clicked at |y|, and a row of its menu pressed: the |row|th of
// the |group|th between its lines, as UI DevTools doesn't give a row's words.
// The menu runs a loop of its own and takes no key from DevTools: the press
// goes to its window.
async function menuPick(y, group, row, what) {
  for (let i = 0; i < 3; i++) {
    page.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: 60, y, button: 'right', buttons: 2, clickCount: 1});
    page.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 60, y, button: 'right', buttons: 0, clickCount: 1});
    const hit = await until(() => ui(async ({c, nodes, bounds}) => {
      const host = nodes.find(n => n.cls === 'MenuHostRootView');
      if (!host) return false;
      const groups = [[]];
      for (const n of nodes) {
        if (n.cls === 'MenuSeparator') groups.push([]);
        if (n.cls === 'MenuItemView') groups.at(-1).push(n);
      }
      const at = await bounds(groups[group][row]), from = await bounds(host);
      if (at.width < 50) return false;
      const spot = {x: at.x - from.x + 40, y: at.y - from.y + Math.round(at.height / 2)};
      for (const type of ['mousePressed', 'mouseReleased']) {
        await c.send('DOM.dispatchMouseEvent', {nodeId: host.id, event: {type, ...spot, button: 'left', wheelDirection: 'none'}});
      }
      return true;
    }), 4000);
    if (hit) return;
  }
  check(false, `the right-click menu opens for ${what}`);
}
const copyAddress = () => menuPick(60, 1, 1, 'Copy link address');

// ============================================================================
console.log('   Ctrl+Shift+C');
const CASES = [
  ['only extras: the ? goes too', '/a?utm_source=news&fbclid=IwAR3x', '/a', CLEAN],
  ['among real ones, in their order', '/a?b=2&utm_source=x&a=1&gclid=9&e=&b=3&f', '/a?b=2&a=1&e=&b=3&f', CLEAN],
  ['the same one twice, the encoding kept', '/a?utm_source=1&q=%20%c3%A9+x%26y&utm_source=2&msclkid', '/a?q=%20%c3%A9+x%26y', CLEAN],
  ['what is after the # kept', '/a?utm_medium=m&x=1#p?utm_source=z&fbclid=1', '/a?x=1#p?utm_source=z&fbclid=1', CLEAN],
  ['only extras and a #', '/a?utm_id=1#part', '/a#part', CLEAN],
  ['names that can be real', '/a?ref=1&si=2&source=3&id=4&utm=5&mkt_tok=6', '/a?ref=1&si=2&source=3&id=4&utm=5&mkt_tok=6', PLAIN],
  ['one inside another address', '/a?to=https://x.example/?utm_source=1', '/a?to=https://x.example/?utm_source=1', PLAIN],
  ['no query', '/plain', '/plain', PLAIN],
];
for (const [what, from, want, message] of CASES) {
  await go(from);
  await clear();
  await key('c', 67, 2 | 8);
  expect(what, await copied(), want, message);
}
await go(CASES[0][1]);
await key('c', 67, 2 | 8);
await sleep(500);
check(await page.eval('location.href') === SITE + CASES[0][1], 'the page keeps its own address');

console.log('   the sidebar\'s ⋯ > This page > Copy link');
await clear();
await sb.eval(`document.querySelector('#menu').click(), 1`);
await sleep(500);
await sb.eval(`(() => { const row = t => [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.querySelector('.ctx-label, span')?.textContent === t || b.textContent.startsWith(t));
    const p = row('This page'); p.dispatchEvent(new MouseEvent('mouseenter')); p.dispatchEvent(new PointerEvent('pointerenter')); p.click(); return 1; })()`);
await sleep(500);
await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith('Copy link'))?.click(), 1`);
expect('from there', await copied(), CASES[0][2], CLEAN);

console.log('   a page\'s right-click menu');
await go('/links', `${SITE}/to?id=7&utm_campaign=spring&fbclid=1#there`);
await clear();
await copyAddress();
expect('"Copy link address"', await copied(), '/to?id=7#there', CLEAN);
await go('/links', `${SITE}/to?id=7`);
await clear();
await copyAddress();
expect('with nothing to leave out', await copied(), '/to?id=7', PLAIN);

await go('/text?utm_source=1&x=2');
await page.eval(`getSelection().selectAllChildren(document.querySelector('#t')), 1`);
await clear();
await page.eval(`getSelection().selectAllChildren(document.querySelector('#t')), 1`);
await menuPick(325, 0, 1, 'Copy link to highlight');
const passage = await copied();
check((passage.got || '').startsWith(`${SITE}/text?x=2#:~:text=`) && /highlight/.test(passage.said || ''),
      `"Copy link to highlight" leaves them out too, with its own message (${passage.got}, "${passage.said}")`);

console.log('   selected text');
await clear();
await page.eval(`getSelection().selectAllChildren(document.querySelector('#t')), 1`);
await page.eval(`document.execCommand('copy')`);
expect('stays as it is', {got: await clip()}, '/text?utm_source=selected');

console.log('   the switch');
let s = await openSettingsWindow(PORT, {group: 'privacy'});
const row = await until(() => s.eval(`(() => { const r = document.querySelector('#copy-clean-links-row'); if (!r) return null;
    const card = r.closest('.card');
    return {on: document.querySelector('#copy-clean-links').getAttribute('aria-checked'), first: card.querySelector('.row') === r,
            head: card.previousElementSibling.textContent, next: r.nextElementSibling?.id,
            label: r.querySelector('.row-label').textContent, sub: r.querySelector('.row-sub').textContent}; })()`), 5000);
check(row?.on === 'true' && row.first && row.head === 'Tracking' && row.next === 'do-not-track-row' && row.label === 'Copy links without tracking' &&
      row.sub === 'Leaves out the parts that only say where you got a link, such as utm_source and fbclid.',
      `Settings > Privacy > Tracking starts with it, on by default (${JSON.stringify(row)})`);
await s.eval(`(() => { const i = document.querySelector('#search'); i.value = 'copy link'; i.dispatchEvent(new Event('input')); })(), 1`);
check(!!await until(() => s.eval(`document.querySelector('#copy-clean-links-row')?.checkVisibility() && !document.querySelector('#do-not-track-row')?.checkVisibility()`)),
      'the search finds it');
await s.eval(`(() => { const i = document.querySelector('#search'); i.value = ''; i.dispatchEvent(new Event('input')); })(), 1`);
await s.eval(`document.querySelector('#copy-clean-links').click(), 1`);
await until(() => s.eval(`document.querySelector('#copy-clean-links').getAttribute('aria-checked') === 'false'`));
await closeSettingsWindow(s);
await br.send('Target.activateTarget', {targetId: pageT.id});
await go(CASES[1][1], `${SITE}/to?id=7&utm_campaign=spring#there`);
await clear();
await key('c', 67, 2 | 8);
expect('off, a link is copied as it is', await copied(), CASES[1][1], PLAIN);
await clear();
await copyAddress();
expect('and "Copy link address"', await copied(), '/to?id=7&utm_campaign=spring#there', PLAIN);

await quitCleanly(child, LOG, check, '', () => br.send('Browser.close'));
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
