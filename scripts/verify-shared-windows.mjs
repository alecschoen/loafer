#!/usr/bin/env node
// Normal windows share one list of tabs, as Arc's do (LOAF-129, from
// LOAF-111): every window's sidebar lists the tabs of all of them, in one
// order; a tab lives in one window at a time, listed in the others as any
// other tab (nothing dimmed, Alec 2026-09-25); used there, it moves over,
// its page as it was. A pin has one tab across
// windows. The window a tab is pulled out of keeps a dimmed picture of it,
// which brings it back when clicked. A new window opens on the space of the
// window it came from.
//
// Also:
//   - a reorder or a close from the other window shows in both; Ctrl+Tab
//     walks the shared list, bringing the other window's tab here;
//   - the picture goes when another tab shows there or the tab closes;
//   - closing a window keeps its tabs, live, moved into another: a page
//     keeps what was set in it, its pagehide never runs (LOAF-379);
//   - a pulled tab goes back to its picture's window when the one it went to
//     switches away or closes, not to the window used last (LOAF-386);
//   - with the sidebar hidden the peek is drawn over the picture, which is a
//     view in the page's card, not a window of its own (LOAF-391).
//
//   node scripts/verify-shared-windows.mjs <devtools-port> <ui-devtools-port> <origin> <dump-dir>
// Run by verify-sidebar.sh against a profile seeded with two spaces, Home
// with one pin, and Work, with UI DevTools and its synthetic events, and
// window dumps.
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';

const [port, uiPort, origin, dumpDir] = process.argv.slice(2);
if (!port || !uiPort || !origin || !dumpDir) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  // Never waited on forever (LOAF-169): a socket that fails or never opens
  // lets the check go on, to fail on what it then can't read. A run hung
  // once, 2026-10-27, for 8 minutes in or after the picture section, its
  // cause not found; this was the one wait without a limit.
  const ready = new Promise(r => {
    ws.addEventListener('open', r);
    ws.addEventListener('error', r);
    ws.addEventListener('close', r);
    setTimeout(r, 15000);
  });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, ...(sessionId ? {sessionId} : {})})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
const pageOf = async suffix => (await targets()).find(t => t.type === 'page' && (t.url || '').endsWith(suffix));
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');
const seen = new Set();
async function newSidebar() {
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !seen.has(t.id)));
  if (!t) return null;
  seen.add(t.id);
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  await c.send('Runtime.enable');
  c.thrown = [];
  const ws = c;
  return ws;
}

const TODAY = '.today-list .tab:not(.pin-slot)';
// Today as a sidebar lists it: each row's page (its URL's query) and state.
const list = c => c.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => {
    const t = r.querySelector('.t').textContent.trim(); const q = t.slice(t.lastIndexOf('?'));
    return q + (r.classList.contains('elsewhere') ? '~' : '') + (r.classList.contains('active') ? '*' : ''); })`);
const row = q => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith(${JSON.stringify(q)}))`;
const names = l => l.map(x => x.replace(/[~*]/g, '')).join(',');
const onScreen1 = l => l.find(x => x.endsWith('*'))?.replace(/[~*]/g, '') || 'none';

const one = await newSidebar();
if (!one) { check(false, 'the sidebar'); process.exit(1); }
await until(() => one.eval(`!!${row('?start')}`));
for (const q of ['A', 'B']) await br.send('Target.createTarget', {url: `${origin}/json/version?${q}`});
await until(async () => (await list(one)).length === 3);
// A second normal window, with a tab of its own.
await br.send('Target.createTarget', {url: `${origin}/json/version?C`, newWindow: true});
const two = await newSidebar();
await until(async () => (await list(two)).length === 4 && (await list(one)).length === 4);
const w1 = await windowOf((await pageOf('?start')).id);
const w2 = await windowOf((await pageOf('?C')).id);
{
  const a = await list(one), b = await list(two);
  check(w1 !== w2 && names(a) === names(b) && names(a) === '?start,?A,?B,?C',
        `both windows list the same tabs, in one order (${a.join(' ')} | ${b.join(' ')})`);
  check(a.filter(x => x.includes('~')).join() === '?C~' &&
        b.filter(x => x.includes('~')).map(x => x.replace('*', '')).join() === '?start~,?A~,?B~',
        `each marks the tabs living in the other window (${a.join(' ')} | ${b.join(' ')})`);
}

