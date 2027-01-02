#!/usr/bin/env node
// What Loafer's memory goes to (LOAF-231): the first step of LOAF-230.
//
// Launches a Release build on a throwaway profile, headless, once per
// workload, and reads each process's PSS (/proc/<pid>/smaps_rollup: shared
// pages split fairly, unlike RSS). Every process is labelled by what it
// runs -- browser, GPU, utility (by its sub-type), Loafer's own WebUI pages
// (sidebar, command bar, ...), web pages, extensions, a spare renderer --
// from Chrome's own trace metadata (process names, and each renderer's page
// titles, as chrome://tracing shows them) and the process's command line.
//
// Workloads, served locally so every run sees the same pages:
//   empty    the window as it opens
//   tabs10   10 ordinary pages, each its own site
//   tabs30   30 pages: 10 in each of 3 spaces (one window without Loafer)
//   heavy    one page with thousands of nodes, big canvases and animation
// Each waits for its pages to load, settles 20 s, and keeps the median of
// three readings 5 s apart.
//
//   node scripts/measure-memory.mjs <chrome binary> <port> [--baseline]
//        [--only empty,tabs10,...] [--out file.json] [--compare old.json]
//        [--disable <Feature>]...
//
// --baseline launches the same binary with --disable-features=LoaferShell:
// Chromium's own window, no sidebar, command bar or spaces -- the difference
// is what Loafer's UI costs. Writes $LOAFER_LOG_DIR (default $HOME/src/.logs)/memory-<date>-<mode>.json
// unless --out says otherwise; --compare prints the change per workload and
// kind against an earlier run. Release builds only: a Dev build's
// component libraries and DCHECKs give numbers that mean little.
//
// Two numbers per process (LOAF-230): PSS, and "own" -- Pss_Anon +
// Pss_Shmem + SwapPss, the memory that is the process's alone. PSS splits
// the binary's shared code across every process mapping it, so it reads
// tens of MB lower while another browser runs from the same binary (the
// maintainer's own Loafer, from out/Release): own doesn't move with that, and
// is what --compare goes by when both runs have it.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); return i >= 0 ? (args.splice(i, 1), true) : false; };
const opt = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const BASELINE = flag('--baseline');
const ONLY = (opt('--only') || 'empty,tabs10,tabs30,heavy').split(',');
const COMPARE = opt('--compare');
// --disable <Feature>: one more feature off, for an experiment (merged into
// --disable-features: Chrome takes only the last of a repeated switch).
const EXTRA_OFF = []; for (let v; (v = opt('--disable'));) EXTRA_OFF.push(v);
const MODE = (BASELINE ? 'baseline' : 'loafer') + EXTRA_OFF.map(f => `-no${f}`).join('');
const OUT = opt('--out') || path.join(process.env.LOAFER_LOG_DIR || path.join(os.homedir(), 'src/.logs'), `memory-${new Date().toISOString().slice(0, 10)}-${MODE}.json`);
const [BIN, portArg] = args;
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- The pages ------------------------------------------------------------------
// s1.test ... s30.test all reach this server; each is its own site, so each
// gets its own renderer, as real browsing does.
const ordinary = name => `<!doctype html><title>${name}</title><style>
body{font:15px/1.5 sans-serif;max-width:820px;margin:24px auto}
.card{display:inline-block;width:180px;height:120px;margin:6px;border-radius:8px}
</style><h1>${name}</h1>${'<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>'.repeat(30)}
${Array.from({length: 12}, (_, i) => `<div class=card style="background:linear-gradient(${i * 30}deg,hsl(${i * 30},70%,60%),hsl(${i * 30 + 90},70%,40%))"></div>`).join('')}
<script>let n=0;setInterval(()=>{document.title='${name}';n++},1000)</script>`;
const heavy = `<!doctype html><title>heavy</title><style>
.c{display:inline-block;width:40px;height:20px;margin:1px;background:#89a;animation:p 2s infinite alternate}
@keyframes p{to{opacity:.4}}</style><h1>heavy</h1><div id=g></div><script>
const g=document.getElementById('g');
for(let i=0;i<6000;i++){const d=document.createElement('div');d.className='c';d.textContent=i;g.append(d)}
for(let i=0;i<8;i++){const c=document.createElement('canvas');c.width=c.height=1600;const x=c.getContext('2d');
  for(let j=0;j<400;j++){x.fillStyle='hsl('+(j*7)+',60%,50%)';x.fillRect(Math.random()*1600,Math.random()*1600,120,120)}
  document.body.append(c)}
</script>`;
const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(req.url.startsWith('/heavy') ? heavy : ordinary(`Page ${host}`));
}).listen(PAGE_PORT, '127.0.0.1');
const site = n => `http://s${n}.test:${PAGE_PORT}/`;

