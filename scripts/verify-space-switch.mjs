#!/usr/bin/env node
// Platforms: linux win
// Switching space puts that space on screen (LOAF-68): its most recently
// used tab, or the empty window if it has none. Spaces used to be only a
// filter on the sidebar's list, so the previous space's page stayed showing
// under the new space's name.
//
// And the tab-switching keys stay within the space, in the sidebar's order
// (LOAF-70): Ctrl+Tab and Ctrl+PgDn forward, Ctrl+Shift+Tab and Ctrl+PgUp
// back, both wrapping; Ctrl+1..8 the Nth tab as the sidebar lists it, open
// pins first; Ctrl+9 the last. Chromium's own walked the whole strip, into
// other spaces' tabs and the empty window's placeholder.
//
//   node scripts/verify-space-switch.mjs <devtools-port> <origin>
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, origin] = process.argv.slice(2);
if (!port || !origin) { console.error('usage: verify-space-switch.mjs <port> <origin>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await sleep(200); }
  return false;
}
const pages = async () => (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === 'page');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, 'sidebar present'); process.exit(1); }
const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await sleep(2000);

// Which page is on screen: the visible one. Background tabs report "hidden".
async function shown() {
  for (const p of await pages()) {
    const pc = cdp(p.webSocketDebuggerUrl); await pc.ready;
    if (await ev(pc, 'document.visibilityState') === 'visible') return p.url;
  }
  return null;
}
const placeholders = async () => (await pages()).filter(p => p.url.startsWith('about:blank')).length;
const spaceName = () => ev(c, `document.querySelector('#space-head .space-name')?.textContent.trim()`);
const sheet = spaceSheet(expr => ev(c, expr));
const switchTo = async id => { await ev(c, `document.querySelector('#spaces .sp[data-space="${id}"]').click(); true`); await sleep(1200); };
const spaceIds = async () => ev(c, `[...document.querySelectorAll('#spaces .sp[data-space]')].map(s => +s.dataset.space)`);

// Home: A then B, B used last.
await br.send('Target.createTarget', {url: `${origin}/json/version?A`});
await sleep(800);
await br.send('Target.createTarget', {url: `${origin}/json/version?B`});
await until(async () => (await shown())?.endsWith('?B'));
const home = (await spaceIds())[0];

// A new, empty space: the empty window, not Home's B.
await sheet.create('Work');
await until(async () => (await spaceName())?.includes('Work'));
await sleep(1000);
const work = (await spaceIds()).find(id => id !== home);
let s = await shown();
check(s?.startsWith('about:blank'), `a new, empty space shows the empty window, not the previous space's page (${s})`);

// Work gets its own tab C.
await br.send('Target.createTarget', {url: `${origin}/json/version?C`});
await until(async () => (await shown())?.endsWith('?C'));

await switchTo(home);
s = await shown();
check(s?.endsWith('?B'), `switching to Home shows its last-used tab, B (${s})`);
await switchTo(work);
s = await shown();
check(s?.endsWith('?C'), `switching back to Work shows C (${s})`);

// Ctrl+Alt+Right (Ctrl+S until LOAF-186) cycles spaces with the same rule.
const sc = (await pages()).find(p => p.url.endsWith('?C'));
const pc = cdp(sc.webSocketDebuggerUrl); await pc.ready;
for (const type of ['rawKeyDown', 'keyUp']) {
  await pc.send('Input.dispatchKeyEvent', {type, modifiers: 1 | 2, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39});
  await sleep(40);
}
await sleep(1200);
s = await shown();
check((await spaceName())?.includes('Home') && s?.endsWith('?B'), `Ctrl+Alt+Right to Home shows B too (${await spaceName()}, ${s})`);

// An empty space again, then back: still one placeholder per window.
await sheet.create('Empty');
await sleep(1200);
s = await shown();
check(s?.startsWith('about:blank') && await placeholders() <= 1,
      `a second empty space reuses the one placeholder (${s}, ${await placeholders()} placeholder tab(s))`);

// Deleting the active space shows the fallback's latest tab.
await switchTo(work);
await sheet.remove();
await until(async () => !(await spaceIds()).includes(work));
await sleep(1000);
// Work's tabs move to Home (the default space), and Home shows its most
// recently used tab -- C, which was on screen in Work a moment ago.
s = await shown();
check((await spaceName())?.includes('Home') && s?.endsWith('?C'),
      `after deleting Work, Home shows its latest tab, C, now Home's (${await spaceName()}, ${s})`);

// Closing tabs keeps the space on screen: Chromium picks the next active tab
// by opener or position, whatever its space.
const ctrlW = async suffix => {
  const t = (await pages()).find(p => p.url.endsWith(suffix));
  const tc = cdp(t.webSocketDebuggerUrl); await tc.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    tc.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87});
    await sleep(40);
  }
  await sleep(1500);
};
await sheet.create('Solo');
await until(async () => (await spaceName())?.includes('Solo'));
await br.send('Target.createTarget', {url: `${origin}/json/version?D`});
await until(async () => (await shown())?.endsWith('?D'));
await ctrlW('?D');
s = await shown();
check((await spaceName())?.includes('Solo') && s?.startsWith('about:blank'),
      `closing a space's only tab stays in that space, on its empty window (${await spaceName()}, ${s})`);

