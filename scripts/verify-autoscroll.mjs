#!/usr/bin/env node
// Platforms: linux win
// Middle-click autoscroll (LOAF-103): press the mouse wheel on a page and it
// scrolls toward the pointer -- held (stops on release) or clicked (stops on
// the next click) -- in all four directions. Not on a link, where a
// middle-click opens a tab, nor in text, where it pastes; and the switch in
// Loafer's Settings window (Look and feel) turns it off in open tabs, no
// reload.
//
//   node scripts/verify-autoscroll.mjs <devtools-port>
// Run by verify-sidebar.sh against a launch with a page open. The mouse is
// DevTools' Input.dispatchMouseEvent, which goes through the browser's input
// router like a real one -- autoscroll's fling runs browser-side.
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-autoscroll.mjs <port>'); process.exit(2); }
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
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const pageT = await until(async () => (await targets()).find(t => t.type === 'page' && /^https?:/.test(t.url || '')), 10000);
if (!pageT) { check(false, 'a page is up'); process.exit(1); }
const page = cdp(pageT.webSocketDebuggerUrl); await page.ready;
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await sleep(1500);

// A page larger than the window both ways, with a link and a text box, and
// the page scrolled into its middle so every direction has room.
const html = `<!doctype html><style>html,body{margin:0}
  #a{position:absolute;left:4200px;top:4200px;font:30px sans-serif}
  #t{position:absolute;left:4200px;top:4400px;width:300px;height:100px}</style>
  <div style="width:9000px;height:9000px"></div>
  <a id="a" href="${base}/json/version?linked">a link</a>
  <textarea id="t">${'line\\n'.repeat(80)}</textarea>`;
await page.send('Page.navigate', {url: 'data:text/html,' + encodeURIComponent(html)});
await until(() => page.eval(`document.readyState === 'complete'`));
await sleep(500);
const centre = async () => {
  await page.eval('window.scrollTo(3800, 3800), 1');
  await sleep(200);
};
const pos = () => page.eval('({x: scrollX, y: scrollY})');
const mouse = (type, x, y, button = 'none', clickCount = 0) =>
    page.send('Input.dispatchMouseEvent', {type, x, y, button, clickCount, buttons: button === 'middle' && type !== 'mouseReleased' ? 4 : 0});
const W = await page.eval('innerWidth'), H = await page.eval('innerHeight');
const [cx, cy] = [Math.round(W / 2), Math.round(H / 2)];

// Held: press, move away, and it scrolls that way while held; release stops.
async function held(dx, dy) {
  await centre();
  const before = await pos();
  await mouse('mouseMoved', cx, cy);
  await mouse('mousePressed', cx, cy, 'middle', 1);
  await sleep(100);
  for (let i = 1; i <= 5; i++) {
    await mouse('mouseMoved', cx + dx * i / 5, cy + dy * i / 5, 'middle');
    await sleep(40);
  }
  await sleep(700);
  const during = await pos();
  await mouse('mouseReleased', cx + dx, cy + dy, 'middle', 1);
  await sleep(300);
  const stopped = await pos();
  await sleep(500);
  const after = await pos();
  return {before, during, stopped, after};
}
const moved = (a, b, dx, dy) =>
    (dx > 0 ? b.x - a.x > 40 : dx < 0 ? a.x - b.x > 40 : Math.abs(b.x - a.x) < 5) &&
    (dy > 0 ? b.y - a.y > 40 : dy < 0 ? a.y - b.y > 40 : Math.abs(b.y - a.y) < 5);
for (const [name, dx, dy] of [['down', 0, 150], ['up', 0, -150], ['right', 150, 0], ['left', -150, 0]]) {
  const r = await held(dx, dy);
  check(moved(r.before, r.during, dx, dy),
        `held, the pointer moved ${name}: the page scrolls ${name} (${JSON.stringify(r.before)} -> ${JSON.stringify(r.during)})`);
  if (name === 'down') {
    check(Math.abs(r.after.y - r.stopped.y) < 5, `and releasing the wheel stops it (${r.stopped.y} -> ${r.after.y})`);
  }
}

// Clicked: press and release in place, then move -- it scrolls; a click stops.
{
  await centre();
  const before = await pos();
  await mouse('mouseMoved', cx, cy);
  await mouse('mousePressed', cx, cy, 'middle', 1);
  await sleep(50);
  await mouse('mouseReleased', cx, cy, 'middle', 1);
  await sleep(200);
  for (let i = 1; i <= 5; i++) {
    await mouse('mouseMoved', cx, cy + 30 * i);
    await sleep(40);
  }
  await sleep(700);
  const during = await pos();
  await mouse('mousePressed', cx, cy + 150, 'left', 1);
  await mouse('mouseReleased', cx, cy + 150, 'left', 1);
  await sleep(300);
  const stopped = await pos();
  await sleep(500);
  const after = await pos();
  check(during.y - before.y > 40 && Math.abs(after.y - stopped.y) < 5,
        `clicked: it keeps scrolling toward the pointer, and the next click stops it (${before.y} -> ${during.y}, then ${stopped.y} -> ${after.y})`);
}

