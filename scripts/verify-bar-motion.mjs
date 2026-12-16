#!/usr/bin/env node
// The command bar's and site controls' motion (LOAF-339, LOAF-340), slowed
// eight times with --loafer-motion-scale=8 so the frames can be caught:
//
//   - the bar's card fades in from 0.97 as it opens: in the window dumps, a
//     point in the field's middle is part-way from the page's colour to the
//     card's while one just inside its edge, outside the shrunk card, lags;
//   - its first rows drop in one after another: their animations 30 ms
//     (240 slowed) apart, opacity and a 4 px drop, the first row more opaque
//     than the last mid-way; typing after that animates nothing;
//   - Escape fades it out before it closes: part-way frames, and its page
//     still visible for most of the slowed 120 ms;
//   - site controls grow in from 0.94 about their button: a point under the
//     button part-way while one at the panel's bottom lags; a switch's knob
//     is caught between its two places; a permission's new choice slides its
//     pill over from the old one.
//
// Then reduced motion (--force-prefers-reduced-motion): fades only -- the
// card's middle and edge in step, the rows fading together with no drop, the
// knob straight to its place, Escape still fading out. And
// --loafer-no-animations, as the suite runs: Escape closes the bar at once,
// nothing animates, the knob jumps.
//
//   node scripts/verify-bar-motion.mjs <chrome binary> <port> [<ui-devtools-port>]
//
// Its own browser, three times; UI DevTools on <port>+1 unless given.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex} from './lib/png.mjs';

const [BIN, portArg, uiArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const UI_PORT = uiArg ? +uiArg : PORT + 1;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SCALE = 8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000, every = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(every); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-bar-motion-'));
const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false, DUMP = '';
// The origin's notifications allowed, so site controls list a permission
// with choices to slide between (as verify-sidebar.sh seeds it).
const SEED = {profile: {content_settings: {exceptions: {notifications: {[`${ORIGIN},*`]: {setting: 1}}}}}};
async function launch(extra, name) {
  const profile = path.join(TMP, name);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(SEED));
  DUMP = path.join(TMP, `${name}-dump`);
  fs.mkdirSync(DUMP);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...extra, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`, '--ozone-override-screen-size=1920,1200', `--ozone-dump-file=${DUMP}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000', `${ORIGIN}/json/version`,
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`${ORIGIN}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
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
const targets = async () => (await (await fetch(`${ORIGIN}/json/list`)).json());
async function attach(match, ms = 10000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}
async function closeBrowser(label) {
  const br = cdp((await (await fetch(`${ORIGIN}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  await quitCleanly(child, LOG, check, label, () => br.send('Browser.close'));
}
async function key(target, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
                                                 windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}

// Bounds on screen from UI DevTools: the popups (WebUIBubbleView, by
// width: the bar's 640, site controls' 320), the page and the window.
async function screenBounds() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {bubbles: [], pages: []};
  const walk = n => {
    const c = attr(n, 'class');
    if (c === 'WebUIBubbleView') found.bubbles.push(n);
    if (c === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.window) found.window = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {bubbles: []};
  for (const n of found.bubbles) { const r = await b(n); if (r?.width > 100) out.bubbles.push(r); }
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) out.page = r; }
  if (found.window) out.window = await b(found.window);
  ui.close();
  return out;
}

