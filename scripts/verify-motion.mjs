#!/usr/bin/env node
// Platforms: linux win
// Loafer's motion groundwork (LOAF-331): one set of timings, one helper
// (chrome://resources/js/loafer_motion.js), and the switches.
//
//   - under --loafer-no-animations (as the suite runs): the sidebar, the
//     command bar and site controls are html.no-motion, the timings scale to
//     0, and the helper resolves at once without animating;
//   - with no switch: the helper runs its keyframes over the length asked,
//     eased out, and the timings resolve to design.md's;
//   - --loafer-motion-scale=4: every length four times longer;
//   - --force-prefers-reduced-motion: an animation keeps only its opacity,
//     over the reduced 120 ms, and one with no fade is skipped.
//
//   node scripts/verify-motion.mjs <chrome binary> <port>
//
// Its own browser, four times.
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
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-motion-'));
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
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
}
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
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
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
async function closeBrowser(label) {
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
}
const sidebarPage = () => attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));

// Runs the helper on a probe element in the page and reports what it did:
// how long the call took to resolve, and the animation it started (its
// length, easing and the properties of its keyframes).
const PROBE = (keyframes, ms) => `(async () => {
  const m = await import('chrome://resources/js/loafer_motion.js');
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px';
  document.body.append(el);
  let started = null;
  const t0 = performance.now();
  const done = m.motion(el, ${JSON.stringify(keyframes)}, ${ms}, {onStart: a => { started = a; }});
  const info = started ? {
    duration: started.effect.getTiming().duration,
    easing: started.effect.getTiming().easing,
    props: [...new Set(started.effect.getKeyframes().flatMap(k => Object.keys(k).filter(p => !['offset', 'easing', 'composite', 'computedOffset'].includes(p))))].sort(),
  } : null;
  await done;
  el.remove();
  return {on: m.motionOn(), reduced: m.reducedMotion(), ms: Math.round(performance.now() - t0), animation: info};
})()`;
const SLIDE = [{opacity: 0, transform: 'translateX(-20px)'}, {opacity: 1, transform: 'none'}];
const MOVE = [{transform: 'translateX(-20px)'}, {transform: 'none'}];
// What loafer_motion.css's timings come to on an element that uses them.
const TIMING = token => `(() => {
  const el = document.createElement('div');
  el.style.transition = 'opacity var(${token})';
  document.body.append(el);
  const v = getComputedStyle(el).transitionDuration;
  el.remove();
  return v;
})()`;

// --- 1: --loafer-no-animations, as the suite runs ---------------------------------------
console.log('>> --loafer-no-animations');
await launch(['--loafer-no-animations'], 'off');
let sidebar = await sidebarPage();
await until(() => sidebar.eval(`!!document.querySelector('.newtab') && document.documentElement.style.getPropertyValue('--loafer-motion-scale') !== ''`));
// .newtab is in the HTML: wait for the page's module (and so loafer_motion.js)
// to have run, as the class shows.
check(!!await until(() => sidebar.eval(`document.documentElement.classList.contains('no-motion')`)), 'the sidebar is html.no-motion');
check(await sidebar.eval(TIMING('--loafer-motion')) === '0s', `its timings scale to 0 (${await sidebar.eval(TIMING('--loafer-motion'))})`);
let r = await sidebar.eval(PROBE(SLIDE, 2000));
check(r && !r.on && !r.animation && r.ms < 100, `the helper resolves at once, animating nothing (${JSON.stringify(r)})`);
await sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
const bar = await attach(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
check(!!bar && !!await until(() => bar.eval(`document.documentElement.classList.contains('no-motion')`)), 'the command bar is html.no-motion');
if (bar) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await bar.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  }
  bar.close();
}
await sidebar.eval(`document.querySelector('#site-controls').click(), 1`);
const sc = await attach(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
check(!!sc && !!await until(() => sc.eval(`document.documentElement.classList.contains('no-motion')`)), 'site controls are html.no-motion');
sc?.close();
sidebar.close();
await closeBrowser('no animations');

// --- 2: no switch -----------------------------------------------------------------
console.log('>> no switch');
await launch([], 'on');
sidebar = await sidebarPage();
await until(() => sidebar.eval(`!!document.querySelector('.newtab') && document.documentElement.style.getPropertyValue('--loafer-motion-scale') !== ''`));
check(!await sidebar.eval(`document.documentElement.classList.contains('no-motion')`), 'the sidebar isn\'t html.no-motion');
for (const [token, want] of [['--loafer-motion-fast', '0.15s'], ['--loafer-motion', '0.2s'], ['--loafer-motion-travel', '0.3s'], ['--loafer-motion-reduced', '0.12s']]) {
  const got = await sidebar.eval(TIMING(token));
  check(got === want, `${token} is ${want} (${got})`);
}
r = await sidebar.eval(PROBE(SLIDE, 200));
check(r?.on && r.animation?.duration === 200 && /cubic-bezier\(0?\.33, 1, 0?\.68, 1\)/.test(r.animation.easing) &&
      r.animation.props.join() === 'opacity,transform' && r.ms >= 150,
      `the helper runs the slide over 200 ms, eased out (${JSON.stringify(r)})`);
sidebar.close();
await closeBrowser('no switch');

// --- 3: --loafer-motion-scale=4 ------------------------------------------------------
console.log('>> --loafer-motion-scale=4');
await launch(['--loafer-motion-scale=4'], 'slow');
sidebar = await sidebarPage();
await until(() => sidebar.eval(`!!document.querySelector('.newtab') && document.documentElement.style.getPropertyValue('--loafer-motion-scale') !== ''`));
check(await sidebar.eval(TIMING('--loafer-motion')) === '0.8s', `--loafer-motion is 0.8s (${await sidebar.eval(TIMING('--loafer-motion'))})`);
r = await sidebar.eval(PROBE(SLIDE, 200));
check(r?.animation?.duration === 800 && r.ms >= 700, `the helper's 200 ms takes 800 (${JSON.stringify(r)})`);
sidebar.close();
await closeBrowser('scale 4');

// --- 4: reduced motion ------------------------------------------------------------
console.log('>> --force-prefers-reduced-motion');
await launch(['--force-prefers-reduced-motion'], 'reduced');
sidebar = await sidebarPage();
await until(() => sidebar.eval(`!!document.querySelector('.newtab') && document.documentElement.style.getPropertyValue('--loafer-motion-scale') !== ''`));
r = await sidebar.eval(PROBE(SLIDE, 300));
check(r?.reduced && r.animation?.duration === 120 && r.animation.props.join() === 'opacity',
      `a slide becomes a 120 ms fade, opacity only (${JSON.stringify(r)})`);
r = await sidebar.eval(PROBE(MOVE, 300));
check(r?.reduced && !r.animation && r.ms < 100, `a move with no fade is skipped (${JSON.stringify(r)})`);
sidebar.close();
await closeBrowser('reduced motion');

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
