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
// After skipped updates (LOAF-558) the pages are every Release's since the
// one last run, worked out here from kNotes in the source: the card says
// "New since 0.4.50", an overview of the features by Release comes first,
// each feature's page names its Release, "And also" tags each line with its
// version. The menu's opening shows the same until the next update and ends
// on "Earlier Releases", every Release's features, Back keeping the list's
// place. A profile two Releases back gets just those two.
//
// What can be set (LOAF-670): every setting a note names is one Settings has,
// and shows as it is set there. The smaller changes' are on "Yours to
// choose", before "And also"; a new feature's switch is on its own page, and
// "Make a theme" opens the theme maker. A switch or a choice changed here is
// changed in Settings, one changed in Settings shows here once the card has
// the focus again, a locked one isn't offered, and a card walked through and
// closed changes nothing.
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
  // Its page is there before it draws, by seconds on a slow machine's first
  // start, and only then does Loafer record its version.
  if (!await until(() => sb.eval(`!!document.querySelector('#spaces .sp')`), 60000)) {
    check(false, `${label}: the sidebar is drawn`); process.exit(1);
  }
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
    const list = g.querySelector('.wn-list');
    return {guide: document.body.classList.contains('guide'), kind: g.dataset.whatsNew || '',
            title: g.querySelector('.qs-title')?.textContent || '', kicker: g.querySelector('.wn-kicker')?.textContent || '',
            dots: g.querySelectorAll('.qs-step').length, on: [...g.querySelectorAll('.qs-step')].findIndex(d => d.classList.contains('on')),
            next: g.querySelector('#wn-next')?.textContent || '', back: !!g.querySelector('#wn-back'),
            chromium: g.querySelector('#wn-chromium')?.textContent || '', items: g.querySelectorAll('.wn-item').length,
            versions: [...g.querySelectorAll('.wn-version')].map(e => e.textContent),
            rows: g.querySelectorAll('.wn-row').length, more: g.querySelectorAll('.wn-more').length,
            earlier: !!g.querySelector('#wn-earlier'),
            releases: [...g.querySelectorAll('.wn-release')].map(e => e.dataset.release),
            yours: g.querySelectorAll('.wn-yours').length, scroll: list ? list.scrollTop : -1}; })()`);
const click = (c, sel, i = 0) => c.eval(`(() => { const e = document.querySelectorAll('#guide ${sel}')[${i}];
    if (!e) return false; e.click(); return true; })()`);
// Next to the last page, each page's kicker on the way (LOAF-558: a
// feature's names its own Release).
async function walk(c) {
  let v = await page(c);
  const kickers = [v.kicker];
  for (let i = 0; i < 60 && v?.next === 'Next'; i++) {
    await click(c, '#wn-next');
    await sleep(120);
    v = await page(c);
    kickers.push(v.kicker);
  }
  return {last: v, kickers};
}

// The build's version, and its notes as the browser has them (kNotes, in the
// shape release-notes.py reads): what each seeded profile's pages must be.
// The version is what a first run records: loafer_version.txt is written by
// build.sh alone, and a Windows out dir's can be a build behind.
async function buildVersion() {
  const dir = profile('probe', null, null);
  await launch(dir, 'probe', ['--loafer-whats-new']);
  await quit('probe');
  return readLocalState(dir).loafer?.whats_new?.version || '';
}
const version = await buildVersion();
if (!version) { check(false, 'a first run records this build\'s version'); process.exit(1); }
const parseV = v => v.split(/[.+]/).filter(Boolean).map(Number);
// As the browser compares them: part by part, a shorter prefix first.
function cmpV(a, b) {
  const x = parseV(a), y = parseV(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (i >= x.length) return -1;
    if (i >= y.length) return 1;
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}
const NOTES = [...fs.readFileSync(new URL('../overrides/chrome/browser/ui/loafer/whats_new/whats_new.cc', import.meta.url), 'utf8')
    .matchAll(/\{\.release = "([^"]*)", \.kind = Kind::k(\w+)(.*?)\},\n/gs)]
    .map(m => ({release: m[1] || version, kind: m[2].toLowerCase(),
                title: m[3].match(/\.title = "((?:[^"\\]|\\.)*)"/)[1].replace(/\\"/g, '"'),
                setting: m[3].match(/\.setting = "([^"]*)"/)?.[1] || '',
                button: m[3].match(/\.button = "([^"]*)"/)?.[1] || ''}))
    .filter(n => cmpV(n.release, version) <= 0);
const uniq = a => [...new Set(a)];
// The update's pages from |seed|: the overview when its features came in
// more than one Release, a page per feature, what can be set, then the rest.
function expected(seed, inclusive = false) {
  const notes = NOTES.filter(n => (inclusive ? cmpV(n.release, seed) >= 0 : cmpV(n.release, seed) > 0));
  const fresh = notes.filter(n => n.kind === 'new');
  const rest = notes.length - fresh.length;
  const overview = uniq(fresh.map(n => n.release)).length > 1;
  const choices = uniq(notes.filter(n => n.kind !== 'new' && n.setting).map(n => n.setting));
  return {notes, fresh, rest, overview, choices, spans: uniq(notes.map(n => n.release)).length > 1,
          releases: uniq(notes.map(n => n.release)), pages: fresh.length + 1 + (overview ? 1 : 0) + (choices.length ? 1 : 0)};
}
const ALL_RELEASES = uniq(NOTES.map(n => n.release));
console.log(`  (version ${version}; ${NOTES.length} notes in ${ALL_RELEASES.length} Releases)`);

async function menuWhatsNew(sb) {
  await sb.eval(`document.querySelector('#menu').click(), 1`);
  await sleep(300);
  // In its Help side menu (LOAF-316).
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(e => e.textContent.trim() === 'Help')?.click(), 1`);
  await sleep(200);
  return sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx-side .ctx-item')]
      .find(e => e.textContent.trim() === "What's new"); if (!b) return false; b.click(); return true; })()`);
}

// ---------------------------------------------------------------------------
console.log('>> 1. after updates skipped since 0.4.50: the card, then the pages');
const updated = profile('updated', SPACES, OLD);
const e1 = expected('0.4.50');
let sb = await launch(updated, 'updated', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
let k = await until(async () => { const v = await card(sb); return v.shown ? v : null; });
// LOAF-558: notes from more than one Release name where they start.
check(!!k && k.title === 'Loafer updated' && k.sub === 'New since 0.4.50',
      `the sidebar shows the card, "New since 0.4.50" (${JSON.stringify(k)})`);
let ls = readLocalState(updated);
// Local State is written on a timer: read it again after the quit.
await sb.eval(`document.querySelector('#wn-card').click(), 1`);
let pc = await popup();
let p = pc && await until(async () => { const v = await page(pc); return v.guide && v.title ? v : null; });
check(!!p && p.dots === e1.pages, `clicked, What's new opens with every page since 0.4.50 (${p?.dots} of ${e1.pages})`);
check(!!p && e1.overview && p.kind === 'overview' && p.kicker === 'Since Loafer 0.4.50' &&
      p.rows === e1.fresh.length && p.more === (e1.rest ? 1 : 0),
      `first the overview, a row per new feature by Release (${p?.kind}, "${p?.kicker}", ${p?.rows} rows)`);
