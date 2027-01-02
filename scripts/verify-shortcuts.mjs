#!/usr/bin/env node
// Platforms: linux win
// Settings > Shortcuts in groups (LOAF-405, the maintainer's pick B), in the
// Settings window:
//   - a heading and a card per group, in order: Loafer, Spaces, Tabs, Split
//     view, Windows, The page, Your data, Tools; each command under its own;
//     "Full page screenshot" and "Show or hide the toolbar", which have no
//     default key, listed with "—" beside LOAF-401's two; "Reader view"
//     with its F9 (LOAF-600);
//   - a chip per group on top: the first lit; one pressed brings its group's
//     heading up under the chips, which stay on screen, and lights; scrolled
//     back to the top, the first again;
//   - Space 1 to 9 folded into one row, "Alt+1 … Alt+9": closed, none of the
//     nine shows; opened, all nine; Space 3 rebound, the summary names it
//     while folded; reset, it doesn't;
//   - searching: the chips go; "space 4" opens the fold to Space 4 alone
//     under Spaces; "unload" shows Tabs' two and no other group.
//
//   node scripts/verify-shortcuts.mjs <chrome binary> <port>
//
// Its own browser, on a throwaway profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-shortcuts-'));
const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--disable-audio-output', '--password-store=basic', '--loafer-no-animations',
  `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`,
  // Headless's screen is 1x1 unless given one, and the Settings window
  // takes its size from the screen: without this its page is 1x1.
  '--ozone-override-screen-size=1920,1200',
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
await sleep(1500);
const br = await (async () => {
  const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0;
  return {send: (method, params = {}) => ws.send(JSON.stringify({id: ++id, method, params}))};
})();

const s = await openSettingsWindow(PORT, {group: 'shortcuts'});
await until(() => s.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
await sleep(500);

// The window laid out at its size: launched without a screen size its
// page is 1x1, every row a 1px column -- and the chips' checks below hold
// even then, as they place the heading by the chips' own height.
const size = await s.eval(`({w: innerWidth, h: innerHeight, chips: Math.round(document.querySelector('.sc-chips').getBoundingClientRect().height)})`);
check(size && size.w > 600 && size.h > 400 && size.chips < 60,
      `the window's page has its size, the chips on one row (${JSON.stringify(size)})`);

console.log('>> groups');
const layout = await s.eval(`[...document.querySelectorAll('#shortcuts .sc-group')].map(g => ({
    head: g.querySelector('.sub-heading').textContent,
    rows: [...g.querySelectorAll('.row')].map(r => r.querySelector('.row-label').textContent)}))`);
const heads = (layout || []).map(g => g.head);
check(JSON.stringify(heads) === JSON.stringify(['Loafer', 'Spaces', 'Tabs', 'Split view', 'Windows', 'The page', 'Your data', 'Tools']),
      `a heading per group, in order (${JSON.stringify(heads)})`);
const under = (name, head) => !!layout?.find(g => g.head === head)?.rows.includes(name);
for (const [name, head] of [['Command bar', 'Loafer'], ['Next space', 'Spaces'], ['Space 5', 'Spaces'],
                            ['Unload this space', 'Tabs'], ['Pin or unpin tab', 'Tabs'], ['Close split view', 'Split view'],
                            ['New private window', 'Windows'], ['Screenshot', 'The page'], ['Back', 'The page'],
                            ['History', 'Your data'], ['Settings', 'Tools']]) {
  check(under(name, head), `"${name}" is under ${head}`);
}
const keyOf = name => s.eval(`(() => { const r = [...document.querySelectorAll('#shortcuts .row')].find(r => r.querySelector('.row-label').textContent === ${JSON.stringify(name)});
    return r ? r.querySelector('.chord')?.textContent ?? null : null; })()`);
for (const name of ['Full page screenshot', 'Show or hide the toolbar', 'Unload other tabs']) {
  check(await keyOf(name) === '—', `"${name}" is listed, with no key`);
}
check(await keyOf('Reader view') === 'F9', `an F-key shows by its name (Reader view: ${await keyOf('Reader view')})`);

console.log('>> chips');
const chips = () => s.eval(`[...document.querySelectorAll('.sc-chips .sc-chip')].map(c => ({t: c.textContent, on: c.classList.contains('on')}))`);
let c = await chips();
check(c.length === 8 && c[0].on && c.filter(x => x.on).length === 1, `a chip per group, the first lit (${JSON.stringify(c)})`);
await s.eval(`document.querySelector('.sc-chip[data-group="data"]').click(), 1`);
await sleep(600);
const geo = await s.eval(`(() => { const ch = document.querySelector('.sc-chips').getBoundingClientRect();
    const sc = document.getElementById('scroll').getBoundingClientRect();
    const g = document.querySelector('.sc-group[data-group="data"]');
    const h = g.querySelector('.sub-heading').getBoundingClientRect();
    const prev = g.previousElementSibling.querySelector('.card').getBoundingClientRect();
    return {chipsTop: ch.top - sc.top, chipsBottom: ch.bottom, head: h.top, prevBottom: prev.bottom,
            scrolled: document.getElementById('scroll').scrollTop}; })()`);
check(geo && geo.scrolled > 0 && Math.abs(geo.chipsTop) <= 2 && geo.head >= geo.chipsBottom && geo.head - geo.chipsBottom < 40,
      `"Your data" pressed: its heading comes up just under the chips, which stay at the top (${JSON.stringify(geo)})`);
// 2026-10-29: a sliver of the card before it showed under the chips.
check(geo && geo.prevBottom <= geo.chipsBottom, `and nothing of the group before it shows below the chips (its card ends at ${geo?.prevBottom}, the chips at ${geo?.chipsBottom})`);
c = await chips();
check(c.find(x => x.t === 'Your data')?.on && c.filter(x => x.on).length === 1, 'and its chip is lit');
await s.eval(`(() => { const e = document.getElementById('scroll'); e.scrollTop = 0; e.dispatchEvent(new Event('scroll')); return 1; })()`);
await sleep(300);
c = await chips();
check(c[0]?.on && c.filter(x => x.on).length === 1, 'scrolled back to the top, "Loafer" is lit again');

console.log('>> Space 1 to 9');
const fold = () => s.eval(`(() => { const f = document.getElementById('shortcut-spaces');
    const shown = [...document.querySelectorAll('.sc-fold-rows .row')].filter(r => r.getClientRects().length).map(r => r.querySelector('.row-label').textContent);
    return {sub: f?.querySelector('.row-sub')?.textContent, open: f?.getAttribute('aria-expanded'), shown}; })()`);
let f = await fold();
check(f.open === 'false' && f.shown.length === 0 && f.sub === 'Alt+1 … Alt+9', `one row, closed, none of the nine shown (${JSON.stringify(f)})`);
await s.eval(`document.getElementById('shortcut-spaces').click(), 1`);
await sleep(300);
f = await fold();
check(f.open === 'true' && f.shown.length === 9 && f.shown[2] === 'Space 3', `opened: Space 1 to Space 9 (${JSON.stringify(f.shown)})`);
const s3 = await s.eval(`[...document.querySelectorAll('.sc-fold-rows .row')].find(r => r.querySelector('.row-label').textContent === 'Space 3').id`);
await s.eval(`document.querySelector('#${s3} .chord').focus(), document.querySelector('#${s3} .chord').click(), 1`);
await sleep(200);
for (const type of ['rawKeyDown', 'keyUp']) {
  await s.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 1, key: '3', code: 'Digit3', windowsVirtualKeyCode: 51, nativeVirtualKeyCode: 51});
}
await until(async () => (await keyOf('Space 3')) !== 'Alt+3' && (await keyOf('Space 3')) !== 'Press keys…');
await s.eval(`document.getElementById('shortcut-spaces').click(), 1`);
await sleep(300);
f = await fold();
check(f.open === 'false' && f.shown.length === 0 && /Space 3 on .*3/.test(f.sub || ''),
      `Space 3 rebound and folded again: the summary names it (${JSON.stringify(f.sub)})`);
