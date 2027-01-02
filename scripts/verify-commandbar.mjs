#!/usr/bin/env node
// The command bar opens on the page you're on (LOAF-107): Ctrl+L and the
// sidebar's URL chip start it with the page's address, all of it selected,
// ready to replace or edit; a bar for a new tab, or over the empty window,
// starts empty. And it opens in the space's colours, as the sidebar's menus
// have them (LOAF-88) -- one card, the results under the field, with none
// of the popup's own dark frame showing, the field 30% of the way down the
// page and staying there as results arrive (LOAF-117). Site searches
// (LOAF-16): a site's name or keyword offers that site, one row with "Tab to
// search" (LOAF-200) -- arrowing onto a match keeps it on top, Enter opens
// the site, its own match isn't listed twice; Tab puts it in the bar as a
// pill, Enter then searches that site, Backspace and Escape take the pill
// away; @tabs, @history and @spaces the same for open tabs, history
// and spaces; the Settings window's suggestions switch, off to start.
// The rows' icons (LOAF-573): a ready-made site's is the one Loafer ships,
// and a site's icon shows at the next opening once it's known. A site's
// keyword alone offers no empty search (LOAF-574).
// Before any look arrives, it's in the sidebar's first-paint colours
// (LOAF-327).
//
// Also: @tabs and @spaces list and open their items, and a tab in another
// space brings its space along, by its address typed whole too (LOAF-208,
// LOAF-514). @settings (LOAF-315): a setting found by a word of it, switched
// in place with Space -- not one that asks first -- and Enter opening
// Settings on its row. On a gradient space the bar paints the window's
// gradient (LOAF-216). A site search is answered by a stand-in over
// DevTools' Fetch, so the suite reaches no one. Given a tab's number, it goes
// only to one its own list has: never from a private window to another or
// back (LOAF-699).
//
//   node scripts/verify-commandbar.mjs <devtools-port> <origin> <ui-devtools-port> <dump-dir>
// Run by verify-sidebar.sh against a launch on <origin>/json/version?cb,
// with UI DevTools, a real screen size (headless popups are tiny without)
// and window dumps. The URL chip runs the same command as Ctrl+L
// (IDC_LOAFER_COMMAND_BAR).
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import {decodePng, hex, diff} from './lib/png.mjs';
import {spaceSheet} from './lib/space-sheet.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';

const [port, origin, uiPort, dumpDir] = process.argv.slice(2);
if (!port || !origin || !uiPort || !dumpDir) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
    (await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const sidebarTarget = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sidebarTarget) { check(false, 'the sidebar is up'); process.exit(1); }
const sidebar = cdp(sidebarTarget.webSocketDebuggerUrl); await sidebar.ready;
await sleep(1500);

// The bar's page is cached and reused: one connection, and "open" is its
// document being visible.
let bar = null;
async function barPage() {
  if (bar) return bar;
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-commandbar')));
  if (!t) return null;
  bar = cdp(t.webSocketDebuggerUrl); await bar.ready;
  return bar;
}
const isOpen = async () => !!bar && await bar.eval(`document.visibilityState === 'visible'`);
// Opens the bar from the URL chip and waits for it to settle; returns the
// field: its value and whether all of it is selected.
async function openFromChip() {
  if (await isOpen()) await close();
  await sidebar.eval(`document.querySelector('#urlopen').click(), 1`);
  return settle();
}
async function settle() {
  const b = await barPage();
  await until(() => b.eval(`document.visibilityState === 'visible'`));
  await sleep(700);  // the start text arrives with Opening()'s reply
  return b.eval(`(() => { const i = document.getElementById('input');
      return {value: i.value, all: i.value.length > 0 && i.selectionStart === 0 && i.selectionEnd === i.value.length}; })()`);
}
async function close() {
  await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  await until(async () => !(await isOpen()));
}
async function typeAndEnter(text) {
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
      i.dispatchEvent(new Event('input', {bubbles: true}));
      i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1; })()`);
}
// The page on screen.
async function shown() {
  for (const t of (await targets()).filter(t => t.type === 'page' && !t.url.startsWith('chrome://loafer'))) {
    const pc = cdp(t.webSocketDebuggerUrl); await pc.ready;
    const visible = await pc.eval(`document.visibilityState === 'visible'`);
    pc.close();
    if (visible) return t;
  }
  return null;
}

// --- the page's address, selected -----------------------------------------------
const start = `${origin}/json/version?cb`;
let f = await openFromChip();
check(f?.value === start, `the URL chip opens the bar with the page's address (${f?.value})`);
check(!!f?.all, 'all of it selected, so typing replaces it');

// Typing a new address and Enter takes this tab there.
const next = `${origin}/json/version?cb2`;
const tabBefore = (await shown())?.id;
await typeAndEnter(next);
await until(async () => (await shown())?.url === next);
const now = await shown();
check(now?.url === next && now?.id === tabBefore, `a new address and Enter load it in the same tab (${now?.url})`);