check(!(await card(sb)).shown, 'the card goes once opened');
// A row opens its feature's page; Back returns to the overview.
await click(pc, '.wn-row', e1.fresh.length - 1);
await sleep(150);
p = await page(pc);
const oldest = e1.fresh[e1.fresh.length - 1]?.release;
check(p.kind === 'feature' && p.on === e1.fresh.length && p.kicker === `New in ${oldest}`,
      `its last row opens the oldest feature's page, "New in ${oldest}" (page ${p.on + 1}, "${p.kicker}")`);
await click(pc, '#wn-back');
await sleep(150);
for (let i = 0; i < 60 && (await page(pc)).on > 0; i++) { await click(pc, '#wn-back'); await sleep(80); }
let {last, kickers} = await walk(pc);
const wantKickers = e1.fresh.map(n => `New in ${n.release}`);
check(JSON.stringify(kickers.slice(1, 1 + e1.fresh.length)) === JSON.stringify(wantKickers),
      `each feature's page names its own Release (${uniq(kickers.slice(1, 1 + e1.fresh.length)).join(', ')})`);
check(!!last && last.kind === 'also' && last.title === 'And also' && last.next === 'Got it' && !last.earlier,
      `the last page is "And also", with Got it, no "Earlier Releases" after an update (${JSON.stringify({kind: last?.kind, title: last?.title, earlier: last?.earlier})})`);
