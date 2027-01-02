#!/usr/bin/env node
// A tab opened behind (LOAF-376, the maintainer's A1 and D1): a link opened with a
// middle-click lands in the list unseen, so its row arrives lit in the pill's
// shade and fades to what it is; the tab on screen and the list's scroll stay
// as they were. A link opened in front (Ctrl+Shift+click) gets nothing. With
// the sidebar hidden, a short bar shows in the middle of the hot zone for a
// moment and goes -- seen in the window dumps, frame after frame -- and
// nowhere else along the edge.
// Animations on (the fade is one); then under reduced motion the same fades,
// nothing moving.
//
//   node scripts/verify-tab-behind.mjs <chrome binary> <port>
//
// Its own browser, twice, with window dumps.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const luma = p => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-tab-behind-'));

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
// The sidebar's region's bounds over UI DevTools.
async function region() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
    let node = null;
    const walk = n => {
      const a = n.attributes || []; const i = a.indexOf('class');
      if (!node && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') node = n;
      (n.children || []).forEach(walk);
    };
    walk(doc);
    return (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: node.nodeId})).result?.boundsInScreen;
  } finally { ui.close(); }
}
// The newest whole window dump, if newer than |since|.
function frame(dump, since = 0) {
  const files = fs.readdirSync(dump).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dump, f)).mtimeMs, s: fs.statSync(path.join(dump, f)).size}))
      .filter(x => x.s > 20000 && x.t > since).sort((a, b) => b.t - a.t);
  try { return files[0] ? decodePng(fs.readFileSync(path.join(dump, files[0].f))) : null; } catch { return null; }
}