f = await openFromChip();
check(f?.value === next, `reopened, it shows the new address (${f?.value})`);
// Enter on the unchanged address stays on it (it loads again).
await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})), 1`);
await sleep(1200);
check((await shown())?.url === next && (await targets()).filter(t => t.type === 'page' && t.url === next).length === 1,
      'Enter on the unchanged address keeps the tab on it, no second tab');

// An internal page shows under the product's own scheme.
{
  const t = await shown();
  const pc = cdp(t.webSocketDebuggerUrl); await pc.ready;
  await pc.send('Page.navigate', {url: 'chrome://version/'});
  pc.close();
  await until(async () => (await shown())?.url.startsWith('chrome://version'));
  f = await openFromChip();
  check(f?.value.startsWith('loafer://version') && !f.value.includes('chrome://'),
        `an internal page shows as loafer:// (${f?.value})`);
  // loafer://settings typed over it (LOAF-215): Loafer's Settings window, on
  // Downloads, and the page stays where it was -- no settings tab.
  await typeAndEnter('loafer://settings/downloads');
  const sw = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && !(t.url || '').includes('?index')), 8000);
  const swc = sw && cdp(sw.webSocketDebuggerUrl);
  if (swc) await swc.ready;
  const on = swc && await until(() => swc.eval(`!!document.querySelector('.group-page[data-group="downloads"]:not([hidden])')`), 8000);
  check(!!on, 'loafer://settings/downloads typed opens the Settings window on Downloads');
  await sleep(500);
  check((await shown())?.url.startsWith('chrome://version') &&
        !(await targets()).some(t => t.type === 'page' && (t.url || '').startsWith('chrome://settings')),
        `the page under it stays (${(await shown())?.url}), no settings tab`);
  if (swc) {
    await swc.eval(`document.querySelector('#wc-close').click(), 1`);
    swc.close();
    await sleep(500);
  }
}

// --- empty starts ------------------------------------------------------------------
// The sidebar's New Tab opens the bar for a new tab: empty.
await sidebar.eval(`document.querySelector('.newtab').click(), 1`);
f = await settle();
check(f?.value === '', `New Tab opens it empty (${JSON.stringify(f?.value)})`);
await close();

// --- the space's colours (LOAF-88) -------------------------------------------------
const sheet = spaceSheet(expr => sidebar.eval(expr));
// What the sidebar's menus are drawn in, resolved by the browser to rgb().
const sidebarLook = () => sidebar.eval(`(() => { const d = document.createElement('div');
    d.style.background = 'var(--navy)'; d.style.color = 'var(--text)'; document.body.appendChild(d);
    const s = getComputedStyle(d); const r = {bg: s.backgroundColor, text: s.color,
      grad: [getComputedStyle(document.documentElement).getPropertyValue('--grad1').trim(),
             getComputedStyle(document.documentElement).getPropertyValue('--grad2').trim()]}; d.remove(); return r; })()`);
// The card is the whole page (LOAF-117): its body carries the colour.
const barLook = () => bar.eval(`(() => { const s = getComputedStyle(document.body);
    return {bg: s.backgroundColor, img: s.backgroundImage, text: getComputedStyle(document.getElementById('input')).color}; })()`);
