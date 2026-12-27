#!/usr/bin/env node
// The sidebar's media player (LOAF-206). A page playing something -- music,
// or a video -- shows above the sidebar's footer while another tab is on
// screen, and hides on its own tab. At rest: sound bars, the title, and for a
// video the picture-in-picture button (music has none). On hover: the site,
// a scrub bar and previous / play-pause / next. Its buttons reach the page:
// pause and play, the page's own previous and next track, a seek, picture-
// in-picture in and out. Paused, it stays. A click on it opens the tab, from
// another space too. With the tab gone, it goes.
// The tab's own row (LOAF-212): sound bars while it plays; hovered, the
// speaker, which mutes and unmutes it, pressed as a person presses; muted,
// the slashed speaker, which stays while it's muted, paused or not; the
// menu's Mute tab / Unmute tab; and an open pin's row the same.
// A track change (LOAF-213): a page that skips by swapping its source -- for
// a moment there's no session -- keeps the player on screen throughout; a
// source that never comes back lets it go after the 3 s hold; its tab
// closed, it goes at once. Parked (LOAF-207): with the sidebar hidden and
// music playing, the page stays drawn out of sight, still and paused, and a
// peek's card has its content from the first frame it shows.
//
// The stack (LOAF-223): three pages playing are three strips, the newest at
// the bottom; on one's own tab only its strip hides, and is back in its
// place after; the middle one's pause and next reach its page alone; a
// closed tab takes only its strip; past three, "+1 more", the rest shown
// while hovered; a track change on one keeps the others on screen. Paused, a
// tab's sound bars are held for the 2 s grace.
//
//   node scripts/verify-media-player.mjs <chrome binary> <port> [shots dir]
//
// Uses <port> (DevTools), <port>+1 (the test pages) and <port>+2 (UI
// DevTools, for the peek). Its own browser, on a
// green space and a second one, with window dumps; with a shots dir, the
// player at rest and open, for music and for a video, cropped into it.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, diff, hex} from './lib/png.mjs';
import {crop, encodePng, fromPng} from './lib/png-write.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const base = `http://127.0.0.1:${PORT}`;
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const GREEN = '#2fda85';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-media-'));
const DUMP = path.join(TMP, 'dump');
fs.mkdirSync(DUMP);

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}

// --- The pages -----------------------------------------------------------------
// Music: a 20 s tone (a WAV made in the page), looping, with the Media
// Session's words and its own previous / next track, counted.
const MUSIC = `<!doctype html><title>Music page</title><body>
<script>
  const rate = 8000, n = rate * 20, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 8) * 6000, true);
  window.media = new Audio(URL.createObjectURL(new Blob([b], {type: 'audio/wav'})));
  media.loop = true; document.body.append(media);
  window.prev = 0; window.next = 0;
  navigator.mediaSession.metadata = new MediaMetadata({title: 'A test tone', artist: 'Loafer'});
  navigator.mediaSession.setActionHandler('previoustrack', () => prev++);
  navigator.mediaSession.setActionHandler('nexttrack', () => next++);
  window.go = () => media.play().then(() => 'playing', e => String(e));
</script>`;
// A video: 6 s of a moving canvas with a tone -- media under 5 s doesn't
// take the audio focus -- recorded in the page, then played looping in a
// <video>: picture and sound, so it can go into picture-in-picture.
const VIDEO = `<!doctype html><title>Video page</title><body>
<video id="v" loop playsinline width="320" height="180"></video>
<script>
  window.media = document.getElementById('v');
  navigator.mediaSession.metadata = new MediaMetadata({title: 'A test video', artist: 'Loafer'});
  window.go = async () => {
    const c = Object.assign(document.createElement('canvas'), {width: 320, height: 180});
    const g = c.getContext('2d'); let t = 0;
    const draw = setInterval(() => { g.fillStyle = '#123'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#6c6'; g.fillRect((t += 8) % 320, 60, 60, 60); }, 40);
    const ac = new AudioContext(), osc = ac.createOscillator(), dst = ac.createMediaStreamDestination();
    osc.connect(dst); osc.start();
    const stream = new MediaStream([...c.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, {mimeType: 'video/webm'}), parts = [];
    rec.ondataavailable = e => parts.push(e.data);
    const done = new Promise(r => rec.onstop = r);
    rec.start(); await new Promise(r => setTimeout(r, 6000)); rec.stop(); await done;
    clearInterval(draw); osc.stop();
    media.src = URL.createObjectURL(new Blob(parts, {type: 'video/webm'}));
    return media.play().then(() => 'playing', e => String(e));
  };
</script>`;
// Tracks as music sites skip them (LOAF-213): next swaps the source, and
// for that moment there is no session.
const SWAP = MUSIC.replace('<title>Music page</title>', '<title>Swap page</title>')
    .replace("new MediaMetadata({title: 'A test tone', artist: 'Loafer'})", "new MediaMetadata({title: 'Track 1', artist: 'Loafer'})")
    .replace("navigator.mediaSession.setActionHandler('nexttrack', () => next++);",
             `window.track = 1;
  navigator.mediaSession.setActionHandler('nexttrack', () => {
    track++; media.pause(); media.src = URL.createObjectURL(new Blob([b], {type: 'audio/wav'}));
    navigator.mediaSession.metadata = new MediaMetadata({title: 'Track ' + track, artist: 'Loafer'});
    setTimeout(() => media.play(), 400);  // the next song loading
  });
  window.dropSource = () => { media.pause(); media.removeAttribute('src'); media.load(); navigator.mediaSession.metadata = null; return 1; };
  window.restore = () => { media.src = URL.createObjectURL(new Blob([b], {type: 'audio/wav'}));
    navigator.mediaSession.metadata = new MediaMetadata({title: 'Track ' + track, artist: 'Loafer'}); return go(); };`);
