#!/usr/bin/env node
// Platforms: linux win
// Tabs outlive a restart (LOAF-59): quit, relaunch against the same profile,
// and exactly the tabs that were open come back -- in their spaces, a pin's
// tab still bound to its pin wherever it had browsed, a pin still in its
// folder inside a folder (LOAF-82), the window in the space it was showing --
// while a tab closed by hand and the empty-window placeholder do not.
//
// Two phases, run against one profile by verify-sidebar.sh:
//
// Names given to tabs and pins, and a pin's edited URL, come back too.
//   node scripts/verify-restore.mjs <devtools-port> setup <origin>
//   node scripts/verify-restore.mjs <devtools-port> check <origin>
// The "sites" are the browser's own DevTools endpoint on <origin>; the seeded
// pin points at <origin>/json/version.
import {spaceSheet} from './lib/space-sheet.mjs';

const [port, phase, origin] = process.argv.slice(2);
if (!port || !phase || !origin) { console.error('usage: verify-restore.mjs <port> setup|check <origin>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const other = origin.replace('127.0.0.1', 'localhost');  // a different origin
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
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
if (!sidebar) { check(false, `${phase}: sidebar present`); process.exit(1); }
const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await sleep(2000);

const Q = sel => `document.querySelectorAll(${JSON.stringify(sel)}).length`;
const TODAY = '.today-list .tab:not(.pin-slot)';
const click = sel => ev(c, `(() => { const x = document.querySelector(${JSON.stringify(sel)}); if (!x) return false; x.click(); return true; })()`);
const spaceName = () => ev(c, `document.querySelector('#space-head .space-name')?.textContent.trim()`);
// A row's menu item (right-click), and the in-row field it opens (LOAF-100, 101).
const menuItem = (rowSel, label) => ev(c, `(() => { const r = document.querySelector(${JSON.stringify(rowSel)}); const b = r.getBoundingClientRect();
    r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5}));
    const i = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === ${JSON.stringify(label)});
    if (!i) return false; i.click(); return true; })()`);
const typeInRow = (value, key = 'Enter') => ev(c, `(() => { const i = document.querySelector('input.row-edit'); if (!i) return null;
    const was = i.value; i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input'));
    i.dispatchEvent(new KeyboardEvent('keydown', {key: '${key}', bubbles: true})); return was; })()`);

if (phase === 'setup') {
  // Home: an ordinary tab, and the pin's tab browsed away to another site.
  await br.send('Target.createTarget', {url: `${origin}/json/version?home`});
  await until(async () => await ev(c, Q(TODAY)) === 1);
  await click('.pinned-list .pin-slot');
  await until(async () => await ev(c, Q('.pinned-list .pin-slot.live')) === 1);
  const pinTab = (await pages()).find(t => t.url === `${origin}/json/version`);
  const pc = cdp(pinTab.webSocketDebuggerUrl); await pc.ready;
  await pc.send('Page.navigate', {url: `${other}/json/version?pin-away`});
  await sleep(1000);

  // A tab closed by hand must not come back.
  // Its row shows before its title does (as the twins' below): wait for the
  // title, or the ✕ is looked for on no row and the tab is never closed by
  // hand at all. On 159.0.8154.112 the tab outlived both ways twice; the
  // line below says which way ran and whether it went.
  await br.send('Target.createTarget', {url: `${origin}/json/version?closed`});
  const closedRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => (r.querySelector('.t')?.textContent || '').trim().endsWith('?closed'))`;
  await until(async () => await ev(c, `!!${closedRow}`));
  let closed = null;
  await until(async () => !!(closed = (await pages()).find(t => t.url.endsWith('?closed'))));
  const clicked = await ev(c, `(() => { const r = ${closedRow}; const x = r?.querySelector('.x:not(.pin):not(.au)');
                                        if (!x) return false; x.click(); return true; })()`);
  const isGone = async () => !(await pages()).some(t => t.url.endsWith('?closed'));
  let how = clicked ? 'its ✕ clicked' : 'no ✕ to click';
  let gone = await until(isGone, 3000);
  if (!gone && closed) {
    await br.send('Target.closeTarget', {targetId: closed.id});  // close it through the browser instead
    how += ', then closed through DevTools';
    gone = await until(isGone, 5000);
  }
  console.log(`   (the hand-closed tab: ${how}; ${gone ? 'gone' : 'still open'})`);

  // Names and an edited pin URL (LOAF-100, 101): Home's tab renamed, and
  // its pin renamed and pointed elsewhere (its tab, browsed away, stays).
  // The hand-closed tab's row goes first: its close moves the focus, which
  // would close a field opened before it (as clicking away does).
  await until(async () => await ev(c, Q(TODAY)) === 1);
  await sleep(500);
  await menuItem(TODAY, 'Rename');
  await typeInRow('Home tab');
  await menuItem('.pinned-list .pin-slot', 'Rename');
  await typeInRow('Pinboard');
  await menuItem('.pinned-list .pin-slot', 'Edit URL…');
  await typeInRow(`${origin}/json/version?edited`);
  await sleep(500);
  {
    const named = await ev(c, `({tab: document.querySelector(${JSON.stringify(TODAY)} + ' .t')?.textContent.trim(),
                                 pin: document.querySelector('.pinned-list .pin-slot .t')?.textContent.trim()})`);
    check(named.tab === 'Home tab' && named.pin === 'Pinboard', `set up: Home's tab and pin renamed (${JSON.stringify(named)})`);
  }

  // Two pins with the same URL (LOAF-105), each with its own tab.
  for (const n of [1, 2]) {
    await br.send('Target.createTarget', {url: `${origin}/json/version?twin`});
    // The row first shows before its title does: wait for the title.
    const twinRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith('?twin'))`;
    await until(async () => await ev(c, `!!${twinRow}`));
    await ev(c, `(${twinRow}).querySelector('.x.pin').click(), 1`);
    await until(async () => await ev(c, Q('.pinned-list .pin-slot.live')) === n + 1);
  }
  check(await ev(c, Q('.pinned-list .pin-slot.live')) === 3, `set up: two pins sharing a URL, each open (${await ev(c, Q('.pinned-list .pin-slot.live'))} live pins)`);

  // Work: a new space whose tab is pinned into a folder inside a folder in
  // the pinned area (LOAF-82); the window ends up here, on that pin's tab.
  // Made through the space sheet (LOAF-73) with a line icon (LOAF-74) and
  // dark text on a dark colour -- which "auto" would never pick -- so both
  // have something to prove after the restart.
  await spaceSheet(expr => ev(c, expr)).create('Work', {icon: 'briefcase', color: '#232E3E', text: 'dark', gradient: true});
  await until(async () => (await spaceName())?.includes('Work'));
  await br.send('Target.createTarget', {url: `${origin}/json/version?work`});
  await until(async () => await ev(c, Q(TODAY)) === 1);
  const nameFolder = async name => {
    await until(async () => !!(await ev(c, `!!document.querySelector('.pinned-list .folder.editing input')`)));
    await ev(c, `(() => { const i = document.querySelector('.pinned-list .folder.editing input'); i.value = ${JSON.stringify(name)};
                          i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return true; })()`);
  };
  // The ⋯ menu draws once it has its keys (LOAF-316): New folder is waited
  // for, not looked for straight after the click.
  await ev(c, `document.querySelector('#menu').click(), true`);
  await until(async () => await ev(c, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === 'New folder');
                                                  if (!b) return false; b.click(); return true; })()`));
  await nameFolder('Outer');
  await until(async () => await ev(c, Q('.pinned-list .folder:not(.editing)')) === 1);
  await ev(c, `(() => { const f = document.querySelector('.pinned-list .folder'); const r = f.getBoundingClientRect();
                        f.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.x + 30, clientY: r.y + 10}));
                        [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === 'New subfolder')?.click();
                        return true; })()`);
  await nameFolder('Inner');
  await until(async () => await ev(c, Q('.pinned-list .folder:not(.editing)')) === 2);
  const inner = await ev(c, `[...document.querySelectorAll('.pinned-list .folder')].find(f => f.textContent.includes('Inner'))?.dataset.folder`);
  const rect = async sel => JSON.parse(await ev(c, `JSON.stringify(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect())`));
  const from = await rect(TODAY), to = await rect(`.pinned-list .folder[data-folder="${inner}"]`);
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: from.x + from.width / 2, y: from.y + from.height / 2, button: 'left', clickCount: 1});
  for (let i = 1; i <= 8; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', button: 'left',
      x: from.x + from.width / 2 + (to.x - from.x) * i / 8, y: from.y + from.height / 2 + (to.y + to.height / 2 - from.y - from.height / 2) * i / 8});
    await sleep(30);
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: to.x + to.width / 2, y: to.y + to.height / 2, button: 'left', clickCount: 1});
  const inFolder = await until(async () => await ev(c, Q(`.pinned-list .pin-slot.live[data-parent="${inner}"]`)) === 1);
  // Make the Work pin's tab the active one, so the window is showing Work.
  await click(`.pinned-list .pin-slot[data-parent="${inner}"]`);
  await sleep(500);

  const all = (await pages()).map(t => t.url);
  const urls = all.filter(u => !u.startsWith('about:blank')).sort();
  check(inFolder && urls.length === 5 && !urls.some(u => u.endsWith('?closed')),
        `set up: Home tab, pin's tab browsed away, Work tab pinned in a folder in a folder (${JSON.stringify(urls)})`);
  // The startup placeholder lingers as a hidden tab (LOAF-64), so the session
  // has it to save -- which is what makes the check phase's "no placeholder"
  // mean something.
  console.log(`   (placeholder open before quitting: ${all.some(u => u.startsWith('about:blank'))})`);
  // Give the session writer time to flush, then quit the way a user does.
  await sleep(3000);
  await br.send('Browser.close');
  process.exit(failures ? 1 : 0);
}

