#!/usr/bin/env node
// Driver for scripts/screenshots.sh (LOAF-161).
//
//   node scripts/screenshots.mjs seed                 the demo profile's Preferences
//   node scripts/screenshots.mjs warm <port>          visit the demo sites (their icons)
//   node scripts/screenshots.mjs shoot <port> <ui-port> <work-dir> <out-dir>
//
// Run on screenshots.sh's nested KWin (LOAF-318): each shot is Spectacle's
// picture of the active window, as KWin draws it -- its shadow, its
// see-through rounded corners, and its popups (the command bar, the
// site-controls panel, menus), which come with it. A small KWin script
// brings the window a shot is of to the front; a window just opened (the
// Settings window, a private one, a breakout) is in front already, as the
// nested KWin's focus-stealing prevention is off.
import fs from 'node:fs';
import https from 'node:https';
import {execFileSync, spawn} from 'node:child_process';
import {decodePng} from './lib/png.mjs';
import {fromPng, crop, half, sideBySide, paste, encodePng} from './lib/png-write.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const DEMO = {
  // A search engine for the demo: ungoogled-chromium ships with none, which
  // is right for real use but shows as "No Search" in the command bar.
  default_search_provider_data: {template_url_data: {
    short_name: 'DuckDuckGo', keyword: 'duckduckgo.com', prepopulate_id: 92,
    url: 'https://duckduckgo.com/?q={searchTerms}', favicon_url: 'https://duckduckgo.com/favicon.ico',
    safe_for_autoreplace: false,
  }},
  loafer: {spaces: {
    folders_v2: true,
    // A profile of its own for Work (LOAF-301), its own logins and cookies:
    // the space's header names it, and Settings > Profiles lists both.
    default_profile: {name: 'Personal'},
    next_profile_id: 2,
    profiles: [{id: 1, name: 'Acme Co'}],
    favorites: [
      {url: 'https://duckduckgo.com/', title: 'DuckDuckGo'},
      {url: 'https://www.openstreetmap.org/', title: 'OpenStreetMap'},
      {url: 'https://news.ycombinator.com/', title: 'Hacker News'},
    ],
    next_id: 60,
    spaces: [
      {id: 1, name: 'Personal', emoji: 'icon:house', color: '#e0a458', color2: '', text: 'dark',
       folders: [{id: 20, name: 'Reading', parent: 0, pos: 2}],
       pins: [
         {id: 10, url: 'https://en.wikipedia.org/wiki/Main_Page', title: 'Wikipedia', name: '', folder: 0, pos: 0},
         {id: 11, url: 'https://github.com/', title: 'GitHub', name: '', folder: 0, pos: 1},
         {id: 12, url: 'https://www.gutenberg.org/', title: 'Project Gutenberg', name: '', folder: 20, pos: 0},
         {id: 13, url: 'https://arxiv.org/', title: 'arXiv', name: '', folder: 20, pos: 1},
       ]},
      {id: 2, name: 'Work', emoji: 'icon:briefcase', color: '#232E3E', color2: '', text: 'light', folders: [], profile: 1,
       pins: [{id: 30, url: 'https://docs.python.org/3/', title: 'Python documentation', name: '', folder: 0, pos: 0}]},
      {id: 3, name: 'Studio', emoji: 'icon:music', color: '#7b5ea7', color2: '#e07a5f', text: 'light', folders: [],
       pins: [{id: 40, url: 'https://musescore.org/', title: 'MuseScore', name: '', folder: 0, pos: 0}]},
    ],
  }},
};

const [mode, port, uiPort, workDir, outDir] = process.argv.slice(2);
if (mode === 'seed') {
  // Downloads go to the run's own folder, unasked (the downloads sheet's shot).
  const dl = process.env.DL_DIR;
  if (dl) Object.assign(DEMO, {download: {default_directory: dl, prompt_for_download: false, directory_upgrade: true},
                               savefile: {default_directory: dl}});
  process.stdout.write(JSON.stringify(DEMO));
  process.exit(0);
}
if (!((mode === 'shoot' && outDir) || (mode === 'warm' && port))) { console.error('usage: see the header'); process.exit(2); }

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

// Clean up a page for the picture: Wikipedia's fundraising and event banners.
async function tidy(t) {
  const c = await attach(t);
  await until(() => ev(c, `document.readyState === 'complete'`), 15000);
  await ev(c, `document.querySelectorAll('#centralNotice, .cn-banner, #siteNotice, .frb').forEach(e => e.remove()); true`);
  c.close();
}
const pageTab = async host => (await targets()).find(t => t.type === 'page' && t.url.includes(host));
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
const save = (name, img) => { fs.writeFileSync(`${outDir}/${name}.png`, encodePng(img)); console.log(`   ${name}.png`); };
let mainWin = null;
// A shot of one window (the main one by default, brought to the front),
// optionally cropped to [x, y, w, h] in the window's own pixels.
async function shot(name, {box, win} = {}) {
  await activate(win || mainWin.id);
  await sleep(500);
  let img = capture();
  if (box) { const w = windowIn(img); img = crop(img, w.x + box[0], w.y + box[1], box[2], box[3]); }
  save(name, img);
}
// A window of its own (picture-in-picture, a small window) put on the main
// window's picture where it sits on the screen, kept inside it.
async function overMain(name, win) {
  const main = (await kwinWindows()).find(w => w.id === mainWin.id);
  await activate(mainWin.id);
  const img = capture(); const mi = windowIn(img);
  await activate(win.id);
  await sleep(500);
  const small = capture(); const pi = windowIn(small);
  let x = mi.x + (win.x - main.x) - pi.x, y = mi.y + (win.y - main.y) - pi.y;
  x = Math.max(0, Math.min(x, mi.x + mi.w - small.width + pi.x - 24));
  y = Math.max(0, Math.min(y, mi.y + mi.h - small.height + pi.y - 24));
  save(name, paste(img, small, x, y));
}