http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  if (req.url.startsWith('/swap')) return res.end(SWAP);
  if (req.url.startsWith('/music')) return res.end(MUSIC);
  if (req.url.startsWith('/video')) return res.end(VIDEO);
  // A music page of its own name, for the stack (LOAF-223).
  if (req.url.startsWith('/tone/')) {
    const name = decodeURIComponent(req.url.slice(6));
    return res.end(MUSIC.replace('<title>Music page</title>', `<title>${name} page</title>`)
        .replace("new MediaMetadata({title: 'A test tone', artist: 'Loafer'})", `new MediaMetadata({title: ${JSON.stringify(name)}, artist: 'Loafer'})`));
  }
  res.end(`<!doctype html><title>Other page</title><p>${req.url}`);
}).listen(SITE_PORT, '127.0.0.1');

// --- The browser ---------------------------------------------------------------
const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, favorites: [], next_id: 3, spaces: [
    {id: 1, name: 'Home', emoji: '', color: GREEN, folders: [], pins: []},
    {id: 2, name: 'Work', emoji: '', color: '#1e2b4a', folders: [], pins: []}]}}}));
const logPath = path.join(profile, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
  // Played to a fake output, not the desktop's speakers: the pages still
  // play, the media sessions and their clocks go on, and nothing is heard.
  '--disable-audio-output',
  '--autoplay-policy=no-user-gesture-required', `--ozone-dump-file=${DUMP}`,
  '--ozone-override-screen-size=1920,1200',
  // The peek, over UI DevTools (LOAF-207).
  `--enable-ui-devtools=${PORT + 2}`, '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events',
  `${SITE}/other`,
], {stdio: ['ignore', fs.openSync(logPath, 'w'), fs.openSync(logPath, 'a')]});
process.on('exit', () => child?.kill('SIGKILL'));
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`${base}/json/version`).then(r => r.ok), 30000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no DevTools connection to ${wsUrl}`)), 10000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
  });
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async (expression, userGesture = false) =>
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());
async function attach(match, ms = 8000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  c.target = t;
  return c;
}
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'), 10000);
if (!sidebar) { check(false, 'the sidebar is there'); process.exit(1); }
await sleep(1500);

async function openTab(url) {
  const {targetId} = (await br.send('Target.createTarget', {url})).result;
  const page = await attach(t => t.id === targetId);
  await until(() => page.eval(`document.readyState === 'complete'`));
  return page;
}
const activate = page => br.send('Target.activateTarget', {targetId: page.target.id});
// The stack's strips the sidebar shows (LOAF-223), in order, newest last; a
// strip folded behind "+N more" isn't one. NEWEST is the bottom one -- the
// single player's place before the stack -- which the checks below drive.
const SHOWN = `[...document.querySelectorAll('#players > .player')].filter(e => !e.hidden && getComputedStyle(e).display !== 'none')`;
const NEWEST = `(${SHOWN}).pop()`;
// The newest strip as the sidebar shows it, and the titles of all shown.
const playerNow = () => sidebar.eval(`(() => {
  const p = ${NEWEST}; const vis = e => !!e && !e.hidden && !e.closest('[hidden]');
  const q = c => p ? p.querySelector('.' + c) : null;
  return {shown: !!p, title: q('pl-title')?.textContent || '', sub: q('pl-sub')?.textContent || '',
          paused: !!p && p.classList.contains('paused'), pip: vis(q('pl-pip')), pipOn: !!q('pl-pip')?.classList.contains('on'),
          prev: vis(q('pl-prev')), next: vis(q('pl-next')), scrub: vis(q('pl-scrub')),
          at: q('pl-at')?.textContent || '', len: q('pl-len')?.textContent || '',
          titles: (${SHOWN}).map(e => e.querySelector('.pl-title').textContent)};
})()`);
// A selector of the old single player, as the newest strip's: "#player .x"
// and "#pl-x" (now the class pl-x).
const inNewest = sel => sel.startsWith('#player ') ? `${NEWEST}?.querySelector('${sel.slice(8)}')`
    : sel.startsWith('#pl-') ? `${NEWEST}?.querySelector('.${sel.slice(1)}')` : `document.querySelector('${sel}')`;
const box = sel => sidebar.eval(`(() => { const r = ${inNewest(sel)}.getBoundingClientRect();
    return {x: r.left, y: r.top, w: r.width, h: r.height}; })()`);
// A real pointer over the sidebar's page: hover opens the player.
const mouse = (type, x, y) => sidebar.send('Input.dispatchMouseEvent',
    {type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
async function clickIn(sel, fx = 0.5) {
  // In the part that unfolds on hover: open it first, then find it.
  if (await sidebar.eval(`!!${inNewest(sel)}.closest('.pl-more')`)) {
    await hoverPlayer();
  }
  const b = await box(sel);
  const x = b.x + b.w * fx, y = b.y + b.h / 2;
  await mouse('mouseMoved', x, y); await sleep(250);
  await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
}
async function hoverPlayer() {
  const b = await box('#player .pl-row');
  await mouse('mouseMoved', b.x + b.w / 2, b.y + b.h / 2);
  await sleep(500);  // the unfolding
}
const mouseAway = () => mouse('mouseMoved', 5, 5);

// The newest dump of the window, and the player cropped from it.
async function shot(name) {
  if (!SHOTS) return;
  await sleep(600);
  const files = fs.readdirSync(DUMP).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(DUMP, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  const img = files.map(({f}) => { try { return decodePng(fs.readFileSync(path.join(DUMP, f))); } catch { return null; } })
      .find(i => i && i.width >= 1000);
  if (!img) return;
  // The sidebar's lower part, where the player is.
  fs.mkdirSync(SHOTS, {recursive: true});
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), encodePng(crop(fromPng(img), 0, img.height - 330, 290, 330)));
}

// --- Music -----------------------------------------------------------------------
const music = await openTab(`${SITE}/music`);
check((await music.eval('go()', true)) === 'playing', 'the music page plays');
const other = await openTab(`${SITE}/other2`);
await activate(other);
let p = await until(async () => { const x = await playerNow(); return x.shown && x.title ? x : null; }) || await playerNow();
check(p.shown && p.title === 'A test tone' && /Loafer/.test(p.sub) && /127\.0\.0\.1/.test(p.sub),
      `on another tab, the player shows it: its title, artist and site (${JSON.stringify({title: p.title, sub: p.sub})})`);
check(!p.pip && !p.paused, `music: sound bars going, no button at rest (${JSON.stringify({pip: p.pip, paused: p.paused})})`);
check(p.prev && p.next && p.scrub && p.len === '0:20', `open, previous and next (the page has them) and a scrub bar, 0:20 long (${JSON.stringify({prev: p.prev, next: p.next, len: p.len})})`);
await shot('music-rest');
await hoverPlayer();
await shot('music-open');
await activate(music);
check(!!await until(async () => !(await playerNow()).shown), 'on the playing tab it hides');
await activate(other);
check(!!await until(async () => (await playerNow()).shown), 'and on another tab it is back');

// Its buttons.
await clickIn('#pl-play');
check(!!await until(() => music.eval('media.paused')), 'pause pauses the page');
p = await until(async () => { const x = await playerNow(); return x.paused ? x : null; }) || await playerNow();
check(p.shown && p.paused, 'paused, it stays, the bars still');
await clickIn('#pl-play');
check(!!await until(() => music.eval('!media.paused')), 'play plays it again');
await clickIn('#pl-next');
check(!!await until(() => music.eval('next === 1')), 'next reaches the page\'s own next track');
await clickIn('#pl-prev');
check(!!await until(() => music.eval('prev === 1')), 'previous its previous track');
await hoverPlayer();
await clickIn('#pl-bar', 0.75);
const t = await until(async () => { const x = await music.eval('media.currentTime'); return x > 13 && x < 17 ? x : null; });
check(!!t, `the scrub bar seeks: three quarters along, at ${(t || await music.eval('media.currentTime')).toFixed(1)} s of 20`);
await mouseAway();

// --- The tab's own speaker (LOAF-212) --------------------------------------------
// A row, found by its title, as the sidebar draws it.
const rowState = title => sidebar.eval(`(() => {
  const row = [...document.querySelectorAll('.tab')].find(r => r.querySelector(':scope > .t')?.textContent === ${JSON.stringify(title)});
  if (!row) return null;
  const vis = sel => { const e = row.querySelector(sel); if (!e) return false; const cs = getComputedStyle(e);
                       return cs.display !== 'none' && cs.visibility === 'visible' && e.getBoundingClientRect().width > 0; };
  const r = row.getBoundingClientRect(), au = row.querySelector('.au'), a = au ? au.getBoundingClientRect() : null;
  return {on: row.classList.contains('snd-on'), muted: row.classList.contains('snd-muted'),
          active: row.classList.contains('active'), pin: row.classList.contains('pin-slot'),
          bars: vis('.snd-eq'), speaker: vis('.au'), slashed: vis('.au .au-off'), tip: au ? au.title : '',
          row: {x: r.left + 40, y: r.top + r.height / 2},
          au: a && a.width ? {x: a.left + a.width / 2, y: a.top + a.height / 2} : null};
})()`);
async function press({x, y}, button = 'left') {
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, button: 'none'});
  await sleep(200);
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1});
  await sleep(120);  // a person's press
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1});
}
// The row's menu, right-clicked, and one of its items pressed; its labels.
async function menuPick(title, label) {
  await mouseAway(); await sleep(200);
  await press((await rowState(title)).row, 'right');
  const labels = await until(() => sidebar.eval(`(() => { const m = document.querySelector('.ctx');
      return m ? [...m.querySelectorAll('.ctx-item')].map(b => b.textContent) : null; })()`), 3000) || [];
  const at = await sidebar.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === ${JSON.stringify(label)});
      if (!b) return null; const r = b.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
  if (at) await press(at);
  else await sidebar.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  return labels;
}
await mouseAway();
let row = await until(async () => { const r = await rowState('Music page'); return r?.on && r.bars ? r : null; }) || await rowState('Music page');
check(row?.on && row.bars && !row.speaker, `the playing tab's row shows sound bars, no speaker at rest (${JSON.stringify(row && {on: row.on, bars: row.bars, speaker: row.speaker})})`);
const quiet = await rowState('Other page');
check(quiet && !quiet.on && !quiet.bars, 'a silent tab\'s row shows nothing');
await mouse('mouseMoved', row.row.x, row.row.y); await sleep(300);
row = await rowState('Music page');
check(row.speaker && !row.bars && !row.slashed && row.tip === 'Mute tab',
      `hovered, the bars become the speaker, "Mute tab" (${JSON.stringify({speaker: row.speaker, bars: row.bars, tip: row.tip})})`);