// --- DevTools -----------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) for (const l of listeners) l(m);
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const c = {ready, on: f => listeners.push(f), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

// --- Processes ------------------------------------------------------------------------
function children() {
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
  return kids;
}
function tree(root) {
  const kids = children(), out = [];
  const walk = p => { out.push(p); for (const k of kids.get(p) || []) walk(k); };
  walk(root);
  return out;
}
const pss = pid => {
  try {
    const t = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const f = n => +(new RegExp(`^${n}:\\s+(\\d+) kB`, 'm').exec(t)?.[1] || 0);
    return {kb: f('Pss'), own: f('Pss_Anon') + f('Pss_Shmem') + f('SwapPss')};
  } catch { return null; }
};
// Chrome retitles its children: their whole command line comes back as one
// space-separated string, so it's matched as a string, not split on NULs.
const cmdline = pid => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch { return ''; } };
const arg = (cmd, name) => new RegExp(`--${name}=(\\S+)`).exec(cmd)?.[1] || '';

// Chrome's trace metadata: process_name per pid, and process_labels (the
// titles of the pages a renderer holds).
async function traceLabels(br) {
  const names = new Map(), labels = new Map();
  let done;
  const complete = new Promise(r => { done = r; });
  br.on(m => {
    if (m.method === 'Tracing.dataCollected') {
      for (const e of m.params.value) {
        if (e.ph !== 'M') continue;
        if (e.name === 'process_name') names.set(e.pid, e.args?.name);
        if (e.name === 'process_labels') labels.set(e.pid, e.args?.labels || '');
      }
    }
    if (m.method === 'Tracing.tracingComplete') done();
  });
  await br.send('Tracing.start', {traceConfig: {includedCategories: ['__metadata', 'toplevel']}, transferMode: 'ReportEvents'});
  await sleep(3000);
  await br.send('Tracing.end');
  await Promise.race([complete, sleep(10000)]);
  return {names, labels};
}

// What a renderer is, from the pages it holds.
function rendererKind(titles, targets) {
  if (!titles.length) return 'spare';
  const urls = titles.map(t => targets.find(x => x.title === t)?.url || '');
  if (urls.some(u => u.startsWith('chrome://loafer-sidebar'))) return 'loafer: sidebar';
  if (urls.some(u => u.startsWith('chrome://loafer-commandbar'))) return 'loafer: command bar';
  if (urls.some(u => u.startsWith('chrome://loafer-'))) return 'loafer: other WebUI';
  if (urls.some(u => u.startsWith('chrome-extension://'))) return 'extension';
  if (urls.some(u => u.startsWith('chrome://') || u.startsWith('chrome-untrusted://'))) return 'chromium WebUI';
  if (urls.some(u => u.startsWith('http'))) return 'web pages';
  return 'other renderer';
}

// One reading: every process's PSS and command line. No tracing here: a
// trace starts Chrome's tracing service, a process of its own that grows
// with the number of renderers (40 MB empty, 160 MB at 30 tabs), and it
// was first counted as Chromium's own (LOAF-231).
function reading(rootPid) {
  const procs = [];
  for (const pid of tree(rootPid)) {
    const m = pss(pid);
    if (m === null) continue;
    procs.push({pid, ...m, cmd: cmdline(pid)});
  }
  return procs.filter(p => !/utility-sub-type=\S*[Tt]racing/.test(p.cmd));
}

