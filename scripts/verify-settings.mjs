#!/usr/bin/env node
// Timeout: 900
// Loafer's own Settings (LOAF-92). The Settings window (LOAF-190): Ctrl+,
// and the ⋯ menu's Settings open one window -- a second time brings it back,
// never a second one, from a private window too -- with no frame, the page
// drawing it in the colours of the space it was opened from, following that
// window's switches, its corners rounded (a window dump). Its groups, one at
// a time, and a search across them; About's version; no "Advanced
// settings", and loafer://settings -- by its address, or over a page --
// opening this window, never Chromium's page (LOAF-215); its own buttons,
// Ctrl+W and Settings' own key shutting it -- the key as Shortcuts has it,
// pressed in the window; in a browser window it only brings it back
// (LOAF-408); the last browser window closing taking it along. LOAF-407:
// every frame of a window opening, from its first, is see-through or the
// space's colour -- never the page's dark blue defaults.
// Moving and resizing it by its edges and drag strip are checked by hand:
// headless has no window manager to move it.
//
// Also:
//   - the card in 36 px of shadow room, its shadow there, none maximised
//     (LOAF-204);
//   - its own key as Shortcuts binds it: rebound, the new one shuts it, and
//     one being recorded is only recorded;
//   - Look and feel's switches, and no "Colour the window too" (LOAF-195);
//     Privacy's secure DNS, cookies, Web Store and Widevine; shortcuts
//     rebound and reset; the search engine, downloads and startup;
//   - Site settings (LOAF-271): a category's default and its Allowed and
//     Blocked lists reaching a page, All sites, a site's own page with Reset
//     and Clear data, third-party cookie exceptions, zoom per site, and
//     Privacy's links into the group.
// Other checks reach the window with lib/settings-window.mjs.
//
//   node scripts/verify-settings.mjs <chrome binary> <port>
//
// Uses <port> (DevTools), <port>+1 (the pages). Its own browser, on a
// throwaway profile with two spaces, and window dumps.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {decodePng, hex} from './lib/png.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-settings-'));
const PROFILE = path.join(TMP, 'profile');
const DUMP = path.join(TMP, 'dump');
fs.mkdirSync(DUMP);
const HOME = '#5b8def', WORK = '#f2d66b';
// Where nothing is painted, a window dump has black, or #1f2020 in some
// windows -- and in the Settings window, since it waits hidden for its page
// (LOAF-407), headless's own background behind a window it takes for
// opaque, Chromium's frame colour: the page's see-through room is blended
// over it there, the shadow showing, where it was drawn as opaque black.
// On Wayland every window is see-through and none of these shows.
const UNPAINTED = ['#000000', '#1f2020', '#d3e3fd'];

http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>page</title><p>page`);
}).listen(PAGE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
// PDFs set to open by themselves after downloading: section 12 clears them.
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 30, favorites: [],
  spaces: [{id: 1, name: 'Home', emoji: '', color: HOME, folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: WORK, folders: [], pins: []}]}},
  download: {extensions_to_open: 'pdf'},
  // Section 13b (LOAF-290): a site whose camera permission Safety check
  // took back -- the camera, as location is regranted as Chromium's newer
  // geolocation type -- as UnusedSitePermissionsManager stores it -- times in
  // microseconds since 1601, the record kept 60 days.
  profile: {content_settings: {exceptions: {'unused_site_permissions': {'https://revoked.test:443,*': (() => {
    const now = BigInt(Date.now()) * 1000n + 11644473600000000n, life = 60n * 24n * 3600n * 1000000n;
    return {setting: {revoked: ['media-stream-camera']}, last_modified: String(now), lifetime: String(life), expiration: String(now + life)};
  })()}}}}}));

const LOG = path.join(TMP, 'chrome.log');
// Section 23's bookmarks file, as another browser exports it; the import
// takes it from --loafer-import-file instead of the file dialog.
const IMPORT_HTML = path.join(TMP, 'bookmarks.html');
fs.writeFileSync(IMPORT_HTML, `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://imported.test/loafer" ADD_DATE="1700000000">Loafer import check</A>
</DL><p>
`);
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  `--loafer-import-file=${IMPORT_HTML}`,
  '--ozone-override-screen-size=1920,1200', `--ozone-dump-file=${DUMP}`,
  // clear-me.test: a site by name for section 20 -- Chromium's history
  // count counts sites, and a bare 127.0.0.1 isn't one.
  '--host-resolver-rules=MAP clear-me.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')],
    // No system dictionaries (section 15): an empty stand-in folder.
    env: {...process.env, LOAFER_HUNSPELL_DIR: path.join(TMP, 'no-hunspell')}});
let exited = false;
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  console.log('  FAIL the browser never came up'); process.exit(1);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) listeners.forEach(l => l(m));
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br.ready;
const thrown = [];
async function watch(c) {
  await c.send('Runtime.enable');
  c.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
    }
  });
  return c;
}
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 15000);
if (!sbT) { check(false, 'the sidebar'); process.exit(1); }
const sb = await watch(await attach(sbT));
await sleep(1500);

// Not the hidden copy the command bar's @settings asks (?index, LOAF-315).
const settingsTargets = async () => (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-settings') && !(t.url || '').includes('?index'));
async function key(target, k, code, vk, modifiers) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code,
                                                 windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
const ctrlComma = t => key(t, ',', 'Comma', 188, 2);
// A page to send keys to.
const pt = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/a`, {method: 'PUT'})).json();
await sleep(800);
const page = await attach(pt);

console.log('>> 1. Ctrl+, opens one window');
let st = null, s = null;
{
  await ctrlComma(page);
  st = await until(async () => (await settingsTargets())[0]);
  check(!!st, `Ctrl+, opens the Settings window (${st?.url})`);
  s = st && await watch(await attach(st));
  await until(() => s.eval(`document.documentElement.classList.contains('ready')`));
  await ctrlComma(page);
  await sleep(800);
  check((await settingsTargets()).length === 1, 'Ctrl+, again on a page: still one window, brought back, not shut');
  const tabs = (await targets()).filter(t => t.type === 'page' && (t.url || '').startsWith('chrome://settings'));
  check(tabs.length === 0, "Chromium's settings page doesn't open");
}

console.log('>> 2. in the space\'s colours, following its switches');
{
  const look = () => s.eval(`({window: document.documentElement.style.getPropertyValue('--window'),
      text: getComputedStyle(document.body).color})`);
  const l1 = await look();
  check(l1.window === HOME && l1.text === 'rgb(255, 255, 255)', `Home's colour and white text (${JSON.stringify(l1)})`);
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Work')?.click(), 1`);
  const l2 = await until(async () => { const l = await look(); return l.window === WORK && l; });
  check(!!l2 && l2.text === 'rgb(14, 22, 33)', `the opener switches to Work: Work's yellow and dark text (${JSON.stringify(l2 || await look())})`);
  // The window's own pixels: the card the Settings window's size, in the
  // see-through room of its shadow (LOAF-204); the middle Work's yellow; the
  // card's very corner not Work's (rounded) and the room's corner unpainted.
  await sleep(600);
  const ROOM = 36, W = 980 + 2 * ROOM, H = 700 + 2 * ROOM;
  const dumps = fs.readdirSync(DUMP).filter(n => n.endsWith('.png'))
      .map(n => ({n, t: fs.statSync(path.join(DUMP, n)).mtimeMs, img: decodePng(fs.readFileSync(path.join(DUMP, n)))}))
      .filter(d => d.img.width === W && d.img.height === H).sort((a, b) => b.t - a.t);
  const img = dumps[0]?.img;
  const alpha = (x, y) => img.bpp === 4 ? img.data[(y * img.width + x) * 4 + 3] : null;
  const mid = img && hex(img.px(ROOM + 600, ROOM + 12));  // the content's top strip: bare window
  // Outside everything nothing is painted (UNPAINTED, above); the card's
  // own corner is outside its rounding; just inside it, the window is.
  const far = img && hex(img.px(0, 0));
  const corner = img && hex(img.px(ROOM, ROOM));
  const inside = img && hex(img.px(ROOM + 12, ROOM + 12));
  check(!!img && mid === WORK && corner !== WORK && UNPAINTED.includes(far) && inside === WORK,
        `a window dump: the 980x700 card in ${ROOM}px of shadow room, Work's yellow (${mid}), its corner rounded (${corner}), the room's corner unpainted (${far}), ${inside} just inside`);
  // The shadow: under the card, part-covered; far out, nothing. (Only where
  // the dump keeps alpha.)
  if (img && img.bpp === 4) {
    const under = alpha(ROOM + 490, ROOM + 700 + 8), out = alpha(2, 2);
    check(under > 0 && under < 255 && out === 0, `its shadow falls in the room under it (alpha ${under}), none at the room's corner (${out})`);
  }
  await sb.eval(`[...document.querySelectorAll('#spaces .sp')].find(b => b.title === 'Home')?.click(), 1`);
  await until(async () => (await look()).window === HOME);
  // Maximised: no room, no shadow, square corners; restored, all back.
  const frame = () => s.eval(`(() => { const w = getComputedStyle(document.querySelector('.win'));
      return {top: w.top, shadow: w.boxShadow !== 'none', radius: w.borderTopLeftRadius,
              flat: document.documentElement.classList.contains('flat')}; })()`);
  const lifted = await frame();
  check(lifted.top === '36px' && lifted.shadow && lifted.radius === '12px' && !lifted.flat,
        `the card sits 36px in, with its shadow and round corners (${JSON.stringify(lifted)})`);
  await s.eval(`document.querySelector('#wc-max').click(), 1`);
  const maxed = await until(async () => { const f = await frame(); return f.flat ? f : null; }, 5000) || await frame();
  check(maxed.top === '0px' && !maxed.shadow && maxed.radius === '0px',
        `maximised: the page to the window's edges, no shadow, square corners (${JSON.stringify(maxed)})`);
  await s.eval(`document.querySelector('#wc-max').click(), 1`);
  const back = await until(async () => { const f = await frame(); return !f.flat ? f : null; }, 5000) || await frame();
  check(back.top === '36px' && back.shadow, `restored: the room and the shadow back (${JSON.stringify(back)})`);
}

console.log('>> 3. groups, search, About');
{
  const first = await s.eval(`document.querySelector('#group-title').textContent`);
  check(first === 'Look and feel', `it opens on the first group ("${first}")`);
  await s.eval(`document.querySelector('.group[data-group="about"]').click(), 1`);
  await until(async () => (await s.eval(`document.querySelector('#group-title').textContent`)) === 'About Loafer');
  const ver = await until(() => s.eval(`document.querySelector('#about-version')?.textContent`));
  // LOAF-418's shape: "Loafer 0.9.0 (a53214f) · Chromium …" for a Release,
  // "Loafer 0.9.0+3 (f1705e6) · …" for a build after it, a "+" after the
  // hash for uncommitted changes; " (Dev build)" at the end of a build that
  // isn't official (LOAF-482), and only there -- the out dir's args.gn says
  // which (on Windows, the build the VM runs). Unread, either passes.
  const outDir = process.env.LOAFER_VM_BUILD || path.dirname(BIN);
  let official = null;
  try {  // args.gn is build/args/ joined: the last assignment wins
    const all = [...fs.readFileSync(path.join(outDir, 'args.gn'), 'utf8').matchAll(/^\s*is_official_build\s*=\s*(true|false)\b/mg)];
    if (all.length) official = all.at(-1)[1] === 'true';
  } catch {}
  const devTail = official === null ? '( \\(Dev build\\))?' : official ? '' : ' \\(Dev build\\)';
  const verShape = new RegExp(`^Loafer \\d+\\.\\d+\\.\\d+(\\+\\d+)? \\([0-9a-f]{7,}\\+?\\) · Chromium \\d+\\.\\d+\\.\\d+\\.\\d+${devTail}$`);
  check(verShape.test(ver || ''), `About's version: "${ver}"${official === null ? '' : official ? ' (an official build)' : ' (a Dev build)'}`);
  const title = await s.eval(`document.querySelector('#group-title').textContent`);
  check(title === 'About Loafer', `the group shown has its title ("${title}")`);
  const find = async q => {
    await s.eval(`(() => { const i = document.querySelector('#search'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); })(), 1`);
    await sleep(300);
    return s.eval(`({rows: [...document.querySelectorAll('.row')].filter(r => r.offsetParent).map(r => r.querySelector('.row-label').textContent),
        none: !document.querySelector('#no-match').hidden})`);
  };
  const hit = await find('chromium');
  check(hit.rows.includes('Version') && !hit.none, `search finds by keyword ("chromium": ${hit.rows})`);
  const miss = await find('zzzz');
  check(miss.rows.length === 0 && miss.none, 'nothing found: "No settings match"');
  await find('');
}

console.log('>> 4. no "Advanced settings"; loafer://settings opens this window (LOAF-215)');
{
  check(await s.eval(`!document.querySelector('#advanced') && ![...document.querySelectorAll('button')].some(b => /advanced settings/i.test(b.textContent))`),
        'no "Advanced settings" button');
  // By its address, in a tab of its own: the window comes forward on that
  // place, and the tab opened for it goes -- Chromium's page never shows
  // (the maintainer's decision 6, done once everything had moved).
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://settings/downloads`, {method: 'PUT'})).json();
  const on = await until(() => s.eval(`!!document.querySelector('.group-page[data-group="downloads"]:not([hidden])')`));
  check(!!on, 'loafer://settings/downloads by its address opens the window on Downloads');
  await sleep(800);
  const left = (await targets()).filter(x => x.type === 'page' && (x.id === t.id || (x.url || '').startsWith('chrome://settings')));
  check(left.length === 0, `the tab opened for it goes: no settings tab (${JSON.stringify(left.map(x => x.url))})`);
  check((await settingsTargets()).length === 1, 'still one Settings window');
}