await br.send('Target.createTarget', {url: `${origin}/json/version?E`});
await until(async () => (await shown())?.endsWith('?E'));
await br.send('Target.createTarget', {url: `${origin}/json/version?F`});
await until(async () => (await shown())?.endsWith('?F'));
await ctrlW('?F');
s = await shown();
check((await spaceName())?.includes('Solo') && s?.endsWith('?E'),
      `closing one of a space's two tabs shows the other, not another space's (${await spaceName()}, ${s})`);
check(await placeholders() <= 1, `still at most one placeholder (${await placeholders()})`);


// --- LOAF-70: the tab-switching keys, within the space ------------------------------
// Keys as the browser gets them, through whichever page is on screen.
async function press(key, code, vk, modifiers = 2) {
  const url = await shown();
  const t = (await pages()).find(p => p.url === url);
  const tc = cdp(t.webSocketDebuggerUrl); await tc.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    await tc.send('Input.dispatchKeyEvent', {type, modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await sleep(40);
  }
  await sleep(700);
  return shown();
}
const ctrlTab = () => press('Tab', 'Tab', 9);
const ctrlShiftTab = () => press('Tab', 'Tab', 9, 10);
const ctrlPgDn = () => press('PageDown', 'PageDown', 34);
const ctrlPgUp = () => press('PageUp', 'PageUp', 33);
const ctrlDigit = d => press(String(d), `Digit${d}`, 48 + d);
// The letter a tab was opened with (…/json/version?X), from a URL or a row's title.
const letter = s => (s || '').match(/\?([A-Z])$/)?.[1] || s;
// What the sidebar lists, top to bottom: the open pins, then Today.
const sidebarOrder = () => ev(c, `[...document.querySelectorAll('.pinned-list .pin-slot.live, .today-list .tab:not(.pin-slot)')]
    .map(r => r.querySelector('.t')?.textContent.trim())`);

// Home holds A, B and C in the strip; pinning B lists it first.
await switchTo(home);
await until(async () => (await spaceName())?.includes('Home'));
await ev(c, `(() => { const r = [...document.querySelectorAll('.today-list .tab:not(.pin-slot)')]
    .find(r => /[?]B$/.test(r.querySelector('.t')?.textContent.trim()));
  r.querySelector('.x.pin').click(); return true; })()`);
await until(async () => (await ev(c, `document.querySelectorAll('.pinned-list .pin-slot.live').length`)) === 1);
await sleep(500);
const order = (await sidebarOrder()).map(letter);
check(order.join('') === 'BAC', `Home lists B (pinned), then A and C (${order.join(', ')})`);

s = letter(await ctrlDigit(1));
check(s === 'B', `Ctrl+1 goes to the first tab the sidebar lists, the pin B -- not the strip's first, A (${s})`);
const forward = [];
for (let i = 0; i < 3; i++) forward.push(letter(await ctrlTab()));
check(forward.join('') === 'ACB', `Ctrl+Tab walks the sidebar's order and wraps: ${forward.join(' → ')} (never Solo's E or the empty window)`);
s = letter(await ctrlShiftTab());
check(s === 'C', `Ctrl+Shift+Tab goes back, wrapping from the first to the last (${s})`);
s = letter(await ctrlPgUp());
check(s === 'A', `Ctrl+PgUp goes back too (${s})`);
s = letter(await ctrlPgDn());
check(s === 'C', `Ctrl+PgDn goes forward (${s})`);
s = letter(await ctrlDigit(2));
check(s === 'A', `Ctrl+2 goes to the second listed tab (${s})`);
s = letter(await ctrlDigit(8));
check(s === 'A', `Ctrl+8, past the space's three tabs, does nothing (${s})`);
s = letter(await ctrlDigit(9));
check(s === 'C', `Ctrl+9 goes to the last listed tab (${s})`);
check((await spaceName())?.includes('Home'), `and all of it stays in Home (${await spaceName()})`);

// A space with one tab: nowhere else to go.
for (const id of await spaceIds()) {
  await switchTo(id);
  if ((await spaceName())?.includes('Solo')) break;
}
s = letter(await ctrlTab());
check((await spaceName())?.includes('Solo') && s === 'E', `in Solo, with only E, Ctrl+Tab stays on E (${await spaceName()}, ${s})`);

// An empty space: the keys do nothing -- no other space's tab.
for (const id of await spaceIds()) {
  await switchTo(id);
  if ((await spaceName())?.includes('Empty')) break;
}
s = await ctrlTab();
const s2 = await ctrlDigit(1);
check((await spaceName())?.includes('Empty') && s?.startsWith('about:blank') && s2?.startsWith('about:blank'),
      `in an empty space Ctrl+Tab and Ctrl+1 leave the empty window up (${await spaceName()}, ${s}, ${s2})`);

process.exit(failures ? 1 : 0);
