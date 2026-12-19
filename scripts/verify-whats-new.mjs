#!/usr/bin/env node
// Platforms: linux win
// What's new (LOAF-279), and Chromium's own update toast gone (LOAF-280).
//
// A profile last run on an older Loafer and an older patch of Chromium, its
// Local State saying so: the first window's sidebar shows the card above the
// players ("Loafer updated", the version), for the time given
// (--loafer-whats-new-seconds); clicked, the notes open in the command bar's
// popup as pages -- one per new feature, then "And also" with Chromium's
// line -- Next through them and Got it closes it; Local State now holds this
// build's versions, and a restart shows no card. Left alone, the card goes
// by itself. ⋯ > Help > What's new and Settings > About open this version's notes
// any time. A new profile gets no card (the quick start is its welcome);
// without --loafer-whats-new, DevTools' browser gets none and records
// nothing. Chromium's "Chrome was updated" toast never runs: its Local State
// version stays as seeded.
//
//   node scripts/verify-whats-new.mjs <chrome binary> <port>
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-whats-new-'));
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

const SPACES = {loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
                                  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}};
// The binary's own Chromium major, so the seeded profile is "a newer patch
// of the same version": a hard-coded 155 read as a major upgrade once the
// build moved to 156.
const MAJOR = execFileSync(BIN, ['--version'], {encoding: 'utf8'}).match(/(\d+)\.\d+\.\d+\.\d+/)[1];
const SEEDED = `${MAJOR}.0.0.1`;
const OLD = {loafer: {whats_new: {version: '0.4.50', chromium: SEEDED}},
             toast: {non_milestone_update_toast_version: SEEDED}};

// A profile directory, with |prefs| and |localState| written before launch.
function profile(name, prefs, localState) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(path.join(dir, 'Default'), {recursive: true});
  if (prefs) fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify(prefs));
  if (localState) fs.writeFileSync(path.join(dir, 'Local State'), JSON.stringify(localState));
  return dir;
}
const readLocalState = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8')); } catch { return {}; } };

let child = null, log = '', br = null;
async function launch(dir, label, extra = []) {
  log = path.join(TMP, `${label}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${dir}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', '--ozone-override-screen-size=1920,1200', ...extra,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, `${label}: the browser came up`); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  if (!sbT) { check(false, `${label}: the sidebar`); process.exit(1); }
  const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
  await sleep(1500);
  return sb;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const quit = label => quitCleanly(child, log, check, `what's new (${label})`, () => br.send('Browser.close'));
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });
const card = sb => sb.eval(`(() => { const c = document.querySelector('#wn-card');
    return {shown: !c.hidden, title: c.querySelector('.wn-title').textContent, sub: c.querySelector('.wn-sub').textContent}; })()`);