// Favicons: a pin or favourite only has its icon once its site was visited.
// The warm-up launch visits each once, in a tab of its own.
if (mode === 'warm') {
  const urls = [...DEMO.loafer.spaces.favorites.map(f => f.url),
                ...DEMO.loafer.spaces.spaces.flatMap(s => s.pins.map(p => p.url))];
  for (const url of urls) {
    const r = await browser.send('Target.createTarget', {url});
    await sleep(7000);  // OpenStreetMap's icon once missed at 4 s
    if (r.result?.targetId) await browser.send('Target.closeTarget', {targetId: r.result.targetId});
  }
  // Close every tab, so the second launch doesn't restore any beside its own.
  for (const t of (await targets()).filter(t => t.type === 'page')) {
    await browser.send('Target.closeTarget', {targetId: t.id});
  }
  await sleep(3000);  // the icons and the session written to the profile
  process.exit(0);
}

// 1. The main window: the Personal space, its pins, a folder, favourites and
//    an open tab.
await sleep(1500);
mainWin = await until(async () => (await kwinWindows()).find(w => w.active), 10000);
if (!mainWin) { console.error('error: no window in front on the nested KWin'); process.exit(1); }
// A real pointer from the first shot on, resting on the sidebar's empty
// stretch above the players (see 10. for why one is needed at all): before
// it existed, Chromium's guess at a pointer hovered the site-controls button
// in every shot up to the peek. lib/fake-pointer.c, as verify-peek-pointer;
// it ends with the run, its input closing.
const xml = process.env.FAKE_INPUT_XML;
const drive = `${workDir}/fake-pointer`;
execFileSync('wayland-scanner', ['client-header', xml, `${workDir}/fake-input.h`]);
execFileSync('wayland-scanner', ['private-code', xml, `${workDir}/fake-input.c`]);
execFileSync('sh', ['-c', `gcc -O1 -I"${workDir}" -o "${drive}" scripts/lib/fake-pointer.c "${workDir}/fake-input.c" $(pkg-config --cflags --libs wayland-client)`]);
const pointer = spawn(drive, [], {stdio: ['pipe', 'ignore', 'inherit']});
const say = async (line, ms = 60) => { pointer.stdin.write(line + '\n'); await sleep(ms); };
// A real click on an empty stretch of the page on screen, the focus taken
// there: after a window closes or a panel shuts with Escape, the keyboard
// focus can land on the window's close dot, ringed in every shot after.
const focusPage = async () => { const w = (await kwinWindows()).find(x => x.id === mainWin.id);
  await say(`abs ${w.x + 1480} ${w.y + 900}`, 300); await say('down', 80); await say('up', 400); };
const parkPointer = async () => { const w = (await kwinWindows()).find(x => x.id === mainWin.id); await say(`abs ${w.x + 120} ${w.y + 760}`, 600); };
await parkPointer();
const wiki = await pageTab('wikipedia.org/wiki/Slip-on') || await pageTab('wikipedia.org');
if (wiki) await tidy(wiki);
await shot('main');

// 2. The site-controls panel: the connection, permissions and site data.
// Waited for until its page shows: the panel's page can be loaded, hidden,
// before it opens. Closed with Escape, as a second click on the button can
// land before it opened, and open it late.
await click('#site-controls');
const scT = await until(async () => {
  for (const t of (await targets()).filter(t => t.url.startsWith('chrome://loafer-sitecontrols'))) {
    const c = await attach(t); const v = await ev(c, `document.visibilityState === 'visible'`); c.close(); if (v) return t;
  }
}, 10000);
await sleep(1500);
await shot('site-controls', {box: [0, 0, 820, 560]});
if (scT) {
  const sc = await attach(scT);
  await key(sc, 'Escape', 'Escape', 27);
  await until(() => ev(sc, `document.visibilityState !== 'visible'`), 5000);
  sc.close();
}
await sleep(800);

