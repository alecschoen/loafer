#!/usr/bin/env node
// Picture-in-picture on a switch (LOAF-116): a playing, audible video pops
// out into a small window when you switch to another tab or space, and
// comes back when you return -- no prompt, on a fresh profile. Settings >
// Look and feel has the two switches: "Pop out playing videos when you switch
// tabs" (on) turns it off; "Also pop out when Loafer is minimised" is off
// until asked for. A muted video doesn't pop out.
//
// More of it, each a section below:
//   - a video borrowed into a second window goes home playing and never pops
//     out (LOAF-388);
//   - while it's out, "Bring it back" on the video's box in the page, on it
//     in every frame of a scroll (LOAF-389);
//   - "Pop it out" on a video the pointer is on, by its button, Alt+P or the
//     command bar (LOAF-390), at the first spot down the right edge clear of
//     the player's own buttons, and pinned there (LOAF-425).
// Whether "when minimised" pops out a covered window is checked by hand.
// Silent by --disable-audio-output: --mute-audio makes a tab not audible at
// all. A see-through corner dumps #1f2020, not black. The small window's
// controls are held shown with --loafer-pip-controls-shown: UI DevTools'
// mouse reaches a view, not the window that shows them.
//
//   node scripts/verify-pip.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (the https pages). Its own browser, on
// a throwaway profile with two spaces; the page is https (auto
// picture-in-picture wants it) on a throwaway self-signed certificate, the
// launch ignoring its errors; the video a looping clip ffmpeg makes, with a
// tone, played without a gesture. Whether the video is in the small window
// is the page's own document.pictureInPictureElement.
//
// No captions button (LOAF-188: Live Caption needs Google's SODA), and no
// SODA download asked for at startup by a profile the old button left a
// registered speech pack in.
//
// The small window itself (2026-09-28): its corners rounded at the
// page's 10 px, from a window dump (--ozone-dump-file) and its root layer
// over UI DevTools; the controls bigger -- a 56 px play/pause, 40 px
// buttons beside it, 32 px pills along the top -- on round glass pills,
// dark and translucent over the video. That a resize keeps the video's
// shape is verify-pip-resize.mjs's: headless has no compositor.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';
import {decodePng, hex} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2;
const SITE = `https://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-pip-'));
const PROFILE = path.join(TMP, 'profile');
const DUMP = path.join(TMP, 'dump');
fs.mkdirSync(DUMP);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// --- The pages ---------------------------------------------------------------
const clip = path.join(TMP, 'clip.webm');
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15',
                        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20',
                        '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libopus', clip]);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
                         '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))}, (req, res) => {
  if (req.url === '/clip.webm') {
    res.writeHead(200, {'content-type': 'video/webm'});
    res.end(fs.readFileSync(clip));
    return;
  }
  const name = req.url.slice(1).replace(/\?.*/, '') || 'root';
  res.writeHead(200, {'content-type': 'text/html'});
  // LOAF-673: a site that answers the switch of tab with a window of its own
  // making, which can say anything.
  if (name.startsWith('drawn')) {
    res.end(`<!doctype html><title>${name}</title><video id=v src=/clip.webm autoplay loop width=320 height=240></video><script>
        navigator.mediaSession.setActionHandler('enterpictureinpicture', async () => { try {
          window.own = await documentPictureInPicture.requestWindow({width: 480, height: 320});
          own.document.body.innerHTML = '<h2>Loafer needs an update</h2><input placeholder="Password">'; } catch (e) { window.refused = String(e); } });</script>`);
    return;
  }
  res.end(name.startsWith('video')
      ? `<!doctype html><title>${name}</title><video id=v src=/clip.webm autoplay loop width=320 height=240></video>`
      : `<!doctype html><title>${name}</title><p>${name}`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#e06c75', folders: [], pins: []}]}}}));
fs.copyFileSync(path.join(PROFILE, 'Default', 'Preferences'), path.join(TMP, 'seed'));

// A speech pack registered by the captions button of old, due for deletion
// in 20 days, as one profile had (LOAF-188): SODA's installer asked for it
// at every startup until then. Deletion times are microseconds since 1601.
const inTwentyDays = String(Math.round((Date.now() / 1000 + 11644473600 + 20 * 86400) * 1e6));
fs.writeFileSync(path.join(PROFILE, 'Local State'), JSON.stringify({accessibility: {captions: {
  soda_registered_language_packs: ['en-US'], soda_en_us_scheduled_deletion_time: inTwentyDays}}}));

// --- The browser ---------------------------------------------------------------
const LOG = path.join(TMP, 'chrome.log');
const start = (profile, log, features) => spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  `--enable-features=${features}`, '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  '--ozone-override-screen-size=1920,1200',
  `--enable-ui-devtools=${UI_PORT}`, `--ozone-dump-file=${DUMP}`,
  // The small window's controls shown, as a hover would: UI DevTools'
  // mouse events reach a view, not the window, which shows them.
  '--loafer-pip-controls-shown',
  '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required',
  // Silent: the tone still counts as sound to the browser, but none of it
  // reaches the speakers: a fake audio device (it beeped through real ones,
  // 2026-09-28). Not --mute-audio: a muted tab is not audible, and pops out
  // nothing.
  '--disable-audio-output',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
let child = start(PROFILE, LOG, 'LoaferShell');
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
if (!up) { console.log('  FAIL the browser never came up'); process.exit(1); }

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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
let br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sidebarT) { check(false, 'the sidebar'); process.exit(1); }
let sb = await attach(sidebarT);
await sleep(1500);

async function open(name) {
  await br.send('Target.createTarget', {url: `${SITE}/${name}`});
  return until(async () => (await targets()).find(t => t.url === `${SITE}/${name}` && t.title === name));
}
const pageOf = async name => { const t = (await targets()).find(t => t.url === `${SITE}/${name}`); return t ? attach(t) : null; };
// A sidebar row clicked: its tab on screen.
async function show(name) {
  const at = await sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(e => e.textContent.trim() === ${JSON.stringify(name)})?.closest('.tab')?.getBoundingClientRect();
      return r ? {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)} : null; })()`);
  if (!at) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await sb.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
  await sleep(800);
  return true;
}
// The picture-in-picture window over UI DevTools: its widget's screen
// bounds, its root layer's corner radii, and the bounds in screen of each
// view by class.
async function pipWindow() {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    await ui.send('DOM.enable'); await ui.send('CSS.enable');
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    if (!doc) return null;
    let widget = null;
    const find = n => { const a = n.attributes || []; const i = a.indexOf('name');
      if (!widget && n.nodeName === 'Widget' && i >= 0 && a[i + 1] === 'PictureInPictureWindow') widget = n;
      (n.children || []).forEach(find); };
    find(doc);
    if (!widget) return null;
    const cls = n => { const a = n.attributes || []; const i = a.indexOf('class'); return i >= 0 ? a[i + 1] : n.nodeName; };
    const bounds = async n => { const b = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
      return b && {x: b.x, y: b.y, w: b.width, h: b.height}; };
    const root = (widget.children || []).find(c => c.nodeName === 'View') || widget.children?.[0];
    const layer = {};
    for (const m of ((await ui.send('CSS.getMatchedStylesForNode', {nodeId: root.nodeId})).result?.matchedCSSRules || [])) {
      if (m.rule?.selectorList?.selectors?.[0]?.text === 'Layer') for (const p of m.rule.style.cssProperties) layer[p.name] = p.value;
    }
    const views = {};
    const walk = async n => { const c = cls(n); (views[c] ||= []).push(await bounds(n)); for (const ch of (n.children || [])) await walk(ch); };
    await walk(root);
    const wb = await bounds(root);
    return {...wb, nodeId: root.nodeId, radii: layer.rounded_corner_radii, views};
  } finally { ui.close(); }
}
// The mouse over it, so its controls show.
async function hoverPip(w) {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  await ui.send('DOM.getDocument', {depth: -1});
  for (const [x, y] of [[20, 20], [Math.round(w.w / 2), Math.round(w.h / 2)]]) {
    await ui.send('DOM.dispatchMouseEvent', {nodeId: w.nodeId, event: {type: 'mouseMoved', x, y, button: 'none', wheelDirection: 'none'}});
    await sleep(100);
  }
  ui.close();
}
// Its latest window dump: the newest one of its size.
async function pipDump(w) {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(DUMP).filter(f => f.endsWith('.png'))
          .map(f => ({f: path.join(DUMP, f), t: fs.statSync(path.join(DUMP, f)).mtimeMs})).sort((a, b) => b.t - a.t);
      for (const {f} of files) {
        const img = decodePng(fs.readFileSync(f));
        if (img.width === w.w && img.height === w.h) return Object.assign(img, {file: f});
      }
    } catch {}
    await sleep(250);
  }
  return null;
}
const inPip = async name => { const p = await pageOf(name); const v = await p?.eval(`!!document.pictureInPictureElement`); p?.close(); return v; };
const playing = async name => { const p = await pageOf(name); const v = await p?.eval(`(() => { const v = document.getElementById('v'); return !!v && !v.paused && v.currentTime > 1; })()`); p?.close(); return v; };
// The switches, in Loafer's Settings window (LOAF-191), under Look and feel:
// its page clicked as a person clicks it. |key| is the pref's field there.
async function setSwitch(key, value) {
  const c = await openSettingsWindow(PORT, {group: 'look'});
  const now = await c.eval(`document.querySelector('#pref-${key}').classList.contains('on')`);
  if (now !== value) {
    await c.eval(`document.querySelector('#pref-${key}').click(), 1`);
  }
  await until(async () => (await c.eval(`document.querySelector('#pref-${key}').classList.contains('on')`)) === value);
  const ok = (await c.eval(`document.querySelector('#pref-${key}').classList.contains('on')`)) === value;
  await closeSettingsWindow(c);
  await sleep(600);
  return ok;
}