check(!!last && new RegExp(`^Chromium's latest security fixes \\(${MAJOR}\\.\\d+\\.\\d+\\.\\d+\\)\\.$`).test(last.chromium),
      `with Chromium's line, a newer patch of the same version (${last?.chromium})`);
check(!!last && last.items === e1.rest && last.versions.length === e1.rest &&
      last.versions.every(v => cmpV(v, '0.4.50') > 0 && cmpV(v, version) <= 0),
      `and what got better or was fixed, each with its version (${last?.items} notes, ${uniq(last?.versions || []).length} versions)`);
await click(pc, '#wn-next');
// The popup's page is kept for its next opening: closed, it's hidden.
check(!!await until(async () => (await pc.eval('document.visibilityState')) !== 'visible', 4000), 'Got it closes it');
pc?.close();

// ⋯ > Help > What's new: everything since the last update, kept until the
// next (LOAF-558), and on its last page "Earlier Releases".
check(await menuWhatsNew(sb) === true, '⋯ > Help has What\'s new');
pc = await popup();
// The popup's page is reused: wait for it to start again at its first page.
p = pc && await until(async () => { const v = await page(pc); return v.guide && v.on === 0 && v.kind !== 'also' ? v : null; });
check(!!p && p.kicker === 'Since Loafer 0.4.50' && p.dots === e1.pages,
      `and it opens everything since 0.4.50 too, at its first page (${p?.dots} pages, "${p?.kicker}")`);
await click(pc, '.qs-step', e1.pages - 1);
await sleep(150);
p = await page(pc);
check(p.kind === 'also' && p.earlier && p.next === 'Got it', `its last page has "Earlier Releases" (${p.kind}, ${p.earlier})`);
await click(pc, '#wn-earlier');
await sleep(150);
p = await page(pc);
check(p.kind === 'list' && p.title === 'All Releases' && JSON.stringify(p.releases) === JSON.stringify(ALL_RELEASES),
      `which lists every Release, newest first (${p.releases.length} of ${ALL_RELEASES.length})`);
check(p.yours === e1.releases.length && p.rows === NOTES.filter(n => n.kind === 'new').length,
      `"In your update" on the update's ${e1.releases.length}, a row per new feature (${p.yours}, ${p.rows} rows)`);
// A feature far down opens its Release's pages; Back keeps the list's place.
await pc.eval(`document.querySelector('#guide .wn-list').scrollTop = 200, 1`);
const allFresh = NOTES.filter(n => n.kind === 'new');
const deep = allFresh[allFresh.length - 1];
const deepAt = allFresh.filter(n => n.release === deep.release).length - 1;
await click(pc, '.wn-row', allFresh.length - 1);
await sleep(150);
p = await page(pc);
const deepPages = allFresh.filter(n => n.release === deep.release).length +
    (NOTES.some(n => n.release === deep.release && n.kind !== 'new') ? 1 : 0);
check(p.kind === 'feature' && p.kicker === `New in ${deep.release}` && p.on === deepAt && p.dots === deepPages && p.back,
      `its oldest feature opens ${deep.release}'s pages at it (page ${p.on + 1} of ${p.dots}, "${p.kicker}")`);
await click(pc, '#wn-back');
await sleep(150);
p = await page(pc);
check(p.kind === 'list' && p.scroll >= 150, `Back returns to the list where it was (scrolled ${p.scroll})`);
const restOnly = ALL_RELEASES.find(r => !allFresh.some(n => n.release === r));
const moreAt = ALL_RELEASES.filter(r => NOTES.some(n => n.release === r && n.kind !== 'new')).indexOf(restOnly ?? ALL_RELEASES[0]);
await click(pc, '.wn-more', moreAt);
await sleep(150);
p = await page(pc);
const want = restOnly ?? ALL_RELEASES[0];
check(p.kind === 'also' && p.kicker === `Loafer ${want}` && p.items === NOTES.filter(n => n.release === want && n.kind !== 'new').length &&
      p.versions.length === 0,
      `its smaller changes open ${want}'s list (${p.items} notes, "${p.kicker}")`);
await click(pc, '#wn-close');
pc?.close();
await sleep(500);