await press(row.au);
row = await until(async () => { const r = await rowState('Music page'); return r?.muted ? r : null; }, 4000) || await rowState('Music page');
check(row.muted && row.slashed && row.tip === 'Unmute tab', `pressed, it mutes the tab: the slashed speaker, "Unmute tab" (${JSON.stringify({muted: row.muted, tip: row.tip})})`);
check(!row.active && (await music.eval('document.visibilityState')) === 'hidden', 'and it doesn\'t switch to the tab');
check(!!await until(async () => !(await music.eval('media.paused'))), 'the page plays on, unheard');
await mouseAway(); await sleep(300);
row = await rowState('Music page');
check(row.muted && row.speaker && row.slashed && !row.bars, 'muted, the slashed speaker stays without a hover');
await press(row.au);
row = await until(async () => { const r = await rowState('Music page'); return r && !r.muted ? r : null; }, 4000) || await rowState('Music page');
check(!row.muted && row.on, 'pressed again, it unmutes');
// The menu.
let labels = await menuPick('Music page', 'Mute tab');
check(labels.includes('Mute tab') && !!await until(async () => (await rowState('Music page'))?.muted, 4000),
      `the menu's "Mute tab" mutes it (${JSON.stringify(labels.slice(0, 4))})`);
labels = await menuPick('Music page', 'Unmute tab');
check(labels.includes('Unmute tab') && !!await until(async () => !(await rowState('Music page'))?.muted, 4000), 'and "Unmute tab" unmutes it');
labels = await menuPick('Other page', '');
check(!labels.some(l => /mute/i.test(l)), `a silent tab's menu has neither (${JSON.stringify(labels.slice(0, 4))})`);
// Muted and paused, it stays; unmuted, it goes once the sound has been gone 2 s.
await mouseAway();
await press((await until(async () => { const r = await rowState('Music page'); await mouse('mouseMoved', r.row.x, r.row.y); await sleep(250);
                                       const s2 = await rowState('Music page'); return s2.au ? s2 : null; })).au);
