#!/usr/bin/env node
// Platforms: linux win
// Drive the Loafer sidebar (chrome://loafer-sidebar.top-chrome) over the
// DevTools protocol and check Phase C behaviour end to end: spaces are
// created, switched and filter the tab list; folders are made in the pinned
// area, and tabs and pins are dragged into and out of them; a tab dropped on
// Pinned becomes a URL slot.
//
//   node scripts/verify-sidebar.mjs <devtools-port>
import {spaceSheet} from './lib/space-sheet.mjs';

const [port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-sidebar.mjs <port>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) listeners.forEach(l => l(m));
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
    on: l => listeners.push(l),
    close: () => ws.close(),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed');
  return r.result?.result?.value;
}
async function waitFor(c, expr, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await ev(c, expr)) return true; } catch {} await sleep(200); }
  throw new Error(`timeout: ${expr}`);
}

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// --- find the sidebar target ------------------------------------------------
let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  const targets = await (await fetch(`${base}/json/list`)).json();
  sidebar = targets.find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(500);
}
check(!!sidebar, `sidebar WebUI target present ${sidebar ? '' : '(is the Loafer shell on?)'}`);
if (!sidebar) { console.log('\nsidebar not found; remaining checks skipped'); process.exit(1); }

const c = cdp(sidebar.webSocketDebuggerUrl);
await c.ready;
await c.send('Runtime.enable');
await c.send('Page.enable');
// prompt()/confirm() from the sidebar are answered here.
let nextPrompt = '';
c.on(m => { if (m.method === 'Page.javascriptDialogOpening') c.send('Page.handleJavaScriptDialog', {accept: true, promptText: nextPrompt}); });

const Q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const QA = (sel) => `document.querySelectorAll(${JSON.stringify(sel)}).length`;
// The ⋯ menu (LOAF-76): open it and pick an item by its label.
// The menu opens once its keys are read (LOAF-316), so the item is waited for.
const menuItem = label => ev(c, `(async () => {
  document.querySelector('#menu').click();
  for (let i = 0; i < 30; i++) {
    const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === ${JSON.stringify(label)});
    if (b) {
      b.click();
      return true;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
})()`);
// Tabs opened in the background: the sidebar keeps focus, so an inline field
// being typed into is not blurred by the new tab.
const browser = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
await browser.ready;
await waitFor(c, `${QA('#spaces .sp[data-space]')} >= 1`);
const initialSpaces = await ev(c, QA('#spaces .sp[data-space]'));
check(initialSpaces >= 1, `default space present (${initialSpaces} space dot(s))`);
check(await ev(c, `${Q('#space-head .space-name')}.textContent.includes('Home')`), 'active space is "Home"');
check(await ev(c, `getComputedStyle(${Q('#space-sheet')}).display`) === 'none', 'the space sheet is hidden until opened');
const sheet = spaceSheet(expr => ev(c, expr));
check(!(await ev(c, `document.body.textContent.includes('\uFF0B')`)), 'no full-width plus glyphs (tofu boxes) in the sidebar');

// --- open two tabs in Home ---------------------------------------------------
await fetch(`${base}/json/new?about:blank`, {method: 'PUT'});
await fetch(`${base}/json/new?about:blank`, {method: 'PUT'});
await waitFor(c, `${QA('.today-list .tab:not(.pin-slot)')} >= 2`);
const homeTabs = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
check(homeTabs >= 2, `new tabs appear in the active space (${homeTabs} rows)`);

// --- the Zen-style layout (LOAF-76, LOAF-75) -----------------------------------
{
  const l = await ev(c, `(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    const body = document.body.getBoundingClientRect();
    const cs = getComputedStyle(document.body);
    const inner = body.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const spaces = [...document.querySelectorAll('#spaces .sp')].map(e => e.getBoundingClientRect());
    const sp = r('#spaces');
    return {
      bar: Math.round(r('#urlchip').width), inner: Math.round(inner),
      barBelowNav: r('#urlchip').top >= r('.navrow').bottom,
      nav: [...document.querySelectorAll('.navrow button')].map(b => b.id),
      foot: [...document.querySelector('footer').children].map(e => e.id),
      dlLeft: Math.round(r('#downloads').left - body.left - parseFloat(cs.paddingLeft)),
      plusRight: Math.round(body.right - parseFloat(cs.paddingRight) - r('#newspace').right),
      spacesMid: spaces.length ? Math.round((spaces[0].left + spaces[spaces.length - 1].right) / 2) : -1,
      barMid: Math.round(sp.left + sp.width / 2),
      first: document.querySelector('.today-list').firstElementChild?.className,
      old: [...document.querySelectorAll('.sec, #newfolder, #settings, #profile, .prof')].length,
      clear: document.querySelector('.divider .clear')?.textContent.trim(),
    };
  })()`);
  check(l.bar === l.inner && l.barBelowNav,
        `the search bar spans the sidebar, under the nav row (${l.bar} of ${l.inner}px)`);
  check(JSON.stringify(l.nav) === '["menu","toggle-sidebar","back","fwd","reload"]',
        `the nav row is ⋯ ▯ ← → ↻ (${l.nav.join(', ')})`);
  // Downloads left, + right, the spaces between (LOAF-312: history's clock went).
  check(JSON.stringify(l.foot) === '["downloads","spaces","newspace"]' && l.dlLeft === 0 && l.plusRight === 0 &&
        Math.abs(l.spacesMid - l.barMid) <= 1,
        `the bottom bar: downloads left, spaces centred, + right (${l.foot.join(', ')}; spaces centre ${l.spacesMid} vs ${l.barMid})`);
  check(l.first === 'newtab' && l.old === 0 && l.clear === 'Clear',
        `"New Tab" heads the list; no TODAY heading, + folder, gear or avatar left; the divider has Clear (${l.first}, ${l.old}, ${l.clear})`);
  await ev(c, `document.querySelector('#menu').click(); true`);
  // Loafer's own (LOAF-316): the strip, zoom, the rows; no More… or Profile.
  const items = await ev(c, `[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`);
  check(JSON.stringify(items) === '["New folder","This page","Your data","Tools","Settings","Help","Quit Loafer"]', `⋯ opens the menu (${JSON.stringify(items)})`);
  // The menu is the space's own colour, not a shade of it (Alec, 2026-09-23).
  // Compared through a probe painted with the space's colour, so both go
  // through the same colour parsing.
  const menuBg = await ev(c, `(() => { const probe = document.createElement('div');
      probe.style.background = 'var(--navy)'; document.body.appendChild(probe);
      const out = {menu: getComputedStyle(document.querySelector('.ctx')).backgroundColor,
                   space: getComputedStyle(probe).backgroundColor};
      probe.remove(); return out; })()`);
  check(menuBg.menu === menuBg.space, `the menu is the space's own colour (${menuBg.menu}, space ${menuBg.space})`);
  await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); true`);
  check(await ev(c, `!document.querySelector('.ctx')`), 'Escape closes the menu');
}

// --- rows are updated in place, not rebuilt (LOAF-37) -----------------------
// Regression guard: render() emptied both lists on every tab update and built
// each row again, so anything live in a row -- focus, a drag, a half-typed
// name -- went with it. The row node itself must survive an update now.
{
  await ev(c, `document.querySelector('.today-list .tab:not(.pin-slot)').loaferMark = 'kept'; true`);
  const rowsBefore = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
  await browser.send('Target.createTarget', {url: 'about:blank', background: true});
  await waitFor(c, `${QA('.today-list .tab:not(.pin-slot)')} === ${rowsBefore + 1}`);
  await ev(c, `document.querySelectorAll('.today-list .tab:not(.pin-slot)')[1].click(); true`);
  await sleep(500);
  check(await ev(c, `[...document.querySelectorAll('.today-list .tab')].some(r => r.loaferMark === 'kept')`),
        'a row keeps its node through a new tab and a tab switch (no rebuild)');
}

// --- the space sheet creates a space (LOAF-73) ------------------------------
// "+" opens it and nothing exists until Create; Cancel and Escape leave the
// spaces as they were. Before the sheet, "+" made a "New space" at once and
// offered an inline rename.
{
  await sheet.openNew();
  const sp = await ev(c, `(() => {
    const s = document.querySelector('#space-sheet');
    return {title: document.querySelector('#sheet-title').textContent, save: document.querySelector('#sheet-save').textContent,
            del: document.querySelector('#sheet-delete').hidden, focused: document.activeElement?.id,
            listHidden: getComputedStyle(document.querySelector('.today-list')).display === 'none',
            // The scrolling body reaches into the sidebar's side padding on
            // purpose (room for the colour dot); it must stay in the window
            // and not overflow itself.
            overflow: (() => { const b = s.querySelector('.sheet-body'); const r = b.getBoundingClientRect();
                               return r.left < 0 || r.right > innerWidth || b.scrollWidth > b.clientWidth ||
                                      document.scrollingElement.scrollWidth > innerWidth; })(),
            scrollLeft: document.scrollingElement.scrollLeft,
            spaces: document.querySelectorAll('#spaces .sp[data-space]').length,
            all: !document.querySelector('#sheet-all').hidden,
            archive: document.querySelector('#archive-hours .val').textContent};
  })()`);
  check(sp.title === 'New space' && sp.save === 'Create' && sp.del && sp.focused === 'sheet-name',
        `+ opens the sheet to create, name field focused (${sp.title} / ${sp.save}, focus ${sp.focused})`);
  // Auto-archive is offered when creating too, never to start (Alec,
  // 2026-10-15).
  check(sp.all && sp.archive === 'never',
        `and with the All spaces auto-archive, "never" by default (${sp.all}, ${sp.archive})`);
  check(sp.spaces === initialSpaces && sp.listHidden, `no space exists yet, and the sheet takes the sidebar (${sp.spaces} spaces)`);
  check(!sp.overflow && sp.scrollLeft === 0, `the sheet fits the sidebar and nothing scrolls sideways (scrollLeft ${sp.scrollLeft})`);
  await sheet.fill({name: 'Nope'});
  await sheet.cancel();
  await sleep(300);
  check(await ev(c, QA('#spaces .sp[data-space]')) === initialSpaces && await ev(c, `${Q('#space-head .space-name')}.textContent.trim()`) === 'Home',
        'Cancel creates nothing');
  await sheet.openNew();
  await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); true`);
  await sleep(300);
  check(await ev(c, `${Q('#space-sheet')}.hidden`) && await ev(c, QA('#spaces .sp[data-space]')) === initialSpaces,
        'Escape closes it and creates nothing');
  await sheet.create('Work', {icon: 'briefcase', color: '#a06cd5', text: 'light'});
  const made = await ev(c, `(() => ({
    n: document.querySelectorAll('#spaces .sp[data-space]').length,
    name: document.querySelector('#space-head .space-name').textContent.trim(),
    icon: document.querySelector('#space-head .glyph')?.dataset.icon,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
    text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim().toLowerCase(),
  }))()`);
  check(made.n === initialSpaces + 1 && made.name === 'Work' && made.icon === 'briefcase' && made.accent === '#a06cd5' && made.text === '#ffffff',
        `Create makes exactly that space, and it is active (${JSON.stringify(made)})`);
}
const workTabsBefore = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
check(workTabsBefore === 0, `switching filters the list: Work shows ${workTabsBefore} tabs (Home had ${homeTabs})`);