async function popup() {
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-commandbar')));
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
const page = c => c.eval(`(() => { const g = document.querySelector('#guide');
    return {guide: document.body.classList.contains('guide'), kind: g.dataset.whatsNew || '',
            title: g.querySelector('.qs-title')?.textContent || '', kicker: g.querySelector('.wn-kicker')?.textContent || '',
            dots: g.querySelectorAll('.qs-step').length, next: g.querySelector('#wn-next')?.textContent || '',
            chromium: g.querySelector('#wn-chromium')?.textContent || '', items: g.querySelectorAll('.wn-item').length}; })()`);

// ---------------------------------------------------------------------------
console.log('>> 1. after an update: the card, then the pages');
const updated = profile('updated', SPACES, OLD);
let sb = await launch(updated, 'updated', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
let k = await until(async () => { const v = await card(sb); return v.shown ? v : null; });
// The version is the build's own (LOAF-418): a Release's "0.9.0", or a
// build after it "0.9.0+3", its built commits since -- the card names it as
// it is. The upgrade to 159.0.8154.112 was the first suite on a "+N" build.
check(!!k && k.title === 'Loafer updated' && /^See what's new in \d+\.\d+\.\d+(\+\d+)?$/.test(k.sub),
      `the sidebar shows the card (${JSON.stringify(k)})`);
const version = k?.sub.match(/in (\S+)$/)?.[1] || '';
let ls = readLocalState(updated);
// Local State is written on a timer: read it again after the quit.
await sb.eval(`document.querySelector('#wn-card').click(), 1`);
let pc = await popup();
let p = pc && await until(async () => { const v = await page(pc); return v.guide && v.title ? v : null; });
check(!!p && p.kicker === `What's new in Loafer ${version}`, `clicked, What's new opens in the popup (${JSON.stringify(p)})`);
check(!!p && p.kind === 'feature' && p.dots >= 2, `a page per new feature first (${p?.dots} pages)`);
// Every note since 0.4.50: 1b's, this minor version's alone, are fewer.
const allPages = p?.dots || 0;
check(!(await card(sb)).shown, 'the card goes once opened');
let last = p;
for (let i = 0; pc && i < 40 && last?.next === 'Next'; i++) {
  await pc.eval(`document.querySelector('#wn-next').click(), 1`);
  await sleep(150);
  last = await page(pc);
}
check(!!last && last.kind === 'also' && last.title === 'And also' && last.next === 'Got it',
      `the last page is "And also", with Got it (${JSON.stringify(last)})`);
check(!!last && new RegExp(`^Chromium's latest security fixes \\(${MAJOR}\\.\\d+\\.\\d+\\.\\d+\\)\\.$`).test(last.chromium),
      `with Chromium's line, a newer patch of the same version (${last?.chromium})`);
check(!!last && last.items > 0, `and what got better or was fixed (${last?.items} notes)`);
await pc?.eval(`document.querySelector('#wn-next').click(), 1`);
// The popup's page is kept for its next opening: closed, it's hidden.
check(!!await until(async () => (await pc.eval('document.visibilityState')) !== 'visible', 4000), 'Got it closes it');
pc?.close();

// ⋯ > Help > What's new: this version's notes, any time.
await sb.eval(`document.querySelector('#menu').click(), 1`);
await sleep(300);
// In its Help side menu (LOAF-316).
await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(e => e.textContent.trim() === 'Help')?.click(), 1`);
await sleep(200);
const item = await sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx-side .ctx-item')]
    .find(e => e.textContent.trim() === "What's new"); if (!b) return false; b.click(); return true; })()`);
check(item === true, '⋯ > Help has What\'s new');
pc = await popup();
// The popup's page is reused: wait for it to start again at its first page.
p = pc && await until(async () => { const v = await page(pc); return v.guide && v.kind === 'feature' ? v : null; });
check(!!p && p.kicker === `What's new in Loafer ${version}` && p.dots >= 2,
      `and it opens this version's notes, at their first page (${p?.title})`);
await pc?.eval(`document.querySelector('#wn-close').click(), 1`);
pc?.close();
await sleep(500);

// Settings > About: the same.
const sw = await openSettingsWindow(PORT, {group: 'about'});
check(!!await sw.eval(`!!document.querySelector('#about-whats-new')`), 'Settings > About has What\'s new');
await sw.eval(`document.querySelector('#about-whats-new').click(), 1`);
pc = await popup();
p = pc && await until(async () => { const v = await page(pc); return v.guide && v.kind === 'feature' ? v : null; });
check(!!p && p.kicker === `What's new in Loafer ${version}`, `and it opens the notes in the main window (${p?.title})`);
await pc?.eval(`document.querySelector('#wn-close').click(), 1`);
pc?.close();
await closeSettingsWindow(sw);
await quit('updated');
ls = readLocalState(updated);
check(ls.loafer?.whats_new?.version === version, `Local State now holds this version (${ls.loafer?.whats_new?.version})`);
check((ls.loafer?.whats_new?.chromium || '').startsWith(`${MAJOR}.`) && ls.loafer?.whats_new?.chromium !== SEEDED,
      `and this Chromium (${ls.loafer?.whats_new?.chromium})`);
check(ls.toast?.non_milestone_update_toast_version === SEEDED,
      `Chromium's "Chrome was updated" toast never ran: its version stays as seeded (${ls.toast?.non_milestone_update_toast_version})`);

console.log('>> 1b. a profile from before What\'s new, no version recorded: the card');
{
  // Alec's own profile on 0.5.0's first launch: spaces, no whats_new in
  // Local State. This minor version's notes, its .0 included -- "after
  // 0.5.0" showed nothing (2026-10-16).
  const before = profile('before', SPACES, {toast: {non_milestone_update_toast_version: SEEDED}});
  const bsb = await launch(before, 'before', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
  const bk = await until(async () => { const v = await card(bsb); return v.shown ? v : null; });
  check(!!bk && bk.title === 'Loafer updated', `a profile with no recorded version gets the card (${JSON.stringify(bk)})`);
  await bsb.eval(`document.querySelector('#wn-card').click(), 1`);
  const bpc = await popup();
  // A minor version with New notes opens on its first feature's page, then
  // "And also"; one with only Better and Fixed notes -- 1.0.0, a MAJOR whose
  // one note is Better -- is a single "What's new" page listing them. The
  // check waited for a feature page and failed on 1.0.0's Release.
  const bp = bpc && await until(async () => { const v = await page(bpc); return v.guide && v.title ? v : null; });
  const asPages = !!bp && bp.kicker === `What's new in Loafer ${version}` &&
      (bp.kind === 'feature' ? bp.dots >= 2
                             : bp.title === "What's new" && bp.dots === 1 && bp.items > 0 && bp.next === 'Got it');
  check(!!bk && asPages && bp.dots < allPages,
        `with this version's notes as pages, not every note since 0.4.50 (${bp?.dots} of ${allPages} pages, first "${bp?.title}", ${bp?.items} notes)`);
  await bpc?.eval(`document.querySelector('#wn-close').click(), 1`);
  bpc?.close();
  await quit('before');
}

console.log('>> 2. the next start: no card');
sb = await launch(updated, 'again', ['--loafer-whats-new']);
await sleep(1500);
check(!(await card(sb)).shown, 'none after the update was seen');
await quit('again');

console.log('>> 3. left alone, the card goes by itself');
const alone = profile('alone', SPACES, OLD);
sb = await launch(alone, 'alone', ['--loafer-whats-new', '--loafer-whats-new-seconds=4']);
check(!!await until(async () => (await card(sb)).shown), 'shown');
check(!!await until(async () => !(await card(sb)).shown, 8000), 'and gone after its time');
await quit('alone');

console.log('>> 4. a new profile, and DevTools without the switch: no card');
const fresh = profile('fresh', null, null);
sb = await launch(fresh, 'fresh', ['--loafer-whats-new']);
await sleep(1500);
check(!(await card(sb)).shown, 'a new profile gets none (the quick start is its welcome)');
await quit('fresh');
check(!!readLocalState(fresh).loafer?.whats_new?.version, 'but its version is recorded, for the next update');
const quiet = profile('quiet', SPACES, OLD);
sb = await launch(quiet, 'quiet');
await sleep(1500);
check(!(await card(sb)).shown, 'DevTools\' browser without --loafer-whats-new gets none');
await quit('quiet');
check(readLocalState(quiet).loafer?.whats_new?.version === '0.4.50', 'and records nothing');

console.log(failures ? `\n${failures} what's new check(s) failed` : '\nall what\'s new checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