// The pages, served here: a page may not open a data: URL from a link.
const server = http.createServer((req, res) => {
  const name = req.url.slice(1) || 'start';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(name === 'start'
    ? `<title>start</title><body style='margin:0;background:#f1efec'>` +
      ['behind', 'front', 'hidden'].map(n => `<a id=${n} href='/${n}' style='display:block;padding:20px'>${n}</a>`).join('')
    : `<title>${name}</title>${name}`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

async function run(reduced) {
  console.log(`>> a tab opened behind${reduced ? ', reduced motion' : ''}`);
  const tag = reduced ? 'r' : 'a';
  const profile = path.join(TMP, `p${tag}`), dump = path.join(TMP, `d${tag}`);
  fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
  fs.mkdirSync(dump);
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, next_id: 5, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#14d6d6', folders: [], pins: []}]}}}));
  const log = path.join(TMP, `${tag}.log`);
  let exited = false;
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', ...(reduced ? ['--force-prefers-reduced-motion'] : []),
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--force-device-scale-factor=1',
    '--ozone-override-screen-size=2400,1600', `--ozone-dump-file=${dump}`,
    `${ORIGIN}/start`,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', () => { exited = true; });
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); return;
  }
  const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await br.ready;
  const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
  const sbT = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  const pgT = await until(async () => (await targets()).find(x => x.type === 'page' && (x.title === 'start')));
  const sb = cdp(sbT.webSocketDebuggerUrl), pg = cdp(pgT.webSocketDebuggerUrl);
  await sb.ready; await pg.ready;
  await until(() => sb.eval(`!!document.querySelector('.today-list .tab.active')`));
  // Every row lit, by its title, and when: rows come and go, so a log.
  await sb.eval(`(() => {
    window.__lit = [];
    new MutationObserver(ms => { for (const m of ms) {
      const el = m.target;
      if (el.classList?.contains('tab') && el.classList.contains('behind') && !(m.oldValue || '').includes('behind'))
        window.__lit.push({k: el.dataset.key, at: performance.now()});
      if (el.classList?.contains('tab') && !el.classList.contains('behind') && (m.oldValue || '').includes('behind'))
        window.__lit.push({k: el.dataset.key, off: performance.now()});
    } }).observe(document.body, {subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true});
    // A row lit by its title, now: lit, its title had yet to arrive.
    window.__litFor = title => {
      const row = [...document.querySelectorAll('.tab')].find(t => t.querySelector('.t')?.textContent === title);
      return row ? window.__lit.filter(l => l.k === row.dataset.key) : [];
    };
    return 1; })()`);
  const sbState = () => sb.eval(`({active: document.querySelector('.tab.active .t')?.textContent,
      scroll: document.querySelector('#lists').scrollTop,
      titles: [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent)})`);
  // A real click on the page: the link's middle, with |button| and |modifiers|.
  const click = async (id, button, modifiers = 0) => {
    const r = await pg.eval(`(() => { const b = document.getElementById('${id}').getBoundingClientRect(); return {x: b.left + 30, y: b.top + b.height / 2}; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await pg.send('Input.dispatchMouseEvent', {type, x: r.x, y: r.y, button, buttons: type === 'mousePressed' ? (button === 'middle' ? 4 : 1) : 0, clickCount: 1, modifiers});
    }
  };

  // Once the row has the page's title: read before it arrived, the row still
  // showed its address, and "the tab on screen" seemed to change by itself.
  const pageTitle = await pg.eval(`document.title`);
  const before = await until(async () => { const s = await sbState(); return s.active === pageTitle ? s : null; }, 4000)
      || await sbState();
  await click('behind', 'middle');
  const got = await until(async () => {
    const s = await sbState();
    return s.titles.includes('behind') ? s : null;
  });
  const lit = await until(() => sb.eval(`window.__litFor('behind').find(l => l.at) || null`), 3000);
  check(!!got && !!lit, `a middle-clicked link's tab arrives with its row lit (${JSON.stringify(got?.titles)}, ${JSON.stringify(lit)})`);
  check(!!got && got.active === before.active && got.scroll === before.scroll,
        `the tab on screen and the list's scroll as they were (${before.active} -> ${got?.active}, scroll ${before.scroll} -> ${got?.scroll})`);
  // Drawn: lit in the pill's shade at first, then not.
  const shade = await sb.eval(`(() => { const r = [...document.querySelectorAll('.tab')].find(t => t.querySelector('.t')?.textContent === 'behind');
      return r && {lit: r.classList.contains('behind'), bg: getComputedStyle(r).backgroundColor,
                   pill: getComputedStyle(document.body).getPropertyValue('--pill').trim(),
                   anim: r.getAnimations().map(a => a.animationName + ' ' + a.effect.getComputedTiming().duration)}; })()`);
  check(!!shade && shade.lit && shade.anim.some(a => a.startsWith('behind 1800')) && shade.bg !== 'rgba(0, 0, 0, 0)',
        `it fades from the pill's shade over 1.8 s (${JSON.stringify(shade)})`);
  const off = await until(() => sb.eval(`window.__litFor('behind').find(l => l.off) || null`), 4000);
  check(!!off && !!lit && off.off - lit.at > 1500 && off.off - lit.at < 2600,
        `and is itself again after it (${off && lit ? Math.round(off.off - lit.at) : '?'} ms)`);

  // In front: shown, so no light.
  await click('front', 'left', 2 | 8);  // Ctrl+Shift
  const front = await until(async () => { const s = await sbState(); return s.active === 'front' ? s : null; });
  await sleep(600);
  const frontLit = await sb.eval(`window.__litFor('front').length > 0`);
  check(!!front && !frontLit, `a link opened in front shows its tab and lights nothing (${front?.active}, lit ${frontLit})`);
  // Back to the page with the links.
  await sb.eval(`[...document.querySelectorAll('.tab')].find(t => t.querySelector('.t')?.textContent === 'start')?.click(), 1`);
  await until(async () => (await sbState()).active === 'start');

  // Hidden: the hot zone's mark.
  const hidden = await until(async () => {
    const r = await region();
    if (r && r.width < 50) return r;
    await sb.eval(`document.querySelector('#toggle-sidebar').click(), 1`);
    await sleep(1200);
    return null;
  }, 15000);
  check(!!hidden, `the sidebar hidden (${JSON.stringify(hidden)})`);
  if (hidden) {
    await sleep(1500);  // the page settled, no frames coming
    const base = frame(dump);
    // The dump's x = 0 is the window's left edge, as the hot zone's.
    // The brightest pixel across the hot zone at |y|: the columns of the
    // window's first 40 px that are the margin's colour at rest, not the
    // page's (where the zone starts depends on the window's shadow room).
    const near = (a, b, t = 10) => a.every((v, i) => Math.abs(v - b[i]) <= t);
    const zoneXs = base ? [...Array(40).keys()].filter(x => near(base.px(x, Math.round(base.height / 2)), [0x14, 0xd6, 0xd6])) : [];
    const pick = (img, y) => {
      let best = img.px(zoneXs[0] ?? 0, y);
      for (const x of zoneXs) { const p = img.px(x, y); if (luma(p) > luma(best)) best = p; }
      return best;
    };
    const midY = base ? Math.round(base.height / 2) : 0;
    const restMid = base && pick(base, midY), restTop = base && pick(base, Math.round(base.height * 0.15));
    // The page asks for a frame now and then while the mark is up: the dump
    // is rewritten only when one comes.
    await pg.eval(`(() => { let n = 0; const f = () => { document.body.style.outline = (n++ % 2) ? '0px solid transparent' : '0px solid rgba(0,0,0,0)'; if (n < 200) requestAnimationFrame(f); }; f(); return 1; })()`);
    const t0 = Date.now();
    await click('hidden', 'middle');
    const seen = [];
    let last = 0;
    while (Date.now() - t0 < 3200) {
      const img = frame(dump, last);
      if (img) {
        last = Date.now() - 30;
        seen.push({at: Date.now() - t0, mid: pick(img, midY), top: pick(img, Math.round(img.height * 0.15)),
                   above: pick(img, midY - 40)});
      }
      await sleep(60);
    }
    const lit = seen.filter(s => luma(s.mid) > luma(restMid) + 25);
    check(zoneXs.length >= 8 && !!restMid && lit.length > 0 && lit[0].at < 900,
          `a tab opened behind with the sidebar hidden lights the middle of the hot zone (x ${zoneXs[0]}-${zoneXs[zoneXs.length - 1]}, ${hex(restMid || [0, 0, 0])} at rest; ${seen.length} frames, ${lit.length} lit, first at ${lit[0]?.at} ms: ${lit.slice(0, 3).map(s => hex(s.mid)).join(' ')})`);
    check(seen.every(s => Math.abs(luma(s.top) - luma(restTop)) < 8 && Math.abs(luma(s.above) - luma(restMid)) < 8),
          `a short bar, not the whole edge (above it ${[...new Set(seen.map(s => hex(s.above)))].slice(0, 4).join(' ')}, near the top ${[...new Set(seen.map(s => hex(s.top)))].slice(0, 4).join(' ')})`);
    const end = frame(dump) || base;
    check(!!end && Math.abs(luma(pick(end, midY)) - luma(restMid)) < 6 && (!lit.length || lit[lit.length - 1].at < 2400),
          `and gone again after a moment (last lit at ${lit[lit.length - 1]?.at} ms, now ${end ? hex(pick(end, midY)) : '?'})`);
    const hiddenTabs = await until(async () => { const s = await sbState(); return s.titles.includes('hidden') ? s : null; });
    check(!!hiddenTabs && hiddenTabs.active === 'start', `the tab is in the list behind, the page on screen unchanged (${hiddenTabs?.active})`);
  }
  sb.close(); pg.close();
  await quitCleanly(child, log, check, `tab behind${reduced ? ' (reduced)' : ''}`, () => br.send('Browser.close'));
}

await run(false);
await run(true);
server.close();
if (!process.env.KEEP) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} tab-behind check(s) failed` : '\nall tab-behind checks passed');
process.exit(failures ? 1 : 0);