await until(async () => (await rowState('Music page'))?.muted, 4000);
await music.eval('media.pause(), 1');
await mouseAway(); await sleep(3500);
row = await rowState('Music page');
check(row.on && row.muted && row.slashed, 'muted and paused, the slashed speaker stays');
await mouse('mouseMoved', row.row.x, row.row.y); await sleep(250);
await press((await rowState('Music page')).au);
await mouseAway();
check(!!await until(async () => { const r = await rowState('Music page'); return r && !r.on; }, 3000),
      'unmuted, long silent, it goes');
// The grace: playing, then paused, the bars stay 2 s -- no flicker between
// tracks -- then go.
await music.eval('go()', true);
await until(async () => (await rowState('Music page'))?.on, 4000);
await sleep(1500);
await music.eval('media.pause(), 1');
const t0 = Date.now();
await sleep(1000);
const held = (await rowState('Music page'))?.on;
const gone = await until(async () => { const r = await rowState('Music page'); return r && !r.on ? r : null; }, 6000);
const took = Date.now() - t0;
check(held && !!gone && took >= 1500, `paused, it stays for the grace, then goes (${held ? 'still there at 1 s' : 'gone by 1 s'}, gone at ${took} ms)`);
await music.eval('go()', true);

// --- A video ---------------------------------------------------------------------
const video = await openTab(`${SITE}/video`);
check((await video.eval('go()', true)) === 'playing', 'the video page plays');
await activate(other);
p = await until(async () => { const x = await playerNow(); return x.title === 'A test video' ? x : null; }, 10000) || await playerNow();
check(p.shown && p.title === 'A test video', `the newest at the bottom: the video (${p.title})`);
check(p.titles.join() === 'A test tone,A test video', `and the music, playing too, its own strip above it (${p.titles.join(' / ')})`);
// Its picture-in-picture comes a moment after its title, the music having
// just played again (LOAF-212's checks): waited for, not read once.
p = await until(async () => { const x = await playerNow(); return x.pip ? x : null; }, 4000) || await playerNow();
check(p.pip && !p.pipOn, 'a video: the picture-in-picture button at rest');
await shot('video-rest');
await hoverPlayer();
await shot('video-open');
await mouseAway();
await clickIn('#pl-pip');
check(!!await until(() => video.eval('!!document.pictureInPictureElement'), 6000), 'it puts the video into picture-in-picture');
check(!!await until(async () => (await playerNow()).pipOn), 'and the button says so');
await clickIn('#pl-pip');
check(!!await until(() => video.eval('!document.pictureInPictureElement'), 6000), 'again, and it comes back');

