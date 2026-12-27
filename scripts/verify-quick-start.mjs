#!/usr/bin/env node
// The quick start (LOAF-181): a new profile's first window shows a card with
// thirteen steps, in the command bar's popup and the space's colours. Its first
// step picks the theme, the whole window wearing it at once (LOAF-597). The
// second makes the first space with the user -- name, colour, icon, or in a
// theme with looks of its own one of those -- and the window takes it as it's
// chosen. The third, "Moving in" (LOAF-527),
// makes Loafer the default browser -- a stand-in, --loafer-default-browser,
// so the machine's own is never touched -- and, with no other browser in
// its --loafer-import-root, offers the files to import; bringing things over
// itself is verify-quick-start-import.mjs's. Each step rings the part of the
// sidebar it's about and shows its keys as the user has them. Skip, Esc or
// the last step's "Start browsing" end it for good; ⋯ > Quick start brings it
// back. An existing profile never shows it by itself, nor does a browser
// driven by DevTools without --loafer-quick-start. The card's outline follows
// the colour chosen; and a new private window opens with the command bar,
// its outline in the window's black.
//
// Keep STEPS in step with quickstart.ts (the standing rule on LOAF-181): a
// step added, renamed or dropped fails this check until it's updated here.
//
// Also: the card is the same size on its first two steps; "Moving in" ends
// on "Import your Loafer"; Back and the dots; "Start browsing" turns the
// card into the command bar. The bar's page counts as visible before it has
// its colours, so the check waits for them on the page itself.
//
//   node scripts/verify-quick-start.mjs <chrome binary> <port>
//
// Uses <port> (DevTools). Its own browser, several launches, throwaway
// profiles.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {decodePng, rgb, hex} from './lib/png.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-quick-start-'));
const EMPTY_ROOT = path.join(TMP, 'no-browsers');
fs.mkdirSync(EMPTY_ROOT);

const STEPS = [
  'Welcome to Loafer',
  'Make your first space',
  'Moving in',
  'Pick your search',
  'Spaces keep things apart',
  'A command bar, not an address bar',
  'Keep what you come back to',
  'Two pages at once',
  'What\'s playing',
  'Out of the way',
  'Downloads and history',
  'Nothing goes to Google until you say',
  'Make it yours',
];

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- The browser ---------------------------------------------------------------
let child = null, current = '', dumpDir = '';
async function launch(tag, profile, extra = []) {
  dumpDir = fs.mkdtempSync(path.join(TMP, `dumps-${tag}-`));
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--disable-features=OptimizationHints,MediaRouter', '--disable-audio-output',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,820',
    '--ozone-override-screen-size=1920,1200', `--ozone-dump-file=${dumpDir}`,
    // "Moving in" (LOAF-527): a stand-in for the system's default browser,
    // and no other browser on "this computer".
    '--loafer-default-browser=no', `--loafer-import-root=${EMPTY_ROOT}`,
    ...extra,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    console.log(`  FAIL the browser never came up (${tag})`); process.exit(1);
  }
  await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
}
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
// The browser itself, over DevTools: its windows.
async function browserConn() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  return b;
}
async function attach(prefix) {
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith(prefix)), 15000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}
// Whether the bar's page is on screen as the guide.
const guideShown = bar => bar.eval(`document.visibilityState === 'visible' &&
    document.body.classList.contains('guide') && !!document.querySelector('.qs-title')`);