// 2b. The ⋯ menu (LOAF-316): its four big buttons, the zoom row, the rows,
//     and This page's side menu, hovered -- a pointer that has moved, as a
//     side menu waits for one.
const escapeKey = c => ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
await click('#menu');
await sleep(800);
await ev(sb, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === 'This page');
    document.dispatchEvent(new PointerEvent('pointermove', {bubbles: true})); b?.dispatchEvent(new MouseEvent('mouseenter')); return 1; })()`);
await sleep(1000);
await shot('menu', {box: [0, 0, 620, 520]});
await escapeKey(sb); await sleep(300); await escapeKey(sb);
await ev(sb, `document.body.click(), 1`);
await sleep(800);
// An item of one of the menu's side menus, chosen.
async function menuPick(group, item) {
  await activate(mainWin.id);
  if (!await ev(sb, `!!document.querySelector('.ctx')`)) await click('#menu');
  await until(() => ev(sb, `!!document.querySelector('.ctx .ctx-item')`), 5000);
  await ev(sb, `[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === ${JSON.stringify(group)})?.click(), 1`);
  return !!await until(() => ev(sb, `(() => { const b = [...document.querySelectorAll('.ctx-side .ctx-item')].find(b => b.textContent === ${JSON.stringify(item)});
      if (!b) return false; b.click(); return true; })()`), 3000);
}
// The command bar's popup showing, whichever page it's on.
const barShowing = () => until(async () => {
  for (const t of (await targets()).filter(t => t.url.startsWith('chrome://loafer-commandbar'))) {
    const c = await attach(t); const v = await ev(c, `document.visibilityState === 'visible'`);
    if (v) return c; c.close();
  }
}, 4000);

// 3. The command bar, with results for a query.
async function commandBar() {
  const t = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-commandbar')));
  if (!t) return null;
  const bar = await attach(t);
  await until(() => ev(bar, `document.visibilityState === 'visible'`));
  await sleep(700);
  return bar;
}
const escape = bar => ev(bar, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
await click('#urlopen');
let bar = await commandBar();
if (bar) {
  await ev(bar, `(() => { const i = document.getElementById('input'); i.value = 'gutenberg';
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await until(() => ev(bar, `document.querySelectorAll('#results .match').length > 0`), 5000);
  await sleep(1000);
  await shot('command-bar');
  await escape(bar);
  await sleep(800);
}

// 3b. @settings (LOAF-315): "@se", Tab for its pill, then a word -- the
//     settings that have it, where each lives and what it's set to.
const typeIn = (c, text) => ev(c, `(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
    i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
await click('#urlopen');
bar = await commandBar();
if (bar) {
  await typeIn(bar, '@se');
  await sleep(900);
  await ev(bar, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true})), 1`);
  await sleep(1200);
  await typeIn(bar, 'cook');
  await until(() => ev(bar, `[...document.querySelectorAll('#results .match')].some(r => /cookies/i.test(r.textContent))`), 10000);
  await sleep(1200);
  await shot('settings-search');
  await escape(bar); await sleep(400); await escape(bar);
  await sleep(800);
}

// 3c. History (LOAF-283, LOAF-312): Ctrl+H on a page opens the command bar
//     on @history, the pages visited newest first.
{
  const t = await pageTab('wikipedia.org');
  const pc = await attach(t);
  await key(pc, 'h', 'KeyH', 72, 2);
  pc.close();
  bar = await commandBar();
  if (bar) {
    await until(() => ev(bar, `document.querySelectorAll('#results .match').length > 3`), 8000);
    await sleep(1200);
    await shot('history');
    await escape(bar);
    await sleep(800);
  }
}