// --- a tab opened now lands in Work -------------------------------------------
await fetch(`${base}/json/new?about:blank`, {method: 'PUT'});
await waitFor(c, `${QA('.today-list .tab:not(.pin-slot)')} === 1`);
check(true, 'a tab opened while Work is active shows only in Work');

// --- switch back via the dot --------------------------------------------------
await ev(c, `${Q('#spaces .sp[data-space]')}.click(); true`);
await waitFor(c, `${Q('#space-head .space-name')}.textContent.includes('Home')`);
const homeAgain = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
check(homeAgain === homeTabs + 1, `back in Home: ${homeAgain} tabs (expected ${homeTabs + 1})`);

// --- accent follows the space colour -----------------------------------------
const accent = await ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`);
check(/^#[0-9a-f]{6}$/i.test(accent), `accent variable set from the space (${accent})`);

// --- folders: in the pinned area, holding pins (LOAF-82) -----------------------
const rect = async sel => JSON.parse(await ev(c, `JSON.stringify(${Q(sel)}.getBoundingClientRect())`));
const drag = async (from, to) => {
  const steps = 8;
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1});
  for (let i = 1; i <= steps; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps, button: 'left'});
    await sleep(30);
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1});
};
const mid = r => ({x: r.x + r.width / 2, y: r.y + r.height / 2});
check(await menuItem('New folder'), 'the ⋯ menu has New folder');
await waitFor(c, `!!${Q('.pinned-list .folder.editing input')}`);
check(await ev(c, QA('.today-list .folder')) === 0, 'New folder makes the folder in the pinned area, not in Today');
// A half-typed name survives a tab update (LOAF-37): the editing row is left
// where it is instead of being rescued out of a rebuild.
{
  await ev(c, `${Q('.pinned-list .folder.editing input')}.value = 'Read'; true`);
  const n = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
  await browser.send('Target.createTarget', {url: 'about:blank', background: true});
  await waitFor(c, `${QA('.today-list .tab:not(.pin-slot)')} === ${n + 1}`);
  check(await ev(c, `${Q('.pinned-list .folder.editing input')}?.value === 'Read' &&
                     document.activeElement === ${Q('.pinned-list .folder.editing input')}`),
        'a folder name being typed keeps its text and focus through a tab update');
}
// Naming a folder fits its row: no sideways scroll (LOAF-82). The field at
// its default width, plus the indent, grew a horizontal scrollbar.
check(await ev(c, `[document.body, document.querySelector('.pinned-list'), document.querySelector('.today-list')]
                     .every(l => l.scrollWidth <= l.clientWidth)`),
      'naming a folder makes nothing scroll sideways');
await ev(c, `(() => { const i = ${Q('.pinned-list .folder.editing input')}; i.value = 'Reading'; i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return true; })()`);
await waitFor(c, `${QA('.pinned-list .folder:not(.editing)')} === 1`);
check(await ev(c, QA('.today-list .folder')) === 0, 'folder "Reading" created in the pinned area through the inline row (no dialog)');
const folderId = await ev(c, `${Q('.pinned-list .folder:not(.editing)')}.dataset.folder`);
// How a folder looks (LOAF-82): a folder pictogram, open or closed, in its
// own colour; no count; the name like a tab title.
{
  const look = () => ev(c, `(() => {
    const f = document.querySelector('.pinned-list .folder:not(.editing)');
    const tab = document.querySelector('.today-list .tab:not(.pin-slot) .t');
    const n = f.querySelector('.fname'), i = f.querySelector('.ficon');
    return {icon: !!i?.querySelector('svg'), open: i?.dataset.open, count: !!f.querySelector('.count'),
            twist: !!f.querySelector('.twist, .fdot'), colour: getComputedStyle(i).color,
            name: getComputedStyle(n).fontSize + ' ' + getComputedStyle(n).color,
            tab: getComputedStyle(tab).fontSize + ' ' + getComputedStyle(tab).color};
  })()`);
  let l = await look();
  check(l.icon && l.open === 'true' && !l.count && !l.twist,
        `a folder shows an open-folder pictogram, no arrow, square or count (${JSON.stringify(l)})`);
  check(l.name === l.tab, `a folder's name looks like a tab title (${l.name} vs ${l.tab})`);
  await ev(c, `document.querySelector('.pinned-list .folder:not(.editing)').click(); true`);
  await waitFor(c, `document.querySelector('.pinned-list .folder .ficon')?.dataset.open === 'false'`).catch(() => {});
  l = await look();
  check(l.open === 'false', `closing it shows the closed-folder pictogram (${l.open})`);
  await ev(c, `document.querySelector('.pinned-list .folder:not(.editing)').click(); true`);
  await waitFor(c, `document.querySelector('.pinned-list .folder .ficon')?.dataset.open === 'true'`).catch(() => {});
  // Right-click → Colour: the pictogram takes the colour.
  await ev(c, `(() => { const f = document.querySelector('.pinned-list .folder:not(.editing)'); const r = f.getBoundingClientRect();
      f.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.x + 30, clientY: r.y + 10})); return true; })()`);
  const pick = await ev(c, `(() => { const b = document.querySelectorAll('.ctx .ctx-swatch')[3]; b.click(); return b.title; })()`);
  await waitFor(c, `getComputedStyle(document.querySelector('.pinned-list .folder .ficon')).color !== ${JSON.stringify(l.colour)}`).catch(() => {});
  const got = await ev(c, `(() => { const m = getComputedStyle(document.querySelector('.pinned-list .folder .ficon')).color.match(/\\d+/g);
      return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join(''); })()`);
  check(String(got).toLowerCase() === String(pick).toLowerCase(),
        `right-click → Colour colours the folder's pictogram (${pick} -> ${got})`);
}