// A: something in its page, then clicked in the second window's sidebar.
{
  const at = await pageOf('?A');
  const ac = cdp(at.webSocketDebuggerUrl); await ac.ready;
  await until(() => ac.eval(`document.readyState === 'complete'`));
  await ac.eval(`window.__kept = 'still me', 1`);
  await two.eval(`(${row('?A')}).click(), 1`);
  const moved = await until(async () => (await windowOf(at.id)) === w2);
  const kept = await ac.eval('window.__kept');
  ac.close();
  await sleep(600);
  const a = await list(one), b = await list(two);
  check(moved && kept === 'still me', `a tab clicked in the other window's sidebar moves there, its page as it was (${kept})`);
  check(b.includes('?A*') && a.includes('?A~') && names(a) === names(b),
        `there it's on screen; here it's marked as elsewhere now, in the same place (${a.join(' ')} | ${b.join(' ')})`);
}

// A pin has one tab: opened here, then clicked in the other window.
{
  const pin = `document.querySelector('.pinned-list .pin-slot')`;
  await one.eval(`(${pin}).click(), 1`);
  const pt = await until(() => pageOf('?pin'));
  await until(async () => (await windowOf(pt.id)) === w1);
  await until(() => two.eval(`${pin}.classList.contains('live') && ${pin}.classList.contains('elsewhere')`), 4000);
  const dimmed = await two.eval(`${pin}.classList.contains('elsewhere')`);
  await two.eval(`(${pin}).click(), 1`);
  await until(async () => (await windowOf(pt.id)) === w2);
  const tabs = (await targets()).filter(t => (t.url || '').endsWith('?pin')).length;
  await sleep(500);
  check(dimmed && tabs === 1 && await windowOf(pt.id) === w2 &&
        await one.eval(`${pin}.classList.contains('elsewhere')`) && !await two.eval(`${pin}.classList.contains('elsewhere')`),
        `a pin open in one window is marked as elsewhere in the other; clicked there, its one tab moves over (${tabs} tab${tabs === 1 ? '' : 's'})`);
}

// Reordered in one window, reordered in both: B dragged to the top of Today.
{
  const from = await one.eval(`(() => { const r = (${row('?B')}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
  const to = await one.eval(`(() => { const r = (${row('?start')}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + 3)}; })()`);
  const m = (type, x, y, e = {}) => one.send('Input.dispatchMouseEvent', {type, x, y, ...e});
  await m('mouseMoved', from.x, from.y);
  await m('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= 10; i++) {
    await m('mouseMoved', from.x, Math.round(from.y + (to.y - from.y) * i / 10), {button: 'left', buttons: 1});
    await sleep(40);
  }
  await sleep(200);
  await m('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
  await until(async () => names(await list(two)).startsWith('?B'));
  const a = await list(one), b = await list(two);
  check(names(a).startsWith('?B,') && names(a) === names(b),
        `a tab reordered in one window is reordered in the other (${names(a)} | ${names(b)})`);
}

// Closed from the window it doesn't live in: gone from both.
{
  await one.eval(`(${row('?A')}).dispatchEvent(new MouseEvent('auxclick', {bubbles: true, button: 1})), 1`);
  await until(async () => !(await pageOf('?A')));
  await sleep(500);
  const a = await list(one), b = await list(two);
  check(!(await pageOf('?A')) && !names(a).includes('?A') && !names(b).includes('?A'),
        `a tab closed from the other window's sidebar closes, gone from both (${names(a)} | ${names(b)})`);
}

// --- Keyboard across the shared list (LOAF-129 step 5) ---------------------------
// Ctrl+Tab goes through the space's tabs as the sidebar lists them, the
// other window's included: landing on one of those brings it here.
{
  const key = async (targetId, e) => {
    const {sessionId} = (await br.send('Target.attachToTarget', {targetId, flatten: true})).result || {};
    for (const type of ['rawKeyDown', 'keyUp']) {
      await Promise.race([br.send('Input.dispatchKeyEvent', {type, ...e}, sessionId), sleep(1000)]);
    }
  };
  const ctrlTab = {modifiers: 2, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9};
  const shown = async () => onScreen1(await list(one));
  // From the last of this window's own tabs in the list.
  await one.eval(`(${row('?start')}).click(), 1`);
  await until(async () => (await shown()) === '?start');
  const ct = await pageOf('?C');
  const cw = await windowOf(ct.id);
  await key((await pageOf('?start')).id, ctrlTab);
  await until(async () => (await windowOf(ct.id)) === w1);
  await sleep(500);
  check(cw === w2 && await windowOf(ct.id) === w1 && (await shown()) === '?C',
        `Ctrl+Tab goes on into the other window's tab and brings it here (C: window ${cw === w2 ? 'two' : '?'} -> ${await windowOf(ct.id) === w1 ? 'one' : 'two'}, on screen ${await shown()})`);
  // Back where it was for what follows: C in the second window.
  await two.eval(`(${row('?C')}).click(), 1`);
  await until(async () => (await windowOf(ct.id)) === w2);
}

