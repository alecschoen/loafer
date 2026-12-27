#!/usr/bin/env node
// Platforms: linux win
// A new install, started the way a person starts it (LOAF-572, LOAF-645): none
// of the flags every other check passes to keep Chromium's startup bars and
// bubbles away (--test-type, --no-first-run, --no-default-browser-check,
// --no-sandbox), which is how "Continue where you left off" and Chromium's
// question to be the default browser reached people unseen. Nor any flag
// Chromium warns about with a bar of its own (bad_flags_prompt.cc), so the
// network is kept away with a proxy that isn't there.
//
//   - no bar lies across the window, on the first start and on two more, with
//     no address and with one. Loafer is told another browser is the
//     default, when Chromium would ask, from the second start on.
//   - on Windows, whose Loafer in the VM isn't the default either, nor do
//     Chromium's bars to pin it and to open PDFs with it come (LOAF-651).
//     Chromium picks which it tries first at random, at each start.
//
//   node scripts/verify-first-launch.mjs <chrome binary> <port>
//
// Uses <port> to <port>+3. Its own browsers and profiles. Needs a sandbox a
// user may start (user namespaces); without it, skipped, saying so.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  return {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
const running = new Set(), folders = [];
process.on('exit', () => {
  for (const c of running) if (c.exitCode === null) c.kill('SIGKILL');
  for (const f of folders) try { fs.rmSync(f, {recursive: true, force: true}); } catch {}
});
process.on('SIGTERM', () => process.exit(1));

async function starts(port, address) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-first-launch-'));
  folders.push(tmp);
  // What Loafer asks whether it is the default browser: it says no.
  fs.mkdirSync(path.join(tmp, 'bin'));
  fs.writeFileSync(path.join(tmp, 'bin', 'xdg-settings'), '#!/bin/sh\necho no\n', {mode: 0o755});
  const how = address ? 'with an address' : 'with none';
  for (const which of ['the first start', 'the second', 'the third']) {
    const log = path.join(tmp, 'chrome.log'), out = fs.openSync(log, 'w');
    const child = spawn(BIN, [
      '--ozone-platform=headless', '--disable-gpu', '--disable-audio-output', '--password-store=basic', '--loafer-no-animations',
      `--user-data-dir=${path.join(tmp, 'p')}`, `--remote-debugging-port=${port}`, `--enable-ui-devtools=${port + 1}`,
      '--window-size=1400,900', '--ozone-override-screen-size=1920,1200', '--proxy-server=127.0.0.1:9', ...(address ? [address] : []),
    ], {stdio: ['ignore', out, out], env: {...process.env, PATH: `${path.join(tmp, 'bin')}:${process.env.PATH}`}});
    running.add(child);
    if (!await until(async () => child.exitCode !== null || (await fetch(`http://127.0.0.1:${port}/json/version`)).ok)
        || child.exitCode !== null) {
      if (/No usable sandbox/.test(fs.readFileSync(log, 'utf8'))) { console.log(`  skip ${which} ${how}: no sandbox a user may start here`); return; }
      check(false, `${which} ${how}: the browser came up`); return;
    }
    const br = cdp((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
    const ui = cdp(`ws://127.0.0.1:${port + 1}/0`); await ui.ready;
    const look = async () => {
      const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
      const got = {container: false, bars: []};
      const walk = n => {
        const a = n.attributes || [], i = a.indexOf('class'), cls = i >= 0 ? a[i + 1] : '';
        if (cls === 'InfoBarContainerView') { got.container = true; got.bars.push(...(n.children || []).map(k => { const b = k.attributes || [], j = b.indexOf('class'); return j >= 0 ? b[j + 1] : k.nodeName; }).filter(k => /InfoBar/.test(k))); }
        (n.children || []).forEach(walk);
      };
      if (doc) walk(doc);
      return got;
    };
    await until(async () => (await look()).container);
    // Time for one to come: it is there within a second when it does.
    let seen = await look();
    for (let i = 0; i < 12 && !seen.bars.length; i++) { await sleep(250); seen = await look(); }
    check(seen.container && !seen.bars.length, `${which} ${how}: no bar across the window (${seen.container ? seen.bars.join(', ') || 'none' : 'no window'})`);
    ui.close();
    await quitCleanly(child, log, check, `${which} ${how}`, () => br.send('Browser.close'));
    running.delete(child);
  }
}
await Promise.all([starts(+portArg, ''), starts(+portArg + 2, 'about:blank')]);
process.exit(failures ? 1 : 0);
