#!/usr/bin/env node
// Platforms: linux win
// The command bar's inline completion -- the grey rest of an address after
// what's typed -- is drawn only while the field holds what was typed
// (LOAF-249). Arrowing onto a suggestion fills its address in; the old
// completion used to stay drawn after it ("app.plex.tv/desktop/#!/" +
// ".tv/desktop/#!/").
//
// An address is typed and opened twice, so the history offers it inline.
// Then: its first letters show the grey rest; ArrowDown fills the address
// in and no grey text is left; ArrowUp back, still none; the field
// cleared and the letters typed again, the grey rest is back.
//
// → or End with the caret at the end takes the grey rest; → with the caret
// mid-text takes nothing (LOAF-402).
//
//   node scripts/verify-inline-completion.mjs <chrome binary> <port>
//
// Uses <port> and <port>+1 (the page). Its own browser, on a throwaway
// profile.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-inline-'));
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Plexish</title><p>desktop');
}).listen(PAGE_PORT, '127.0.0.1');
const ADDRESS = `http://plexish.test:${PAGE_PORT}/desktop/#!/`;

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
const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await sleep(2000);
const pageT = await until(async () => (await targets()).find(t => t.type === 'page' && !(t.url || '').startsWith('chrome://')));
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;

let bar = null;
async function openBar() {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, nativeVirtualKeyCode: 76});
  }
  // The bar's page that is open now: a page found earlier can be one
  // Chromium preloaded and then replaced, which answers nothing.
  bar?.close();
  bar = await until(async () => {
    for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
      c.close();
    }
    return null;
  }, 8000);
  // Opened: the field holds the page's address. Typed into before that, the
  // bar wrote the address over it as it finished opening.
  const here = await page.eval('location.href');
  await until(async () => (await bar.eval(`document.getElementById('input').value`)) === here, 5000);
  await sleep(300);
}
// Typed as a person types: one character at a time, through DevTools'
// input, so each is a real input event. Synthetic events dispatched by a
// script, straight after the bar opened, had Blink's renderer abort on a
// Dev build's DCHECK -- more than 60 frames waiting for their presentation
// time (LOAF-403) -- which real typing never does.
async function type(text) {
  await bar.eval(`(() => { const i = document.getElementById('input'); i.focus();
      i.setSelectionRange(i.value.length, i.value.length); return 1; })()`);
  for (const ch of text) {
    await bar.send('Input.insertText', {text: ch});
    await sleep(40);
  }
  await sleep(900);
}
const keyDown = k => bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: ${JSON.stringify(k)}, bubbles: true})), 1`);
const state = () => bar.eval(`({value: document.getElementById('input').value, ghost: document.getElementById('ghost').textContent})`);

// The address typed and opened twice: the history now offers it inline.
for (let i = 0; i < 2; i++) {
  await openBar();
  await bar.eval(`document.getElementById('input').value = '', 1`);
  await type(ADDRESS);
  await keyDown('Enter');
  await until(async () => (await page.eval('location.href')) === ADDRESS, 8000);
  await sleep(800);
}
{
  const href = await page.eval('location.href');
  check(href === ADDRESS, `the address typed and opened (twice, for the history; the page on ${href})`);
}

await openBar();
await bar.eval(`document.getElementById('input').value = '', 1`);
await type('plexi');
let s = await until(async () => { const x = await state(); return x.ghost.length > 'plexi'.length ? x : null; }, 6000) || await state();
check(s.ghost.startsWith('plexi') && s.ghost.length > 5, `its first letters show the grey rest (${JSON.stringify(s)})`);
await keyDown('ArrowDown');
await sleep(400);
s = await state();
check(s.value !== 'plexi' && s.ghost === '', `ArrowDown fills a suggestion in, and no grey text is left behind it (${JSON.stringify(s)})`);
await keyDown('ArrowUp');
await sleep(400);
s = await state();
check(s.ghost === '' || s.ghost.startsWith(s.value), `ArrowUp back: no stale grey text after a different address (${JSON.stringify(s)})`);
await bar.eval(`document.getElementById('input').value = '', 1`);
await type('plexi');
s = await until(async () => { const x = await state(); return x.ghost.length > 5 ? x : null; }, 6000) || await state();
check(s.ghost.startsWith('plexi') && s.ghost.length > 5, `typed again, the grey rest is back (${JSON.stringify(s)})`);
// LOAF-402: → takes the grey rest, as Chrome's address bar does; End too;
// with the caret mid-text, → only moves it.
const caret = () => bar.eval(`(() => { const i = document.getElementById('input'); return i.selectionStart === i.value.length && i.selectionEnd === i.value.length; })()`);
const plexiAgain = async () => {
  await bar.eval(`document.getElementById('input').value = '', 1`);
  await type('plexi');
  return await until(async () => { const x = await state(); return x.ghost.length > 5 ? x : null; }, 6000) || await state();
};
{
  const full = s.ghost;
  await keyDown('ArrowRight');
  await sleep(400);
  const r = await state();
  check(r.value === full && r.ghost === '' && await caret(), `→ fills in the grey rest, the caret at its end (${JSON.stringify(r)} for ${full})`);
  const m = await plexiAgain();
  await bar.eval(`document.getElementById('input').setSelectionRange(2, 2), 1`);
  await keyDown('ArrowRight');
  await sleep(300);
  check((await state()).value === 'plexi', `with the caret mid-text, → takes nothing (${JSON.stringify(await state())})`);
  await bar.eval(`(() => { const i = document.getElementById('input'); i.setSelectionRange(i.value.length, i.value.length); return 1; })()`);
  await keyDown('End');
  await sleep(400);
  const e2 = await state();
  check(e2.value === m.ghost && e2.ghost === '', `End fills it in too (${JSON.stringify(e2)})`);
}
await keyDown('Escape');

await quitCleanly(child, log, check, 'inline completion', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} inline-completion check(s) failed` : '\nall inline-completion checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