// ---------------------------------------------------------------------------
console.log('the switches in Settings, Look and feel');
{
  const c = await openSettingsWindow(PORT, {group: 'look'});
  const found = await until(() => c.eval(`(() => {
      const row = id => document.querySelector('#pref-' + id + '-row');
      const a = row('pipOnTabSwitch'), b = row('pipWhenCovered');
      return a && b ? {a: a.querySelector('.row-label').textContent, on: a.querySelector('.toggle').classList.contains('on'),
                       b: b.querySelector('.row-label').textContent, bOn: b.querySelector('.toggle').classList.contains('on')} : null; })()`), 10000);
  check(!!found && /switch tabs/.test(found.a) && found.on === true && /minimised/.test(found.b) && found.bOn === false,
        `both switches, the first on and the second off (${JSON.stringify(found)})`);
  await closeSettingsWindow(c);
  await sleep(500);
}

console.log('a switch of tab');
await open('video');
check(!!await until(() => playing('video'), 10000), 'the video plays, unasked');
await sleep(2000);  // audible for a moment first
await open('other');
check(!!await until(() => inPip('video'), 8000), 'another tab shown: the video pops out into picture-in-picture, no prompt');

console.log('the small window');
{
  const w = await until(pipWindow, 8000);
  check(!!w, 'the picture-in-picture window, over UI DevTools');
  if (w) {
    check(w.radii === Array(4).fill((10).toFixed(6)).join(','), `its root layer rounded to 10 px (radii ${w.radii})`);
    await hoverPip(w);
    await sleep(800);
    const v = await pipWindow();
    const size = cls => (v.views[cls] || []).filter(b => b.w > 0).map(b => `${b.w}x${b.h}`);
    check(size('PlaybackImageButton').join() === '56x56', `play/pause 56 px (${size('PlaybackImageButton')})`);
    const side = size('SimpleOverlayWindowImageButton');
    check(side.length >= 2 && side.every(s => s === '40x40'), `the buttons beside it 40 px (${side})`);
    // No captions button (LOAF-188: Live Caption needs Google's SODA, never
    // downloaded); mute in its slot, 8 px from the right edge.
    check(size('OverlayWindowLiveCaptionButton').length === 0, `no captions button (${size('OverlayWindowLiveCaptionButton')})`);
    const mute = (v.views.ToggleMuteButton || []).find(b => b.w > 0);
    check(!!mute && v.x + v.w - (mute.x + mute.w) === 8, `mute in its place, 8 px from the right edge (${mute ? v.x + v.w - (mute.x + mute.w) : 'none'})`);
    const top = ['CloseImageButton', 'OverlayWindowBackToTabButton', 'OverlayWindowMinimizeButton'].flatMap(size);
    check(top.length === 3 && top.every(s => s === '32x32'), `close, back to the tab and minimise 32 px pills (${top})`);
    const img = await pipDump(v);
    if (!img) check(false, 'a window dump of the small window');
    else {
      const W = img.width, H = img.height;
      // Right in each corner, beyond the 10 px curve, see-through: the
      // four the same colour (whatever a see-through pixel dumps as, here
      // not black), unlike the pixel inside the curve, 6 px in, where the
      // window paints. Square, the four would be the video's own corners.
      const same = (a, b) => a.every((v, i) => v === b[i]);
      const outer = {'top left': [1, 1, 6, 6], 'top right': [W - 2, 1, W - 7, 6],
                     'bottom left': [1, H - 2, 6, H - 7], 'bottom right': [W - 2, H - 2, W - 7, H - 7]};
      const clearPx = img.px(1, 1);
      for (const [name, [x, y, ix, iy]] of Object.entries(outer)) {
        const c = img.px(x, y), inside = img.px(ix, iy);
        check(same(c, clearPx) && !same(inside, clearPx),
              `the ${name} corner rounded: see-through in it, painted inside the curve (${hex(c)} / ${hex(inside)})`);
      }
      // The play/pause pill: glass of #1c1c1e over the video, so each
      // channel lies between the video's just above it (the same column:
      // the clip's bars run down) and the glass's own -- and differs from
      // the video. Chromium's pause disc was a white veil, lighter than both.
      const pp = v.views.PlaybackImageButton[0], GLASS = [0x1c, 0x1c, 0x1e];
      const x = pp.x - v.x + 10;
      const inPill = img.px(x, pp.y - v.y + Math.round(pp.h / 2)), above = img.px(x, pp.y - v.y - 6);
      const between = inPill.every((c, i) => c >= Math.min(above[i], GLASS[i]) - 3 && c <= Math.max(above[i], GLASS[i]) + 3);
      check(between && inPill.some((c, i) => Math.abs(c - above[i]) > 8),
            `play/pause on dark glass, the video showing through (${hex(inPill)} in it, ${hex(above)} above)`);
      fs.copyFileSync(img.file, path.join(os.tmpdir(), 'loafer-pip-window.png'));
    }
  }
}

