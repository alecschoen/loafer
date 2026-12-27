#!/usr/bin/env node
// Links for other apps, opened by a page (LOAF-550): Loafer asks, hands the
// link to the app, and leaves no empty window or tab behind.
//
// On KDE, as Loafer sees it from the environment, with stand-ins for the
// programs that open links, first on the PATH: each only writes down what it
// was given, so nothing on this machine opens. (KDE's own opener, xdg-open's
// on KDE, puts http:// before a link whose first part is no host name, and
// the default browser gets it back; such a link goes through gio.)
//
//   - a link like Certum's, app://a=b;c, from window.open with a size (a
//     popup), window.open without, target=_blank, and a plain link: the
//     question, and once allowed, gio gets the link as it was;
//   - the popup and the tab are gone then, and gone too when it's refused;
//   - an ordinary app link, app://host/path, still goes to xdg-open, and
//     mailto: to xdg-email;
//   - a popup that shows a page, and opens such a link from there, stays.
//
//   node scripts/verify-app-links.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and <port>+1 (UI DevTools). Its own browser and
// profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, UI_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-app-links-'));
const OPENED = path.join(TMP, 'opened.txt'), STANDINS = path.join(TMP, 'bin'), LOG = path.join(TMP, 'chrome.log');
fs.mkdirSync(STANDINS);
for (const n of ['xdg-open', 'xdg-email', 'kde-open', 'kde-open5', 'gio']) {
  fs.writeFileSync(path.join(STANDINS, n), `#!/bin/sh\necho "${n} $*" >> '${OPENED}'\n`, {mode: 0o755});
}
// Loafer asks these who opens such a link, for the question.
fs.writeFileSync(path.join(STANDINS, 'xdg-mime'), '#!/bin/sh\necho testapp.desktop\n', {mode: 0o755});
fs.writeFileSync(path.join(STANDINS, 'xdg-settings'), '#!/bin/sh\necho no\n', {mode: 0o755});
const opened = () => { try { return fs.readFileSync(OPENED, 'utf8').trim(); } catch { return ''; } };

const ODD = 'loafertestapp://protocol=koala;task=QUJD;content%3D%7B%22command%22%3A%22x%22%7D';
const PLAIN = 'loafertestapp://host/path?a=b';
const MAIL = 'mailto:someone@example.test';
// window.open by name: a bare open() in a button's own code is document.open.
const page = `<!doctype html><title>shop</title>
  <button id="popup" onclick="window.open('${ODD}', '_blank', 'width=500,height=400')">popup</button>
  <button id="window" onclick="window.open('${ODD}')">window</button>
  <a id="blank" target="_blank" href="${ODD}">blank</a> <a id="link" href="${ODD}">link</a>
  <a id="plain" href="${PLAIN}">plain</a> <a id="mail" href="${MAIL}">mail</a>
  <button id="shown" onclick="window.open('/shown', '_blank', 'width=500,height=400')">shown</button>`;