// --- menus stay inside the sidebar, shadow and all ----------------------------
// The page ends at the sidebar's edges, so a menu past them was cut off (the
// folder menu, on the left) and so was a shadow reaching past them (a hard
// edge on the right; Alec, 2026-09-24). Open each kind of menu at every
// corner: it keeps 12px from all four edges, and its shadow fits in that.
{
  const opens = {
    folder: `(x, y) => document.querySelector('.pinned-list .folder:not(.editing)').dispatchEvent(
        new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: x, clientY: y}))`,
    tab: `(x, y) => document.querySelector('.today-list .tab:not(.pin-slot)').dispatchEvent(
        new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: x, clientY: y}))`,
    // Empty space's New folder opens only above the divider: its "bottom"
    // corners are the lowest point there.
    pinned: `(x, y) => document.querySelector('.pinned-list').dispatchEvent(
        new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: x,
            clientY: Math.min(y, document.querySelector('.divider').getBoundingClientRect().top - 1)}))`,
  };
  const bad = [];
  let reach = null;
  for (const [kind, open] of Object.entries(opens)) {
    for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const r = await ev(c, `(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
        const x = ${cx} ? innerWidth - 1 : 0, y = ${cy} ? innerHeight - 1 : 0;
        (${open})(x, y);
        const m = document.querySelector('.ctx');
        if (!m) return null;
        const b = m.getBoundingClientRect();
        const out = {left: b.left, top: b.top, right: innerWidth - b.right, bottom: innerHeight - b.bottom,
                     fits: m.scrollWidth <= m.clientWidth + 0.5, shadow: getComputedStyle(m).boxShadow};
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
        return out;
      })()`);
      if (!r) { bad.push(`${kind}: no menu`); continue; }
      const edge = Math.min(r.left, r.top, r.right, r.bottom);
      if (edge < 12 || !r.fits) bad.push(`${kind}@${cx}${cy}: edges ${[r.left, r.top, r.right, r.bottom].map(Math.round)} fits=${r.fits}`);
      reach = r.shadow;
    }
  }
  check(!bad.length, `folder, tab and empty-space menus keep 12px inside the sidebar at every corner${bad.length ? ': ' + bad.join('; ') : ''}`);
  // Each shadow's reach below the menu (offset + blur + spread) and sideways
  // (blur + spread): all within the 12px.
  const parts = String(reach).split(/,(?![^(]*\))/).map(p => (p.match(/-?[\d.]+px/g) || []).map(parseFloat));
  const most = Math.max(...parts.map(([ox = 0, oy = 0, blur = 0, spread = 0]) =>
      Math.max(Math.abs(oy) + blur + spread, Math.abs(ox) + blur + spread)));
  check(most <= 12, `a menu's shadow reaches at most 12px past it (${most}px: ${reach})`);
}

// What the pinned area shows, top to bottom: "p<parent>" for a pin, "f" for
// the folder, "h" for a pin row that is hidden.
const order = () => ev(c, `[...document.querySelectorAll('.pinned-list > .pin-slot, .pinned-list > .folder:not(.editing)')]
    .map(r => r.classList.contains('folder') ? 'f' : 'p' + r.dataset.parent).join(' ')`);
const todayCount = () => ev(c, QA('.today-list .tab:not(.pin-slot)'));
// A URL is pinned once per space, and the tabs so far are all about:blank:
// the drops below use tabs on pages of their own, the newest Today rows.
for (const q of ['a', 'b', 'c']) {
  await browser.send('Target.createTarget', {url: `${base}/json/version?${q}`, background: true});
}
await sleep(1500);
const lastToday = async () => JSON.parse(await ev(c, `JSON.stringify([...document.querySelectorAll('.today-list .tab:not(.pin-slot)')].at(-1).getBoundingClientRect())`));
const inFolder = `.pinned-list .pin-slot[data-parent="${folderId}"]`;
const folderRow = `.pinned-list .folder[data-folder="${folderId}"]`;
{
  // A Today tab dropped on the folder becomes a pin in it, still open.
  const before = await todayCount();
  await drag(mid(await lastToday()), mid(await rect(folderRow)));
  await waitFor(c, `${QA(inFolder)} === 1`).catch(() => {});
  const p = await ev(c, `(() => { const r = document.querySelector(${JSON.stringify(inFolder)});
      return r && {live: r.classList.contains('live'), depth: r.dataset.depth,
                   indent: parseFloat(getComputedStyle(r).paddingLeft) - parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(folderRow)})).paddingLeft)}; })()`);
  check(p?.live && p.depth === '1' && p.indent === 14 && await todayCount() === before - 1,
        `a Today tab dropped on the folder becomes a live pin inside it, indented under it (${JSON.stringify(p)}, Today ${before} -> ${await todayCount()})`);
}
{
  // Dropped on the top of the folder row: a pin before the folder, at the
  // top level -- pins and folders in one order.
  const f = await rect(folderRow);
  await drag(mid(await lastToday()), {x: f.x + f.width / 2, y: f.y + f.height * .12});
  await waitFor(c, `${QA('.pinned-list .pin-slot[data-parent="0"]')} === 1`).catch(() => {});
  const o = await order();
  check(o === `p0 f p${folderId}`, `a tab dropped on the top of the folder row is pinned before the folder (${o})`);
}
{
  // A second pin into the folder, then the top-level pin dragged in too.
  await drag(mid(await lastToday()), mid(await rect(folderRow)));
  await waitFor(c, `${QA(inFolder)} === 2`).catch(() => {});
  await drag(mid(await rect('.pinned-list .pin-slot[data-parent="0"]')), mid(await rect(folderRow)));
  await waitFor(c, `${QA(inFolder)} === 3`).catch(() => {});
  const o = await order();
  check(o === `f p${folderId} p${folderId} p${folderId}`, `a pin dragged onto the folder goes into it (${o})`);
  // And one dragged back out, below everything: the end of the pinned area.
  const firstIn = await ev(c, `${Q(inFolder)}.dataset.pin`);
  const all = await rect('.pinned-list');
  await drag(mid(await rect(inFolder)), {x: all.x + all.width / 2, y: all.bottom + 3});
  await waitFor(c, `${QA(inFolder)} === 2`).catch(() => {});
  const o2 = await order();
  const moved = await ev(c, `document.querySelector('.pinned-list .pin-slot[data-pin="${firstIn}"]')?.dataset.parent`);
  check(o2 === `f p${folderId} p${folderId} p0` && moved === '0',
        `a pin dragged out of the folder, below the last row, goes to the end of the pinned area (${o2})`);
}
{
  // Closing the folder hides its closed pins and keeps its open ones
  // (LOAF-503): the one you are on, and still once another tab is on screen.
  const rows = `[...document.querySelectorAll(${JSON.stringify(inFolder)})]`;
  const states = () => ev(c, `JSON.stringify(${rows}.map(r => r.classList.contains('active') ? 'on screen' : r.classList.contains('live') ? 'open' : 'closed'))`);
  const second = await ev(c, `${rows}[1].dataset.pin`);
  await ev(c, `${rows}[0].click(); true`);
  await waitFor(c, `${rows}[0].classList.contains('active')`).catch(() => {});
  await ev(c, `${rows}[1].querySelector('.x.unload').click(); true`);
  await waitFor(c, `!${rows}[1].classList.contains('live')`).catch(() => {});
  const before = await states();
  await ev(c, `${Q(folderRow)}.click(); true`);
  await waitFor(c, `${Q(folderRow)}.classList.contains('collapsed')`).catch(() => {});
  await sleep(300);
  const shut = await states();
  check(before === '["on screen","closed"]' && shut === '["on screen"]',
        `a closed folder hides its closed pin and keeps the open one you are on (${before} -> ${shut})`);
  await ev(c, `document.querySelector('.today-list .tab:not(.pin-slot)').click(); true`);
  await waitFor(c, `!${rows}[0]?.classList.contains('active')`).catch(() => {});
  await sleep(300);
  const away = await states();
  check(away === '["open"]' && await ev(c, `${Q(folderRow)}.classList.contains('collapsed')`),
        `with another tab on screen, the closed folder still shows its open pin (${away})`);
  // Its closed pin opened again, for what follows: both open.
  await ev(c, `${Q(folderRow)}.click(); true`);
  await waitFor(c, `${QA(inFolder)} === 2`).catch(() => {});
  await ev(c, `document.querySelector('.pinned-list .pin-slot[data-pin="${second}"]').click(); true`);
  await waitFor(c, `${QA(inFolder + '.live')} === 2`).catch(() => {});
  check(await ev(c, QA(inFolder + '.live')) === 2, 'opened again, the folder lists both pins, both open');
}
{
  // Deleting a folder with pins in it: the cross asks twice, then the folder
  // goes with its pins; their tabs stay open, in Today.
  const before = await todayCount();
  await ev(c, `${Q(folderRow + ' .x.del')}.click(); true`);
  await sleep(300);
  const armed = await ev(c, `!!document.querySelector(${JSON.stringify(folderRow + '.armed')})`);
  await ev(c, `${Q(folderRow + ' .x.del')}.click(); true`);
  await waitFor(c, `!${Q(folderRow)}`).catch(() => {});
  const after = {folders: await ev(c, QA('.pinned-list .folder')), pins: await order(), today: await todayCount()};
  check(armed && after.folders === 0 && after.pins === 'p0' && after.today === before + 2,
        `deleting a folder takes a second click, then deletes it and its pins; their tabs stay in Today (${JSON.stringify(after)}, Today was ${before})`);
}

