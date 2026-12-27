#!/usr/bin/env node
// Platforms: linux win
// The sidebar rows' Duplicate (LOAF-109) and middle-click, with Undo for a
// removed pin or folder (LOAF-120).
//
// Duplicate: a tab's copy opens right below it, active, with its history and
// its name; a pin's copy is an ordinary tab at the end of Today, on the page
// the pin's tab is on; a pin with no tab opens its URL as one.
// Middle-click: a tab closes; an open pin's tab closes and the pin stays; a
// pin with no tab goes, and a folder goes with everything in it -- each with
// an Undo that puts it back as it was, its tabs bound again. Right-click
// Unpin and Delete folder offer the same Undo; only the last removal can be
// undone. A middle-press on a row never starts autoscroll; a favourite
// ignores a middle-click.
//
// A closed pin dragged into Today becomes a background tab, and over Today
// shows the drop slot and lands where it showed (LOAF-352).
//
//   node scripts/verify-row-actions.mjs <devtools-port> <origin>
// Run by verify-sidebar.sh against a profile seeded with pins, a folder with
// a pin and a subfolder (with a pin of its own), and a favourite.
const [port, origin] = process.argv.slice(2);
if (!port || !origin) { console.error('usage: verify-row-actions.mjs <port> <origin>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(), on: l => listeners.push(l),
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
const pages = async () => (await targets()).filter(t => t.type === 'page' && /^https?:/.test(t.url || ''));
const sidebarT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
if (!sidebarT) { check(false, 'the sidebar is up'); process.exit(1); }
const c = cdp(sidebarT.webSocketDebuggerUrl); await c.ready; await c.send('Runtime.enable');
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const thrown = [];
c.on(m => {
  if (m.method === 'Runtime.exceptionThrown') {
    thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
  }
});
await sleep(1500);

const PIN = '.pinned-list .pin-slot';
const TODAY = '.today-list .tab:not(.pin-slot)';
const Q = sel => c.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const waitFor = (expr, ms) => until(() => c.eval(expr), ms);
// Rows by their shown text.
const pinRow = name => `[...document.querySelectorAll('${PIN}')].find(r => r.querySelector('.t').textContent.trim() === ${JSON.stringify(name)})`;
const folderRow = name => `[...document.querySelectorAll('.pinned-list .folder')].find(r => r.querySelector('.fname').textContent.trim() === ${JSON.stringify(name)})`;
const todayTexts = () => c.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim())`);
const todayActive = () => c.eval(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].findIndex(r => r.classList.contains('active'))`);
// The pinned area, top to bottom: pins by text, folders as [name].
const pinnedOrder = () => c.eval(`[...document.querySelectorAll('.pinned-list > *')].map(r =>
    r.classList.contains('folder') ? '[' + r.querySelector('.fname').textContent.trim() + ']' + (r.dataset.depth || '0')
                                   : r.querySelector('.t').textContent.trim() + (r.dataset.depth || '0')).join(' ')`);
const isLive = name => c.eval(`!!(${pinRow(name)})?.classList.contains('live')`);

async function menu(rowExpr, label) {
  await c.eval(`(() => { const r = ${rowExpr}; const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return true; })()`);
  await sleep(150);
  return c.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent.startsWith(${JSON.stringify(label)}));
      if (!b) { document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); return false; } b.click(); return true; })()`);
}
// A real middle-click, as the renderer gets it, in the row's middle.
async function middle(rowExpr) {
  const at = await c.eval(`(() => { const r = (${rowExpr}).getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  if (!at) return false;
  await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at});
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at, button: 'middle', buttons: 4, clickCount: 1});
  await sleep(40);
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at, button: 'middle', buttons: 0, clickCount: 1});
  await sleep(500);
  return true;
}
const undoShown = () => c.eval(`document.getElementById('undo').hidden ? null : document.querySelector('#undo .undo-what').textContent`);
const undo = () => c.eval(`document.getElementById('undo-btn').click(), 1`);

