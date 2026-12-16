#!/usr/bin/env node
// Resizing the picture-in-picture window keeps the video's shape (LOAF-116),
// on a real KWin. Chromium asks the platform window for an aspect ratio,
// which Wayland never kept: xdg-shell has none, so Loafer fits each size the
// compositor proposes during an interactive resize (gen-pip.py,
// wayland_aspect_ratio). Headless has no compositor, so this brings up one
// of its own: a nested kwin_wayland on a virtual output, on its own D-Bus
// session and a throwaway config -- nothing of the desktop's is touched, no
// window shows -- with a window rule placing the small window at 400,300,
// and a pointer through KWin's fake-input protocol (lib/fake-pointer.c,
// built here). The browser runs on it with --ozone-platform=wayland; the
// window's size is read over UI DevTools. The controls (LOAF-182): the
// pointer moving over the window shows them; still, they stay 0.6 s and are
// gone by 1.5 s (Chromium waited 2.5 s); the pointer leaving the window hides
// them at once. Drags: a corner, mostly sideways;
// the right edge out; the bottom edge down; the right edge in. Each time the
// other side follows, 16:9 to within a pixel, during the drag and after.
//
//   node scripts/verify-pip-resize.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the https page) and <port>+2 (UI
// DevTools). Skipped, and says so, without kwin_wayland, gcc,
// wayland-scanner or wayland-client.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `https://127.0.0.1:${PAGE_PORT}`, SOCKET = `loafer-pip-${PORT}`;
const RATIO = 640 / 360;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

const have = cmd => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], {stdio: 'ignore'}); return true; } catch { return false; } };
const missing = ['kwin_wayland', 'dbus-run-session', 'gcc', 'wayland-scanner', 'pkg-config', 'ffmpeg', 'gdbus'].filter(c => !have(c));
if (missing.length) { console.log(`  skip picture-in-picture resize: no ${missing.join(', ')}`); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-pip-resize-'));

// --- The pointer ---------------------------------------------------------------
const XML = path.resolve(BIN, '../../../third_party/wayland-protocols/kde/src/src/protocols/fake-input.xml');
const DRIVE = path.join(TMP, 'fake-pointer');
execFileSync('wayland-scanner', ['client-header', XML, path.join(TMP, 'fake-input.h')]);
execFileSync('wayland-scanner', ['private-code', XML, path.join(TMP, 'fake-input.c')]);
execFileSync('sh', ['-c', `gcc -O1 -I"${TMP}" -o "${DRIVE}" scripts/lib/fake-pointer.c "${TMP}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);

// --- The compositor --------------------------------------------------------------
const CFG = path.join(TMP, 'config');
fs.mkdirSync(CFG);
fs.writeFileSync(path.join(CFG, 'kwinrulesrc'), `[General]
count=1
rules=1

[1]
Description=picture-in-picture at a known place
position=400,300
positionrule=3
title=icture
titlematch=2
types=1
`);
// Its session bus is written down, to ask KWin where the window is (where()).
const BUS = path.join(TMP, 'bus');
const kwin = spawn('dbus-run-session', ['--', 'sh', '-c', 'echo "$DBUS_SESSION_BUS_ADDRESS" > "$0"; exec kwin_wayland "$@"', BUS,
                                        '--virtual', '--socket', SOCKET,
                                        '--width', '1600', '--height', '1000', '--no-lockscreen'], {
  detached: true,
  env: {...process.env, XDG_CONFIG_HOME: CFG, XDG_DATA_HOME: path.join(TMP, 'data'),
        KWIN_WAYLAND_NO_PERMISSION_CHECKS: '1', WAYLAND_DISPLAY: '', DISPLAY: ''},
  stdio: ['ignore', fs.openSync(path.join(TMP, 'kwin.log'), 'w'), fs.openSync(path.join(TMP, 'kwin.log'), 'a')],
});
const stopKwin = () => { try { process.kill(-kwin.pid, 'SIGTERM'); } catch {} };
const RUNTIME = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
if (!await until(() => fs.existsSync(path.join(RUNTIME, SOCKET)), 15000)) {
  check(false, 'a nested KWin came up');
  stopKwin(); process.exit(1);
}

// --- The page ----------------------------------------------------------------------
const clip = path.join(TMP, 'clip.webm');
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15',
                        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '30',
                        '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libopus', clip]);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
                         '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))}, (req, res) => {
  if (req.url === '/clip.webm') { res.writeHead(200, {'content-type': 'video/webm'}); res.end(fs.readFileSync(clip)); return; }
  const name = req.url.slice(1) || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(name === 'video'
      ? `<!doctype html><title>video</title><video src=/clip.webm autoplay loop width=640 height=360></video>`
      : `<!doctype html><title>${name}</title><p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

// --- The browser, on it ------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=wayland', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'profile')}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
  '--no-first-run', '--no-default-browser-check',
  '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required',
  '--disable-audio-output',  // silent, still audible to the browser (verify-pip.mjs)
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {env: {...process.env, WAYLAND_DISPLAY: SOCKET, DISPLAY: ''},
    stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); stopKwin(); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up on the nested KWin'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  return {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
await sleep(2000);

// The small window's size, over UI DevTools.
async function pip() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    await ui.send('DOM.enable');
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    let widget = null;
    const find = n => { const a = n.attributes || []; const i = a.indexOf('name');
      if (!widget && n.nodeName === 'Widget' && i >= 0 && a[i + 1] === 'PictureInPictureWindow') widget = n;
      (n.children || []).forEach(find); };
    if (doc) find(doc);
    if (!widget?.children?.length) return null;
    const b = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: widget.children[0].nodeId})).result?.boundsInScreen;
    return b && b.width > 0 ? {w: b.width, h: b.height} : null;
  } finally { ui.close(); }
}
const shape = s => `${s.w}x${s.h}`;
// 16:9 to within a pixel: the height the width gives, or the width the height does.
const keeps = s => Math.abs(s.h - s.w / RATIO) <= 1 || Math.abs(s.w - s.h * RATIO) <= 1;