// The window's dump (--ozone-dump-file): N.png a window, rewritten every
// frame; the browser window's is the one 1000+ px wide, and the popups are
// drawn into it. Recorded as written -- the PNG only, decoded afterwards.
function mainDump() {
  for (const f of fs.readdirSync(DUMP).filter(f => /^\d+\.png$/.test(f))) {
    try { if (decodePng(fs.readFileSync(path.join(DUMP, f))).width >= 1000) return path.join(DUMP, f); } catch {}
  }
  return null;
}
function record(file) {
  const frames = [];
  let on = true, seen = '';
  const loop = (async () => {
    while (on) {
      try {
        const st = fs.statSync(file);
        const stamp = `${st.mtimeMs}:${st.size}`;
        if (stamp !== seen) { seen = stamp; frames.push({t: Date.now(), buf: fs.readFileSync(file)}); }
      } catch {}
      await sleep(5);
    }
  })();
  return {stop: async () => { on = false; await loop; return frames; }};
}
function decoded(frames) {
  const out = [];
  for (const f of frames) { try { out.push({t: f.t, img: decodePng(f.buf)}); } catch {} }
  return out;
}
// How far a point is from colour `p` towards colour `f`, 0 to 1, on the
// channel where they differ most; null where they are too alike to tell.
function progress(c, p, f) {
  let ch = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(f[i] - p[i]) > Math.abs(f[ch] - p[ch])) ch = i;
  if (Math.abs(f[ch] - p[ch]) < 60) return null;
  return (c[ch] - p[ch]) / (f[ch] - p[ch]);
}
// Two points through a change recorded from `from` to `to` (the frames
// before and after it): for each frame in between, how far each point has
// got. Points are on screen; `win` is the window's place.
function track(frames, win, a, b, before, after) {
  const at = (img, [x, y]) => img.px(Math.round(x - win.x), Math.round(y - win.y));
  const pa = at(before, a), fa = at(after, a), pb = at(before, b), fb = at(after, b);
  const rows = frames.map(f => ({t: f.t, a: progress(at(f.img, a), pa, fa), b: progress(at(f.img, b), pb, fb)}));
  return {rows, colours: `a ${hex(pa)} -> ${hex(fa)}, b ${hex(pb)} -> ${hex(fb)}`,
          tellable: progress(fa, pa, fa) !== null && progress(fb, pb, fb) !== null};
}
const part = v => v !== null && v > 0.15 && v < 0.85;
const fmt = rows => rows.filter(r => part(r.a) || part(r.b)).slice(0, 6)
    .map(r => `${r.a?.toFixed(2)}/${r.b?.toFixed(2)}`).join(' ');

// Records the window through `act`, from a frame before it to one `settle`
// ms after; returns the frames in between and the two ends.
async function through(act, settle) {
  const file = mainDump();
  if (!file) return null;
  const rec = record(file);
  await sleep(300);
  const t0 = Date.now();
  const result = await act();
  await sleep(settle);
  const all = decoded(await rec.stop());
  const before = all.filter(f => f.t < t0).at(-1)?.img;
  const after = all.at(-1)?.img;
  return {before, after, frames: all.filter(f => f.t >= t0), result};
}

// The bar's page records the animations started in it (its module runs
// once: the page is kept between openings, so this stays put).
const HOOK = `(() => {
  if (window.__anims) return true;
  window.__anims = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function(keyframes, options) {
    window.__anims.push({el: this, cls: String(this.className), t: performance.now(),
        delay: options?.delay ?? 0, duration: options?.duration, fill: options?.fill,
        props: [...new Set((keyframes || []).flatMap(k => Object.keys(k)))].filter(p => p !== 'offset').sort()});
    return animate.call(this, keyframes, options);
  };
  return true;
})()`;
const rowAnims = c => c.eval(`window.__anims.filter(a => a.cls.split(' ').includes('match')).map(({el, ...a}) => a)`);
// Only rows still in the list: on a Release build a first render (only "All
// history") and the next one can come within a millisecond, and the row the
// second render replaced was counted with its rows as one batch -- a seventh
// animation at the slot of another, gaps "0,240,..." (2026-10-24, 156).
const liveRowAnims = c => c.eval(`window.__anims.filter(a => a.cls.split(' ').includes('match') && a.el.isConnected).map(({el, ...a}) => a)`);
const opacities = c => c.eval(`[...document.querySelectorAll('#results .match')].map(r => +getComputedStyle(r).opacity)`);
const visible = c => c.eval(`document.visibilityState === 'visible'`);

// Pages for @history to list, then the tab back on the first.
async function visitSome(page, n) {
  for (let i = 1; i <= n; i++) {
    const u = `${ORIGIN}/json/version?motion${i}`;
    await page.send('Page.navigate', {url: u});
    await until(() => page.eval(`location.href === ${JSON.stringify(u)} && document.readyState === 'complete'`));
    await sleep(200);
  }
}