const server = http.createServer((q, s) => { s.writeHead(200, {'content-type': 'text/html'}); s.end(page); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}`;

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
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, userGesture: true}))?.result?.result?.value;
  return c;
}
const log = fs.openSync(LOG, 'w');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell,ui-debug-tools-enable-synthetic-events', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${path.join(TMP, 'p')}`,
  `--remote-debugging-port=${PORT}`, `--enable-ui-devtools=${UI_PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,900', '--ozone-override-screen-size=1920,1200', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `${SITE}/`,
], {stdio: ['ignore', log, log], env: {...process.env, PATH: `${STANDINS}:${process.env.PATH}`,
                                       XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6', DESKTOP_SESSION: 'plasma'}});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const pages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(t => t.type === 'page' && !/^(chrome|devtools):/.test(t.url));
const shop = await until(async () => (await pages()).find(t => t.url === `${SITE}/`), 15000);
if (!shop) { check(false, 'the test page is there'); process.exit(1); }
const pg = cdp(shop.webSocketDebuggerUrl); await pg.ready;
await sleep(1500);

// The browser's windows, and the question's two buttons.
async function views() {
  const c = cdp(`ws://127.0.0.1:${UI_PORT}/0`); await c.ready;
  const doc = (await c.send('DOM.getDocument', {depth: -1})).result?.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : ''; };
  const out = {c, windows: 0, buttons: []};
  const walk = (n, asked) => {
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget') out.windows++;
    const here = asked || (n.nodeName === 'Widget' && attr(n, 'name') === 'ExternalProtocolDialog');
    if (here && attr(n, 'class') === 'MdTextButton') out.buttons.push(n);
    (n.children || []).forEach(k => walk(k, here));
  };
  if (doc) walk(doc, false);
  const placed = [];
  for (const b of out.buttons) placed.push({b, x: (await c.send('DOM.getNodeBoundsInScreen', {nodeId: b.nodeId})).result?.boundsInScreen?.x ?? 0});
  out.buttons = placed.sort((a, b) => a.x - b.x).map(p => p.b);
  return out;
}
const asked = () => until(async () => { const v = await views(); if (v.buttons.length === 2) return v; v.c.close(); return null; }, 6000);
// Allow is on the left on Linux, Cancel on the right; its default button is
// Cancel. The dialog takes no click in its first moments.
async function answer(allow) {
  await sleep(900);
  const v = await asked();
  if (!v) return false;
  const label = async b => JSON.stringify((await v.c.send('CSS.getMatchedStylesForNode', {nodeId: b.nodeId})).result || {});
  const texts = [await label(v.buttons[0]), await label(v.buttons[1])];
  const cancel = texts.findIndex(t => /Cancel/.test(t));
  const pick = v.buttons[cancel < 0 ? (allow ? 0 : 1) : allow ? 1 - cancel : cancel];
  for (const type of ['mousePressed', 'mouseReleased']) {
    await v.c.send('DOM.dispatchMouseEvent', {nodeId: pick.nodeId, event: {type, x: 8, y: 8, button: 'left', wheelDirection: 'none'}});
  }
  v.c.close();
  return true;
}
const windows = async () => { const v = await views(); v.c.close(); return v.windows; };
const reset = async () => {
  fs.rmSync(OPENED, {force: true});
  // What an earlier case left behind, so each one starts alike.
  for (const t of await pages()) if (t.id !== shop.id) await br.send('Target.closeTarget', {targetId: t.id});
  await pg.send('Page.navigate', {url: `${SITE}/`});
  await sleep(700);
};
// A real click: Chromium asks once, and again only after the person has
// clicked something.
const press = async (id, c = pg) => {
  const [x, y] = await until(() => c.eval(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1});
};
const alone = () => until(async () => (await pages()).length === 1 && await windows() === 1, 5000);
const left = async () => `${await windows()} windows, ${(await pages()).map(t => t.url || '(empty)').join(', ')}`;

const HOW = {popup: 'window.open with a size', window: 'window.open', blank: 'target=_blank', link: 'a plain link'};
for (const [id, how] of Object.entries(HOW)) {
  await reset();
  await press(id);
  const there = await asked(); there?.c.close();
  check(!!there, `${how}: Loafer asks first`);
  check(!opened(), `${how}: and has opened nothing yet`);
  if (!there) continue;
  await answer(true);
  await until(opened);
  check(opened() === `gio open ${ODD}`, `${how}: allowed, the app gets the link as it was (${opened() || 'nothing'})`);
  check(await alone(), `${how}: no empty window or tab stays (${await left()})`);
}
for (const id of ['popup', 'blank']) {
  await reset();
  await press(id);
  if (!await answer(false)) { check(false, `${HOW[id]}, refused: the question`); continue; }
  check(await alone(), `${HOW[id]}, refused: no empty window or tab stays (${await left()})`);
  check(!opened(), `${HOW[id]}, refused: nothing was opened (${opened() || 'nothing'})`);
}
await reset();
await press('plain'); await answer(true); await until(opened);
check(opened() === `xdg-open ${PLAIN}`, `an ordinary app link goes to xdg-open as before (${opened() || 'nothing'})`);
await reset();
await press('mail');
if (!await until(opened, 1500)) { await answer(true); await until(opened); }
check(new RegExp(`^xdg-email .*${MAIL.slice(7)}`).test(opened()), `mailto: goes to xdg-email (${opened() || 'nothing'})`);
// A popup with a page in it is the site's own: it stays.
await reset();
await press('shown');
const shown = await until(async () => (await pages()).find(t => t.url === `${SITE}/shown`));
if (shown) {
  const c = cdp(shown.webSocketDebuggerUrl); await c.ready; await sleep(600);
  await press('link', c); await answer(true); await until(opened); await sleep(800);
  check(opened() === `gio open ${ODD}` && !!(await pages()).find(t => t.url === `${SITE}/shown`), `a popup that shows a page opens the app and stays (${opened() || 'nothing'}; ${await left()})`);
  c.close();
} else check(false, 'a popup that shows a page');

await quitCleanly(child, LOG, check, 'app links', () => br.send('Browser.close'));
server.close();
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