console.log('>> 5. shut');
{
  await s.eval(`document.querySelector('#wc-close').click(), 1`);
  const gone = await until(async () => (await settingsTargets()).length === 0);
  check(!!gone, 'its close button shuts it');
  s.close();
  // The main window forward again: the key is its accelerator.
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  // LOAF-407: every frame of the window opening, from its first, watched
  // as verify-empty-peek.mjs does -- the dump looked at every 5 ms, decoded
  // only when the file changed, the new window's dump the one numbered past
  // every window before it. The card just inside its corner and in its top
  // strip is see-through (UNPAINTED) or Home's blue: the
  // page painted its #1c314e defaults for 250-300 ms on the Dev build before
  // the space's colours reached it.
  const dumpNumbers = () => fs.readdirSync(DUMP).map(f => /^(\d+)\.png$/.exec(f)).filter(Boolean).map(m => +m[1]);
  let last = 0;
  for (let i = 0; i < 8; i++) { last = Math.max(last, ...dumpNumbers()); await sleep(25); }
  await ctrlComma(page);
  const ROOM = 36, frames = [];
  {
    const t0 = Date.now();
    let file = null, seen = '';
    while (Date.now() - t0 < 2500) {
      if (!file) { const n = dumpNumbers().filter(n => n > last); if (n.length) file = `${Math.min(...n)}.png`; }
      if (file) {
        try {
          const buf = fs.readFileSync(path.join(DUMP, file));
          const sum = crypto.createHash('md5').update(buf).digest('hex');
          if (sum !== seen) {
            const img = decodePng(buf);
            seen = sum;
            frames.push({ms: Date.now() - t0, inside: hex(img.px(ROOM + 12, ROOM + 12)), strip: hex(img.px(ROOM + 600, ROOM + 12))});
          }
        } catch {}
      }
      await sleep(5);
    }
  }
  const clear = c => UNPAINTED.includes(c);
  const painted = frames.filter(f => !clear(f.inside) || !clear(f.strip));
  check(painted.length > 0 && painted.every(f => f.inside === HOME && f.strip === HOME),
        `opening, every frame from the first is see-through or Home's blue, never the page's defaults (${frames.map(f => `${f.ms}ms ${f.inside}/${f.strip}`).join(', ')})`);
  const again = await until(async () => (await settingsTargets())[0]);
  check(!!again, 'Ctrl+, opens it again');
  if (again) {
    const s2 = await attach(again);
    await until(() => s2.eval(`document.documentElement.classList.contains('ready')`));
    await key(s2, 'w', 'KeyW', 87, 2);
    const gone2 = await until(async () => (await settingsTargets()).length === 0);
    check(!!gone2, 'Ctrl+W in it shuts it');
    s2.close();
  }
  // Settings' own key in the window shuts it too (LOAF-408), as Ctrl+J
  // shuts the downloads sheet; on a page it opens it again.
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  await ctrlComma(page);
  const third = await until(async () => (await settingsTargets())[0]);
  if (third) {
    const s3 = await attach(third);
    await until(() => s3.eval(`document.documentElement.classList.contains('ready')`));
    await ctrlComma(s3);
    const gone3 = await until(async () => (await settingsTargets()).length === 0);
    check(!!gone3, 'Ctrl+, in it shuts it');
    s3.close();
    await ctrlComma(page);
    const fourth = await until(async () => (await settingsTargets()).length === 1);
    check(!!fourth, 'and Ctrl+, on the page opens it again, one window');
  } else {
    check(false, 'Ctrl+, opens it a third time');
  }
}

console.log('>> 6. from a private window: the same one window');
{
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  await ctrlComma(page);
  await until(async () => (await settingsTargets())[0]);
  const before = new Set((await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-sidebar')).map(t => t.id));
  const beforeAll = new Set((await targets()).map(t => t.id));
  await key(page, 'N', 'KeyN', 78, 2 | 8);
  const privSb = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar') && !before.has(t.id)), 10000);
  check(!!privSb, 'Ctrl+Shift+N: a private window');
  const privPage = await until(async () => (await targets()).find(t => t.type === 'page' && !t.url.startsWith('chrome://') && t.id !== pt.id && t.url !== `${SITE}/a`));
  // The private window's empty page has no target: the key goes to its
  // command bar, open on it with the focus, as a person's key would -- a key
  // sent to its sidebar's page over DevTools opens nothing (and didn't
  // before LOAF-407/408 either).
  await sleep(1000);
  const privBar = (await targets()).find(t => !beforeAll.has(t.id) && (t.url || '').startsWith('chrome://loafer-commandbar'));
  const priv = await attach(privBar || privPage || privSb);
  await ctrlComma(priv);
  await sleep(1000);
  check((await settingsTargets()).length === 1, 'Ctrl+, in a private window brings back the one Settings window');
  // In the window, the key shuts it (LOAF-408); in the private window it
  // opens it again.
  const ws = (await settingsTargets())[0];
  if (ws) {
    const w = await attach(ws);
    await ctrlComma(w);
    check(!!await until(async () => (await settingsTargets()).length === 0), 'Ctrl+, in the window opened from there shuts it');
    w.close();
  }
  // Settings took the focus from the command bar, which may have shut: the
  // key goes to whichever of the private window's pages still takes it.
  let reopened = false;
  for (const t of [privBar, privPage, privSb].filter(Boolean)) {
    const c = await attach(t);
    await ctrlComma(c);
    reopened = !!await until(async () => (await settingsTargets()).length === 1, 3000);
    c.close();
    if (reopened) break;
  }
  check(reopened, 'and Ctrl+, in the private window opens it again');
  priv.close();
}

console.log('>> 7. Look and feel: Loafer\'s own settings (LOAF-191)');
let lf = null;
{
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  await ctrlComma(page);
  const t = await until(async () => (await settingsTargets())[0]);
  lf = await watch(await attach(t));
  await until(() => lf.eval(`document.documentElement.classList.contains('ready')`));
  await lf.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('#pref-sidebarHidden')`));
  await sleep(500);
  const on = id => lf.eval(`document.querySelector('#pref-${id}').classList.contains('on')`);
  const states = {};
  for (const id of ['sidebarHidden', 'newTabOpensCommandBar', 'keepWindowOnLastTabClose',
                    'middleClickAutoscroll', 'pipOnTabSwitch', 'pipWhenCovered', 'linkWindow']) {
    states[id] = await on(id);
  }
  check(states.sidebarHidden && states.newTabOpensCommandBar &&
        states.keepWindowOnLastTabClose && states.middleClickAutoscroll && states.pipOnTabSwitch && !states.pipWhenCovered &&
        states.linkWindow,
        `every switch as the defaults are: sidebar on, ... (${JSON.stringify(states)})`);
  check(await lf.eval(`!document.querySelector('#pref-toolbarHidden')`), 'no switch for Chromium\'s toolbar: it stays hidden');
  // Chromium's menus and dialogs always follow the space (LOAF-195).
  check(await lf.eval(`!document.querySelector('#pref-themeWindow')`), 'no "Colour the window too": the window always follows the space');
  const arch = await lf.eval(`document.querySelector('#archive-hours .on')?.textContent`);
  check(arch === 'Never', `Archive tabs after: never, the default (${arch})`);
  // The sidebar, shown and hidden from here; Ctrl+S's change shows here.
  await lf.eval(`document.querySelector('#pref-sidebarHidden').click(), 1`);
  // Hidden, the sidebar page is parked out of sight, still drawn (LOAF-207).
  const hidden = await until(() => sb.eval(`document.visibilityState === 'hidden' || document.documentElement.classList.contains('parked')`));
  check(!!hidden, 'Show the sidebar off: the sidebar hides');
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  await key(page, 's', 'KeyS', 83, 2);
  const back = await until(() => on('sidebarHidden'));
  check(!!back && await sb.eval(`document.visibilityState === 'visible'`), 'Ctrl+S shows it again, and the switch follows');
  // Archive tabs after.
  await lf.eval(`[...document.querySelectorAll('#archive-hours button')].find(b => b.textContent === '3 days').click(), 1`);
  const archived = await until(async () => (await sb.eval(`document.querySelector('#archive-hours .val').textContent`)) === '3 days');
  check(!!archived, 'Archive tabs after 3 days: the space sheet says so too');
  await lf.eval(`[...document.querySelectorAll('#archive-hours button')].find(b => b.textContent === 'Never').click(), 1`);
  // New tab opens the command bar, off: Ctrl+T makes a tab at once.
  await lf.eval(`document.querySelector('#pref-newTabOpensCommandBar').click(), 1`);
  await sleep(500);
  const tabsBefore = (await targets()).filter(t => t.type === 'page').length;
  await br.send('Target.activateTarget', {targetId: pt.id});
  await sleep(300);
  await key(page, 't', 'KeyT', 84, 2);
  const more = await until(async () => (await targets()).filter(t => t.type === 'page').length > tabsBefore);
  check(!!more, 'New tab opens the command bar off: Ctrl+T opens a tab straight away');
  await lf.eval(`document.querySelector('#pref-newTabOpensCommandBar').click(), 1`);
  // A breakout window's colour, shown.
  const swatch = await lf.eval(`getComputedStyle(document.querySelector('#breakout-swatch')).backgroundColor`);
  check(swatch === 'rgb(30, 43, 74)', `a dragged-out window's colour: the dark blue, until one is chosen (${swatch})`);
}

console.log('>> 8. Privacy: the Web Store and Widevine');
{
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('#webstore-mode-0')`));
  await sleep(800);
  const sel = pre => lf.eval(`['0', '1', '2'].find(m => document.querySelector('#${pre}-mode-' + m + ' .radio').classList.contains('on'))`);
  check(await sel('webstore') === '0' && await sel('widevine') === '0', 'both blocks, both Off to begin with');
  await lf.eval(`document.querySelector('#webstore-mode-2').click(), 1`);
  await sleep(600);
  const shown = await lf.eval(`!document.querySelector('#webstore-check').closest('[hidden]')`);
  check(await sel('webstore') === '2' && shown, '"Update when I ask": its Check for updates shows');
  await lf.eval(`document.querySelector('#webstore-mode-0').click(), 1`);
  await sleep(400);
}

console.log('>> 9. Shortcuts');
{
  await lf.eval(`document.querySelector('.group[data-group="shortcuts"]').click(), 1`);
  await until(() => lf.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
  const find = name => lf.eval(`(() => { const r = [...document.querySelectorAll('#shortcuts .row')].find(r => r.querySelector('.row-label').textContent === ${JSON.stringify(name)});
      return r ? {id: r.id, keys: r.querySelector('.chord').textContent, sub: r.querySelector('.row-sub')?.hidden === false ? r.querySelector('.row-sub').textContent : ''} : null; })()`);
  const st = await find('Settings');
  check(st?.keys === 'Ctrl+,', `Settings is on Ctrl+, (${JSON.stringify(st)})`);
  if (st) {
    await lf.eval(`document.querySelector('#${st.id} .chord').focus(), document.querySelector('#${st.id} .chord').click(), 1`);
    await sleep(200);
    for (const type of ['rawKeyDown', 'keyUp']) {
      await lf.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 89});
    }
    const moved = await until(async () => { const r = await find('Settings'); return r && r.keys !== 'Ctrl+,' && r.keys !== 'Press keys…' && r; });
    check(!!moved && /Y/.test(moved.keys) && /Default: Ctrl\+,/.test(moved.sub), `rebound to its new keys, the default shown (${JSON.stringify(moved)})`);
    // LOAF-408: the window shuts on Settings' key as bound now, not Ctrl+,.
    const ctrlShiftY = t => key(t, 'Y', 'KeyY', 89, 2 | 8);
    const open = async () => (await settingsTargets()).length;
    await ctrlComma(lf);
    await sleep(800);
    check(await open() === 1, 'rebound: Ctrl+, in the window no longer shuts it');
    // Recording, the key pressed is the new binding, even Settings' own:
    // the recorder takes it before the window sees it.
    const record = async () => {
      await lf.eval(`document.querySelector('#${st.id} .chord').focus(), document.querySelector('#${st.id} .chord').click(), 1`);
      await sleep(200);
    };
    await record();
    await ctrlShiftY(lf);
    await sleep(800);
    const kept = await find('Settings');
    check(await open() === 1 && /Y/.test(kept?.keys || ''), `recording, Settings' own key is recorded and doesn't shut the window (${JSON.stringify(kept)})`);
    await ctrlShiftY(lf);
    check(!!await until(async () => await open() === 0), 'its new key in the window shuts it');
    await br.send('Target.activateTarget', {targetId: pt.id});
    await sleep(300);
    await ctrlShiftY(page);
    const back = await until(async () => (await settingsTargets())[0]);
    check(!!back, 'and on a page opens it');
    lf.close();
    lf = await watch(await attach(back));
    await until(() => lf.eval(`document.documentElement.classList.contains('ready')`));
    await lf.eval(`document.querySelector('.group[data-group="shortcuts"]').click(), 1`);
    await until(() => lf.eval(`document.querySelectorAll('#shortcuts .row').length > 10`));
    await lf.eval(`document.querySelector('#${st.id} .icon-btn').click(), 1`);
    const reset = await until(async () => (await find('Settings'))?.keys === 'Ctrl+,');
    check(!!reset, 'Reset to default puts Ctrl+, back');
    // Switched off (Backspace while recording): no key shuts it.
    await record();
    await key(lf, 'Backspace', 'Backspace', 8, 0);
    const off = await until(async () => (await find('Settings'))?.keys === 'No shortcut');
    await ctrlComma(lf);
    await sleep(800);
    check(!!off && await open() === 1, 'switched off, Ctrl+, in the window shuts nothing');
    await lf.eval(`document.querySelector('#${st.id} .icon-btn').click(), 1`);
    check(!!await until(async () => (await find('Settings'))?.keys === 'Ctrl+,'), 'and reset, Ctrl+, again');
    await ctrlComma(lf);
    check(!!await until(async () => await open() === 0), 'which shuts it once more');
    await ctrlComma(page);
    const reopened = await until(async () => (await settingsTargets())[0]);
    lf.close();
    lf = await watch(await attach(reopened));
    await until(() => lf.eval(`document.documentElement.classList.contains('ready')`));
  }
}

console.log('>> 10. loafer://settings over a page: the window, the page stays (LOAF-215)');
{
  // Navigated in a tab showing a page, as typing it in the command bar does:
  // the window opens on Privacy and the tab keeps its page.
  const before = await page.eval('location.href');
  await page.send('Page.navigate', {url: 'chrome://settings/privacy'});
  const on = await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  check(!!on, 'loafer://settings/privacy over a page opens the window on Privacy');
  await sleep(800);
  const now = await page.eval('location.href');
  check(now === before, `and the page stays where it was (${now})`);
  // A place the window doesn't have opens the window as it was, still no
  // Chromium page.
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://settings/manageProfile`, {method: 'PUT'})).json();
  await sleep(1500);
  const left = (await targets()).filter(x => x.type === 'page' && (x.id === t.id || (x.url || '').startsWith('chrome://settings')));
  check(left.length === 0 && (await settingsTargets()).length === 1,
        `a place it hasn't got (manageProfile) opens the window too, no settings tab (${JSON.stringify(left.map(x => x.url))})`);
}

