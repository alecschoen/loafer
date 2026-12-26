#!/usr/bin/env node
// Loafer's interface font (LOAF-326): Open Sans by default, bundled, never
// fetched; Settings > Look and feel > Font changes it, and Loafer's pages and
// Chromium's follow. What a page is drawn in is read with DevTools'
// CSS.getPlatformFontsForNode -- the face actually used for a node's glyphs,
// not the family asked for -- so a missing @font-face or a stack that falls
// through to the system font can't pass.
//
//   - by default Open Sans: the sidebar's tab titles, the Settings window,
//     the command bar, Loafer's history page and Chromium's (chrome://history,
//     through text_defaults_md.css);
//   - Inter chosen in Settings: the sidebar, Settings and Loafer's history
//     change at once; Chromium's history page too, its colors.css fetched
//     again (it carries --loafer-ui-font);
//   - "System font": none of the bundled faces;
//   - Brogue's own font over the chosen one, natively too (LOAF-594);
//   - after a restart the choice holds;
//   - a tab title in Japanese: the Latin in the chosen face, the Japanese in
//     a system font (skipped when the system has no Japanese font).
//
// LOAF-330, the rest of the browser, in each of Open Sans, Inter and the
// system font, and Inter again after the restart:
//   - a native menu (the page's right-click menu) and dialog (an alert()):
//     the face their text is drawn in, read over UI DevTools from the
//     typeface itself (its "Loafer" group, gen-native-font.py), opened again
//     after each change, so the menus' and dialogs' kept fonts follow too;
//   - the error page (a refused connection) and DevTools' interface, with
//     getPlatformFontsForNode, following a change at once; DevTools' code
//     stays in its monospace font;
//   - and none of it exposed: a web page probing for Open Sans and Inter as
//     installed fonts -- text measured in them against generic families, and
//     a local() font face -- finds neither, while the same probe finds a
//     font the system really has.
//
//   node scripts/verify-ui-font.mjs <chrome binary> <port>
//
// Its own browser, twice; <port>+1 serves the pages, <port>+2 is UI
// DevTools', <port>+3 refuses connections.
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, UI_PORT = PORT + 2, DEAD_PORT = PORT + 3;
const SITE = `http://127.0.0.1:${PAGE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
// The names the faces are drawn under, as CSS.getPlatformFontsForNode gives
// them: Source Sans 3 is Adobe's own variable file, whose face says
// SourceSans3VF.
const BUNDLED = ['Open Sans', 'Inter', 'Atkinson Hyperlegible Next', 'Nunito', 'Source Sans 3', 'SourceSans3VF'];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-ui-font-'));
// The system's own copies of the bundled faces hidden, from fontconfig here
// and in the browser: the checks are about Loafer's copies, and a system
// that has one installed (telegram-desktop brings Open Sans) would answer
// for them. The system's configuration otherwise as it is.
const FONTS_CONF = path.join(TMP, 'fonts.conf');
fs.writeFileSync(FONTS_CONF, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <selectfont><rejectfont>
${BUNDLED.map(f => `    <pattern><patelt name="family"><string>${f}</string></patelt></pattern>`).join('\n')}
  </rejectfont></selectfont>
</fontconfig>
`);
process.env.FONTCONFIG_FILE = FONTS_CONF;
// A font the system has, for the privacy probe's control: what sans-serif is.
const SYSTEM_FONT = (() => {
  try { return execFileSync('fc-match', ['-f', '%{family[0]}', 'sans-serif'], {encoding: 'utf8'}).trim(); } catch { return ''; }
})();
const hasJapanese = (() => {
  try { return execFileSync('fc-list', [':lang=ja', 'family'], {encoding: 'utf8'}).trim().length > 0; } catch { return false; }
})();

