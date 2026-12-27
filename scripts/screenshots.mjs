#!/usr/bin/env node
// Driver for scripts/screenshots.sh (LOAF-161, LOAF-611).
//
//   node scripts/screenshots.mjs seed                 the demo profile's Preferences
//   node scripts/screenshots.mjs warm <port>          visit the demo sites (their icons)
//   node scripts/screenshots.mjs shoot <port> <work-dir> [step ...]
//
// The profile is the film's (LOAF-577): somebody called Robin, with eight
// spaces, on websites that don't exist (lib/demo/sites.mjs). Run on
// screenshots.sh's nested KWin (LOAF-318): each picture is Spectacle's of a
// window, as KWin draws it -- its shadow, its see-through rounded corners, and
// its popups (the command bar, the site-controls panel, menus), which come
// with it. A small KWin script brings the window a picture is of to the front;
// a window just opened (Settings, a private one, a breakout) is in front
// already, as the nested KWin's focus-stealing prevention is off. The pictures
// go to <work-dir>/raw; frame.mjs sets them on their backgrounds.
//
// Each step stands by itself, so a few can be retaken alone, or the lot shared
// between browsers.
import fs from 'node:fs';
import {execFileSync, spawn} from 'node:child_process';
import {decodePng} from './lib/png.mjs';
import {fromPng, crop, encodePng} from './lib/png-write.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {HOST, X} from './lib/demo/sites.mjs';

const SCALE = Number(process.env.SHOTS_SCALE || 3);
const pin = (id, h, title, folder, pos) => ({id, url: X(h), title, name: '', folder, pos});
const space = (id, name, icon, color, text, pins, color2 = '') => ({id, name, emoji: `icon:${icon}`, color, color2, text, folders: [],
  pins: pins.map(([h, t], n) => pin(id * 10 + n, h, t, 0, n))});
const DEMO = {
  // A search engine for the demo: ungoogled-chromium ships with none, which
  // is right for real use but shows as "No Search" in the command bar.
  default_search_provider_data: {template_url_data: {
    short_name: 'DuckDuckGo', keyword: 'duckduckgo.com', prepopulate_id: 92,
    url: 'https://duckduckgo.com/?q={searchTerms}', favicon_url: 'https://duckduckgo.com/favicon.ico',
    safe_for_autoreplace: false,
  }},
  // The downloads sheet's five files come from one page, unasked.
  profile: {default_content_setting_values: {automatic_downloads: 1}},
  // Room for the page beside the docked developer tools.
  devtools: {preferences: {'inspector-view.split-view-state': '{"vertical":{"size":400},"horizontal":{"size":300}}'}},
  loafer: {spaces: {
    folders_v2: true,
    // A profile of its own for Work (LOAF-301), its own logins and cookies.
    default_profile: {name: 'Personal'}, next_profile_id: 2, profiles: [{id: 1, name: 'Studio North'}],
    favorites: [{url: X('post'), title: 'Post'}, {url: X('days'), title: 'Days'}, {url: X('tape'), title: 'Tape'}],
    next_id: 990,
    spaces: [
      {id: 1, name: 'Home', emoji: 'icon:house', color: '#ead6b8', color2: '', text: 'dark',
       folders: [{id: 20, name: 'This weekend', parent: 0, pos: 2}],
       pins: [pin(10, 'post', 'Post', 0, 0), pin(11, 'chat', 'Chat', 0, 1), pin(12, 'lake', 'Round the lake', 20, 0), pin(13, 'library', 'Two books', 20, 1)]},
      {id: 2, name: 'Work', emoji: 'icon:briefcase', color: '#2b4263', color2: '', text: 'light', folders: [], profile: 1,
       pins: [pin(30, 'post', 'Post', 0, 0), pin(31, 'board', 'Planning', 0, 1), pin(32, 'paper', 'Launch text', 0, 2)]},
      space(3, 'Lisbon', 'plane', '#56b6c2', 'auto', [['seats', 'Flights, 12 March'], ['rooms', 'Alfama, 3 nights'], ['map', 'Good coffee nearby']]),
      space(4, 'Dad’s 60th', 'star', '#e06c75', 'auto', [['guests', 'Guest list'], ['cake', 'A cake for thirty'], ['post', 'Mum’s ideas']]),
      space(5, 'Band practice', 'headphones', '#ee9b00', 'auto', [['songs', 'Setlist, Saturday'], ['tape', 'Last week, too loud'], ['days', 'Who can make it']]),
      space(6, 'Thesis', 'graduation-cap', '#a06cd5', 'auto', [['thesis', 'Chapter 3, again'], ['library', 'Everything to read'], ['notes', 'Footnotes']]),
      space(7, 'The new flat', 'palette', '#98c379', 'auto', [['flat', 'Boxes, keys, paint'], ['fern', 'Plants I won’t kill'], ['rooms', 'The floor plan']]),
      space(8, 'Film night', 'film', '#33244d', 'light', [['reel', 'Reel'], ['radio', 'Late night jazz'], ['tape', 'Slow Sunday']], '#8a4a6b'),
    ],
  }},
};