// --- pin: drag a Today tab onto the Pinned list --------------------------------
{
  const before = await ev(c, QA('.pinned-list .pin-slot'));
  const live = await ev(c, QA('.pinned-list .pin-slot.live'));
  await drag(mid(await rect('.today-list .tab:not(.pin-slot)')), mid(await rect('.pinned-list')));
  await waitFor(c, `${QA('.pinned-list .pin-slot')} === ${before + 1}`).then(() => check(true, 'tab dropped on Pinned became a URL slot'))
    .catch(() => check(false, 'tab dropped on Pinned became a URL slot'));
  check(await ev(c, QA('.pinned-list .pin-slot.live')) === live + 1, 'the slot shows as live (its tab is open)');
}

// --- New folder from a real right-click (LOAF-82) ------------------------------
// Real clicks at screen points, not events fired at an element: with pins
// filling the pinned area there was no empty spot in it to right-click, and
// a check that fired the event at the list itself could not see that.
{
  const rightClick = async ({x, y}) => {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
    await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x, y, button: 'right', clickCount: 1});
    await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x, y, button: 'right', clickCount: 1});
    await sleep(200);
    return ev(c, `[...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent)`);
  };
  const escape = () => ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); true`);
  const pick = async label => ev(c, `[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent === ${JSON.stringify(label)})?.click(); true`);
  const nameIt = async name => {
    await waitFor(c, `!!${Q('.pinned-list .folder.editing input')}`).catch(() => {});
    await ev(c, `(() => { const i = ${Q('.pinned-list .folder.editing input')}; i.value = ${JSON.stringify(name)};
                          i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return true; })()`);
  };
  const tree = () => ev(c, `[...document.querySelectorAll('.pinned-list > .pin-slot, .pinned-list > .folder:not(.editing)')]
      .map(r => r.classList.contains('folder') ? 'f' + r.dataset.parent + ':' + r.querySelector('.fname').textContent : 'p' + r.dataset.parent).join(' ')`);
  const rowAt = async sel => mid(await rect(sel));

  // Two pins at the top level; New folder from the first one's menu.
  const t0 = await tree();
  const items = await rightClick(await rowAt('.pinned-list > .pin-slot'));
  await pick('New folder');
  await nameIt('Below');
  await waitFor(c, `[...document.querySelectorAll('.pinned-list .fname')].some(n => n.textContent === 'Below')`).catch(() => {});
  const t1 = await tree();
  check(items.includes('New folder') && t0 === 'p0 p0' && t1 === 'p0 f0:Below p0',
        `a pin's right-click has New folder, and the folder comes right below that pin (${JSON.stringify(items)}; ${t0} -> ${t1})`);
  // A pin inside a folder: the new folder is right below it, inside too.
  const below = await ev(c, `[...document.querySelectorAll('.pinned-list .folder')].find(f => f.textContent.includes('Below')).dataset.folder`);
  const lastPin = JSON.parse(await ev(c, `JSON.stringify([...document.querySelectorAll('.pinned-list > .pin-slot')].at(-1).getBoundingClientRect())`));
  await drag(mid(lastPin), mid(await rect(`.pinned-list .folder[data-folder="${below}"]`)));
  await waitFor(c, `${QA(`.pinned-list .pin-slot[data-parent="${below}"]`)} === 1`).catch(() => {});
  await rightClick(await rowAt(`.pinned-list .pin-slot[data-parent="${below}"]`));
  await pick('New folder');
  await nameIt('Inside');
  await waitFor(c, `[...document.querySelectorAll('.pinned-list .fname')].some(n => n.textContent === 'Inside')`).catch(() => {});
  const t2 = await tree();
  const depth = await ev(c, `[...document.querySelectorAll('.pinned-list .folder')].find(f => f.textContent.includes('Inside'))?.style.getPropertyValue('--depth')`);
  check(t2 === `p0 f0:Below p${below} f${below}:Inside` && depth === '1',
        `from a pin in a folder, the new folder comes right below it, in that folder (${t2}, depth ${depth})`);
  // Empty space above the divider: the gap over the pinned area, and the
  // space-name row's empty width.
  const head = await rect('#space-head'), pinned = await rect('.pinned-list');
  const gap = await rightClick({x: head.x + head.width / 2, y: Math.round((head.bottom + pinned.top) / 2)});
  await escape();
  const name = await rightClick({x: head.right - 10, y: head.y + head.height / 2});
  await escape();
  // The space-name row's menu is the space's own since LOAF-401: New
  // folder first, then "Unload this space" while any of its tabs would
  // unload (LOAF-417: Unload had taken New folder's place).
  check(JSON.stringify(gap) === '["New folder"]' &&
          ['["New folder"]', '["New folder","Unload this space"]'].includes(JSON.stringify(name)),
        `right-clicking empty space above the divider offers New folder, the space name too, first (gap ${JSON.stringify(gap)}, space-name row ${JSON.stringify(name)})`);
  await rightClick({x: head.x + head.width / 2, y: Math.round((head.bottom + pinned.top) / 2)});
  await pick('New folder');
  await nameIt('Last');
  await waitFor(c, `[...document.querySelectorAll('.pinned-list .fname')].some(n => n.textContent === 'Last')`).catch(() => {});
  const t3 = await tree();
  check(t3.endsWith('f0:Last'), `that folder goes at the end of the pinned area (${t3})`);
  // Below the divider, Today's empty space has no menu: no folders there.
  const today = await rect('.today-list');
  const none = await rightClick({x: today.x + today.width / 2, y: today.bottom - 6});
  await escape();
  check(none.length === 0, `right-clicking Today's empty space offers no New folder (${JSON.stringify(none)})`);
}

// --- dragging folders (LOAF-82) ----------------------------------------------
// The pinned area now reads: a pin, Below (a pin and Inside in it), Last.
{
  // Names for folders, "p" for pins, each with its depth: "p0 Below0 p1 ...".
  const tree = () => ev(c, `[...document.querySelectorAll('.pinned-list > .pin-slot, .pinned-list > .folder:not(.editing)')]
      .map(r => (r.classList.contains('folder') ? r.querySelector('.fname').textContent : 'p') + (r.dataset.depth || 0)).join(' ')`);
  const folder = name => `[...document.querySelectorAll('.pinned-list .folder')].find(f => f.querySelector('.fname').textContent === ${JSON.stringify(name)})`;
  const folderRect = async name => JSON.parse(await ev(c, `JSON.stringify(${folder(name)}.getBoundingClientRect())`));
  const collapsed = name => ev(c, `${folder(name)}.classList.contains('collapsed')`);
  const t0 = await tree();
  // An empty folder dragged above a pin: one order for both.
  const pin = await rect('.pinned-list > .pin-slot');
  await drag(mid(await folderRect('Last')), {x: pin.x + pin.width / 2, y: pin.y + pin.height * .2});
  await waitFor(c, `(${folder('Last')}).dataset.pos === '0'`).catch(() => {});
  const t1 = await tree();
  check(t0 === 'p0 Below0 p1 Inside1 Last0' && t1 === 'Last0 p0 Below0 p1 Inside1',
        `a folder dragged above a pin moves there (${t0} -> ${t1})`);
  // A folder with things in it dragged into another: all of it goes along.
  const wasOpen = !(await collapsed('Last'));
  await drag(mid(await folderRect('Below')), mid(await folderRect('Last')));
  await waitFor(c, `(${folder('Below')}).dataset.depth === '1'`).catch(() => {});
  const t2 = await tree();
  check(t2 === 'Last0 Below1 p2 Inside2 p0',
        `a folder dragged onto another goes into it, with its pin and subfolder (${t2})`);
  check(wasOpen && !(await collapsed('Last')) && !(await collapsed('Below')),
        'dropping on a folder does not also open or close it, nor the dragged one');
  // Not into itself: Last dropped on Inside, inside it, changes nothing.
  await drag(mid(await folderRect('Last')), mid(await folderRect('Inside')));
  await sleep(500);
  const t3 = await tree();
  check(t3 === t2, `a folder cannot be dropped into its own subfolder (${t3})`);
  // Dragged out of the pinned area it goes nowhere, and is not deleted.
  const today = await rect('.today-list');
  await drag(mid(await folderRect('Inside')), {x: today.x + today.width / 2, y: today.y + today.height / 2});
  await sleep(500);
  const t4 = await tree();
  check(t4 === t2, `a folder dragged out of the pinned area stays where it was (${t4})`);

  // Renaming a folder (double-click): saved with Enter, dropped with Escape,
  // and nothing thrown either way (LOAF-106: the field closing fired its own
  // blur, which closed it a second time).
  const thrown = [];
  c.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
    }
  });
  const renameTo = async (from, to, key) => {
    await ev(c, `(${folder(from)})?.dispatchEvent(new MouseEvent('dblclick', {bubbles: true})), 1`);
    await ev(c, `(() => { const i = (${folder(from)})?.querySelector('input'); if (!i) return 0; i.value = ${JSON.stringify(to)};
        i.dispatchEvent(new KeyboardEvent('keydown', {key: '${key}', bubbles: true})); return 1; })()`);
    await sleep(500);
  };
  const names = () => ev(c, `[...document.querySelectorAll('.pinned-list .fname')].map(n => n.textContent).join(',')`);
  // The sidebar has the focus here (the drags above were real mouse events),
  // as it does in use -- the case where closing the field fires its blur.
  await renameTo('Inside', 'Renamed', 'Enter');
  const n1 = await names();
  await renameTo('Renamed', 'Nope', 'Escape');
  const n2 = await names();
  check(n1 === 'Last,Below,Renamed', `double-clicking a folder renames it with Enter (${n1})`);
  check(n2 === n1, `Escape leaves the folder's name as it was, not what was typed (${n2})`);
  check(thrown.length === 0, `renaming a folder throws nothing (${thrown.join('; ') || 'clean'})`);
  // Back to its old name, for anything after this.
  await renameTo(n2.includes('Nope') ? 'Nope' : 'Renamed', 'Inside', 'Enter');
}