console.log('>> 11. Chromium\'s settings on Loafer\'s page (LOAF-192)');
{
  const go = async g => {
    await lf.eval(`document.querySelector('.group[data-group="${g}"]').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="${g}"]:not([hidden])')`));
    await sleep(700);
  };
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  // Search: the default engine.
  await go('search');
  const engines = await lf.eval(`[...document.querySelectorAll('#search-engines .row')].map(r => ({id: r.id, name: r.querySelector('.row-label').textContent, on: !!r.querySelector('.radio.on')}))`);
  const was = engines.find(e => e.on);
  const other = engines.find(e => !e.on && /DuckDuckGo/.test(e.name)) || engines.find(e => !e.on);
  check(engines.length >= 2 && !!was && !!other, `the engines, one chosen (${engines.map(e => (e.on ? '*' : '') + e.name).join(', ')})`);
  if (other) {
    await lf.eval(`document.querySelector('#${other.id}').click(), 1`);
    const moved = await until(() => lf.eval(`!!document.querySelector('#${other.id} .radio.on')`));
    check(!!moved, `${other.name} chosen: the list follows the browser's answer`);
    await lf.eval(`document.querySelector('#${was.id}').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('#${was.id} .radio.on')`));
  }
  // Privacy: secure DNS and cookies, through Chromium's prefs.
  await go('privacy');
  const dns = await lf.eval(`({mode: ['off', 'automatic', 'secure'].find(m => document.querySelector('#dns-mode-' + m + ' .radio').classList.contains('on')),
      provider: document.querySelector('#dns-provider').selectedOptions[0]?.textContent})`);
  check(dns.mode === 'secure' && dns.provider === 'dns.quad9.net', `secure DNS: Loafer's default, Quad9 (${JSON.stringify(dns)})`);
  await lf.eval(`document.querySelector('#dns-mode-off').click(), 1`);
  check(await until(async () => (await pref('dns_over_https.mode')) === 'off'), 'Off: dns_over_https.mode is off');
  await lf.eval(`document.querySelector('#dns-mode-secure').click(), 1`);
  check(await until(async () => (await pref('dns_over_https.mode')) === 'secure'), 'and back to Always, with Quad9');
  // Chromium's CookieControlsMode: 1 block, 2 only in private windows --
  // the other way round before LOAF-277, when "Block" wrote 2.
  const cookies = await pref('profile.cookie_controls_mode');
  const cookieOn = () => lf.eval(`[0, 1, 2].find(v => document.querySelector('#cookies-' + v + ' .radio')?.classList.contains('on'))`);
  check(cookies === 1 && (await cookieOn()) === 1 &&
        /Block third-party cookies/.test(await lf.eval(`document.querySelector('#cookies-1').textContent`)),
        `a new profile blocks third-party cookies (1), and Privacy shows "Block third-party cookies" chosen (pref ${cookies}, shown ${await cookieOn()})`);
  // By the words on screen: the bug was the words on the wrong values.
  const pickCookies = label => lf.eval(`[...document.querySelectorAll('#cookies .radio-row')]
      .find(r => r.textContent.includes(${JSON.stringify(label)})).click(), 1`);
  await pickCookies('Block them in private windows');
  check(await until(async () => (await pref('profile.cookie_controls_mode')) === 2), '"Block them in private windows" writes 2');
  await pickCookies('Block third-party cookies');
  check(await until(async () => (await pref('profile.cookie_controls_mode')) === 1), '"Block third-party cookies" writes 1');
  await lf.eval(`document.querySelector('#cookies-${cookies}').click(), 1`);
  await until(async () => (await pref('profile.cookie_controls_mode')) === cookies);
  // Loafer's own dialog since LOAF-272 (section 20 tests what it clears).
  await lf.eval(`document.querySelector('#privacy-clear').click(), 1`);
  check(!!await until(() => lf.eval(`!!document.querySelector('#cbd-dialog')`)), 'Clear browsing data opens its dialog in the window');
  await lf.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await lf.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  check(!!await until(() => lf.eval(`!document.querySelector('#cbd-dialog')`)), 'and Escape closes it');
  // Downloads.
  await go('downloads');
  const folder = await lf.eval(`document.querySelector('#download-folder').textContent`);
  check(/\//.test(folder || ''), `the download folder, by its path (${folder})`);
  const ask = await pref('download.prompt_for_download');
  await lf.eval(`document.querySelector('#download-ask').click(), 1`);
  check(await until(async () => (await pref('download.prompt_for_download')) === !ask), `Ask where to save: the pref flips (${ask} -> ${!ask})`);
  await lf.eval(`document.querySelector('#download-ask').click(), 1`);
  await until(async () => (await pref('download.prompt_for_download')) === ask);
  // On startup.
  await go('startup');
  check(!!await lf.eval(`document.querySelector('#startup-1 .radio.on')`), 'On startup: where you left off, Loafer\'s default');
  await lf.eval(`document.querySelector('#startup-5').click(), 1`);
  check(await until(async () => (await pref('session.restore_on_startup')) === 5), 'the empty window: session.restore_on_startup is 5');
  await lf.eval(`document.querySelector('#startup-1').click(), 1`);
  await until(async () => (await pref('session.restore_on_startup')) === 1);
  // About's licences.
  await go('about');
  await lf.eval(`document.querySelector('#about-credits').click(), 1`);
  const credits = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith('chrome://credits')));
  check(!!credits, 'Open-source licences opens them in the main window');
}

console.log('>> 12. the small switches from Chromium\'s page (LOAF-269)');
{
  const go = async g => {
    await lf.eval(`document.querySelector('.group[data-group="${g}"]').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="${g}"]:not([hidden])')`));
    await sleep(700);
  };
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const isOn = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).classList.contains('on')`);
  // A switch shows its pref, and flips it and back.
  const flips = async (sel, key, label, onValue = true, offValue = false) => {
    const was = await pref(key);
    const shownOn = await isOn(sel);
    check(shownOn === (was === onValue), `${label}: shows the pref (${JSON.stringify(was)})`);
    await click(sel);
    const want = shownOn ? offValue : onValue;
    check(await until(async () => (await pref(key)) === want), `${label}: flips ${key} to ${JSON.stringify(want)}`);
    await click(sel);
    await until(async () => (await pref(key)) === was);
  };

  // Privacy: HTTPS-First, Do Not Track.
  await go('privacy');
  const https = await pref('generated.https_first_mode_enabled');
  check(!!await lf.eval(`document.querySelector('#https-first-${https} .radio.on')`), `HTTPS-First shows the pref (${https})`);
  for (const mode of [2, 3, 0]) {
    await click(`#https-first-${mode}`);
    check(await until(async () => (await pref('generated.https_first_mode_enabled')) === mode),
          `HTTPS-First choice ${mode}: the pref follows`);
  }
  await click(`#https-first-${https}`);
  await until(async () => (await pref('generated.https_first_mode_enabled')) === https);
  check((await pref('enable_do_not_track')) === false && !await isOn('#do-not-track'), 'Do Not Track: off, and shown off');
  await click('#do-not-track');
  check(!!await until(() => lf.eval(`!!document.querySelector('#dnt-dialog')`)), 'turning it on asks first');
  check(!await isOn('#do-not-track'), 'with the switch still off while it asks');
  await click('#dnt-dialog-cancel');
  await sleep(500);
  check((await pref('enable_do_not_track')) === false && !await isOn('#do-not-track') &&
        !await lf.eval(`!!document.querySelector('#dnt-dialog')`), 'Cancel: still off, the switch back off');
  await click('#do-not-track');
  await until(() => lf.eval(`!!document.querySelector('#dnt-dialog')`));
  await click('#dnt-dialog-confirm');
  check(await until(async () => (await pref('enable_do_not_track')) === true), 'Turn on: enable_do_not_track is on');
  // ...and what pages see: a fresh one reads navigator.doNotTrack.
  const dntT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/dnt`, {method: 'PUT'})).json();
  const dntPage = await attach(await until(async () => (await targets()).find(t => t.id === dntT.id && t.url === `${SITE}/dnt`)));
  const seen = await until(() => dntPage.eval(`document.readyState === 'complete' && navigator.doNotTrack`));
  check(seen === '1', `a page sees navigator.doNotTrack "1" (${seen})`);
  dntPage.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${dntT.id}`);
  await click('#do-not-track');
  check(await until(async () => (await pref('enable_do_not_track')) === false) &&
        !await lf.eval(`!!document.querySelector('#dnt-dialog')`), 'and off again at once, without asking');

  // Performance: preloading, off by default.
  await go('performance');
  check((await pref('net.network_prediction_options')) === 2 && !await isOn('#preload-pages'),
        'Preload pages: off, Loafer\'s default');
  await flips('#preload-pages', 'net.network_prediction_options', 'Preload pages', 0, 2);

  // Look and feel: accessibility.
  await go('look');
  await flips('#a11y-focus', 'settings.a11y.focus_highlight', 'Highlight what has focus');
  await flips('#a11y-caret', 'settings.a11y.caretbrowsing.enabled', 'Caret browsing');
  await flips('#a11y-swipe', 'settings.a11y.overscroll_history_navigation', 'Swipe to go back and forward');
  await flips('#a11y-toasts', 'settings.toast.alert_level', 'Show confirmations', 0, 1);

  // Downloads: the PDFs set to open by themselves.
  await go('downloads');
  check(!!await until(() => lf.eval(`!document.querySelector('#download-auto-open').hidden`)),
        'Files that open automatically: shown while there are some');
  await click('#download-auto-open-clear');
  check(!!await until(() => lf.eval(`document.querySelector('#download-auto-open').hidden`)),
        'Clear: the list is emptied, and the row goes');
}

console.log('>> 13. light or dark pages, the graphics card, the default browser (LOAF-269)');
{
  const go = async g => {
    await lf.eval(`document.querySelector('.group[data-group="${g}"]').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="${g}"]:not([hidden])')`));
    await sleep(700);
  };
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  // Light or dark pages: what a page's prefers-color-scheme says.
  await go('look');
  const shown = await lf.eval(`[...document.querySelectorAll('#page-color-scheme button')].find(b => b.classList.contains('on'))?.dataset.value`);
  check(shown === '0', `Light or dark pages: like the desktop, by default (${shown})`);
  const schemeT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/scheme`, {method: 'PUT'})).json();
  const schemePage = await attach(await until(async () => (await targets()).find(t => t.id === schemeT.id && t.url === `${SITE}/scheme`)));
  const dark = () => schemePage.eval(`matchMedia('(prefers-color-scheme: dark)').matches`);
  await click('#page-color-scheme button[data-value="2"]');
  check(await until(async () => (await dark()) === true), 'Dark: a page sees prefers-color-scheme dark');
  await click('#page-color-scheme button[data-value="1"]');
  check(await until(async () => (await dark()) === false), 'Light: and light');
  await click('#page-color-scheme button[data-value="0"]');
  await sleep(500);
  schemePage.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${schemeT.id}`);
  // The graphics card: a relaunch offered only while it differs from startup.
  await go('performance');
  const gpu = await pref('hardware_acceleration_mode.enabled');
  const gpuShown = await lf.eval(`document.querySelector('#hardware-acceleration').classList.contains('on')`);
  const relaunchHidden = () => lf.eval(`document.querySelector('#hardware-acceleration-relaunch-row').hidden`);
  const rh = await relaunchHidden();
  check(gpuShown === gpu && rh, `Use the graphics card: shows the pref (${gpu}; shown ${gpuShown}), no relaunch offered (hidden ${rh})`);
  await click('#hardware-acceleration');
  check(await until(async () => (await pref('hardware_acceleration_mode.enabled')) === !gpu), `turned ${gpu ? 'off' : 'on'}: the pref follows`);
  check(await until(async () => !(await relaunchHidden())), 'and a relaunch is offered');
  await click('#hardware-acceleration');
  await until(async () => (await pref('hardware_acceleration_mode.enabled')) === gpu);
  check(await until(() => relaunchHidden()), 'back as it was: no relaunch');
  // Running in the background (LOAF-288): off to start, as ungoogled has it.
  const bgShown = () => lf.eval(`document.querySelector('#background-mode').classList.contains('on')`);
  check((await pref('background_mode.enabled')) === false && (await bgShown()) === false,
        'Keep running in the background: off to start');
  await click('#background-mode');
  check(await until(async () => (await pref('background_mode.enabled')) === true && await bgShown()), 'switched on: background_mode.enabled follows');
  await click('#background-mode');
  check(await until(async () => (await pref('background_mode.enabled')) === false), 'and off again');
  // The default browser: its state, as Chromium's handler reports it.
  // "Make default" is never pressed here: it would change the system's.
  await go('startup');
  const def = await until(() => lf.eval(`(() => { const r = document.querySelector('#default-browser');
      const st = r.dataset.state; return st ? {state: st, status: document.querySelector('#default-browser-status').textContent,
      button: !document.querySelector('#default-browser-make').hidden} : null; })()`));
  check(!!def && !!def.status && def.button === (def.state === 'not-default'),
        `Default browser: the state and what it offers (${JSON.stringify(def)})`);
}