const title = bar => bar.eval(`document.querySelector('.qs-title')?.textContent`);
const click = (bar, sel) => bar.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
const prefs = profile => { try { return JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')); } catch { return {}; } };
const state = profile => prefs(profile)?.loafer?.quick_start?.state;
function frame() {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    try { const img = decodePng(fs.readFileSync(path.join(dumpDir, f))); if (img.width >= 1000) return img; } catch {}
  }
  return null;
}
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

// --- 1. A new profile ----------------------------------------------------------
console.log('>> 1. a new profile, with --loafer-quick-start');
const fresh = path.join(TMP, 'fresh');
await launch('fresh', fresh, ['--loafer-quick-start']);
let bar = await attach('chrome://loafer-commandbar');
check(bar && await until(() => guideShown(bar), 10000), 'its first window shows the quick start');
check(bar && await title(bar) === STEPS[0], `step 1 is "${STEPS[0]}"`);
const sidebar = await attach('chrome://loafer-sidebar');
const ring = () => sidebar.eval(`(() => { const r = document.querySelector('.qs-ring'); if (!r || r.hidden) return null;
    const b = r.getBoundingClientRect(); return {x: b.x, y: b.y, w: b.width, h: b.height}; })()`);
const box = sel => sidebar.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getBoundingClientRect().width > 0);
    if (!e) return null; const b = e.getBoundingClientRect(); return {x: b.x, y: b.y, w: b.width, h: b.height}; })()`);
const around = (r, b) => r && b && r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h - 1;
await sleep(500);
// The themes (LOAF-597): the six Loafer comes with, Loafer itself chosen, and
// a click puts one on the whole window at once. The card keeps its size.
const pick = () => bar.eval(`({names: [...document.querySelectorAll('.qs-theme-name')].map(e => e.textContent),
    on: [...document.querySelectorAll('.qs-theme[aria-checked="true"]')].map(e => e.dataset.theme),
    focused: document.activeElement?.id, card: [innerWidth, document.querySelector('.qs-card').getBoundingClientRect().height],
    drawn: new Set([...document.querySelectorAll('.qs-theme .theme-pic')].map(e => getComputedStyle(e).backgroundColor + getComputedStyle(e.querySelector('.pic-name')).fontFamily)).size})`);
const themes = await pick();
check(themes.names.join() === 'Loafer,Oxford,Slipper,Plimsoll,Clog,Brogue' && themes.on.join() === 'loafer' && themes.drawn === 6,
      `it offers the six themes, each drawn as it looks, Loafer chosen (${JSON.stringify(themes)})`);
check(!await ring(), 'and rings nothing');
const CARD = JSON.stringify(themes.card);
const worn = () => sidebar.eval(`({cls: document.documentElement.className, font: getComputedStyle(document.querySelector('.space-name')).fontFamily})`);
const inLoafer = await worn();
await bar.eval(`document.querySelector('#qs-theme-oxford').focus(), 1`);
await click(bar, '#qs-theme-oxford');
const oxford = await until(async () => { const w = await worn(); return w.cls.includes('wears-oxford') ? w : null; }, 4000);
await sleep(700);
const black = frame()?.px(4, 400);
check(oxford && oxford.font !== inLoafer.font && black && dist(black, rgb('#0b0b0c')) <= 3,
      `Oxford picked: the sidebar and the window wear it at once (${JSON.stringify(oxford)}, ${black && hex(black)})`);
const picked = await pick();
check(picked.on.join() === 'oxford' && picked.focused === 'qs-theme-oxford' && JSON.stringify(picked.card) === CARD,
      `its card lit and still the one with the focus, the guide's card as big as it was (${JSON.stringify(picked)})`);
await click(bar, '#qs-next');
await sleep(400);
const maker = () => bar.eval(`({title: document.querySelector('.qs-title')?.textContent, name: document.querySelector('#qs-name')?.value,
    looks: [...document.querySelectorAll('.qs-look-pill')].map(e => e.textContent + (e.classList.contains('on') ? '*' : '')),
    swatches: document.querySelectorAll('.qs-swatch').length, icons: document.querySelectorAll('.qs-icon-btn').length,
    preview: document.querySelector('.qs-space-preview')?.textContent, focused: document.activeElement?.id,
    height: document.querySelector('.qs-card').getBoundingClientRect().height})`);
let made = await maker();
check(made.looks.join() === 'Dark*,Gold' && !made.swatches && !made.icons && made.preview === 'H' && made.height === themes.card[1],
      `the first space, in Oxford: its two looks and no colours or icons, its letter beside them (${JSON.stringify(made)})`);