// --- favorites (phase F): context menu on a tab -> Add to favorites -----------
// Only from the menu: dropping a tab on the row no longer adds it, and with
// no favorites the row takes no room (LOAF-85). The space name then sits
// under the search bar by only their own spacing -- the top bar's bottom
// padding, one body gap and the name's top margin, 20px -- where the empty
// row, a 14px drop strip and a second gap, made it 42.
const favGap = () => ev(c, `(() => { const f = document.querySelector('#favs');
    const px = (sel, prop) => parseFloat(getComputedStyle(document.querySelector(sel))[prop]);
    return {shown: f.getBoundingClientRect().height > 0,
            gap: Math.round(document.querySelector('#space-head').getBoundingClientRect().top -
                            document.querySelector('#urlchip').getBoundingClientRect().bottom),
            own: px('#topbar', 'paddingBottom') + px('body', 'rowGap') + px('#space-head', 'marginTop')}; })()`);
{
  const g = await favGap();
  check(await ev(c, QA('#favs .fav')) === 0 && !g.shown && g.gap === g.own && g.gap <= 20,
        `no favorites: no row, and the space name sits ${g.own}px under the search bar (${JSON.stringify(g)})`);
}
{
  const before = await ev(c, QA('#favs .fav'));
  await ev(c, `(() => { const r = ${Q('.today-list .tab:not(.pin-slot)')}; r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 60, clientY: 300})); return true; })()`);
  await waitFor(c, `!!Array.from(document.querySelectorAll('.ctx-item')).find(b => b.textContent === 'Add to favorites')`);
  await ev(c, `Array.from(document.querySelectorAll('.ctx-item')).find(b => b.textContent === 'Add to favorites').click(); true`);
  await waitFor(c, `${QA('#favs .fav')} === ${before + 1}`).then(() => check(true, 'context menu "Add to favorites" adds a favorite tile'))
    .catch(() => check(false, 'context menu "Add to favorites" adds a favorite tile'));
  check(await ev(c, `!!document.getElementById('archive-hours')`), 'auto-archive selector present in the space sheet');
  check((await favGap()).shown, 'the row comes back with its first favorite');
  // A tab dropped on the row is not made a favorite, and stays a tab.
  const tabs = await ev(c, QA('.today-list .tab:not(.pin-slot)'));
  const t = await rect('.today-list .tab:not(.pin-slot)'), f = await rect('#favs');
  await drag({x: t.x + t.width / 2, y: t.y + t.height / 2}, {x: f.x + f.width / 2, y: f.y + f.height / 2});
  await sleep(800);
  const after = {favs: await ev(c, QA('#favs .fav')), tabs: await ev(c, QA('.today-list .tab:not(.pin-slot)'))};
  check(after.favs === before + 1 && after.tabs === tabs,
        `dropping a tab on the favorites row adds no favorite and leaves the tab (${after.favs} favorites, ${after.tabs} tabs)`);
  // Removing the last one collapses the row again.
  await ev(c, `(() => { const b = document.querySelector('#favs .fav'); const r = b.getBoundingClientRect();
      b.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5}));
      [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.startsWith('Remove'))?.click(); return true; })()`);
  await waitFor(c, `${QA('#favs .fav')} === ${before}`).catch(() => {});
  const g = await favGap();
  check(!g.shown && g.gap === g.own, `removing the last favorite collapses the row (${JSON.stringify(g)})`);
}

// --- editing a space in the sheet (LOAF-73) ---------------------------------
// The space's name opens the same sheet in edit mode, with Save and Delete
// and the window-wide settings; the old popover saved each change at once.
{
  await sheet.openEdit();
  const e = await ev(c, `({title: document.querySelector('#sheet-title').textContent,
                           save: document.querySelector('#sheet-save').textContent,
                           name: document.querySelector('#sheet-name').value,
                           del: !document.querySelector('#sheet-delete').hidden,
                           all: !document.querySelector('#sheet-all').hidden})`);
  check(e.title === 'Edit space' && e.save === 'Save' && e.name === 'Home' && e.del && e.all,
        `the space's name opens the sheet to edit it, with Delete and the All spaces settings (${JSON.stringify(e)})`);
  // Auto-archive is the sidebar's own menu, the current choice marked. It
  // was a native <select> whose popup, Chromium's white list, showed the
  // sidebar's white text as white on white. Escape closes the menu only.
  await ev(c, `document.querySelector('#archive-hours').click(); true`);
  const am = await ev(c, `({items: [...document.querySelectorAll('.ctx .ctx-item')].map(b => b.textContent),
                            on: document.querySelector('.ctx .ctx-item.ctx-on')?.textContent,
                            label: document.querySelector('#archive-hours .val').textContent})`);
  check(JSON.stringify(am.items) === '["never","6 hours","12 hours","a day","3 days"]' && am.on === am.label,
        `auto-archive opens the sidebar's menu with the current choice marked (${am.items.join(' / ')}; marked ${am.on}, shows ${am.label})`);
  await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true})); true`);
  await sleep(200);
  check(await ev(c, `!document.querySelector('.ctx') && document.querySelector('#space-sheet').hidden === false`),
        'Escape closes that menu and leaves the sheet open');
  const pickAt = await ev(c, `(() => { document.querySelector('#archive-hours').click();
      const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === '3 days');
      b.click(); return true; })()`);
  await sleep(600);
  await ev(c, `document.querySelector('#archive-hours').click(); true`);
  const after = await ev(c, `({label: document.querySelector('#archive-hours .val').textContent,
                               on: document.querySelector('.ctx .ctx-item.ctx-on')?.textContent})`);
  await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true})); true`);
  check(pickAt && after.label === '3 days' && after.on === '3 days',
        `picking "3 days" sets it, and the browser's update keeps it (${JSON.stringify(after)})`);
  // A short window: the sheet scrolls rather than squashing its fields, and
  // its scrollbar is thin and themed -- no white track, no arrows (LOAF-81).
  {
    const sb = await ev(c, `(() => {
      document.querySelector('.sheet').style.maxHeight = '260px';
      const b = document.querySelector('.sheet-body'), cs = getComputedStyle(b);
      const out = {scrolls: b.scrollHeight > b.clientHeight,
                   // The styled scrollbar is 5px (LOAF-597); the default is about 15.
                   gutter: b.offsetWidth - b.clientWidth,
                   standard: cs.scrollbarWidth + ' / ' + cs.scrollbarColor,
                   name: Math.round(document.querySelector('#sheet-name').getBoundingClientRect().height)};
      document.querySelector('.sheet').style.maxHeight = '';
      return out;
    })()`);
    check(sb.scrolls && sb.name === 36, `a short sheet scrolls and keeps its fields' size (name field ${sb.name}px)`);
    // The standard properties must stay unset: Chromium ignores the styled
    // scrollbar on an element that sets them.
    check(sb.gutter === 5 && sb.standard === 'auto / auto',
          `its scrollbar is the slim themed one, not the default (${sb.gutter}px; standard properties ${sb.standard})`);
  }
  await sheet.fill({name: 'Base'});
  await sheet.save();
  check(await ev(c, `${Q('#space-head .space-name')}.textContent.trim()`) === 'Base', 'Save renames the space');
  await sheet.edit({name: 'Home'});
}