// The labels, once the readings are taken: each process's kind, from its
// command line and Chrome's trace metadata.
async function label(procs, rootPid, br) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const {names, labels} = await traceLabels(br);
  const out = procs.map(({pid, kb, own, cmd}) => {
    const type = arg(cmd, 'type');
    let kind;
    if (pid === rootPid) kind = 'browser';
    else if (type === 'gpu-process') kind = 'gpu';
    else if (type === 'utility') kind = `utility: ${(arg(cmd, 'utility-sub-type').split('.').pop() || '?')}`;
    else if (type === 'zygote') kind = 'zygote';
    else if (type === 'renderer') {
      // Top-chrome WebUI (Loafer's sidebar, command bar, site controls;
      // Chromium's own omnibox popup) shares one renderer, which Chrome
      // names "WebUI Top Renderer". Page titles per renderer
      // (process_labels) don't come through a DevTools trace, so the rest
      // are counted together: the web pages, and Chrome's spare renderer.
      const titles = (labels.get(pid) || '').split(',').map(s => s.trim()).filter(Boolean);
      kind = names.get(pid) === 'WebUI Top Renderer' ? 'top-chrome WebUI'
           : titles.length ? rendererKind(titles, targets) : 'renderers: pages + spare';
    } else if (!type) kind = 'helper';
    else kind = type;
    return {pid, kind, kb, own, name: names.get(pid) || ''};
  });
  const topChrome = targets.filter(t => /^chrome:\/\/[^/]*\.top-chrome/.test(t.url || '')).map(t => t.url.replace(/^chrome:\/\//, '').split('/')[0]);
  return {procs: out, topChrome: [...new Set(topChrome)]};
}

// --- One workload, one launch ---------------------------------------------------------------
async function run(workload) {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-mem-'));
  const PROFILE = path.join(TMP, 'profile');
  fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
  if (!BASELINE) {
    fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
      folders_v2: true, next_id: 30, favorites: [],
      spaces: [1, 2, 3].map(id => ({id, name: `Space ${id}`, emoji: '', color: '#5b8def', folders: [], pins: []}))}}}));
  }
  const log = path.join(TMP, 'chrome.log');
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    `--disable-features=${[...(BASELINE ? ['LoaferShell'] : []), 'OptimizationHints', 'MediaRouter', ...EXTRA_OFF].join(',')}`,
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    `--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false;
  child.on('exit', () => { exited = true; });
  const kill = () => { if (!exited) child.kill('SIGKILL'); };
  process.on('exit', kill);
  try {
    if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) throw new Error('the browser never came up');
    const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    await br.ready;
    await sleep(3000);
    const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
    const sidebarT = BASELINE ? null : await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
    if (!BASELINE && !sidebarT) throw new Error('no sidebar');
    const sb = sidebarT ? cdp(sidebarT.webSocketDebuggerUrl) : null;
    if (sb) await sb.ready;
    const open = async url => { await br.send('Target.createTarget', {url}); await sleep(250); };
    let pages = [], spaceTabs = null;
    if (workload === 'tabs10') pages = Array.from({length: 10}, (_, i) => site(i + 1));
    if (workload === 'heavy') pages = [`http://s1.test:${PAGE_PORT}/heavy`];
    if (workload === 'tabs30') {
      for (let s = 0; s < 3; s++) {
        if (sb) {
          await sb.eval(`document.querySelector('#spaces .sp[data-space="${s + 1}"]')?.click(), 1`);
          await sleep(1200);
        }
        for (let i = 1; i <= 10; i++) await open(site(s * 10 + i));
        // Each space's own rows, as its sidebar shows them: 10 each.
        if (sb) { await sleep(800); (spaceTabs ||= []).push(await sb.eval(`document.querySelectorAll('.today-list .tab:not(.drop-slot)').length`)); }
      }
    } else {
      for (const u of pages) await open(u);
    }
    // Loaded: every page target's document complete.
    const want = workload === 'tabs30' ? 30 : pages.length;
    await until(async () => (await targets()).filter(t => t.type === 'page' && /\.test:/.test(t.url) && t.title && !t.title.startsWith('s')).length >= want, 60000);
    await sleep(20000);
    const readings = [];
    for (let i = 0; i < 3; i++) { readings.push(reading(child.pid)); if (i < 2) await sleep(5000); }
    // The median reading by total, then labelled.
    readings.sort((a, b) => a.reduce((s, p) => s + p.kb, 0) - b.reduce((s, p) => s + p.kb, 0));
    const {procs, topChrome} = await label(readings[1], child.pid, br);
    const pageCount = (await targets()).filter(t => t.type === 'page' && /\.test:/.test(t.url)).length;
    await br.send('Browser.close');
    await until(() => exited, 15000);
    return {workload, pages: pageCount, procs, topChrome, spaceTabs};
  } finally {
    kill();
    fs.rmSync(TMP, {recursive: true, force: true});
  }
}