await click(bar, '#qs-look-oxford-gold');
await sleep(900);
const gold = frame()?.px(4, 400);
check(gold && dist(gold, rgb('#d8c194')) <= 12 && (await maker()).looks.join() === 'Dark,Gold*',
      `Gold picked: the window is gold (${gold && hex(gold)})`);
await click(bar, '#qs-back');
await sleep(300);
await click(bar, '#qs-theme-poster');
await until(async () => (await worn()).cls.includes('wears-poster'), 4000);
await click(bar, '#qs-next');
await sleep(400);
made = await maker();
check(made.looks.length > 1 && !made.swatches && made.height === themes.card[1],
      `the same in Clog, its own looks (${JSON.stringify(made)})`);
await click(bar, '#qs-back');
await sleep(300);
await click(bar, '#qs-theme-loafer');
const again = await until(async () => { const w = await worn(); return w.font === inLoafer.font ? w : null; }, 4000);
check(!!again, 'and Loafer again: all as it was');
await click(bar, '#qs-next');
await sleep(400);
made = await maker();
check(made.title === STEPS[1] && made.name === 'Home' && made.focused === 'qs-name' && made.swatches > 5 && made.icons > 5 && !made.looks.length,
      `step 2 is "${STEPS[1]}", its name, Home, ready to type over, with colours and icons (${JSON.stringify(made)})`);
check(around(await ring(), await box('#spaces')), 'the sidebar\'s space icons are ringed');

// The first space, made: a name, the third colour, the briefcase.
await bar.eval(`(() => { const n = document.querySelector('#qs-name'); n.value = 'Work';
    n.dispatchEvent(new Event('input')); return 1; })()`);
await click(bar, '.qs-swatch[data-color="#4fb286"]');
await click(bar, '.qs-icon-btn[data-icon="briefcase"]');
// Unused tabs: never archived to start (Alec, 2026-10-15), and chosen here.
check(await bar.eval(`document.querySelector('.qs-choice.on')?.textContent`) === 'Never',
      'it offers when unused tabs close, "Never" to start');
await click(bar, '.qs-choice[data-hours="24"]');
await sleep(1500);
check(await sidebar.eval(`document.querySelector('.space-name')?.textContent`) === 'Work',
      'the space is renamed as typed: the sidebar says Work');
let img = frame();
let margin = img && img.px(4, 400);
check(margin && dist(margin, rgb('#4fb286')) <= 3,
      `the window takes the chosen colour at once (margin ${margin ? hex(margin) : '?'}, chosen #4fb286)`);
// The card in the same colours, over the page: the space's colour.
img = frame();
const cardPx = img && img.px(760, 520);
check(cardPx && dist(cardPx, rgb('#4fb286')) <= 6,
      `the card is drawn in the space's colour over the page (${cardPx ? hex(cardPx) : '?'})`);

// The card's outline follows too: Chromium cached a bubble's outline by its
// shadow alone, and the guide kept the first space's blue (LOAF-181).
const over = (top, a, under) => under.map((v, i) => Math.round(top[i] * a + v * (1 - a)));
const edge = img && img.px(760, 226);
const wantEdge = over([255, 255, 255], 0.14, rgb('#4fb286'));
check(edge && dist(edge, wantEdge) <= 3,
      `the card's outline is the chosen space's too (${edge ? hex(edge) : '?'}, want ${hex(wantEdge)}; the first space's was #729df1)`);

