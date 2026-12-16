#!/usr/bin/env node
// A dragged-out window is forgotten on a restart (LOAF-124): it has a space
// of its own that is never saved, and the session leaves it out. A restart
// brings back the main window alone, without the tab that went out, while
// tabs dragged from such a window into the main one come back there -- one
// that went out and back, and one that only ever lived out there, with its
// page. And a second normal window, sharing the main one's list, is merged
// into it: a restart opens one window, with every tab (LOAF-129).
//
// Two phases, run against one profile by verify-sidebar.sh:
//   node scripts/verify-breakout-restart.mjs <devtools-port> setup <origin>
//   node scripts/verify-breakout-restart.mjs <devtools-port> check <origin>
const [port, phase, origin] = process.argv.slice(2);
if (!port || !phase || !origin) { console.error('usage: see the header'); process.exit(2); }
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
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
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
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${phase}: ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const windowOf = async id => (await br.send('Browser.getWindowForTarget', {targetId: id})).result?.windowId;
async function windowCount() {
  const ids = new Set();
  for (const t of await targets()) {
    if (t.type === 'page' && /^(https?:|about:blank)/.test(t.url || '')) ids.add(await windowOf(t.id));
  }
  ids.delete(undefined);
  return ids.size;
}
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');
const seen = new Set();
async function newSidebar() {
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !seen.has(t.id)));
  if (!t) return null;
  seen.add(t.id);
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}

const TODAY = '.today-list .tab:not(.pin-slot)';
const row = t => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith(${JSON.stringify(t)}))`;
const listed = c => c.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim())`);
const centre = (c, t) => c.eval(`(() => { const r = (${row(t)}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)}; })()`);
// Press on |t| in |c|'s sidebar and carry it out past the window's right
// edge; |over| runs there, before the release.
async function dragOut(c, t, over) {
  const from = await centre(c, t);
  const m = (type, x, y, extra = {}) => c.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
  await m('mouseMoved', from.x, from.y);
  await m('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
  await sleep(150);
  for (let i = 1; i <= 16; i++) {
    await m('mouseMoved', from.x + Math.round((3000 - from.x) * i / 16), from.y, {button: 'left', buttons: 1});
    await sleep(30);
  }
  await sleep(400);
  if (over) await over();
  await m('mouseReleased', 3000, from.y, {button: 'left', buttons: 0, clickCount: 1});
  await sleep(1000);
}
// Carried out of |c|'s window and dropped on |main|'s sidebar, above |at|'s
// row: headless has no desktop drag, so the drop is the page's own events,
// as a real one brings them (see verify-tearout.mjs).
async function dragInto(c, t, main, at) {
  const p = await main.eval(`(() => { const r = (${row(at)}).getBoundingClientRect(); return {x: Math.round(r.left + 40), y: Math.round(r.top + 4)}; })()`);
  const fire = type => main.eval(`document.elementFromPoint(${p.x}, ${p.y}).dispatchEvent(new DragEvent('${type}',
      {bubbles: true, cancelable: true, clientX: ${p.x}, clientY: ${p.y}, dataTransfer: new DataTransfer()})), 1`);
  await dragOut(c, t, async () => { await fire('dragover'); await sleep(300); await fire('drop'); await sleep(800); });
}

const main = await newSidebar();
if (!main) { check(false, 'the sidebar'); process.exit(1); }

if (phase === 'setup') {
  for (const t of ['A', 'B', 'C']) await br.send('Target.createTarget', {url: `${origin}/json/version?${t}`});
  await until(async () => (await listed(main)).filter(t => /\?[ABC]$/.test(t)).length === 3);
  await sleep(500);
  // B out, into a window of its own.
  await dragOut(main, '?B');
  const b = await newSidebar();
  await until(() => b.eval(`!!${row('?B')}`));
  // A tab that only ever lives out there: B duplicated from that window's
  // menu -- the copy opens beside it -- and sent to ?E.
  const known = new Set((await targets()).map(t => t.id));
  await b.eval(`(() => { const r = ${row('?B')}; const x = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: x.left + 20, clientY: x.top + 5})); return 1; })()`);
  await sleep(150);
  await b.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === 'Duplicate').click(), 1`);
  const copy = await until(async () => (await targets()).find(t => !known.has(t.id) && t.type === 'page'));
  const cc = cdp(copy.webSocketDebuggerUrl); await cc.ready;
  await cc.send('Page.navigate', {url: `${origin}/json/version?E`});
  cc.close();
  await until(() => b.eval(`!!${row('?E')}`));
  // C out and back again.
  await dragOut(main, '?C');
  const c = await newSidebar();
  await until(() => c.eval(`!!${row('?C')}`));
  await dragInto(c, '?C', main, '?A');
  await dragInto(b, '?E', main, '?A');
  const here = await listed(main);
  check(['?A', '?C', '?E'].every(t => here.some(x => x.endsWith(t))) && !here.some(x => x.endsWith('?B')),
        `the main window lists A, C and E, not B (${here.join(', ')})`);
  // A second normal window, with a tab of its own.
  await br.send('Target.createTarget', {url: `${origin}/json/version?F`, newWindow: true});
  await until(async () => (await windowCount()) === 4);
  await until(async () => (await listed(main)).some(x => x.endsWith('?F')));
  check(await windowCount() === 4, `with B's and C's windows open beside it, and a second normal window (${await windowCount()} windows)`);
  // Give the session writer time to flush, then quit the way a user does.
  await sleep(3000);
  await br.send('Browser.close');
  process.exit(failures ? 1 : 0);
}

// check: the main window alone, with what it had.
await until(async () => (await listed(main)).length >= 3, 10000);
await sleep(1500);
const here = await listed(main);
const pages = (await targets()).filter(t => t.type === 'page').map(t => t.url);
check(await windowCount() === 1, `one window comes back (${await windowCount()})`);
check(['?A', '?C', '?E'].every(t => here.some(x => x.endsWith(t))) && !here.some(x => x.endsWith('?B')),
      `the main window, with A, C and E -- the tab that lived only out there too -- and not B (${here.join(', ')})`);
check(here.some(x => x.endsWith('?F')),
      `and the second normal window's tab: the two came back as one window (${here.join(', ')})`);
check(!pages.some(u => u.endsWith('?B')), `B, gone with its window, isn't open anywhere (${pages.join(', ')})`);
const spaces = await main.eval(`({names: [...document.querySelectorAll('#spaces .sp')].map(b => b.title),
    head: document.querySelector('#space-head .space-name').textContent.trim()})`);
check(spaces.names.join() === 'Home' && spaces.head === 'Home', `the saved spaces only (${JSON.stringify(spaces)})`);
process.exit(failures ? 1 : 0);