// One launch's checks. `kind`: 'full', 'reduced' or 'off'.
async function run(kind) {
  const slowed = kind !== 'off';
  const page = await attach(t => t.type === 'page' && (t.url || '').startsWith(`${ORIGIN}/json/version`));
  const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!page || !sidebar) { check(false, 'the page and the sidebar are up'); return; }
  await until(() => sidebar.eval(`!!document.querySelector('.newtab')`));
  await visitSome(page, 4);
  await sleep(800);

  // -- the bar: first opening (Ctrl+H: @history, rows to drop in) ---------
  await key(page, 'h', 'KeyH', 72, 2);
  const bar = await attach(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
  if (!bar || !await until(() => visible(bar))) { check(false, 'Ctrl+H opens the command bar'); return; }
  await until(async () => (await opacities(bar)).length >= 3, 5000);
  await sleep(slowed ? 3000 : 800);
  const open = await screenBounds();
  const card = open.bubbles.find(r => r.width > 500);
  const win = open.window ?? {x: 0, y: 0};
  if (!card) { check(false, `the bar's popup is found (${JSON.stringify(open)})`); return; }
  const mid = [card.x + card.width / 2, card.y + 24];
  const edge = [card.x + 3, card.y + 24];

  // -- Escape: faded out first, then closed --------------------------------
  {
    let hiddenAfter = null;
    const rec = await through(async () => {
      const t0 = Date.now();
      await key(bar, 'Escape', 'Escape', 27);
      if (await until(async () => !await visible(bar), 5000, 10)) hiddenAfter = Date.now() - t0;
    }, 500);
    if (kind === 'off') {
      check(hiddenAfter !== null && hiddenAfter < 250,
            `--loafer-no-animations: Escape closes the bar at once (${hiddenAfter} ms)`);
    } else {
      const length = 120 * SCALE;
      check(hiddenAfter !== null && hiddenAfter >= length * 0.6,
            `Escape fades the bar out before it closes: its page shown ${hiddenAfter} ms (the fade ${length})`);
      if (rec?.before && rec.after) {
        // From the card (before) to the page (after): part-way frames.
        const tr = track(rec.frames, win, mid, edge, rec.before, rec.after);
        check(tr.tellable && tr.rows.some(r => part(r.a)),
              `frames part-way through the fade-out (${fmt(tr.rows) || 'none'}; ${tr.colours})`);
      } else {
        check(false, 'the window dumps were read through the fade-out');
      }
    }
  }

  // -- reopened: the card fades in, the rows drop in -----------------------
  await bar.eval(HOOK);
  await bar.eval(`window.__anims.length = 0, 1`);
  const samples = [];
  const rec = await through(async () => {
    await key(page, 'h', 'KeyH', 72, 2);
    const end = Date.now() + (slowed ? 4800 : 1200);
    while (Date.now() < end) {
      try { samples.push(await opacities(bar)); } catch {}
      await sleep(25);
    }
  }, slowed ? 800 : 300);
  const anims = (await (kind === 'off' ? rowAnims : liveRowAnims)(bar)) || [];
  if (kind === 'off') {
    check(anims.length === 0, `--loafer-no-animations: no row animates (${anims.length})`);
  } else if (!rec?.before || !rec.after) {
    check(false, 'the window dumps were read through the entrance');
  } else {
    const tr = track(rec.frames, win, mid, edge, rec.before, rec.after);
    const between = tr.rows.filter(r => part(r.a));
    check(tr.tellable && between.length > 0,
          `the card fades in: frames with its middle part-way (${fmt(tr.rows) || 'none'}; ${tr.colours})`);
    if (kind === 'full') {
      check(between.some(r => r.b !== null && r.a - r.b > 0.15),
            `and grows from 0.97: just inside its edge lags its middle (${fmt(tr.rows)})`);
    } else {
      check(between.length > 0 && between.every(r => r.b !== null && Math.abs(r.a - r.b) < 0.12),
            `reduced motion: no growing, its edge and middle in step (${fmt(tr.rows)})`);
    }
    // One render's rows, started together: the fullest such batch (the
    // first render may have had only "All history", the pages a moment
    // later, carrying on on the same clock).
    // A render's calls follow each other within a fraction of a ms; two
    // renders a few ms apart are two batches.
    const batches = [];
    for (const a of anims) {
      const b = batches.at(-1);
      if (b && a.t - b.at(-1).t < 1) b.push(a); else batches.push([a]);
    }
    const first = (batches.sort((x, y) => y.length - x.length)[0] || []).sort((x, y) => x.delay - y.delay);
    const gaps = first.slice(1).map((a, i) => Math.round(a.delay - first[i].delay));
    if (kind === 'full') {
      check(first.length >= 3 && gaps.every(g => g === 30 * SCALE) &&
            first.every(a => a.props.join() === 'opacity,transform' && a.duration === 150 * SCALE && a.fill === 'backwards'),
            `its first rows drop in one after another, ${30 * SCALE} ms apart, fading and moving (${first.length} rows, gaps ${gaps.join()}; ${JSON.stringify(first[0])})`);
      check(samples.some(s => s.length >= 3 && s[0] - s.at(-1) > 0.25),
            `mid-way the first row is more opaque than the last (${JSON.stringify(samples.find(s => s.length >= 3 && s[0] - s.at(-1) > 0.25) || samples.at(-1))})`);
    } else {
      check(first.length >= 3 && gaps.every(g => g === 0) &&
            first.every(a => a.props.join() === 'opacity' && a.duration <= 120 * SCALE),
            `reduced motion: the rows fade in together, no drop (${first.length} rows, gaps ${gaps.join()}; ${JSON.stringify(first[0])})`);
    }
    check(samples.at(-1)?.every(o => o === 1), `then every row is fully drawn (${JSON.stringify(samples.at(-1))})`);
  }
  // Typing draws at once: nothing more animates.
  {
    const had = ((await rowAnims(bar)) || []).length;
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = 'motion';
        i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await sleep(1500);
    const now = ((await rowAnims(bar)) || []).length;
    check((await opacities(bar)).length > 0 && now === had, `typing redraws the rows without animating them (${had} -> ${now})`);
  }
  await key(bar, 'Escape', 'Escape', 27);
  await until(async () => !await visible(bar), 5000);
  bar.close();
  await sleep(600);

  // -- site controls: grown from their button ------------------------------
  const chip = await sidebar.eval(`(() => { const r = document.querySelector('#urlchip').getBoundingClientRect();
      return {right: screenX + r.right}; })()`);
  const scRec = await through(() => sidebar.eval(`document.querySelector('#site-controls').click(), 1`), slowed ? 2500 : 600);
  const panel = await attach(t => (t.url || '').startsWith('chrome://loafer-sitecontrols'));
  if (!panel) { check(false, 'the site-controls panel opens'); }
  const sb = await screenBounds();
  const box = sb.bubbles.find(r => r.width > 200 && r.width < 500);
  if (panel && box && kind !== 'off') {
    // Only its right end lies over the page; the rest is over the sidebar,
    // the same colour. Under the button's line near the top, and at the
    // bottom: the bottom is outside the shrunk panel at first.
    const x = box.x + box.width - 8;
    const top = [x, box.y + 10], bottom = [x, box.y + box.height - 6];
    if (!sb.page || x < sb.page.x + 4) {
      check(false, `the panel reaches over the page to be measured (${JSON.stringify({box, page: sb.page})})`);
    } else if (!scRec?.before || !scRec.after) {
      check(false, 'the window dumps were read through the panel opening');
    } else {
      const tr = track(scRec.frames, sb.window ?? {x: 0, y: 0}, top, bottom, scRec.before, scRec.after);
      const between = tr.rows.filter(r => part(r.a));
      check(tr.tellable && between.length > 0, `site controls fade in (${fmt(tr.rows) || 'none'}; ${tr.colours})`);
      if (kind === 'full') {
        check(between.some(r => r.b !== null && r.a - r.b > 0.15),
              `and grow from 0.94 about their button: the bottom lags the top (${fmt(tr.rows)}; button at x ${chip?.right - 13})`);
      } else {
        check(between.length > 0 && between.every(r => r.b !== null && Math.abs(r.a - r.b) < 0.12),
              `reduced motion: no growing, top and bottom in step (${fmt(tr.rows)})`);
      }
    }
  } else if (!box) {
    check(false, `the site-controls popup is found (${JSON.stringify(sb.bubbles)})`);
  }

  if (panel) {
    // A switch: "Keep this site's data", shown and flipped here for the
    // look of it (nothing is sent): its knob caught between its places.
    const knob = `(() => { const t = getComputedStyle(document.querySelector('#keep .switch'), '::after').transform;
        const m = /matrix\\(([^)]*)\\)/.exec(t); return m ? +m[1].split(',')[4] : 0; })()`;
    await panel.eval(`(() => { const k = document.querySelector('#keep'); k.dataset.wasHidden = k.hidden;
        k.hidden = false; k.setAttribute('aria-checked', 'false'); getComputedStyle(k.querySelector('.switch'), '::after').transform;
        k.setAttribute('aria-checked', 'true'); return 1; })()`);
    await sleep(slowed ? 300 : 50);
    const caught = await panel.eval(knob);
    await sleep(slowed ? 1500 : 100);
    const end = await panel.eval(knob);
    if (kind === 'full') {
      check(caught > 0.5 && caught < 11.5 && end === 12, `a switch's knob slides: caught at ${caught} px of 12, then ${end}`);
    } else {
      check(caught === 12 && end === 12, `${kind === 'off' ? '--loafer-no-animations' : 'reduced motion'}: the knob goes straight over (${caught}, ${end})`);
    }
    if (kind === 'reduced') {
      const fade = await panel.eval(`getComputedStyle(document.querySelector('#keep .switch')).transitionDuration`);
      check(fade === `${0.12 * SCALE}s`, `and its track's colour still fades, over the reduced ${120 * SCALE} ms (${fade})`);
    }
    await panel.eval(`(() => { const k = document.querySelector('#keep'); k.setAttribute('aria-checked', 'false');
        k.hidden = k.dataset.wasHidden === 'true'; return 1; })()`);

    // A permission's choice: notifications, allowed (seeded), made Block.
    await panel.eval(`document.querySelector('#perms > .item')?.click(), 1`);
    const opened = await until(() => panel.eval(`!!document.querySelector('#perms .seg button[data-value="block"]')`), 3000);
    if (!opened) {
      check(false, 'the notifications permission opens its choices');
    } else {
      await panel.eval(`document.querySelector('#perms .seg button[data-value="block"]').click(), 1`);
      const seen = [];
      const stop = Date.now() + (slowed ? 1500 : 800);
      while (Date.now() < stop) {
        const s = await panel.eval(`(() => { const p = document.querySelector('#perms .seg .seg-pill');
            return p ? {transform: getComputedStyle(p).transform, opacity: +getComputedStyle(p).opacity} : null; })()`);
        if (s) seen.push(s);
        await sleep(30);
      }
      await sleep(slowed ? 1500 : 300);
      const left = await panel.eval(`({pill: !!document.querySelector('.seg-pill'), sliding: !!document.querySelector('.sliding'),
          on: document.querySelector('#perms .seg button.on')?.dataset.value})`);
      if (kind === 'full') {
        check(seen.some(s => s.transform !== 'none'), `the choice's pill slides over from Allow to Block (${JSON.stringify(seen.slice(0, 3))})`);
      } else if (kind === 'reduced') {
        check(seen.length > 0 && seen.every(s => s.transform === 'none') && seen.some(s => s.opacity < 1),
              `reduced motion: the pill fades in at Block, no slide (${JSON.stringify(seen.slice(0, 3))})`);
      } else {
        check(seen.length === 0, `--loafer-no-animations: no pill slides (${seen.length})`);
      }
      check(!left.pill && !left.sliding && left.on === 'block', `then Block is chosen, nothing left over (${JSON.stringify(left)})`);
    }
    await key(panel, 'Escape', 'Escape', 27);
    panel.close();
  }
  page.close();
  sidebar.close();
}

console.log(`>> --loafer-motion-scale=${SCALE}`);
await launch([`--loafer-motion-scale=${SCALE}`], 'full');
await run('full');
await closeBrowser('full motion');

console.log(`>> --force-prefers-reduced-motion --loafer-motion-scale=${SCALE}`);
await launch(['--force-prefers-reduced-motion', `--loafer-motion-scale=${SCALE}`], 'reduced');
await run('reduced');
await closeBrowser('reduced motion');

console.log('>> --loafer-no-animations');
await launch(['--loafer-no-animations'], 'off');
await run('off');
await closeBrowser('no animations');

fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