// --- space icons (LOAF-74) ------------------------------------------------------
// A space's glyph is an "icon:<name>" line icon, an emoji, or nothing (a dot),
// and shows in the header and on the space's pill in the bottom bar.
{
  const glyphs = () => ev(c, `(() => {
    const g = sel => { const x = document.querySelector(sel);
      return x ? {cls: x.className, icon: x.dataset.icon || '', text: x.textContent, svg: !!x.querySelector('svg')} : null; };
    return {head: g('#space-head .space-dot .glyph'), pill: g('#spaces .sp.on .glyph')};
  })()`);
  const show = g => `header ${JSON.stringify(g.head)}, pill ${JSON.stringify(g.pill)}`;
  await sheet.openEdit();
  const pk = await ev(c, `({tab: document.querySelector('#icon-picker .picker-tabs .on')?.dataset.tab,
                            icons: document.querySelectorAll('#icon-picker .pick .glyph.is-icon svg').length})`);
  check(pk.tab === 'icons' && pk.icons === 40, `the picker opens on Icons for an icon space, with the whole set (${pk.tab}, ${pk.icons} icons)`);
  await sheet.fill({icon: 'rocket'});
  await sheet.save();
  await waitFor(c, `!!document.querySelector('#spaces .sp.on .glyph[data-icon="rocket"] svg')`).catch(() => {});
  let g = await glyphs();
  check(g.head?.icon === 'rocket' && g.head.svg && g.pill?.icon === 'rocket' && g.pill.svg,
        `a picked icon shows in the header and on the space's pill (${show(g)})`);

  await sheet.edit({emoji: '🚀'});
  await waitFor(c, `document.querySelector('#spaces .sp.on .glyph')?.textContent === '🚀'`).catch(() => {});
  g = await glyphs();
  check(g.head?.cls.includes('is-emoji') && g.head.text === '🚀' && g.pill?.cls.includes('is-emoji') && g.pill.text === '🚀',
        `a picked emoji shows in both (${show(g)})`);

  await sheet.openEdit();
  await ev(c, `document.querySelector('#icon-picker .picker-tabs .none').click(); true`);
  await sheet.save();
  await waitFor(c, `!!document.querySelector('#spaces .sp.on .glyph.is-dot')`).catch(() => {});
  g = await glyphs();
  check(g.head?.cls.includes('is-dot') && g.pill?.cls.includes('is-dot') && !g.head.text && !g.pill.text,
        `None leaves a dot in both, not a letter (${show(g)})`);
}

// --- a tab update mid-gesture must not kill the drag --------------------------
// Regression guard: renders were held only once the drag turned active, so an
// update landing between pointerdown and the 6 px threshold rebuilt the list,
// orphaned the pressed row, and threw "Cannot read properties of null
// (reading 'insertBefore')" -- the drag died on the spot.
{
  const thrown = [];
  c.on(m => {
    if (m.method === 'Runtime.exceptionThrown') {
      thrown.push(String(m.params?.exceptionDetails?.exception?.description ||
                         m.params?.exceptionDetails?.text).slice(0, 100));
    }
  });
  const box = JSON.parse(await ev(c, `(() => {
    const t = ${Q('.today-list .tab:not(.pin-slot)')};
    const b = t.getBoundingClientRect();
    return JSON.stringify({x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2)});
  })()`));
  const mouse = (type, dy) => c.send('Input.dispatchMouseEvent',
      {type, x: box.x, y: box.y + dy, button: 'left', clickCount: 1, pointerType: 'mouse'});
  await mouse('mousePressed', 0);
  await sleep(60);
  await fetch(`${base}/json/new?about:blank`, {method: 'PUT'});  // the update that used to wipe the row
  await sleep(400);
  await mouse('mouseMoved', 40);
  await sleep(250);
  await mouse('mouseMoved', 80);
  await sleep(250);
  await mouse('mouseReleased', 80);
  await sleep(600);
  check(thrown.length === 0,
        `a tab update between press and drag threshold does not throw (${thrown.join('; ') || 'clean'})`);
  check(await ev(c, `!${Q('.dragging')}`), 'no row left stuck mid-drag');
}