check(await waitFor(`document.querySelectorAll('${PIN}').length === 4`, 8000),
      `seeded: four pins, one in a folder and one in its subfolder (${await pinnedOrder()})`);
const seeded = await pinnedOrder();

// --- Duplicate (LOAF-109) -------------------------------------------------------------
// An open pin, moved on from its pinned page: the copy is an ordinary tab on
// that page, at the end of Today, and the pin keeps its tab.
await c.eval(`(${pinRow('Alpha')}).click(), 1`);
await waitFor(`!!(${pinRow('Alpha')})?.classList.contains('live')`);
let alphaTab = await until(async () => (await pages()).find(p => p.url.endsWith('?alpha')));
{
  const ac = cdp(alphaTab.webSocketDebuggerUrl); await ac.ready;
  await ac.send('Page.navigate', {url: `${origin}/json/list?alpha2`});
  await until(async () => (await pages()).some(p => p.url.endsWith('?alpha2')));
  ac.close();
}
await menu(pinRow('Alpha'), 'Duplicate');
{
  const copies = await until(async () => { const l = (await pages()).filter(p => p.url.endsWith('?alpha2')); return l.length === 2 ? l : null; });
  const texts = await todayTexts();
  check(!!copies && await isLive('Alpha') && (await todayActive()) === texts.length - 1,
        `an open pin's Duplicate: a second tab on its current page, last in Today and active; the pin keeps its tab (${texts.join(', ')})`);
}
// A pin with no tab: its URL, as an ordinary tab; the pin stays closed.
await menu(pinRow('Delta'), 'Duplicate');
{
  const opened = await until(async () => (await pages()).find(p => p.url.endsWith('?delta')));
  const texts = await todayTexts();
  check(!!opened && !(await isLive('Delta')) && (await todayActive()) === texts.length - 1,
        `a closed pin's Duplicate opens its URL as a tab, last in Today, the pin still closed (${opened?.url})`);
}
// A Today tab with history and a name, with another tab after it: the copy
// goes right below it, not to the end.
{
  const t = (await br.send('Target.createTarget', {url: `${origin}/json/version?tee`})).result.targetId;
  // Listed on its URL only once its load commits: on a loaded Windows VM that
  // took past the 6 s default once, and the find below threw. Wait 30 s, and
  // fail by name rather than with a TypeError if it never shows.
  const teeT = await until(async () => (await pages()).find(p => p.id === t && p.url.endsWith('?tee')), 30000);
  if (!teeT) { check(false, `a new tab on ?tee is listed on its URL (${(await pages()).map(p => p.url).join(' ')})`); process.exit(1); }
  const tc = cdp(teeT.webSocketDebuggerUrl); await tc.ready;
  const entries = async () => (await tc.send('Page.getNavigationHistory')).result?.entries?.length ?? 0;
  // Its first page committed before the next, or that one replaces it and
  // the tab has no history to copy. A count of 1 alone says nothing: while
  // ?tee is still pending the tab has one entry already, its initial blank
  // one, and a navigation from there replaces it -- on a loaded Windows VM
  // the original then had 1 entry (release 1.0.1). So: the one entry is
  // ?tee's, and its document is the page, loaded.
  await until(async () => {
    const h = (await tc.send('Page.getNavigationHistory')).result;
    const e = h?.entries?.[h.currentIndex];
    if (h?.entries?.length !== 1 || !e?.url?.endsWith('?tee')) return false;
    const r = await tc.send('Runtime.evaluate', {expression: `location.href.endsWith('?tee') && document.readyState === 'complete'`, returnByValue: true});
    return r.result?.result?.value === true;
  }, 30000);
  await sleep(300);
  await tc.send('Page.navigate', {url: `${origin}/json/list?tee2`});
  await until(async () => (await pages()).some(p => p.url.endsWith('?tee2')));
  const originalHistory = await until(async () => { const n = await entries(); return n === 2 ? n : 0; }, 5000) || await entries();
  tc.close();
  const teeRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith('?tee2'))`;
  await waitFor(`!!${teeRow}`);
  await menu(teeRow, 'Rename');
  await c.eval(`(() => { const i = document.querySelector('input.row-edit'); i.value = 'Tee';
      i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); return 1; })()`);
  await br.send('Target.createTarget', {url: `${origin}/json/version?zed`});
  await waitFor(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].some(r => r.querySelector('.t').textContent.trim().endsWith('?zed'))`);
  const teeNamed = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim() === 'Tee')`;
  await menu(teeNamed, 'Duplicate');
  const copy = await until(async () => { const l = (await pages()).filter(p => p.url.endsWith('?tee2')); return l.length === 2 ? l.find(p => p.id !== t) : null; });
  const texts = await todayTexts();
  const i = texts.indexOf('Tee');
  // Read once the copy has settled: straight after it opens, under load, it
  // can report only the entry it is loading.
  let history = 0;
  if (copy) {
    const cc = cdp(copy.webSocketDebuggerUrl); await cc.ready;
    await until(async () => {
      history = (await cc.send('Page.getNavigationHistory')).result?.entries?.length ?? 0;
      return history === 2;
    }, 5000);
    cc.close();
  }
  check(i >= 0 && texts[i + 1] === 'Tee' && texts[i + 2]?.endsWith('?zed') && (await todayActive()) === i + 1,
        `a tab's Duplicate opens right below it, active, with its name (${texts.join(', ')})`);
  check(originalHistory === 2 && history === 2,
        `and with its history: it can go back (${history} entries, as the original's ${originalHistory})`);
}