console.log('>> 13b. Permissions Loafer took back from unused sites (LOAF-290)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  // The ⋯ menu says so, first.
  await sb.eval(`document.querySelector('#menu').click(), 1`);
  const item = await until(() => sb.eval(`(() => { const i = [...document.querySelectorAll('.ctx .ctx-item')];
      return i.length ? i[0].textContent : null; })()`), 5000);
  check(/took back permissions from a site/.test(item || ''), `the ⋯ menu's first item says Loafer took back permissions ("${item}")`);
  await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')][0].click(), 1`);
  const shown = await until(() => lf.eval(`!document.querySelector('.group-page[data-group="site-settings"]').hidden &&
      !document.querySelector('#site-revoked-list').hidden && [...document.querySelectorAll('#site-revoked .site-revoked')].map(r => r.dataset.origin + ' ' + r.textContent)`), 8000);
  check(!!shown && shown.length === 1 && /revoked\.test/.test(shown[0]) && /Camera/.test(shown[0]),
        `clicked, Site settings opens on the list: the site and what it lost (${shown})`);
  // Allow again, then Undo, then Allow again for good.
  await click('#site-revoked .site-revoked .site-revoked-allow');
  check(!!await until(() => lf.eval(`!document.querySelector('#site-revoked .site-revoked') && !document.querySelector('#site-revoked-undo').hidden`), 5000),
        '"Allow again": the site leaves the list, with Undo');
  await click('#site-revoked-undo-undo');
  check(!!await until(() => lf.eval(`!!document.querySelector('#site-revoked .site-revoked')`), 5000), 'Undo puts it back');
  await click('#site-revoked .site-revoked .site-revoked-allow');
  await until(() => lf.eval(`!document.querySelector('#site-revoked .site-revoked')`), 5000);
  check(!!await until(() => lf.eval(`document.querySelector('#site-revoked-list').hidden`), 5000), 'an empty list goes from the index');
  // The permission is really back: Chromium writes the profile's
  // Preferences within about ten seconds of a change; read it there.
  const camera = await until(() => {
    try {
      const prefs = JSON.parse(fs.readFileSync(path.join(PROFILE, 'Default', 'Preferences'), 'utf8'));
      const ex = prefs.profile?.content_settings?.exceptions?.media_stream_camera || {};
      const k = Object.keys(ex).find(x => x.includes('revoked.test'));
      return k ? `${k} = ${JSON.stringify(ex[k].setting)}` : null;
    } catch { return null; }
  }, 20000);
  check(/= 1$/.test(camera || ''), `and the site has its camera permission again, allowed, in the profile (${camera})`);
  // The ⋯ menu no longer says it.
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  await sleep(300);
  await sb.eval(`document.querySelector('#menu').click(), 1`);
  const first = await until(() => sb.eval(`(() => { const i = [...document.querySelectorAll('.ctx .ctx-item')]; return i.length ? i[0].textContent : null; })()`), 5000);
  check(!!first && !/took back/.test(first), `and the ⋯ menu no longer says it (first item "${first}")`);
  await sb.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  // The switch is Chromium's pref, on as Chromium has it.
  check((await pref('safety_hub.unused_site_permissions_revocation.enabled')) === true &&
        await lf.eval(`document.querySelector('#site-revocation').classList.contains('on')`), 'taking back from unused sites: on to start');
  await click('#site-revocation');
  check(!!await until(async () => (await pref('safety_hub.unused_site_permissions_revocation.enabled')) === false, 5000), 'switched off: the pref follows');
  await click('#site-revocation');
  await until(async () => (await pref('safety_hub.unused_site_permissions_revocation.enabled')) === true, 5000);
}

console.log('>> 14. Reset settings (LOAF-269)');
{
  const go = async g => {
    await lf.eval(`document.querySelector('.group[data-group="${g}"]').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="${g}"]:not([hidden])')`));
    await sleep(700);
  };
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const engines = () => lf.eval(`[...document.querySelectorAll('#search-engines .row')].map(r => ({id: r.id,
      name: r.querySelector('.row-label').textContent, key: r.querySelector('.row-sub')?.textContent, on: !!r.querySelector('.radio.on')}))`);
  const KEYS = ['generated.https_first_mode_enabled', 'enable_do_not_track', 'profile.cookie_controls_mode',
                'net.network_prediction_options', 'hardware_acceleration_mode.enabled', 'settings.a11y.focus_highlight'];
  const before = {};
  for (const k of KEYS) before[k] = await pref(k);
  await go('search');
  const enginesBefore = await engines();
  const defaultBefore = enginesBefore.find(e => e.on);
  // Loafer's site searches may not be seeded yet in a profile this new:
  // seeding waits for the engines to load. After the reset they must be.
  // Changed first: the default engine, privacy, performance, look and feel.
  const otherEngine = enginesBefore.find(e => !e.on && e.key !== 'npm' && /DuckDuckGo|Bing|Brave|Startpage|Ecosia/.test(e.name)) ||
                      enginesBefore.find(e => !e.on);
  await click(`#${otherEngine.id}`);
  await until(async () => (await engines()).find(e => e.on)?.id === otherEngine.id);
  await go('privacy');
  await click('#https-first-2');
  await click(`#cookies-${before['profile.cookie_controls_mode'] === 2 ? 0 : 2}`);
  await click('#do-not-track');
  await until(() => lf.eval(`!!document.querySelector('#dnt-dialog')`));
  await click('#dnt-dialog-confirm');
  await go('performance');
  await click('#preload-pages');
  await click('#hardware-acceleration');
  await go('look');
  await click('#a11y-focus');
  await click('#page-color-scheme button[data-value="2"]');
  await click('#archive-hours button[data-value="6"]');
  await lf.eval(`(() => { const r = document.getElementById('content-margin'); r.value = '20';
      r.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(800);
  const changed = [];
  for (const k of KEYS) if (JSON.stringify(await pref(k)) !== JSON.stringify(before[k])) changed.push(k);
  check(changed.length === KEYS.length, `changed first: ${changed.length} of ${KEYS.length} prefs`);
  // Reset.
  await go('data');
  await click('#data-reset');
  check(!!await until(() => lf.eval(`!!document.querySelector('#reset-dialog')`)), 'Reset… asks first');
  await click('#reset-dialog-confirm');
  const doneText = await until(() => lf.eval(`(() => { const d = document.querySelector('#data-reset-done'); return d.hidden ? '' : d.textContent; })()`), 15000);
  check(/back to their defaults/.test(doneText || ''), `the reset ran (${doneText})`);
  const after = {};
  for (const k of KEYS) after[k] = await pref(k);
  const unreset = KEYS.filter(k => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
  check(unreset.length === 0, `Chromium's settings back as they were (${unreset.map(k => `${k}: ${JSON.stringify(after[k])}`).join(', ') || 'all'})`);
  await go('look');
  const look = await lf.eval(`({scheme: [...document.querySelectorAll('#page-color-scheme button')].find(b => b.classList.contains('on'))?.dataset.value,
      archive: [...document.querySelectorAll('#archive-hours button')].find(b => b.classList.contains('on'))?.dataset.value,
      margin: document.getElementById('content-margin').value})`);
  check(look.scheme === '0' && look.archive !== '6' && look.margin === '14',
        `Loafer's own back as they were: pages like the desktop, archive, the 14 px margin (${JSON.stringify(look)})`);
  await go('search');
  // Site searches are their own list since LOAF-272.
  const seeded = await until(() => lf.eval(`!!document.querySelector('#search-sites .site-search[data-keyword="npm"]')`), 8000);
  const enginesAfter = await engines();
  check(enginesAfter.find(e => e.on)?.name === defaultBefore.name,
        `the default engine back to ${defaultBefore.name} (${enginesAfter.find(e => e.on)?.name})`);
  check(!!seeded, 'and Loafer\'s site searches seeded again (npm)');
  check((await targets()).some(t => t.url === `${SITE}/a`), 'the open tab stays');
}

console.log('>> 15. Languages, spell check, text and zoom (LOAF-270)');
{
  const go = async g => {
    await lf.eval(`document.querySelector('.group[data-group="${g}"]').click(), 1`);
    await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="${g}"]:not([hidden])')`));
    await sleep(900);
  };
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const order = () => lf.eval(`[...document.querySelectorAll('#languages-list .language')].map(r => r.dataset.code)`);
  await go('languages');
  const before = await until(async () => { const o = await order(); return o.length ? o : null; });
  check(!!before && before.join(',') === String(await pref('intl.accept_languages')),
        `the languages for sites, in order (${before})`);
  // Add Dutch from the dialog.
  await click('#languages-add');
  await until(() => lf.eval(`!!document.querySelector('#languages-dialog')`));
  await lf.eval(`(() => { const s = document.querySelector('#languages-dialog-search'); s.value = 'dutch';
      s.dispatchEvent(new Event('input')); return 1; })()`);
  const offered = await lf.eval(`[...document.querySelectorAll('#languages-dialog-list .dialog-item')].map(i => i.dataset.code)`);
  check(offered.includes('nl'), `Add languages: searching "dutch" offers it (${offered.slice(0, 5)})`);
  await lf.eval(`document.querySelector('#languages-dialog-list .dialog-item[data-code="nl"] input').click(), 1`);
  await click('#languages-dialog-add');
  check(await until(async () => String(await pref('intl.accept_languages')).split(',').includes('nl')),
        `added: intl.accept_languages has nl (${await pref('intl.accept_languages')})`);
  const added = await until(async () => { const o = await order(); return o.includes('nl') ? o : null; });
  check(!!added && added[added.length - 1] === 'nl', `at the end of the list (${added})`);
  // Up one.
  await lf.eval(`document.querySelector('#languages-list .language[data-code="nl"] .language-up').click(), 1`);
  const moved = await until(async () => { const o = await order(); return o.indexOf('nl') === added.length - 2 ? o : null; });
  check(!!moved, `moved up one (${await order()})`);
  // What a page is told.
  const langT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/lang`, {method: 'PUT'})).json();
  const langPage = await attach(await until(async () => (await targets()).find(t => t.id === langT.id && t.url === `${SITE}/lang`)));
  const told = await until(() => langPage.eval(`document.readyState === 'complete' && navigator.languages.join(',')`));
  check(/(^|,)nl(,|$)/.test(told || ''), `a page's navigator.languages has nl (${told})`);
  langPage.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${langT.id}`);
  // Spell check for it: the pref follows, and no dictionary yet (none on
  // the stand-in system).
  if (!await pref('browser.enable_spellchecking')) await click('#spellcheck');
  await until(async () => await pref('browser.enable_spellchecking'));
  const spellRow = await until(() => lf.eval(`!!document.querySelector('#spell-nl')`));
  check(!!spellRow, 'spell check offers Dutch, now it\'s a language for sites');
  if (spellRow) {
    await click('#spell-nl');
    check(await until(async () => ((await pref('spellcheck.dictionaries')) || []).includes('nl')),
          `turned on: spellcheck.dictionaries has nl (${JSON.stringify(await pref('spellcheck.dictionaries'))})`);
    const sub = await until(() => lf.eval(`document.querySelector('#spell-nl-row .row-sub')?.textContent`));
    check(/No dictionary yet/.test(sub || ''), `without the system's dictionary it says so (${sub})`);
    await click('#spell-nl');
    await until(async () => !((await pref('spellcheck.dictionaries')) || []).includes('nl'));
  }
  // Remove it.
  await lf.eval(`document.querySelector('#languages-list .language[data-code="nl"] .language-remove').click(), 1`);
  check(await until(async () => !String(await pref('intl.accept_languages')).split(',').includes('nl')),
        `removed: intl.accept_languages without nl (${await pref('intl.accept_languages')})`);
  // A word of your own.
  await lf.eval(`(() => { const i = document.querySelector('#spellcheck-word-input'); i.value = 'loaferish'; return 1; })()`);
  await click('#spellcheck-word-add');
  check(!!await until(() => lf.eval(`!!document.querySelector('#spellcheck-words .spell-word[data-word="loaferish"]')`)),
        'a word added to spell check shows in Your words');
  check((await lf.eval(`chrome.languageSettingsPrivate.getSpellcheckWords()`)).includes('loaferish'), 'and is in the dictionary');
  // What Chromium would drop without a word is said, the word kept (LOAF-289).
  const refuse = async (w) => {
    await lf.eval(`(() => { const i = document.querySelector('#spellcheck-word-input'); i.value = ${JSON.stringify(w)}; return 1; })()`);
    await click('#spellcheck-word-add');
    return lf.eval(`(() => { const h = document.querySelector('#spellcheck-word-hint');
        return {hint: h.hidden ? '' : h.textContent, kept: document.querySelector('#spellcheck-word-input').value}; })()`);
  };
  const dup = await refuse('loaferish');
  check(/Already/.test(dup.hint) && dup.kept === 'loaferish', `a word already there is said so, and left in the field (${JSON.stringify(dup)})`);
  const long = await refuse('é'.repeat(50));
  check(/Too long/.test(long.hint) && long.kept.length === 50, `a word over 99 bytes (50 accented letters) is refused, not dropped silently (${long.hint})`);
  check(!(await lf.eval(`chrome.languageSettingsPrivate.getSpellcheckWords()`)).includes('é'.repeat(50)), 'and not added');
  await lf.eval(`(() => { const i = document.querySelector('#spellcheck-word-input'); i.value = ''; i.dispatchEvent(new Event('input')); return 1; })()`);
  // Added elsewhere -- the page's right-click Add to dictionary -- it shows.
  await lf.eval(`chrome.languageSettingsPrivate.addSpellcheckWord('loafery'), 1`);
  check(!!await until(() => lf.eval(`!!document.querySelector('#spellcheck-words .spell-word[data-word="loafery"]')`)),
        'a word added from elsewhere shows up in the list');
  await lf.eval(`chrome.languageSettingsPrivate.removeSpellcheckWord('loafery'), 1`);
  await lf.eval(`document.querySelector('#spellcheck-words .spell-word[data-word="loaferish"] button').click(), 1`);
  check(!!await until(async () => !(await lf.eval(`chrome.languageSettingsPrivate.getSpellcheckWords()`)).includes('loaferish')),
        'and removed again');

  // Text and zoom.
  await go('look');
  const size = await pref('webkit.webprefs.default_font_size');
  await click('#font-size button[data-value="20"]');
  check(await until(async () => (await pref('webkit.webprefs.default_font_size')) === 20 &&
                                (await pref('webkit.webprefs.default_fixed_font_size')) === 17),
        'Text size Large: 20 px, fixed-width 17');
  const textT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/text`, {method: 'PUT'})).json();
  const textPage = await attach(await until(async () => (await targets()).find(t => t.id === textT.id && t.url === `${SITE}/text`)));
  const px = await until(() => textPage.eval(`document.readyState === 'complete' && getComputedStyle(document.body).fontSize`));
  check(px === '20px', `a page's text is 20 px (${px})`);
  textPage.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${textT.id}`);
  await click(`#font-size button[data-value="${size}"]`);
  await until(async () => (await pref('webkit.webprefs.default_font_size')) === size);
  await lf.eval(`(() => { const s = document.querySelector('#page-zoom'); s.value = '1.25'; s.dispatchEvent(new Event('change')); return 1; })()`);
  check(await until(async () => (await lf.eval(`chrome.settingsPrivate.getDefaultZoom()`)) === 1.25), 'Page zoom 125%: the default zoom follows');
  await lf.eval(`(() => { const s = document.querySelector('#page-zoom'); s.value = '1'; s.dispatchEvent(new Event('change')); return 1; })()`);
  await until(async () => (await lf.eval(`chrome.settingsPrivate.getDefaultZoom()`)) === 1);
  const fonts = await until(() => lf.eval(`document.querySelector('#font-sansserif').options.length`));
  check(fonts > 1, `the font pickers list the system's fonts (${fonts})`);
}

