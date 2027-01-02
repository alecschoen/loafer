#!/usr/bin/env node
// The footer follows the lit space (LOAF-576, the maintainer's pick B). With seven
// spaces at the sidebar's 240 px, four icons fit: the row scrolls so the lit
// icon is in its middle, as far as the row's ends allow.
//
//   - by a swipe through all seven and back, a key (Ctrl+Alt+Right / Left),
//     and a click on an icon: once settled, the lit icon wholly in view, in
//     the middle of the row or at an end the row can't scroll past;
//   - every frame on the way: the drop, while it shows, inside the row --
//     before, from the fifth space on it ran on over the +, after an icon
//     out of view;
//   - the row glides there, not at once, and the lit icon is in view at the
//     end of every switch;
//   - a narrower row, and wide again, keep it in the middle;
//   - in a theme with the spaces' names there (LOAF-597), at each end of the
//     row nothing fades the first or the last name, and between them both
//     ends fade: after a glide too, which left the last one faded;
//   - with --loafer-no-animations the row is there at once, with no glide.
//
// Headless; swipes by DevTools' synthesizeScrollGesture, as in
// verify-space-swipe-motion.mjs.
//
//   node scripts/verify-footer-follow.mjs <chrome binary> <port>
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [bin, port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-footer-follow.mjs <chrome binary> <port>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
function cdp(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)),
    send: (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); setTimeout(() => pending.delete(i) && r({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}

const NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
const COLORS = ['#2f6fda', '#c0504d', '#2e8b57', '#7b52ab', '#b8860b', '#1e2b4a', '#8b3a62'];

// Where the row is: the lit icon's place against the row's, and the scroll's
// room. A glide under way shows in the icons' rects, as it should.
const ROW = `(() => {
  const bar = document.querySelector('#spaces'), on = bar.querySelector('.sp.on');
  const b = bar.getBoundingClientRect(), r = on?.getBoundingClientRect();
  const d = document.querySelector('.foot-drop'), dr = d?.classList.contains('on') ? d.getBoundingClientRect() : null;
  return {left: b.left, right: b.left + bar.clientWidth, scroll: bar.scrollLeft, max: bar.scrollWidth - bar.clientWidth,
          on: r ? [r.left, r.right] : null, drop: dr ? [dr.left, dr.right] : null,
          name: document.querySelector('.space-head')?.innerText.trim().split('\\n')[0],
          gliding: [...bar.querySelectorAll('.sp')].some(x => x.getAnimations().length > 0)};
})()`;

async function launch(extra, theme = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-footer-follow-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {folders_v2: true, favorites: [], next_id: 30,
    spaces: NAMES.map((name, i) => ({id: i + 1, name, emoji: '', color: COLORS[i], text: 'light', ...theme, folders: [], pins: []}))}}}));
  const logPath = path.join(profile, 'chrome.log'), log = fs.openSync(logPath, 'w');
  const child = spawn(bin, ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1200', '--enable-features=LoaferShell',
    '--disable-features=OptimizationHints,MediaRouter', '--no-sandbox', '--disable-gpu', '--password-store=basic', '--disable-audio-output', '--test-type',
    ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,1000', 'about:blank'], {stdio: ['ignore', log, log]});
  const gone = () => { child.kill('SIGKILL'); fs.rmSync(profile, {recursive: true, force: true}); };
  process.on('exit', gone);
  const target = await until(async () => (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 30000);
  if (!target) { check(false, 'the sidebar is up'); process.exit(1); }
  const c = cdp(target.webSocketDebuggerUrl); await c.ready; await sleep(2500);
  const quit = async () => {
    const v = await (await fetch(`${base}/json/version`)).json();
    const b = cdp(v.webSocketDebuggerUrl); await b.ready;
    await quitCleanly(child, logPath, check, '', () => b.send('Browser.close'));
    process.off('exit', gone); gone();
  };
  return {c, quit};
}

// Settled: the lit icon wholly in view, and in the middle unless the row
// is at an end.
function settledOk(s) {
  if (!s.on) return [false, 'no lit icon'];
  const inView = s.on[0] >= s.left - 1 && s.on[1] <= s.right + 1;
  const mid = (s.on[0] + s.on[1]) / 2 - (s.left + s.right) / 2;
  const atEnd = (s.scroll <= 1 && mid < 0) || (s.scroll >= s.max - 1 && mid > 0);
  return [inView && (Math.abs(mid) <= 2 || atEnd), `${s.name}: icon ${Math.round(s.on[0] - s.left)}-${Math.round(s.on[1] - s.left)} of ${Math.round(s.right - s.left)} px, ` +
          `scroll ${Math.round(s.scroll)} of ${Math.round(s.max)}, off the middle by ${Math.round(mid)}`];
}

const swipeAt = async c => c.eval(`(() => { const r = document.querySelector('body > .lists').getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - 60]; })()`);
const swipe = async (c, dir) => {
  const [x, y] = await swipeAt(c);
  const r = await c.send('Input.synthesizeScrollGesture', {x, y, xDistance: dir === 'L' ? -200 : 200, yDistance: 0, gestureSourceType: 'mouse', speed: 1600});
  return !!r?.result;
};
const key = async (c, right) => {
  const k = right ? {key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39} : {key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37};
  await c.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', modifiers: 2 | 1, ...k});
  await c.send('Input.dispatchKeyEvent', {type: 'keyUp', modifiers: 2 | 1, ...k});
};

// Animations on.
{
  console.log('>> animations on');
  const {c, quit} = await launch([]);
  const s0 = await c.eval(ROW);
  // The row cuts off what is outside it: the lit icon's shadow has its room
  // above and below, and the footer is no higher for it (LOAF-627).
  const room = await c.eval(`(() => { const q = s => document.querySelector(s), b = q('#spaces').getBoundingClientRect(), i = q('#spaces .sp.on').getBoundingClientRect(), f = q('footer'), g = f.getBoundingClientRect();
      const [, y, blur] = (getComputedStyle(q('#spaces .sp.on')).boxShadow.match(/-?[\\d.]+px/g) || []).map(parseFloat);
      return {above: i.top - b.top, below: b.bottom - i.bottom, needs: y + blur, high: g.height - parseFloat(getComputedStyle(f).paddingTop) - i.height, up: q('#spaces').scrollHeight - q('#spaces').clientHeight}; })()`);
  check(room.needs > 0 && room.below >= room.needs && room.above > 0 && room.high === 0 && room.up === 0,
        `the lit icon's shadow isn't cut off, and nothing moved for it (${JSON.stringify(room)})`);
  check(s0.max > 0, `seven spaces don't fit: the row scrolls (${Math.round(s0.max)} px of room)`);
  // Every frame: the drop's and the lit icon's place.
  await c.eval(`window.__f = []; (function f() { window.__f.push(${ROW}); requestAnimationFrame(f); })(); 1`);
  const frames = async () => JSON.parse(await c.eval('JSON.stringify(window.__f.splice(0))'));
  const ways = [['a swipe', d => swipe(c, d)], ['a key', d => key(c, d === 'L')]];
  for (const [how, go] of ways) {
    let at = 0, glides = 0, switches = 0, outside = 0, worst = '';
    await frames();
    for (const d of [...'LLLLLLRRRRRR']) {
      const before = await c.eval(ROW);
      await go(d);
      const next = Math.max(0, Math.min(NAMES.length - 1, at + (d === 'L' ? 1 : -1)));
      if (!await until(async () => (await c.eval(ROW)).name === NAMES[next], 3000)) worst ||= `${NAMES[next]} never came`;
      await until(async () => !(await c.eval(ROW)).gliding && !(await c.eval(ROW)).drop, 3000);
      await sleep(80);
      const s = await c.eval(ROW);
      const [ok, what] = settledOk(s);
      if (!ok && !worst) worst = what;
      if (next !== at) {
        switches++;
        const fs_ = await frames();
        // Nothing to glide when the row was at its end and stays there.
        const moved = Math.abs(s.scroll - before.scroll) >= 1;
        if (!moved || fs_.some(f => f.gliding)) glides++;
        for (const f of fs_) if (f.drop && (f.drop[0] < f.left - 1 || f.drop[1] > f.right + 1)) outside++;
      }
      at = next;
    }
    check(!worst, `${how}: settled, each space's icon is wholly in view, in the middle or at the row's end${worst ? ` (${worst})` : ''}`);
    check(switches === 12 && glides === switches, `${how}: the row glides with each switch (${glides} of ${switches})`);
    check(outside === 0, `${how}: the drop never leaves the row (${outside} frames outside)`);
  }
  // A click on an icon in view, one off the middle.
  {
    await c.eval(`document.querySelectorAll('#spaces .sp')[3].click(); 1`);
    await until(async () => (await c.eval(ROW)).name === 'Four', 3000);
    await until(async () => !(await c.eval(ROW)).gliding, 3000);
    await c.eval(`(() => { const bar = document.querySelector('#spaces'), on = bar.querySelector('.sp.on'); return on.nextElementSibling.click(); })()`);
    await until(async () => (await c.eval(ROW)).name === 'Five', 3000);
    await until(async () => !(await c.eval(ROW)).gliding, 3000);
    const [ok, what] = settledOk(await c.eval(ROW));
    check(ok, `a click on the next icon: in the middle (${what})`);
  }
  // A wider sidebar: still in the middle.
  {
    await c.eval(`document.querySelector('#spaces').style.maxWidth = '100px'; 1`);
    await sleep(300);
    const [ok, what] = settledOk(await c.eval(ROW));
    check(ok, `a narrower row: the lit icon still in the middle (${what})`);
    await c.eval(`document.querySelector('#spaces').style.maxWidth = ''; 1`);
    await sleep(300);
    const [ok2, what2] = settledOk(await c.eval(ROW));
    check(ok2, `wide again: still in the middle (${what2})`);
  }
  await quit();
}

// The names, in Oxford.
{
  console.log('>> the spaces by name');
  const {c, quit} = await launch([], {theme: 'oxford', look: 'oxford'});
  const FADE = `(() => { const bar = document.querySelector('#spaces'), b = bar.getBoundingClientRect(), all = [...bar.querySelectorAll('.sp')], first = all[0].getBoundingClientRect(), last = all.at(-1).getBoundingClientRect();
    return {before: bar.classList.contains('more-before'), after: bar.classList.contains('more-after'), cutBefore: first.left < b.left - 1, cutAfter: last.right > b.right + 1,
            gliding: all.some(x => x.getAnimations().length > 0)}; })()`;
  const wrong = [], seen = new Set();
  let at = 0;
  for (const d of [...'LLLLLLRRRRRR']) {
    await key(c, d === 'L');
    at += d === 'L' ? 1 : -1;
    if (!await until(async () => (await c.eval(ROW)).name === NAMES[at], 3000)) wrong.push(`${NAMES[at]} never came`);
    await sleep(100);
    await until(async () => !(await c.eval(FADE)).gliding, 3000);
    await sleep(120);
    const f = await c.eval(FADE);
    if (f.before !== f.cutBefore || f.after !== f.cutAfter) wrong.push(`${NAMES[at]} ${JSON.stringify(f)}`);
    seen.add(`${f.before}${f.after}`);
  }
  check(!wrong.length, `a name fades only where more follows${wrong.length ? `, but: ${wrong.join('; ')}` : ''}`);
  check(seen.has('truefalse') && seen.has('falsetrue'), `at both ends of the row (${[...seen].join(', ')})`);
  await quit();
}

// Animations off: there at once.
{
  console.log('>> --loafer-no-animations');
  const {c, quit} = await launch(['--loafer-no-animations']);
  let worst = '', glided = false;
  for (let i = 0; i < 5; i++) {
    await key(c, true);
    if (!await until(async () => (await c.eval(ROW)).name === NAMES[i + 1], 3000)) worst ||= `${NAMES[i + 1]} never came`;
    const s = await c.eval(ROW);
    glided ||= s.gliding;
    const [ok, what] = settledOk(s);
    if (!ok && !worst) worst = what;
  }
  check(!worst, `each switch: the lit icon in the middle at once${worst ? ` (${worst})` : ''}`);
  check(!glided, 'no glide');
  await quit();
}
process.exit(failures ? 1 : 0);