// --- check: the relaunch ------------------------------------------------------
const urls = (await pages()).map(t => t.url).sort();
const want = [`${origin}/json/version?home`, `${origin}/json/version?work`, `${other}/json/version?pin-away`,
              `${origin}/json/version?twin`, `${origin}/json/version?twin`].sort();
check(JSON.stringify(urls) === JSON.stringify(want),
      `exactly the open tabs come back: no hand-closed tab, no blank placeholder (${JSON.stringify(urls)})`);
check((await spaceName())?.includes('Work'), `the window reopens in the space it was showing (${await spaceName()})`);
// What follows is about Work, whichever space the window reopened in: the
// check above covers that, and LOAF-84 makes it fail on its own.
if (!(await spaceName())?.includes('Work')) {
  await click('#spaces .sp[data-space]:not([data-space="1"])');
  await until(async () => (await spaceName())?.includes('Work'));
}
{
  const t = await ev(c, `({
    folders: [...document.querySelectorAll('.pinned-list .folder')].map(f => ({
        name: f.querySelector('.fname').textContent, id: f.dataset.folder, parent: f.dataset.parent, depth: f.style.getPropertyValue('--depth')})),
    pins: [...document.querySelectorAll('.pinned-list .pin-slot')].map(p => ({parent: p.dataset.parent, depth: p.dataset.depth, live: p.classList.contains('live')})),
    today: document.querySelectorAll(${JSON.stringify(TODAY)}).length})`);
  const [outer, inner] = t.folders;
  check(t.folders.length === 2 && outer.name === 'Outer' && outer.parent === '0' && inner.name === 'Inner' && inner.parent === outer.id &&
        t.pins.length === 1 && t.pins[0].parent === inner.id && t.pins[0].depth === '2' && t.pins[0].live && t.today === 0,
        `Work still has its folder in a folder, its pin inside, bound to its tab (${JSON.stringify(t)})`);
}
check(await ev(c, `!!document.querySelector('#space-head .space-dot .glyph[data-icon="briefcase"] svg') &&
                   !!document.querySelector('#spaces .sp.on .glyph[data-icon="briefcase"] svg')`),
      'Work still has its icon, in the header and on its pill');