// The player's colours: the space's (a light strip on its green), not grey.
if (SHOTS) {
  const files = fs.readdirSync(DUMP).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(DUMP, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  const img = files.map(({f}) => { try { return decodePng(fs.readFileSync(path.join(DUMP, f))); } catch { return null; } }).find(i => i && i.width >= 1000);
  const b = await box('#player .pl-row');
  const at = img && img.px(Math.round(b.x + 4 + 14), Math.round(b.y + b.h / 2 + 14));
  check(!!at && diff(at, [0x2f, 0xda, 0x85]) < 90 && at[1] > at[0] && at[1] > at[2],
        `in the space's colours: a light green strip on the green (${at && hex(at)})`);
}

// --- Opening its tab, from another space -----------------------------------------
await sidebar.eval(`document.querySelector('.sp[data-space="2"]').click(), 1`);
await until(() => sidebar.eval(`document.querySelector('.sp[data-space="2"]').classList.contains('on')`), 4000);
await sleep(800);
p = await until(async () => { const x = await playerNow(); return x.shown ? x : null; }, 5000) || await playerNow();
check(p.shown, 'in the other space too');
await clickIn('#player .pl-title');
const back = await until(async () => {
  const onVideo = (await targets()).find(t => t.id === video.target.id);
  const home = await sidebar.eval(`document.querySelector('.sp[data-space="1"]').classList.contains('on')`);
  return home && !(await playerNow()).titles.includes('A test video') ? onVideo : null;
}, 5000);
const after = {space: await sidebar.eval(`document.querySelector('#spaces .sp.on')?.title`), player: await playerNow(),
               video: await video.eval('document.visibilityState')};
check(!!back, `a click on it opens the tab: back in its space, on it, its strip hidden (${JSON.stringify({space: after.space, titles: after.player.titles, video: after.video})})`);

// --- An open pin's row (LOAF-212) ---------------------------------------------------
await activate(other);
await menuPick('Video page', 'Pin to this space');
row = await until(async () => { const r = await rowState('Video page'); return r?.pin && r.on ? r : null; }, 5000) || await rowState('Video page');
check(row?.pin && row.on && row.bars, `pinned, its open pin's row shows the bars (${JSON.stringify(row && {pin: row.pin, on: row.on, bars: row.bars})})`);
if (row?.pin) {
  await mouse('mouseMoved', row.row.x, row.row.y); await sleep(300);
  await press((await rowState('Video page')).au);
  check(!!await until(async () => (await rowState('Video page'))?.muted, 4000), 'and its speaker mutes the pin\'s tab');
  await mouseAway();
}

// --- Gone with its tab -----------------------------------------------------------
await activate(other);
await br.send('Target.closeTarget', {targetId: video.target.id});
await br.send('Target.closeTarget', {targetId: music.target.id});
check(!!await until(async () => !(await playerNow()).shown, 6000), 'its tabs closed, it goes');

// --- A track change (LOAF-213) ---------------------------------------------------
const swap = await openTab(`${SITE}/swap`);
check((await swap.eval('go()', true)) === 'playing', 'a page that skips tracks by swapping its source plays');
await activate(other);
p = await until(async () => { const x = await playerNow(); return x.shown && x.title === 'Track 1' ? x : null; }, 8000) || await playerNow();
check(p.shown && p.title === 'Track 1', `the player shows it (${p.title})`);
await clickIn('#pl-next');
const seenNext = []; const tNext = Date.now();
while (Date.now() - tNext < 3000) {
  const x = await playerNow();
  const v = x.shown ? x.title : 'hidden';
  if (seenNext[seenNext.length - 1] !== v) seenNext.push(v);
  await sleep(15);
}
check(!seenNext.includes('hidden') && seenNext[seenNext.length - 1] === 'Track 2',
      `next: the player stays on screen through the gap, to the new track (${seenNext.join(' -> ')})`);
await mouseAway();
await swap.eval('dropSource()');
const tDrop = Date.now();
await sleep(1000);
const heldAt1s = (await playerNow()).shown;
const goneAfter = await until(async () => !(await playerNow()).shown, 6000);
const droppedFor = Date.now() - tDrop;
check(heldAt1s && !!goneAfter && droppedFor >= 2500,
      `a source that never comes back: held, then gone (${heldAt1s ? 'shown at 1 s' : 'gone by 1 s'}, gone at ${droppedFor} ms)`);
await swap.eval('restore()', true);
check(!!await until(async () => (await playerNow()).shown, 6000), 'playing again, it\'s back');

// --- Parked (LOAF-207) -------------------------------------------------------------
// The sidebar hidden (Ctrl+S on a page), music playing.
for (const type of ['rawKeyDown', 'keyUp']) {
  await other.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83});
}
const pageState = () => sidebar.eval(`JSON.stringify({vis: document.visibilityState, parked: document.documentElement.classList.contains('parked'),
    running: document.getAnimations().filter(a => a.playState === 'running').length})`).then(JSON.parse);