// 4. The tab's right-click menu in the sidebar, on a tab in the background,
//    so it offers Unload tab too (LOAF-401). That tab is closed after: the
//    steps below find the page on screen as the first Wikipedia tab.
{
  await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Boat_shoe'});
  const boat = await until(() => pageTab('Boat_shoe'), 15000);
  if (boat) await tidy(boat);
  await showRow('/Slip-on/');
  await sleep(1500);
  const at = await ev(sb, `(() => { const r = [...document.querySelectorAll('.today-list .tab:not(.pin-slot)')].find(r => /Boat shoe/.test(r.textContent));
      if (!r) return null; const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 60, clientY: b.top + b.height / 2}));
      return Math.round(b.top); })()`);
  await sleep(1200);
  // From a little above the row to the menu's end.
  const menu = await ev(sb, `(() => { const m = document.querySelector('.ctx'); if (!m) return null; const b = m.getBoundingClientRect();
      return {top: Math.round(b.top), bottom: Math.round(b.bottom)}; })()`);
  const top = Math.max(0, Math.min(at ?? 300, menu?.top ?? 300) - 88);
  await shot('tab-menu', {box: [0, top, 720, Math.max(520, (menu?.bottom ?? top + 460) - top + 60)]});
  await ev(sb, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); document.body.click(); true`);
  await sleep(800);
  if (boat) await browser.send('Target.closeTarget', {targetId: boat.id});
  await sleep(1200);
}

// 5. A site asking for a permission: Loafer's prompt under the search bar,
//    in the space's colour (--loafer-headless-prompts lets it show headless).
{
  const t = await pageTab('wikipedia.org');
  const pc = await attach(t);
  await ev(pc, `Notification.requestPermission(); 1`);
  pc.close();
  await sleep(2000);
  await shot('permission-prompt', {box: [0, 0, 820, 460]});
  // Answer it: Block, its leftmost button, pressed over UI DevTools (the
  // prompt is a native window, as in verify-permission-prompt.mjs).
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const buttons = [];
  const walk = (n, inside) => {
    const here = inside || (n.nodeName === 'Widget' && /PermissionPrompt/.test(attr(n, 'name') || ''));
    if (here && attr(n, 'class') === 'MdTextButton') buttons.push(n);
    (n.children || []).forEach(ch => walk(ch, here));
  };
  walk(doc, false);
  const placed = [];
  for (const b of buttons) placed.push({b, x: (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: b.nodeId})).result?.boundsInScreen?.x ?? 0});
  placed.sort((a, b) => a.x - b.x);
  if (placed[0]) {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await ui.send('DOM.dispatchMouseEvent', {nodeId: placed[0].b.nodeId, event: {type, x: 5, y: 5, button: 'left', wheelDirection: 'none'}});
    }
  }
  ui.close();
  await sleep(1000);
}

// 6. The empty window: a space with no tab open shows its own shade and
//    nothing else; New Tab opens the command bar on it, empty. Work has no
//    tab yet.
await click('#spaces .sp[data-space="2"]');
await sleep(1500);
await click('.newtab');
bar = await commandBar();
await sleep(800);
await shot('new-tab');
if (bar) { await escape(bar); bar.close(); }
await sleep(800);

// 7. A dark space: Work, with its pin open.
await click('.pinned-list .pin-slot');
await until(() => pageTab('docs.python.org'), 15000);
await sleep(3000);
await shot('dark-space');

// 7b. Split view: Alt+Shift+N on the Python documentation, and the tutorial
//     chosen in the command bar opens beside it, the two one row in the
//     sidebar.
{
  const t = await pageTab('docs.python.org');
  const pc = await attach(t);
  await key(pc, 'N', 'KeyN', 78, 1 | 8);
  pc.close();
  bar = await commandBar();
  if (bar) {
    await ev(bar, `(() => { const i = document.getElementById('input'); i.value = 'https://docs.python.org/3/tutorial/index.html';
        i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await sleep(800);
    await ev(bar, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
    bar.close();
    await until(() => pageTab('docs.python.org/3/tutorial'), 15000);
    await sleep(3500);
    await shot('split');
  }
}

// 8. A gradient space: Studio, with a page of its own.
await click('#spaces .sp[data-space="3"]');
await sleep(1200);
await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Jazz'});
const jazz = await until(() => pageTab('wiki/Jazz'), 15000);
if (jazz) await tidy(jazz);
await sleep(1000);
await shot('gradient-space');

// 8b. Developer tools, docked, in the space's colours (LOAF-292, LOAF-300):
//     Ctrl+Shift+I on the Jazz page.
if (jazz) {
  const jc = await attach(jazz);
  await key(jc, 'I', 'KeyI', 73, 2 | 8);
  jc.close();
  const dt = await until(async () => (await targets()).find(t => (t.url || '').startsWith('devtools://')), 10000);
  await sleep(3500);
  if (dt) {
    await shot('devtools');
    await browser.send('Target.closeTarget', {targetId: dt.id});
    await sleep(1200);
  }
}

// 9. The space editor: the space's name, icon and colours, previewed live.
await click('#space-head .space-name');
await until(() => ev(sb, `document.querySelector('#space-sheet').hidden === false`));
await sleep(1200);
await shot('space-sheet');
await click('#sheet-cancel');
await sleep(800);

// 10. The hidden sidebar peeking out from the left edge, with a real pointer
//     on the nested KWin: lib/fake-pointer.c, as verify-peek-pointer.mjs.
// The pointer then stays, to the end of the run, on the sidebar's empty
// stretch above the players. With no pointer on any of its windows (none
// at all before this one; off them all, at the screen's corner, as it once
// was parked) Chromium on Wayland takes the cursor to be at the size of one
// of its windows plus 10 px (WaylandScreen::GetCursorScreenPoint; the
// "largest" window is the one furthest from the origin, as gfx::Rect
// compares) -- a point inside the main window -- and sends a synthesized
// mouse move there whenever what's under it changes. The picture-in-picture
// window, 426 x 240, put it on a link of the Jazz page (hovered, and its
// address in the status bubble); before, a smaller window's size put it on
// the ⋯ menu's Print button whenever a side menu widened the sidebar's
// view, and Print, hovered, shut the side menu (11c). A real pointer is
// where Chromium sends those moves instead.
{
  // The pointer made after the first window was found.
  const w = (await kwinWindows()).find(x => x.id === mainWin.id);
  await click('#toggle-sidebar');
  await sleep(1200);
  // Over the page, then onto the window's left edge, as a hand moves.
  for (let i = 0; i <= 10; i++) await say(`abs ${w.x + 700 - i * 69.8} ${w.y + 420}`, 40);
  await until(() => ev(sb, `document.documentElement.classList.contains('peek')`), 5000);
  await sleep(1500);
  await shot('peek');
  // Then away from the edge, the peek put away, the sidebar back, and the
  // pointer onto its empty stretch (the window's left edge is the
  // sidebar's): nothing to hover there in this window, or in the windows
  // opened later in its place.
  await say(`abs ${w.x + 900} ${w.y + 420}`, 600);
  await click('#toggle-sidebar');
  await sleep(1000);
  await parkPointer();
}

// 10b. What's playing: music in a tab of Studio's, played while the Jazz tab
//      shows. Its row has sound bars, and the player at the bottom of the
//      sidebar, hovered, its controls. A Musopen recording of Satie's first
//      Gymnopédie (public domain) on Wikipedia's page about it, its title
//      and artist given to the page as a music site gives them, with Suzanne
//      Valadon's portrait of him (1893, public domain) as the cover.
{
  await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Gymnop%C3%A9dies'});
  const gt = await until(() => pageTab('Gymnop'), 15000);
  if (gt) {
    await tidy(gt);
    // Shown first: Chromium defers the media of a tab that was never on screen.
    await showRow('/Gymnop/');
    await sleep(1000);
    const gc = await attach(gt);
    await ev(gc, `(() => {
      window.media = new Audio('https://upload.wikimedia.org/wikipedia/commons/transcoded/9/90/Erik_Satie_-_gymnopedies_-_la_1_ere._lent_et_douloureux.ogg/Erik_Satie_-_gymnopedies_-_la_1_ere._lent_et_douloureux.ogg.mp3');
      media.loop = true; document.body.append(media);
      navigator.mediaSession.metadata = new MediaMetadata({title: 'Gymnopédie No. 1', artist: 'Erik Satie',
        artwork: [{src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Suzanne_Valadon_-_Portrait_d%27Erik_Satie.jpg/330px-Suzanne_Valadon_-_Portrait_d%27Erik_Satie.jpg', sizes: '330x330', type: 'image/jpeg'}]});
      media.play(); return 1; })()`);
    await until(() => ev(gc, `media.currentTime > 1`), 20000);
    await showRow('/Jazz/');
    await until(() => ev(sb, `!document.getElementById('players').hidden && !!document.querySelector('#players .player')`), 8000);
    await sleep(2000);
    // A real pointer over the player opens it.
    const p = await ev(sb, `(() => { const b = [...document.querySelectorAll('#players .player')].pop().getBoundingClientRect();
        return {x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2)}; })()`);
    if (p) await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: p.x, y: p.y, button: 'none'});
    await sleep(1500);
    // The rows and the player, at a size the README shows them readably.
    await shot('media-player', {box: [0, 300, 640, 700]});
    await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 120, y: 760, button: 'none'});
    await ev(gc, `media.pause(); 1`);
    gc.close();
    await browser.send('Target.closeTarget', {targetId: gt.id});
    await sleep(1500);
  }
}

