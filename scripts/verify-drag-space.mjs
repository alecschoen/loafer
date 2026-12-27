#!/usr/bin/env node
// Platforms: linux win
// Switching space mid-drag (LOAF-139). A dragged tab held in the band inside
// the sidebar's right edge switches to the next space -- after the hold, not
// before, and not when only passing through; held on, it goes on space by
// space and stops at the last. Held over a space's icon, it switches to that
// one, and let go on the icon it is dropped there. Dropped in a space, the
// tab is that space's; Esc goes back to the space the drag started in with
// nothing moved. A pin moves the same way. A link
// dragged from a page holds the same way and opens as a tab where it's
// dropped.
//
// A space's icon dragged among the others reorders them as it goes, the
// bottom bar staying put (LOAF-144); a link's drop slot is gone once its
// drag is over.
//
//   node scripts/verify-drag-space.mjs <devtools-port> <origin>
// Run by verify-sidebar.sh with three seeded spaces -- One, Two, Three --
// and a pin in One.
const [port, origin] = process.argv.slice(2);
if (!port || !origin) { console.error('usage: see the header'); process.exit(2); }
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
async function until(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sbT) { check(false, 'the sidebar is up'); process.exit(1); }
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;

const TODAY = '.today-list .tab:not(.pin-slot):not(.drop-slot)';
const today = () => sb.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim())`);
const pins = () => sb.eval(`[...document.querySelectorAll('.pinned-list .pin-slot')].map(r => r.querySelector('.t').textContent.trim())`);
const space = () => sb.eval(`document.querySelector('#spaces .sp.on')?.title || ''`);
const switchTo = async name => {
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === ${JSON.stringify(name)}).click(), 1`);
  await until(async () => (await space()) === name);
  await sleep(400);
};
const rowAt = sel => sb.eval(`(() => { const r = ${sel}; if (!r) return null; const b = r.getBoundingClientRect();
    return {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; })()`);
const tabRow = t => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith(${JSON.stringify(t)}))`;
const pinRow = t => `[...document.querySelectorAll('.pinned-list .pin-slot')].find(r => r.querySelector('.t').textContent.trim() === ${JSON.stringify(t)})`;
const width = () => sb.eval('innerWidth');
const m = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
const held = {button: 'left', buttons: 1};

// Press on |from|, then go through |path| ([x, y, ms-to-stay] ...).
async function press(from) {
  await m('mouseMoved', from.x, from.y);
  await m('mousePressed', from.x, from.y, {...held, clickCount: 1});
  await sleep(60);
  await m('mouseMoved', from.x + 10, from.y + 10, held);
  await sleep(60);
}
async function go(x, y, stay = 0) {
  await m('mouseMoved', x, y, held);
  if (stay) await sleep(stay);
}
const release = async (x, y) => { await m('mouseReleased', x, y, {button: 'left', buttons: 0, clickCount: 1}); await sleep(700); };

for (const t of ['a1', 'a2', 'a3']) await br.send('Target.createTarget', {url: `${origin}/json/version?${t}`});
await until(async () => (await today()).filter(t => /\?a\d$/.test(t)).length === 3, 8000);
await sleep(500);
check((await space()) === 'One', `the drags start in One (${await space()})`);
const W = await width();
const middleY = async t => (await rowAt(tabRow(t))).y;

// The next space peeking in during the hold.
const peeking = () => sb.eval(`(() => { const g = document.querySelector('.swipe-ghost');
    return !!g && document.body.classList.contains('swiping') && getComputedStyle(g).transform; })()`);

// Passing through the band: no switch.
let from = await rowAt(tabRow('?a2'));
await press(from);
await go(W - 10, from.y, 150);
await go(W / 2, from.y, 600);
check((await space()) === 'One', `passing through the right edge's band switches nothing (${await space()})`);
check(!(await peeking()), 'and once past, nothing peeks in any more');
// Held there: not before the hold, with the next space peeking in; then
// it slides in, and it's the space on screen.
await go(W - 10, from.y, 150);
const peek = await peeking();
check((await space()) === 'One' && !!peek && peek !== 'none',
      `held there, before the hold, the next space peeks in (${await space()}, ${peek})`);
