#!/usr/bin/env node
// Platforms: linux win
// The favourites changing with the profile (LOAF-420). With "Each its own"
// favourites (LOAF-380), a space switch to another profile brings that
// profile's list; it used to swap in one frame. The maintainer's pick, "keep what's
// shared": a site both lists have glides from its old place to its new one,
// the others fade out and in. Home and Lab are on the default profile, Work
// on its own; GitHub is in both lists, fourth in one and second in the other.
//
//   - Home -> Lab (one profile): no favourite animates, the list unchanged.
//   - Lab -> Work: GitHub glides (a transform), Outlook, Teams and Jira fade
//     in, Gmail, YouTube and Plex fade out; Work's list in its order after.
//   - Work -> Home: the same the other way.
//   - Under --loafer-no-animations: nothing animates, the lists still swap.
// Slowed with --loafer-motion-scale=8, the favourites' animations sampled in
// the page every 30 ms.
//
//   node scripts/verify-fav-swap.mjs <chrome binary> <port>
//
// Its own browser, twice, on a throwaway profile.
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
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res);
               setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

const fav = (host, title) => ({url: `https://${host}/`, title});
const PERSONAL = [fav('mail.example', 'Gmail'), fav('video.example', 'YouTube'), fav('plex.example', 'Plex'), fav('git.example', 'GitHub')];
const WORK = [fav('outlook.example', 'Outlook'), fav('git.example', 'GitHub'), fav('teams.example', 'Teams'), fav('jira.example', 'Jira')];
const urls = l => l.map(f => f.url);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-fav-swap-'));

async function run(label, extra) {
  const profile = path.join(TMP, label);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 4, next_profile_id: 2,
    profiles: [{id: 1, name: 'Work', color: '#5b8def'}],
    separate_favorites: true, favorites: PERSONAL, favorites_by_profile: {'1': WORK},
    spaces: [
      {id: 1, name: 'Home', emoji: '', color: '#4fb286', text: 'auto', folders: [], pins: []},
      {id: 2, name: 'Lab', emoji: '', color: '#a06cd5', text: 'auto', folders: [], pins: []},
      {id: 3, name: 'Work', emoji: '', color: '#1e2b4a', text: 'auto', folders: [], pins: [], profile: 1},
    ]}}}));
  const logPath = path.join(TMP, `${label}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
  ], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
  const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
  const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
  const shown = () => sb.eval(`[...document.querySelectorAll('#favs .fav[data-key]')].map(t => t.dataset.key)`);
  await until(async () => JSON.stringify(await shown()) === JSON.stringify(urls(PERSONAL)), 10000);
  // Every 30 ms: each favourite's running animations, as what they move.
  await sb.eval(`(() => {
    window.__seen = {};
    setInterval(() => {
      for (const t of document.querySelectorAll('#favs .fav[data-key]')) {
        for (const a of t.getAnimations()) {
          const kinds = new Set(a.effect.getKeyframes().flatMap(k => Object.keys(k).filter(p => ['opacity', 'transform'].includes(p))));
          const s = (window.__seen[t.dataset.key] ??= []);
          for (const k of kinds) if (!s.includes(k)) s.push(k);
        }
      }
    }, 30);
    return 1; })()`);
  const go = async (id, list) => {
    await sb.eval(`window.__seen = {}, document.querySelector('.sp[data-space="${id}"]').click(), 1`);
    const landed = await until(async () => JSON.stringify(await shown()) === JSON.stringify(urls(list)), 10000);
    await sleep(extra.includes('--loafer-no-animations') ? 400 : 4500);  // the slowed animations run out
    return {landed, seen: await sb.eval('window.__seen')};
  };
  return {sb, child, logPath, go, shown};
}

console.log('slowed, animations on');
{
  const b = await run('on', ['--loafer-motion-scale=8']);
  let r = await b.go(2, PERSONAL);
  check(r.landed && Object.keys(r.seen).length === 0,
        `Home -> Lab, one profile: the favourites stay still (${JSON.stringify(r.seen)})`);
  r = await b.go(3, WORK);
  const gh = 'https://git.example/';
  check(r.landed && r.seen[gh]?.includes('transform') && !r.seen[gh]?.includes('opacity'),
        `Lab -> Work: GitHub, in both lists, glides to its new place (${JSON.stringify(r.seen[gh])})`);
  const fadedIn = urls(WORK).filter(u => u !== gh).every(u => r.seen[u]?.includes('opacity'));
  check(r.landed && fadedIn, `and Outlook, Teams and Jira fade in, Work's list in its order (${JSON.stringify(r.seen)})`);
  r = await b.go(1, PERSONAL);
  check(r.landed && r.seen[gh]?.includes('transform') &&
          urls(PERSONAL).filter(u => u !== gh).every(u => r.seen[u]?.includes('opacity')),
        `Work -> Home: the same the other way (${JSON.stringify(r.seen)})`);
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  b.sb.close();
  await quitCleanly(b.child, b.logPath, check, 'fav swap (animations on)', () => br.send('Browser.close'));
}
console.log('under --loafer-no-animations');
{
  const b = await run('off', ['--loafer-no-animations']);
  const r = await b.go(3, WORK);
  check(r.landed && Object.keys(r.seen).length === 0, `Home -> Work: Work's list at once, nothing animating (${JSON.stringify(r.seen)})`);
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  b.sb.close();
  await quitCleanly(b.child, b.logPath, check, 'fav swap (animations off)', () => br.send('Browser.close'));
}
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} fav swap check(s) failed` : '\nall fav swap checks passed');
process.exit(failures ? 1 : 0);