// Every step, in order, with Next; the ring and the live keys on the way.
await bar.eval(`document.querySelector('#qs-name').focus(), 1`);
const seen = [STEPS[0], await title(bar)];
const chips = {};
for (let i = 2; i < STEPS.length; i++) {
  await click(bar, '#qs-next');
  await sleep(350);
  seen.push(await title(bar));
  chips[i] = await bar.eval(`[...document.querySelectorAll('.qs-key')].map(k => k.textContent)`);
  if (i === 2) {
    // Reached from step 2 with the focus still in the name field: the ring
    // moved on (it threw once, and the ring stayed on the space icons). This
    // step rings nothing.
    const r = await ring();
    check(!r || !around(r, await box('#spaces')), `step 3, reached from the name field, no longer rings the space icons (${JSON.stringify(r)})`);
    // "Moving in" (LOAF-527): the default browser's row, the stand-in not
    // the default yet; Make default makes it so, and the row says so.
    const row = () => bar.eval(`(() => { const r = document.querySelector('#qs-mi-default-row');
        return r && {state: r.dataset.state, title: r.querySelector('.qs-row-title')?.textContent,
                     button: document.querySelector('#qs-mi-default')?.textContent || ''}; })()`);
    const before = await until(async () => { const r = await row(); return r?.state ? r : null; });
    check(before?.state === 'not-default' && before.title === 'Open links in Loafer' && before.button === 'Make default',
          `step 3 offers to make Loafer the default browser (${JSON.stringify(before)})`);
    await click(bar, '#qs-mi-default');
    const after = await until(async () => { const r = await row(); return r?.state === 'default' ? r : null; });
    check(after?.title === 'Loafer opens your links' && !after.button,
          `Make default: the row says Loafer opens your links, no button (${JSON.stringify(after || await row())})`);
    // No other browser in the import root: the files any browser exports.
    const none = await until(() => bar.eval(`(() => { const n = document.querySelector('#qs-mi-none');
        return n && {text: n.querySelector('.qs-line')?.textContent,
                     rows: [...n.querySelectorAll('.qs-row-title')].map(e => e.textContent),
                     buttons: n.querySelectorAll('button').length}; })()`));
    check(/No other browser was found/.test(none?.text || '') && JSON.stringify(none?.rows) === '["Bookmarks","Passwords"]' &&
          none?.buttons === 2,
          `with no other browser, it offers a bookmarks and a passwords file (${JSON.stringify(none)})`);
    // Importing a Loafer moved here from Welcome, to the bottom of this step.
    check(await bar.eval(`document.querySelector('#qs-mi-loafer')?.textContent`) === 'Moving from another computer? Import your Loafer',
          '"Import your Loafer" is at the bottom of Moving in');
  }
  if (i === 3) {
    check(around(await ring(), await box('#urlchip')), 'step 4, the search, rings the search field at once');
    // The search (Alec, 2026-10-15): a new profile has none chosen; the
    // engines decided with Alec, in order, with their own icons, and Other…;
    // suggestions off behind a switch, saying what they send.
    const s = await bar.eval(`({engines: [...document.querySelectorAll('.qs-engine-name')].map(e => e.textContent),
        cards: [...document.querySelectorAll('.qs-engine:not(.qs-engine-other)')].map(e => ({
          key: e.dataset.engine, label: e.querySelector('.qs-privacy')?.textContent || '',
          line: e.querySelector('.qs-engine-desc')?.textContent || ''})),
        icons: [...document.querySelectorAll('.qs-engine-ic')].every(i => i.complete && i.naturalWidth > 0),
        on: document.querySelector('.qs-engine.on .qs-engine-name')?.textContent || '',
        suggest: document.querySelector('#qs-suggest')?.getAttribute('aria-checked'),
        note: document.querySelector('.qs-toggle-note')?.textContent || ''})`);
    const want = ['DuckDuckGo', 'Brave Search', 'Startpage', 'Qwant', 'Ecosia', 'Mojeek', 'Kagi', 'Google', 'Other…'];
    check(JSON.stringify(s.engines) === JSON.stringify(want), `step 4 offers the engines, in order (${s.engines.join(', ')})`);
    check(s.icons, 'each with its own icon, built in');
    // Cards that say what each does with a search (Alec, 2026-10-15).
    check(s.cards.length === 8 && s.cards.every(c => c.label && c.line.length > 20),
          `each card says how it treats searches (${s.cards.map(c => `${c.key}: ${c.label}`).join(', ')})`);
    check(s.cards.find(c => c.key === 'google')?.label === 'Tracks you', 'and Google\'s says it tracks you');
    check(s.on === '', `none is chosen to start (${s.on || 'none'})`);
    check(s.suggest === 'false' && /everything you type/.test(s.note),
          'suggestions are off, on a switch, and the note says they send everything typed');
    // An engine of one's own: refused without %s, taken with it.
    await click(bar, '.qs-engine[data-engine="other"]');
    await sleep(300);
    await bar.eval(`(() => { document.querySelector('#qs-custom-name').value = 'SearXNG';
        document.querySelector('#qs-custom-url').value = 'https://searx.example/search'; return 1; })()`);
    await click(bar, '#qs-custom-use');
    await sleep(500);
    check(/%s/.test(await bar.eval(`document.querySelector('#qs-custom-error')?.textContent`) || ''),
          'Other…: an address without %s is refused, saying why');
    await bar.eval(`document.querySelector('#qs-custom-url').value = 'https://searx.example/search?q=%s', 1`);
    await click(bar, '#qs-custom-use');
    await sleep(600);
    check(await bar.eval(`document.querySelector('.qs-engine[data-engine="other"] .qs-engine-name')?.textContent`) === 'SearXNG',
          'and with %s it is taken: Other… shows its name, chosen');
    // Startpage: not in this profile's list, added as it is picked.
    await click(bar, '.qs-engine[data-engine="startpage"]');
    await sleep(500);
    check(await bar.eval(`document.querySelector('.qs-engine.on')?.dataset.engine`) === 'startpage', 'Startpage chosen');
    await click(bar, '#qs-suggest');
    await sleep(300);
    check(await bar.eval(`document.querySelector('#qs-suggest').getAttribute('aria-checked')`) === 'true',
          'the switch turns suggestions on');
    check(around(await ring(), await box('#urlchip')), 'the search step rings the search field in the sidebar');
    // The search step's cards make it the tallest: lifted so it fits over
    // the page, Back and Next on screen (it ran off an 820 px window).
    const br = await browserConn();
    // A tab's window: top-chrome pages have none of their own.
    const winId = (await br.send('Browser.getWindowForTarget', {targetId: (await targets()).find(t => t.type === 'page').id})).result?.windowId;
    const win = (await br.send('Browser.getWindowBounds', {windowId: winId})).result?.bounds;
    const card = await bar.eval(`({top: screenY, bottom: screenY + innerHeight,
        next: (() => { const b = document.querySelector('#qs-next').getBoundingClientRect(); return screenY + b.bottom; })()})`);
    check(win && card.top >= win.top && card.next <= win.top + win.height - 8,
          `the search step fits in the window, Next on screen (card ${card.top}-${card.bottom}, Next's bottom ${card.next}, window ${win?.top}-${win ? win.top + win.height : '?'})`);
    br.close();
  }
  if (i === 5) {
    check(around(await ring(), await box('#urlchip')), 'the command bar\'s step rings the address in the sidebar');
    // The window resized: the card follows, still centred over the page
    // (LOAF-258) -- half the width added, and 30% of the height. On a step
    // short enough to hang at 30%; the search step is lifted to fit.
    const before = await bar.eval(`({x: screenX + innerWidth / 2, y: screenY})`);
    const br = await browserConn();
    // A tab's window: top-chrome pages have none of their own.
    const winId = (await br.send('Browser.getWindowForTarget', {targetId: (await targets()).find(t => t.type === 'page').id})).result?.windowId;
    await br.send('Browser.setWindowBounds', {windowId: winId, bounds: {width: 1400, height: 920}});
    await sleep(1200);
    const after = await bar.eval(`({x: screenX + innerWidth / 2, y: screenY})`);
    check(Math.abs((after.x - before.x) - 60) <= 3 && Math.abs((after.y - before.y) - 30) <= 4,
          `the window resized, the card stays centred over the page (moved ${after.x - before.x}, ${after.y - before.y}; want 60, 30)`);
    await br.send('Browser.setWindowBounds', {windowId: winId, bounds: {width: 1280, height: 820}});
    await sleep(800);
    br.close();
  }
  if (i === 8) {
    // Nothing plays: the player's step shows a sample strip, ringed.
    const demo = await sidebar.eval(`(() => { const d = document.querySelector('#players .qs-demo');
        return !!d && !document.querySelector('#players').hidden && d.getBoundingClientRect().height > 0; })()`);
    const [pr, pb] = [await ring(), await box('#players')];
    check(demo && around(pr, pb), `the player's step shows a sample player in the sidebar, ringed (demo ${demo}, ring ${JSON.stringify(pr)}, players ${JSON.stringify(pb)})`);
  }
  if (i === 9) {
    check(await sidebar.eval(`!document.querySelector('#players .qs-demo') && document.querySelector('#players').hidden`),
          'and the next step takes it away');
  }
}
check(JSON.stringify(seen) === JSON.stringify(STEPS),
      `the ${STEPS.length} steps, in order, match the list kept here (${seen.length}: ${seen.join(' / ')})`);
