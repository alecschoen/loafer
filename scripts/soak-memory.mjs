// Does Loafer leak over a long session? (LOAF-234, step 4 of LOAF-230.)
//
// Runs a Release build on a throwaway profile, headless, and repeats a round
// of ordinary use for --minutes (default 90):
//   - eight tabs opened in Home, four in Work, spaces switched back and forth;
//   - a tab pinned and unpinned (Ctrl+D);
//   - a split made from the command bar (Alt+Shift+N) and separated;
//   - a second window: a tab pulled into it from the first (which shows its
//     picture, LOAF-129), sent home by switching away (LOAF-386), the window
//     then closed with its tabs moved back (LOAF-379);
//   - the command bar opened and dismissed;
//   - then everything closed again but one tab, the spaces cleared.
// After each round, at that same rest point, it collects the sidebar's
// garbage and reads:
//   - "own" memory (Pss_Anon + Pss_Shmem + SwapPss, as measure-memory.mjs)
//     of the browser process, the top-chrome WebUI process (Loafer's
//     sidebar, command bar...), the GPU process, and all processes;
//   - the sidebar's JS heap and its DOM node count;
//   - how many frozen pictures (LOAF-129) still exist, over UI DevTools --
//     none should, at rest.
// Growth that doesn't level off is a leak to find. The summary compares the
// first and last ten minutes and fits a slope (MB an hour) after a warm-up;
// every sample goes to $LOAFER_LOG_DIR (default $HOME/src/.logs)/soak-<date>.json, and the sidebar's heap
// is snapshotted at the start and the end (soak-<date>-{start,end}.heapsnapshot)
// for a diff in DevTools' Memory panel.
//
//   node scripts/soak-memory.mjs <Release binary> <port> [--minutes 90]
//
// Release builds only, as measure-memory's: a Dev build's numbers mean little.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const MINUTES = +(opt('--minutes') || 90);
const [BIN, portArg] = args;
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const DAY = new Date().toISOString().slice(0, 10);
const LOGS = process.env.LOAFER_LOG_DIR || path.join(os.homedir(), 'src/.logs');
fs.mkdirSync(LOGS, {recursive: true});
const OUT = path.join(LOGS, `soak-${DAY}.json`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- pages: s1.test ... s40.test, each its own site ---------------------------------
http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>${host}</title><style>body{font:15px sans-serif;margin:24px}</style>` +
          `<h1>${host}</h1>${'<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>'.repeat(20)}`);
}).listen(PAGE_PORT, '127.0.0.1');
const site = n => `http://s${n}.test:${PAGE_PORT}/`;

// --- the browser ---------------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-soak-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#2fda85', folders: [], pins: []}]}}}));
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
  '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', '--disable-audio-output',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--ozone-override-screen-size=1920,1200',
  '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  site(0),
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  console.error('the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) for (const l of listeners) l(m);
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => { ws.addEventListener('open', r); ws.addEventListener('error', r); setTimeout(r, 15000); }),
             on: f => listeners.push(f), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sidebars = async () => (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
const firstSbT = await until(async () => (await sidebars())[0], 15000);
const sb = await attach(firstSbT);
await sleep(2000);
const pages = async () => (await targets()).filter(t => t.type === 'page' && /^http:\/\/s\d+\.test/.test(t.url || ''));

// --- actions ---------------------------------------------------------------------------
const key = async (c, modifiers, k, code, vk) => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
};
const ALT = 1, CTRL = 2, SHIFT = 8;
const clickRow = async (c, title) => {
  const at = await c.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t, .pinned-list .tab .t')]
      .find(e => e.textContent.trim() === ${JSON.stringify(title)})?.closest('.tab')?.getBoundingClientRect();
      return r ? {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)} : null; })()`);
  if (!at) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await c.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
  return true;
};
const space = name => sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === ${JSON.stringify(name)})?.click(), 1`);
const openTabs = async (from, count) => {
  for (let i = 0; i < count; i++) await br.send('Target.createTarget', {url: site(from + i)});
  await sleep(2500);
};
const activePage = async () => {
  for (const t of await pages()) {
    const c = await attach(t);
    const on = await c.eval(`document.visibilityState === 'visible'`);
    if (on) return c;
    c.close();
  }
  return null;
};
// The bar this window has open, if any.
const openBar = async () => {
  for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
    const c = await attach(t);
    if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
    c.close();
  }
  return null;
};
const failed = {};
const step = async (name, fn) => { try { await fn(); } catch (e) { failed[name] = (failed[name] || 0) + 1; } };