// --- The picture a pulled tab leaves (LOAF-129 step 2) ----------------------------
// A tab on screen in one window, clicked in the other's sidebar, moves there;
// the window it left stays on a still, dimmed picture of it over its empty
// window, as Arc does, rather than jumping to another tab. A click on the
// picture brings it back, which leaves a picture in the other window in
// turn. Anything else put on screen there ends it, and so does the tab
// closing. The picture is a view in the page's card, over its pages, which
// take no pointer while it shows (LOAF-391; a child window before, which drew
// over the peek), found and clicked over UI DevTools.
async function pictures() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const found = [];
  const walk = n => {
    const a = n.attributes || []; const k = a.indexOf('class');
    if (k >= 0 && a[k + 1] === 'FrozenView') found.push({view: n});
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const out = [];
  for (const f of found) {
    const props = ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: f.view.nodeId})).result?.matchedCSSRules || [])
        .flatMap(m => m.rule.style.cssProperties);
    if (props.some(p => p.name === 'visible' && p.value === 'true')) {
      out.push({nodeId: f.view.nodeId,
                bounds: (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: f.view.nodeId})).result?.boundsInScreen});
    }
  }
  ui.close();
  return out;
}
async function clickPicture(nodeId) {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  await ui.send('DOM.getDocument', {depth: -1});
  for (const type of ['mousePressed', 'mouseReleased']) {
    await ui.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: 50, y: 50, button: 'left', wheelDirection: 'none'}});
  }
  ui.close();
}
const onScreen = l => l.find(x => x.endsWith('*'))?.replace(/[~*]/g, '') || 'none';
{
  // B on screen in the first window, a page of solid red.
  await one.eval(`(${row('?B')}).click(), 1`);
  const bt = await pageOf('?B');
  await until(async () => (await windowOf(bt.id)) === w1 && onScreen(await list(one)) === '?B');
  {
    const bc = cdp(bt.webSocketDebuggerUrl); await bc.ready;
    await bc.eval(`document.documentElement.style.background = '#ff0000'; document.body.textContent = ''; 1`);
    bc.close();
    await sleep(500);
  }
  check((await pictures()).length === 0, 'no picture anywhere to begin with');
  // Clicked in the second window's sidebar.
  await two.eval(`(${row('?B')}).click(), 1`);
  await until(async () => (await windowOf(bt.id)) === w2);
  await sleep(1000);
  const p = await pictures();
  const a = await list(one), b = await list(two);
  const blank = (await targets()).filter(t => t.type === 'page' && t.url.startsWith('about:blank#loafer-start'));
  check(p.length === 1 && p[0].bounds?.width > 200 && onScreen(a) === 'none' && onScreen(b) === '?B' && blank.length >= 1,
        `the window it left shows a picture of it over its empty window, not another tab (${p.length} picture${p.length === 1 ? '' : 's'}, ${JSON.stringify(p[0]?.bounds)}; on screen: ${onScreen(a)} | ${onScreen(b)})`);
  // The picture is the page, dimmed: the red at 55 % (#8c0000) near the
  // card's top, clear of the label in its middle -- in a dump the first
  // window draws once its sidebar changes.
  {
    const t1 = Date.now();
    await one.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .02)', 1`);
    await sleep(400);
    await one.eval(`document.body.style.backgroundColor = '', 1`);
    await sleep(1500);
    const px = [];
    for (const f of fs.readdirSync(dumpDir).filter(n => n.endsWith('.png')).map(n => `${dumpDir}/${n}`)) {
      if (fs.statSync(f).mtimeMs < t1 || fs.statSync(f).size < 20000) continue;
      const img = decodePng(fs.readFileSync(f));
      px.push(img.px(Math.round(img.width * 0.6), 60));
    }
    const dimmed = px.some(c => Math.abs(c[0] - 0x8c) <= 12 && c[1] <= 12 && c[2] <= 12);
    check(dimmed, `the picture is the page, dimmed (${px.map(hex).join(' ') || 'no dump'} near the top, for #8c0000)`);
  }
  // LOAF-391: with the first window's sidebar hidden, its peek comes out
  // over the picture -- the card in the space's green beside the page, the
  // dimmed red picture still to its right. The picture was a window of its
  // own and drew over the peek, only the peek's shadow showing.
  {
    await one.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
    await sleep(1500);
    const region = async type => {
      const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
      const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
      const regions = [];
      const walk = n => { const a = n.attributes || []; const k = a.indexOf('class'); if (k >= 0 && a[k + 1] === 'VerticalTabStripRegionView') regions.push(n); (n.children || []).forEach(walk); };
      walk(doc);
      // The hidden one: the hot zone, a few pixels wide.
      let hidden = null;
      const widths = [];
      for (const r of regions) {
        const b = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: r.nodeId})).result?.boundsInScreen;
        widths.push(b?.width);
        if (b && b.width < 60) hidden = r;
      }
      if (hidden) await ui.send('DOM.dispatchMouseEvent', {nodeId: hidden.nodeId, event: {type, x: 3, y: 300, button: 'none', wheelDirection: 'none'}});
      ui.close();
      return hidden ? true : `no hidden sidebar among regions ${widths.join(', ')} wide`;
    };
    const found = await region('mouseEntered');
    await sleep(1500);
    const t1 = Date.now();
    await one.eval(`document.body.style.backgroundColor = 'rgba(0, 0, 0, .02)', 1`);
    await sleep(400);
    await one.eval(`document.body.style.backgroundColor = '', 1`);
    await sleep(1200);
    let seen = null;
    for (const f of fs.readdirSync(dumpDir).filter(n => n.endsWith('.png')).map(n => `${dumpDir}/${n}`)) {
      if (fs.statSync(f).mtimeMs < t1 || fs.statSync(f).size < 20000) continue;
      const img = decodePng(fs.readFileSync(f));
      const right = img.px(Math.round(img.width * 0.6), 60);
      if (!(Math.abs(right[0] - 0x8c) <= 12 && right[1] <= 12 && right[2] <= 12)) continue;  // not the picture's window
      seen = img.px(150, Math.round(img.height / 2));
    }
    const green = !!seen && seen[1] > seen[0] + 40 && seen[1] > seen[2];
    check(found === true && green, `the hidden sidebar's peek comes out over the picture, not under it (${seen ? hex(seen) : 'no dump of the picture'} at x 150, for the space's green${found === true ? '' : '; ' + found})`);
    await region('mouseExited');
    await sleep(1200);
    await one.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
    await sleep(1500);
  }
  // The picture clicked: B back in the first window, the second on a picture.
  if (p.length) await clickPicture(p[0].nodeId);
  await until(async () => (await windowOf(bt.id)) === w1);
  await sleep(1000);
  const p2 = await pictures();
  const a2 = await list(one), b2 = await list(two);
  check(await windowOf(bt.id) === w1 && onScreen(a2) === '?B' && onScreen(b2) === 'none' && p2.length === 1,
        `a click on the picture brings the tab back, and the window it leaves shows a picture in turn (on screen: ${onScreen(a2)} | ${onScreen(b2)}; ${p2.length} picture${p2.length === 1 ? '' : 's'})`);
  // Another tab on screen in the second window: its picture is gone.
  await two.eval(`(${row('?C')}).click(), 1`);
  await until(async () => onScreen(await list(two)) === '?C');
  await sleep(500);
  check((await pictures()).length === 0 && onScreen(await list(two)) === '?C',
        'another tab put on screen there ends the picture');
  // LOAF-386: pulled into the second window, then that window switched to
  // another tab: B goes back to the first, on screen in its picture's place,
  // live -- what was set in it kept, never reloaded -- and no picture is
  // left anywhere.
  {
    await two.eval(`(${row('?B')}).click(), 1`);
    await until(async () => (await windowOf(bt.id)) === w2);
    await sleep(500);
    const bc = cdp(bt.webSocketDebuggerUrl); await bc.ready;
    await bc.eval(`window.__borrowed = 'kept', 1`);
    const loadedAt = await bc.eval('performance.timeOrigin');
    bc.close();
    const had = (await pictures()).length;
    await two.eval(`(${row('?C')}).click(), 1`);
    const home = await until(async () => (await windowOf(bt.id)) === w1 && onScreen(await list(one)) === '?B', 4000);
    await sleep(500);
    const bt2 = await pageOf('?B');
    const b2 = cdp(bt2.webSocketDebuggerUrl); await b2.ready;
    const st = await b2.eval(`({kept: window.__borrowed, at: performance.timeOrigin})`);
    b2.close();
    const left = (await pictures()).length;
    check(had === 1 && home && onScreen(await list(two)) === '?C' && left === 0 && st?.kept === 'kept' && st?.at === loadedAt,
          `switched away from in the window it was pulled into, it goes back to its picture's place, live, and no picture is left (${had} -> ${left} pictures; on screen: ${onScreen(await list(one))} | ${onScreen(await list(two))}; ${JSON.stringify(st)})`);
  }
  // Pulled away again, then closed: its picture goes with it.
  await two.eval(`(${row('?B')}).click(), 1`);
  await until(async () => (await windowOf(bt.id)) === w2);
  await sleep(500);
  const before = (await pictures()).length;
  await one.eval(`(${row('?B')}).dispatchEvent(new MouseEvent('auxclick', {bubbles: true, button: 1})), 1`);
  await until(async () => !(await pageOf('?B')));
  await sleep(500);
  check(before === 1 && (await pictures()).length === 0,
        `the tab closed, the picture it left is gone too (${before} -> ${(await pictures()).length})`);
}