check((chips[5] || []).includes('Ctrl+L') && (chips[5] || []).includes('Ctrl+T'),
      `the command bar's step shows its keys as bound (${(chips[5] || []).join(', ')})`);
check((chips[12] || []).includes('Ctrl+,'), `the last step shows Settings' key (${(chips[12] || []).join(', ')})`);
check(!(Object.values(chips).flat()).includes('not set'), `no step shows a key "not set" on a fresh profile (${JSON.stringify(chips)})`);
// Back, and a dot.
await click(bar, '#qs-back');
await sleep(300);
check(await title(bar) === STEPS[11], 'Back goes a step back');
await click(bar, '.qs-step:nth-child(3)');
await sleep(300);
check(await title(bar) === STEPS[2], 'a dot goes to its step');
// The Settings window, on Privacy, from step 12 -- the guide stays.
await click(bar, '.qs-step:nth-child(12)');
await sleep(300);
await click(bar, '#qs-extra');
const settings = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings')), 8000);
check(!!settings, '"Open Privacy settings" opens the Settings window');
await sleep(800);
check(await guideShown(bar), 'and the guide stays open behind it');
// The end: Start browsing makes the card the command bar.
await click(bar, '.qs-step:nth-child(13)');
await sleep(300);
check(await bar.eval(`document.querySelector('#qs-next').textContent`) === 'Start browsing',
      `the last step's button is "Start browsing"`);