// On a gradient space (LOAF-216) the bar paints the window's gradient behind
// it, the slice where it hangs: its two ends, and the same text.
const hexRgb = h => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
const same = (a, b) => a && b && a.text === b.text &&
    (a.grad?.[1] ? b.img.includes('linear-gradient') && b.img.includes(hexRgb(a.grad[0])) && b.img.includes(hexRgb(a.grad[1]))
                 : a.bg === b.bg);
{
  f = await openFromChip();
  const [s, b] = [await sidebarLook(), await barLook()];
  check(same(s, b), `the bar is drawn in the space's menu colours (bar ${JSON.stringify(b)}, sidebar ${JSON.stringify(s)})`);
  await close();
}
// A new space, a gradient with light text rules of its own: the bar follows.
// A new space is also the empty window -- where the bar starts empty.
await sheet.create('Glow', {color: '#e06c75', gradient: true});
await until(async () => (await sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`)) === 'Glow');
await sleep(800);
{
  f = await openFromChip();
  check(f?.value === '', `over the empty window it opens empty (${JSON.stringify(f?.value)})`);
  const [s, b] = [await sidebarLook(), await barLook()];
  check(same(s, b), `after switching space, the bar follows the new space's colours (bar ${JSON.stringify(b)}, sidebar ${JSON.stringify(s)})`);
  await close();
}

// Before any look has arrived -- a new window's bar, opened before its
// sidebar has reported -- the bar is the sidebar's first paint, not the old
// navy with a solid blue pill (LOAF-327). The look taken off, the defaults.
{
  f = await openFromChip();
  const d = await bar.eval(`(() => { const css = [...document.styleSheets].map(s => { try { return [...s.cssRules].map(r => r.cssText).join(' '); } catch { return ''; } }).join(' ');
      document.documentElement.removeAttribute('style');
      const t = document.createElement('div'); t.className = 'match'; const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = 'a';
      t.appendChild(ic); document.body.appendChild(t);
      const r = {bg: getComputedStyle(document.body).backgroundColor, pill: getComputedStyle(ic).backgroundColor,
                 letter: getComputedStyle(ic).color, text: getComputedStyle(document.body).color,
                 old: /#0f1b2d|#5b8def/i.test(css)};
      t.remove(); return r; })()`);
  check(d?.bg === 'rgb(28, 49, 78)' && d.pill === 'rgba(255, 255, 255, 0.16)' && d.letter === d.text && !d.old,
        `with no look yet, the bar is the sidebar's first paint: its navy, the see-through pill, letters in the text colour (${JSON.stringify(d)})`);
  await close();
}

// --- one card, centred (LOAF-117) -------------------------------------------------
// Bounds on screen from UI DevTools: the bar's page (WebUIBubbleView) and
// the page area (the visible ContentsWebView). One connection per question.
async function screenBounds() {
  const ui = cdp(`ws://127.0.0.1:${uiPort}/0`); await ui.ready;
  const doc = (await ui.send('DOM.getDocument', {depth: -1})).result.root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const found = {bars: [], pages: []};
  const walk = n => {
    const c = attr(n, 'class');
    if (c === 'WebUIBubbleView') found.bars.push(n);
    if (c === 'ContentsWebView') found.pages.push(n);
    // Widgets carry their name, not a class.
    if (n.nodeName === 'Widget' && attr(n, 'name') === 'BrowserWidget' && !found.window) found.window = n;
    (n.children || []).forEach(walk);
  };
  walk(doc);
  const b = async n => (await ui.send('DOM.getNodeBoundsInScreen', {nodeId: n.nodeId})).result?.boundsInScreen;
  const out = {};
  for (const n of found.bars) { const r = await b(n); if (r?.width > 100) out.bar = r; }
  for (const n of found.pages) { const r = await b(n); if (r?.width > 0) out.page = r; }
  if (found.window) out.window = await b(found.window);
  ui.close();
  return out;
}
// The window's latest frame (the bubble is drawn into it).
async function frame() {
  for (let i = 0; i < 20; i++) {
    try {
      const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
          .map(f => ({f, t: fs.statSync(`${dumpDir}/${f}`).mtimeMs})).sort((a, b) => b.t - a.t);
      const img = decodePng(fs.readFileSync(`${dumpDir}/${files[0].f}`));
      if (img.width >= 1000) return img;
    } catch {}
    await sleep(250);
  }
  throw new Error(`no window dump in ${dumpDir}`);
}
{
  // An empty field (New Tab): just the bar.
  await sidebar.eval(`document.querySelector('.newtab').click(), 1`);
  await settle();
  await sleep(500);
  const empty = await screenBounds();
  const barMid = empty.bar && empty.bar.y + 24;  // the field is the top 48px
  const at30 = empty.page && Math.round(empty.page.y + empty.page.height * 0.3);
  check(empty.bar && Math.abs(barMid - at30) <= 3,
        `the field sits 30% of the way down the page (field ${barMid}, 30% at ${at30})`);
  check(empty.bar && Math.abs((empty.bar.x + empty.bar.width / 2) - (empty.page.x + empty.page.width / 2)) <= 3,
        `and at its horizontal centre (${empty.bar && empty.bar.x + empty.bar.width / 2}, page ${empty.page && empty.page.x + empty.page.width / 2})`);
  // Results arrive: the popup grows downward, the field stays.
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = 'json';
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await until(() => bar.eval(`document.querySelectorAll('#results .match').length > 0`));
  await sleep(800);
  const full = await screenBounds();
  check(full.bar && full.bar.height > empty.bar.height && full.bar.y === empty.bar.y,
        `results grow the card downward; the field doesn't move (y ${empty.bar?.y} -> ${full.bar?.y}, height ${empty.bar?.height} -> ${full.bar?.height})`);
  // No dark frame: just inside the card's edges it is the card's own colour,
  // where the old two cards left the popup's frame showing around them.
  await sleep(600);
  const img = await frame();
  const card = await sidebarLook();
  const want = card.bg.match(/\d+/g).slice(0, 3).map(Number);
  const [wx, wy] = [full.window?.x ?? 0, full.window?.y ?? 0];  // the dump is the window's
  const at = (x, y) => img.px(x - wx, y - wy);
  const r = full.bar;
  const samples = [[r.x + 2, r.y + 24], [r.x + r.width - 3, r.y + 24], [r.x + r.width / 2, r.y + 2],
                   [r.x + 2, r.y + r.height - 8], [r.x + r.width / 2, r.y + r.height - 3]].map(([x, y]) => at(Math.round(x), Math.round(y)));
  check(samples.every(p => diff(p, want) < 12),
        `no dark frame: the card's colour right to its edges (${samples.map(hex).join(' ')}, card ${card.bg})`);
  await close();
}

// --- site searches and the @ shortcuts (LOAF-16) ------------------------------
const key = k => bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: '${k}', bubbles: true, cancelable: true})), 1`);
// A real Esc, as the keyboard sends it -- through the browser, which had
// closed the bar before its page saw the key (LOAF-347).
const realEsc = async () => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await bar.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
  }
  await sleep(400);
};
const type = text => bar.eval(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)};
    i.setSelectionRange(i.value.length, i.value.length);
    i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
const rowsNow = () => bar.eval(`[...document.querySelectorAll('#results .match')].map(r => ({
    main: r.querySelector('.main').textContent, kind: r.querySelector('.kind').textContent,
    key: r.querySelector('.kind').classList.contains('key'), desc: r.querySelector('.desc').textContent}))`);
const pillNow = () => bar.eval(`(() => { const p = document.getElementById('pill');
    return {shown: !p.hidden, name: document.getElementById('pill-name').textContent,
            value: document.getElementById('input').value}; })()`);
{
  // A page of its own in this space, so the site's search has a tab to load in.
  await sidebar.eval(`document.querySelector('.newtab').click(), 1`);
  await settle();
  await typeAndEnter(`${origin}/json/version?cb3`);
  await until(async () => (await shown())?.url.endsWith('?cb3'));

  f = await openFromChip();
  await type('you');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  let rows = await rowsNow();
  check(rows[0]?.main === 'YouTube' && rows[0]?.desc === 'youtube.com' && rows[0]?.key && rows[0]?.kind === 'Tab to search',
        `"you" offers YouTube at the top, one row: youtube.com, and "Tab to search" (${JSON.stringify(rows[0])})`);
  // Arrowing onto a match fills the field with it; the site stays on top, and
  // the row below it can be selected (LOAF-200).
  if (rows.length > 1) {
    await key('ArrowDown');
    await key('ArrowDown');
    const sel = await bar.eval(`(() => { const all = [...document.querySelectorAll('#results .match')];
        return {index: all.findIndex(r => r.classList.contains('on')), top: all[0]?.querySelector('.main').textContent,
                value: document.getElementById('input').value}; })()`);
    check(sel.index === 1 && sel.top === 'YouTube',
          `arrowing past it onto a match keeps it on top; the match below is selected (${JSON.stringify(sel)})`);
  } else {
    check(false, `a match below the site to arrow onto (${JSON.stringify(rows)})`);
  }
  check(rows.filter(r => r.main === 'YouTube').length === 1,
        'once: the sites were added once, not again at each opening');
  await type('yt');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  check((await rowsNow())[0]?.main === 'YouTube', 'its keyword, yt, offers it too');
  await type('w');
  await until(async () => (await rowsNow())[0]?.main === 'Wikipedia');
  rows = await rowsNow();
  check(rows[0]?.main === 'Wikipedia' && !rows.some(r => r.main === 'Wiktionary'),
        `one letter offers only the site whose keyword it is (${rows.slice(0, 2).map(r => r.main).join(', ')})`);
  await type('hello world');
  await sleep(500);
  check(!(await rowsNow()).some(r => r.key), 'with a space typed, no site is offered');

  // Tab: the pill, the field empty for the search.
  await type('you');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  await key('Tab');
  let p = await until(async () => { const v = await pillNow(); return v.shown && v; });
  check(p?.name === 'YouTube' && p?.value === '', `Tab puts YouTube in the bar as a pill, the field empty (${JSON.stringify(p)})`);
  await key('Backspace');
  p = await pillNow();
  check(!p.shown, 'Backspace on the empty field takes the pill away');
  await type('you');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  await key('Tab');
  await until(async () => (await pillNow()).shown);
  await realEsc();
  check(!(await pillNow()).shown && await isOpen(), 'a real Esc takes the pill away first, the bar still open');

  // Enter searches the site: YouTube's own search page, answered here by a
  // stand-in so the suite reaches no one.
  const tab = await shown();
  const tc = cdp(tab.webSocketDebuggerUrl); await tc.ready;
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let asked = null;
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Fetch.requestPaused') {
      if (m.params.resourceType === 'Document') asked = m.params.request.url;  // not its favicon
      ws.send(JSON.stringify({id: 9000 + Math.floor(Math.random() * 1000), method: 'Fetch.fulfillRequest',
          params: {requestId: m.params.requestId, responseCode: 200,
                   responseHeaders: [{name: 'Content-Type', value: 'text/html'}],
                   body: Buffer.from('<title>stand-in</title>stand-in').toString('base64')}}));
    }
  });
  ws.send(JSON.stringify({id: 1, method: 'Fetch.enable', params: {patterns: [{urlPattern: 'https://www.youtube.com/*'}]}}));
  await sleep(300);
  await type('you');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  await key('Tab');
  await until(async () => (await pillNow()).shown);
  await type('loafer shoes');
  await sleep(300);
  rows = await rowsNow();
  check(!rows.some(r => r.key), `searching the site, no site is offered (${rows.map(r => r.main).join(', ')})`);
  await key('Enter');
  await until(() => asked);
  check(asked === 'https://www.youtube.com/results?search_query=loafer+shoes',
        `Enter searches YouTube for what was typed (${asked})`);
  await until(async () => (await shown())?.url.startsWith('https://www.youtube.com/'));
  check((await shown())?.id === tab.id, 'in the tab on screen');

  // "youtube" + Enter goes to YouTube itself, not a search (LOAF-200).
  asked = null;
  f = await openFromChip();
  await type('youtube');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  await key('Enter');
  await until(() => asked);
  check(asked === 'https://www.youtube.com/', `"youtube" and Enter open YouTube itself (${asked})`);
  // Now in history, it isn't listed a second time under its own row.
  f = await openFromChip();
  await type('youtube');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  await sleep(600);
  rows = await rowsNow();
  const youtubes = rows.filter(r => r.main === 'YouTube' || r.desc.includes('youtube.com') || r.main.includes('youtube.com'));
  check(youtubes.length === 1, `the site's own match isn't listed under its row (${JSON.stringify(rows.map(r => r.main + ' | ' + r.desc))})`);
  await key('Escape');
  ws.close(); tc.close();

  // @tabs: the open tabs, and Enter goes to one.
  f = await openFromChip();
  await type('@t');
  await until(async () => (await rowsNow())[0]?.main === '@tabs');
  check((await rowsNow())[0]?.key, '"@t" offers @tabs, Tab its key');
  await key('Tab');
  p = await until(async () => { const v = await pillNow(); return v.shown && v; });
  check(p?.name === 'Tabs', `Tab puts Tabs in the bar (${p?.name})`);
  await until(async () => (await rowsNow()).length > 1);
  rows = await rowsNow();
  check(rows.some(r => r.kind === 'on screen') && rows.some(r => r.desc.includes('cb2') || r.desc.includes('version')),
        `it lists the open tabs, this one on screen (${rows.map(r => `${r.main}|${r.kind}`).join(', ')})`);
  await type('version');
  await sleep(600);
  rows = await rowsNow();
  check(rows.length === 1 && rows[0].main === 'About Version',
        `typing narrows the list (${rows.map(r => r.desc).join(', ')})`);
  // A real Esc steps out of @tabs, the bar still open; the next closes it.
  await realEsc();
  check(!(await pillNow()).shown && await isOpen(), 'a real Esc in @tabs leaves it, the bar still open');
  await realEsc();
  check(!!await until(async () => !(await isOpen()), 3000), 'and the next real Esc closes the bar');

  // @history: a page visited earlier, opened by Enter.
  f = await openFromChip();
  await type('@hi');
  await until(async () => (await rowsNow())[0]?.main === '@history');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'History');
  await type('cb2');
  await until(async () => (await rowsNow()).some(r => r.desc.includes('cb2')), 5000);
  rows = await rowsNow();
  // The pages, then "All history" (LOAF-312), Loafer's history page.
  const pages = rows.filter(r => r.main !== 'All history');
  check(pages.length > 0 && pages.every(r => r.kind === 'history') && pages.some(r => r.desc.includes('cb2')),
        `@history finds the page visited earlier (${pages.map(r => r.desc).join(', ')})`);
  check(rows.at(-1)?.main === 'All history' && rows.at(-1)?.kind === 'history page',
        `and ends with "All history" (${JSON.stringify(rows.at(-1))})`);
  await key('Enter');
  await until(async () => (await shown())?.url.endsWith('?cb2'));
  check((await shown())?.url.endsWith('?cb2'), 'Enter opens it');

  // @spaces: the spaces, the one on screen marked, Enter goes to another.
  f = await openFromChip();
  await type('@sp');
  await until(async () => (await rowsNow())[0]?.main === '@spaces');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'Spaces');
  await until(async () => (await rowsNow()).length > 1);
  rows = await rowsNow();
  check(rows.find(r => r.main === 'Glow')?.kind === 'current' && rows.length >= 2,
        `@spaces lists the spaces, Glow current (${rows.map(r => `${r.main}|${r.kind}`).join(', ')})`);
  const other = rows.find(r => r.main !== 'Glow')?.main;
  await type(other || '');
  await sleep(500);
  await key('Enter');
  const head = await until(async () => { const n = await sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`); return n !== 'Glow' && n; });
  check(head === other, `Enter goes to that space (${head}, wanted ${other})`);
  check(!(await isOpen()), 'and the bar closes');

  // @tabs from there to a tab in Glow: Glow comes back on screen with it,
  // the tab listed in its sidebar (LOAF-208). Activating it alone left the
  // window on the other space, the tab missing from that space's list.
  f = await openFromChip();
  await type('@t');
  await until(async () => (await rowsNow())[0]?.main === '@tabs');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'Tabs');
  await type('cb2');
  await until(async () => (await rowsNow()).some(r => r.desc.includes('cb2')));
  await key('Enter');
  const back = await until(async () => { const n = await sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`); return n === 'Glow' && n; });
  await until(async () => (await shown())?.url.endsWith('?cb2'));
  const listed = await sidebar.eval(`[...document.querySelectorAll('.today-list .tab')].some(t => t.textContent.includes('cb2'))`);
  check(back === 'Glow' && (await shown())?.url.endsWith('?cb2') && listed,
        `@tabs to a tab in another space goes to that space too, the tab on screen and listed (${back}, listed ${listed})`);

  // The same page typed in the bar from the other space: "switch to tab",
  // and Enter brings Glow back with it (LOAF-514). It used to show the tab
  // alone, under the other space's name.
  f = await openFromChip();
  await type('@sp');
  await until(async () => (await rowsNow())[0]?.main === '@spaces');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'Spaces');
  await type(other || '');
  await sleep(500);
  await key('Enter');
  await until(async () => { const n = await sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`); return n === other && n; });
  f = await openFromChip();
  await type(next);
  const sw = await until(async () => (await rowsNow()).find(r => r.kind === 'switch to tab'), 5000);
  check(!!sw, `the open page, typed from ${other}, offers "switch to tab" (${(await rowsNow()).map(r => `${r.main}|${r.kind}`).join(', ')})`);
  await key('Enter');
  const again = await until(async () => { const n = await sidebar.eval(`document.querySelector('#space-head .space-name')?.textContent.trim()`); return n === 'Glow' && n; });
  await until(async () => (await shown())?.url.endsWith('?cb2'));
  const listedAgain = await sidebar.eval(`[...document.querySelectorAll('.today-list .tab')].some(t => t.textContent.includes('cb2'))`);
  check(again === 'Glow' && (await shown())?.url.endsWith('?cb2') && listedAgain,
        `and Enter goes to Glow with that tab, on screen and listed (${again}, listed ${listedAgain})`);
}