// --- the colour field and presets preview, and only Save keeps them (LOAF-73) --
{
  const accent = () => ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()`);
  const own = await accent();
  await sheet.openEdit();
  // A drag across the field: press near the left, release near the right.
  const f = JSON.parse(await ev(c, `JSON.stringify(document.querySelector('#cfield').getBoundingClientRect())`));
  const at = (fx, fy) => ({x: f.x + f.width * fx, y: f.y + f.height * fy});
  const a = at(0.1, 0.4), b = at(0.62, 0.4);
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...a, button: 'left', clickCount: 1});
  for (let i = 1; i <= 6; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: a.x + (b.x - a.x) * i / 6, y: a.y, button: 'left'});
    await sleep(30);
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...b, button: 'left', clickCount: 1});
  await sleep(300);
  const dragged = await accent();
  const dot = await ev(c, `(() => { const d = document.querySelector('#cdot'); return {hidden: d.hidden, left: parseFloat(d.style.left)}; })()`);
  check(dragged !== own && !dot.hidden && Math.abs(dot.left - 62) < 3,
        `dragging on the colour field changes the draft and the dot follows (${own} -> ${dragged}, dot at ${dot.left}%)`);
  // Dragging on past the right edge keeps the dot at the right. Hue wraps
  // (360 degrees is the left edge's red), and the dot used to be placed back
  // from the colour, so it jumped to the left end (LOAF-73).
  {
    const from = at(0.8, 0.5), past = {x: f.x + f.width + 30, y: f.y + f.height * 0.5};
    await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...from, button: 'left', clickCount: 1});
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x + (past.x - from.x) * i / 6, y: from.y, button: 'left'});
      await sleep(30);
    }
    await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...past, button: 'left', clickCount: 1});
    await sleep(300);
    const end = await ev(c, `parseFloat(document.querySelector('#cdot').style.left)`);
    check(end >= 98, `dragging past the field's right edge keeps the dot at the right (${end}%)`);
  }
  // A pick at the very right edge: the dot hangs half out of the field there,
  // and used to push the sheet into a sideways scrollbar (LOAF-73).
  const edge = at(0.999, 0.5);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await c.send('Input.dispatchMouseEvent', {type, ...edge, button: 'left', clickCount: 1});
  }
  await sleep(300);
  const sideways = await ev(c, `(() => { const b = document.querySelector('.sheet-body');
      return {scroll: b.scrollWidth, client: b.clientWidth}; })()`);
  check(sideways.scroll <= sideways.client,
        `a pick at the field's right edge does not make the sheet scroll sideways (${sideways.scroll} in ${sideways.client}px)`);
  // Every preset has a place on the field and the slider (Alec, 2026-09-23):
  // on the first field -- hue by lightness at one saturation -- black, the
  // greys and the navies had none, and picking one hid the dot.
  const lost = await ev(c, `(async () => {
    const hexOf = el => '#' + getComputedStyle(el).backgroundColor.match(/\\d+/g).slice(0, 3)
        .map(n => (+n).toString(16).padStart(2, '0')).join('');
    const out = [];
    let n = 0;
    for (let page = 0; page < 3; page++) {
      for (const want of [...document.querySelectorAll('#swatches .swatch')].map(b => b.title.toLowerCase())) {
        [...document.querySelectorAll('#swatches .swatch')].find(b => b.title.toLowerCase() === want).click();
        const dot = document.querySelector('#cdot');
        const got = dot.hidden ? 'hidden' : hexOf(dot);
        if (got !== want) out.push(want + ' -> ' + got);
        n++;
      }
      document.querySelector('#preset-next').click();
    }
    return {n, out};
  })()`);
  check(lost.n === 24 && lost.out.length === 0,
        `every preset (${lost.n}) leaves the dot showing, in exactly its colour (${lost.out.join(', ') || 'all'})`);
  // The slider sets lightness: a click at a fifth of the way is dark.
  {
    await ev(c, `[...document.querySelectorAll('#swatches .swatch')][0].click(); true`);
    const sl = JSON.parse(await ev(c, `JSON.stringify(document.querySelector('#lslider').getBoundingClientRect())`));
    const at20 = {x: sl.x + sl.width * 0.2, y: sl.y + sl.height / 2};
    for (const type of ['mousePressed', 'mouseReleased']) {
      await c.send('Input.dispatchMouseEvent', {type, ...at20, button: 'left', clickCount: 1});
    }
    await sleep(200);
    const k = await ev(c, `({knob: parseFloat(document.querySelector('#lknob').style.left),
        lum: (() => { const m = getComputedStyle(document.querySelector('#cdot')).backgroundColor.match(/\\d+/g).map(Number);
                      return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; })()})`);
    check(Math.abs(k.knob - 20) < 2 && k.lum < 0.3,
          `the lightness slider darkens the colour (knob at ${k.knob.toFixed(1)}%, brightness ${k.lum.toFixed(2)})`);
  }
  // In a gradient, the chips choose the end, and a preset changes only it.
  {
    const dots = () => ev(c, `(() => { const hexOf = el => '#' + getComputedStyle(el).backgroundColor.match(/\\d+/g).slice(0, 3)
        .map(n => (+n).toString(16).padStart(2, '0')).join('');
      return {one: hexOf(document.querySelector('#cdot')), two: hexOf(document.querySelector('#cdot2')),
              chips: !document.querySelector('#ends').hidden,
              on: document.querySelector('#ends .end.on')?.dataset.stop}; })()`);
    await ev(c, `document.querySelector('#fill-mode [data-fill="gradient"]').click(); true`);
    const before = await dots();
    const preset = await ev(c, `(() => { const b = [...document.querySelectorAll('#swatches .swatch')]
        .find(x => ![${JSON.stringify(before.one)}, ${JSON.stringify(before.two)}].includes(x.title.toLowerCase()));
      b.click(); return b.title.toLowerCase(); })()`);
    const after2 = await dots();
    check(before.chips && before.on === '2' && after2.two === preset && after2.one === before.one,
          `Gradient shows the chips with end 2 chosen, and a preset changes only end 2 (${JSON.stringify({before, preset, after2})})`);
    await ev(c, `document.querySelector('#ends [data-stop="1"]').click(); true`);
    const preset1 = await ev(c, `(() => { const b = [...document.querySelectorAll('#swatches .swatch')]
        .find(x => ![${JSON.stringify(after2.one)}, ${JSON.stringify(after2.two)}].includes(x.title.toLowerCase()));
      b.click(); return b.title.toLowerCase(); })()`);
    const after1 = await dots();
    check(after1.on === '1' && after1.one === preset1 && after1.two === after2.two,
          `chip 1 chooses the first end, and a preset then changes only it (${JSON.stringify({preset1, after1})})`);
  }
  // Text on a gradient (LOAF-73): ends on the same side of Auto's line keep
  // the one-colour rule; ends on opposite sides get the text that reads
  // better at its worst spot; a gradient no text can read gets a hint, and
  // Fix makes it readable. Auto used to judge the midpoint alone.
  {
    const setEnds = async (one, two) => {
      await ev(c, `document.querySelector('#ends [data-stop="1"]').click(); true`);
      await sheet.pickColor(one);
      await ev(c, `document.querySelector('#ends [data-stop="2"]').click(); true`);
      await sheet.pickColor(two);
    };
    const state = () => ev(c, `(() => {
      const lum = h => { const v = i => { const x = parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255;
                                          return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
                         return 0.2126 * v(0) + 0.7152 * v(1) + 0.0722 * v(2); };
      const cr = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
      const hexOf = el => '#' + getComputedStyle(el).backgroundColor.match(/\\d+/g).slice(0, 3)
          .map(n => (+n).toString(16).padStart(2, '0')).join('');
      const text = getComputedStyle(document.documentElement).getPropertyValue('--text').trim().toLowerCase();
      const one = hexOf(document.querySelector('#cdot')), two = hexOf(document.querySelector('#cdot2'));
      return {text, one, two, worst: +Math.min(cr(text, one), cr(text, two)).toFixed(2),
              hint: !document.querySelector('#contrast-hint').hidden,
              msg: document.querySelector('#contrast-hint .msg').textContent};
    })()`);
    await ev(c, `document.querySelector('#text-mode [data-mode="auto"]').click(); true`);
    await setEnds('#5b8def', '#3d5a80');
    let t = await state();
    check(t.text === '#ffffff' && !t.hint,
          `a gradient with both ends on the light-text side keeps Auto's light text, no hint (${JSON.stringify(t)})`);
    await setEnds('#D7DEE8', '#3d5a80');
    t = await state();
    check(t.text === '#0e1621' && t.worst >= 2.1 && !t.hint,
          `ends on opposite sides get the text that reads better at its worst end (${JSON.stringify(t)})`);
    await setEnds('#D7DEE8', '#14171C');
    t = await state();
    check(t.hint && /top/.test(t.msg), `a gradient no text colour can read shows the hint, naming the end (${JSON.stringify(t)})`);
    await ev(c, `document.querySelector('#contrast-fix').click(); true`);
    await sleep(200);
    const fixed = await state();
    check(!fixed.hint && fixed.worst >= 3 && fixed.two === t.two,
          `Fix changes only the weak end, and the text then reads at both ends (${JSON.stringify(fixed)})`);
  }
  await sheet.cancel();
  check(await accent() === own, `Cancel puts the space's own colour back (${await accent()})`);

  const want = String(await ev(c, `(() => { const sw = document.querySelectorAll('#swatches .swatch')[3]; return sw.title; })()`)).toLowerCase();
  await sheet.edit({color: want});
  await sleep(300);
  check(await accent() === want, `a saved preset colour sticks (${want} -> ${await accent()})`);
  // The panel shows the colour without painting it: the page is see-through
  // and the window paints the space's colour behind it (LOAF-73), which
  // verify-window-colour.mjs reads in pixels.
  const bg = await ev(c, `getComputedStyle(document.body).backgroundColor + ' / ' + getComputedStyle(document.documentElement).backgroundColor`);
  check(bg === 'rgba(0, 0, 0, 0) / rgba(0, 0, 0, 0)', `the sidebar page is see-through, so the window's colour shows (${bg})`);
  await sheet.openEdit();
  const pages = [];
  for (let i = 0; i < 3; i++) {
    pages.push(await ev(c, `[...document.querySelectorAll('#swatches .swatch')].map(s => s.title.toLowerCase()).join(',')`));
    await ev(c, `document.querySelector('#preset-next').click(); true`);
  }
  // The sheet opens on the page holding the space's colour, so any page can
  // come first; what matters is three different pages, one of them the
  // neutrals and navies.
  check(new Set(pages).size === 3 && pages.some(pg => pg.includes('#232e3e')),
        `the presets come in three pages, the last with the neutrals and navies (${pages.map(p => p.split(',').length).join('/')})`);
  await sheet.cancel();
}

// --- the ⋯ menu's Settings opens Loafer's Settings window (LOAF-190) ---------
{
  await menuItem('Settings');
  let found = null;
  for (let i = 0; i < 20 && !found; i++) {
    const targets = await (await fetch(`${base}/json/list`)).json();
    found = targets.find(t => (t.url || '').startsWith('chrome://loafer-settings'));
    if (!found) await sleep(300);
  }
  check(!!found, '⋯ > Settings opens the Settings window');
  // Shut again by its own button, so the checks after have the window. Its
  // page may not be built yet when its target appears -- the Release build
  // gets there first (LOAF-197) -- so wait for the button.
  if (found) {
    const sc = cdp(found.webSocketDebuggerUrl);
    await sc.ready;
    let closed = false;
    try {
      await waitFor(sc, `!!document.querySelector('#wc-close')`, 10000);
      await ev(sc, `document.querySelector('#wc-close').click(); true`);
      closed = true;
    } catch {}
    check(closed, 'and its close button shuts it');
    sc.close();
    await sleep(800);
  }
}

