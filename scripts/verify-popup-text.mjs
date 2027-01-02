#!/usr/bin/env node
// A popup's text is its sidebar's (LOAF-166): in a space-coloured window,
// bubbles take the sidebar's text colour as it is -- the space's own "light"
// or "dark", or for "auto" the sidebar's rule on its colour -- rather than a
// colour pushed to 4.5:1, which turned white on a mid blue near-black beside
// a white-text sidebar (LOAF-131's rule, dropped at the maintainer's choice).
// The popup is a real one that needs no network: the Widevine offer a page
// gets while Widevine is off (verify-widevine-prompt.mjs). Its title's colour
// is read from the headless window dump.
//
//   node scripts/verify-popup-text.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), +1 (UI DevTools), +2 (a stand-in update service
// nothing reaches), +3 (the page). Four throwaway profiles, one space each:
//   1. mid blue #5b8def, "auto": white, as its sidebar;
//   2. the same blue, "dark": dark;
//   3. light yellow #f2d479, "light": white;
//   4. the same yellow, "auto": dark.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {decodePng, rgb, hex} from './lib/png.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1, UPDATE_PORT = PORT + 2, A_PORT = PORT + 3, B_PORT = PORT + 4;
const SITE_A = `http://127.0.0.1:${A_PORT}/`, SITE_B = `http://127.0.0.1:${B_PORT}/`;
const WIDEVINE = 'oimompecagnajdejgnnjijobebaeigek';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-popup-text-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- The stand-ins -------------------------------------------------------------
const checks = [];
http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    let apps = (req.headers['x-goog-update-appid'] || '').split(',').filter(Boolean);
    try { apps = JSON.parse(body.replace(/^\)\]\}'\n?/, '')).request.apps.map(a => a.appid); } catch {}
    checks.push({apps, interactivity: req.headers['x-goog-update-interactivity'] || ''});
    res.writeHead(500);
    res.end();
  });
}).listen(UPDATE_PORT, '127.0.0.1');
const checksSince = n => checks.slice(n);
const describe = list => list.map(c => `${c.interactivity || '?'}:${c.apps.join('+')}`).join(', ') || 'none';

// A page that asks for Widevine as a streaming site does; ask() asks again.
const PAGE = `<!doctype html><title>DRM stand-in</title><p>Protected video, standing in.
<script>
  window.ask = () => navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"'}]}])
    .then(() => 'granted', e => 'refused: ' + e.name);
  window.answer = null;
  ask().then(a => window.answer = a);
</script>`;
for (const port of [A_PORT, B_PORT]) {
  http.createServer((req, res) => { res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE); })
    .listen(port, '127.0.0.1');
}