let pst = await until(async () => { const x = await pageState(); return x.parked ? x : null; }, 5000) || await pageState();
check(pst.parked && pst.vis === 'visible' && pst.running === 0,
      `hidden, the page is parked: still drawn, nothing moving with the music on (${JSON.stringify(pst)})`);
async function uiMouse(type) {
  const ui = cdp(`ws://127.0.0.1:${PORT + 2}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root; let r = null;
  const w = n => { const a = n.attributes || []; const i = a.indexOf('class'); if (!r && i >= 0 && a[i + 1] === 'VerticalTabStripRegionView') r = n; (n.children || []).forEach(w); }; w(doc);
  await ui.send('DOM.dispatchMouseEvent', {nodeId: r.nodeId, event: {type, x: 5, y: 300, button: 'none', wheelDirection: 'none'}});
  ui.close();
}
// The card in the newest window dump: its colour at (120, 600), and how much
// of it (x 30..220, y 40..300) has something drawn on it.
function cardNow() {
  const files = fs.readdirSync(DUMP).filter(f => f.endsWith('.png')).map(f => ({f, t: fs.statSync(path.join(DUMP, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    let img; try { img = decodePng(fs.readFileSync(path.join(DUMP, f))); } catch { continue; }
    if (img.width < 1000) continue;
    const bg = img.px(120, 600);
    if (diff(bg, [0x2f, 0xda, 0x85]) > 40) return {card: false};
    let ink = 0, n = 0;
    for (let y = 40; y < 300; y += 3) for (let x = 30; x < 220; x += 3) { n++; if (diff(img.px(x, y), bg) > 90) ink++; }
    return {card: true, ink: ink / n};
  }
  return {card: false};
}
for (const round of [1, 2]) {
  await uiMouse('mouseEntered');
  let first = null; const t0 = Date.now();
  while (Date.now() - t0 < 3000 && !first) { const c = cardNow(); if (c.card) first = c; else await sleep(10); }
  check(!!first && first.ink > 0.01, `peek ${round}: the card has its content in the first frame it shows (${first ? (100 * first.ink).toFixed(1) + '% drawn' : 'no card'})`);
  pst = await until(async () => { const x = await pageState(); return !x.parked && x.running > 0 ? x : null; }, 3000) || await pageState();
  check(!pst.parked && pst.running > 0, `peek ${round}: out, the page moves again (${JSON.stringify(pst)})`);
  await uiMouse('mouseExited');
  await sidebar.eval(`document.documentElement.dispatchEvent(new MouseEvent('mouseleave')), 1`);
  pst = await until(async () => { const x = await pageState(); return x.parked ? x : null; }, 5000) || await pageState();
  check(pst.parked && pst.vis === 'visible' && pst.running === 0, `peek ${round}: slid away, parked again, still drawn (${JSON.stringify(pst)})`);
}
// Its tab closed, the player goes at once: no hold for a closed tab.
await br.send('Target.closeTarget', {targetId: swap.target.id});
const tClose = Date.now();
const closedGone = await until(async () => !(await playerNow()).shown, 3000);
const closedFor = Date.now() - tClose;
check(!!closedGone && closedFor < 1500, `its tab closed, the player goes at once, no hold (${closedFor} ms)`);

// --- The stack (LOAF-223) ----------------------------------------------------------
// Three pages playing: three strips, newest at the bottom, each its own; on
// one's tab only its strip hides; one strip's buttons reach only its page; a
// paused strip stays; a closed tab takes only its strip; past three, "+N
// more", which shows the rest while hovered; and a track change on one keeps
// every strip on screen.
const stripOf = title => `(${SHOWN}).find(e => e.querySelector('.pl-title').textContent === ${JSON.stringify(title)})`;
async function pressIn(title, cls) {
  // Its row hovered first: its controls unfold on its own hover.
  const r = await sidebar.eval(`(() => { const b = ${stripOf(title)}.querySelector('.pl-row').getBoundingClientRect(); return {x: b.left + b.width / 2, y: b.top + b.height / 2}; })()`);
  await mouse('mouseMoved', r.x, r.y); await sleep(500);
  const b = await sidebar.eval(`(() => { const e = ${stripOf(title)}.querySelector('.${cls}').getBoundingClientRect(); return {x: e.left + e.width / 2, y: e.top + e.height / 2}; })()`);
  await mouse('mouseMoved', b.x, b.y); await sleep(200);
  await mouse('mousePressed', b.x, b.y); await sleep(120); await mouse('mouseReleased', b.x, b.y);
}
const titlesNow = async () => (await playerNow()).titles.join(' / ');
const tones = {};
for (const name of ['Tone A', 'Tone B', 'Tone C']) {
  tones[name] = await openTab(`${SITE}/tone/${encodeURIComponent(name)}`);
  check((await tones[name].eval('go()', true)) === 'playing', `${name} plays`);
  await sleep(500);
}
await activate(other);
await mouseAway();
let st = await until(async () => { const x = await titlesNow(); return x === 'Tone A / Tone B / Tone C' ? x : null; }, 10000) || await titlesNow();
check(st === 'Tone A / Tone B / Tone C', `three playing: three strips, newest at the bottom (${st})`);
await activate(tones['Tone B']);
st = await until(async () => { const x = await titlesNow(); return x === 'Tone A / Tone C' ? x : null; }, 5000) || await titlesNow();
check(st === 'Tone A / Tone C', `on Tone B's tab only its strip hides (${st})`);
await activate(other);
st = await until(async () => { const x = await titlesNow(); return x === 'Tone A / Tone B / Tone C' ? x : null; }, 5000) || await titlesNow();
check(st === 'Tone A / Tone B / Tone C', `away from it, it's back in its place (${st})`);
await pressIn('Tone B', 'pl-play');
const paused = await until(async () => (await tones['Tone B'].eval('media.paused')) ? true : null, 4000);
const othersOn = !(await tones['Tone A'].eval('media.paused')) && !(await tones['Tone C'].eval('media.paused'));
check(!!paused && othersOn, `the middle strip's pause pauses Tone B alone (B paused ${!!paused}, A and C playing ${othersOn})`);
const bPaused = await until(() => sidebar.eval(`${stripOf('Tone B')}?.classList.contains('paused') || null`), 4000);
check(!!bPaused && (await titlesNow()) === 'Tone A / Tone B / Tone C', `paused, its strip stays, in its place (${await titlesNow()})`);
await pressIn('Tone B', 'pl-next');
await sleep(600);
const nexts = [await tones['Tone A'].eval('next'), await tones['Tone B'].eval('next'), await tones['Tone C'].eval('next')];
check(nexts.join() === '0,1,0', `its next reaches Tone B's page alone (next counts A,B,C: ${nexts.join()})`);
await mouseAway();
await br.send('Target.closeTarget', {targetId: tones['Tone C'].target.id});
st = await until(async () => { const x = await titlesNow(); return x === 'Tone A / Tone B' ? x : null; }, 5000) || await titlesNow();
check(st === 'Tone A / Tone B', `Tone C's tab closed: only its strip goes (${st})`);
for (const name of ['Tone D', 'Tone E']) {
  tones[name] = await openTab(`${SITE}/tone/${encodeURIComponent(name)}`);
  await tones[name].eval('go()', true);
  await sleep(500);
}
await activate(other);
await mouseAway();
st = await until(async () => { const x = await titlesNow(); return x === 'Tone B / Tone D / Tone E' ? x : null; }, 8000) || await titlesNow();
const more = await sidebar.eval(`(() => { const m = document.getElementById('pl-more-row'); return m.hidden ? '' : m.textContent.trim(); })()`);
check(st === 'Tone B / Tone D / Tone E' && more === '+1 more', `four: the newest three, and "+1 more" above them (${st}; "${more}")`);
const mr = await sidebar.eval(`(() => { const b = document.getElementById('pl-more-row').getBoundingClientRect(); return {x: b.left + 20, y: b.top + b.height / 2}; })()`);
await mouse('mouseMoved', mr.x, mr.y); await sleep(400);
st = await titlesNow();
check(st === 'Tone A / Tone B / Tone D / Tone E', `"+1 more" hovered: Tone A shows above them (${st})`);
await mouseAway(); await sleep(300);
check((await titlesNow()) === 'Tone B / Tone D / Tone E', `the pointer gone, it folds away again (${await titlesNow()})`);
// A track change on one, the others playing: every strip stays (LOAF-213).
const swap2 = await openTab(`${SITE}/swap`);
await swap2.eval('go()', true);
for (const name of ['Tone A', 'Tone D', 'Tone E']) await br.send('Target.closeTarget', {targetId: tones[name].target.id});
await activate(other);
await mouseAway();
st = await until(async () => { const x = await titlesNow(); return x === 'Tone B / Track 1' ? x : null; }, 8000) || await titlesNow();
check(st === 'Tone B / Track 1', `a page that skips tracks beside another: two strips (${st})`);
await pressIn('Track 1', 'pl-next');
const seen = []; const tSkip = Date.now();
while (Date.now() - tSkip < 3000) {
  const x = await titlesNow();
  if (seen[seen.length - 1] !== x) seen.push(x);
  await sleep(15);
}
check(seen.every(x => x.split(' / ').length === 2) && seen[seen.length - 1] === 'Tone B / Track 2',
      `its next: both strips on screen through the gap, to the new track (${seen.join(' -> ')})`);
await mouseAway();
for (const pg of [swap2, tones['Tone B']]) await br.send('Target.closeTarget', {targetId: pg.target.id});
check(!!await until(async () => !(await playerNow()).shown, 6000), 'all their tabs closed, the stack is gone');

await quitCleanly(child, logPath, check, 'the browser', () => br.send('Browser.close'));
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