const [mode, port, workDir, ...only] = process.argv.slice(2);
if (mode === 'seed') {
  // Downloads go to the run's own folder, unasked (the downloads sheet's shot).
  const dl = process.env.DL_DIR;
  if (dl) Object.assign(DEMO, {download: {default_directory: dl, prompt_for_download: false, directory_upgrade: true},
                               savefile: {default_directory: dl}});
  process.stdout.write(JSON.stringify(DEMO));
  process.exit(0);
}
if (!((mode === 'shoot' && workDir) || (mode === 'warm' && port))) { console.error('usage: see the header'); process.exit(2); }

const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  return {
    ready: new Promise(r => ws.addEventListener('open', r)),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
    close: () => ws.close(),
  };
}
const ev = async (c, expression) =>
  (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true})).result?.result?.value;
const targets = async () => (await fetch(`${base}/json/list`)).json();
async function until(fn, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; };

const sbT = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar')));
if (!sbT) { console.error('error: no sidebar'); process.exit(1); }
const sb = await attach(sbT);
const browser = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
await browser.ready;
const click = sel => ev(sb, `(() => { const x = document.querySelector(${JSON.stringify(sel)}); if (!x) return false; x.click(); return true; })()`);
// A tab's row clicked, found by its text.
const showRow = re => ev(sb, `(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(r => ${re}.test(r.textContent));
    if (!r) return false; r.click(); return true; })()`);