// 10c. Picture-in-picture: a playing video pops out when another tab shows.
//      Big Buck Bunny (Blender Foundation, CC BY 3.0) on Wikipedia's page
//      about it; then the Jazz tab. The small window is a window of its own,
//      put on the main window's dump where it sits on the screen.
{
  const before = await windowIds();
  await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Big_Buck_Bunny'});
  const bt = await until(() => pageTab('Big_Buck_Bunny'), 15000);
  if (bt) {
    await tidy(bt);
    await showRow('/Big Buck/');
    await sleep(1000);
    const bc = await attach(bt);
    await ev(bc, `(() => { const v = document.createElement('video');
      v.src = 'https://upload.wikimedia.org/wikipedia/commons/transcoded/c/c0/Big_Buck_Bunny_4K.webm/Big_Buck_Bunny_4K.webm.480p.vp9.webm';
      v.autoplay = true; v.loop = true; v.width = 480; v.id = 'bbb';
      document.querySelector('#mw-content-text')?.prepend(v); v.currentTime = 60; return 1; })()`);
    await until(() => ev(bc, `document.getElementById('bbb').currentTime > 62`), 30000);
    await showRow('/Jazz/');
    const inPip = await until(() => ev(bc, `!!document.pictureInPictureElement`), 10000);
    await sleep(3000);
    // The small window is a window of its own: the main window's capture, and
    // the small one's put on it where it sits on the screen.
    const pip = await newWindow(before);
    if (inPip && pip) {
      await overMain('pip', pip);
      await activate(mainWin.id);
    } else {
      console.log(`   (no picture-in-picture: in ${inPip}, its window ${JSON.stringify(pip)})`);
    }
    await ev(bc, `document.getElementById('bbb').pause(); document.exitPictureInPicture?.().catch(() => {}); 1`);
    bc.close();
    await browser.send('Target.closeTarget', {targetId: bt.id});
    await sleep(1500);
  }
}

// 11. Loafer's own Settings: a window of its own (Ctrl+,), in the space's
//     colours, on Look and feel, in its own shadow.
await click('#spaces .sp[data-space="1"]');
await sleep(1200);
{
  const before = await windowIds();
  const s = await openSettingsWindow(port, {group: 'look'});
  await sleep(1500);
  const sw = await newWindow(before);
  if (sw) await shot('settings', {win: sw.id});
  await closeSettingsWindow(s);
  await sleep(1000);
}