// --- Middle-click (LOAF-120) ------------------------------------------------------------
// The press is taken, so autoscroll never starts in the sidebar.
await c.eval(`window.__md = null; window.addEventListener('mousedown', e => { if (e.button === 1) window.__md = e.defaultPrevented; }), 1`);
{
  const zedRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim().endsWith('?zed'))`;
  await middle(zedRow);
  const gone = await until(async () => !(await pages()).some(p => p.url.endsWith('?zed')));
  check(!!gone && !(await c.eval(`!!${zedRow}`)), 'a middle-click on a tab closes it');
  check(await c.eval('window.__md') === true, 'and its press is taken: no autoscroll in the sidebar');
}
// An open pin: its tab closes, the pin stays.
{
  const before = (await pages()).length;
  await middle(pinRow('Alpha'));
  await waitFor(`!(${pinRow('Alpha')})?.classList.contains('live')`);
  check(!(await isLive('Alpha')) && await c.eval(`!!${pinRow('Alpha')}`) && (await pages()).length === before - 1,
        "a middle-click on an open pin closes its tab and keeps the pin");
}
// The same pin, now closed: it goes, with Undo; Undo puts it back in place.
{
  await middle(pinRow('Alpha'));
  const gone = await waitFor(`!${pinRow('Alpha')}`);
  check(!!gone && await undoShown() === 'Pin removed', `a middle-click on a closed pin removes it and offers Undo (${await undoShown()})`);
  await undo();
  await waitFor(`!!${pinRow('Alpha')}`);
  check(await pinnedOrder() === seeded && await undoShown() === null,
        `Undo puts it back where it was, and the bar goes (${await pinnedOrder()})`);
}
// A folder: gone with its subfolder and pins, the open pin's tab left in
// Today; Undo brings all of it back and the tab is the pin's again.
{
  await c.eval(`(${pinRow('Bravo')}).click(), 1`);
  await waitFor(`!!(${pinRow('Bravo')})?.classList.contains('live')`);
  await middle(folderRow('Work'));
  const gone = await waitFor(`!${folderRow('Work')} && !${folderRow('Deep')} && !${pinRow('Bravo')} && !${pinRow('Charlie')}`);
  const loose = await until(async () => (await todayTexts()).some(t => t.endsWith('?bravo') || t === 'Bravo page'));
  check(!!gone && await undoShown() === 'Folder removed',
        `a middle-click on a folder removes it with its subfolder and pins, at once, and offers Undo (${await pinnedOrder()})`);
  check(!!loose, `the removed pin's open tab stays, in Today (${(await todayTexts()).join(', ')})`);
  await undo();
  await waitFor(`!!${folderRow('Work')}`);
  check(await pinnedOrder() === seeded, `Undo restores the folder, its subfolder and pins, in order (${await pinnedOrder()})`);
  check(!!await until(() => isLive('Bravo')) && !(await todayTexts()).some(t => t.endsWith('?bravo')),
        "and the tab that was open on one of its pins is that pin's again");
}
// Right-click Unpin and Delete folder offer it too; only the last removal
// can be undone.
{
  await menu(pinRow('Delta'), 'Unpin');
  await waitFor(`!${pinRow('Delta')}`);
  check(await undoShown() === 'Pin removed', 'right-click Unpin offers Undo');
  await menu(folderRow('Deep'), 'Delete folder');
  await waitFor(`!${folderRow('Deep')}`);
  check(await undoShown() === 'Folder removed', 'right-click Delete folder offers Undo, in place of the pin\'s');
  await undo();
  await waitFor(`!!${folderRow('Deep')}`);
  await sleep(500);
  check(await c.eval(`!!${folderRow('Deep')} && !!${pinRow('Charlie')} && !${pinRow('Delta')}`),
        'Undo then brings back the folder, the last removal, and not the pin before it');
}
// The bar goes by itself.
{
  await menu(pinRow('Alpha'), 'Unpin');
  await waitFor(`!${pinRow('Alpha')}`);
  const lapsed = await until(async () => (await undoShown()) === null, 7000);
  check(!!lapsed, 'the Undo bar goes by itself after a few seconds');
}
// A pin dragged out into Today (LOAF-121): a closed one becomes a tab of its
// URL, in the background, with the pin's name -- it used to just be deleted.
// Undo gives the pin back with that tab as its tab.
async function dragToToday(rowExpr) {
  const from = await c.eval(`(() => { const r = (${rowExpr}).getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  const to = await c.eval(`(() => { const r = document.querySelector('.today-list').getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 20)}; })()`);
  await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
  await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1});
  for (let i = 1; i <= 12; i++) {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x, y: Math.round(from.y + (to.y - from.y) * i / 12),
                                              button: 'left', buttons: 1});
    await sleep(30);
  }
  await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: from.x, y: to.y, button: 'left', buttons: 0, clickCount: 1});
  await sleep(600);
}
const activeText = () => c.eval(`document.querySelector('.tab.active .t')?.textContent.trim() ?? null`);
{
  const before = await activeText();
  check(!(await isLive('Charlie')), 'Charlie is a closed pin');
  await dragToToday(pinRow('Charlie'));
  const opened = await until(async () => (await pages()).find(p => p.url.endsWith('?charlie')));
  await waitFor(`[...document.querySelectorAll(${JSON.stringify(TODAY)})].some(r => r.querySelector('.t').textContent.trim() === 'Charlie')`);
  check(!!opened && await c.eval(`!${pinRow('Charlie')}`) && (await todayTexts()).at(-1) === 'Charlie',
        `a closed pin dragged into Today becomes a tab of its URL, last in Today, with the pin's name (${(await todayTexts()).join(', ')})`);
  check(await activeText() === before, `in the background: the tab on screen stays (${before} -> ${await activeText()})`);
  check(await undoShown() === 'Pin removed', 'and it offers Undo');
  await undo();
  await waitFor(`!!${pinRow('Charlie')}`);
  check(!!await until(() => isLive('Charlie')) && !(await todayTexts()).includes('Charlie'),
        'Undo gives the pin back, with that tab as its tab');
  // An open pin dragged out: as before, its tab stays, now a Today tab.
  const count = (await pages()).length;
  await dragToToday(pinRow('Bravo'));
  await waitFor(`!${pinRow('Bravo')}`);
  check(await c.eval(`!${pinRow('Bravo')}`) && (await pages()).length === count,
        'an open pin dragged out: the pin goes and its tab stays, no second tab');
  await undo();
  await waitFor(`!!${pinRow('Bravo')}`);
}

