#!/usr/bin/env node
// Platforms: linux win
// The command bar's key pressed again (2026-10-20): Ctrl+T, or Ctrl+L, on a
// bar that is open closes it as Escape does -- fading out -- and never
// crashes the browser. Ctrl+T pressed twice in a row once did: the second
// press, a key the bar's page didn't take, went on to the window's
// shortcuts, which destroyed the bar's widget while views was still using it
// (FocusManager::RedirectAcceleratorToParentWidget).
//
//   - Ctrl+T opens the bar; Ctrl+T in the bar closes it (after its fade);
//   - Ctrl+T again during that fade breaks nothing, and the next opens it;
//   - Ctrl+T then Ctrl+T into the bar at once, three times over, while it
//     is still appearing: the browser lives;
//   - Ctrl+L the same; Escape still closes it.
// Slowed (--loafer-motion-scale=8), then with --loafer-no-animations.
//
//   node scripts/verify-bar-toggle.mjs <chrome binary> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-bar-toggle-'));
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false;
async function launch(extra, name) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(profile);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
    'data:text/html,<title>A page</title><p>A page',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
}
// On Windows the bar's page is hidden as its fade begins, not at its end:
// the bubble is a window of its own, which Windows' occlusion tracking
// counts as gone once it starts closing. What's on screen is the same --
// its last picture fades (looked at in the win11 VM's screenshots) -- but
// the page can't say it's fading.
let WINDOWS = false;
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 20000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(match, ms = 10000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
const alive = async () => !exited && await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok, () => false);
async function key(target, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
                                                 windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
const ctrlT = t => key(t, 't', 'KeyT', 84, 2);
const ctrlL = t => key(t, 'l', 'KeyL', 76, 2);
const escape = t => key(t, 'Escape', 'Escape', 27);
const isBar = t => (t.url || '').startsWith('chrome://loafer-commandbar');

async function run(label, extra, fadeMs) {
  console.log(`>> ${label}`);
  await launch(extra, label.replace(/\W+/g, '-'));
  const page = await attach(t => t.type === 'page' && (t.url || '').startsWith('data:'));
  if (!page) { check(false, 'found the page'); return; }
  await until(() => page.eval(`document.readyState === 'complete'`));
  // The bar on screen. A bar reopened while the last was on its way out can
  // be a new page (a new target): every bar page is looked at.
  let bar = null;
  const conns = new Map();
  const shown = async () => {
    for (const t of (await targets()).filter(isBar)) {
      if (!conns.has(t.id)) {
        const c = cdp(t.webSocketDebuggerUrl); await c.ready;
        conns.set(t.id, c);
      }
      const c = conns.get(t.id);
      if (await c.eval(`document.visibilityState === 'visible'`)) {
        bar = c;
        return true;
      }
    }
    return false;
  };
  // Open, and its page's script running (its field focused): on a first
  // opening the bubble shows a moment before that, and a key pressed in
  // that moment goes to the window's shortcuts instead.
  const open = async () => !!await until(async () => await shown() &&
      await bar.eval(`document.activeElement?.id === 'input'`), 6000);
  // And, on Windows, its fade over too: till then it has the focus.
  const closed = async () => !!await until(async () => !(await shown()), fadeMs + 4000) &&
      (!WINDOWS || (await sleep(fadeMs + 200), true));
  // A key, where the focus is. On Windows a real one, typed in the VM's
  // session (scripts/win/pointer.mjs): the bar is a window of its own, and
  // as it opens and closes the focus moves between it and the main one,
  // which a person's key follows (it goes to the window active when it
  // lands) but DevTools' doesn't -- one sent the page while the bar's
  // window goes can be dropped. Checked by hand: a real Ctrl+T after the bar
  // closes, slowed or not, opens it every time.
  const hit = async (press, target) => {
    if (!WINDOWS) return press(target);
    const {probe} = await import('./win/pointer.mjs');
    const keys = press === ctrlT ? '^t' : press === ctrlL ? '^l' : '{ESC}';
    await probe(`Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.SendKeys]::SendWait('${keys}'); Out-Json @{typed = $true}`);
  };
  // For the page, once it has the focus back.
  const onPage = async press => {
    if (!WINDOWS) await until(() => page.eval(`document.hasFocus()`), 3000);
    await hit(press, page);
  };

  for (const [name, press] of [['Ctrl+T', ctrlT], ['Ctrl+L', ctrlL]]) {
    await onPage(press);
    check(await open(), `${name} opens the bar`);
    await hit(press, bar);
    if (fadeMs > 0 && !WINDOWS) {
      await sleep(100);
      check(await shown(), `${name} pressed again: still on screen, fading out`);
    }
    check(await closed(), `${name} pressed again closes it`);
    check(await alive(), `${name} twice: the browser lives`);
  }

  await onPage(ctrlT);
  check(await open(), 'Ctrl+T opens it again');
  // Again during the fade, which still has the focus: it's closing already,
  // so it may stay closed or open again -- either, as long as nothing breaks
  // and the next press after does what it says.
  const fading = bar;
  await hit(ctrlT, fading);
  await sleep(40);
  await hit(ctrlT, fading);
  await sleep(fadeMs + 800);
  check(await alive(), 'Ctrl+T again during the fade: the browser lives');
  if (await shown()) {
    await hit(ctrlT, bar);
    check(await closed(), 'it had opened again, and Ctrl+T closes it');
  }
  await onPage(ctrlT);
  check(await open(), 'then Ctrl+T on the page opens it');

  await hit(escape, bar);
  check(await closed(), 'Escape closes it');

  // As fast as a person can: the second press lands while the bar is still
  // appearing, or on its way out.
  for (let i = 0; i < 3; i++) {
    await hit(ctrlT, page);
    const t = await until(async () => (await targets()).find(isBar), 3000);
    if (t) {
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      await hit(ctrlT, c);
      c.close();
    }
    await sleep(250);
  }
  await sleep(fadeMs + 800);
  check(await alive(), 'Ctrl+T, Ctrl+T at once, three times over: the browser lives');

  for (const c of conns.values()) c.close();
  page.close();
  if (await alive()) {
    const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    await br.ready;
    await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
  } else {
    await quitCleanly(child, LOG, check, label);
  }
}

// ×8: the fade lasts nearly a second, so looking for it in the middle of
// it holds under the suite's load too.
await run('slowed', ['--loafer-motion-scale=8'], 120 * 8);
await run('no animations', ['--loafer-no-animations'], 0);

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