// Settings > About: the same.
const sw = await openSettingsWindow(PORT, {group: 'about'});
check(!!await sw.eval(`!!document.querySelector('#about-whats-new')`), 'Settings > About has What\'s new');
await sw.eval(`document.querySelector('#about-whats-new').click(), 1`);
pc = await popup();
// Reused again, and still on the list it was closed on -- the smaller
// changes' (also) above, or Earlier Releases' (list) -- until it starts over.
p = pc && await until(async () => { const v = await page(pc); return v.guide && v.on === 0 && v.kind !== 'list' && v.kind !== 'also' ? v : null; });
check(!!p && p.kicker === 'Since Loafer 0.4.50' && p.dots === e1.pages, `and it opens the same notes in the main window (${p?.dots} pages)`);
await click(pc, '#wn-close');
pc?.close();
await closeSettingsWindow(sw);
await quit('updated');
ls = readLocalState(updated);
check(ls.loafer?.whats_new?.version === version, `Local State now holds this version (${ls.loafer?.whats_new?.version})`);
check(ls.loafer?.whats_new?.from === '0.4.50', `and where the update came from (${ls.loafer?.whats_new?.from})`);
check((ls.loafer?.whats_new?.chromium || '').startsWith(`${MAJOR}.`) && ls.loafer?.whats_new?.chromium !== SEEDED,
      `and this Chromium (${ls.loafer?.whats_new?.chromium})`);
check(ls.toast?.non_milestone_update_toast_version === SEEDED,
      `Chromium's "Chrome was updated" toast never ran: its version stays as seeded (${ls.toast?.non_milestone_update_toast_version})`);