// A pin dragged into the middle of Today (LOAF-352): over Today the drop
// slot shows where it will land, as for a tab, and let go its tab lands
// there -- here between Today's first and second rows.
{
  const rows = await todayTexts();
  if (rows.length < 2) {
    check(false, `two tabs in Today to drop between (${rows.join(', ')})`);
  } else {
    const from = await c.eval(`(() => { const r = (${pinRow('Charlie')}).getBoundingClientRect();
        return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
    // Where the slot is: before which of Today's rows (-1: none).
    const slotAt = () => c.eval(`(() => { const list = document.querySelector('.today-list');
        const s = list.querySelector(':scope > .drop-slot');
        if (!s) return -1;
        return [...list.querySelectorAll(':scope > .tab:not(.pin-slot)')].filter(r => !r.classList.contains('drop-slot'))
            .findIndex(r => r.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_PRECEDING); })()`);
    const firstRow = await c.eval(`(() => { const r = document.querySelector(${JSON.stringify(TODAY)}).getBoundingClientRect();
        return Math.round(r.top + 4); })()`);
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...from});
    await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1});
    for (let i = 1; i <= 12; i++) {
      await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x, y: Math.round(from.y + (firstRow - from.y) * i / 12),
                                                button: 'left', buttons: 1});
      await sleep(30);
    }
    // Over Today the slot shows; on down, as a hand moves, until it is
    // before the second row -- the rows below it move down as it shows.
    const shown = await slotAt();
    let y = firstRow, slot = shown;
    for (let i = 0; i < 40 && slot !== 1; i++) {
      y += 4;
      await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x, y, button: 'left', buttons: 1});
      await sleep(40);
      slot = await slotAt();
    }
    const to = {y};
    check(shown >= 0 && slot === 1, `a pin dragged over Today shows the drop slot there, following the pointer, before the second row (${shown} -> ${slot})`);
    // One look everywhere (LOAF-354): a small gap with a line in it.
    const look = await c.eval(`(() => { const s = document.querySelector('.today-list > .drop-slot');
        const a = s && getComputedStyle(s, '::after');
        return s && {h: Math.round(s.getBoundingClientRect().height), line: a.height, outline: getComputedStyle(s).outlineStyle,
                     round: parseFloat(a.borderTopLeftRadius) >= 2, tinted: a.backgroundColor !== getComputedStyle(s).color}; })()`);
    check(look && look.h === 14 && look.line === '4px' && look.round && look.tinted && look.outline === 'none',
          `the drop place is a small gap with a rounded line in the space's shade, no dashed box (${JSON.stringify(look)})`);
    await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: from.x, y: to.y, button: 'left', buttons: 0, clickCount: 1});
    await waitFor(`!${pinRow('Charlie')} && [...document.querySelectorAll(${JSON.stringify(TODAY)})].some(r => r.querySelector('.t').textContent.trim() === 'Charlie')`);
    const after = await todayTexts();
    check(after.indexOf('Charlie') === 1 && !(await c.eval(`!!document.querySelector('.today-list > .drop-slot')`)),
          `let go, its tab lands there, second in Today, and the slot goes (${after.join(', ')})`);
    await undo();
    await waitFor(`!!${pinRow('Charlie')}`);
  }
}