await click(bar, '#qs-next');
await sleep(800);
check(await bar.eval(`!document.body.classList.contains('guide') && document.activeElement?.id === 'input'`),
      'Start browsing turns the card into the command bar, its field focused');
check(await sidebar.eval(`!document.querySelector('.qs-ring') || document.querySelector('.qs-ring').hidden`),
      'and the ring is gone');
await quit();
check(state(fresh) === 2, `the profile has seen it (loafer.quick_start.state ${state(fresh)})`);
const space = (prefs(fresh)?.loafer?.spaces?.spaces || [])[0] || {};
check(prefs(fresh)?.search?.suggest_enabled === true,
      `the suggestions switched on in step 4 are saved (search.suggest_enabled ${prefs(fresh)?.search?.suggest_enabled})`);
check(/startpage/i.test(JSON.stringify(prefs(fresh)?.default_search_provider_data || {})),
      'and Startpage, added to the profile, is the default search engine');
check(prefs(fresh)?.loafer?.spaces_archive_hours === 24,
      `the archive time chosen in step 2 is saved (${prefs(fresh)?.loafer?.spaces_archive_hours})`);
check(space.name === 'Work' && space.color === '#4fb286' && space.emoji === 'icon:briefcase',
      `the first space is saved as made (${JSON.stringify({name: space.name, color: space.color, icon: space.emoji})})`);

