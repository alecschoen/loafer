#!/usr/bin/env node
// A site's prompts grow out of where they point (LOAF-343), read from the
// window's own dumps. A permission prompt -- on the page's corner here, the
// sidebar hidden, so every edge measured is over the page -- grows from its
// anchor at its top left: caught mid-entrance, slowed eight times, it is
// partly faded in, its right and bottom edges short of where they settle and
// its top not below its place (grown from the corner, not the middle). Allow
// answers the page at once and the widget goes at once, while a picture of
// the prompt is still fading where it was; then nothing is left.
//
//   - --loafer-motion-scale=8: the grow (1.6 s) and the fade out (0.96 s);
//   - with --force-prefers-reduced-motion too: only the fades (0.96 s each),
//     the prompt at its full size throughout;
//   - --loafer-no-animations, as the suite runs: shown and gone at once.
//
//   node scripts/verify-prompt-motion.mjs <chrome binary> <port>
//
// Its own browser, three times; UI DevTools on <port>+1. Placement and the
// answers themselves are verify-permission-prompt's, under the suite.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {decodePng, diff, hex, rgb} from './lib/png.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const base = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000, every = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(every); }
  return null;
}
const DARK = '#1e2b4a';
const SEED = {loafer: {spaces: {folders_v2: true, favorites: [], next_id: 2, spaces: [
  {id: 1, name: 'Home', emoji: '', color: DARK, folders: [], pins: []}]}}};