const pageTab = async host => (await targets()).find(t => t.type === 'page' && t.url.includes(HOST[host] || host));
// A key pressed on a page, as the keyboard sends it (modifiers: Alt 1,
// Ctrl 2, Shift 8): the browser's own keys reach it this way.
async function key(c, k, code, vk, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
// KWin, scripted over D-Bus: |js| runs in the nested KWin with an |out| array
// to fill, printed with a tag and read back from KWin's log
// (QT_LOGGING_RULES lets kwin_scripting's lines through, screenshots.sh).
let scripts = 0;
async function kwin(js) {
  const tag = `loafer-shots-${process.pid}-${++scripts}`;
  const file = `${workDir}/${tag}.js`;
  fs.writeFileSync(file, `(function () { const out = []; try { ${js} } catch (e) { out.push('error ' + e); }
    print('${tag} ' + JSON.stringify(out)); })();`);
  const call = (path, method, ...args) => execFileSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin',
    '--object-path', path, '--method', method, ...args]).toString();
  const id = /(\d+)/.exec(call('/Scripting', 'org.kde.kwin.Scripting.loadScript', file, tag))[1];
  call(`/Scripting/Script${id}`, 'org.kde.kwin.Script.run');
  const line = await until(() => fs.readFileSync(`${workDir}/kwin.log`, 'utf8').split('\n').find(l => l.includes(`${tag} `)), 5000);
  call('/Scripting', 'org.kde.kwin.Scripting.unloadScript', tag);
  return line ? JSON.parse(line.slice(line.indexOf(`${tag} `) + tag.length + 1).replace(/"$/, '').replace(/\\"/g, '"')) : [];
}
// The windows KWin manages: id, title, whether in front, and frame on screen.
const kwinWindows = () => kwin(`for (const w of workspace.windowList()) {
  if (!w.normalWindow && !w.dialog && !w.utility) continue;
  const g = w.frameGeometry;
  out.push({id: String(w.internalId), caption: w.caption, active: w === workspace.activeWindow, x: g.x, y: g.y, w: g.width, h: g.height});
}`);
const activate = async id => { await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(id)}) workspace.activeWindow = w;`); await sleep(700); };
// A window opened since |before| (a set of ids).
const newWindow = before => until(async () => (await kwinWindows()).find(w => !before.has(w.id)), 10000);
const windowIds = async () => new Set((await kwinWindows()).map(w => w.id));

// Spectacle's picture of the window in front.
let captures = 0;
function capture() {
  const f = `${workDir}/capture-${++captures}.png`;
  execFileSync('spectacle', ['-b', '-n', '-a', '-o', f], {stdio: 'ignore', timeout: 30000});
  return fromPng(decodePng(fs.readFileSync(f)));
}
// Where the window itself is in a capture: its opaque part, inside the
// shadow, read along the middle row and column (its corners are rounded).
function windowIn(img) {
  const a = (x, y) => img.data[(y * img.width + x) * 4 + 3];
  const my = img.height >> 1, mx = img.width >> 1;
  let l = 0; while (l < img.width - 1 && a(l, my) < 250) l++;
  let r = img.width - 1; while (r > 0 && a(r, my) < 250) r--;
  let t = 0; while (t < img.height - 1 && a(mx, t) < 250) t++;
  let b = img.height - 1; while (b > 0 && a(mx, b) < 250) b--;
  return {x: l, y: t, w: r - l + 1, h: b - t + 1};
}
// The headless platform once needed a nudge to present a frame; on KWin a
// moment's wait is enough, kept for the sidebars other windows' shots wait on.
const repaint = () => sleep(800);
// A window's picture kept with where the window is in it: frame.mjs sets it on
// its background.
const save = (name, img, extra = {}) => { fs.writeFileSync(`${workDir}/raw/${name}.png`, encodePng(img));
  fs.writeFileSync(`${workDir}/raw/${name}.json`, JSON.stringify({w: img.width, h: img.height, win: windowIn(img), scale: SCALE, ...extra})); console.log(`   ${name}`); };
let mainWin = null;
async function shot(name, {win, extra} = {}) {
  await activate(win || mainWin.id);
  await sleep(500);
  save(name, capture(), extra);
}
// Where a smaller window is over the main one, for the framing to lay it there.
const over = async (small) => { const main = (await kwinWindows()).find(w => w.id === mainWin.id), s = (await kwinWindows()).find(w => w.id === small.id);
  return {at: [s.x - main.x, s.y - main.y]}; };

// Icons: a pin or favourite only has its icon once its site was visited. The
// warm-up launch visits each once, in a tab of its own; it is also what the
// history and the command bar know.
if (mode === 'warm') {
  const opened = [];
  for (const h of Object.keys(HOST).filter(h => h !== 'sheet')) {
    const r = await browser.send('Target.createTarget', {url: X(h)});
    opened.push(r.result?.targetId);
    await sleep(700);
  }
  await sleep(2500);
  // Every tab closed, so the second launch doesn't restore any beside its own.
  for (const t of (await targets()).filter(t => t.type === 'page')) await browser.send('Target.closeTarget', {targetId: t.id});
  await sleep(3000);  // the icons and the session written to the profile
  process.exit(0);
}

fs.mkdirSync(`${workDir}/raw`, {recursive: true});
await sleep(1500);
mainWin = await until(async () => (await kwinWindows()).find(w => w.active), 10000);
if (!mainWin) { console.error('error: no window in front on the nested KWin'); process.exit(1); }
console.log('   the window', JSON.stringify(mainWin));
// A real pointer from the first picture on, resting on the sidebar's empty
// stretch. With none on any of its windows Chromium on Wayland takes the
// cursor to be at the size of one of its windows plus 10 px
// (WaylandScreen::GetCursorScreenPoint), a point inside the main window, and
// hovers whatever is there. lib/fake-pointer.c, as verify-peek-pointer; it
// ends with the run, its input closing.
const xml = process.env.FAKE_INPUT_XML;
const drive = `${workDir}/fake-pointer`;
execFileSync('wayland-scanner', ['client-header', xml, `${workDir}/fake-input.h`]);
execFileSync('wayland-scanner', ['private-code', xml, `${workDir}/fake-input.c`]);
execFileSync('sh', ['-c', `gcc -O1 -I"${workDir}" -o "${drive}" scripts/lib/fake-pointer.c "${workDir}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);
const pointer = spawn(drive, [], {stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
const main = async () => (await kwinWindows()).find(x => x.id === mainWin.id);
// A real click on the page's margin, the focus taken there: after a window
// closes or a panel shuts with Escape, the keyboard focus can land on the
// window's close dot, ringed in every picture after.
const focusPage = async () => { const w = await main(); await say(`abs ${w.x + w.w - 30} ${w.y + w.h - 30}`, 300); await say('down', 80); await say('up', 400); };
const parkPointer = async () => { const w = await main(); await say(`abs ${w.x + 120} ${w.y + w.h - 90}`, 500); };
const calm = async () => { await activate(mainWin.id); await focusPage(); await ev(sb, `document.activeElement?.blur(), 1`); await parkPointer(); };

const go = id => until(async () => {
  if (await ev(sb, `document.querySelector('.sp.on')?.dataset.space === '${id}'`)) return true;
  await click(`#spaces .sp[data-space="${id}"]`); await sleep(400); return false; });
const loaded = async (h) => { const t = await until(() => pageTab(h), 15000); if (!t) return null;
  const c = await attach(t); await until(() => ev(c, `document.readyState === 'complete' && document.fonts.ready.then(() => true)`), 15000); return {t, c}; };
// The sites opened in a space as its day's tabs, the last on screen.
async function tabs(id, list) {
  await go(id); await sleep(400);
  for (const [h, title] of list) { await browser.send('Target.createTarget', {url: h.startsWith('http') ? h : X(h, title)}); await sleep(650); }
  for (const t of (await targets()).filter(t => t.type === 'page' && t.url === 'about:blank')) await browser.send('Target.closeTarget', {targetId: t.id});
  await sleep(900);
}
const pinned = async re => { await ev(sb, `[...document.querySelectorAll('.pinned-list .pin-slot, .pinned-list .tab')].find(r => ${re}.test(r.textContent))?.click(), 1`); await sleep(1500); };
const closeAll = async () => { const l = (await targets()).filter(t => t.type === 'page' && /^https/.test(t.url));
  for (const t of l) await browser.send('Target.closeTarget', {targetId: t.id}); await sleep(700); };
const escapeKey = c => ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
// A popup of Loafer's showing, whichever of its pages it's on.
const showing = (what, skip = new Set()) => until(async () => {
  for (const t of (await targets()).filter(t => t.url.startsWith(`chrome://loafer-${what}`) && !skip.has(t.id))) {
    const c = await attach(t); if (await ev(c, `document.visibilityState === 'visible'`)) return c; c.close();
  }
}, 6000);
const typeIn = (c, text) => ev(c, `(() => { const i = document.getElementById('input'); i.focus(); i.value = ${JSON.stringify(text)};
    i.setSelectionRange(99, 99); i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
const inBar = (c, k) => ev(c, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: '${k}', bubbles: true})), 1`);
const shutBar = async c => { await inBar(c, 'Escape'); await sleep(300); await inBar(c, 'Escape'); c.close(); await sleep(700); };
const onPage = async (h, k, code, vk, mod) => { const p = await loaded(h); await key(p.c, k, code, vk, mod); p.c.close(); };
async function settings(group, name, before = async () => {}, then = async () => {}) {
  const ids = await windowIds(), s = await openSettingsWindow(port, {group});
  const sw = await newWindow(ids);
  await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(sw.id)}) w.frameGeometry = {x: 280, y: 90, width: 1040, height: 700};`);
  await sleep(800); await say('abs 1590 940', 300); await before(s); await ev(s, `document.activeElement?.blur(), 1`); await sleep(1200);
  await shot(name, {win: sw.id}); await then(s); await closeSettingsWindow(s); await sleep(700);
}

// A theme for everywhere, chosen in Settings by its name in the code.
async function wear(id) {
  const s = await openSettingsWindow(port, {group: 'look'});
  await until(() => ev(s, `!!document.querySelector('#theme-${id}')`), 8000);
  await ev(s, `document.querySelector('#theme-${id}').click(), 1`);
  const worn = await until(() => ev(s, `document.querySelector('#theme-${id}').getAttribute('aria-checked') === 'true'`), 5000);
  await sleep(500); await closeSettingsWindow(s); await sleep(700);
  if (!worn) throw new Error(`the theme ${id} wasn't chosen`);
}
// Lisbon in a theme, the pointer on the page's margin so no row is hovered;
// Loafer's own look again after, for the pictures that follow.
async function theme(name, id) {
  await wear(id);
  try {
    await tabs(3, [['paper', 'Packing list – Paper'], ['table', 'Popcorn, three ways'], ['elsewhere']]); await calm();
    const w = await main(); await say(`abs ${w.x + 700} ${w.y + w.h - 6}`, 800); await shot(`theme-${name}`);
  } finally { await wear('loafer'); }
}