const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(PROFILE);
// The privacy probe (LOAF-330): whether a web page can tell |name| is a font
// on this machine -- text measured in it, falling back to each generic
// family, against the generic family alone, and a local() face loading.
const PROBE = `<!doctype html><meta charset="utf-8"><title>Font probe</title><p>Font probe</p><script>
window.probe = async name => {
  const g = document.createElement('canvas').getContext('2d');
  const w = font => { g.font = font; return g.measureText('mmmmmmmmmmlli WwQ@#&ÉÅ1234').width; };
  const measured = ['monospace', 'serif', 'sans-serif'].some(b => w('40px "' + name + '", ' + b) !== w('40px ' + b));
  let local = false;
  try { await new FontFace('probe-' + Math.random(), 'local("' + name + '")').load(); local = true; } catch {}
  return {measured, local};
};
</script>`;
const server = http.createServer((req, res) => {
  if (req.url === '/probe') {
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    res.end(PROBE);
    return;
  }
  const title = decodeURIComponent(req.url.slice(1)) || 'Loafer font';
  res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
  res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><p>${title}</p>`);
}).listen(PAGE_PORT, '127.0.0.1');

const LOG = path.join(TMP, 'chrome.log');
let child = null, exited = false;
async function launch(url) {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    `--enable-ui-devtools=${UI_PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', url,
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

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
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(match, ms = 10000) {
  const t = await until(async () => (await targets()).find(match), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  return c;
}

// The faces drawing a node's text, after the page's fonts have loaded.
// |selector| is a CSS selector, or, starting "js:", an expression giving the
// element -- for text inside shadow DOM, which querySelector can't reach.
async function facesOf(c, selector) {
  await c.eval(`document.fonts.ready.then(() => 1)`);
  await c.send('DOM.enable'); await c.send('CSS.enable');
  await c.send('DOM.getDocument', {depth: -1, pierce: true});
  const expression = selector.startsWith('js:') ? selector.slice(3) : `document.querySelector(${JSON.stringify(selector)})`;
  const objectId = (await c.send('Runtime.evaluate', {expression}))?.result?.result?.objectId;
  if (!objectId) return [];
  const node = (await c.send('DOM.requestNode', {objectId})).result?.nodeId;
  if (!node) return [];
  const fonts = (await c.send('CSS.getPlatformFontsForNode', {nodeId: node})).result?.fonts || [];
  return fonts.filter(f => f.glyphCount > 0).map(f => f.familyName);
}
// The first visible element whose own text is words (not a symbol or a key
// glyph a face may rightly lack), shadow DOM included.
const WORDS = `js:(() => {
  const walk = root => {
    for (const e of root.querySelectorAll('*')) {
      if (e.shadowRoot) { const f = walk(e.shadowRoot); if (f) return f; }
      const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
      if (/[A-Za-z]{3,}/.test(own) && e.getClientRects().length) return e;
    }
    return null;
  };
  return walk(document);
})()`;
const main = faces => faces.length ? faces[0] : '(none)';

// --- native views, over UI DevTools (LOAF-330) ---------------------------------------------
// The "Loafer" group of the first view of class |cls| that |pick| takes
// ({face, family, size}: face from the typeface, family as asked for).
async function nativeFont(cls, pick = () => true) {
  const ui = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await ui.ready;
  try {
    const doc = (await ui.send('DOM.getDocument', {depth: -1})).result?.root;
    const ids = [];
    const walk = n => {
      const a = n.attributes || []; const k = a.indexOf('class');
      if (k >= 0 && a[k + 1] === cls) ids.push(n.nodeId);
      (n.children || []).forEach(walk);
    };
    if (doc) walk(doc);
    for (const id of ids) {
      const rules = (await ui.send('CSS.getMatchedStylesForNode', {nodeId: id})).result?.matchedCSSRules || [];
      const props = name => Object.fromEntries((rules.find(m =>
          (m.rule.selectorList?.selectors?.[0]?.text ?? m.rule.selectorList?.text) === name)?.rule.style.cssProperties || [])
          .map(p => [p.name, p.value]));
      const font = props('Loafer');
      if (font.face !== undefined && pick(rules.flatMap(m => m.rule.style.cssProperties))) return font;
    }
    return null;
  } finally { ui.close(); }
}
const isFace = (face, want) => want === 'system' ? !!face && !BUNDLED.includes(face) : face === want;
const named = want => want === 'system' ? 'the system font, none of the bundled' : want;
// A tab of its own on a plain page, its right-click menu and an alert(): the
// face each draws in. The tab is closed after, which takes the menu and the
// dialog with it -- a menu runs its own loop, and keys or clicks over
// DevTools go to the page, not to it.
async function checkNative(want, when) {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/Native%20views`, {method: 'PUT'})).json();
  const page = cdp(t.webSocketDebuggerUrl); await page.ready;
  await until(() => page.eval(`document.readyState === 'complete'`));
  await sleep(500);
  let menu = null;
  for (let i = 0; i < 3 && !menu; i++) {
    page.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: 300, y: 300, button: 'right', buttons: 2, clickCount: 1});
    page.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 300, y: 300, button: 'right', buttons: 0, clickCount: 1});
    menu = await until(() => nativeFont('MenuItemView'), 4000);
  }
  check(!!menu && isFace(menu.face, want),
        `${when}: the page's right-click menu (native) drawn in ${named(want)} (${menu ? `${menu.face}, asked ${menu.family} ${menu.size}px` : 'no menu'})`);
  page.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
  await until(async () => !(await targets()).some(x => x.id === t.id), 5000);

  const MESSAGE = `Loafer font dialog ${Date.now()}`;
  const t2 = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/A%20dialog`, {method: 'PUT'})).json();
  const page2 = cdp(t2.webSocketDebuggerUrl); await page2.ready;
  await until(() => page2.eval(`document.readyState === 'complete'`));
  page2.send('Runtime.evaluate', {expression: `setTimeout(() => alert(${JSON.stringify(MESSAGE)}), 0), 1`});
  const dialog = await until(() => nativeFont('Label', props => props.some(p => p.name === 'Text' && p.value === MESSAGE)), 8000);
  check(!!dialog && isFace(dialog.face, want),
        `${when}: an alert()'s dialog (native) drawn in ${named(want)} (${dialog ? `${dialog.face}, asked ${dialog.family} ${dialog.size}px` : 'no dialog'})`);
  page2.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t2.id}`);
  await until(async () => !(await targets()).some(x => x.id === t2.id), 5000);
}
// What a web page can learn: Open Sans and Inter not installed, as far as it
// can tell, while the system's own font is.
async function checkPrivacy(when) {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/probe`, {method: 'PUT'})).json();
  const page = cdp(t.webSocketDebuggerUrl); await page.ready;
  await until(() => page.eval(`typeof window.probe === 'function'`));
  for (const name of ['Open Sans', 'Inter']) {
    const r = await page.eval(`probe(${JSON.stringify(name)})`);
    check(r && !r.measured && !r.local, `${when}: a web page can't tell ${name} is installed (measured ${r?.measured}, local() ${r?.local})`);
  }
  if (SYSTEM_FONT && !BUNDLED.includes(SYSTEM_FONT)) {
    const r = await page.eval(`probe(${JSON.stringify(SYSTEM_FONT)})`);
    check(r && (r.measured || r.local), `${when}: the same probe finds ${SYSTEM_FONT}, a font the system has (measured ${r?.measured}, local() ${r?.local})`);
  }
  page.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
}
// DevTools, docked on a page of its own: the face of its interface's words.
async function openDevTools() {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/DevTools%20page`, {method: 'PUT'})).json();
  const page = cdp(t.webSocketDebuggerUrl); await page.ready;
  await until(() => page.eval(`document.readyState === 'complete'`));
  for (const type of ['rawKeyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, modifiers: 2 | 8, key: 'I', code: 'KeyI',
                                               windowsVirtualKeyCode: 73, nativeVirtualKeyCode: 73});
  }
  const dt = await until(async () => (await targets()).find(x => (x.url || '').startsWith('devtools://devtools')), 10000);
  if (!dt) return null;
  const c = cdp(dt.webSocketDebuggerUrl); await c.ready;
  await until(() => c.eval(`!!document.querySelector('.main-tabbed-pane, .tabbed-pane') || document.body.innerText.length > 0`), 10000);
  await sleep(1000);
  return c;
}
// The first element in DevTools' code -- the Elements tree's markup -- with
// words, shadow DOM included.
const DT_CODE = `js:(() => {
  const walk = root => {
    for (const e of root.querySelectorAll('*')) {
      if (e.shadowRoot) { const f = walk(e.shadowRoot); if (f) return f; }
      if (e.classList.contains('webkit-html-tag-name') && e.getClientRects().length) return e;
    }
    return null;
  };
  return walk(document);
})()`;
async function expectFaceOf(c, selector, want, what, ms = 8000) {
  const got = await until(async () => { const f = await facesOf(c, selector); return f.length && f.some(x => isFace(x, want)) && (want !== 'system' || !f.some(x => BUNDLED.includes(x))) ? f : null; }, ms);
  check(!!got, `${what}: drawn in ${named(want)} (${got ? got.join(', ') : main(await facesOf(c, selector))})`);
}
async function expectFace(c, selector, face, what, ms = 6000) {
  const got = await until(async () => { const f = await facesOf(c, selector); return f.includes(face) ? f : null; }, ms);
  check(!!got, `${what}: drawn in ${face} (${got ? got.join(', ') : main(await facesOf(c, selector))})`);
}

// --- 1: by default --------------------------------------------------------------
console.log('>> by default, Open Sans');
await launch(`${SITE}/Loafer%20font%20test`);
const sidebar = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
await until(() => sidebar.eval(`!!document.querySelector('.tab .t')`));
await expectFace(sidebar, '.tab .t', 'Open Sans', 'the sidebar\'s tab title');
await sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
const bar = await attach(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
if (bar) {
  await until(() => bar.eval(`document.visibilityState === 'visible'`));
  // Empty, it shows its "ESC" hint: words in the page's own font.
  await expectFace(bar, WORDS, 'Open Sans', 'the command bar');
  for (const type of ['rawKeyDown', 'keyUp']) {
    await bar.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  }
} else {
  check(false, 'the command bar opened');
}
const settings = await openSettingsWindow(PORT, {group: 'look'});
await expectFace(settings, '.group[data-group="look"]', 'Open Sans', 'Settings');
check(await settings.eval(`document.querySelector('#ui-font-open-sans').getAttribute('aria-checked') === 'true'`),
      'Look and feel > Font says Open Sans');
await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://loafer-history`, {method: 'PUT'});
const loaferHistory = await attach(t => (t.url || '').startsWith('chrome://loafer-history'));
await until(() => loaferHistory.eval(`document.documentElement.classList.contains('ready')`));
await expectFace(loaferHistory, WORDS, 'Open Sans', 'Loafer\'s history page');
await fetch(`http://127.0.0.1:${PORT}/json/new?chrome://history`, {method: 'PUT'});
const chromiumHistory = await attach(t => (t.url || '').startsWith('chrome://history'));
await sleep(1500);
await expectFace(chromiumHistory, WORDS, 'Open Sans', 'Chromium\'s history page (text_defaults_md.css)');
// LOAF-330: native views, the error page, DevTools; nothing for web pages.
await checkNative('Open Sans', 'by default');
await fetch(`http://127.0.0.1:${PORT}/json/new?http://127.0.0.1:${DEAD_PORT}/`, {method: 'PUT'});
const errorPage = await attach(t => (t.url || '').startsWith(`http://127.0.0.1:${DEAD_PORT}`));
await until(() => errorPage.eval(`!!document.querySelector('#main-message')`));
await expectFaceOf(errorPage, WORDS, 'Open Sans', 'the error page (a refused connection)');
const devtools = await openDevTools();
check(!!devtools, 'Ctrl+Shift+I opens DevTools');
if (devtools) {
  await expectFaceOf(devtools, WORDS, 'Open Sans', 'DevTools\' interface');
  const code = await until(async () => { const f = await facesOf(devtools, DT_CODE); return f.length ? f : null; });
  check(!!code && !code.some(x => BUNDLED.includes(x)),
        `DevTools' Elements tree stays in its monospace font (${code ? code.join(', ') : 'no tree'})`);
}
await checkPrivacy('Open Sans on');

// --- 2: Inter, chosen in Settings ----------------------------------------------------
console.log('>> Inter, chosen in Settings: every page follows');
await settings.eval(`document.querySelector('#ui-font-inter').click(), 1`);
await expectFace(settings, '.group[data-group="look"]', 'Inter', 'Settings, at once');
await expectFace(sidebar, '.tab .t', 'Inter', 'the sidebar, at once');
await expectFace(loaferHistory, WORDS, 'Inter', 'Loafer\'s history page, at once');
await expectFace(chromiumHistory, WORDS, 'Inter', 'Chromium\'s history page, its colors.css fetched again', 8000);
await expectFaceOf(errorPage, WORDS, 'Inter', 'the error page, at once');
if (devtools) await expectFaceOf(devtools, WORDS, 'Inter', 'DevTools\' interface, its colors.css fetched again');
await checkNative('Inter', 'Inter chosen');
await checkPrivacy('Inter on');
if (bar) {
  // The command bar takes it with the sidebar's look.
  await sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
  await until(() => bar.eval(`document.visibilityState === 'visible'`));
  await expectFace(bar, WORDS, 'Inter', 'the command bar, opened again');
  for (const type of ['rawKeyDown', 'keyUp']) {
    await bar.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  }
}

// --- 3: the system font --------------------------------------------------------------
console.log('>> the system font');
await settings.eval(`document.querySelector('#ui-font-system').click(), 1`);
const sys = await until(async () => { const f = await facesOf(sidebar, '.tab .t'); return f.length && !f.some(x => BUNDLED.includes(x)) ? f : null; });
check(!!sys, `the sidebar in the system's own font, none of the bundled ones (${sys ? sys.join(', ') : main(await facesOf(sidebar, '.tab .t'))})`);
await expectFaceOf(errorPage, WORDS, 'system', 'the error page, at once');
if (devtools) await expectFaceOf(devtools, WORDS, 'system', 'DevTools\' interface');
await checkNative('system', 'the system font');
await settings.eval(`document.querySelector('#ui-font-inter').click(), 1`);
await expectFace(sidebar, '.tab .t', 'Inter', 'back to Inter');

// --- 3b: a theme's own font (LOAF-594) -----------------------------------------------
console.log('>> Brogue for everywhere: its font over the chosen one');
await settings.eval(`document.querySelector('#theme-terminal').click(), 1`);
await expectFace(sidebar, '.tab .t', 'JetBrains Mono', 'the sidebar');
await expectFace(settings, '.group[data-group="look"]', 'JetBrains Mono', 'Settings');
await expectFace(chromiumHistory, WORDS, 'JetBrains Mono', 'Chromium\'s history page', 8000);
await expectFaceOf(errorPage, WORDS, 'JetBrains Mono', 'the error page');
await checkNative('JetBrains Mono', 'in Brogue');
await settings.eval(`document.querySelector('#theme-loafer').click(), 1`);
await expectFace(sidebar, '.tab .t', 'Inter', 'back in Loafer\'s look, in Inter');

// --- 4: a character the face hasn't got ---------------------------------------------------
if (hasJapanese) {
  console.log('>> a title in Japanese');
  await fetch(`http://127.0.0.1:${PORT}/json/new?${SITE}/${encodeURIComponent('Loafer 日本語のページ')}`, {method: 'PUT'});
  await until(() => sidebar.eval(`[...document.querySelectorAll('.tab .t')].some(t => t.textContent.includes('日本語'))`));
  await sidebar.eval(`[...document.querySelectorAll('.tab .t')].find(t => t.textContent.includes('日本語')).setAttribute('data-font-probe', '1'), 1`);
  const f = await facesOf(sidebar, '[data-font-probe]');
  check(f.includes('Inter') && f.some(x => !BUNDLED.includes(x)),
        `the Latin in Inter, the Japanese in a system font (${f.join(', ')})`);
} else {
  console.log('  skip a title in Japanese: the system has no Japanese font');
}

sidebar.close(); settings.close(); loaferHistory.close(); chromiumHistory.close(); bar?.close();
errorPage.close(); devtools?.close();
const br1 = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br1.ready;
await quitCleanly(child, LOG, check, 'ui font', () => br1.send('Browser.close'));

// --- 5: after a restart ------------------------------------------------------------------
console.log('>> after a restart');
await launch(`${SITE}/After%20a%20restart`);
const sidebar2 = await attach(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
await until(() => sidebar2.eval(`!!document.querySelector('.tab .t')`));
await expectFace(sidebar2, '.tab .t', 'Inter', 'the sidebar still in Inter');
await checkNative('Inter', 'after a restart');
sidebar2.close();
const br2 = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await br2.ready;
await quitCleanly(child, LOG, check, 'ui font, after a restart', () => br2.send('Browser.close'));

server.close();
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} ui font check(s) failed` : '\nall ui font checks passed');
process.exit(failures ? 1 : 0);