// --- The browser ---------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-prompt-motion-'));
let child = null, exited = false, log = '', dumpDir = '';
async function launch(tag, extra) {
  const profile = path.join(TMP, tag);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(SEED));
  dumpDir = fs.mkdtempSync(path.join(TMP, `dump-${tag}-`));
  log = path.join(TMP, `chrome-${tag}.log`);
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,1000', '--ozone-override-screen-size=1920,1200', '--loafer-headless-prompts',
    `--ozone-dump-file=${dumpDir}`, ...extra, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000)) {
    check(false, `the browser came up (${tag})`); process.exit(1);
  }
}
async function quit(tag) {
  const b = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, log, check, tag, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
// Stopped by verify-sidebar.sh's time limit: the exit handler above still
// takes the browser down (LOAF-169).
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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
async function attach(match) {
  const t = await until(async () => (await targets()).find(match), 10000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}

// --- UI DevTools: the prompt's widget, its buttons, the window ----------------
async function ui(fn) {
  const c = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await c.ready;
  const doc = (await c.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const bounds = async n => (await c.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  try { return await fn({c, doc, attr, bounds}); } finally { c.close(); }
}
const isPrompt = (n, attr) => n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || '');
const prompt = () => ui(async ({doc, attr, bounds}) => {
  let widget = null;
  const walk = n => { if (!widget && isPrompt(n, attr)) widget = n; (n.children || []).forEach(walk); };
  walk(doc);
  return widget ? bounds(widget) : null;
});
// The prompt's rightmost button: Allow.
const allow = () => ui(async ({c, doc, attr, bounds}) => {
  const buttons = [];
  const walk = (n, inside) => {
    const here = inside || isPrompt(n, attr);
    if (here && attr(n, 'class') === 'MdTextButton') buttons.push(n);
    (n.children || []).forEach(ch => walk(ch, here));
  };
  walk(doc, false);
  const placed = [];
  for (const b of buttons) placed.push({b, r: await bounds(b)});
  placed.sort((x, y) => x.r.x - y.r.x);
  const pick = placed[placed.length - 1];
  if (!pick) return false;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await c.send('DOM.dispatchMouseEvent', {nodeId: pick.b.nodeId,
        event: {type, x: 5, y: 5, button: 'left', wheelDirection: 'none'}});
  }
  return true;
});
const views = () => ui(async ({doc, attr, bounds}) => {
  const found = {pages: []};
  const walk = n => {
    const cls = attr(n, 'class');
    if (cls === 'VerticalTabStripRegionView' && !found.region) found.region = n;
    if (cls === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const out = {region: await bounds(found.region), win: await bounds(found.win)};
  for (const p of found.pages) { const b = await bounds(p); if (b.width) out.page = b; }
  return out;
});

// --- Window dumps ----------------------------------------------------------------
// The window's newest frame written at or after `since` (ms since the epoch),
// and when. Headless draws only when something draws (LOAF-130): an
// animation does; otherwise a dot in the page's corner, there and gone,
// makes it.
async function frameSince(page, since, ms = 3000) {
  const end = Date.now() + ms;
  let nudged = Date.now();
  while (Date.now() < end) {
    const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
        .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs}))
        .filter(x => x.t >= since).sort((a, b) => b.t - a.t);
    for (const d of files) {
      try {
        const img = decodePng(fs.readFileSync(path.join(dumpDir, d.f)));
        if (img.width >= 1000) return {img, at: d.t};
      } catch {}
    }
    if (Date.now() - nudged > 500) {
      nudged = Date.now();
      await page.eval(`(() => { const d = document.createElement('div');
          d.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;background:rgba(0,0,0,.02)';
          document.body.append(d); requestAnimationFrame(() => requestAnimationFrame(() => d.remove())); return 1; })()`);
    }
    await sleep(40);
  }
  return null;
}
// The colour most of a box is.
function mostly(px, x0, x1, y0, y1) {
  const count = new Map();
  for (let y = Math.round(y0); y < y1; y += 2) for (let x = Math.round(x0); x < x1; x += 3) {
    const h = hex(px(x, y)); count.set(h, (count.get(h) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
// What a dump shows of the prompt at `box` (its widget's settled bounds, in
// screen coordinates): the colour inside it, the page's beside it, and the
// prompt's right, bottom and top edges -- the first pixel, walking in from
// the page, at least half-way from the page's colour to the prompt's. Half
// way passes over the shadow, at any opacity; the walks run over the page.
function measure(frame, box, v) {
  const px = (x, y) => frame.img.px(Math.round(x) - v.win.x, Math.round(y) - v.win.y);
  const inside = rgb(mostly(px, box.x + 40, box.x + box.width - 60, box.y + 40, box.y + box.height - 50));
  const midY = box.y + box.height / 2, colX = box.x + box.width - 60;
  const page = px(box.x + box.width + 40, midY);
  const half = diff(inside, page) / 2;
  const walk = (x, y, dx, dy, n) => {
    for (let i = 0; i < n; i++) if (diff(px(x + dx * i, y + dy * i), page) > half) return Math.round(dx ? x + dx * i : y + dy * i);
    return null;
  };
  const topFrom = Math.max(box.y - 10, v.page.y + 3);
  return {inside: hex(inside), page: hex(page), half,
          right: walk(box.x + box.width + 20, midY, -1, 0, box.width / 2),
          bottom: walk(colX, box.y + box.height + 20, 0, -1, box.height / 2),
          top: walk(colX, topFrom, 0, 1, box.height / 2)};
}

// --- One launch ------------------------------------------------------------------
// expect: 'grow' (the full motion), 'fade' (reduced motion), 'none' (off).
async function run(tag, extra, expect) {
  console.log(`>> ${tag}`);
  await launch(tag, extra);
  const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  const page = await attach(t => t.type === 'page' && !(t.url || '').startsWith('chrome://'));
  if (!sidebar || !page) { check(false, 'the sidebar and a page are up'); await quit(tag); return; }
  await until(() => sidebar.eval(`!!document.getElementById('toggle-sidebar')`));
  await sleep(1000);
  // The sidebar hidden: the prompt on the page's corner, over the page.
  await sidebar.eval(`document.getElementById('toggle-sidebar').click(), 1`);
  await until(async () => (await views()).region.width < 40);
  await page.send('Page.navigate', {url: `${base}/json/version?${tag}`});
  await until(async () => (await page.eval('document.readyState')) === 'complete' &&
                          (await page.eval('location.href')).startsWith(base));
  // A blank page: nothing of the JSON beside the prompt, where the walks run.
  await page.eval(`document.body.replaceChildren(), document.body.style.margin = '0', 1`);
  await sleep(800);
  const v = await views();

  const asked = Date.now();
  await page.eval(`window.__n = 'pending'; Notification.requestPermission().then(r => window.__n = r); 1`);
  const box = await until(prompt, 8000, 40);
  const seen = Date.now();
  check(!!box, `a permission prompt shows (${JSON.stringify(box)})`);
  if (!box) { await quit(tag); return; }
  // A third of the way into the slowed grow, well clear of its first
  // frames, where it's too faint to measure.
  const first = await frameSince(page, seen + 350);
  // Settled: past the slowed grow (1.6 s).
  await sleep(expect === 'none' ? 300 : 2600);
  const settled = await frameSince(page, Date.now());
  if (!first || !settled) { check(false, 'window dumps'); await quit(tag); return; }
  const a = measure(first, box, v), b = measure(settled, box, v);
  const firstAt = Math.round(first.at - asked);
  console.log(`     asked at 0, seen at ${seen - asked} ms; first frame at ${firstAt} ms ${JSON.stringify(a)}, settled ${JSON.stringify(b)}`);
  check(diff(rgb(b.inside), rgb(DARK)) <= 3, `settled, the prompt is the space's colour (${b.inside}, the space ${DARK})`);
  check(b.right !== null && b.bottom !== null && b.top !== null, `its edges are found over the page (right ${b.right}, bottom ${b.bottom}, top ${b.top})`);
  const near = (x, y, n = 2) => x !== null && y !== null && Math.abs(x - y) <= n;
  if (expect === 'grow') {
    check(diff(rgb(a.inside), rgb(DARK)) > 3 && diff(rgb(a.inside), rgb(a.page)) > 3,
          `${firstAt} ms in, it is partly faded in (${a.inside}, between the page's ${a.page} and ${DARK})`);
    check(a.right !== null && b.right !== null && a.right <= b.right - 3,
          `and short of its size: its right edge ${a.right}, settling at ${b.right}`);
    check(a.bottom !== null && b.bottom !== null && a.bottom <= b.bottom - 3,
          `its bottom edge ${a.bottom}, settling at ${b.bottom}`);
    check(a.top !== null && b.top !== null && a.top <= b.top + 1,
          `grown from its anchor at the top left, not the middle: its top ${a.top}, not below ${b.top}`);
  } else if (expect === 'fade') {
    check(diff(rgb(a.inside), rgb(DARK)) > 3 && diff(rgb(a.inside), rgb(a.page)) > 3,
          `${firstAt} ms in, it is partly faded in (${a.inside}, between the page's ${a.page} and ${DARK})`);
    check(near(a.right, b.right) && near(a.bottom, b.bottom) && near(a.top, b.top),
          `at its full size throughout: edges ${a.right}/${a.bottom}/${a.top}, settled ${b.right}/${b.bottom}/${b.top}`);
  } else {
    check(diff(rgb(a.inside), rgb(DARK)) <= 3 && near(a.right, b.right) && near(a.bottom, b.bottom),
          `its first frame is the settled prompt (${a.inside}, edges ${a.right}/${a.bottom}, settled ${b.right}/${b.bottom})`);
  }

  // Allow: the answer and the widget at once; the picture fades.
  await sleep(400);
  const clicked = Date.now();
  check(await allow(), 'Allow is there');
  const gone = await until(async () => !(await prompt()), 3000, 20);
  const goneAt = Date.now() - clicked;
  const granted = await until(async () => (await page.eval('window.__n')) === 'granted', 3000, 20);
  const grantedAt = Date.now() - clicked;
  // A frame from after the close: the one written as the widget goes can
  // still be the last one drawn with it.
  const out = await frameSince(page, clicked + goneAt + 150);
  check(!!gone && goneAt < 900, `Allow closes the widget at once (gone ${goneAt} ms after the click)`);
  check(!!granted, `and answers the page (${await page.eval('window.__n')}, ${grantedAt} ms after the click)`);
  if (out) {
    const c = measure(out, box, v);
    const outAt = Math.round(out.at - clicked);
    if (expect === 'none') {
      check(diff(rgb(c.inside), rgb(b.page)) <= 10, `gone from the window at once (${c.inside} at ${outAt} ms, the page ${b.page})`);
    } else {
      check(diff(rgb(c.inside), rgb(DARK)) > 3 && diff(rgb(c.inside), rgb(b.page)) > 10,
            `its picture still fading where it was, ${outAt} ms after the click (${c.inside}, between ${DARK} and the page's ${b.page})`);
    }
  } else {
    check(false, 'a window dump after the click');
  }
  await sleep(1500);
  const after = await frameSince(page, Date.now());
  const d = after && measure(after, box, v);
  check(!!d && diff(rgb(d.inside), rgb(b.page)) <= 10, `then nothing is left of it (${d && d.inside}, the page ${b.page})`);
  sidebar.close(); page.close();
  await quit(tag);
}

await run('slowed', ['--loafer-motion-scale=8'], 'grow');
await run('reduced', ['--loafer-motion-scale=8', '--force-prefers-reduced-motion'], 'fade');
await run('off', ['--loafer-no-animations'], 'none');

fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