console.log('the small window on KWin');
await br.send('Target.createTarget', {url: `${SITE}/video`});
await sleep(4000);  // playing and audible for a moment
await br.send('Target.createTarget', {url: `${SITE}/other`});
let size = await until(pip, 10000);
check(!!size && keeps(size), `the video pops out, 16:9 (${size ? shape(size) : 'none'})`);
if (!size) process.exit(1);
await sleep(1500);

// Where the window is, from KWin itself: its window runner names it, and
// getWindowInfo gives its frame. The rule places it at 400,300, but it
// doesn't stay there: since KWin 6.8 a resize that changes the other side
// too -- the right edge pulled out, the height following for 16:9 -- grows
// it about its middle, and the window moved 34 px up. The test kept
// pressing where its bottom edge had been, outside it, and the press
// that missed its right edge moved it instead (2026-10-24).
let X = 400, Y = 300;
async function where() {
  try {
    const env = {...process.env, DBUS_SESSION_BUS_ADDRESS: fs.readFileSync(BUS, 'utf8').trim()};
    const m = execFileSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/WindowsRunner',
                                     '--method', 'org.kde.krunner1.Match', 'icture'], {env, encoding: 'utf8'});
    const id = (m.match(/\{[0-9a-f-]{36}\}/) || [])[0];
    if (!id) return;
    const info = execFileSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/KWin',
                                        '--method', 'org.kde.KWin.getWindowInfo', id], {env, encoding: 'utf8'});
    const at = k => +(info.match(new RegExp(`'${k}': <([-0-9.]+)>`)) || [])[1];
    if (Number.isFinite(at('x')) && Number.isFinite(at('y'))) { X = Math.round(at('x')); Y = Math.round(at('y')); }
  } catch {}
}
const pointer = spawn(DRIVE, [], {env: {...process.env, WAYLAND_DISPLAY: SOCKET}, stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
// Pressed at (sx, sy) on the window -- 3 px in from an edge is Chromium's
// resize border -- carried (dx, dy) in 20 steps, and released.
async function drag(what, sx, sy, dx, dy, grew) {
  const before = size;
  await where();
  await say(`abs ${X + sx - 20} ${Y + sy - 20}`, 200);
  await say(`abs ${X + sx} ${Y + sy}`, 300);
  await say('down', 300);
  for (let i = 1; i <= 20; i++) await say(`abs ${X + sx + dx * i / 20} ${Y + sy + dy * i / 20}`, 50);
  await sleep(300);
  const during = await pip();
  await say('up', 800);
  const after = await pip();
  size = after || before;
  check(!!during && !!after && keeps(during) && keeps(after) && grew(before, after),
        `${what}: ${shape(before)} -> ${during ? shape(during) : '?'} while dragged -> ${after ? shape(after) : '?'}, 16:9 throughout`);
}
await drag('the bottom right corner, mostly sideways', size.w - 3, size.h - 3, 160, 20,
           (a, b) => b.w > a.w + 100 && b.h > a.h + 50);
await drag('the right edge, out: the height follows', size.w - 3, Math.round(size.h / 2), 120, 0,
           (a, b) => b.w > a.w + 80 && b.h > a.h + 40);
await drag('the bottom edge, down: the width follows', Math.round(size.w / 2), size.h - 3, 0, 80,
           (a, b) => b.h > a.h + 50 && b.w > a.w + 100);
await drag('the right edge, in: the height follows', size.w - 3, Math.round(size.h / 2), -200, 0,
           (a, b) => b.w < a.w - 150 && b.h < a.h - 80);

// --- the controls (LOAF-182): 1 s after the pointer's last move ----------------
// The controls' container is the layer the fade animates: the playback
// button's grandparent. Its opacity over UI DevTools, 1 shown, 0 hidden.
async function controlsOpacity() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    await ui.send('DOM.enable'); await ui.send('CSS.enable');
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
    let chain = null;
    const find = (n, up) => { if (chain) return; const here = [...up, n];
      if (cls(n) === 'PlaybackImageButton') chain = here; (n.children || []).forEach(c => find(c, here)); };
    if (doc) find(doc, []);
    if (!chain) return null;
    for (const n of chain.slice(0, -1).reverse()) {
      const layer = {};
      for (const m of ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result?.matchedCSSRules || [])) {
        if (m.rule?.selectorList?.selectors?.[0]?.text === 'Layer') for (const p of m.rule.style.cssProperties) layer[p.name] = p.value;
      }
      if (layer.opacity !== undefined) return +layer.opacity;
    }
    return null;
  } finally { ui.close(); }
}
console.log('the controls, after the pointer stops');
{
  await where();
  const cx = X + Math.round(size.w / 2), cy = Y + Math.round(size.h / 2);
  for (let i = 0; i < 6; i++) await say(`abs ${cx + i * 4} ${cy}`, 40);
  const shown = await until(async () => (await controlsOpacity()) === 1, 3000);
  check(!!shown, `the pointer moving over it shows the controls (opacity ${await controlsOpacity()})`);
  const stopped = Date.now();
  await sleep(600 - (Date.now() - stopped));
  const at600 = await controlsOpacity();
  await sleep(1500 - (Date.now() - stopped));
  const at1500 = await controlsOpacity();
  check(at600 === 1 && at1500 === 0,
        `still, they stay 0.6 s and are gone by 1.5 s (opacity ${at600} then ${at1500}; Chromium waited 2.5 s)`);
  for (let i = 0; i < 6; i++) await say(`abs ${cx - i * 4} ${cy}`, 40);
  await until(async () => (await controlsOpacity()) === 1, 3000);
  const left = Date.now();
  await say(`abs ${X + size.w + 300} ${Y + size.h + 200}`, 0);
  await sleep(500 - (Date.now() - left));
  const out = await controlsOpacity();
  check(out === 0, `the pointer leaving the window hides them at once, not after the delay (opacity ${out} at 0.5 s)`);
}
pointer.stdin.end();

// ---------------------------------------------------------------------------
await quitCleanly(child, LOG, check, 'pip resize', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} picture-in-picture resize check(s) failed` : '\nall picture-in-picture resize checks passed');
process.exit(failures ? 1 : 0);