// --- the rows' icons (LOAF-573), and no empty searches (LOAF-574) --------------
// A row's icon as the window draws it: the pixels inside its 16 px image,
// from a window dump, the row found by its text.
async function iconPixels(rowText) {
  const box = await bar.eval(`(() => {
      const r = [...document.querySelectorAll('#results .match')].find(r => r.textContent.includes(${JSON.stringify(rowText)}));
      if (!r) return null;
      const b = r.querySelector('.ic').getBoundingClientRect();
      return {x: b.x, y: b.y, bg: r.querySelector('.ic').style.backgroundImage}; })()`);
  if (!box) return null;
  await sleep(700);
  const sb = await screenBounds();
  const img = await frame();
  const [wx, wy] = [sb.window?.x ?? 0, sb.window?.y ?? 0];
  const px = [];
  for (let dy = 4; dy <= 15; dy += 1) {
    for (let dx = 4; dx <= 15; dx += 1) {
      px.push(img.px(Math.round(sb.bar.x + box.x + dx - wx), Math.round(sb.bar.y + box.y + dy - wy)));
    }
  }
  return {bg: box.bg, px};
}
// A solid PNG, for the stand-in site's favicon.
function solidPng(w, h, [r, g, b]) {
  const table = Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = buf => { let c = 0xffffffff; for (const x of buf) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
                        chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
{
  // A ready-made site's row shows the icon Loafer ships: this profile has
  // never visited YouTube, and the favicon server is off -- a globe before.
  f = await openFromChip();
  await type('you');
  await until(async () => (await rowsNow())[0]?.main === 'YouTube');
  const yt = await iconPixels('YouTube');
  const red = (yt?.px || []).filter(([r, g, b]) => r > 190 && g < 80 && b < 80).length;
  check(/sites\/youtube\.png/.test(yt?.bg || '') && red >= 20,
        `a ready-made site's row has its shipped icon: YouTube's red, never visited (${red} red of ${yt?.px.length}, ${yt?.bg})`);

  // LOAF-574: a site's keyword typed alone offers the site, and no search
  // for nothing -- Chromium's "<Type search term>" row.
  for (const typed of ['yt', 'you']) {
    await type(typed);
    await until(async () => (await rowsNow())[0]?.main === 'YouTube');
    await sleep(800);
    const rows = await rowsNow();
    const empty = rows.filter(r => /type search term/i.test(r.main + r.desc));
    check(rows[0]?.main === 'YouTube' && empty.length === 0,
          `"${typed}" offers YouTube and no empty search (${JSON.stringify(rows.map(r => r.main + ' | ' + r.desc))})`);
  }
  await close();

  // A site's icon shows at the next opening once it's known, not after a
  // restart: the bar's page is reused, and an icon asked for once stayed.
  let withIcon = false;
  const green = [0, 176, 80];
  const iconPng = solidPng(32, 32, green);
  const server = http.createServer((req, res) => {
    if (req.url === '/icon.png') {
      res.writeHead(200, {'content-type': 'image/png', 'cache-control': 'no-store'});
      return res.end(iconPng);
    }
    if (req.url.startsWith('/page')) {
      res.writeHead(200, {'content-type': 'text/html', 'cache-control': 'no-store'});
      return res.end(`<!doctype html><title>Loafer icon check</title>${withIcon ? '<link rel=icon href=/icon.png>' : ''}<p>icon`);
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}/page`;
  const greens = p => (p?.px || []).filter(([r, g, b]) => diff([r, g, b], green) < 40).length;

  f = await openFromChip();
  await typeAndEnter(site);
  await until(async () => (await shown())?.url === site);
  await sleep(500);
  f = await openFromChip();
  await type('icon check');
  await until(async () => (await rowsNow()).some(r => (r.main + r.desc).includes('Loafer icon check')));
  const before = await iconPixels('Loafer icon check');
  check(before && greens(before) < 10, `a visited site with no icon: none in its row yet (${greens(before)} green)`);
  await close();

  withIcon = true;
  f = await openFromChip();
  await typeAndEnter(site);
  await until(async () => (await shown())?.url === site);
  await sleep(2000);  // the favicon fetched and stored
  f = await openFromChip();
  await type('icon check');
  await until(async () => (await rowsNow()).some(r => (r.main + r.desc).includes('Loafer icon check')));
  const after = await until(async () => { const p = await iconPixels('Loafer icon check'); return greens(p) >= 100 && p; }, 8000);
  check(!!after, `once it has an icon, the next opening shows it, no restart (${greens(after || await iconPixels('Loafer icon check'))} green of 144)`);
  await close();
  server.close();
}

// --- @settings (LOAF-315): a setting found, gone to, and switched ------------
// A hidden copy of the Settings page answers: its groups with nothing
// typed, its rows for a word, where each lives and what it's set to; Enter
// opens the window on the row, ringed; Space flips a switch in place, not
// one that asks first.
{
  const sw = () => bar.eval(`[...document.querySelectorAll('#results .match')].map(r => r.querySelector('.sw') ? r.querySelector('.sw').classList.contains('on') : null)`);
  const window_ = async () => {
    const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-settings') && !(t.url || '').includes('?index')), 8000);
    if (!t) return null;
    const c = cdp(t.webSocketDebuggerUrl); await c.ready;
    return c;
  };
  f = await openFromChip();
  await type('@se');
  await until(async () => (await rowsNow())[0]?.main === '@settings');
  check((await rowsNow())[0]?.main === '@settings' && (await rowsNow())[0]?.key, '"@se" offers @settings, Tab its key');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'Settings');
  const groups = await until(async () => { const r = await rowsNow(); return r.length >= 5 && r; }, 15000);
  check(!!groups && groups[0].main === 'Look and feel' && groups.every(r => r.kind === 'group'),
        `nothing typed: the Settings window's groups (${groups?.map(r => r.main).join(', ')})`);
  await type('cook');
  const found = await until(async () => { const r = await rowsNow(); return r.some(x => x.main === 'Block third-party cookies') && r; }, 8000);
  const block = found?.find(x => x.main === 'Block third-party cookies');
  check(!!block && /^Privacy/.test(block.desc) && block.kind === 'chosen',
        `"cook" finds "Block third-party cookies", in Privacy, chosen (${JSON.stringify(block)})`);
  check(found?.at(-1)?.main === 'All settings', `and "All settings" last (${found?.at(-1)?.main})`);
  // Space on a switch arrowed onto flips it, in the setting itself: the
  // window, opened after, has it the other way.
  await type('preload');
  await until(async () => (await rowsNow())[0]?.main === 'Preload pages');
  const before = (await sw())[0];
  await key('ArrowDown');
  await key(' ');
  const after = await until(async () => { const v = (await sw())[0]; return v !== before && v !== null && {v}; }, 5000);
  check(before !== null && !!after, `Space flips "Preload pages" in the bar (${before} to ${after?.v})`);
  // Do Not Track asks first: no switch in the bar, and Space leaves it.
  await type('track');
  await until(async () => (await rowsNow()).some(r => r.main === 'Ask sites not to track you'));
  const dntAt = (await rowsNow()).findIndex(r => r.main === 'Ask sites not to track you');
  const dnt = (await rowsNow())[dntAt];
  check(dnt && (await sw())[dntAt] === null && /^(on|off)$/.test(dnt.kind),
        `Do Not Track shows its state but no switch, as it asks first (${JSON.stringify(dnt)})`);
  // Enter on a setting: the window on Privacy, that row ringed.
  await type('cook');
  await until(async () => (await rowsNow()).some(x => x.main === 'Block third-party cookies'));
  const at = (await rowsNow()).findIndex(x => x.main === 'Block third-party cookies');
  for (let i = 0; i <= at; i++) await key('ArrowDown');
  await key('Enter');
  const w = await window_();
  const ringed = w && await until(() => w.eval(`(() => { const r = document.querySelector('.row.found');
      return r && !document.querySelector('.group-page[data-group="privacy"]').hidden && r.querySelector('.row-label').textContent; })()`), 8000);
  check(ringed === 'Block third-party cookies', `Enter opens the Settings window on Privacy, the row ringed (${ringed})`);
  check(!(await isOpen()), 'and the bar closes');
  const preload = w && await w.eval(`(async () => { document.querySelector('.group[data-group="performance"]').click();
      await new Promise(r => setTimeout(r, 700)); return document.getElementById('preload-pages')?.classList.contains('on'); })()`);
  check(preload === after?.v, `the window has "Preload pages" as the bar left it (${preload})`);
  // Put back, from the window.
  if (preload !== before) await w?.eval(`document.getElementById('preload-pages').click(), 1`);
  // "All settings": the window searching what was typed.
  f = await openFromChip();
  await type('@se');
  await until(async () => (await rowsNow())[0]?.main === '@settings');
  await key('Tab');
  await until(async () => (await pillNow()).name === 'Settings');
  await type('cookies');
  await until(async () => (await rowsNow()).at(-1)?.main === 'All settings');
  await bar.eval(`[...document.querySelectorAll('#results .match')].at(-1).click(), 1`);
  const q = w && await until(() => w.eval(`document.getElementById('search').value === 'cookies' && document.body.classList.contains('searching')`), 8000);
  check(!!q, '"All settings" opens the window searching "cookies"');
  if (w) {
    await w.eval(`document.querySelector('#wc-close').click(), 1`);
    w.close();
    await sleep(500);
  }
}

// --- search suggestions: off to start, one switch in Settings ------------------
{
  const s = await openSettingsWindow(port, {group: 'search'});
  const state = () => s.eval(`(async () => ({
      toggle: document.querySelector('#search-suggest').getAttribute('aria-checked'),
      pref: (await chrome.settingsPrivate.getPref('search.suggest_enabled')).value}))()`);
  let st = await state();
  check(st?.pref === false && st?.toggle === 'false', `suggestions are off to start (${JSON.stringify(st)})`);
  await s.eval(`document.querySelector('#search-suggest-row').click(), 1`);
  st = await until(async () => { const v = await state(); return v?.pref === true && v; });
  check(st?.pref === true && st?.toggle === 'true', `Settings > Search switches them on (${JSON.stringify(st)})`);
  await s.eval(`document.querySelector('#search-suggest-row').click(), 1`);
  st = await until(async () => { const v = await state(); return v?.pref === false && v; });
  check(st?.pref === false, 'and off again');
  await closeSettingsWindow(s);
}

// --- a tab by its number: only the ones the bar's own list has (LOAF-699) -----
// Asked through a second handler, as the bar's page itself would. Last: it
// leaves a private window open.
{
  const pages = await new Promise(r => { const s = http.createServer((q, a) => {
    a.writeHead(200, {'content-type': 'text/html'});
    a.end(`<!doctype html><link rel="icon" href="data:,"><title>${q.url.slice(1)}</title>`);
  }).listen(0, '127.0.0.1', () => r(s)); });
  const site = `http://127.0.0.1:${pages.address().port}`;
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  const infos = async () => (await br.send('Target.getTargets')).result.targetInfos;
  const at = async id => { const c = cdp((await targets()).find(t => t.id === id).webSocketDebuggerUrl); await c.ready; return c; };
  const open = async name => {
    const id = (await br.send('Target.createTarget', {url: `${site}/${name}`})).result.targetId;
    await until(async () => (await infos()).find(i => i.targetId === id)?.title === name);
    return id;
  };
  const one = await open('normal-one'), two = await open('normal-two');
  const c = await at(two);
  for (const type of ['rawKeyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', {type, modifiers: 10, key: 'N', code: 'KeyN', windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78});
  const context = (await infos()).find(i => i.targetId === one).browserContextId;
  const side = await until(async () => (await infos()).find(i => i.url.startsWith('chrome://loafer-sidebar') && i.browserContextId !== context), 10000);
  check(!!side, 'a private window opened');
  const inPrivate = i => i.browserContextId === side?.browserContextId;
  await sleep(1500);
  const first = (await infos()).find(i => i.type === 'page' && inPrivate(i) && !i.url.startsWith('chrome://loafer-'));
  const p = first && await at(first.targetId);
  await p?.send('Page.navigate', {url: `${site}/private-one`});
  await sleep(1000);
  await p?.send('Runtime.evaluate', {expression: `window.open('${site}/private-two', '_blank', 'noopener'), 1`, userGesture: true});
  await sleep(1500);

  const bars = {};
  for (const kind of ['normal', 'private']) {
    const s = kind === 'normal' ? sidebar : await at(side.targetId);
    await s.eval(`document.querySelector('#urlopen').click(), 1`);
    const t = await until(async () => (await infos()).find(i => i.url.startsWith('chrome://loafer-commandbar') && inPrivate(i) === (kind === 'private')));
    bars[kind] = await at(t.targetId);
    await sleep(800);
    await bars[kind].eval(`(async () => { const m = await import('./loafer_commandbar.mojom-webui.js');
        const router = new m.PageCallbackRouter(), h = new m.PageHandlerRemote();
        m.PageHandlerFactory.getRemote().createPageHandler(router.$.bindNewPipeAndPassRemote(), h.$.bindNewPipeAndPassReceiver());
        window.byNumber = h; return 1; })()`);
  }
  const list = async kind => JSON.parse(await bars[kind].eval(`window.byNumber.queryScope('tabs', '').then(r => JSON.stringify(Object.values(r)[0].map(i => ({id: i.id, title: i.title}))))`));
  const tabs = {normal: await list('normal'), private: await list('private')};
  const names = l => l.map(t => t.title).filter(t => /^(normal|private)-/.test(t)).sort().join();
  check(names(tabs.normal) === 'normal-one,normal-two' && names(tabs.private) === 'private-one,private-two',
        `@tabs lists each window's own kind (${names(tabs.normal)} / ${names(tabs.private)})`);
  const visible = async () => {
    const out = [];
    for (const t of (await targets()).filter(t => t.type === 'page' && t.url.startsWith(site))) {
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      if (await c.eval('document.visibilityState') === 'visible') out.push(t.title);
      c.close();
    }
    return out.sort().join();
  };
  const start = await visible();
  check(start === 'normal-two,private-two', `the newest of each on screen to start (${start})`);
  for (const [from, to, title, then] of [['normal', 'private', 'private-one', start], ['private', 'normal', 'normal-one', start],
                                         ['normal', 'normal', 'normal-one', 'normal-one,private-two'], ['private', 'private', 'private-one', 'normal-one,private-one']]) {
    const id = tabs[to].find(t => t.title === title)?.id;
    await bars[from].eval(`window.byNumber.openScopeItem('tabs', ${JSON.stringify(id ?? '')}, false), 1`);
    await sleep(1200);
    const on = await visible();
    check(!!id && on === then, `a ${from} window's bar given the number of ${title}: ${from === to ? 'goes there' : 'stays'} (${on})`);
  }
  pages.close();
}

process.exit(failures ? 1 : 0);