console.log('>> 16. the colour of a new window, from Settings (LOAF-276)');
{
  await lf.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="look"]:not([hidden])')`));
  await sleep(700);
  const swatchBg = () => lf.eval(`getComputedStyle(document.querySelector('#breakout-swatch')).backgroundImage + ' ' + getComputedStyle(document.querySelector('#breakout-swatch')).backgroundColor`);
  const before = await swatchBg();
  await lf.eval(`document.querySelector('#breakout-look-row').click(), 1`);
  check(!!await until(() => lf.eval(`!!document.querySelector('#window-look-dialog')`)), 'clicking the colour opens the editor');
  const drawn = await until(() => lf.eval(`(() => { const c = document.querySelector('#window-look-field canvas');
      if (!c || !c.width) return false; const p = c.getContext('2d').getImageData(Math.floor(c.width * .33), 2, 1, 1).data;
      return p[1] > 150 && p[0] < 150; })()`));
  check(!!drawn, 'with the colour field drawn (green a third of the way across)');
  // Cancel: nothing changes.
  await lf.eval(`document.querySelector('#window-look-swatches .wl-swatch[data-color="#e06c75"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-cancel').click(), 1`);
  await sleep(600);
  check(!await lf.eval(`!!document.querySelector('#window-look-dialog')`) && (await swatchBg()) === before,
        'Cancel: closed, the colour as it was');
  // A preset, a gradient, light text: saved.
  await lf.eval(`document.querySelector('#breakout-look-row').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('#window-look-dialog')`));
  // The readability hint coming and going doesn't move the popup.
  const height = () => lf.eval(`document.querySelector('#window-look-dialog .dialog').offsetHeight`);
  const hintShown = () => lf.eval(`!document.querySelector('#window-look-hint').hidden`);
  const h0 = await height();
  await lf.eval(`document.querySelector('#window-look-next').click(), document.querySelector('#window-look-next').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-swatches .wl-swatch[data-color="#d7dee8"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-fill button[data-fill="gradient"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-text button[data-mode="light"]').click(), 1`);
  const shown = await hintShown(), h1 = await height();
  check(shown && h1 === h0, `light text on a pale gradient warns, and the popup keeps its height (${h0} -> ${h1}px, warning ${shown})`);
  await lf.eval(`document.querySelector('#window-look-text button[data-mode="auto"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-fill button[data-fill="solid"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-next').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-swatches .wl-swatch[data-color="#e06c75"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-fill button[data-fill="gradient"]').click(), 1`);
  const preview = await lf.eval(`getComputedStyle(document.querySelector('#window-look-preview')).backgroundImage`);
  check(/linear-gradient/.test(preview) && /224, 108, 117/.test(preview), `the preview shows the gradient from the preset (${preview.slice(0, 70)})`);
  await lf.eval(`document.querySelector('#window-look-text button[data-mode="light"]').click(), 1`);
  await lf.eval(`document.querySelector('#window-look-save').click(), 1`);
  const after = await until(async () => { const b = await swatchBg(); return b !== before && /linear-gradient/.test(b) && /224, 108, 117/.test(b) ? b : null; });
  check(!!after, `Save: the new window's colour is the gradient (${(after || await swatchBg()).slice(0, 70)})`);
}

console.log('>> 17. Site settings: categories, defaults, allowed and blocked (LOAF-271)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  await lf.eval(`document.querySelector('.group[data-group="site-settings"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="site-settings"]:not([hidden])')`));
  const cats = await until(async () => { const c = await lf.eval(`[...document.querySelectorAll('#site-categories .site-cat')].map(r => r.dataset.type)`); return c.length ? c : null; });
  check(!!cats && cats.length === 10 && cats.includes('notifications') && cats.includes('popups'),
        `the main categories (${cats})`);
  const popupsSub = await until(() => lf.eval(`document.querySelector('#site-cat-popups .row-sub').textContent === 'Blocked' && 'Blocked'`));
  check(!!popupsSub, 'each with its default: pop-ups blocked');
  // A page that opens a pop-up by itself, without a click.
  const popupOpens = async () => {
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/opener-${Date.now()}`, {method: 'PUT'})).json();
    const pg = await attach(await until(async () => (await targets()).find(x => x.id === t.id && x.url.startsWith(SITE))));
    await until(() => pg.eval(`document.readyState === 'complete'`));
    const opened = await pg.eval(`(() => { const w = window.open('about:blank', '_blank', 'popup'); const ok = !!w; if (w) w.close(); return ok; })()`);
    pg.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
    return opened;
  };
  check((await popupOpens()) === false, 'a page\'s pop-up without a click is blocked');
  // Pop-ups: allow the test site.
  await click('#site-cat-popups');
  await until(() => lf.eval(`!!document.querySelector('#site-category-view:not([hidden]) #site-default')`));
  await lf.eval(`(() => { const i = document.querySelector('#site-add-input'); i.value = 'not a site at all'; return 1; })()`);
  await click('#site-add-allow');
  check(!!await until(() => lf.eval(`!document.querySelector('#site-add-error').hidden`)), 'an address that isn\'t a site is refused');
  await lf.eval(`(() => { const i = document.querySelector('#site-add-input'); i.value = '127.0.0.1'; return 1; })()`);
  await click('#site-add-allow');
  const allowedRow = await until(() => lf.eval(`[...document.querySelectorAll('#site-allowed .site-exception')].map(r => r.dataset.origin).join(',')`));
  check(/127\.0\.0\.1/.test(allowedRow || ''), `added to Allowed (${allowedRow})`);
  check((await popupOpens()) === true, 'and now its pop-up opens');
  // Block it instead, then remove it.
  await lf.eval(`document.querySelector('#site-allowed .site-exception .site-flip').click(), 1`);
  const moved = await until(() => lf.eval(`[...document.querySelectorAll('#site-blocked .site-exception')].length === 1 && !document.querySelector('#site-allowed .site-exception')`));
  check(!!moved, 'Block moves it to Blocked');
  await lf.eval(`document.querySelector('#site-blocked .site-exception .site-remove').click(), 1`);
  check(!!await until(() => lf.eval(`!document.querySelector('#site-blocked .site-exception')`)), 'and Remove takes it off');
  await click('#site-back');
  // Notifications: the default to Don't allow, as a page sees it.
  await click('#site-cat-notifications');
  await until(() => lf.eval(`!!document.querySelector('#site-category-view:not([hidden]) #site-default')`));
  await click('#site-default-notifications-block');
  const notifT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/notif`, {method: 'PUT'})).json();
  const notifPage = await attach(await until(async () => (await targets()).find(x => x.id === notifT.id && x.url === `${SITE}/notif`)));
  const perm = await until(() => notifPage.eval(`document.readyState === 'complete' && Notification.permission`));
  check(perm === 'denied', `Notifications "Don't allow": a page's Notification.permission is denied (${perm})`);
  notifPage.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${notifT.id}`);
  await click('#site-default-notifications-ask');
  await sleep(500);
  await click('#site-back');
  const notifSub = await until(() => lf.eval(`document.querySelector('#site-cat-notifications .row-sub').textContent === 'Sites can ask' && 1`));
  check(!!notifSub, 'back to Sites can ask, and the list says so');
}

console.log('>> 18. Site settings: all sites, and a site\'s page (LOAF-271)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  // A site that stores something.
  const storeT = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/store`, {method: 'PUT'})).json();
  const store = await attach(await until(async () => (await targets()).find(x => x.id === storeT.id && x.url === `${SITE}/store`)));
  await until(() => store.eval(`document.readyState === 'complete'`));
  await store.eval(`document.cookie = 'loafer=1; max-age=3600'; localStorage.setItem('k', 'x'.repeat(5000)); 1`);
  store.close();
  await lf.eval(`document.querySelector('.group[data-group="site-settings"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="site-settings"]:not([hidden])')`));
  await sleep(600);
  await click('#site-all');
  const listed = await until(() => lf.eval(`[...document.querySelectorAll('#site-all-list .site-group')].map(r => r.dataset.origin).find(o => o.includes('127.0.0.1')) || ''`), 12000);
  check(!!listed, `All sites lists the site that stored something (${listed})`);
  if (listed) {
    await lf.eval(`[...document.querySelectorAll('#site-all-list .site-group')].find(r => r.dataset.origin === ${JSON.stringify(listed)}).click(), 1`);
    const usage = await until(() => lf.eval(`(() => { const t = document.querySelector('#site-usage')?.textContent || ''; return t && t !== 'Counting…' ? t : ''; })()`), 10000);
    check(!!usage && /cookie|B|KB/.test(usage), `its page shows what it stores (${usage})`);
    const permRow = await until(() => lf.eval(`!!document.querySelector('#site-perm-popups')`));
    check(!!permRow, 'and a choice per permission');
    await lf.eval(`(() => { const s = document.querySelector('#site-perm-popups'); s.value = 'allow'; s.dispatchEvent(new Event('change')); return 1; })()`);
    await sleep(500);
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/opener-site`, {method: 'PUT'})).json();
    const pg = await attach(await until(async () => (await targets()).find(x => x.id === t.id && x.url.startsWith(SITE))));
    await until(() => pg.eval(`document.readyState === 'complete'`));
    const opened = await pg.eval(`(() => { const w = window.open('about:blank', '_blank', 'popup'); const ok = !!w; if (w) w.close(); return ok; })()`);
    check(opened === true, 'pop-ups set to Allow on its page: its pop-up opens');
    pg.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
    await click('#site-reset');
    await until(() => lf.eval(`!!document.querySelector('#site-reset-dialog')`));
    await click('#site-reset-dialog-confirm');
    check(!!await until(() => lf.eval(`document.querySelector('#site-perm-popups')?.value === 'default'`)), 'Reset permissions: back to Default');
    await click('#site-clear');
    await until(() => lf.eval(`!!document.querySelector('#site-clear-dialog')`));
    await click('#site-clear-dialog-confirm');
    await sleep(1500);
    const t2 = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/after-clear`, {method: 'PUT'})).json();
    const pg2 = await attach(await until(async () => (await targets()).find(x => x.id === t2.id && x.url.startsWith(SITE))));
    await until(() => pg2.eval(`document.readyState === 'complete'`));
    const left = await pg2.eval(`document.cookie + '|' + (localStorage.getItem('k') ? 'storage' : '')`);
    check(left === '|', `Clear data: its cookie and storage are gone (${left})`);
    pg2.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${t2.id}`);
  }
}

console.log('>> 19. Site settings: third-party cookies, zoom, links, PDFs; Privacy\'s links (LOAF-271)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  // Privacy's "Site settings" row: Loafer's own group now, not Chromium's page.
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  await click('#privacy-sites');
  check(!!await until(() => lf.eval(`location.hash === '#site-settings' && !!document.querySelector('.group-page[data-group="site-settings"]:not([hidden])')`)),
        'Privacy\'s Site settings row opens the Site settings group');
  check(!(await targets()).some(t => /^chrome:\/\/settings\/content/.test(t.url || '')), 'and no Chromium settings tab');
  // Privacy > Cookies > Sites with their own rule: the third-party list.
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  await click('#cookies-exceptions');
  check(!!await until(() => lf.eval(`location.hash === '#site-settings/cookies' && !document.querySelector('#site-category-view').hidden`)),
        'Privacy\'s "Sites with their own rule" opens Third-party cookies');
  const mode = await until(() => lf.eval(`document.querySelector('#site-tpc-mode .row-sub')?.textContent || ''`));
  const modePref = await pref('profile.cookie_controls_mode');
  const modeWant = ['Allowed', 'Blocked', 'Blocked in private windows'][modePref];
  check(mode === `${modeWant}. Change it in Privacy.`, `it says what every other site gets (${mode}; the pref ${modePref})`);
  await lf.eval(`(() => { const i = document.querySelector('#site-add-input'); i.value = 'embed-host.example'; return 1; })()`);
  await click('#site-add-allow');
  const tpRow = await until(() => lf.eval(`[...document.querySelectorAll('#site-allowed .site-exception')].map(r => r.dataset.origin).join(',')`));
  check(/\[\*\.\]embed-host\.example/.test(tpRow || ''), `a site added to Allowed (${tpRow})`);
  const raw = await lf.eval(`(async () => { const m = await import('./chromium_handlers.js'); return (await m.sendWithPromise('getExceptionList', 'cookies')).map(e => e.origin + ' on ' + e.embeddingOrigin + ' ' + e.setting); })()`);
  check(Array.isArray(raw) && raw.includes('* on [*.]embed-host.example allow'),
        `as Chromium's third-party exception: any site's cookies, on it (${JSON.stringify(raw)})`);
  // Not one of Privacy's kept sites.
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await sleep(800);
  const kept = await lf.eval(`[...document.querySelectorAll('#kept-sites .kept-site')].map(r => r.dataset.pattern)`);
  check(Array.isArray(kept) && !kept.includes('*'), `and not among Privacy's kept sites (${JSON.stringify(kept)})`);
  await click('#cookies-exceptions');
  await until(() => lf.eval(`!!document.querySelector('#site-allowed .site-exception')`));
  await lf.eval(`document.querySelector('#site-allowed .site-exception .site-remove').click(), 1`);
  check(!!await until(() => lf.eval(`!document.querySelector('#site-allowed .site-exception')`)), 'Remove takes it off');
  await click('#site-back');

  // The Content card.
  const content = await until(async () => { const c = await lf.eval(`[...document.querySelectorAll('#site-content .row')].map(r => r.id)`); return c?.length ? c : null; });
  check(!!content && ['site-cat-cookies', 'site-zoom', 'site-handlers', 'site-pdf-row'].every(x => content.includes(x)),
        `Content: third-party cookies, zoom, links and PDFs (${content})`);
  // PDFs.
  const pdfBefore = await pref('plugins.always_open_pdf_externally');
  await click('#site-pdf');
  const pdfAfter = await until(async () => { const v = await pref('plugins.always_open_pdf_externally'); return v !== pdfBefore ? String(v) : null; });
  check(pdfBefore === false && pdfAfter === 'true', `"Download PDFs instead" sets Chromium's pref (${pdfBefore} -> ${pdfAfter})`);
  await click('#site-pdf');
  await until(async () => (await pref('plugins.always_open_pdf_externally')) === false);

  // Zoom: a site zoomed with Ctrl and +, listed, and removed.
  const zt = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/zoom`, {method: 'PUT'})).json();
  const zp = await attach(await until(async () => (await targets()).find(x => x.id === zt.id && x.url.startsWith(SITE))));
  await until(() => zp.eval(`document.readyState === 'complete'`));
  await br.send('Target.activateTarget', {targetId: zt.id});
  await sleep(500);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await zp.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: '=', code: 'Equal', windowsVirtualKeyCode: 187, nativeVirtualKeyCode: 187});
  }
  await sleep(800);
  const zoomed = await zp.eval(`window.devicePixelRatio`);
  await click('#site-zoom');
  const zoomRow = await until(() => lf.eval(`(() => { const r = [...document.querySelectorAll('#site-zoom-list .site-zoom-level')].find(r => r.dataset.host === '127.0.0.1'); return r ? r.querySelector('.zoom-value').textContent : ''; })()`), 8000);
  check(!!zoomRow && zoomRow !== '100%', `Zoom per site lists 127.0.0.1 at ${zoomRow} (the page's ratio ${zoomed})`);
  await lf.eval(`[...document.querySelectorAll('#site-zoom-list .site-zoom-level')].find(r => r.dataset.host === '127.0.0.1').querySelector('.zoom-remove').click(), 1`);
  check(!!await until(() => lf.eval(`!document.querySelector('#site-zoom-list .site-zoom-level[data-host="127.0.0.1"]')`)), 'and Remove takes it off');
  const ratio = await until(async () => { const r = await zp.eval(`window.devicePixelRatio`); return r === 1 ? r : null; }, 5000);
  check(ratio === 1, `the page is back at 100% (${ratio})`);
  zp.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${zt.id}`);
  await click('#site-extra-back');

  // Links: the switch, and the lists (empty in a fresh profile -- a site's
  // registerProtocolHandler needs its prompt answered, checked by hand).
  await click('#site-handlers');
  const handlers = await until(() => lf.eval(`(() => { const t = document.querySelector('#site-handlers-on'); const l = document.querySelector('#site-handlers-list'); return t && l && l.textContent ? {list: l.textContent, on: t.getAttribute('aria-checked')} : null; })()`));
  check(!!handlers && /None yet/.test(handlers.list) && handlers.on === 'true', `Email and other links: on, none yet (${JSON.stringify(handlers)})`);
  await click('#site-handlers-on');
  await sleep(500);
  await click('#site-extra-back');
  await click('#site-handlers');
  const off = await until(() => lf.eval(`(() => { const t = document.querySelector('#site-handlers-on'); const v = t.getAttribute('aria-checked'); return v === 'false' ? v : null; })()`), 5000);
  check(off === 'false', 'switched off, it stays off when the page is opened again');
  await click('#site-handlers-on');
  await sleep(300);
  await click('#site-extra-back');

  // Devices: USB's page lists what sites were given (none here).
  const usb = await lf.eval(`!!document.querySelector('#site-cat-usb-devices')`);
  if (usb) {
    await click('#site-cat-usb-devices');
    const dev = await until(() => lf.eval(`document.querySelector('#site-devices')?.textContent || ''`));
    check(/None/.test(dev || ''), `USB devices: the devices sites can use (${dev})`);
    await click('#site-back');
  } else {
    check(true, 'USB devices not on this build: skipped');
  }
}

console.log('>> 20. Clear browsing data, Loafer\'s own dialog (LOAF-272)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  // A page that's in the history and keeps a cookie.
  const NAMED = `http://clear-me.test:${PAGE_PORT}`;
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${NAMED}/clear-me`, {method: 'PUT'})).json();
  const pg = await attach(await until(async () => (await targets()).find(x => x.id === t.id && x.url.startsWith(NAMED))));
  await until(() => pg.eval(`document.readyState === 'complete'`));
  await pg.eval(`document.cookie = 'cbd=1; max-age=3600'; 1`);
  const cookie = () => pg.eval(`document.cookie`);
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  await click('#privacy-clear');
  check(!!await until(() => lf.eval(`!!document.querySelector('#cbd-dialog')`)), 'Clear browsing data opens Loafer\'s dialog, in the window');
  check(!(await targets()).some(x => /^chrome:\/\/settings\/clearBrowserData/.test(x.url || '')), 'not Chromium\'s page');
  const kinds = await lf.eval(`[...document.querySelectorAll('#cbd-list .cbd-item')].map(i => i.dataset.pref.split('.').pop())`);
  check(JSON.stringify(kinds) === '["browsing_history","download_history","cookies","cache","form_data","site_settings"]',
        `six kinds to clear, no passwords (${kinds})`);
  // The page just visited is in the last hour's history: counted.
  await lf.eval(`(() => { const s = document.querySelector('#cbd-period'); s.value = '0'; s.dispatchEvent(new Event('change')); return 1; })()`);
  const historyCount = await until(async () => { const v = await lf.eval(`document.querySelector('#cbd-count-browsing_history').textContent`);
                                                 return v && v !== 'None' ? v : null; }, 10000);
  check(!!historyCount, `each with Chromium's count: the last hour's history "${historyCount}"`);
  // History alone, for the last hour.
  await lf.eval(`(() => { const s = document.querySelector('#cbd-period'); s.value = '0'; s.dispatchEvent(new Event('change')); return 1; })()`);
  await lf.eval(`[...document.querySelectorAll('#cbd-list .cbd-item')].forEach(i => {
      const c = i.querySelector('input'); const want = i.dataset.pref.endsWith('browsing_history');
      if (c.checked !== want) { c.checked = want; c.dispatchEvent(new Event('change')); } }), 1`);
  await sleep(400);
  check((await pref('browser.clear_data.time_period')) === 0 && (await pref('browser.clear_data.cookies')) === false &&
        (await pref('browser.clear_data.browsing_history')) === true, 'the range and the ticks are Chromium\'s prefs, so remembered');
  await click('#cbd-clear');
  check(!!await until(() => lf.eval(`document.querySelector('#cbd-status')?.textContent === 'Cleared.' && document.querySelector('#cbd-clear').textContent === 'Done'`), 15000),
        'Clear: "Cleared.", and the button is Done');
  const after = await until(async () => { const v = await lf.eval(`document.querySelector('#cbd-count-browsing_history').textContent`);
                                           return v === 'None' ? v : null; }, 8000);
  check(!!after, `the history is gone: "${historyCount}" -> "${after}"`);
  check(/cbd=1/.test(await cookie()), 'cookies weren\'t ticked: the page keeps its cookie');
  await click('#cbd-clear');
  check(!!await until(() => lf.eval(`!document.querySelector('#cbd-dialog')`)), 'Done closes it');
  // Then cookies: gone for real.
  await click('#privacy-clear');
  await until(() => lf.eval(`!!document.querySelector('#cbd-dialog #cbd-list')`));
  await sleep(500);
  const ticked = await lf.eval(`[...document.querySelectorAll('#cbd-list .cbd-item')].filter(i => i.querySelector('input').checked).map(i => i.dataset.pref.split('.').pop())`);
  check(JSON.stringify(ticked) === '["browsing_history"]', `reopened, the last choice is back (${ticked})`);
  await lf.eval(`(() => { const i = [...document.querySelectorAll('#cbd-list .cbd-item')].find(i => i.dataset.pref.endsWith('cookies')).querySelector('input');
      i.checked = true; i.dispatchEvent(new Event('change')); return 1; })()`);
  await click('#cbd-clear');
  await until(() => lf.eval(`document.querySelector('#cbd-status')?.textContent === 'Cleared.'`), 15000);
  await pg.send('Page.reload'); await sleep(800);
  await until(() => pg.eval(`document.readyState === 'complete'`));
  check(!/cbd=1/.test(await cookie() || ''), `with cookies ticked, the page's cookie is gone (${JSON.stringify(await cookie())})`);
  await click('#cbd-clear');
  // Put Chromium's defaults back for the sections after.
  for (const [k, v] of [['browser.clear_data.cookies', true], ['browser.clear_data.cache', true], ['browser.clear_data.download_history', true]]) {
    await lf.eval(`chrome.settingsPrivate.setPref(${JSON.stringify(k)}, ${v}).then(() => 1)`);
  }
  pg.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
}