// --- The browser ---------------------------------------------------------------
let child = null, current = '', profile = '', dumpDir = '';
// A profile whose one space is |color| with sidebar text |text|.
function newProfile(color, text) {
  profile = fs.mkdtempSync(path.join(TMP, 'profile-'));
  dumpDir = fs.mkdtempSync(path.join(TMP, 'dumps-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 2,
    spaces: [{id: 1, name: 'Home', emoji: '', color, text, folders: [], pins: []}]}}}));
}
async function launch(tag, extra = []) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
    '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--ozone-override-screen-size=1920,1200', '--loafer-headless-prompts',
    `--component-updater=fast-update,url-source=http://127.0.0.1:${UPDATE_PORT}/service/update2/json`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--ozone-dump-file=${dumpDir}`,
    ...extra,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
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
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {ready, close: () => ws.close(),
          send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function openTab(url) {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  const targetId = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === targetId));
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.eval = async (expression, opts = {}) =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, ...opts}))?.result?.result?.value;
  // A prompt shows only in the tab in front: bring it there first.
  c.front = () => c.send('Page.bringToFront');
  c.reload = async () => {
    await c.front();
    await c.send('Page.reload');
    await sleep(300);
    await until(() => c.eval('document.readyState === "complete" && "answer" in window'));
  };
  await until(() => c.eval(`location.href.startsWith(${JSON.stringify(url)}) && document.readyState === "complete"`));
  return c;
}

// --- The prompt, over UI DevTools ----------------------------------------------
// {texts: every label's text, buttons: {label: nodeId}, ws} for the
// permission prompt's widget, or null. A label's text is its Text property.
async function prompt() {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  const doc = (await ws.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const text = async n => {
    const s = (await ws.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result;
    for (const rule of s?.matchedCSSRules || []) {
      const p = rule.rule.style.cssProperties.find(p => p.name === 'Text');
      if (p) return p.value;
    }
    return null;
  };
  let widget = null;
  const find = n => {
    if (!widget && n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || '')) widget = n;
    (n.children || []).forEach(find);
  };
  find(doc);
  if (!widget) { ws.close(); return null; }
  const texts = [], buttons = {};
  const walk = async (n, button) => {
    const cls = attr(n, 'class');
    if (cls === 'MdTextButton') button = n;
    if (/Label/.test(cls || '')) {
      const t = await text(n);
      if (t) { texts.push(t); if (button) buttons[t] = button.nodeId; }
    }
    for (const c of n.children || []) await walk(c, button);
  };
  await walk(widget, null);
  return {texts, buttons, ws};
}
async function promptShown(ms = 6000) {
  const p = await until(async () => { const p = await prompt(); if (p) p.ws.close(); return p; }, ms);
  return p || null;
}
const promptGone = async (ms = 6000) => !!await until(async () => { const p = await prompt(); if (p) { p.ws.close(); return false; } return true; }, ms);
async function click(label) {
  // The bubble ignores clicks in its first moments (InputEventActivationProtector).
  await sleep(1000);
  const p = await prompt();
  const nodeId = p?.buttons[label];
  if (!nodeId) { p?.ws.close(); return false; }
  for (const type of ['mousePressed', 'mouseReleased']) {
    await p.ws.send('DOM.dispatchMouseEvent', {nodeId, event: {type, x: 5, y: 5, button: 'left', wheelDirection: 'none'}});
  }
  p.ws.close();
  return true;
}

// --- The prompt's bounds and the window's, in screen coordinates -------------
async function bounds() {
  const ws = cdp(`ws://127.0.0.1:${UI_PORT}/0`);
  await ws.ready;
  const doc = (await ws.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  let prompt = null, win = null;
  const walk = n => {
    if (n.nodeName === 'Widget') {
      const name = attr(n, 'name') || '';
      if (!prompt && /PermissionPrompt/.test(name)) prompt = n;
      if (!win && name === 'BrowserWidget') win = n;
    }
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => n && (await ws.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {prompt: await b(prompt), win: await b(win)};
  ws.close();
  return out;
}
// The newest window-sized dump.
function latestFrame() {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    try { const img = decodePng(fs.readFileSync(path.join(dumpDir, f))); if (img.width >= 1000) return img; } catch {}
  }
  return null;
}
const lum = c => { const v = x => { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * v(c[0]) + 0.7152 * v(c[1]) + 0.0722 * v(c[2]); };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

// The prompt's background, and its title's colour: the pixel in the title's
// band that stands out most from the background (the text's core).
async function promptColours() {
  await promptShown();
  await sleep(2500);  // the bubble drawn into the window's dump
  const {prompt, win} = await bounds();
  const img = latestFrame();
  if (!prompt || !win || !img) return null;
  const px = (x, y) => { const i = ((y - win.y) * img.width + (x - win.x)) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const bg = px(prompt.x + 24, prompt.y + prompt.height - 12);
  let text = bg, best = 1;
  for (let y = prompt.y + 20; y < prompt.y + 60; y++) for (let x = prompt.x + 20; x < prompt.x + prompt.width - 60; x++) {
    const c = px(x, y), k = contrast(c, bg);
    if (k > best) { best = k; text = c; }
  }
  return {bg: hex(bg), text: hex(text)};
}

const WHITE = [255, 255, 255], DARK = [0x0e, 0x16, 0x21];
const CASES = [
  ['mid blue, "auto"', '#5b8def', 'auto', WHITE, 'white, as its sidebar'],
  ['mid blue, "dark"', '#5b8def', 'dark', DARK, 'dark'],
  ['light yellow, "light"', '#f2d479', 'light', WHITE, 'white'],
  ['light yellow, "auto"', '#f2d479', 'auto', DARK, 'dark, as its sidebar'],
];
let n = 0;
for (const [name, color, text, want, wantName] of CASES) {
  console.log(`>> ${++n}. ${name}`);
  newProfile(color, text);
  await launch(`space-${n}`);
  const a = await openTab(SITE_A);
  const c = await promptColours();
  check(c && dist(rgb(c.bg), rgb(color)) <= 3, `the prompt is the space's colour (${c?.bg}, the space ${color})`);
  check(c && dist(rgb(c.text), want) <= 24, `its title is ${wantName} (${c?.text})`);
  a.close();
  await quit();
}

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