// 11c. What's new and the quick start, each from ⋯ > Help (LOAF-279,
//      LOAF-181): both pages in the command bar's popup.
for (const [item, name] of [['Quick start', 'quick-start'], ["What's new", 'whats-new']]) {
  const picked = await menuPick('Help', item);
  const qb = picked && await barShowing();
  if (!qb) {
    console.log(`   (no ${item}${picked ? '' : ': no side menu'})`);
    await escapeKey(sb); await sleep(300); await escapeKey(sb);
    continue;
  }
  await sleep(1500);
  await shot(name);
  await escape(qb); await sleep(400); await escapeKey(qb); qb.close();
  await sleep(1000);
}

// 11b. The downloads sheet: an ebook from Project Gutenberg and a paper from
//      arXiv, downloaded, then the footer's button.
{
  const get = async (url, href, wait) => {
    await browser.send('Target.createTarget', {url});
    const t = await until(() => pageTab(wait), 15000);
    if (!t) return;
    // On screen first: a tab never shown holds its download back, as its media.
    await fetch(`${base}/json/activate/${t.id}`);
    await sleep(1000);
    const c = await attach(t);
    await until(() => ev(c, `document.readyState === 'complete'`), 15000);
    await ev(c, `(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(href)}; a.download = '';
        document.body.append(a); a.click(); return 1; })()`);
    c.close();
    await sleep(6000);
    await browser.send('Target.closeTarget', {targetId: t.id});
  };
  await get('https://www.gutenberg.org/ebooks/1342', '/ebooks/1342.epub3.images', 'gutenberg.org/ebooks/1342');
  await get('https://arxiv.org/abs/1706.03762', '/pdf/1706.03762', 'arxiv.org/abs/1706');
  await showRow('/Slip-on/');
  await sleep(1500);
  await click('#downloads');
  await until(() => ev(sb, `document.querySelectorAll('#dl-list .dl').length > 0`), 15000);
  await sleep(1500);
  await shot('downloads');
  await ev(sb, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); 1`);
  await sleep(1200);
}

// 12. Shared windows: every window lists the same tabs. A second window,
//     then the first window's tab used from it: it moves over, and the window
//     it left keeps a dimmed picture of it.
// The picture is of the tab a window shows: bring the Wikipedia tab to the
// front of the first window, then pull that one.
await ev(sb, `(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(r => /Slip-on/.test(r.textContent));
    if (!r) return false; r.click(); return true; })()`);
await sleep(1500);
const sidebarIds = new Set((await targets()).filter(t => t.url.startsWith('chrome://loafer-sidebar')).map(t => t.id));
await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Moccasin', newWindow: true});
const sb2T = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar') && !sidebarIds.has(t.id)), 15000);
const moc = await until(() => pageTab('wiki/Moccasin'), 15000);
if (moc) await tidy(moc);
if (sb2T) {
  const sb2 = await attach(sb2T);
  await sleep(2500);
  await ev(sb2, `(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(r => /Slip-on/.test(r.textContent));
      if (!r) return false; r.click(); return true; })()`);
  await sleep(3000);
  const second = (await kwinWindows()).find(w => w.id !== mainWin.id && w.active);
  if (second) {
    const right = capture();
    await activate(mainWin.id);
    save('shared-windows', half(sideBySide([capture(), right], 60)));
  }
  // Back to one window, for the breakout.
  const w2page = (await targets()).filter(t => t.type === 'page' && /Slip-on|Moccasin/.test(t.title + t.url));
  sb2.close();
}

// 13. A breakout window: a tab dragged out of the window becomes a window of
//     its own, "New window", in dark blue. Headless has no desktop drag, so
//     the new window comes on the release outside the window (as in
//     verify-tearout.mjs).
{
  await browser.send('Target.createTarget', {url: 'https://en.wikipedia.org/wiki/Oxford_shoe'});
  const ox = await until(() => pageTab('Oxford_shoe'), 15000);
  if (ox) await tidy(ox);
  await sleep(1500);
  const from = await ev(sb, `(() => { const r = [...document.querySelectorAll('.today-list .tab:not(.pin-slot)')].find(r => /Oxford/.test(r.textContent));
      if (!r) return null; const b = r.getBoundingClientRect(); return {x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2)}; })()`);
  if (from) {
    const before = await windowIds();
    const to = {x: 1600 + 120, y: 500};
    const mouse = (type, x, y, extra = {}) => sb.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
    await mouse('mouseMoved', from.x, from.y);
    await mouse('mousePressed', from.x, from.y, {button: 'left', buttons: 1, clickCount: 1});
    await sleep(150);
    for (let i = 1; i <= 16; i++) {
      await mouse('mouseMoved', Math.round(from.x + (to.x - from.x) * i / 16), Math.round(from.y + (to.y - from.y) * i / 16), {button: 'left', buttons: 1});
      await sleep(30);
    }
    await sleep(400);
    await mouse('mouseReleased', to.x, to.y, {button: 'left', buttons: 0, clickCount: 1});
    const nsbT = await until(async () => (await targets()).filter(t => t.url.startsWith('chrome://loafer-sidebar')).slice(-1)[0], 5000);
    await sleep(3000);
    const fresh = await newWindow(before);
    if (fresh) await shot('breakout', {win: fresh.id});
    else console.log('   (no breakout window)');
  }
}

// 14. A private window (Ctrl+Shift+N): one black, masked "Private" space,
//     and a page opened in it from its command bar.
{
  const before = await windowIds();
  const sidebarIds = new Set((await targets()).filter(t => t.url.startsWith('chrome://loafer-sidebar')).map(t => t.id));
  const barIds = new Set((await targets()).filter(t => t.url.startsWith('chrome://loafer-commandbar')).map(t => t.id));
  const t = await pageTab('wikipedia.org');
  const pc = await attach(t);
  await key(pc, 'N', 'KeyN', 78, 2 | 8);
  pc.close();
  const psT = await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar') && !sidebarIds.has(t.id)), 10000);
  if (psT) {
    const ps = await attach(psT);
    await sleep(1500);
    // A new private window opens with its command bar (LOAF-172): New Tab
    // pressed then would shut it. Only if none shows is it asked for.
    // The private window's own command bar: the main window's can still say
    // it's visible.
    const ownBar = () => until(async () => {
      for (const t of (await targets()).filter(t => t.url.startsWith('chrome://loafer-commandbar') && !barIds.has(t.id))) {
        const c = await attach(t); const v = await ev(c, `document.visibilityState === 'visible'`); c.close(); if (v) return t;
      }
    }, 4000);
    let pbarT = await ownBar();
    if (!pbarT) { await ev(ps, `document.querySelector('.newtab')?.click(), 1`); pbarT = await ownBar(); }
    if (pbarT) {
      const pb = await attach(pbarT);
      await ev(pb, `(() => { const i = document.getElementById('input'); i.value = 'https://en.wikipedia.org/wiki/Privacy';
          i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
      await sleep(800);
      await ev(pb, `document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
      pb.close();
    }
    const pv = await until(() => pageTab('wiki/Privacy'), 15000);
    if (pv) {
      await tidy(pv);
      // The article's own pictures are hidden, the text flowing into their
      // place: its lead photo (a Banksy mural, CC BY-SA) would need a credit
      // of its own, and whatever replaces it might too.
      const c = await attach(pv);
      await ev(c, `(() => { const s = document.createElement('style');
          s.textContent = '.mw-parser-output :is(figure, .thumb, .tmulti, .gallery, img) { display: none !important }';
          document.head.append(s); return 1; })()`);
      c.close();
    }
    await sleep(2000);
    const pw = await newWindow(before);
    if (pw) await shot('private', {win: pw.id});
  }
}

// 15. The ad blocker (LOAF-381): scripts/lib/demo-news.html, a news page of
//     our own asking for ads and trackers, served here as news.example on a
//     certificate the browser trusts by its key (screenshots.sh, which points
//     it and every host it asks for at 127.0.0.1: nothing leaves the
//     machine). The site controls, their blocker row opened: what was
//     blocked, by host.
const demo = https.createServer({cert: fs.readFileSync(process.env.DEMO_CERT), key: fs.readFileSync(process.env.DEMO_KEY)},
  (req, res) => {
    if (req.url === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(fs.readFileSync('scripts/lib/demo-news.html')); }
    else { res.writeHead(204); res.end(); }
  });
await new Promise(r => demo.listen(Number(process.env.DEMO_PORT), '127.0.0.1', r));
const NEWS = `https://news.example:${process.env.DEMO_PORT}/`;
// The private window closed, with its one tab: the keys and Settings below
// are the main window's.
{
  const pv = await pageTab('wiki/Privacy');
  if (pv) await browser.send('Target.closeTarget', {targetId: pv.id});
  await sleep(1500);
}
await activate(mainWin.id);
{
  await browser.send('Target.createTarget', {url: NEWS});
  const nt = await until(() => pageTab('news.example'), 15000);
  if (nt) {
    const nc = await attach(nt);
    await until(() => ev(nc, `document.readyState === 'complete'`), 15000);
    nc.close();
    await sleep(1500);
    await focusPage();
    await parkPointer();
    await sleep(1000);
    await click('#site-controls');
    const scT = await until(async () => {
      for (const t of (await targets()).filter(t => t.url.startsWith('chrome://loafer-sitecontrols'))) {
        const c = await attach(t); const v = await ev(c, `document.visibilityState === 'visible'`); c.close(); if (v) return t;
      }
    }, 10000);
    if (scT) {
      const sc = await attach(scT);
      await until(() => ev(sc, `!document.getElementById('adblock').hidden`), 5000);
      await ev(sc, `document.getElementById('ab-row').click(), 1`);
      await until(() => ev(sc, `document.querySelectorAll('#ab-list .ab-host').length > 3`), 5000);
      await sleep(1500);
      await shot('adblock', {box: [0, 0, 820, 760]});
      await key(sc, 'Escape', 'Escape', 27);
      await until(() => ev(sc, `document.visibilityState !== 'visible'`), 5000);
      sc.close();
    } else console.log('   (no site controls on the demo page)');
    await sleep(800);
    await focusPage();
    await parkPointer();

    // 16. The warning before an ad server's site (LOAF-421): the same tab
    //     sent to ad.doubleclick.net -- which the warning keeps it from
    //     reaching, and which points at 127.0.0.1 besides.
    const wc = await attach(nt);
    await wc.send('Page.navigate', {url: 'https://ad.doubleclick.net/'});
    wc.close();
    const warned = await until(async () => {
      const t = await pageTab('doubleclick'); if (!t) return false;
      const c = await attach(t); const v = await ev(c, `!!document.getElementById('open')`); c.close(); return v && t;
    }, 10000);
    // Go back has the focus as the page opens, for the keyboard; no ring in
    // the picture.
    if (warned) { const c = await attach(warned); await ev(c, `document.activeElement?.blur(), 1`); c.close(); }
    await sleep(1200);
    if (warned) await shot('tracker-warning');
    else console.log('   (no warning before ad.doubleclick.net)');
    const gone = await pageTab('doubleclick') || await pageTab('news.example');
    if (gone) await browser.send('Target.closeTarget', {targetId: gone.id});
    await sleep(1200);
  } else console.log('   (the demo news page never opened)');
}
demo.close();

// 17. A link from another app (LOAF-504): the browser started again with an
//     address, as a desktop's link handler does, hands it to the running one,
//     which opens it in a small window of its own -- put on the main window's
//     picture where it sits, as picture-in-picture's. An automated launch
//     (DevTools, --test-type) only does that with --loafer-link-window; the
//     second launch's --test-type keeps Chromium's warning about the first's
//     flags off the new window. It takes the colours of the space on screen,
//     so it's opened from Work's navy and the main window goes back to
//     Personal's orange behind it.
{
  await click('#spaces .sp[data-space="2"]');
  await sleep(1500);
  const before = await windowIds();
  spawn(process.env.LOAFER_BIN, ['--ozone-platform=wayland', '--password-store=basic', `--user-data-dir=${process.env.SHOTS_PROFILE}`,
    '--test-type', '--loafer-link-window', 'https://en.wikipedia.org/wiki/Brogue_shoe'], {stdio: 'ignore'});
  const lt = await until(() => pageTab('Brogue_shoe'), 15000);
  if (lt) await tidy(lt);
  await sleep(1500);
  let small = await newWindow(before);
  // Its own size: 55% by two thirds of the screen, centred, as it opens
  // for a person -- here the launch's --window-size set it to the main
  // window's.
  if (small) {
    await kwin(`for (const w of workspace.windowList()) if (String(w.internalId) === ${JSON.stringify(small.id)})
        w.frameGeometry = {x: 432, y: 200, width: 1056, height: 800};`);
    await sleep(1500);
    small = (await kwinWindows()).find(w => w.id === small.id);
  }
  await click('#spaces .sp[data-space="1"]');
  await sleep(1200);
  await showRow('/Slip-on/');
  await sleep(2000);
  if (small) await overMain('small-window', small);
  else console.log('   (no small window for the link)');
  if (lt) await browser.send('Target.closeTarget', {targetId: lt.id});
  await sleep(1200);
  await activate(mainWin.id);
}

// 18. Settings > Profiles (LOAF-301): a card per profile with its spaces --
//     Personal's, and Acme Co's Work -- the chosen one's details beside them.
{
  const before = await windowIds();
  const s = await openSettingsWindow(port, {group: 'profiles'});
  await until(() => s.eval(`document.querySelectorAll('#profiles-list .profile-card:not(.add)').length >= 2`), 6000);
  await sleep(1500);
  const sw = await newWindow(before);
  if (sw) await shot('profiles', {win: sw.id});
  await closeSettingsWindow(s);
  await sleep(1000);
}

// 19. Your devices (LOAF-428 to 437): a second Loafer, "Laptop", headless on
//     a profile of its own, pairs with this one on the home network alone
//     -- on the loopback interface (--loafer-sync-lan-loopback, both) -- by
//     the code this one shows, and keeps this one's setup; then this one's
//     Settings > Your data, its sync card listing Laptop.
{
  const lp = `${workDir}/laptop`;
  fs.mkdirSync(`${lp}/Default`, {recursive: true});
  fs.writeFileSync(`${lp}/Default/Preferences`, JSON.stringify({loafer: {spaces: {folders_v2: true, next_id: 5, favorites: [],
    spaces: [{id: 1, name: 'Laptop', emoji: '', color: '#4ea6dc', color2: '', text: 'auto', folders: [], pins: []}]}}}));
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
    await sleep(1500);
    const sw = (await kwinWindows()).find(w => !before.has(w.id));
    if (sw) await shot('sync', {win: sw.id});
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
}

process.exit(0);