console.log('>> 21. Search engines and site searches, two lists (LOAF-272)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const type = (sel, v) => lf.eval(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)};
      i.dispatchEvent(new Event('input')); return 1; })()`);
  await lf.eval(`document.querySelector('.group[data-group="search"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="search"]:not([hidden])')`));
  const sitesNow = await until(async () => { const k = await lf.eval(`[...document.querySelectorAll('#search-sites .site-search')].map(r => r.dataset.keyword)`);
                                             return k?.length ? k : null; }, 10000);
  const engineKeys = await lf.eval(`[...document.querySelectorAll('#search-engines .radio-row')].map(r => r.dataset.keyword)`);
  check(!!sitesNow && ['w', 'gh', 'yt', 'npm'].every(k => sitesNow.includes(k)), `Loafer's site searches are their own list (${sitesNow})`);
  check(!!engineKeys?.length && !engineKeys.some(k => (sitesNow || []).includes(k)),
        `and none of them among the engines to choose from (${engineKeys})`);
  // A site search of one's own, by its letters, really searching -- letters
  // nothing has: Loafer ships tw, aw and more.
  await click('#search-add-site');
  await until(() => lf.eval(`!!document.querySelector('#se-dialog')`));
  await type('#se-name', 'Test Wiki');
  await type('#se-keyword', 'w');
  await type('#se-url', `http://clear-me.test:${PAGE_PORT}/wiki?q=%s`);
  const taken = await until(() => lf.eval(`document.querySelector('#se-keyword').closest('.se-field').classList.contains('invalid') &&
      document.querySelector('#se-save').disabled`), 5000);
  check(!!taken, 'letters already taken (w) are turned down, and Add waits');
  await type('#se-keyword', 'zzw');
  check(!!await until(() => lf.eval(`!document.querySelector('#se-save').disabled`), 5000), 'free letters: Add is ready');
  await click('#se-save');
  check(!!await until(() => lf.eval(`!!document.querySelector('#search-sites .site-search[data-keyword="zzw"]')`), 8000),
        'the new site search is in the list');
  const listed = await lf.eval(`[...document.querySelectorAll('#search-engines .radio-row')].some(r => r.dataset.keyword === 'zzw')`);
  check(listed === false, 'not among the engines');
  // The command bar: its letters, Tab, words, Enter -- opened from the
  // URL chip of whichever window's sidebar opens it (sections before left
  // a second window).
  let cb = null;
  for (const sbT of (await targets()).filter(x => (x.url || '').startsWith('chrome://loafer-sidebar'))) {
    const sb = await attach(sbT);
    await sb.eval(`document.querySelector('#urlopen')?.click(), 1`);
    sb.close();
    cb = await until(async () => {
      for (const t of (await targets()).filter(x => (x.url || '').startsWith('chrome://loafer-commandbar'))) {
        const c = await attach(t);
        if (await c.eval(`document.visibilityState === 'visible'`)) return c;
        c.close();
      }
      return null;
    }, 3000);
    if (cb) break;
  }
  let searched = null, stage = cb ? 'bar open' : 'no bar shown';
  if (cb) {
    // As verify-commandbar drives it: the field's value, its input event,
    // and keydown events on it.
    await until(() => cb.eval(`!!document.getElementById('input') && document.visibilityState === 'visible'`), 5000);
    await sleep(700);  // the page is reused: its site list reloads as it opens
    const key = k => cb.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: '${k}', bubbles: true, cancelable: true})), 1`);
    const typeBar = text => cb.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
        i.setSelectionRange(i.value.length, i.value.length); i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await typeBar('zzw');
    if (await until(() => cb.eval(`[...document.querySelectorAll('#results .match .main')].some(m => m.textContent === 'Test Wiki')`), 5000)) stage = 'offered';
    else stage += `, offered: ${await cb.eval(`[...document.querySelectorAll('#results .match')].map(m => m.textContent).join(' | ')`)}`;
    await key('Tab');
    if (await until(() => cb.eval(`!document.getElementById('pill').hidden`), 5000)) stage = 'pill';
    await typeBar('loafer');
    await key('Enter');
    searched = await until(async () => (await targets()).find(x => (x.url || '').startsWith(`http://clear-me.test:${PAGE_PORT}/wiki?q=loafer`)), 8000);
    if (!searched) stage += `, pages: ${(await targets()).filter(x => x.type === 'page').map(x => x.url).join(' ')}`;
    cb.close();
  }
  check(!!searched, `typing its letters, Tab and words in the command bar searches that site (${searched?.url || stage})`);
  if (searched) await fetch(`http://127.0.0.1:${PORT}/json/close/${searched.id}`);
  // Edit its letters; switch it off; remove it.
  await lf.eval(`document.querySelector('#search-sites .site-search[data-keyword="zzw"] .search-edit').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('#se-dialog')`));
  await type('#se-keyword', 'zzx');
  await until(() => lf.eval(`!document.querySelector('#se-save').disabled`), 5000);
  await click('#se-save');
  check(!!await until(() => lf.eval(`!!document.querySelector('#search-sites .site-search[data-keyword="zzx"]')`), 8000), 'edited: its letters are now zzx');
  await lf.eval(`document.querySelector('#search-sites .site-search[data-keyword="zzx"] .site-search-toggle')?.click(), 1`);
  check(!!await until(() => lf.eval(`document.querySelector('#search-sites .site-search[data-keyword="zzx"]')?.classList.contains('off')`), 8000),
        'switched off, it stays listed, dimmed');
  await lf.eval(`document.querySelector('#search-sites .site-search[data-keyword="zzx"] .search-remove').click(), 1`);
  check(!!await until(() => lf.eval(`!document.querySelector('#search-sites .site-search[data-keyword="zzx"]')`), 8000), 'removed');
  // A search engine of one's own, used to search the web.
  const before = await lf.eval(`[...document.querySelectorAll('#search-engines .radio-row')].find(r => r.querySelector('.radio.on'))?.dataset.keyword`);
  await click('#search-add-engine');
  await until(() => lf.eval(`!!document.querySelector('#se-dialog #se-make-default')`));
  await type('#se-name', 'My Search');
  await type('#se-keyword', 'zzm');
  await type('#se-url', `http://clear-me.test:${PAGE_PORT}/find?q=%s`);
  await until(() => lf.eval(`!document.querySelector('#se-save').disabled`), 5000);
  await click('#se-save');
  const mine = await until(() => lf.eval(`[...document.querySelectorAll('#search-engines .radio-row')].find(r => r.dataset.keyword === 'zzm')?.querySelector('.radio.on') ? 1 : 0`), 8000);
  check(!!mine, 'a search engine of one\'s own is added among the engines, and made the default');
  // Back as it was.
  await lf.eval(`[...document.querySelectorAll('#search-engines .radio-row')].find(r => r.dataset.keyword === ${JSON.stringify(before)})?.click(), 1`);
  await until(() => lf.eval(`!![...document.querySelectorAll('#search-engines .radio-row')].find(r => r.dataset.keyword === 'zzm' && !r.querySelector('.radio.on'))`), 5000);
  // No longer the default, a custom engine is a site search now.
  await until(() => lf.eval(`!!document.querySelector('#search-sites .site-search[data-keyword="zzm"] .search-remove')`), 5000);
  await lf.eval(`document.querySelector('#search-sites .site-search[data-keyword="zzm"] .search-remove')?.click(), 1`);
  check(!!await until(() => lf.eval(`!document.querySelector('[data-keyword="zzm"]')`), 8000), 'and removed again, the default as it was');
}