check(!!peek && Math.abs(Number(/matrix\(1, 0, 0, 1, (-?[\d.]+)/.exec(peek)[1]) - (W - 40)) <= 4,
      `by 40px (${peek}, the sidebar ${W}px)`);
const slid = await until(async () => { const t = await peeking(); return t && /matrix\(1, 0, 0, 1, (-?\d+)/.exec(t) && Math.abs(Number(/matrix\(1, 0, 0, 1, (-?\d+)/.exec(t)[1])) < W - 60 && t; }, 1200);
check(!!slid, `after the hold, it slides in (${slid})`);
check(await until(async () => (await space()) === 'Two', 1500), `and then it is the space on screen (${await space()})`);
check(await sb.eval(`document.body.classList.contains('dragging')`), 'and the drag goes on');
// Dropped in Two's Today.
const y = await sb.eval(`Math.round(document.querySelector('.today-list').getBoundingClientRect().top + 20)`);
await go(W / 2, y, 300);
await release(W / 2, y);
check(await until(async () => (await today()).some(t => t.endsWith('?a2'))), `dropped in Two, the tab is Two's (${await today()})`);
await switchTo('One');
check(!(await today()).some(t => t.endsWith('?a2')), `and no longer One's (${await today()})`);

// Held on: space by space, the second switch after a longer hold, stopping
// at the last.
from = await rowAt(tabRow('?a3'));
await press(from);
await go(W - 10, from.y);
check(await until(async () => (await space()) === 'Two', 1200), `held on the edge, Two (${await space()})`);
await sleep(300);
check((await space()) === 'Two', `the next switch takes its own hold: still Two 300ms on (${await space()})`);
check(await until(async () => (await space()) === 'Three', 1200), `held on, Three (${await space()})`);
await sleep(1500);
check((await space()) === 'Three', `and it stops at the last (${await space()})`);
// Esc: back where it started, nothing moved.
await sb.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
await sb.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
await release(W / 2, from.y);
check(await until(async () => (await space()) === 'One'), `Esc goes back to One (${await space()})`);
check((await today()).some(t => t.endsWith('?a3')), `with the tab still One's (${await today()})`);

// Held over a space's icon: that space.
from = await rowAt(tabRow('?a3'));
const icon = await sb.eval(`(() => { const b = [...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Three').getBoundingClientRect();
    return {x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2)}; })()`);
await press(from);
await go(W / 2, (from.y + icon.y) / 2, 100);
await go(icon.x, icon.y, 150);
check(await sb.eval(`[...document.querySelectorAll('#spaces .sp.hop')].map(b => b.title).join()`) === 'Three',
      'Three\'s icon lights up');
check((await space()) === 'One', `over Three's icon, not before the hold (${await space()})`);
await sleep(700);
check(await until(async () => (await space()) === 'Three', 1000), `held there, Three (${await space()})`);
// Let go on the icon: dropped into Three, as onto a space in Arc.
await release(icon.x, icon.y);
check((await space()) === 'Three' && await until(async () => (await today()).some(t => t.endsWith('?a3'))),
      `let go on Three's icon, the tab is Three's (${await space()}: ${await today()})`);
await switchTo('One');

// A pin, into Two's pinned area.
const pin = await rowAt(pinRow('Pinned One'));
if (!pin) {
  check(false, 'the seeded pin');
} else {
  await press(pin);
  await go(W - 10, pin.y);
  // Off the edge once it's in, or it goes on to Three.
  check(await until(async () => (await space()) === 'Two', 1500), `a pin held on the edge switches too (${await space()})`);
  const py = await sb.eval(`Math.round(document.querySelector('.pinned-list').getBoundingClientRect().top + 6)`);
  await go(W / 2, py, 300);
  await release(W / 2, py);
  check(await until(async () => (await pins()).includes('Pinned One')), `dropped in Two's pinned area, it is Two's (${await pins()})`);
  await switchTo('One');
  check(!(await pins()).includes('Pinned One'), `and no longer One's (${await pins()})`);
}

// Let go while the next space is still sliding in (LOAF-228): the drop is
// for the space arriving. It used to be judged against the space sliding
// away -- its pinned area moved out from under the pointer -- and the pin
// was removed. Released the moment the switch's slide is seen under way:
// the picture of Two past its 40px peek. Two release runs in eight failed
// this way under the suite's load, before.
const late = await rowAt(pinRow('Pinned Late'));
if (!late) {
  check(false, 'the second seeded pin');
} else {
  const ly = await sb.eval(`Math.round(document.querySelector('.pinned-list').getBoundingClientRect().top + 6)`);
  // The switch back to One has a slide of its own: over before this starts,
  // or its picture reads as this one's.
  await until(async () => !(await sb.eval(`!!document.querySelector('.swipe-ghost')`)), 3000);
  await press(late);
  await go(W - 10, late.y);
  // Two's picture peeks in first, then slides the rest of the way.
  const ghostX = () => sb.eval(`(() => { const g = document.querySelector('.swipe-ghost');
      return g ? Math.abs(new DOMMatrix(getComputedStyle(g).transform).m41) : null; })()`);
  let peeked = false, sliding = false;
  for (const t0 = Date.now(); Date.now() - t0 < 3000 && !sliding;) {
    const x = await ghostX();
    peeked ||= x !== null && x >= W - 60;
    sliding = peeked && x !== null && x < W - 60;
  }
  check(sliding, 'held on the edge, the switch to Two slides in');
  await m('mouseMoved', W / 2, ly, held);
  const mid = await sb.eval(`!!document.querySelector('.swipe-ghost')`);
  await release(W / 2, ly);
  check(await until(async () => (await space()) === 'Two' && (await pins()).includes('Pinned Late')),
        `let go while it's still sliding in${mid ? '' : ' (it had landed)'}: the pin is Two's, not removed (${await space()}: ${await pins()})`);
  await switchTo('One');
  check(!(await pins()).includes('Pinned Late'), `and no longer One's (${await pins()})`);
}

// A link dragged from a page (the page's own drag events, as a real one
// brings them; headless has no desktop drag).
const link = `${origin}/json/version?link`;
const fire = (type, x, yy) => sb.eval(`(() => {
  window.__dt = window.__dt || (() => { const d = new DataTransfer(); d.setData('text/uri-list', ${JSON.stringify(link)});
      d.setData('text/html', '<a href="${link}">A link</a>'); return d; })();
  const el = document.elementFromPoint(${x}, ${yy}) || document.body;
  el.dispatchEvent(new DragEvent('${type}', {bubbles: true, cancelable: true, clientX: ${x}, clientY: ${yy}, dataTransfer: window.__dt}));
  return 1; })()`);
const ty = await middleY('?a1');
for (let i = 0; i < 20 && (await space()) !== 'Two'; i++) { await fire('dragover', W - 10, ty); await sleep(80); }
check(await until(async () => (await space()) === 'Two', 1000), `a link held on the edge switches too (${await space()})`);
const ly = await sb.eval(`Math.round(document.querySelector('.today-list').getBoundingClientRect().bottom - 10)`);
await fire('dragover', W / 2, ly);
await sleep(100);
await fire('drop', W / 2, ly);
check(await until(async () => (await today()).some(t => t.endsWith('?link'))), `dropped in Two's Today, it opens there as a tab (${await today()})`);
check((await space()) === 'Two', `and Two stays (${await space()})`);

// A link held on a space's icon until it switches, then let go there -- no
// drop and no leave reach the page, as in Alec's test -- ends when the
// pointer moves again: its slot and marks go, and the window goes back.
await switchTo('One');
const icon3 = await sb.eval(`(() => { const b = [...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Three').getBoundingClientRect();
    return {x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2)}; })()`);
await sb.eval('window.__dt = null, 1');
await fire('dragover', W / 2, ly);
check(await sb.eval(`!!document.querySelector('.today-list .drop-slot')`), 'a link over Today shows its slot');
for (let i = 0; i < 20 && (await space()) !== 'Three'; i++) { await fire('dragover', icon3.x, icon3.y); await sleep(80); }
check((await space()) === 'Three', `held on Three's icon, Three (${await space()})`);
await sleep(400);
await m('mouseMoved', icon3.x + 3, icon3.y - 40);
check(await until(async () => !(await sb.eval(`!!document.querySelector('.drop-slot, .drop-before, .drop-after, .drop-into')`)), 1500),
      'let go there with no drop, the next pointer move clears its slot and marks');
check(await until(async () => (await space()) === 'One', 2000), `and the window goes back to One (${await space()})`);

// Reordering the spaces' icons: the held one follows the pointer, fixed,
// and moves among the others as it goes; the bottom bar stays put. Let go,
// the order is the new one; Esc puts it back.
const order = () => sb.eval(`[...document.querySelectorAll('#spaces .sp[data-space]')].map(b => b.title).join()`);
const pill = t => sb.eval(`(() => { const b = [...document.querySelectorAll('#spaces .sp[data-space]')].find(b => b.title === ${JSON.stringify(t)}).getBoundingClientRect();
    return {x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), left: Math.round(b.left)}; })()`);
const footerBox = () => sb.eval(`JSON.stringify(document.querySelector('footer').getBoundingClientRect())`);
const o0 = await order();
const f0 = await footerBox();
const p3 = await pill('Three'), p1 = await pill('One');
await m('mouseMoved', p3.x, p3.y);
await m('mousePressed', p3.x, p3.y, {...held, clickCount: 1});
for (let i = 1; i <= 8; i++) { await m('mouseMoved', p3.x + (p1.left - 6 - p3.x) * i / 8, p3.y, held); await sleep(40); }
const mid = await sb.eval(`(() => { const g = document.querySelector('.sp.drag-ghost');
    return {ghost: !!g && getComputedStyle(g).position}; })()`);
check(mid.ghost === 'fixed', `the held icon follows the pointer, fixed (${JSON.stringify(mid)})`);
check((await footerBox()) === f0, `the bottom bar doesn't move (${f0} -> ${await footerBox()})`);
check((await order()) === 'Three,One,Two', `mid-drag it already sits where it will land (${await order()}, was ${o0})`);
await m('mouseReleased', p1.left - 6, p3.y, {button: 'left', buttons: 0, clickCount: 1});
await sleep(800);
check((await order()) === 'Three,One,Two' && (await space()) === 'One',
      `let go, that's the order, and the space on screen is unchanged (${await order()}, ${await space()})`);
const q1 = await pill('One'), q2 = await pill('Two');
await m('mouseMoved', q1.x, q1.y);
await m('mousePressed', q1.x, q1.y, {...held, clickCount: 1});
for (let i = 1; i <= 6; i++) { await m('mouseMoved', q1.x + (q2.x + 20 - q1.x) * i / 6, q1.y, held); await sleep(40); }
check((await order()) === 'Three,Two,One', `dragged past Two, One moves after it (${await order()})`);
await sb.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
await sb.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
check((await order()) === 'Three,One,Two', `Esc puts it back (${await order()})`);
await m('mouseReleased', q2.x + 20, q1.y, {button: 'left', buttons: 0, clickCount: 1});
await sleep(800);
check((await order()) === 'Three,One,Two', `and the order stays (${await order()})`);

process.exit(failures ? 1 : 0);