// Not on a link: a middle-click there opens it in a new tab, as before.
{
  await page.eval('window.scrollTo(4000, 4000), 1');
  await sleep(200);
  const r = await page.eval(`(() => { const b = document.getElementById('a').getBoundingClientRect(); return {x: Math.round(b.x + 10), y: Math.round(b.y + b.height / 2)}; })()`);
  const tabsBefore = (await targets()).filter(t => t.type === 'page').length;
  const before = await pos();
  await mouse('mouseMoved', r.x, r.y);
  await mouse('mousePressed', r.x, r.y, 'middle', 1);
  await sleep(50);
  await mouse('mouseReleased', r.x, r.y, 'middle', 1);
  await sleep(100);
  await mouse('mouseMoved', r.x, r.y + 150);
  await sleep(700);
  const after = await pos();
  const opened = await until(async () => (await targets()).some(t => (t.url || '').endsWith('?linked')), 3000);
  check(Math.abs(after.y - before.y) < 5 && opened,
        `a middle-click on a link opens it in a new tab and doesn't scroll (${before.y} -> ${after.y}, tabs ${tabsBefore} -> ${(await targets()).filter(t => t.type === 'page').length})`);
  const linked = (await targets()).find(t => (t.url || '').endsWith('?linked'));
  if (linked) await br.send('Target.closeTarget', {targetId: linked.id});
  await br.send('Target.activateTarget', {targetId: pageT.id});
  await sleep(500);
}

// Not in text, where a middle-click pastes (Linux).
{
  await page.eval('window.scrollTo(4000, 4200), 1');
  await sleep(200);
  const r = await page.eval(`(() => { const b = document.getElementById('t').getBoundingClientRect(); return {x: Math.round(b.x + 100), y: Math.round(b.y + 50)}; })()`);
  const before = await page.eval(`({page: scrollY, box: document.getElementById('t').scrollTop})`);
  await mouse('mouseMoved', r.x, r.y);
  await mouse('mousePressed', r.x, r.y, 'middle', 1);
  await sleep(100);
  for (let i = 1; i <= 5; i++) {
    await mouse('mouseMoved', r.x, r.y + 30 * i, 'middle');
    await sleep(40);
  }
  await sleep(700);
  const after = await page.eval(`({page: scrollY, box: document.getElementById('t').scrollTop})`);
  await mouse('mouseReleased', r.x, r.y + 150, 'middle', 1);
  check(Math.abs(after.page - before.page) < 5 && Math.abs(after.box - before.box) < 5,
        `in a text box it doesn't start (page ${before.page} -> ${after.page}, box ${before.box} -> ${after.box})`);
}

// The setting: Loafer's Settings window has it, under Look and feel
// (LOAF-191), and turning it off stops it in the open tab without a reload.
// Its switch clicked, as a person clicks it.
{
  const flip = async want => {
    const sc = await openSettingsWindow(port, {group: 'look'});
    const state = await sc.eval(`(() => { const r = document.querySelector('#pref-middleClickAutoscroll-row');
        return r ? {label: r.querySelector('.row-label').textContent, checked: r.querySelector('.toggle').classList.contains('on')} : null; })()`);
    if (state && state.checked !== want) {
      await sc.eval(`document.querySelector('#pref-middleClickAutoscroll').click(), 1`);
    }
    await sleep(300);
    const after = await sc.eval(`document.querySelector('#pref-middleClickAutoscroll').classList.contains('on')`);
    await closeSettingsWindow(sc);
    return {state, ok: after === want};
  };
  const {state: toggle, ok} = await flip(false);
  check(!!toggle && toggle.checked === true, `Settings, Look and feel has the switch, on by default (${JSON.stringify(toggle)})`);
  await br.send('Target.activateTarget', {targetId: pageT.id});
  await sleep(1000);
  const r = await held(0, 150);
  check(ok === true && Math.abs(r.during.y - r.before.y) < 5,
        `switched off, it stops in the open tab without a reload (set: ${ok}, ${r.before.y} -> ${r.during.y})`);
  await flip(true);
  await br.send('Target.activateTarget', {targetId: pageT.id});
  await sleep(1000);
  const r2 = await held(0, 150);
  check(r2.during.y - r2.before.y > 40, `and back on, it works again (${r2.before.y} -> ${r2.during.y})`);
}

process.exit(failures ? 1 : 0);