console.log('>> 22. Autofill: addresses, and the way to the passwords (LOAF-272)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const type = (sel, v) => lf.eval(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)};
      i.dispatchEvent(new Event('input')); return 1; })()`);
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const KEEP = ['NAME_FULL', 'ADDRESS_HOME_STREET_ADDRESS', 'ADDRESS_HOME_CITY', 'ADDRESS_HOME_ZIP', 'ADDRESS_HOME_COUNTRY', 'EMAIL_ADDRESS'];
  const saved = () => lf.eval(`chrome.autofillPrivate.getAddressList().then(l => l.map(a => Object.fromEntries(a.fields.filter(f => ${JSON.stringify(KEEP)}.includes(f.type)).map(f => [f.type, f.value]))))`);
  await lf.eval(`document.querySelector('.group[data-group="autofill"]').click(), 1`);
  check(!!await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="autofill"]:not([hidden])')`)), 'Autofill is a group of its own');
  check(!!await until(() => lf.eval(`!!document.querySelector('#autofill-addresses-none')`), 8000), 'no addresses yet, and it says so');
  // Off to start, as ungoogled has it; off, Chromium saves no address, so
  // Add waits. The switch is Chromium's pref.
  const startOff = await until(async () => (await pref('autofill.profile_enabled')) === false &&
      await lf.eval(`document.querySelector('#autofill-addresses-on').getAttribute('aria-checked') === 'false' &&
          document.querySelector('#autofill-add-address').disabled && /^Off/.test(document.querySelector('#autofill-addresses-none').textContent)`), 5000);
  check(!!startOff, 'off to start, Add an address waiting and the list saying why');
  await click('#autofill-addresses-on');
  const on = await until(async () => (await pref('autofill.profile_enabled')) === true &&
      await lf.eval(`!document.querySelector('#autofill-add-address').disabled`), 5000);
  check(!!on, 'switched on: autofill.profile_enabled, and Add is ready');
  // Added, with the fields a US address has.
  await click('#autofill-add-address');
  await until(() => lf.eval(`!!document.querySelector('#address-dialog')`));
  await lf.eval(`(() => { const s = document.querySelector('#address-country'); s.value = 'US'; s.dispatchEvent(new Event('change')); return 1; })()`);
  const fieldsShown = await until(() => lf.eval(`document.querySelector('#address-address_home_city') && document.querySelector('#address-address_home_zip') &&
      document.querySelector('#address-name_full') ? [...document.querySelectorAll('#address-dialog input')].map(i => i.id.slice(8)) : null`), 8000);
  check(!!fieldsShown, `the dialog has the country's fields, a phone and an email (${fieldsShown})`);
  // Its country list is the page's own, in the window's colours, not the
  // white system popup (LOAF-293).
  const selectLook = await lf.eval(`(() => { const s = document.querySelector('#address-country');
      const o = s.querySelector('option:checked'), cs = getComputedStyle(o);
      return {appearance: getComputedStyle(s).appearance, color: cs.color, bg: cs.backgroundColor,
              text: getComputedStyle(document.body).color}; })()`);
  check(selectLook?.appearance === 'base-select' && selectLook.color === selectLook.text && selectLook.bg !== 'rgb(255, 255, 255)',
        `the country list is a base-select in the window's colours (${JSON.stringify(selectLook)})`);
  await type('#address-name_full', 'Ada Loafer');
  await type('#address-address_home_street_address', '1 Main St');
  await type('#address-address_home_city', 'Springfield');
  await type('#address-address_home_zip', '62701');
  await type('#address-email_address', 'ada@example.test');
  await click('#address-save');
  const listed = await until(() => lf.eval(`[...document.querySelectorAll('#autofill-addresses .address')].map(r => r.textContent).find(t => t.includes('Ada Loafer'))`), 8000);
  check(!!listed, `saved, it's listed (${listed})`);
  // Its second line without Chromium's leading ", " (LOAF-293).
  const addrSub = await lf.eval(`[...document.querySelectorAll('#autofill-addresses .address')].find(r => r.textContent.includes('Ada Loafer'))?.querySelector('.row-sub')?.textContent`);
  check(!!addrSub && !/^[\s,]/.test(addrSub) && addrSub.includes('1 Main St'), `its second line starts with the street, no comma (${JSON.stringify(addrSub)})`);
  let a = (await saved())[0] || {};
  check(a.NAME_FULL === 'Ada Loafer' && a.ADDRESS_HOME_CITY === 'Springfield' && a.ADDRESS_HOME_COUNTRY === 'US' && a.EMAIL_ADDRESS === 'ada@example.test',
        `and saved in Chromium's autofill as typed (${JSON.stringify(a)})`);
  // Edited: the dialog opens on what was saved.
  await click('#autofill-addresses .address .address-edit');
  await until(() => lf.eval(`document.querySelector('#address-address_home_city')?.value === 'Springfield'`), 8000);
  check(await lf.eval(`document.querySelector('#address-name_full').value`) === 'Ada Loafer', 'Edit opens it with its fields filled in');
  await type('#address-address_home_city', 'Shelbyville');
  await click('#address-save');
  a = await until(async () => { const x = (await saved())[0]; return x?.ADDRESS_HOME_CITY === 'Shelbyville' && x; }, 8000) || {};
  check(a.ADDRESS_HOME_CITY === 'Shelbyville' && (await saved()).length === 1, `edited in place, not added again (${JSON.stringify(a)})`);
  // Removed, after asking.
  await click('#autofill-addresses .address .address-remove');
  await until(() => lf.eval(`!!document.querySelector('#address-remove-dialog')`));
  await click('#address-remove-dialog-confirm');
  check(!!await until(async () => (await saved()).length === 0 && await lf.eval(`!!document.querySelector('#autofill-addresses-none')`), 8000),
        'removed after asking, and the list says none again');
  await click('#autofill-addresses-on');
  check(!!await until(async () => (await pref('autofill.profile_enabled')) === false, 5000), 'switched off again');
  // Passwords: Chromium's Password Manager, in the main window.
  await click('#autofill-passwords');
  const pm = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://password-manager')), 8000);
  check(!!pm, `Passwords opens the Password Manager (${pm?.url})`);
  if (pm) await fetch(`http://127.0.0.1:${PORT}/json/close/${pm.id}`);
}

console.log('>> 23. Import from another browser: a bookmarks file (LOAF-272)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  await lf.eval(`document.querySelector('.group[data-group="data"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="data"]:not([hidden])')`));
  await click('#data-import-browser');
  check(!!await until(() => lf.eval(`!!document.querySelector('#import-dialog')`)), 'Import from another browser opens Loafer\'s dialog');
  const sources = await until(() => lf.eval(`(() => { const o = [...document.querySelectorAll('#import-source option')]; return o.length ? o.map(x => x.value) : null; })()`), 8000);
  check(!!sources && sources[sources.length - 1] === '-1', `the browsers found, then a bookmarks file (${sources})`);
  await lf.eval(`(() => { const s = document.querySelector('#import-source'); s.value = '-1'; s.dispatchEvent(new Event('change')); return 1; })()`);
  check(await lf.eval(`document.querySelector('#import-kinds').hidden && !document.querySelector('#import-hint').hidden && !document.querySelector('#import-go').disabled`),
        'a bookmarks file: nothing to tick, a line on it, Import ready');
  await click('#import-go');
  const status = await until(() => lf.eval(`(() => { const s = document.querySelector('#import-status'); return s && s.dataset.status && s.dataset.status !== 'inProgress' ? s.dataset.status + ': ' + s.textContent : null; })()`), 15000);
  check(status === 'succeeded: Imported.', `imported, and it says so (${status})`);
  check(await lf.eval(`document.querySelector('#import-go').textContent === 'Done'`), 'the button is Done');
  // The bookmark itself, in Chromium's bookmarks.
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://bookmarks/`, {method: 'PUT'})).json();
  const bm = await attach(await until(async () => (await targets()).find(x => x.id === t.id)));
  const found = await until(() => bm.eval(`chrome.bookmarks ? chrome.bookmarks.search('Loafer import check').then(r => r.map(b => b.url).join(' ')) : null`), 8000);
  check(found === 'https://imported.test/loafer', `the file's bookmark is in the bookmarks (${found})`);
  bm.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
  await click('#import-go');
  check(!!await until(() => lf.eval(`!document.querySelector('#import-dialog')`)), 'Done closes it');
}

console.log('>> 24. Privacy: certificates and the proxy (LOAF-272)');
{
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  // The proxy row opens the desktop's own settings: there, not clicked.
  check(await lf.eval(`!!document.querySelector('#privacy-proxy')`), 'a Proxy row, to the desktop\'s settings');
  await lf.eval(`document.querySelector('#privacy-certificates').click(), 1`);
  const cm = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://certificate-manager')), 8000);
  check(!!cm, `Certificates opens Chromium's certificate manager (${cm?.url})`);
  if (cm) await fetch(`http://127.0.0.1:${PORT}/json/close/${cm.id}`);
}

console.log('>> 25. a click and drag selects no text (LOAF-284)');
{
  // A group with rows and a heading, then the pointer pressed on one row's
  // label and dragged down across the page, as a person drags.
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  // Pressed on a heading's text and dragged down across the rows below.
  const box = await lf.eval(`(() => { const r = document.querySelector('.group-page[data-group="privacy"] .sub-heading').getBoundingClientRect();
      return {x: r.left + 2, y: r.top + r.height / 2}; })()`);
  const mouse = (type, x, y, buttons) => lf.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', buttons, clickCount: 1});
  const drag = async () => {
    await lf.eval(`getSelection().removeAllRanges(), 1`);
    await mouse('mouseMoved', box.x, box.y, 0);
    await mouse('mousePressed', box.x, box.y, 1);
    for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', box.x + i * 30, box.y + i * 25, 1); await sleep(20); }
    await mouse('mouseReleased', box.x + 300, box.y + 250, 0);
    await sleep(100);
    return lf.eval(`getSelection().toString()`);
  };
  // The drag really selects where selection is allowed: the bug, put back
  // for a moment...
  await lf.eval(`document.documentElement.style.userSelect = document.body.style.userSelect = 'text', 1`);
  const before = await drag();
  await lf.eval(`document.documentElement.style.userSelect = document.body.style.userSelect = '', getSelection().removeAllRanges(), 1`);
  check(before.trim().length > 0, `(the drag itself selects where text is selectable: ${JSON.stringify(before.slice(0, 40))})`);
  // ...and with the window's own style it selects nothing.
  const picked = await drag();
  check(picked === '', `dragging over the page selects nothing (${JSON.stringify(picked.slice(0, 60))})`);
  const styles = await lf.eval(`[document.querySelector('.group-page[data-group="privacy"] .row'), document.querySelector('.group-page[data-group="privacy"] .sub-heading'),
      document.querySelector('.group[data-group="privacy"]')].map(e => e ? getComputedStyle(e).userSelect : 'missing')`);
  check(styles.every(v => v === 'none'), `rows, headings and the groups aren't selectable (${styles})`);
  await lf.eval(`document.querySelector('.group[data-group="about"]').click(), 1`);
  const version = await until(() => lf.eval(`(() => { const v = document.querySelector('#about-version'); return v && v.textContent ? getComputedStyle(v).userSelect : null; })()`), 5000);
  check(version === 'text', `About's version can still be selected and copied (${version})`);
  // The search field still selects as a field does.
  const field = await lf.eval(`(() => { const i = document.querySelector('#search'); i.value = 'proxy'; i.focus(); i.select();
      const n = i.selectionEnd - i.selectionStart; i.value = ''; i.dispatchEvent(new Event('input')); i.blur(); return n; })()`);
  check(field === 5, `the search field's text still selects (${field})`);
}

