#!/usr/bin/env node
// Platforms: linux win
// Each window keeps its own sidebar shown or hidden (LOAF-378). It was one
// setting for the whole browser, so hiding it in one window hid it in all.
// Here, two windows: the ▯ button in one hides that window's sidebar -- its
// page grows -- and leaves the other's as it was; the other's ▯ then hides
// its own. A new window opens as the sidebar was last left, and after a
// restart the window comes back that way too.
//
//   node scripts/verify-sidebar-per-window.mjs <chrome binary> <port>
//
// Its own browser, twice.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-per-window-'));
const profile = path.join(TMP, 'p'), log = path.join(TMP, 'log');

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
let child, exited;
const launch = url => {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
    ...(url ? [url] : []),
  ], {stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
};
process.on('exit', () => { if (!exited) child?.kill('SIGKILL'); });
const up = async () => {
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  const c = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await c.ready;
  return c;
};
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; };
// Each window's page, by its title, and its width.
const width = async title => {
  const t = (await targets()).find(x => x.type === 'page' && x.title === title);
  if (!t) return null;
  const c = await attach(t);
  try { return await c.eval('innerWidth'); } finally { c.close(); }
};
const sidebars = async () => Promise.all((await targets()).filter(x => (x.url || '').startsWith('chrome://loafer-sidebar')).map(attach));

console.log('>> the sidebar, shown or hidden, is each window\'s own');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
launch("data:text/html,<title>A</title>A");
let br = await up();
await sleep(1500);
await br.send('Target.createTarget', {url: 'data:text/html,<title>B</title>B', newWindow: true});
await until(async () => (await sidebars()).length >= 2 && await width('B'), 10000);
await sleep(1000);
const a0 = await width('A'), b0 = await width('B');
check(!!a0 && !!b0, `two windows, each with its sidebar (pages ${a0} and ${b0} wide)`);

// The first sidebar's ▯: one page grows, the other doesn't.
let sbs = await sidebars();
await sbs[0].eval(`document.querySelector('#toggle-sidebar').click(), 1`);
const grew = await until(async () => {
  const a = await width('A'), b = await width('B');
  return (a > a0 + 100) !== (b > b0 + 100) ? {a, b} : null;
}, 6000);
check(!!grew, `▯ in one window hides that window's sidebar alone (A ${a0}→${grew?.a}, B ${b0}→${grew?.b})`);
const firstWasA = grew && grew.a > a0 + 100;
await sleep(800);
const settled = {a: await width('A'), b: await width('B')};
check(firstWasA ? settled.b === b0 : settled.a === a0, `the other window's sidebar stays as it was (A ${settled.a}, B ${settled.b})`);

// The other window's ▯ hides its own.
await sbs[1].eval(`document.querySelector('#toggle-sidebar').click(), 1`);
const both = await until(async () => {
  const a = await width('A'), b = await width('B');
  return a > a0 + 100 && b > b0 + 100 ? {a, b} : null;
}, 6000);
check(!!both, `▯ in the other window hides its own (A ${both?.a}, B ${both?.b})`);
const hiddenWidth = both?.a;
sbs.forEach(s => s.close());

// A new window opens as the sidebar was last left: hidden.
const beforeC = new Set((await targets()).filter(x => (x.url || '').startsWith('chrome://loafer-sidebar')).map(x => x.id));
await br.send('Target.createTarget', {url: 'data:text/html,<title>C</title>C', newWindow: true});
const c = await until(() => width('C'), 8000);
check(!!c && Math.abs(c - hiddenWidth) < 20, `a new window opens as it was last left, hidden (${c}; hidden is ${hiddenWidth})`);

// Shown again in one window, then a restart: the window comes back shown.
// The window opened last, C, by its own sidebar's ▯: picked by its target,
// which is new since C opened. The first sidebar DevTools listed was any
// window's.
sbs = await sidebars();
const cSide = (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar') && !beforeC.has(x.id));
const cs = cSide ? await attach(cSide) : null;
// Once its page is set up -- its tab's row drawn: clicked sooner, on 157 the
// press was lost.
await until(() => cs?.eval(`document.readyState === 'complete' && document.querySelectorAll('.tab').length > 0`), 8000);
await cs?.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
const shownAgain = await until(async () => {
  const w = await width('C');
  return w && w < hiddenWidth - 100 ? w : null;
}, 8000);
check(!!shownAgain, `▯ in window C's sidebar shows it again (${shownAgain})`);
await sleep(500);
cs?.close();
sbs.forEach(s => s.close());
await quitCleanly(child, log, check, 'per window', () => br.send('Browser.close'));

console.log('>> after a restart');
launch();
br = await up();
await sleep(2500);
const page = (await targets()).find(x => x.type === 'page' && ['A', 'B', 'C'].includes(x.title));
const w = page ? await width(page.title) : null;
check(!!w && w < hiddenWidth - 100, `the window comes back as the sidebar was last left, shown (page ${w}; hidden was ${hiddenWidth})`);
await quitCleanly(child, log, check, 'per window, restarted', () => br.send('Browser.close'));
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} per-window check(s) failed` : '\nall per-window checks passed');
process.exit(failures ? 1 : 0);