// The pinned area shows the same (LOAF-354): a tab dragged between two pins
// opens the small gap with its line there, and onto a folder's middle the
// folder lights up and the gap opens after its rows, one level in.
{
  const tab = await c.eval(`(() => { const r = document.querySelectorAll(${JSON.stringify(TODAY)})[0].getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  const pins = await c.eval(`[...document.querySelectorAll('.pinned-list > .pin-slot, .pinned-list > .folder')].map(r => {
      const b = r.getBoundingClientRect(); return {t: r.querySelector('.t, .folder-name')?.textContent.trim() || '', folder: r.classList.contains('folder'),
      top: Math.round(b.top), h: Math.round(b.height), x: Math.round(b.left + b.width / 2)}; })`);
  const folder = pins.find(p => p.folder);
  if (!tab || pins.length < 2 || !folder) {
    check(false, `a tab and two pinned rows and a folder to drag over (${JSON.stringify(pins)})`);
  } else {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...tab});
    await c.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...tab, button: 'left', buttons: 1, clickCount: 1});
    const to = {x: pins[1].x, y: pins[1].top + 4};
    for (let i = 1; i <= 14; i++) {
      await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: tab.x, y: Math.round(tab.y + (to.y - tab.y) * i / 14),
                                                button: 'left', buttons: 1});
      await sleep(30);
    }
    await sleep(150);
    const gap = await c.eval(`(() => { const g = document.querySelector('.pinned-list > .drop-gap');
        const a = g && getComputedStyle(g, '::after');
        return g && {h: Math.round(g.getBoundingClientRect().height), line: a.height,
                     round: parseFloat(a.borderTopLeftRadius) >= 2, tinted: a.backgroundColor !== getComputedStyle(g).color,
                     outline: getComputedStyle(document.querySelector('.pinned-list')).outlineStyle}; })()`);
    check(gap && gap.h === 14 && gap.line === '4px' && gap.round && gap.tinted && gap.outline === 'none',
          `a tab over the pinned area: the same small gap with a line, no dashed outline (${JSON.stringify(gap)})`);
    // Onto the folder's middle.
    const f2 = await c.eval(`(() => { const r = [...document.querySelectorAll('.pinned-list > .folder')][0].getBoundingClientRect();
        return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: f2.x, y: Math.round(to.y + (f2.y - to.y) * i / 6), button: 'left', buttons: 1});
      await sleep(40);
    }
    await sleep(150);
    const into = await c.eval(`(() => { const f = document.querySelector('.pinned-list > .folder.drop-into'); const g = document.querySelector('.pinned-list > .drop-gap');
        return {lit: !!f && getComputedStyle(f).backgroundColor !== 'rgba(0, 0, 0, 0)', outline: f ? getComputedStyle(f).outlineStyle : null,
                gapDepth: g ? Number(g.style.getPropertyValue('--depth') || 0) : null,
                folderDepth: f ? Number(f.style.getPropertyValue('--depth') || 0) : null}; })()`);
    check(into.lit && into.outline === 'none' && into.gapDepth === into.folderDepth + 1,
          `onto a folder: it lights up, no dashed outline, and the gap opens inside it (${JSON.stringify(into)})`);
    for (const type of ['rawKeyDown', 'keyUp']) {
      await c.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
    }
    await c.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: tab.x, y: tab.y, button: 'left', buttons: 0, clickCount: 1});
    await sleep(600);
  }
}

// A favourite ignores a middle-click.
{
  const before = (await pages()).length;
  const favs = await Q('.favs .fav');
  await middle(`document.querySelector('.favs .fav')`);
  await sleep(800);
  check(favs === 1 && await Q('.favs .fav') === 1 && (await pages()).length === before,
        'a middle-click on a favourite does nothing');
}

check(thrown.length === 0, `the sidebar threw nothing (${thrown.length ? thrown.join('; ') : 'clean'})`);
process.exit(failures ? 1 : 0);