console.log('>> 26. Chromium\'s ways into its settings open Loafer\'s window (LOAF-273)');
{
  const settingsTabs = async () => (await targets()).filter(t => t.type === 'page' && /^chrome:\/\/settings/.test(t.url || ''));
  for (const t of await settingsTabs()) await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
  await sleep(300);
  const escape = () => lf.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  // Ctrl+Shift+Del, on a page in the main window.
  await lf.eval(`document.querySelector('.group[data-group="look"]').click(), 1`);
  // On the page in front: a hidden tab's keys never reach the browser's
  // shortcuts.
  await fetch(`http://127.0.0.1:${PORT}/json/activate/${pt.id}`);
  await until(() => page.eval(`document.visibilityState === 'visible'`), 5000);
  await key(page, 'Delete', 'Delete', 46, 2 | 8);
  const dialog = await until(() => lf.eval(`!!document.querySelector('#cbd-dialog') &&
      !document.querySelector('.group-page[data-group="privacy"]').hidden`), 8000);
  check(!!dialog, 'Ctrl+Shift+Del opens the Settings window on Privacy, the clear-data dialog open');
  check((await settingsTabs()).length === 0, 'and no Chromium settings tab');
  check(await lf.eval(`location.hash`) === '#privacy', `the dialog isn't kept as a place to come back to (${await lf.eval('location.hash')})`);
  await escape();
  await until(() => lf.eval(`!document.querySelector('#cbd-dialog')`));
  // History's "Clear browsing data", through its handler.
  const h = await (await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://history/`, {method: 'PUT'})).json();
  const hp = await attach(await until(async () => (await targets()).find(x => x.id === h.id && /^chrome:\/\/history/.test(x.url || ''))));
  const clicked = await until(() => hp.eval(`(() => {
      const walk = r => { for (const e of r.querySelectorAll('*')) { if (e.id === 'clear-browsing-data' || /clearBrowserData/.test(e.getAttribute?.('href') || '')) return e;
                                                                    if (e.shadowRoot) { const f = walk(e.shadowRoot); if (f) return f; } } return null; };
      const link = walk(document); if (!link) return false; link.click(); return true; })()`), 8000);
  const fromHistory = clicked && await until(() => lf.eval(`!!document.querySelector('#cbd-dialog')`), 8000);
  check(!!fromHistory, `History's "Clear browsing data" opens the same dialog (link found: ${!!clicked})`);
  check((await settingsTabs()).length === 0, 'still no Chromium settings tab');
  await escape();
  hp.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${h.id}`);
  // On startup: specific pages, through Chromium's StartupPagesHandler.
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  await lf.eval(`document.querySelector('.group[data-group="startup"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="startup"]:not([hidden])')`));
  const before = await pref('session.restore_on_startup');
  await lf.eval(`[...document.querySelectorAll('#startup .radio-row')].find(r => /Specific pages/.test(r.textContent)).click(), 1`);
  const shown = await until(async () => (await pref('session.restore_on_startup')) === 4 &&
      await lf.eval(`!document.querySelector('#startup-pages').closest('[hidden]') && !!document.querySelector('#startup-pages-none')`), 5000);
  check(!!shown, '"Specific pages" sets session.restore_on_startup to 4 and shows the list, empty');
  await lf.eval(`document.querySelector('#startup-add').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('#sp-dialog')`));
  const typeUrl = v => lf.eval(`(() => { const i = document.querySelector('#sp-url'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input')); return 1; })()`);
  await typeUrl('example.test/start');
  await lf.eval(`document.querySelector('#sp-save').click(), 1`);
  const added = await until(async () => { const u = await pref('session.startup_urls'); return u?.length === 1 && u[0]; }, 8000);
  check(added === 'http://example.test/start', `a page added, fixed up as Chromium does (${added})`);
  check(!!await until(() => lf.eval(`!document.querySelector('#sp-dialog') && [...document.querySelectorAll('#startup-pages .startup-page')].some(r => r.dataset.url === 'http://example.test/start')`), 5000),
        'and listed');
  await lf.eval(`document.querySelector('#startup-pages .startup-page .startup-page-edit').click(), 1`);
  await until(() => lf.eval(`document.querySelector('#sp-url')?.value === 'http://example.test/start'`));
  await typeUrl('example.test/other');
  await lf.eval(`document.querySelector('#sp-save').click(), 1`);
  const edited = await until(async () => { const u = await pref('session.startup_urls'); return u?.[0] === 'http://example.test/other' && u.length === 1; }, 8000);
  check(!!edited, 'edited in place');
  await lf.eval(`document.querySelector('#startup-use-current').click(), 1`);
  const current = await until(async () => { const u = await pref('session.startup_urls'); return u?.some(x => x.startsWith(`http://127.0.0.1:${PAGE_PORT}`)) && u; }, 8000);
  check(!!current, `"Use the pages open now" lists the open tabs (${current?.length} pages)`);
  for (let i = 0; i < 30; i++) {
    const n = await lf.eval(`document.querySelectorAll('#startup-pages .startup-page').length`);
    if (!n) break;
    await lf.eval(`document.querySelector('#startup-pages .startup-page .startup-page-remove').click(), 1`);
    await until(async () => (await lf.eval(`document.querySelectorAll('#startup-pages .startup-page').length`)) < n, 5000);
  }
  check((await pref('session.startup_urls'))?.length === 0, 'removed, one by one');
  await lf.eval(`chrome.settingsPrivate.setPref('session.restore_on_startup', ${before}).then(() => 1)`);
}

console.log('>> 27. Autofill: payment methods, cards and IBANs (LOAF-286)');
{
  const click = sel => lf.eval(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);
  const type = (sel, v) => lf.eval(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)};
      i.dispatchEvent(new Event('input')); return 1; })()`);
  const choose = (sel, v) => lf.eval(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); s.value = ${JSON.stringify(v)};
      s.dispatchEvent(new Event('change')); return 1; })()`);
  const pref = k => lf.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => p.value)`);
  const cards = () => lf.eval(`chrome.autofillPrivate.getCreditCardList()`);
  const ibans = () => lf.eval(`chrome.autofillPrivate.getIbanList()`);
  const saveOff = () => lf.eval(`document.querySelector('#card-dialog-save').disabled`);
  await lf.eval(`document.querySelector('.group[data-group="autofill"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="autofill"]:not([hidden])')`));
  const startOff = await until(async () => (await pref('autofill.credit_card_enabled')) === false &&
      await lf.eval(`document.querySelector('#autofill-add-card').disabled && document.querySelector('#autofill-add-iban').disabled &&
          /^Off/.test(document.querySelector('#autofill-cards-none')?.textContent || '') && document.querySelector('#autofill-cvc-on-row').hidden`), 8000);
  check(!!startOff, 'off to start, as ungoogled has it: Add waits, the list says why, no security-code switch');
  await click('#autofill-cards-on');
  check(!!await until(async () => (await pref('autofill.credit_card_enabled')) === true &&
      await lf.eval(`!document.querySelector('#autofill-add-card').disabled && !document.querySelector('#autofill-cvc-on-row').hidden`), 5000),
        'switched on: autofill.credit_card_enabled, Add ready, the security-code switch shown');
  // A card: the number checked as Chromium checks it.
  await click('#autofill-add-card');
  await until(() => lf.eval(`!!document.querySelector('#card-dialog #card-number')`));
  await type('#card-number', '4111 1111 1111 1112');
  check(await saveOff() && await lf.eval(`document.querySelector('#card-number').closest('.se-field').classList.contains('invalid')`),
        'a number that fails the checksum is turned down');
  await type('#card-number', '4111 1111 1111 1111');
  const thisYear = new Date().getFullYear();
  if (new Date().getMonth() > 0) {
    await choose('#card-month', '01');
    await choose('#card-year', String(thisYear));
    check(await saveOff() && !(await lf.eval(`document.querySelector('.card-expiry-hint').hidden`)), 'an expired date is turned down');
  }
  await choose('#card-month', '12');
  await choose('#card-year', String(thisYear + 1));
  await type('#card-name', 'Ada Loafer');
  await type('#card-nickname', 'Groceries2');
  check(await saveOff(), 'a nickname with a digit is turned down');
  await type('#card-nickname', 'Groceries');
  check(!(await saveOff()), 'a good card: Save is ready');
  await click('#card-dialog-save');
  const saved = await until(async () => { const c = await cards(); return c.length === 1 && c[0]; }, 8000);
  check(!!saved && /1111$/.test(saved.cardNumber || '') && !(saved.cardNumber || '').includes('41111111') &&
        saved.expirationMonth === '12' && saved.expirationYear === String(thisYear + 1) && saved.nickname === 'Groceries',
        `saved, listed by its last four only (${JSON.stringify({n: saved?.cardNumber, m: saved?.expirationMonth, y: saved?.expirationYear, nick: saved?.nickname})})`);
  check(!!await until(() => lf.eval(`document.querySelectorAll('#autofill-cards .payment-card').length === 1`), 5000), 'and shown');
  // Edited: the dialog has the whole number; changed in place.
  await click('#autofill-cards .payment-card .card-edit');
  const fullNumber = await until(() => lf.eval(`document.querySelector('#card-dialog #card-number')?.value || null`), 8000);
  check(fullNumber === '4111111111111111', `Edit opens with the whole number (${fullNumber ? fullNumber.slice(-4) : null})`);
  await type('#card-nickname', 'Travel');
  await click('#card-dialog-save');
  const edited = await until(async () => { const c = await cards(); return c.length === 1 && c[0].nickname === 'Travel' && c[0]; }, 8000);
  check(!!edited, 'edited in place, not added twice');
  // The security-code switch is Chromium's pref.
  const cvcBefore = await pref('autofill.payment_cvc_storage');
  await click('#autofill-cvc-on');
  const cvcFlipped = await until(async () => (await pref('autofill.payment_cvc_storage')) === !cvcBefore, 5000);
  await click('#autofill-cvc-on');
  check(!!cvcFlipped && !!await until(async () => (await pref('autofill.payment_cvc_storage')) === cvcBefore, 5000),
        'Remember security codes switches autofill.payment_cvc_storage');
  // Removed, after asking.
  await click('#autofill-cards .payment-card .card-remove');
  await until(() => lf.eval(`!!document.querySelector('#card-remove-dialog')`));
  await click('#card-remove-dialog-confirm');
  check(!!await until(async () => (await cards()).length === 0, 8000), 'removed after asking');
  // An IBAN, checked by Chromium.
  await click('#autofill-add-iban');
  await until(() => lf.eval(`!!document.querySelector('#iban-dialog #iban-value')`));
  await type('#iban-value', 'DE89 3704 0044 0532 0130 01');
  await sleep(500);
  check(await lf.eval(`document.querySelector('#iban-dialog-save').disabled`), 'an IBAN with a wrong check is turned down');
  await type('#iban-value', 'DE89 3704 0044 0532 0130 00');
  check(!!await until(() => lf.eval(`!document.querySelector('#iban-dialog-save').disabled`), 5000), 'a valid IBAN: Save is ready');
  await type('#iban-nickname', 'Rent');
  await click('#iban-dialog-save');
  const iban = await until(async () => { const l = await ibans(); return l.length === 1 && l[0]; }, 8000);
  check(!!iban && iban.nickname === 'Rent' && /DE89/.test((iban.value || '').replace(/\s/g, '')), `the IBAN saved (${iban?.metadata?.summaryLabel})`);
  await click('#autofill-ibans .payment-iban .iban-remove');
  await until(() => lf.eval(`!!document.querySelector('#iban-remove-dialog')`));
  await click('#iban-remove-dialog-confirm');
  check(!!await until(async () => (await ibans()).length === 0, 8000), 'and removed after asking');
  await click('#autofill-cards-on');
  check(!!await until(async () => (await pref('autofill.credit_card_enabled')) === false, 5000), 'switched off again');
}

console.log('>> 28. Privacy: security keys (LOAF-287)');
{
  const escape = () => lf.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  await lf.eval(`document.querySelector('.group[data-group="privacy"]').click(), 1`);
  await until(() => lf.eval(`!!document.querySelector('.group-page[data-group="privacy"]:not([hidden])')`));
  const rows = await lf.eval(`[...document.querySelectorAll('#security-keys .row')].map(r => r.id)`);
  check(JSON.stringify(rows) === '["sk-pin","sk-creds","sk-bio","sk-reset"]', `a Security keys card: PIN, sign-in data, fingerprints, reset (${rows})`);
  // Each dialog waits for a touch -- no key here -- and closes its handler
  // on Escape; opened twice, as the handlers DCHECK their order.
  for (const [rowId, dialogId] of [['sk-pin', 'sk-pin-dialog'], ['sk-creds', 'sk-creds-dialog'], ['sk-bio', 'sk-bio-dialog']]) {
    for (let round = 0; round < 2; round++) {
      await lf.eval(`document.querySelector('#${rowId}').click(), 1`);
      const waits = await until(() => lf.eval(`!!document.querySelector('#${dialogId} #sk-touch')`), 5000);
      if (round === 0) check(!!waits, `${rowId}: the dialog asks to insert and touch the key`);
      await escape();
      await until(() => lf.eval(`!document.querySelector('#${dialogId}')`), 5000);
    }
  }
  check(true, 'each opened and closed twice, the handlers closed each time');
  // Reset asks first, and says what it removes.
  await lf.eval(`document.querySelector('#sk-reset').click(), 1`);
  const resetFirst = await until(() => lf.eval(`document.querySelector('#sk-reset-dialog')?.textContent || null`), 5000);
  check(/removes everything/.test(resetFirst || '') && await lf.eval(`!document.querySelector('#sk-reset-dialog #sk-touch')`),
        'Reset asks first, saying what it removes, before waiting for a key');
  await escape();
  await until(() => lf.eval(`!document.querySelector('#sk-reset-dialog')`), 5000);
}

check(thrown.length === 0, `no script errors (${thrown.slice(0, 3).join(' | ')})`);
// Quitting closes every browser window: Settings goes with the last.
await quitCleanly(child, LOG, check, 'settings', () => br.send('Browser.close'));
// After the reset (section 14): the spaces are the profile's still.
{
  let names = [];
  try {
    const p = JSON.parse(fs.readFileSync(path.join(PROFILE, 'Default', 'Preferences'), 'utf8'));
    names = (p.loafer?.spaces?.spaces || []).map(s => s.name);
  } catch {}
  check(names.includes('Home') && names.includes('Work'), `the reset kept the spaces (${names.join(', ')})`);
}
console.log(failures ? `\n${failures} settings check(s) failed` : '\nall settings checks passed');
process.exit(failures ? 1 : 0);
