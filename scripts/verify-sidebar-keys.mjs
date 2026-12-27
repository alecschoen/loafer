#!/usr/bin/env node
// Browser shortcuts still work while focus is in the sidebar, and typing in
// the sidebar's own fields still types (LOAF-63). The sidebar is a WebUI in
// its own WebContents: without forwarding its unhandled keys to the browser's
// accelerators, Ctrl+W after a click in the sidebar did nothing until the
// page was clicked.
//
// Ctrl+Shift+C copies the link, loafer:// for an internal page, and
// inspecting is on Ctrl+Alt+C; "Link copied" is inside the page at its
// bottom left, in the space's colours, windowed and in F11.
//
//   node scripts/verify-sidebar-keys.mjs <devtools-port> <extra-tab-url> [<ui-devtools-port> <dump-dir>]
// With UI DevTools and window dumps, it also looks at where "Link copied"
// is drawn (LOAF-108).
import fs from 'node:fs';
import {decodePng, hex} from './lib/png.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [port, extraUrl, uiPort, dumpDir] = process.argv.slice(2);
if (!port || !extraUrl) { console.error('usage: verify-sidebar-keys.mjs <port> <extra-tab-url>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(200); }
  return false;
}
const pages = async () => (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === 'page');

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, 'sidebar present'); process.exit(1); }
const c = cdp(sidebar.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await br.send('Target.createTarget', {url: extraUrl});
await until(async () => (await pages()).length === 2);
await sleep(1500);

// Keys go to whatever has focus in the sidebar page; a real key press, not
// synthetic DOM events, so the browser sees whether the page handled it.
const key = async (k, code, vk, modifiers = 0, text) => {
  for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp']) {
    await c.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk,
                                            nativeVirtualKeyCode: vk, ...(type === 'keyDown' ? {text} : {})});
    await sleep(40);
  }
};

// 1. Typing in a sidebar field stays in the field: the space sheet's name.
await ev(c, `document.querySelector('#space-head .space-name').click(); true`);
await until(async () => await ev(c, `document.querySelector('#space-sheet').hidden === false`));
await ev(c, `(() => { const i = document.querySelector('#sheet-name'); i.focus(); i.select(); return true; })()`);
for (const ch of 'qz') await key(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), 0, ch);
await sleep(300);
const typed = await ev(c, `document.querySelector('#sheet-name').value`);
check(typed === 'qz' && (await pages()).length === 2,
      `typing in the space name field types there (value "${typed}") and triggers nothing else`);
await ev(c, `document.querySelector('#sheet-cancel').click(); true`);
await sleep(300);

// Ctrl+Shift+C copies the page's link (LOAF-108), from the sidebar and from
// the page; an internal page's as loafer://. Read back in the page, with
// clipboard access granted to it.
{
  const page = (await pages()).find(p => p.url === extraUrl);
  const pc = cdp(page.webSocketDebuggerUrl); await pc.ready;
  await br.send('Browser.grantPermissions', {origin: new URL(extraUrl).origin,
                                             permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']});
  const clip = () => ev(pc, `navigator.clipboard.readText().catch(e => 'error: ' + e.message)`);
  const clear = () => ev(pc, `navigator.clipboard.writeText('-').then(() => 1, () => 0)`);
  const pageKey = async (k, code, vk, modifiers) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await pc.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
      await sleep(40);
    }
  };
  await clear();
  await ev(c, `document.body.focus(); true`);
  await key('C', 'KeyC', 67, 2 | 8);
  await sleep(400);
  let got = await clip();
  check(got === extraUrl, `Ctrl+Shift+C with focus in the sidebar copies the page's link (${got})`);
  await clear();
  await pageKey('C', 'KeyC', 67, 2 | 8);
  await sleep(400);
  got = await clip();
  check(got === extraUrl, `and with focus in the page (${got})`);
  if (uiPort && dumpDir) {
    await toastPlace('windowed');
    // F11: the page's toast stays on the page, bottom left, too.
    const {windowId} = (await br.send('Browser.getWindowForTarget', {targetId: page.id})).result;
    await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'fullscreen'}});
    await sleep(2500);  // past F11's own "press Esc" notice
    await pageKey('C', 'KeyC', 67, 2 | 8);
    await toastPlace('in F11');
    await br.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'normal'}});
    await sleep(1000);
  }
  // An internal page, copied from the sidebar: loafer://, as the chip shows it.
  const settings = (await br.send('Target.createTarget', {url: 'chrome://version'})).result.targetId;
  await sleep(1500);
  await clear();
  await ev(c, `document.body.focus(); true`);
  await key('C', 'KeyC', 67, 2 | 8);
  await sleep(400);
  // Read back once the page is on screen again: only a focused page may.
  await br.send('Target.closeTarget', {targetId: settings});
  await br.send('Target.activateTarget', {targetId: page.id});
  await sleep(800);
  got = await clip();
  check(got === 'loafer://version/', `an internal page copies as loafer:// (${got})`);
  // Inspect element moved to Ctrl+Alt+C: DevTools opens.
  await key('c', 'KeyC', 67, 2 | 1);
  const devtools = await until(async () => (await (await fetch(`${base}/json/list`)).json()).some(t => (t.url || '').startsWith('devtools://')), 5000);
  check(devtools, 'Ctrl+Alt+C opens DevTools to inspect');
  for (const t of (await (await fetch(`${base}/json/list`)).json()).filter(t => (t.url || '').startsWith('devtools://'))) {
    await br.send('Target.closeTarget', {targetId: t.id});
  }
  await sleep(800);
  // Settings, Shortcuts lists both on their keys (LOAF-191: Loafer's
  // Settings window).
  const sc = await openSettingsWindow(port, {group: 'shortcuts'});
  await until(() => ev(sc, `document.querySelectorAll('#shortcuts .row').length > 5`), 5000);
  const list = await ev(sc, `[...document.querySelectorAll('#shortcuts .row')]
      .map(r => [r.querySelector('.row-label').textContent, r.querySelector('.chord')?.textContent])
      .filter(([name]) => name === 'Copy link' || name === 'Inspect element').map(([n, k]) => n + ': ' + k).join('; ')`);
  check(/Copy link: Ctrl\+Shift\+C/.test(list || '') && /Inspect element: (Ctrl\+Alt|Alt\+Ctrl)\+C/.test(list || ''),
        `Settings, Shortcuts lists Copy link and Inspect element on their keys (${list})`);
  await closeSettingsWindow(sc);
  await sleep(800);
  await br.send('Target.activateTarget', {targetId: page.id});
  await sleep(500);
}