await show('video');
check(!!await until(async () => !(await inPip('video')), 8000), 'back to its tab: the small window closes, the video in its page again');

console.log('the switch off');
check(!!await setSwitch('pipOnTabSwitch', false), 'switched off, in Settings');
await show('video');
await sleep(1500);
await show('other');
await sleep(3000);
check(!(await inPip('video')), 'switched off, another tab shown: no picture-in-picture');
check(!!await setSwitch('pipOnTabSwitch', true), 'and on again');

console.log('a muted video');
{
  await show('video');
  const p = await pageOf('video');
  await p.eval(`document.getElementById('v').muted = true, 1`);
  p.close();
  await sleep(5000);  // no longer "recently audible"
  await show('other');
  await sleep(3000);
  check(!(await inPip('video')), 'muted, another tab shown: no picture-in-picture');
  await show('video');
  const q = await pageOf('video');
  await q.eval(`document.getElementById('v').muted = false, 1`);
  q.close();
  await sleep(2000);
}

console.log('a switch of space');
{
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Work')?.click(), 1`);
  check(!!await until(() => inPip('video'), 8000), 'another space shown: the video pops out too');
  // LOAF-217: back to the tab brings it back in its own space, not under
  // Work's name. The small window's button calls CloseAndFocusInitiator()
  // -> WebContents::Activate() -> the browser's ActivateContents, where
  // Loafer switches the space; UI DevTools can't press that button (its
  // synthetic presses don't reach the click), so DevTools' activateTarget,
  // the same WebContents::Activate(), stands in for it -- and a page's
  // window.focus() and a notification take that path too. The button
  // itself is checked by hand.
  {
    const t = (await targets()).find(t => t.url === `${SITE}/video`);
    await br.send('Target.activateTarget', {targetId: t.id});
    const home = await until(async () => {
      const space = await sb.eval(`document.querySelector('#spaces .sp.on')?.title`);
      const p = await pageOf('video'); const vis = await p?.eval('document.visibilityState'); p?.close();
      return space === 'Home' && vis === 'visible' && !(await inPip('video')) ? space : null;
    }, 8000);
    check(!!home, `the video's tab asked forward from Work (as back to tab does): on its tab, in its own space, the small window closed (space ${await sb.eval(`document.querySelector('#spaces .sp.on')?.title`)})`);
    // As it was for the rest: Work on screen, the video popped out again.
    await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Work')?.click(), 1`);
    await until(() => inPip('video'), 8000);
  }
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Home')?.click(), 1`);
  await sleep(800);
  await show('video');
  check(!!await until(async () => !(await inPip('video')), 8000), 'back in its space, on its tab: the small window closes');
}

console.log('the window minimised');
{
  const t = (await targets()).find(t => t.url === `${SITE}/video`);
  const windowId = (await br.send('Browser.getWindowForTarget', {targetId: t.id})).result?.windowId;
  await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'minimized'}});
  await sleep(3000);
  check(!(await inPip('video')), 'minimised with the second switch off (as it starts): no picture-in-picture');
  await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'normal'}});
  await sleep(1500);
  // Headless has no window manager to cover or hide the window: whether
  // the switch on pops it out is checked by hand (docs above).
}