// A new window opens on the space of the window used last (LOAF-173): the one
// whose space was switched, or which was activated, last -- SpacesService's
// own record, not the window system's activation order, which headless
// never changes after a window is made (a DevTools click activates nothing,
// and Target.activateTarget only moves the focus). The check once passed only
// because the second window was the newer one, and failed when the suite's
// load reordered them. Both ways now: the first window switched last, then
// the second. And the new window's sidebar fills in its space a moment after
// it appears: under load, 500 ms after, it still read Home -- the other half
// of the flake. Its space is waited for, up to 5 s.
{
  const headOf = c => c.eval(`document.querySelector('#space-head .space-name').textContent.trim()`);
  const switchIn = async (c, name) => {
    await c.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === ${JSON.stringify(name)}).click(), 1`);
    await until(async () => (await headOf(c)) === name);
  };
  const newWindowSpace = async (q, want) => {
    await br.send('Target.createTarget', {url: `${origin}/json/version?${q}`, newWindow: true});
    const s = await newSidebar();
    await until(async () => (await headOf(s)) === want, 5000);
    const head = await headOf(s);
    s.close();
    return head;
  };
  await switchIn(one, 'Work');
  let head = await newWindowSpace('D', 'Work');
  check(head === 'Work', `a new window opens on the space of the window used last: the first, on Work, the second on Home (${head})`);
  await switchIn(one, 'Home');
  await switchIn(two, 'Work');
  head = await newWindowSpace('D2', 'Work');
  check(head === 'Work', `and after the second window was used, on Work, the first on Home, it follows that one (${head})`);
}

// Ctrl+N: a new window on the empty window, no "New tab" tab of its own --
// it lists the shared tabs (LOAF-129). It used to open on chrome://newtab/,
// which a normal profile refuses to load (LOAF-58).
{
  const known = new Set((await targets()).map(t => t.id));
  const pg = await pageOf('?start');
  const pc = cdp(pg.webSocketDebuggerUrl); await pc.ready;
  const key = type => pc.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'n', code: 'KeyN', windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  await key('rawKeyDown'); await key('keyUp');
  pc.close();
  const four = await newSidebar();
  const fresh = await until(async () => {
    const n = (await targets()).filter(t => !known.has(t.id) && t.type === 'page' && !isSidebar(t));
    return n.length ? n : null;
  });
  await sleep(800);
  const urls = fresh ? fresh.map(t => t.url) : [];
  const rows = four ? await list(four) : [];
  check(urls.length === 1 && urls[0].startsWith('about:blank') && !(await targets()).some(t => t.url.startsWith('chrome://newtab')),
        `Ctrl+N opens a window on the empty window, no new tab page (${urls.join(', ') || 'no window'})`);
  check(rows.length > 0 && rows.every(r => r.includes('~')),
        `and its sidebar lists the shared tabs, all living elsewhere (${rows.join(' ')})`);
  four?.close();
}

// --- Closing a window keeps its tabs (LOAF-129 step 3) -------------------------
// The second window closed (Ctrl+Shift+W): its tabs stay in the list, moved
// into another window -- live, as they were (LOAF-379): its page ?C keeps
// what was set in it and its load, wasn't unloaded (its pagehide never
// ran), and wasn't discarded. DevTools is let go of it before the close: one
// attached keeps a page from being unloaded, which would hide the old way.
{
  // LOAF-386 first: ?start on screen in the first window, pulled into the
  // second, which leaves its picture in the first. With more windows open
  // than these two, the closing one's other tabs go to the one used last;
  // ?start goes home to its picture, and shows there.
  const headOf = c => c.eval(`document.querySelector('#space-head .space-name').textContent.trim()`);
  await one.eval(`(${row('?start')}).click(), 1`);
  const st0 = await pageOf('?start');
  await until(async () => (await windowOf(st0.id)) === w1 && onScreen(await list(one)) === '?start');
  if (await headOf(two) !== await headOf(one)) {
    await two.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === ${JSON.stringify(await headOf(one))}).click(), 1`);
    await until(async () => (await headOf(two)) === (await headOf(one)));
  }
  await two.eval(`(${row('?start')}).click(), 1`);
  await until(async () => (await windowOf(st0.id)) === w2);
  await sleep(800);
  const picturesBefore = (await pictures()).length;
  const cT = await pageOf('?C');
  const cc = cdp(cT.webSocketDebuggerUrl); await cc.ready;
  await until(() => cc.eval(`document.readyState === 'complete'`));
  await cc.eval(`window.__typed = 'kept'; localStorage.setItem('loaf379', '');
      addEventListener('pagehide', () => localStorage.setItem('loaf379', 'unloaded')); 1`);
  const loadedAt = await cc.eval('performance.timeOrigin');
  cc.close();
  await sleep(300);
  const before = names(await list(one));
  const inTwo = [];
  for (const t of (await targets()).filter(t => t.type === 'page' && !isSidebar(t))) {
    if (await windowOf(t.id) === w2) inTwo.push(t);
  }
  const real = inTwo.filter(t => !t.url.startsWith('about:blank'));
  // Through the browser's own connection: a page someone is attached to
  // has no address of its own to connect to.
  const {sessionId} = (await br.send('Target.attachToTarget', {targetId: inTwo[0].id, flatten: true})).result || {};
  const k = type => br.send('Input.dispatchKeyEvent', {type, modifiers: 10, key: 'W', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87}, sessionId);
  // Not waited on: the key closes the window, and the page it went to, so
  // no answer comes.
  await Promise.race([k('rawKeyDown'), sleep(1000)]);
  await Promise.race([k('keyUp'), sleep(500)]);
  const gone = await until(async () => {
    for (const t of (await targets()).filter(t => t.type === 'page')) {
      if (await windowOf(t.id) === w2) return false;
    }
    return true;
  });
  await sleep(1000);
  const after = names(await list(one));
  const kept = real.map(t => t.url.slice(t.url.lastIndexOf('?')));
  // Today as it was, and the pin's tab -- carried across its unloading,
  // which swaps the page underneath -- still under the pin, not in Today.
  const pinLive = await one.eval(`document.querySelector('.pinned-list .pin-slot')?.classList.contains('live')`);
  check(gone && kept.includes('?C') && kept.includes('?pin') && after === before && pinLive,
        `closing a window keeps its tabs in the list, in their places, a pin's tab still its (${kept.join(', ')}; ${before} -> ${after}; pin ${pinLive ? 'open' : 'closed'})`);
  const cT2 = await until(() => pageOf('?C'));
  if (cT2) {
    const c2 = cdp(cT2.webSocketDebuggerUrl); await c2.ready;
    const st = await until(() => c2.eval(`({typed: window.__typed, at: performance.timeOrigin,
        unloaded: localStorage.getItem('loaf379'), discarded: document.wasDiscarded})`), 4000);
    check(cT2.id === cT.id && st?.typed === 'kept' && st?.at === loadedAt && st?.unloaded === '' && !st?.discarded,
          `the closed window's page goes on in the other window as it was: not reloaded, unloaded or discarded (${JSON.stringify(st)}; loaded at ${loadedAt})`);
    c2.close();
  } else check(false, 'the closed window\'s page ?C is still there');
  const homeAt = await windowOf(st0.id);
  check(picturesBefore === 1 && homeAt === w1 && onScreen(await list(one)) === '?start' && (await pictures()).length === 0,
        `a tab pulled from the first window goes back there with its window's close, on screen in its picture's place (${picturesBefore} picture before; in window ${homeAt === w1 ? 'one' : homeAt}; on screen ${onScreen(await list(one))})`);
}

one.close(); two.close();
process.exit(failures ? 1 : 0);