// --- Report --------------------------------------------------------------------------------
const mb = kb => (kb / 1024).toFixed(0).padStart(6);
function byKind(procs) {
  const k = new Map();
  for (const p of procs) {
    const key = p.kind.startsWith('utility') ? 'utility' : p.kind;
    const e = k.get(key) || {n: 0, kb: 0, own: 0};
    e.n++; e.kb += p.kb; e.own += p.own || 0; k.set(key, e);
  }
  return k;
}
function table(r) {
  const k = byKind(r.procs), total = r.procs.reduce((s, p) => s + p.kb, 0);
  const own = r.procs.reduce((s, p) => s + (p.own || 0), 0);
  console.log(`\n${r.workload} (${MODE}, ${r.pages} test pages): ${r.procs.length} processes, ${mb(own).trim()} MB own, ${mb(total).trim()} MB PSS`);
  if (r.topChrome?.length) console.log(`  (top-chrome WebUI open: ${r.topChrome.join(', ')})`);
  if (r.spaceTabs) console.log(`  (tabs per space, from the sidebar: ${r.spaceTabs.join(' / ')})`);
  for (const [kind, e] of [...k].sort((a, b) => b[1].kb - a[1].kb)) {
    console.log(`  ${kind.padEnd(26)} ${String(e.n).padStart(3)}  ${mb(e.own)} MB own  ${mb(e.kb)} MB PSS`);
  }
}

const results = [];
for (const w of ONLY) {
  process.stdout.write(`${w}... `);
  try { const r = await run(w); results.push(r); console.log('ok'); }
  catch (e) { console.log(`failed: ${e.message}`); }
}
for (const r of results) table(r);
const record = {date: new Date().toISOString(), mode: MODE, bin: BIN, results};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(record, null, 1));
console.log(`\nsaved ${OUT}`);

if (COMPARE) {
  const old = JSON.parse(fs.readFileSync(COMPARE, 'utf8'));
  // Own memory when the old run has it too; runs before LOAF-230's own
  // column only had PSS.
  const key = old.results.every(x => x.procs.every(p => p.own !== undefined)) ? 'own' : 'kb';
  console.log(`\nagainst ${COMPARE} (${old.mode}): this run minus that one, MB ${key === 'own' ? 'own' : 'PSS (the old run has no own column)'}`);
  for (const r of results) {
    const o = old.results.find(x => x.workload === r.workload);
    if (!o) continue;
    const a = byKind(r.procs), b = byKind(o.procs);
    const tot = x => x.procs.reduce((s, p) => s + (p[key] || 0), 0);
    console.log(`${r.workload}: ${mb(tot(r)).trim()} vs ${mb(tot(o)).trim()} (${tot(r) >= tot(o) ? '+' : ''}${mb(tot(r) - tot(o)).trim()})`);
    for (const kind of new Set([...a.keys(), ...b.keys()])) {
      const d = (a.get(kind)?.[key] || 0) - (b.get(kind)?.[key] || 0);
      if (Math.abs(d) >= 1024) console.log(`  ${kind.padEnd(26)} ${d >= 0 ? '+' : ''}${(d / 1024).toFixed(0)} MB`);
    }
  }
}
server.close();
process.exit(results.length === ONLY.length ? 0 : 1);