console.log('a borrowed video going home (LOAF-388)');
{
  // Clicked into a second window from its sidebar, the video leaves its
  // picture in the first (LOAF-129); the second window switched away sends
  // it back there, on screen (LOAF-386). On the way it must not pop out: it
  // did, a moment after it was home, and stayed out for good.
  const clickIn = async (c, name) => {
    const at = await c.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab .t')].find(e => e.textContent.trim() === ${JSON.stringify(name)})?.closest('.tab')?.getBoundingClientRect();
        return r ? {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)} : null; })()`);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await c.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
    }
    return true;
  };
  const windowOfPage = async name => {
    const t = (await targets()).find(t => t.url === `${SITE}/${name}`);
    return t && (await br.send('Browser.getWindowForTarget', {targetId: t.id})).result?.windowId;
  };
  await show('video');
  await until(async () => !(await inPip('video')), 6000);
  const one = await windowOfPage('video');
  await br.send('Target.createTarget', {url: `${SITE}/other2`, newWindow: true});
  const twoT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar') && t.id !== sidebarT.id), 8000);
  const two = twoT && await attach(twoT);
  await until(async () => (await windowOfPage('other2')) && two && await two.eval(`[...document.querySelectorAll('.today-list .tab .t')].some(e => e.textContent.trim() === 'video')`), 8000);
  const twoId = await windowOfPage('other2');
  // Borrowed, then the second window switched away: home, never popped out.
  await clickIn(two, 'video');
  const borrowed = await until(async () => (await windowOfPage('video')) === twoId, 6000);
  await sleep(1200);
  await clickIn(two, 'other2');
  let popped = false, home = false;
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if (await inPip('video')) popped = true;
    if ((await windowOfPage('video')) === one) home = true;
  }
  // Playing, given a moment: under the full suite's load on 157 the move
  // home once read paused, though alone it's playing in every run.
  const playsOn = !!await until(() => playing('video'), 3000);
  check(!!borrowed && home && !popped && playsOn,
        `borrowed into another window and switched away from there, it goes home playing and never pops out (borrowed ${!!borrowed}, home ${home}, popped ${popped}, playing ${playsOn})`);
  // Its own window switched to another tab: it still pops out.
  await show('other');
  check(!!await until(() => inPip('video'), 8000), 'the plain case still pops out: its own window shows another tab');
  await show('video');
  await until(async () => !(await inPip('video')), 8000);
  // Borrowed again, but its picture gone first -- another tab on screen in
  // the first window: nothing to go home to, so it pops out as before.
  await clickIn(two, 'video');
  await until(async () => (await windowOfPage('video')) === twoId, 6000);
  await sleep(1000);
  await show('other');
  await sleep(800);
  await clickIn(two, 'other2');
  check(!!await until(() => inPip('video'), 8000) && (await windowOfPage('video')) === twoId,
        'borrowed with no picture left to go home to, switched away from: it pops out where it is');
  await show('video');
  check(!!await until(async () => !(await inPip('video')), 8000), 'and pulled back and shown, it comes back in');
  two?.close();
}

console.log('bring it back (LOAF-389)');
{
  // While a page's video is out, "Bring it back" sits in the page, centred on
  // the video's box: Loafer's element, its insides in a closed shadow root,
  // made in an isolated world -- found here with DOM.getDocument's pierce.
  // Popped out by the page itself, as a site's own button does.
  const p = await pageOf('video');
  const pill = async () => {
    const doc = (await p.send('DOM.getDocument', {depth: -1, pierce: true})).result?.root;
    let host = null;
    const walk = n => { if (!host && n.nodeName === 'LOAFER-PIP-BACK') host = n; (n.children || []).forEach(walk); };
    if (doc) walk(doc);
    const button = host?.shadowRoots?.[0]?.children?.find(n => n.nodeName === 'BUTTON');
    if (!button) return null;
    const q = (await p.send('DOM.getBoxModel', {nodeId: button.nodeId})).result?.model?.border;
    if (!q) return null;
    const bg = ((await p.send('CSS.getComputedStyleForNode', {nodeId: button.nodeId})).result?.computedStyle || [])
        .find(c => c.name === 'background-color')?.value;
    return {x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2, w: q[4] - q[0], h: q[5] - q[1], bg};
  };
  const box = () => p.eval(`(() => { const r = document.getElementById('v').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
  await p.send('DOM.enable'); await p.send('CSS.enable');
  await show('video');
  await until(async () => !(await inPip('video')), 6000);
  // Room to scroll, the video lower down the page.
  await p.eval(`document.getElementById('v').style.margin = '300px 0 0 200px'; document.body.style.height = '3000px';
      window.__pageClicks = 0; document.addEventListener('click', () => window.__pageClicks++); 1`);
  check(!(await pill()), 'no pill while the video is in its page');
  await p.send('Runtime.evaluate', {expression: `document.getElementById('v').requestPictureInPicture().then(() => 1)`, awaitPromise: true, userGesture: true});
  await until(() => inPip('video'), 6000);
  const shown = await until(pill, 4000);
  const at = await box();
  check(!!shown && Math.abs(shown.x - at.x) <= 2 && Math.abs(shown.y - at.y) <= 2 && shown.w > 80 && shown.h >= 30,
        `the video out: "Bring it back" in the page, centred on the video's box (${shown && `${Math.round(shown.x)},${Math.round(shown.y)} ${Math.round(shown.w)}x${Math.round(shown.h)}`}; box ${at && `${Math.round(at.x)},${Math.round(at.y)}`})`);
  check(!!shown && !/rgba\(0, 0, 0, 0\)|transparent/.test(shown.bg || 'transparent'), `in the space's colour (${shown?.bg})`);
  // Part of the page, not a layer over it: during a real wheel scroll --
  // on the compositor, the page's main thread kept busy 40 ms in every 50 --
  // it stays on the video's box in every frame. Placed by script, it trailed
  // the box by 8-17 px in most frames of this scroll.
  {
    await p.eval(`document.getElementById('v').style.background = '#000';
        window.__busy = setInterval(() => { const t = performance.now(); while (performance.now() - t < 40); }, 50); 1`);
    await sleep(600);
    const frames = [], seen = new Map();
    let watching = true;
    const watch = (async () => {
      while (watching) {
        for (const f of fs.readdirSync(DUMP).filter(f => f.endsWith('.png'))) {
          const fp = path.join(DUMP, f);
          try {
            const t = fs.statSync(fp).mtimeMs;
            if (seen.get(fp) === t) continue;
            seen.set(fp, t);
            const img = decodePng(fs.readFileSync(fp));
            // The browser's window, not Settings': its picture of Oxford
            // is a black box as wide as the video's (LOAF-589).
            if (img.width >= 1200) frames.push(img);
          } catch {}
        }
        await sleep(4);
      }
    })();
    await p.send('Input.synthesizeScrollGesture', {x: 700, y: 500, yDistance: -200, speed: 300, gestureSourceType: 'mouse'});
    await sleep(300);
    watching = false; await watch;
    await p.eval(`clearInterval(window.__busy), 1`);
    // Per frame, in the column through the video's middle: its top (the first
    // black below the white page) and the pill's (the first non-black after).
    const dark = px => px[0] < 30 && px[1] < 30 && px[2] < 30;
    const want = (shown?.bg || '').match(/\d+/g)?.map(Number) || [-99, -99, -99];
    const pillColour = px => px.slice(0, 3).every((c, i) => Math.abs(c - want[i]) < 12);
    // Only the video's own window: more are open by now, each dumped (the
    // second window, the small one). Its box is the row of black exactly the
    // video's width.
    const measure = img => {
      for (let y = 0; y < img.height; y += 2) {
        let L = -1, R = -1;
        for (let x = 300; x < img.width; x++) {
          if (dark(img.px(x, y))) { if (L < 0) L = x; R = x; } else if (L >= 0) break;
        }
        if (L < 0 || Math.abs(R - L + 1 - 320) > 4) continue;
        const x = Math.round((L + R) / 2);
        let top = y;
        while (top > 0 && dark(img.px(x, top - 1))) top--;
        // The pill's own colour, not Chromium's "Playing in picture-in-picture"
        // drawn in the box above it.
        for (let yy = top; yy < Math.min(img.height, top + 240); yy++) if (pillColour(img.px(x, yy))) return {top, gap: yy - top};
        return null;
      }
      return null;
    };
    const m = frames.map(measure).filter(Boolean);
    const tops = new Set(m.map(f => f.top));
    const gaps = m.map(f => f.gap);
    const settled = gaps[gaps.length - 1];
    check(tops.size >= 5 && Math.abs(settled - (240 - 36) / 2) <= 2 && gaps.every(g => Math.abs(g - settled) <= 1),
          `scrolled by the wheel with the page busy: on the video's box in every frame (${m.length} frames, the box at ${tops.size} heights; pill top minus box top ${JSON.stringify(gaps)})`);
    await p.eval(`window.scrollTo(0, 0), 1`);
    await sleep(400);
  }
  await p.eval(`window.scrollBy(0, 150), 1`);
  await sleep(400);
  const moved = await pill(), at2 = await box();
  check(!!moved && !!shown && Math.abs((shown.y - moved.y) - 150) <= 2 && Math.abs(moved.y - at2.y) <= 2,
        `the page scrolled 150 px: the pill with it (${shown && moved && Math.round(shown.y - moved.y)} px)`);
  if (moved) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await p.send('Input.dispatchMouseEvent', {type, x: Math.round(moved.x), y: Math.round(moved.y), button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
    }
  }
  check(!!await until(async () => !(await inPip('video')), 6000), 'clicked, the video is back in its page');
  check(!!await until(async () => !(await pill()), 3000), 'and the pill is gone');
  check(await p.eval(`window.__pageClicks`) === 0, 'the page never heard the click');
  // A player laid out as many are: the video in an absolutely positioned box
  // under a positioned body. Anchored there too -- as Chromium anchors to a
  // video in an absolute or fixed box, and to an absolute video itself
  // (tried 2026-10-27); the script's placement, for a layout CSS won't
  // anchor to, is a guard none of those needed.
  await p.eval(`(() => { const v = document.getElementById('v'), w = document.createElement('div');
      w.style.cssText = 'position:absolute;left:40px;top:500px'; v.style.margin = '0'; v.before(w); w.append(v);
      document.body.style.position = 'relative'; window.scrollTo(0, 0); return 1; })()`);
  await p.send('Runtime.evaluate', {expression: `document.getElementById('v').requestPictureInPicture().then(() => 1)`, awaitPromise: true, userGesture: true});
  await until(() => inPip('video'), 6000);
  await sleep(1200);
  const fell = await pill(), at3 = await box();
  check(!!fell && Math.abs(fell.x - at3.x) <= 2 && Math.abs(fell.y - at3.y) <= 2,
        `a video in an absolutely positioned box: the pill on it all the same (${fell && `${Math.round(fell.x)},${Math.round(fell.y)}`}; box ${at3 && `${Math.round(at3.x)},${Math.round(at3.y)}`})`);
  await p.send('Runtime.evaluate', {expression: `document.exitPictureInPicture().then(() => 1)`, awaitPromise: true});
  check(!!await until(async () => !(await pill()), 3000), 'and gone once the video is back');
  p.close();
}

console.log('pop it out yourself (LOAF-390)');
{
  // The toggle: Loafer's element in the page, on the video under the
  // pointer, its button in the video's top right corner, or down its right
  // edge clear of the player's own (LOAF-425) -- found as 389's
  // pill is, through the closed shadow root. And the key, Alt+P, rebindable,
  // and the command bar's "pip".
  const p = await pageOf('video');
  await p.send('DOM.enable'); await p.send('CSS.enable');
  await show('video');
  await until(async () => !(await inPip('video')), 6000);
  await p.eval(`window.__pageClicks = 0; 1`);
  const toggle = async () => {
    const doc = (await p.send('DOM.getDocument', {depth: -1, pierce: true})).result?.root;
    let host = null;
    const walk = n => { if (!host && n.nodeName === 'LOAFER-PIP-TOGGLE') host = n; (n.children || []).forEach(walk); };
    if (doc) walk(doc);
    const button = host?.shadowRoots?.[0]?.children?.find(n => n.nodeName === 'BUTTON');
    if (!button) return null;
    const display = ((await p.send('CSS.getComputedStyleForNode', {nodeId: host.nodeId})).result?.computedStyle || [])
        .find(c => c.name === 'display')?.value;
    if (display === 'none') return null;
    const q = (await p.send('DOM.getBoxModel', {nodeId: button.nodeId})).result?.model?.border;
    if (!q) return null;
    const a = button.attributes || [];
    const title = (await p.send('DOM.getAttributes', {nodeId: button.nodeId})).result?.attributes || a;
    const ti = title.indexOf('title');
    return {x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2, w: q[4] - q[0], top: q[1], right: q[4],
            title: ti >= 0 ? title[ti + 1] : ''};
  };
  const vbox = () => p.eval(`(() => { const r = document.getElementById('v').getBoundingClientRect();
      return {l: r.left, t: r.top, r: r.right, b: r.bottom, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  const move = (x, y) => p.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'none'});
  const keyTo = async (c, modifiers, k, code, vk) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    }
  };
  const ALT = 1, CTRL = 2;
  await move(5, 5);
  await sleep(400);
  check(!(await toggle()), 'no toggle with the pointer off the video');
  const vb = await vbox();
  await move(vb.x, vb.y);
  const t = await until(toggle, 3000);
  // LOAF-425: in its top right corner, the video's own buttons absent.
  check(!!t && Math.abs(t.right - (vb.r - 10)) <= 2 && Math.abs(t.top - (vb.t + 10)) <= 2 && Math.round(t.w) === 36,
        `the pointer on the video: the toggle in its top right corner (${t && `right ${Math.round(t.right)} top ${Math.round(t.top)} ${Math.round(t.w)} px`}; video right ${Math.round(vb.r)} top ${Math.round(vb.t)})`);
  check(t?.title === 'Picture in picture (Alt+P)', `its tooltip names the key (${t?.title})`);
  // LOAF-425: never on the player's own buttons, never showing through what
  // of the page lies over the video, and pinned: chosen as the pointer comes
  // onto the video, then still through a scroll. A stand-in player further
  // down: its video, buttons in its top right corner and the spot below.
  {
    await p.eval(`(() => {
      document.body.style.minHeight = '3000px';
      const pl = document.createElement('div');
      pl.id = 'player';
      pl.style.cssText = 'position:absolute;left:60px;top:1400px;width:480px;height:270px';
      const v = document.createElement('video');
      v.id = 'v2'; v.src = '/clip.webm'; v.muted = true; v.autoplay = true; v.loop = true;
      v.style.cssText = 'position:absolute;inset:0;width:480px;height:270px';
      pl.append(v);
      const btn = (id, css) => { const b = document.createElement('button'); b.id = id; b.className = 'ctl';
        b.style.cssText = 'position:absolute;width:36px;height:36px;padding:0;' + css; pl.append(b); return b; };
      btn('corner', 'right:10px;top:10px');
      btn('below', 'right:10px;top:54px');
      document.body.append(pl);
      window.scrollTo(0, 1150);
      return 1; })()`);
    await sleep(1200);
    const v2 = () => p.eval(`(() => { const r = document.getElementById('v2').getBoundingClientRect();
        return {l: r.left, t: r.top, r: r.right, b: r.bottom}; })()`);
    const clear = tb => p.eval(`[...document.querySelectorAll('#player .ctl')].every(b => { const r = b.getBoundingClientRect();
        return ${tb.x} + 18 <= r.left || ${tb.x} - 18 >= r.right || ${tb.y} + 18 <= r.top || ${tb.y} - 18 >= r.bottom; })`);
    const off = async () => { await move(5, 5); await sleep(300); };
    let w = await v2();
    await move(Math.round(w.l + 120), Math.round(w.t + 130));
    let a = await until(toggle, 3000);
    check(!!a && Math.abs(a.right - (w.r - 10)) <= 2 && Math.abs(a.top - (w.t + 98)) <= 2 && await clear(a),
          `the player's own buttons in its top right corner and below: the toggle the first free spot down the edge, on none of them (top ${a && Math.round(a.top - w.t)} into the video, right ${a && Math.round(w.r - a.right)} in)`);
    // The whole right edge taken: not shown.
    await off();
    await p.eval(`(() => { const pl = document.getElementById('player');
      for (let y = 0; y < 270; y += 30) { const b = document.createElement('button'); b.className = 'ctl col';
        b.style.cssText = 'position:absolute;right:0;width:60px;height:30px;padding:0;top:' + y + 'px'; pl.append(b); }
      return 1; })()`);
    await move(Math.round(w.l + 120), Math.round(w.t + 131));
    await sleep(500);
    check(!(await toggle()), 'the right edge all buttons: no toggle');
    // A click-to-pause layer over the whole video, with a pointing hand: the
    // player's, not a control -- the corner again.
    await off();
    await p.eval(`(() => { document.querySelectorAll('#player .ctl').forEach(b => b.remove());
      const o = document.createElement('div'); o.style.cssText = 'position:absolute;inset:0;cursor:pointer';
      document.getElementById('player').append(o); return 1; })()`);
    w = await v2();
    const px = Math.round(w.l + 120), py = Math.round(w.t + 130);
    await move(px, py);
    a = await until(toggle, 3000);
    check(!!a && Math.abs(a.top - (w.t + 10)) <= 2,
          `a click-to-pause layer with a pointing hand over all of it: the toggle in the corner all the same (top ${a && Math.round(a.top - w.t)} into the video)`);
    // Pinned through a scroll: a sticky header, the page scrolled under it
    // in steps with the pointer still, the toggle sampled at each -- in its
    // corner or hidden, never anywhere else; hidden once the header is over
    // the corner, never drawn over it; back in the corner scrolled back.
    await p.eval(`(() => { const h = document.createElement('div'); h.id = 'masthead';
      h.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:200px;background:#c33;z-index:10';
      document.body.append(h); return 1; })()`);
    const moved = [];
    let hiddenUnder = false, overBar = false;
    for (let dy = 0; dy <= 120; dy += 10) {
      await p.eval(`window.scrollTo(0, ${1150 + dy}), 1`);
      await sleep(160);
      const vw = await v2(), x = await toggle();
      if (x && Math.abs(x.top - (vw.t + 10)) > 2) moved.push(`${dy}: ${Math.round(x.top - vw.t)}`);
      if (x && x.top < 200) overBar = true;
      if (!x && vw.t + 10 < 200) hiddenUnder = true;
    }
    check(moved.length === 0 && !overBar && hiddenUnder,
          `scrolled under a sticky header with the pointer still: pinned in its corner, hidden once the header covers it, never over it (${moved.length ? 'moved: ' + moved.join(', ') : 'never moved'}${overBar ? ', drawn over the header' : ''})`);
    await p.eval(`window.scrollTo(0, 1150), 1`);
    await sleep(400);
    w = await v2();
    a = await until(toggle, 3000);
    check(!!a && Math.abs(a.top - (w.t + 10)) <= 2, `scrolled back: in its corner again (top ${a && Math.round(a.top - w.t)} into the video)`);
    // A button of the player's turning up on the pinned spot later, as a
    // player's fading in does: moved once, down the edge, and pinned there.
    await p.eval(`(() => { document.getElementById('masthead').remove();
      const b = document.createElement('button'); b.className = 'ctl'; b.id = 'late';
      b.style.cssText = 'position:absolute;right:10px;top:10px;width:36px;height:36px;padding:0;z-index:2';
      document.getElementById('player').append(b); return 1; })()`);
    await move(px + 2, py);
    await sleep(300);
    a = await toggle();
    await move(px + 4, py + 1);
    await sleep(300);
    const a2 = await toggle();
    check(!!a && Math.abs(a.top - (w.t + 54)) <= 2 && !!a2 && Math.abs(a2.top - a.top) <= 1 && await clear(a),
          `a button of the player's turning up on its spot later: moved once down the edge, off it, and stays (${a && Math.round(a.top - w.t)}, then ${a2 && Math.round(a2.top - w.t)})`);
    await p.eval(`(() => { document.getElementById('player').remove();
      document.body.style.minHeight = ''; window.scrollTo(0, 0); return 1; })()`);
    await sleep(600);
    await off();
  }
  // A small video: none.
  await p.eval(`(() => { const s = document.createElement('video'); s.src = '/clip.webm'; s.muted = true; s.autoplay = true; s.loop = true;
      s.style.cssText = 'position:fixed;left:700px;top:40px;width:150px;height:100px'; document.body.append(s); return 1; })()`);
  await sleep(1000);
  await move(775, 90);
  await sleep(400);
  check(!(await toggle()), 'none on a video under 200 px wide');
  // Pressed with the real pointer.
  await move(vb.x, vb.y);
  const t2 = await until(toggle, 3000);
  if (t2) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await p.send('Input.dispatchMouseEvent', {type, x: Math.round(t2.x), y: Math.round(t2.y), button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
    }
  }
  check(!!await until(() => inPip('video'), 6000), 'pressed, the video pops out');
  check(await p.eval(`window.__pageClicks`) === 0, 'the page never heard the click');
  // Out on purpose stays out: its tab shown again, it isn't brought back.
  await show('other');
  await sleep(800);
  await show('video');
  await sleep(2000);
  check(!!await inPip('video'), 'out on purpose, its tab shown again: still out');
  // The key: back, out, back.
  await keyTo(p, ALT, 'p', 'KeyP', 80);
  check(!!await until(async () => !(await inPip('video')), 6000), 'Alt+P brings it back in');
  await keyTo(p, ALT, 'p', 'KeyP', 80);
  check(!!await until(() => inPip('video'), 6000), 'Alt+P again pops it out: the video its tab plays');
  await keyTo(p, ALT, 'p', 'KeyP', 80);
  await until(async () => !(await inPip('video')), 6000);
  // Rebound in Settings > Shortcuts: the new key works, and the tooltip
  // names it at once -- the page needn't load again.
  {
    const c = await openSettingsWindow(PORT, {group: 'shortcuts'});
    await until(() => c.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
    const find = () => c.eval(`(() => { const r = [...document.querySelectorAll('#shortcuts .row')].find(r => r.querySelector('.row-label').textContent === 'Picture in picture');
        return r ? {id: r.id, keys: r.querySelector('.chord').textContent} : null; })()`);
    const row = await until(find, 5000);
    check(row?.keys === 'Alt+P', `Settings > Shortcuts lists it on Alt+P (${JSON.stringify(row)})`);
    if (row) {
      await c.eval(`document.querySelector('#${row.id} .chord').focus(), document.querySelector('#${row.id} .chord').click(), 1`);
      await sleep(200);
      await keyTo(c, CTRL | ALT, 'y', 'KeyY', 89);
      await until(async () => /Y/.test((await find())?.keys || ''), 4000);
    }
    const rebound = await find();
    await closeSettingsWindow(c);
    await sleep(600);
    await move(5, 5);
    await sleep(200);
    await move(vb.x, vb.y);
    const t3 = await until(async () => { const x = await toggle(); return x && x.title !== 'Picture in picture (Alt+P)' && x; }, 4000);
    check(/Y/.test(rebound?.keys || '') && t3?.title === `Picture in picture (${rebound.keys})`,
          `rebound to ${rebound?.keys}: the tooltip names it (${t3?.title})`);
    await keyTo(p, CTRL | ALT, 'y', 'KeyY', 89);
    check(!!await until(() => inPip('video'), 6000), 'and the new key pops it out');
    await keyTo(p, CTRL | ALT, 'y', 'KeyY', 89);
    await until(async () => !(await inPip('video')), 6000);
    const c2 = await openSettingsWindow(PORT, {group: 'shortcuts'});
    await until(() => c2.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
    if (rebound) await c2.eval(`document.querySelector('#${rebound.id} .icon-btn').click(), 1`);
    await until(() => c2.eval(`[...document.querySelectorAll('#shortcuts .row')].find(r => r.querySelector('.row-label').textContent === 'Picture in picture')?.querySelector('.chord').textContent === 'Alt+P'`), 4000);
    await closeSettingsWindow(c2);
    await sleep(600);
  }
  // The command bar: "pip" offers it with its key; Enter runs it.
  {
    await sb.eval(`document.querySelector('#urlopen').click(), 1`);
    // This window's bar: each window has one, and the second window's,
    // opened earlier, is there too. The one that has the focus now.
    const bar = await until(async () => {
      for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
        const c = await attach(t);
        if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
        c.close();
      }
      return null;
    }, 6000);
    if (bar) {
      // Typed once the bar has finished opening -- it fills its field with
      // the page's address as it does, over anything typed before.
      const rowNow = () => bar.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === 'Picture in picture');
          return r ? {kind: r.querySelector('.kind').textContent} : null; })()`);
      const r = await until(async () => {
        await bar.eval(`(() => { const i = document.getElementById('input'); if (i.value !== 'pip') { i.value = 'pip'; i.setSelectionRange(3, 3);
            i.dispatchEvent(new Event('input', {bubbles: true})); } return 1; })()`);
        await sleep(300);
        return rowNow();
      }, 6000);
      const seen = r ? '' : JSON.stringify(await bar.eval(`({visible: document.visibilityState, value: document.getElementById('input').value,
          rows: [...document.querySelectorAll('#results .match')].map(r => r.querySelector('.main').textContent)})`));
      check(r?.kind === 'Alt+P', `the command bar offers "Picture in picture" for "pip", with its key (${JSON.stringify(r)}${seen && `; ${seen}`})`);
      await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})), 1`);
      check(!!await until(() => inPip('video'), 6000), '"pip" and Enter pops the video out');
      bar.close();
    } else {
      check(false, 'the command bar opens');
    }
    await sleep(600);
    await keyTo(p, ALT, 'p', 'KeyP', 80);
    await until(async () => !(await inPip('video')), 6000);
  }
  p.close();
}