let round = 0;
async function useRound() {
  round++;
  const n0 = (round % 4) * 10 + 1;
  await step('home tabs', () => openTabs(n0, 8));
  await step('work tabs', async () => { await space('Work'); await sleep(800); await openTabs(n0 + 8, 4); });
  await step('switching', async () => { for (const s of ['Home', 'Work', 'Home']) { await space(s); await sleep(700); } });
  await step('pin', async () => {
    const p = await activePage();
    if (!p) throw new Error('no page');
    await key(p, CTRL, 'd', 'KeyD', 68); await sleep(900);
    await key(p, CTRL, 'd', 'KeyD', 68); await sleep(900);
    p.close();
  });
  await step('split', async () => {
    const p = await activePage();
    if (!p) throw new Error('no page');
    await key(p, ALT | SHIFT, 'N', 'KeyN', 78);
    const bar = await until(openBar, 5000);
    if (!bar) { p.close(); throw new Error('no bar'); }
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(site(n0 + 20))};
        i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await sleep(500);
    await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})), 1`);
    bar.close();
    await sleep(1500);
    await key(p, ALT | SHIFT, 'W', 'KeyW', 87);  // separate
    await sleep(900);
    p.close();
  });
  await step('second window', async () => {
    await br.send('Target.createTarget', {url: site(n0 + 30), newWindow: true});
    const twoSbT = await until(async () => (await sidebars()).find(t => t.id !== firstSbT.id), 8000);
    if (!twoSbT) throw new Error('no second sidebar');
    const two = await attach(twoSbT);
    await sleep(1500);
    // A tab of the first window, pulled into the second: its picture stays.
    const homeTitle = await sb.eval(`[...document.querySelectorAll('.today-list .tab.active .t')][0]?.textContent.trim()`);
    if (homeTitle) { await clickRow(two, homeTitle); await sleep(1500); }
    // Switched away there, it goes home (LOAF-386).
    await clickRow(two, `s${n0 + 30}.test`); await sleep(1500);
    // The window closed: its tabs move to the first (LOAF-379).
    const twoPage = (await pages()).find(t => t.url.startsWith(site(n0 + 30)));
    if (twoPage) { const c = await attach(twoPage); await key(c, CTRL | SHIFT, 'W', 'KeyW', 87); c.close(); }
    two.close();
    await until(async () => (await sidebars()).length === 1, 8000);
  });
  await step('command bar', async () => {
    await sb.eval(`document.querySelector('#urlopen')?.click(), 1`);
    const bar = await until(openBar, 5000);
    if (bar) {
      await bar.eval(`(() => { const i = document.getElementById('input'); i.value = '@tabs'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
      await sleep(600);
      await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})), 1`);
      bar.close();
    }
    await sleep(800);
  });
  await step('closing', async () => {
    // Back to the rest point: one tab, s0, in Home; Work emptied.
    for (const s of ['Work', 'Home']) {
      await space(s); await sleep(600);
      const p = await activePage();
      if (p) { await key(p, CTRL | SHIFT, 'K', 'KeyK', 75); await sleep(800); p.close(); }
    }
    for (const t of await pages()) {
      if (!t.url.startsWith(site(0))) await br.send('Target.closeTarget', {targetId: t.id});
    }
    if (!(await pages()).length) await br.send('Target.createTarget', {url: site(0)});
    await sleep(1500);
  });
}

// --- readings ----------------------------------------------------------------------------
function tree(root) {
  const kids = new Map();
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8');
      const ppid = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(+p);
    } catch {}
  }
  const out = [];
  const walk = p => { out.push(p); for (const k of kids.get(p) || []) walk(k); };
  walk(root);
  return out;
}
const own = pid => {
  try {
    const t = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const f = n => +(new RegExp(`^${n}:\\s+(\\d+) kB`, 'm').exec(t)?.[1] || 0);
    return (f('Pss_Anon') + f('Pss_Shmem') + f('SwapPss')) / 1024;
  } catch { return null; }
};
const cmdline = pid => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch { return ''; } };
// The top-chrome renderer's pid, from Chrome's trace metadata ("WebUI Top
// Renderer"), found again whenever that process is gone.
let topPid = 0;
async function findTopPid() {
  let done; const complete = new Promise(r => { done = r; });
  let found = 0;
  br.on(m => {
    if (m.method === 'Tracing.dataCollected') {
      for (const e of m.params.value) if (e.ph === 'M' && e.name === 'process_name' && e.args?.name === 'WebUI Top Renderer') found = e.pid;
    }
    if (m.method === 'Tracing.tracingComplete') done();
  });
  await br.send('Tracing.start', {traceConfig: {includedCategories: ['__metadata', 'toplevel']}, transferMode: 'ReportEvents'});
  await sleep(3000);
  await br.send('Tracing.end');
  await Promise.race([complete, sleep(8000)]);
  return found;
}
// The pictures' views (LOAF-391): each window keeps one, hidden, for the
// next picture; |shown| should be 0 at rest and |kept| not grow.
async function frozenPictures() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    const found = [];
    const walk = x => { const a = x.attributes || []; const k = a.indexOf('class'); if (k >= 0 && a[k + 1] === 'FrozenView') found.push(x.nodeId); (x.children || []).forEach(walk); };
    if (doc) walk(doc);
    let shown = 0;
    for (const id of found) {
      const props = ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: id})).result?.matchedCSSRules || []).flatMap(m => m.rule.style.cssProperties);
      if (props.some(p => p.name === 'Visible' && p.value === 'true')) shown++;
    }
    return {shown, kept: found.length};
  } finally { ui.close(); }
}
async function sample(t0) {
  await sb.send('HeapProfiler.collectGarbage');
  await sleep(1500);
  if (!topPid || own(topPid) === null) topPid = await findTopPid();
  const procs = tree(child.pid).map(pid => ({pid, own: own(pid), cmd: cmdline(pid)}))
      .filter(p => p.own !== null && !/utility-sub-type=\S*[Tt]racing/.test(p.cmd));
  const heap = (await sb.send('Runtime.getHeapUsage')).result || {};
  const r = {
    minute: +((Date.now() - t0) / 60000).toFixed(1), round,
    total: +procs.reduce((s, p) => s + p.own, 0).toFixed(1),
    browser: +(own(child.pid) || 0).toFixed(1),
    topChrome: +(own(topPid) || 0).toFixed(1),
    gpu: +(procs.find(p => /--type=gpu-process/.test(p.cmd))?.own || 0).toFixed(1),
    processes: procs.length,
    sidebarHeap: +((heap.usedSize || 0) / 1048576).toFixed(2),
    sidebarNodes: await sb.eval(`document.getElementsByTagName('*').length`),
    ...await frozenPictures().then(p => ({pictures: p.shown, picturesKept: p.kept})).catch(() => ({pictures: -1, picturesKept: -1})),
    tabs: (await pages()).length,
  };
  return r;
}
async function heapSnapshot(file) {
  const chunks = [];
  sb.on(m => { if (m.method === 'HeapProfiler.addHeapSnapshotChunk') chunks.push(m.params.chunk); });
  await sb.send('HeapProfiler.takeHeapSnapshot', {reportProgress: false});
  fs.writeFileSync(file, chunks.join(''));
}

// --- the soak -------------------------------------------------------------------------------
await sb.send('HeapProfiler.enable');
const samples = [];
const t0 = Date.now();
samples.push(await sample(t0));
console.log('start', JSON.stringify(samples[0]));
await heapSnapshot(path.join(LOGS, `soak-${DAY}-start.heapsnapshot`));
const save = () => fs.writeFileSync(OUT, JSON.stringify({binary: BIN, minutes: MINUTES, failed, samples}, null, 1));
while (Date.now() - t0 < MINUTES * 60000 && !exited) {
  await useRound();
  const s = await sample(t0);
  samples.push(s);
  save();
  if (round % 5 === 0) console.log(`round ${round}`, JSON.stringify(s), Object.keys(failed).length ? `failed: ${JSON.stringify(failed)}` : '');
}
await heapSnapshot(path.join(LOGS, `soak-${DAY}-end.heapsnapshot`));

// --- the summary ------------------------------------------------------------------------------
const keys = ['total', 'browser', 'topChrome', 'gpu', 'sidebarHeap', 'sidebarNodes', 'pictures', 'picturesKept', 'processes'];
const span = (from, to) => samples.filter(s => s.minute >= from && s.minute < to);
const mean = (xs, k) => xs.length ? xs.reduce((a, s) => a + s[k], 0) / xs.length : NaN;
const last = samples[samples.length - 1]?.minute || 0;
const first10 = span(5, 15), last10 = span(last - 10, last + 1);
// The slope after a 10-minute warm-up: least squares, per hour.
const slope = k => {
  const xs = samples.filter(s => s.minute >= 10);
  if (xs.length < 3) return NaN;
  const mx = mean(xs, 'minute'), my = mean(xs, k);
  const num = xs.reduce((a, s) => a + (s.minute - mx) * (s[k] - my), 0);
  const den = xs.reduce((a, s) => a + (s.minute - mx) ** 2, 0);
  return num / den * 60;
};
console.log(`\n${samples.length - 1} rounds over ${last} minutes; steps that failed: ${JSON.stringify(failed)}`);
console.log('metric          minutes 5-15   last 10   per hour after warm-up');
for (const k of keys) {
  console.log(`${k.padEnd(15)} ${mean(first10, k).toFixed(1).padStart(12)} ${mean(last10, k).toFixed(1).padStart(9)} ${slope(k).toFixed(2).padStart(12)}`);
}
console.log(`\nsamples: ${OUT}`);
save();
await br.send('Browser.close').catch(() => {});
await sleep(3000);
const crash = fs.readFileSync(LOG, 'utf8').split('\n').filter(l => /Check failed|Received signal|dangling/i.test(l));
console.log(crash.length ? `the browser's log:\n${crash.slice(0, 5).join('\n')}` : 'the browser quit with a clean log');
process.exit(0);