// Where "Link copied" is drawn (LOAF-108): inside the page's card at its
// bottom left, whole -- upstream hung it across the page's top edge, half off
// the window. Read from the window dumps: the page is plain white there, so
// the toast is what isn't.
async function toastPlace(when) {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {pages: []};
  const walk = n => {
    if (attr(n, 'class') === 'ContentsWebView') found.pages.push(n);
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.win) found.win = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const win = await b(found.win);
  let pg = null;
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) pg = r; }
  ui.close();
  await sleep(500);
  const f = fs.readdirSync(dumpDir).filter(n => n.endsWith('.png'))
      .map(n => ({n, t: fs.statSync(`${dumpDir}/${n}`).mtimeMs, s: fs.statSync(`${dumpDir}/${n}`).size}))
      .filter(x => x.s > 20000).sort((a, c) => c.t - a.t)[0];
  const img = decodePng(fs.readFileSync(`${dumpDir}/${f.n}`));
  const at = (x, y) => img.px(x - win.x, y - win.y);
  // Not white: the toast. Counted in the page's bottom-left corner, and
  // along its top edge where upstream put it.
  const count = (x0, y0, x1, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const p = at(x, y);
      if (p[0] + p[1] + p[2] < 3 * 235) n++;
    }
    return n;
  };
  const corner = count(pg.x + 4, pg.y + pg.height - 70, pg.x + 260, pg.y + pg.height - 4);
  // Its colours (LOAF-108): the space's, as the sidebar has them -- the fill
  // is the colour most of the toast is, the text what is nearest --text.
  const look = await ev(c, `({navy: document.documentElement.style.getPropertyValue('--navy').trim(),
                              text: document.documentElement.style.getPropertyValue('--text').trim()})`);
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const near = (p, q, d) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) <= d;
  const tally = new Map();
  let texty = 0;
  for (let y = pg.y + pg.height - 70; y < pg.y + pg.height - 4; y++) {
    for (let x = pg.x + 4; x < pg.x + 260; x++) {
      const p = at(x, y);
      if (p[0] + p[1] + p[2] >= 3 * 235) continue;
      const k = p.slice(0, 3).join(',');
      tally.set(k, (tally.get(k) || 0) + 1);
      if (near(p, rgb(look.text), 30)) texty++;
    }
  }
  const fill = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(Number);
  // The text inside the toast's own edges, where white can't be the page.
  if (fill) {
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = pg.y + pg.height - 70; y < pg.y + pg.height - 4; y++) {
      for (let x = pg.x + 4; x < pg.x + 260; x++) {
        if (near(at(x, y), fill, 12)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      }
    }
    texty = 0;
    for (let y = y0 + 6; y < y1 - 6; y++) {
      for (let x = x0 + 12; x < x1 - 12; x++) {
        if (near(at(x, y), rgb(look.text), 30)) texty++;
      }
    }
  }
  check(!!fill && near(fill, rgb(look.navy), 12) && texty > 20,
        `${when}, it is in the space's colours: fill ${fill ? hex(fill) : 'none'} for ${look.navy}, ${texty} pixels of its text colour ${look.text}`);
  const top = count(pg.x + pg.width / 2 - 120, pg.y + 20, pg.x + pg.width / 2 + 120, pg.y + 60);
  const edge = at(pg.x + 8, pg.y + pg.height - 8);
  check(corner > 300 && top === 0 && edge[0] + edge[1] + edge[2] >= 3 * 235,
        `${when}, "Link copied" is inside the page at its bottom left, whole (${corner} toast pixels there, ${top} at the top, the corner itself ${hex(edge)})`);
}

// 2. Ctrl+W with focus in the sidebar closes the active tab.
await ev(c, `document.querySelector('.today-list .tab')?.focus?.(); document.body.focus(); true`);
await key('w', 'KeyW', 87, 2);
check(await until(async () => (await pages()).length === 1),
      `Ctrl+W with focus in the sidebar closes the active tab (${(await pages()).length} tab(s) left)`);

// 3. Ctrl+S (Ctrl+B until LOAF-186) with focus in the sidebar hides the sidebar.
const widthBefore = await ev(c, 'innerWidth');
await key('s', 'KeyS', 83, 2);
// Hidden, the sidebar page is parked out of sight, still drawn (LOAF-207).
check(await until(async () => (await ev(c, 'innerWidth')) === 0 || (await ev(c, 'document.visibilityState')) === 'hidden' ||
                              (await ev(c, `document.documentElement.classList.contains('parked')`))),
      `Ctrl+S with focus in the sidebar hides the sidebar (page ${await ev(c, 'document.visibilityState')}, width ${widthBefore} -> ${await ev(c, 'innerWidth')})`);

process.exit(failures ? 1 : 0);