await s.eval(`document.getElementById('shortcut-spaces').click(), 1`);
await sleep(200);
await s.eval(`document.querySelector('#${s3} .icon-btn').click(), 1`);
await until(async () => (await keyOf('Space 3')) === 'Alt+3');
f = await fold();
check(f.sub === 'Alt+1 … Alt+9', `reset, the summary is plain again (${JSON.stringify(f.sub)})`);
await s.eval(`document.getElementById('shortcut-spaces').click(), 1`);
await sleep(200);

console.log('>> search');
const searchFor = async q => {
  await s.eval(`(() => { const i = document.getElementById('search'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); return 1; })()`);
  await sleep(700);
  return s.eval(`(() => ({
    chips: !!document.querySelector('.sc-chips').getClientRects().length,
    groups: [...document.querySelectorAll('#shortcuts .sc-group')].filter(g => g.getClientRects().length).map(g => ({
      head: g.querySelector('.sub-heading').getClientRects().length ? g.querySelector('.sub-heading').textContent : '',
      rows: [...g.querySelectorAll('.row')].filter(r => r.getClientRects().length).map(r => r.querySelector('.row-label').textContent)}))}))()`);
};
let found = await searchFor('space 4');
const sp = found?.groups.find(g => g.head === 'Spaces');
check(found && !found.chips && found.groups.length === 1 && sp && sp.rows.includes('Space 4') &&
      !sp.rows.some(r => /^Space [1235-9]$/.test(r)),
      `"space 4": no chips, the fold opened to Space 4 alone, under Spaces (${JSON.stringify(found)})`);
found = await searchFor('unload');
check(found && found.groups.length === 1 && found.groups[0].head === 'Tabs' &&
      JSON.stringify(found.groups[0].rows) === JSON.stringify(['Unload other tabs', 'Unload this space']),
      `"unload": Tabs' two, under their heading, nothing else (${JSON.stringify(found)})`);
found = await searchFor('');
check(found && found.chips && found.groups.length === 8, 'search cleared: the chips and every group are back');

s.close();
await quitCleanly(child, log, check, 'shortcuts', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} shortcuts check(s) failed` : '\nall shortcuts checks passed');
if (failures) console.log(`(log kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
