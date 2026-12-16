#!/usr/bin/env node
// Watch: LOAF-177
//
// A Chromium compositor DCHECK that Loafer re-tests on every Chromium upgrade
// until upstream fixes it (Alec, 2026-10-10). Dev builds only: Release
// doesn't check DCHECKs, so there it never fires.
//
// The bug: a renderer shown and resized from a split half to the full card
// in the same moment, while CSS opacity animations churn, aborts with
// "Attempting to animate opacity on non existent effect node"
// (cc/trees/property_tree.cc). Each round opens a page, splits it with a
// second one (Alt+Shift+N, a URL), opens a single tab and switches between
// the split and it three times, then closes them all. On 154 it crashed the
// single tab in about 1 round in 13; 60 rounds miss it about 1% of the time.
//
//   node scripts/watch/split-opacity-dcheck.mjs <Dev chrome binary> <port> [rounds]
//
// Its last line starts "WATCH LOAF-177:" and says what it found. Exit 0: not
// seen; 1: still there; 2: couldn't run. Uses <port>, <port>+1 (the pages)
// and its own browser, headless, on a throwaway profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [BIN, portArg, roundsArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, ROUNDS = +(roundsArg || 60);
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-watch-177-'));
const report = (code, what) => {
  console.log(`WATCH LOAF-177: ${what}`);
  fs.rmSync(TMP, {recursive: true, force: true});
  process.exit(code);
};
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

// A page in the shape of the board it was first seen on: cards fading in and
// out, some on their own layer, and every 16 ms one hidden, moved, refaded
// or a toast added and taken away mid-fade.
const PAGE = name => `<!doctype html><title>${name}</title><style>
body{font:14px sans-serif;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;padding:8px}
.c{height:70px;background:#ddd;border-radius:6px;animation:f 1.3s infinite alternate}
.c:nth-child(3n){will-change:opacity;animation-duration:.7s}
.c:nth-child(5n){transition:opacity .4s}
@keyframes f{from{opacity:.2}to{opacity:1}}
.t{position:fixed;bottom:10px;right:10px;padding:8px;background:#333;color:#fff;animation:in .5s}
@keyframes in{from{opacity:0}to{opacity:1}}
.s{width:30px;height:30px;border-radius:50%;background:#58f;animation:f .3s infinite alternate}
</style><body><script>
for (let i = 0; i < 60; i++) { const d = document.createElement('div'); d.className = 'c'; d.textContent = i; document.body.append(d); }
const s = document.createElement('div'); s.className = 's'; document.body.append(s);
setInterval(() => {
  const cs = document.querySelectorAll('.c');
  const c = cs[Math.floor(Math.random() * cs.length)];
  const r = Math.random();
  if (r < .25) c.style.display = c.style.display ? '' : 'none';
  else if (r < .5) c.style.opacity = Math.random();
  else if (r < .7) { c.remove(); document.body.prepend(c); }
  else if (r < .85) c.animate([{opacity: 0}, {opacity: 1}], {duration: 300});
  else { const t = document.createElement('div'); t.className = 't'; t.textContent = 'saved'; document.body.append(t); setTimeout(() => t.remove(), 200 + Math.random() * 400); }
  s.style.visibility = Math.random() < .5 ? 'hidden' : '';
}, 16);
</script>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(PAGE(req.url.slice(1) || 'root'));
}).listen(PAGE_PORT, '127.0.0.1');

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) for (const l of listeners) l(m);
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const c = {ready, on: f => listeners.push(f), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--disable-audio-output', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(2));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  report(2, `couldn't run: the browser never came up (${BIN})`);
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
let crashes = 0;
await br.send('Target.setDiscoverTargets', {discover: true});
br.on(m => { if (m.method === 'Target.targetCrashed') crashes++; });
await sleep(2000);

async function key(page, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
async function open(name) {
  await br.send('Target.createTarget', {url: `${SITE}/${name}`});
  const t = await until(async () => (await targets()).find(t => t.url === `${SITE}/${name}`));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.id = t.id;
  return c;
}
// Alt+Shift+N on |page|, then |url| in the command bar: the two as a split.
let bar = null;
async function splitWith(page, url) {
  await key(page, 'N', 'KeyN', 78, 1 | 8);
  if (!bar) {
    const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
    if (!t) return false;
    bar = cdp(t.webSocketDebuggerUrl); await bar.ready;
  }
  if (!await until(() => bar.eval(`document.visibilityState === 'visible'`))) return false;
  await sleep(700);
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(url)};
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(300);
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
  return !!await until(async () => (await targets()).some(t => t.url === url), 5000);
}

let splits = 0, round = 0;
for (round = 1; round <= ROUNDS && !exited; round++) {
  const a = await open(`a${round}`);
  if (!a) break;
  await sleep(400);
  if (await splitWith(a, `${SITE}/b${round}`)) splits++;
  await sleep(800);
  const o = await open(`o${round}`);
  if (!o) break;
  for (let i = 0; i < 3; i++) {
    await br.send('Target.activateTarget', {targetId: a.id}); await sleep(250);
    await br.send('Target.activateTarget', {targetId: o.id}); await sleep(250);
  }
  for (const t of (await targets()).filter(t => t.type === 'page' && t.url.startsWith(SITE))) {
    await br.send('Target.closeTarget', {targetId: t.id});
  }
  a.close(); o.close();
  await sleep(400);
}
const rounds = round - 1;
const log = fs.readFileSync(LOG, 'utf8');
const dchecks = (log.match(/non existent effect node/g) || []).length;
await br.send('Browser.close');
await until(() => exited, 10000);
server.close();
if (rounds < ROUNDS || splits < rounds * 0.9) {
  report(2, `couldn't run: ${rounds} of ${ROUNDS} rounds, ${splits} splits made`);
}
if (dchecks || crashes) {
  report(1, `still there: ${dchecks} DCHECK(s), ${crashes} renderer crash(es) in ${rounds} rounds`);
}
report(0, `not seen in ${rounds} rounds (likely fixed upstream; a miss at 154's rate is about 1%)`);