// A window cut out of a picture of the whole screen: made the one in front,
// the small video window would show its buttons.
async function onScreen(name, win) {
  const f = `${workDir}/screen.png`; execFileSync('spectacle', ['-b', '-n', '-f', '-o', f], {stdio: 'ignore', timeout: 30000});
  const s = (await kwinWindows()).find(w => w.id === win.id), img = crop(fromPng(decodePng(fs.readFileSync(f))), ...[s.x, s.y, s.w, s.h].map(v => Math.round(v * SCALE)));
  save(name, img, await over(win));
}

const steps = {
  // A gradient space.
  async 'gradient-space'() { await tabs(8, [['table', 'Popcorn, three ways'], ['reel']]); await calm(); await shot('gradient-space'); },
  // The space editor: name, icon and colours, previewed live.
  async 'space-sheet'() {
    await tabs(3, [['paper', 'Packing list – Paper'], ['elsewhere']]); await calm();
    await click('#space-head .space-name');
    await until(() => ev(sb, `document.querySelector('#space-sheet').hidden === false`)); await sleep(700);
    await ev(sb, `document.activeElement?.blur(), 1`); await sleep(700);
    await shot('space-sheet'); await click('#sheet-cancel'); await sleep(600);
  },
  // A tab's menu, on one in the background, so it offers Unload tab (LOAF-401).
  async 'tab-menu'() {
    await tabs(4, [['map', 'A table for thirty-four'], ['paper', 'Speech, second try – Paper'], ['guests']]); await calm();
    await ev(sb, `(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(r => /Speech/.test(r.textContent)), b = r.getBoundingClientRect();
        r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 70, clientY: b.top + b.height / 2})); return 1; })()`);
    await sleep(1200); await shot('tab-menu'); await escapeKey(sb); await ev(sb, `document.body.click(), 1`); await sleep(500);
  },
  async 'command-bar'() {
    await tabs(1, [['daily'], ['days'], ['table']]); await calm(); await click('#urlopen');
    const bar = await showing('commandbar'); await sleep(600); await typeIn(bar, 'lisbon'); await sleep(1500);
    await shot('command-bar'); await shutBar(bar);
  },
  // @settings (LOAF-315): "@se", Tab for its pill, then a word.
  async 'settings-search'() {
    await tabs(6, [['paper', 'Thank-you page – Paper'], ['notes', 'How long is too long?'], ['thesis']]); await calm(); await click('#urlopen');
    const bar = await showing('commandbar'); await sleep(600); await typeIn(bar, '@se'); await sleep(900); await inBar(bar, 'Tab'); await sleep(1200);
    await typeIn(bar, 'cook'); await until(() => ev(bar, `[...document.querySelectorAll('#results .match')].some(r => /cookies/i.test(r.textContent))`), 10000);
    await sleep(1200); await shot('settings-search'); await shutBar(bar);
  },
  // Ctrl+H: the command bar on the history (LOAF-283, LOAF-312).
  async history() {
    await tabs(7, [['table', 'Dinner without a kitchen'], ['fern', 'How much light is enough?'], ['flat']]); await calm();
    await onPage('flat', 'h', 'KeyH', 72, 2); const bar = await showing('commandbar'); await sleep(2000);
    await shot('history'); await shutBar(bar);
  },
  // Alt+Shift+N on the board, the text chosen beside it: one row for both.
  async split() {
    await tabs(2, [['sheet', 'Numbers for Monday – Sheets'], ['board']]); await calm();
    await onPage('board', 'N', 'KeyN', 78, 1 | 8); const bar = await showing('commandbar'); await sleep(500);
    await typeIn(bar, X('paper')); await sleep(900); await inBar(bar, 'Enter'); bar.close(); await loaded('paper'); await sleep(2000);
    await calm(); await shot('split');
  },
  // The ⋯ menu (LOAF-316), This page's side menu hovered.
  async menu() {
    await tabs(3, [['paper', 'Packing list – Paper'], ['elsewhere']]); await calm(); await click('#menu'); await sleep(800);
    await ev(sb, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'This page');
        document.dispatchEvent(new PointerEvent('pointermove', {bubbles: true})); b?.dispatchEvent(new MouseEvent('mouseenter')); return 1; })()`);
    await sleep(1000); await shot('menu'); await escapeKey(sb); await sleep(300); await escapeKey(sb); await ev(sb, `document.body.click(), 1`); await sleep(600);
  },
  async 'site-controls'() {
    await tabs(3, []); await pinned('/Alfama/'); await calm(); await click('#site-controls');
    const sc = await showing('sitecontrols'); await sleep(1500); await shot('site-controls');
    await key(sc, 'Escape', 'Escape', 27); sc.close(); await sleep(700);
  },
  // The hidden sidebar out over the page, brought by the real pointer.
  async peek() {
    await tabs(1, [['days'], ['table'], ['daily']]); await calm(); const w = await main();
    await click('#toggle-sidebar'); await sleep(1200);
    for (let i = 0; i <= 10; i++) await say(`abs ${w.x + 700 - i * 69.8} ${w.y + 420}`, 40);
    await until(() => ev(sb, `document.documentElement.classList.contains('peek')`), 5000); await sleep(1500); await shot('peek');
    await say(`abs ${w.x + 900} ${w.y + 420}`, 600); await click('#toggle-sidebar'); await sleep(1000); await parkPointer();
  },
  // Music in another tab: its row's sound bars, and the player, hovered.
  async 'media-player'() {
    await tabs(5, [['tape'], ['songs']]);
    await ev(sb, `[...document.querySelectorAll('.today-list .tab')].find(r => /Slow Sunday/.test(r.textContent))?.click(), 1`); await sleep(1000);
    const p = await loaded('tape');
    await ev(p.c, `(async () => { const svg = document.querySelector('.a svg'), k = svg.cloneNode(true); k.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); k.setAttribute('viewBox', '250 0 700 700'); k.setAttribute('width', 512); k.setAttribute('height', 512);
      const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(k.outerHTML); await i.decode(); const cv = Object.assign(document.createElement('canvas'), {width: 512, height: 512}); cv.getContext('2d').drawImage(i, 0, 0, 512, 512);
      window.media = new Audio('/film.webm'); media.loop = true; document.body.append(media);
      navigator.mediaSession.metadata = new MediaMetadata({title: 'Slow Sunday', artist: 'The Paper Boats', artwork: [{src: cv.toDataURL(), sizes: '512x512', type: 'image/png'}]});
      for (const a of ['previoustrack', 'nexttrack', 'seekto']) navigator.mediaSession.setActionHandler(a, () => {});
      const at = () => navigator.mediaSession.setPositionState({duration: 320, position: 127, playbackRate: 1}); media.play().then(at); media.ontimeupdate = at; return 1; })()`);
    await until(() => ev(p.c, `media.currentTime > 1`), 15000);
    await ev(sb, `[...document.querySelectorAll('.today-list .tab')].find(r => /Setlist/.test(r.textContent))?.click(), 1`);
    await until(() => ev(sb, `!document.getElementById('players').hidden && !!document.querySelector('#players .player')`), 8000); await sleep(1500);
    const at = await ev(sb, `(() => { const b = [...document.querySelectorAll('#players .player')].pop().getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    const w = await main(); await activate(mainWin.id); if (at) await say(`abs ${w.x + at[0]} ${w.y + at[1]}`, 1500);
    await shot('media-player'); await parkPointer(); await ev(p.c, `media.pause(), 1`); p.c.close(); await browser.send('Target.closeTarget', {targetId: p.t.id}); await sleep(1200);
  },
  // A playing video pops out when another tab shows; its small window is laid
  // over the main one where it is.
  async pip() {
    const before = await windowIds();
    await tabs(6, [['notes', 'How long is too long?'], ['thesis'], [X('reel') + '?video']]);
    const p = await loaded('reel'); await ev(p.c, `v.play(), 1`); await until(() => ev(p.c, `v.currentTime > 1`), 15000);
    await ev(sb, `[...document.querySelectorAll('.today-list .tab')].find(r => /Chapter 3/.test(r.textContent))?.click(), 1`);
    const inPip = await until(() => ev(p.c, `!!document.pictureInPictureElement`), 10000); await sleep(2500);
    const pip = await newWindow(before);
    if (inPip && pip) { const w = await main();
      await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(pip.id)}) { w.keepAbove = true; w.frameGeometry = {x: ${w.x + 700}, y: ${w.y + 400}, width: 416, height: 234}; }`); await sleep(800);
      // Onto it and off again: its buttons go as the pointer leaves.
      await say(`abs ${w.x + 900} ${w.y + 500}`, 500); await say(`abs ${w.x + 910} ${w.y + 510}`, 500); await calm(); await shot('pip'); await sleep(2000); await onScreen('pip-small', pip); }
    else console.log(`   (no picture-in-picture: in ${inPip}, its window ${JSON.stringify(pip)})`);
    await ev(p.c, `v.pause(), document.exitPictureInPicture?.().catch(() => {}), 1`); p.c.close(); await browser.send('Target.closeTarget', {targetId: p.t.id}); await sleep(1200);
  },
  // The downloads sheet, one still coming in.
  async downloads() {
    await tabs(7, [['table', 'Dinner without a kitchen'], ['flat']]); const p = await loaded('flat');
    for (const f of ['Floor plan.pdf', 'Paint, all the whites.pdf', 'How to hang a lamp.pdf', 'The lease, signed.pdf', 'Before.zip?slow']) {
      await ev(p.c, `(() => { const a = document.createElement('a'); a.href = '/files/${f}'; a.download = ''; document.body.append(a); a.click(); a.remove(); return 1; })()`); await sleep(900); }
    p.c.close(); await calm(); await click('#downloads'); await until(() => ev(sb, `document.querySelectorAll('#dl-list .dl').length > 4`), 15000); await sleep(1500);
    await shot('downloads'); await escapeKey(sb); await sleep(900);
    if (await ev(sb, `!document.querySelector('.sp.on')`)) await click('#spaces .sp[data-space="7"]'); await sleep(500);
  },
  // Every window lists the same tabs: the first window's tab used from a
  // second one, the first keeping a dimmed picture of it.
  async 'shared-windows'() {
    await tabs(1, [['daily'], ['table']]); const had = new Set((await targets()).filter(t => t.url.startsWith('chrome://loafer-sidebar')).map(t => t.id)), ids = await windowIds();
    await browser.send('Target.createTarget', {url: X('days'), newWindow: true});
    const t2 = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar') && !had.has(t.id)), 15000); const sb2 = await attach(t2); await sleep(2500);
    const second = await newWindow(ids);
    await ev(sb2, `[...document.querySelectorAll('.today-list .tab')].find(r => /Pizza/.test(r.textContent))?.click(), 1`); await sleep(2500);
    await shot('shared-windows-b', {win: second.id}); await shot('shared-windows'); sb2.close();
    await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(second.id)}) w.closeWindow();`); await sleep(1500); await activate(mainWin.id);
  },
  // A tab dragged out of the window: one of its own, in dark blue. The new
  // window comes on the release outside the window, as in verify-tearout.mjs.
  async breakout() {
    await tabs(8, [['reel'], ['radio']]); await sleep(900);
    const from = await ev(sb, `(() => { const b = [...document.querySelectorAll('.today-list .tab')].find(r => /jazz/.test(r.textContent)).getBoundingClientRect(); return {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; })()`);
    const before = await windowIds(), to = {x: (await main()).w + 120, y: 400}, held = {button: 'left', buttons: 1};
    const mouse = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
    await mouse('mouseMoved', from.x, from.y); await mouse('mousePressed', from.x, from.y, {...held, clickCount: 1}); await sleep(150);
    for (let i = 1; i <= 16; i++) { await mouse('mouseMoved', Math.round(from.x + (to.x - from.x) * i / 16), Math.round(from.y + (to.y - from.y) * i / 16), held); await sleep(30); }
    await sleep(400); await mouse('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1}); await sleep(2500);
    const fresh = await newWindow(before);
    if (fresh) { await shot('breakout', {win: fresh.id}); await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(fresh.id)}) w.closeWindow();`); await sleep(1200); }
    else console.log('   (no breakout window)');
    await activate(mainWin.id);
  },
  // A private window (Ctrl+Shift+N): a cake he isn't to know about.
  async private() {
    await tabs(4, [['guests']]); const before = await windowIds(), of = async w => new Set((await targets()).filter(t => t.url.startsWith(`chrome://loafer-${w}`)).map(t => t.id)), bars = await of('commandbar'), sides = await of('sidebar');
    await onPage('guests', 'N', 'KeyN', 78, 2 | 8);
    const pt = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar') && !sides.has(t.id)), 10000), ps = await attach(pt); await sleep(1500);
    // A new private window opens with its command bar (LOAF-172).
    let pb = await showing('commandbar', bars); if (!pb) { await ev(ps, `document.querySelector('.newtab')?.click(), 1`); pb = await showing('commandbar', bars); }
    await typeIn(pb, X('cake')); await sleep(800); await inBar(pb, 'Enter'); pb.close(); const c = await loaded('cake'); c.c.close(); await sleep(1500);
    const pw = await newWindow(before); await shot('private', {win: pw.id}); await browser.send('Target.closeTarget', {targetId: c.t.id}); ps.close(); await sleep(1500); await activate(mainWin.id);
  },
  // A link from another app (LOAF-504): the browser started again with an
  // address hands it to the running one, which opens a small window. An
  // automated launch only does that with --loafer-link-window.
  async 'small-window'() {
    await tabs(7, [['table', 'Dinner without a kitchen'], ['flat']]); await calm(); const before = await windowIds();
    spawn(process.env.LOAFER_BIN, ['--ozone-platform=wayland', '--password-store=basic', `--user-data-dir=${process.env.SHOTS_PROFILE}`,
      '--test-type', '--loafer-link-window', X('fern')], {stdio: 'ignore'});
    const l = await loaded('fern'); await sleep(1500); const small = await newWindow(before), w = await main();
    await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(small.id)}) w.frameGeometry = {x: ${w.x + 330}, y: ${w.y + 90}, width: 760, height: 540};`);
    await sleep(1500); await shot('small-window-small', {win: small.id, extra: await over(small)}); await shot('small-window');
    if (l) await browser.send('Target.closeTarget', {targetId: l.t.id}); await sleep(1000); await activate(mainWin.id);
  },
  // Settings > Profiles (LOAF-301): a card per profile with its spaces.
  async profiles() { await tabs(4, [['guests']]); await settings('profiles', 'profiles', s => until(() => ev(s, `document.querySelectorAll('#profiles-list .profile-card:not(.add)').length >= 2`), 6000)); },
  async settings() { await tabs(8, [['radio']]); await settings('look', 'settings'); },
  // A theme being made (LOAF-592), from a copy of Slipper.
  async 'theme-creator'() {
    await tabs(6, [['thesis']]);
    await settings('look', 'theme-creator', async s => {
      await ev(s, `document.querySelector('#make-theme').click(), 1`); await until(() => ev(s, `!!document.querySelector('#theme-creator')`), 6000);
      await ev(s, `document.querySelector('#creator-start [data-value="pastel"]').click(), 1`); await sleep(900);
    }, async s => { await ev(s, `document.querySelector('#creator-back').click(), 1`); await sleep(700); });
  },
  // The same space in each theme, for docs/themes.md (LOAF-638).
  async 'theme-loafer'() { await theme('loafer', 'loafer'); },
  async 'theme-oxford'() { await theme('oxford', 'oxford'); },
  async 'theme-slipper'() { await theme('slipper', 'pastel'); },
  async 'theme-plimsoll'() { await theme('plimsoll', 'notebook'); },
  async 'theme-clog'() { await theme('clog', 'poster'); },
  async 'theme-brogue'() { await theme('brogue', 'terminal'); },
  // Developer tools, docked, in the space's colours (LOAF-292, LOAF-300).
  async devtools() {
    await tabs(2, [['board'], ['paper']]); await calm();
    // The button a video would get, in every page and as long as a paragraph.
    { const p = await loaded('paper'); await ev(p.c, `document.querySelectorAll('loafer-pip-toggle').forEach(e => e.remove()), 1`); p.c.close(); }
    await onPage('paper', 'I', 'KeyI', 73, 2 | 8);
    const dt = await until(async () => (await targets()).find(t => (t.url || '').startsWith('devtools://')), 10000); await sleep(3500); await parkPointer(); await shot('devtools');
    if (dt) await browser.send('Target.closeTarget', {targetId: dt.id}); await sleep(900);
  },
  // The quick start (LOAF-181), from ⋯ > Help: its first step, the themes.
  async 'quick-start'() {
    await tabs(4, [['guests']]); await calm(); await click('#menu'); await until(() => ev(sb, `!!document.querySelector('.ctx .ctx-item')`), 5000);
    await ev(sb, `[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'Help')?.click(), 1`);
    await until(() => ev(sb, `(() => { const b = [...document.querySelectorAll('.ctx-side .ctx-item')].find(b => b.textContent === 'Quick start'); if (!b) return false; b.click(); return true; })()`), 3000);
    const q = await showing('commandbar'); await sleep(1800); await shot('quick-start'); await inBar(q, 'Escape'); await sleep(400); await escapeKey(q); q.close(); await sleep(700);
  },
  // The ad blocker (LOAF-381): the newspaper asking for what a real one asks
  // for, its hosts all this machine. Then the warning before an ad server.
  async adblock() {
    await tabs(1, [['days'], [X('daily') + 'coast']]); await sleep(1200); await calm(); await click('#site-controls');
    const sc = await showing('sitecontrols'); await until(() => ev(sc, `!document.getElementById('adblock').hidden`), 5000); await ev(sc, `document.getElementById('ab-row').click(), 1`);
    await until(() => ev(sc, `document.querySelectorAll('#ab-list .ab-host').length > 3`), 5000); await ev(sb, `document.activeElement?.blur(), 1`); await sleep(1500); await shot('adblock');
    await key(sc, 'Escape', 'Escape', 27); sc.close(); await sleep(700);
  },
  async 'tracker-warning'() {
    await tabs(1, [['days'], ['daily']]); const p = await loaded('daily'); await p.c.send('Page.navigate', {url: 'https://ad.doubleclick.net/'}); p.c.close();
    await until(async () => { const t = await pageTab('doubleclick'); if (!t) return false; const c = await attach(t); const v = await ev(c, `!!document.getElementById('open')`); if (v) await ev(c, `document.activeElement?.blur(), 1`); c.close(); return v; }, 10000);
    await parkPointer(); await sleep(1200); await shot('tracker-warning');
  },
  // Your devices (LOAF-428 to 437): a second Loafer, "Laptop", headless on a
  // profile of its own, pairs with this one on the home network alone -- on
  // the loopback interface (--loafer-sync-lan-loopback, both) -- by the code
  // this one shows, and keeps this one's setup; then this one's Settings >
  // Your data, its sync card listing Laptop.
  async sync() {
  await tabs(3, [['elsewhere']]);
  const lp = `${workDir}/laptop`;
  fs.mkdirSync(`${lp}/Default`, {recursive: true});
  fs.writeFileSync(`${lp}/Default/Preferences`, JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 5, favorites: [],
    spaces: [{id: 1, name: 'Laptop', emoji: '', color: '#56b6c2', color2: '', text: 'auto', folders: [], pins: []}]}}}));
  fs.writeFileSync(`${lp}/Local State`, '{}');
  const lport = Number(port) + 10;
  const laptop = spawn(process.env.LOAFER_BIN, ['--ozone-platform=headless', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter', '--password-store=basic',
    '--loafer-no-animations', `--user-data-dir=${lp}`, `--remote-debugging-port=${lport}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1600,1000', `--loafer-sync-lan-port=${process.env.SYNC_LAN_PORT}`,
    '--loafer-sync-lan-loopback', 'about:blank'], {stdio: 'ignore'});
  const up = await until(() => fetch(`http://127.0.0.1:${lport}/json/version`).then(r => r.ok), 30000);
  const before = await windowIds();
  const A = await openSettingsWindow(port, {group: 'data'});
  const B = up && await openSettingsWindow(lport, {group: 'data'});
  const shown = (b, sel) => b.eval(`(() => { const e = document.querySelector('${sel}'); return !!e && !e.closest('[hidden]'); })()`);
  const press = (b, sel) => b.eval(`(() => { const e = document.querySelector('${sel}'); if (!e) return false; e.click(); return true; })()`);
  const text = (b, sel) => b.eval(`document.querySelector('${sel}')?.textContent || ''`);
  const fill = (b, sel, v) => b.eval(`(() => { const i = document.querySelector('${sel}'); i.value = ${JSON.stringify(v)};
      i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()`);
  const stage = b => b.eval(`document.querySelector('#sync-pairing')?.dataset.stage || ''`);
  let paired = false;
  if (B) {
    for (const [b, name] of [[A, 'Desktop'], [B, 'Laptop']]) {
      await until(() => shown(b, '#sync-lan-only'));
      await press(b, '#sync-lan-only');
      await until(() => shown(b, '#sync-name'));
      await fill(b, '#sync-name', name);
    }
    await until(async () => /On your home network\./.test(await text(A, '#sync-status')) &&
                            /On your home network\./.test(await text(B, '#sync-status')), 20000);
    await until(() => A.eval(`!document.querySelector('#sync-pair').disabled`));
    await press(A, '#sync-pair');
    const code = await until(async () => { const c = await text(A, '#sync-pair-big'); return /^[a-z]+-[a-z]+-\d\d$/.test(c) && c; });
    if (code) {
      await press(B, '#sync-enter-code');
      await fill(B, '#sync-code-input', code);
      await press(B, '#sync-code-go');
      await until(async () => await stage(A) === 'compare' && await stage(B) === 'compare', 20000);
      await press(A, '#sync-match');
      await press(B, '#sync-match');
      if (await until(async () => await stage(B) === 'setup' &&
                                  await B.eval(`document.querySelectorAll('#sync-choices .sync-choice').length === 3`), 20000)) {
        await sleep(500);
        await B.eval(`document.querySelector('#sync-choices .sync-choice[data-id="theirs"]').click(), 1`);
        await press(B, '#sync-setup-go');
      }
      paired = !!await until(async () => await stage(A) === 'done' &&
          (await A.eval(`[...document.querySelectorAll('#sync-devices .sync-device')].map(d => d.textContent).join()`)).includes('Laptop'), 20000);
    }
  }
  if (paired) {
    // The card from its heading down.
    await A.eval(`(() => { const c = document.getElementById('sync-card'); if (!c) return 0;
        c.scrollIntoView({block: 'start'});
        let p = c.parentElement; while (p && !(p.scrollHeight > p.clientHeight && getComputedStyle(p).overflowY === 'auto')) p = p.parentElement;
        (p || document.scrollingElement).scrollBy(0, -56); return 1; })()`);
    await A.eval(`document.activeElement?.blur(), 1`); await sleep(1500);
    const sw = (await kwinWindows()).find(w => !before.has(w.id));
    await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(sw.id)}) w.frameGeometry = {x: 280, y: 90, width: 1040, height: 700};`); await say('abs 1590 940', 1000);
    await shot('sync', {win: sw.id});
  } else {
    console.log(`   (no pairing: ${A ? await stage(A) : '-'} / ${B ? await stage(B) : 'no laptop'})`);
  }
  if (B) await closeSettingsWindow(B).catch(() => {});
  await closeSettingsWindow(A).catch(() => {});
  try {
    const lb = cdp((await (await fetch(`http://127.0.0.1:${lport}/json/version`)).json()).webSocketDebuggerUrl);
    await lb.ready; await lb.send('Browser.close');
  } catch {}
  await sleep(2000);
  laptop.kill();
  },
};
const run = only.length ? only : Object.keys(steps);
for (const s of run) {
  if (!steps[s]) { console.error(`error: no step ${s}`); process.exit(2); }
  try { await steps[s](); } catch (e) { console.log(`   (${s} failed: ${e.stack?.split('\n').slice(0, 3).join(' ')})`); process.exitCode = 1; }
  await closeAll();
}
process.exit(process.exitCode || 0);