console.log('>> 1b. a profile from before What\'s new, no version recorded: the card');
{
  // A real profile on 0.5.0's first launch: spaces, no whats_new in
  // Local State. This minor version's notes, its .0 included -- "after
  // 0.5.0" showed nothing (2026-10-16).
  const v = parseV(version);
  const eb = expected(`${v[0]}.${v[1]}.0`, true);
  const before = profile('before', SPACES, {toast: {non_milestone_update_toast_version: SEEDED}});
  const bsb = await launch(before, 'before', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
  const bk = await until(async () => { const v = await card(bsb); return v.shown ? v : null; });
  // Where it came from is unknown: the card names this version.
  check(!!bk && bk.title === 'Loafer updated' && bk.sub === `See what's new in ${version}`,
        `a profile with no recorded version gets the card (${JSON.stringify(bk)})`);
  await bsb.eval(`document.querySelector('#wn-card').click(), 1`);
  const bpc = await popup();
  const bp = bpc && await until(async () => { const v = await page(bpc); return v.guide && v.title ? v : null; });
  // A minor version with New notes opens on its first feature's page (or
  // their overview), then "And also"; one with only Better and Fixed notes
  // -- 1.0.0, a MAJOR whose one note is Better -- is a single "What's new"
  // page listing them.
  const first = !bp ? '' : eb.overview ? 'overview' : eb.fresh.length ? 'feature' : eb.choices.length ? 'choices' : 'also';
  check(!!bp && bp.kind === first && bp.dots === eb.pages && bp.dots < e1.pages &&
        (first !== 'feature' || bp.kicker === `New in ${eb.fresh[0].release}`) &&
        (first !== 'also' || (bp.title === "What's new" && bp.items > 0 && bp.next === 'Got it')),
        `with this minor version's notes as pages, not every note since 0.4.50 (${bp?.dots} of ${eb.pages} pages, first "${bp?.title}", ${bp?.items} notes)`);
  await click(bpc, '#wn-close');
  bpc?.close();
  await quit('before');
}

console.log('>> 1c. one Release skipped: the update from two Releases back');
{
  // LOAF-558's case: the Release before last to this build.
  const back = ALL_RELEASES.filter(r => cmpV(r, version) < 0);
  const seed = back[1];
  if (!seed) {
    console.log('  (skipped: fewer than two Releases before this build)');
  } else {
    const ec = expected(seed);
    const skip = profile('skip', SPACES, {...OLD, loafer: {whats_new: {version: seed, chromium: SEEDED}}});
    const ssb = await launch(skip, 'skip', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
    const sk = await until(async () => { const v = await card(ssb); return v.shown ? v : null; });
    const sub = ec.spans ? `New since ${seed}` : `See what's new in ${version}`;
    check(!!sk && sk.sub === sub, `last run on ${seed}, the card says "${sub}" (${JSON.stringify(sk)})`);
    await ssb.eval(`document.querySelector('#wn-card').click(), 1`);
    const spc = await popup();
    const sp = spc && await until(async () => { const v = await page(spc); return v.guide && v.title ? v : null; });
    check(!!sp && sp.dots === ec.pages && (sp.kind === 'overview') === ec.overview,
          `its pages: ${ec.releases.join(' and ')}'s notes (${sp?.dots} of ${ec.pages}, first ${sp?.kind})`);
    const {last: sl, kickers: sks} = await walk(spc);
    check(JSON.stringify(sks.slice(ec.overview ? 1 : 0, (ec.overview ? 1 : 0) + ec.fresh.length)) ===
          JSON.stringify(ec.fresh.map(n => `New in ${n.release}`)),
          `each feature's page names its Release (${uniq(sks).join(', ')})`);
    check(!!sl && sl.kind === 'also' && sl.items === ec.rest &&
          (ec.spans ? sl.versions.length === ec.rest && sl.kicker === `Since Loafer ${seed}` : sl.versions.length === 0),
          `"And also" lists the rest${ec.spans ? ', each with its version' : ''} (${sl?.items} notes, "${sl?.kicker}")`);
    await click(spc, '#wn-close');
    spc?.close();
    await quit('skip');
    check(readLocalState(skip).loafer?.whats_new?.from === seed, `Local State keeps where it came from (${readLocalState(skip).loafer?.whats_new?.from})`);
  }
}

console.log('>> 1d. what can be set, set here');
{
  // One left out of Settings, or renamed, would only go missing here.
  const named = uniq(NOTES.map(n => n.setting).filter(s => s));
  const es = expected('0.8.66');
  // Off already: shown as it is, not as it starts.
  const set = profile('set', SPACES, {...OLD, loafer: {shell: {link_window: false}, whats_new: {version: '0.8.66', chromium: SEEDED}}});
  const ssb = await launch(set, 'set', ['--loafer-whats-new', '--loafer-whats-new-seconds=60']);
  await until(async () => (await card(ssb)).shown);
  // Not pointed at first, as a key opens it: Settings' page isn't there yet.
  await ssb.eval(`document.querySelector('#wn-card').click(), 1`);
  const c = await popup();
  const first = await until(async () => { const v = await page(c); return v.guide && v.title ? v : null; });
  await sleep(1500);
  check(first?.dots === es.pages && (await page(c)).dots === es.pages, `opened, it has all its pages at once (${first?.dots} of ${es.pages})`);
  const goTo = title => c.eval(`(() => { const n = document.querySelectorAll('#guide .qs-step').length;
      for (let i = 0; i < n; i++) {
        document.querySelectorAll('#guide .qs-step')[i].click();
        if (document.querySelector('#guide .qs-title').textContent === ${JSON.stringify(title)}) return i;
      } return -1; })()`);
  const rows = () => c.eval(`[...document.querySelectorAll('#guide .wn-setting')].map(r => {
      const sw = r.querySelector('.qs-switch');
      return {key: r.dataset.setting, label: r.querySelector('.qs-toggle-label').textContent,
              line: r.querySelector('.qs-toggle-note')?.textContent || '',
              value: sw ? sw.getAttribute('aria-checked') : r.querySelector('.qs-choice.on')?.textContent}; })`);
  const row = async key => (await rows()).find(r => r.key === key);
  const at = await goTo('Yours to choose');
  let shown = await rows();
  check(at === es.pages - 2 && JSON.stringify(shown.map(r => r.key)) === JSON.stringify(es.choices) && shown.every(r => r.label && r.line),
        `"Yours to choose", right before "And also", has every smaller change's setting (${shown.map(r => r.label).join(' | ')})`);
  check(shown.find(r => r.key === 'cancelled-certs-row')?.value === 'true' &&
        shown.find(r => r.key === 'top-buttons-row')?.value === 'Two lines',
        `each as it is set (${JSON.stringify(shown.map(r => r.value))})`);
  const found = new Map(shown.map(r => [r.key, r]));
  for (const n of es.fresh.filter(n => n.setting)) {
    await goTo(n.title);
    for (const r of await rows()) found.set(r.key, r);
  }
  check(named.every(k => found.has(k)), `every setting a note names is in Settings (${named.join(', ')})`);
  check(found.get('pref-linkWindow-row')?.value === 'false', `a new feature's page has its switch, off when it was off (${JSON.stringify(found.get('pref-linkWindow-row'))})`);
  // Walked through and closed: nothing of it changed.
  await goTo(es.fresh[0].title);
  await walk(c);
  await click(c, '#wn-close');
  await sleep(400);
  await menuWhatsNew(ssb);
  await until(async () => (await page(c)).on === 0);
  await goTo('Yours to choose');
  check(JSON.stringify(await rows()) === JSON.stringify(shown), 'walked through and closed, all of them are as they were');

  // Changed here, changed in Settings.
  await click(c, '.wn-setting[data-setting="cancelled-certs-row"] .qs-switch');
  check(!!await until(async () => (await row('cancelled-certs-row')).value === 'false'), 'its switch goes off');
  await click(c, '.wn-setting[data-setting="top-buttons-row"] .qs-choice', 1);
  check(!!await until(async () => (await row('top-buttons-row')).value === 'One line'), 'and "One line" is taken');
  const win = await openSettingsWindow(PORT, {group: 'privacy'});
  const inSettings = expression => until(() => win.eval(expression));
  check(!!await inSettings(`document.querySelector('#cancelled-certs')?.getAttribute('aria-checked') === 'false'`), 'Settings has the switch off');
  // And back, in Settings: the card takes it when it has the focus again.
  await win.eval(`document.querySelector('#cancelled-certs').click(), 1`);
  await win.eval(`[...document.querySelectorAll('.group')].find(g => g.dataset.group === 'look').click(), 1`);
  check(!!await inSettings(`document.querySelector('#top-buttons .on')?.textContent === 'One line'`), 'and one line');
  await sleep(300);
  await c.eval(`window.dispatchEvent(new Event('focus')), 1`);
  check(!!await until(async () => (await row('cancelled-certs-row')).value === 'true'), 'one changed in Settings shows on the card');
  await closeSettingsWindow(win);

  // Locked, as Settings draws an administrator's choice (that it does is
  // verify-managed-settings.mjs's): nothing to choose, so not on the card.
  const hidden = (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && t.url.endsWith('?index'));
  const hc = hidden && cdp(hidden.webSocketDebuggerUrl);
  await hc?.ready;
  const drawn = await hc?.eval(`(() => {
      const sw = document.querySelector('#cancelled-certs'), card = document.querySelector('#top-buttons-row')?.closest('.card');
      if (!sw || !card) return false;
      sw.disabled = true; card.classList.add('locked'); return true; })()`);
  await c.eval(`window.dispatchEvent(new Event('focus')), 1`);
  const left = await until(async () => { const r = await rows(); return r.length < es.choices.length ? r : null; });
  check(drawn === true && !!left?.length && !left.some(r => ['cancelled-certs-row', 'top-buttons-row'].includes(r.key)),
        `a locked one isn't offered (left: ${JSON.stringify(left?.map(r => r.label))})`);
  hc?.close();

  // "Make a theme": the theme maker, open.
  const maker = es.fresh.find(n => n.button);
  await goTo(maker.title);
  check(await click(c, '.wn-open') && await c.eval(`document.querySelector('#guide .wn-open').textContent`) === maker.button,
        `"${maker.title}" has the button "${maker.button}"`);
  const st = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && !t.url.includes('index')));
  const sc = st && cdp(st.webSocketDebuggerUrl);
  await sc?.ready;
  check(!!sc && !!await until(() => sc.eval(`!!document.querySelector('#theme-creator')`)), 'which opens the theme maker');
  sc?.close();
  c.close();
  await quit('set');
  const kept = readLocalState(set).loafer?.shell || {};
  check(kept.top_one_line === true && kept.link_window === false, `kept after closing Loafer (${JSON.stringify({top_one_line: kept.top_one_line, link_window: kept.link_window})})`);
}

console.log('>> 2. the next start: no card');
sb = await launch(updated, 'again', ['--loafer-whats-new']);
await sleep(1500);
check(!(await card(sb)).shown, 'none after the update was seen');
// Kept until the next update (LOAF-558): the menu still has all of it.
await menuWhatsNew(sb);
pc = await popup();
p = pc && await until(async () => { const v = await page(pc); return v.guide && v.title ? v : null; });
check(!!p && p.kicker === 'Since Loafer 0.4.50' && p.dots === e1.pages,
      `⋯ > What's new still shows everything since 0.4.50 (${p?.dots} pages, "${p?.kicker}")`);
await click(pc, '#wn-close');
pc?.close();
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