check(String(await ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--text').trim()`)).toLowerCase() === '#0e1621',
      `Work still has dark text on its dark colour (--text ${await ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--text').trim()`)})`);
{
  // And its gradient (LOAF-73): the sheet opens on Gradient, with two dots.
  const s = spaceSheet(expr => ev(c, expr));
  await s.openEdit();
  const g = await ev(c, `({on: document.querySelector('#fill-mode .on')?.dataset.fill,
                          second: document.querySelector('#cdot2').style.background})`);
  await s.cancel();
  check(g.on === 'gradient' && !!g.second, `Work is still a gradient (${JSON.stringify(g)})`);
}
// Switch to Home: its tab is there, and the pin's tab is under the pin.
await click('#spaces .sp[data-space="1"]');  // Home, as seeded
await until(async () => (await spaceName())?.includes('Home'));
check(await ev(c, Q(TODAY)) === 1 && await ev(c, Q('.pinned-list .pin-slot.live')) === 3,
      `Home has its tab, and the pins' tabs -- the edited pin's and the two sharing a URL -- are back under their pins, not in Today (${await ev(c, Q(TODAY))} Today rows, ${await ev(c, Q('.pinned-list .pin-slot.live'))} live pin)`);
// The names and the pin's edited URL came back (LOAF-100, 101).
check(await ev(c, `document.querySelector(${JSON.stringify(TODAY)} + ' .t')?.textContent.trim()`) === 'Home tab',
      `Home's tab still has its name (${await ev(c, `document.querySelector(${JSON.stringify(TODAY)} + ' .t')?.textContent.trim()`)})`);
check(await ev(c, `document.querySelector('.pinned-list .pin-slot .t')?.textContent.trim()`) === 'Pinboard',
      `Home's pin still has its name (${await ev(c, `document.querySelector('.pinned-list .pin-slot .t')?.textContent.trim()`)})`);
{
  await menuItem('.pinned-list .pin-slot', 'Edit URL…');
  const url = await typeInRow('', 'Escape');
  check(url === `${origin}/json/version?edited`, `and its edited URL (${url})`);
}
// The window was left on Work's tab, and Home's tab is the strip's first: so
// "reopens in the space it was showing" above cannot pass just because that
// tab came back first. It once did, by accident, and hid LOAF-84.
{
  const first = await ev(c, `document.querySelector(${JSON.stringify(TODAY)})?.dataset.index`);
  check(first === '0', `the tab the window was on was not the first one in the tab strip (Home's tab is at ${first})`);
}
process.exit(failures ? 1 : 0);