// --- command bar (phase D): the URL chip opens it; typing gets real matches ---
// The address opens it; the sliders button beside it is the site controls.
await ev(c, `${Q('#urlopen')}.click(); true`);
let bar = null;
for (let i = 0; i < 30 && !bar; i++) {
  const targets = await (await fetch(`${base}/json/list`)).json();
  bar = targets.find(t => (t.url || '').startsWith('chrome://loafer-commandbar'));
  if (!bar) await sleep(300);
}
check(!!bar, 'URL chip opened the command bar (WebUI target present)');
if (bar) {
  const b = cdp(bar.webSocketDebuggerUrl);
  await b.ready;
  await b.send('Runtime.enable');
  try {
    await waitFor(b, `!!document.getElementById('input')`);
    // The module script may not have attached its listeners yet when the
    // input element first exists; re-dispatch until results show.
    let got = false;
    for (let i = 0; i < 12 && !got; i++) {
      await ev(b, `(() => { const i = document.getElementById('input'); i.value = 'loafer://se'; i.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`);
      await sleep(500);
      got = (await ev(b, `document.querySelectorAll('#results .match').length`)) >= 1;
    }
    check(got, 'command bar produced results');
    const vw = await ev(b, 'window.innerWidth');
    check(vw >= 600, `command bar bubble is full size (viewport ${vw} px wide)`);
    const texts = await ev(b, `Array.from(document.querySelectorAll('#results .match .main')).map(e => e.textContent)`);
    check(texts.some(t => t.startsWith('loafer://')), `command bar shows real matches for "loafer://se" (${JSON.stringify(texts.slice(0, 3))})`);
    check(!texts.some(t => t.startsWith('chrome://')), 'no chrome:// shown in command bar results');
  } catch (e) {
    check(false, `command bar interaction: ${e.message}`);
  }
  b.close();
}

// --- the top strip drags the window (LOAF-61) --------------------------------
// The page marks its top rows app-region: drag, and every button in them
// no-drag; BrowserView turns those areas into window caption. The OS-level
// move itself cannot be driven from here: DevTools input goes straight to the
// page and never meets the browser's hit test.
{
  const regions = await ev(c, `(() => {
    const r = el => getComputedStyle(el).getPropertyValue('app-region') ||
                    getComputedStyle(el).getPropertyValue('-webkit-app-region');
    const bar = document.querySelector('.topbar');
    const b = bar.getBoundingClientRect();
    const buttons = [...bar.querySelectorAll('button')].map(r);
    return {bar: r(bar), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), vw: innerWidth, buttons};
  })()`);
  check(regions.bar === 'drag' && regions.x === 0 && regions.y === 0 && regions.w === regions.vw,
        `the whole top bar is a drag area, edge to edge from the top (${regions.bar} at ${regions.x},${regions.y}, ${regions.w} of ${regions.vw}px wide)`);
  check(regions.buttons.length > 0 && regions.buttons.every(v => v === 'no-drag'),
        `every button in it stays clickable: no-drag (${regions.buttons.length} buttons, ${JSON.stringify([...new Set(regions.buttons)])})`);
  // The window buttons light up together, and stay lit between them (LOAF-591):
  // a gap that belongs to the drag area gets no pointer, and put them out.
  const near = await ev(c, `(() => {
    const box = document.querySelector('#wincontrols');
    if (!box.offsetWidth) return null;
    const r = [...box.children].map(b => b.getBoundingClientRect());
    const y = r[0].y + r[0].height / 2, end = r.at(-1).right;
    const at = [[r[0].x - 7, y], [r[0].right + 4, y], [r[1].right + 4, y], [end + 5, y], [r[1].x + 5, r[0].y - 7], [r[1].x + 5, r[0].bottom + 7]];
    return {region: getComputedStyle(box).getPropertyValue('app-region'), on: at.map(([x, y]) => box.contains(document.elementFromPoint(x, y)))};
  })()`);
  check(!near || (near.region === 'no-drag' && near.on.every(Boolean)),
        near ? `the gaps between the window buttons, and just around them, are the buttons' (${near.region}, ${near.on})`
             : 'the frame draws the window buttons here');
}

// --- ▯ hides the sidebar, and toggles it back (LOAF-76) ----------------------
// Measured from the page on screen: its viewport takes the sidebar's width.
// Bringing it back with Ctrl+S cannot be driven from here. DevTools key events
// sent to a page by an untrusted client (this one) are marked
// skip_if_unhandled, so an unreserved shortcut the page ignores never reaches
// the browser's accelerators (content/browser/devtools/protocol/input_handler.cc),
// and the hidden sidebar receives no input at all. Ctrl+S itself is covered
// by verify-sidebar-keys.mjs, from the sidebar; here the button's own handler
// is called again from script -- the same pref flip Ctrl+S makes.
{
  let page = null;
  for (const t of (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === 'page')) {
    const pc = cdp(t.webSocketDebuggerUrl);
    await pc.ready;
    if (await ev(pc, `document.visibilityState === 'visible'`)) { page = pc; break; }
    pc.close();
  }
  if (!page) {
    check(false, 'a visible page to measure the sidebar toggle against');
  } else {
    const w0 = await ev(page, 'innerWidth');
    await ev(c, `${Q('#toggle-sidebar')}.click(); true`);
    await sleep(1200);
    const w1 = await ev(page, 'innerWidth');
    check(w1 >= w0 + 150, `▯ hides the sidebar: the page grows from ${w0} to ${w1}px`);
    await ev(c, `${Q('#toggle-sidebar')}.click(); true`);
    await sleep(1200);
    const w2 = await ev(page, 'innerWidth');
    check(Math.abs(w2 - w0) <= 1, `toggling again brings it back (${w2}px, was ${w0})`);
    page.close();
  }
}

// --- keyboard focus (LOAF-79) --------------------------------------------------
// A ring in the text colour on keyboard focus, none after a click; a menu
// opened from the keyboard takes the focus to its first item, ↓ moves it,
// and Escape gives it back to the button that opened it. Real key and mouse
// events, as the renderer gets them.
{
  // Enter carries its text, as a real keyboard's does: a button activates on
  // the keypress that makes, not on the bare key-down.
  const key = async (k, code, vk) => {
    const text = k === 'Enter' ? '\r' : undefined;
    await c.send('Input.dispatchKeyEvent', {type: text ? 'keyDown' : 'rawKeyDown', key: k, code, text,
                                            windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await c.send('Input.dispatchKeyEvent', {type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await sleep(150);
  };
  const focused = () => ev(c, `(() => { const a = document.activeElement; const s = getComputedStyle(a);
      return {id: a.id, cls: a.className, visible: a.matches(':focus-visible'), style: s.outlineStyle, color: s.outlineColor}; })()`);
  // A click on the page's own background, then Tab: the keyboard moves the focus.
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: 120, y: 700, button: 'left', clickCount: 1});
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: 120, y: 700, button: 'left', clickCount: 1});
  await key('Tab', 'Tab', 9);
  const k = await focused();
  const text = await ev(c, `getComputedStyle(document.documentElement).getPropertyValue('--text').trim()`);
  check(k.visible && k.style === 'solid' && /rgba?\(.*0\.6\)|color-mix|\/ 0\.6/.test(k.color),
        `Tab shows the themed ring: solid, the text colour at 60% (${JSON.stringify(k)}, --text ${text})`);
  // A mouse click on a button: focused, but no ring.
  const fwd = JSON.parse(await ev(c, `JSON.stringify(document.querySelector('#fwd').getBoundingClientRect())`));
  const at = {x: Math.round(fwd.x + fwd.width / 2), y: Math.round(fwd.y + fwd.height / 2)};
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at, button: 'left', clickCount: 1});
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at, button: 'left', clickCount: 1});
  await sleep(150);
  const m = await focused();
  check(!m.visible && m.style === 'none', `a mouse click shows no ring (${JSON.stringify(m)})`);
  // ⋯ from the keyboard.
  await ev(c, `document.querySelector('#menu').focus(), 1`);
  await key('Enter', 'Enter', 13);
  await sleep(200);
  // The strip's buttons first, then the zoom row's and the rows (LOAF-316).
  const walk = `[...document.querySelectorAll('.ctx .ctx-item:not(:disabled), .ctx .ctx-sbtn, .ctx .ctx-zbtn:not(:disabled)')]`;
  const first = await ev(c, `(() => { const items = ${walk};
      return {open: !!document.querySelector('.ctx'), first: items.indexOf(document.activeElement)}; })()`);
  check(first.open && first.first === 0, `Enter on ⋯ opens its menu with the first item focused (${JSON.stringify(first)})`);
  await key('ArrowDown', 'ArrowDown', 40);
  const second = await ev(c, `${walk}.indexOf(document.activeElement)`);
  check(second === 1, `↓ moves to the next item (${second})`);
  await key('Escape', 'Escape', 27);
  const back = await ev(c, `({open: !!document.querySelector('.ctx'), id: document.activeElement.id})`);
  check(!back.open && back.id === 'menu', `Escape closes it and puts the focus back on ⋯ (${JSON.stringify(back)})`);
}

browser.close();
c.close();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall sidebar checks passed');
process.exit(failures ? 1 : 0);