// --- 2. The same profile again: never by itself; ⋯ > Quick start, and Esc -----
console.log('>> 2. the same profile again');
await launch('again', fresh, ['--loafer-quick-start']);
await sleep(2500);
bar = await attach('chrome://loafer-commandbar');
check(!bar || !await guideShown(bar), 'a profile that has seen it doesn\'t show it again');
const sb2 = await attach('chrome://loafer-sidebar');
await sb2.eval(`document.querySelector('#menu').click(), 1`);
await sleep(400);
// In its Help side menu (LOAF-316).
await sb2.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(e => e.textContent.trim() === 'Help')?.click(), 1`);
await sleep(200);
const opened = await sb2.eval(`(() => { const item = [...document.querySelectorAll('.ctx-side .ctx-item')]
    .find(e => e.textContent.trim() === 'Quick start'); if (!item) return false; item.click(); return true; })()`);
check(opened, '⋯ > Help has "Quick start"');
bar = bar || await attach('chrome://loafer-commandbar');
check(bar && await until(() => guideShown(bar), 6000), 'and it brings the guide back');
check(bar && await title(bar) === STEPS[0], 'at its first step');
// A real Esc, as the keyboard sends it: the page's own (LOAF-347), which the
// bar had closed before the guide saw it.
for (const type of ['rawKeyDown', 'keyUp']) {
  await bar.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
}
await sleep(800);
check(!await guideShown(bar), 'a real Esc ends it');

// A new private window opens with the command bar (Alec, 2026-10-15), in its
// black, its outline black's too -- not the last space's.
const before = new Set(fs.readdirSync(dumpDir));
for (const type of ['rawKeyDown', 'keyUp']) {
  await sb2.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'N', code: 'KeyN', windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
}
const privateBar = await until(async () => {
  for (const t of (await targets()).filter(x => (x.url || '').startsWith('chrome://loafer-commandbar'))) {
    const c = cdp(t.webSocketDebuggerUrl); await c.ready;
    // Visible from the moment its bubble exists, before it has taken the
    // window's colours: wait for those, set on the page itself.
    const v = await c.eval(`document.visibilityState === 'visible' && !document.body.classList.contains('guide') &&
        document.documentElement.style.getPropertyValue('--navy').trim()`);
    c.close();
    if (v) return v;
  }
  return null;
}, 8000);
check(!!privateBar, `a new private window opens with the command bar (${privateBar})`);
await sleep(1500);
const privateDump = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png') && !before.has(f))[0];
const pimg = privateDump && decodePng(fs.readFileSync(path.join(dumpDir, privateDump)));
const pmargin = pimg && pimg.px(4, 400);
const pedge = pimg && pimg.px(760, 226);
const pwant = pmargin && over([255, 255, 255], 0.14, pmargin);
check(privateBar && pmargin && dist(rgb(privateBar.slice(0, 7)), pmargin) <= 3,
      `the bar is the private window's colour (${privateBar}, window ${pmargin ? hex(pmargin) : '?'})`);
check(pedge && pwant && dist(pedge, pwant) <= 3,
      `its outline is the private window's (${pedge ? hex(pedge) : '?'}, want ${pwant ? hex(pwant) : '?'}, window ${pmargin ? hex(pmargin) : '?'})`);
await quit();
check(state(fresh) === 2, 'still seen');

// --- 3. Where it never shows by itself -----------------------------------------
console.log('>> 3. a new profile under DevTools, no --loafer-quick-start');
const plain = path.join(TMP, 'plain');
await launch('plain', plain);
await sleep(2500);
bar = (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
check(!bar, 'no quick start: the verifiers\' fresh profiles stay undisturbed');
await quit();
check(state(plain) === 1, `the profile is still to see it, outside DevTools (state ${state(plain)})`);

console.log('>> 4. a profile from before the guide');
const old = path.join(TMP, 'old');
fs.mkdirSync(path.join(old, 'Default'), {recursive: true});
fs.writeFileSync(path.join(old, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, favorites: [], next_id: 2,
  spaces: [{id: 1, name: 'Mine', emoji: '', color: '#a06cd5', text: 'auto', folders: [], pins: []}]}}}));
await launch('old', old, ['--loafer-quick-start']);
await sleep(2500);
bar = (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
check(!bar, 'an existing profile doesn\'t show it by itself, even with the switch');
await quit();
check(state(old) === 2, `it's marked seen, silently (state ${state(old)})`);

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
console.log(failures ? `\n${failures} quick-start check(s) failed` : '\nall quick-start checks passed');
process.exit(failures ? 1 : 0);