console.log('no speech download');
check(!/SODA/i.test(fs.readFileSync(LOG, 'utf8')),
      'a profile with a speech pack registered by the old captions button asks for no SODA download (LOAF-188)');

// ---------------------------------------------------------------------------
await quitCleanly(child, LOG, check, 'pip', () => br.send('Browser.close'));

// A browser of its own: pressing the question's button takes a feature that
// leaves the small window's buttons lit as if hovered.
console.log('a window the site draws itself asks first (LOAF-673)');
const PROFILE2 = path.join(TMP, 'p2'), LOG2 = path.join(TMP, 'chrome2.log');
fs.mkdirSync(path.join(PROFILE2, 'Default'), {recursive: true});
fs.copyFileSync(path.join(TMP, 'seed'), path.join(PROFILE2, 'Default', 'Preferences'));
exited = false;
child = start(PROFILE2, LOG2, 'LoaferShell,ui-debug-tools-enable-synthetic-events');
child.on('exit', () => { exited = true; });
await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
sb = await attach(await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar'))));
await open('video'); await open('other');
{
  // Every window's texts and buttons, over UI DevTools; |press| presses one.
  const asked = async press => {
    const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
    try {
      await ui.send('DOM.enable'); await ui.send('CSS.enable');
      const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root, says = [], buttons = {};
      const attr = (n, k) => { const a = n.attributes || [], i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
      const walk = async (n, button) => {
        const c = attr(n, 'class');
        if (c === 'MdTextButton') button = n;
        if (c === 'Label' || c === 'LabelButtonLabel') {
          for (const m of (await ui.send('CSS.getMatchedStylesForNode', {nodeId: n.nodeId})).result?.matchedCSSRules || []) {
            const p = m.rule.style.cssProperties.find(p => p.name === 'Text');
            if (p?.value) { says.push(p.value); if (button) buttons[p.value] = button.nodeId; }
          }
        }
        for (const k of n.children || []) await walk(k, button);
      };
      await walk(doc, null);
      const label = Object.keys(buttons).find(b => press?.test(b));
      if (label) {
        await sleep(1000);  // a prompt's buttons ignore a press that comes too soon
        const b = (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: buttons[label]})).result.boundsInScreen;
        for (const type of ['mousePressed', 'mouseReleased']) {
          await ui.send('DOM.dispatchMouseEvent', {nodeId: buttons[label], event: {type, x: Math.round(b.width / 2), y: Math.round(b.height / 2), button: 'left', wheelDirection: 'none'}});
        }
      }
      return {says: says.filter(t => /allow|block|every visit|picture-in-picture/i.test(t)), pressed: label};
    } finally { ui.close(); }
  };
  // The video on its own: out with no question, as ever.
  await show('video');
  await until(() => playing('video'), 10000);
  await sleep(1500);
  await show('other');
  check(!!await until(() => inPip('video'), 8000), 'a plain video pops out');
  let q = await asked();
  check(!q.says.length, `and asks nothing (${q.says.join(' / ') || 'nothing'})`);
  await show('video');
  await until(async () => !(await inPip('video')), 6000);
  await (await pageOf('video'))?.eval(`document.getElementById('v').pause(), 1`);

  await open('drawn');
  await until(() => playing('drawn'), 10000);
  await sleep(2000);
  await show('other');
  const own = async () => { const p = await pageOf('drawn'); const v = await p?.eval(`!!window.own && !own.closed`); p?.close(); return v; };
  await until(own, 8000);
  q = await until(async () => { const x = await asked(); return x.says.length && x; }, 8000) || {says: []};
  check(q.says.length > 1, `a window a site draws itself comes with a question over it (${q.says.join(' / ') || 'nothing asked'})`);
  if (process.env.SHOTS) for (const f of fs.readdirSync(DUMP)) fs.copyFileSync(path.join(DUMP, f), path.join(process.env.SHOTS, f));
  const no = await asked(/block|don.t allow|not now/i);
  check(!!no.pressed && !!await until(async () => !(await own()), 8000), `its "${no.pressed}" closes it`);
  await show('drawn'); await sleep(1500);
  await show('other'); await sleep(3000);
  check(!(await own()), 'and it doesn\'t come back at the next switch of tab');
}
await quitCleanly(child, LOG2, check, 'pip, asked', () => br.send('Browser.close'));
console.log(failures ? `\n${failures} picture-in-picture check(s) failed` : '\nall picture-in-picture checks passed');
process.exit(failures ? 1 : 0);
