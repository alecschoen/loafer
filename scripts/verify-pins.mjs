#!/usr/bin/env node
// Platforms: linux win
// A pin's tab is bound to the pin and stays bound wherever it navigates;
// clicking the pin switches to it without losing your place, "Back to the
// pinned page" takes it back, and a separate tab on the pin's site is not
// claimed (LOAF-60). The row has one button slot: a line (—) while the tab is
// open, which closes it and keeps the pin, and a cross (✕) once it is closed,
// which removes the pin. Unpinning an open pin (right-click) leaves its tab
// open in Today. Before the binding, the sidebar
// paired pins with tabs by origin: browsing to another site dropped the tab
// into Today.
//
// Run against a profile seeded with one pin stored WITHOUT an id (the format
// before pins had ids), so the load-time migration is exercised too: the pin
// can only go live if it was given an id.
//
// Also: away from its page, an open pin's row shows the page's icon beside
// the pin's own, and the way back (LOAF-484); a tab and a pin renamed, a pin
// keeping the name its tab had (LOAF-101); Edit URL… on a pin (LOAF-100); no
// dot after an open pin's title (LOAF-102).
//
//   node scripts/verify-pins.mjs <devtools-port> <pin-url> <other-origin-url>
import http from 'node:http';
import zlib from 'node:zlib';
import {decodePng} from './lib/png.mjs';
const [port, pinUrl, otherUrl] = process.argv.slice(2);
if (!port || !pinUrl || !otherUrl) { console.error('usage: verify-pins.mjs <port> <pin-url> <other-url>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const listeners = [];
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.method) listeners.forEach(l => l(m)); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
    on: l => listeners.push(l),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
async function waitFor(c, expr, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await ev(c, expr)) return true; } catch {} await sleep(200); }
  return false;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await sleep(200); }
  return false;
}
// The open pages. One whose navigation is ready but not yet committed is
// listed with an empty URL for that moment, though its tab is fine: look again
// until it has one (a slow Windows VM, 1.0.1's Release), so no check reads a
// tab half-way. One that stays empty is returned as it is, for its check to
// fail on.
const pages = async () => {
  for (const t0 = Date.now(); ; await sleep(100)) {
    const list = (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === 'page');
    if (list.every(t => t.url) || Date.now() - t0 > 15000) return list;
  }
};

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

const Q = sel => `document.querySelectorAll(${JSON.stringify(sel)}).length`;
const TODAY = '.today-list .tab:not(.pin-slot)';
const LIVE = '.pinned-list .pin-slot.live';
const click = sel => ev(c, `(() => { const x = document.querySelector(${JSON.stringify(sel)}); if (!x) return false; x.click(); return true; })()`);
const pinOrigin = new URL(pinUrl).origin;

await waitFor(c, `${Q('.pinned-list .pin-slot')} === 1 && ${Q(TODAY)} === 1`);
check(await ev(c, Q(LIVE)) === 0, 'seeded pin starts unloaded (no tab is bound to it)');

// 1. Clicking an unloaded pin opens it, bound -- which needs the migrated id.
await click('.pinned-list .pin-slot');
check(await waitFor(c, `${Q(LIVE)} === 1`), 'clicking the unloaded pin opens it and shows it live (the id-less pin was given an id)');
let pinTab = (await pages()).find(t => t.url.startsWith(pinOrigin));
check(!!pinTab, `the pin opened its URL (${pinTab?.url})`);

// 2. Browsing away to another site keeps the tab under the pin.
const away = otherUrl.replace(/\/json\/.*$/, '/json/protocol');
const pc = cdp(pinTab.webSocketDebuggerUrl); await pc.ready;
await pc.send('Page.navigate', {url: away});
await sleep(1500);
check(await waitFor(c, `${Q(LIVE)} === 1 && ${Q(TODAY)} === 1`),
      `after browsing to another site the tab is still the pin's, not in Today (${await ev(c, Q(TODAY))} Today rows)`);
check(await ev(c, Q('.pinned-list .pin-slot .reset')) === 0 &&
      await ev(c, `!document.querySelector('.pinned-list .pin-slot .x.unload').hidden`) &&
      await ev(c, `document.querySelector('.pinned-list .pin-slot .x.remove').hidden`),
      'an open pin shows only the close line (—): no cross, no separate reset button');

// 3. Clicking the pin from another tab switches without resetting.
await click(`${TODAY}`);
await waitFor(c, `${Q('.today-list .tab.active')} === 1`);
await click('.pinned-list .pin-slot');
await waitFor(c, `${Q('.pinned-list .pin-slot.active')} === 1`);
await sleep(800);
pinTab = (await pages()).find(t => t.id === pinTab.id);
check(await ev(c, Q('.pinned-list .pin-slot.active')) === 1 && pinTab?.url === away,
      `clicking the pin switches to its tab and keeps its place (${pinTab?.url})`);

// 4. "Back to the pinned page" (right-click) takes it back to the pinned URL.
await ev(c, `document.querySelector('.pinned-list .pin-slot').dispatchEvent(
                 new MouseEvent('contextmenu', {bubbles: true, clientX: 20, clientY: 20}))`);
const menuReset = await ev(c, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')]
                                   .find(x => x.textContent === 'Back to the pinned page');
                                 if (!b) return false; b.click(); return true; })()`);
await until(async () => {
  pinTab = (await pages()).find(t => t.id === pinTab.id) ?? {id: pinTab.id, url: ''};
  // Not marked away: committed, not only on its way there.
  return pinTab.url === pinUrl && await ev(c, `!document.querySelector('.pinned-list .pin-slot').classList.contains('wandered')`);
}, 30000);
check(menuReset && pinTab?.url === pinUrl, `"Back to the pinned page" returns the pin's tab to the pinned URL (${pinTab?.url})`);

// 4b. Away from its page, the row says so, Zen's way (LOAF-484): the page's
//     icon, a slanted bar, the pin's own icon behind; the icon hovered shows
//     the pin's icon and "Back to the pinned page", Ctrl "Keep this page in
//     a new tab"; a click goes back, a Ctrl-click keeps the page in a tab of
//     its own first. A fragment isn't away; the tab's own Back clears it.
{
  const PS = '.pinned-list .pin-slot';
  const look = () => ev(c, `(() => { const p = document.querySelector('${PS}');
      const [rest, home] = p.querySelectorAll('.ib > .fi');
      const op = e => Number(getComputedStyle(e).opacity);
      const back = p.querySelector('.back');
      const shown = [...back.children].find(x => getComputedStyle(x).display !== 'none');
      return {wandered: p.classList.contains('wandered'), rest: rest.style.backgroundImage,
              home: home.style.backgroundImage, restOp: op(rest), homeOp: op(home),
              bar: getComputedStyle(p.querySelector('.zbar')).display !== 'none' ? op(p.querySelector('.zbar')) : -1,
              back: getComputedStyle(back).display !== 'none' ? op(back) : -1, hint: shown?.textContent,
              lift: new DOMMatrix(getComputedStyle(p.querySelector('.t')).transform).m42,
              active: p.classList.contains('active')}; })()`);
  const has = (img, url) => !!img && (img.includes(encodeURIComponent(url)) || img.includes(url));
  // The pin's tab as DevTools lists it now; on no page if it isn't listed.
  const pinTabNowIs = async () => (await pages()).find(t => t.id === pinTab.id) ?? {id: pinTab.id, url: ''};
  const pinNav = async url => {
    await pc.send('Page.navigate', {url});
    await until(async () => (await pinTabNowIs()).url === url, 30000);
    await sleep(1200);
  };
  const boxAt = () => ev(c, `(() => { const r = document.querySelector('${PS} .ib').getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  const pointer = async (at, modifiers = 0) => {
    await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at, modifiers});
    await sleep(300);
  };
  const press = async (at, modifiers = 0) => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await c.send('Input.dispatchMouseEvent', {type, ...at, modifiers, button: 'left', clickCount: 1});
      await sleep(30);
    }
  };
  const off = {x: 400, y: 5};  // off the rows, so nothing stays hovered

  await pinNav(`${pinUrl}#part`);
  let l = await look();
  check(l && !l.wandered && l.bar === -1 && l.back === -1 && has(l.rest, pinUrl),
        `on its page with a fragment the pin is at home: its own icon, no bar (${JSON.stringify(l)})`);

  await pinNav(away);
  check(await waitFor(c, `document.querySelector('${PS}').classList.contains('wandered')`),
        'browsed to another site, the pin row is marked away');
  l = await look();
  check(l && has(l.rest, away) && has(l.home, pinUrl) && l.restOp === 1 && l.homeOp === 0 && l.bar === 1 && l.back === 0,
        `away: the page's icon at rest, the pin's behind it, the bar shown, no hint (${JSON.stringify(l)})`);

  await pc.send('Runtime.evaluate', {expression: 'history.back()'});
  check(await waitFor(c, `!document.querySelector('${PS}').classList.contains('wandered')`),
        "the tab's own Back to the pinned page clears the mark");

  await pinNav(away);
  await waitFor(c, `document.querySelector('${PS}').classList.contains('wandered')`);
  const at = await boxAt();
  await pointer(at);
  l = await look();
  check(l && l.restOp === 0 && l.homeOp === 1 && l.bar === 0 && Math.abs(l.back - .6) < .01 &&
        l.hint === 'Back to the pinned page' && l.lift === -6,
        `the pointer on its icon: the pin's icon, no bar, the title up 6 px, "Back to the pinned page" at 60% (${JSON.stringify(l)})`);
  await pointer(at, 2);
  l = await look();
  check(l?.hint === 'Keep this page in a new tab', `with Ctrl held the hint reads "Keep this page in a new tab" (${l?.hint})`);
  await pointer(at, 0);
  await press(at);
  // Until the page has committed: between ready and committed, DevTools lists
  // the tab with an empty URL and the row is still marked away. On a slow
  // Windows VM that took longer than the 1.2 s this once slept (1.0.1).
  await until(async () => {
    pinTab = await pinTabNowIs();
    l = await look();
    return pinTab.url === pinUrl && l && !l.wandered && l.active;
  }, 30000);
  check(pinTab?.url === pinUrl && l && !l.wandered && l.active,
        `a click on the icon takes the tab back to the pinned page, shown, the mark gone (${pinTab?.url}, ${JSON.stringify(l)})`);
  await pointer(off);

  const todayBefore = await ev(c, Q(TODAY));
  await pinNav(away);
  await waitFor(c, `document.querySelector('${PS}').classList.contains('wandered')`);
  await pointer(await boxAt(), 2);
  await press(await boxAt(), 2);
  check(await waitFor(c, `${Q(TODAY)} === ${todayBefore + 1}`), 'Ctrl-click on the icon adds a Today tab');
  let copy, copyRow;
  await until(async () => {  // both pages committed, as above
    copy = (await pages()).find(t => t.url === away && t.id !== pinTab.id);
    pinTab = await pinTabNowIs();
    copyRow = await ev(c, `(() => { const r = [...document.querySelectorAll(${JSON.stringify(TODAY)})].at(-1);
        return {active: r.classList.contains('active')}; })()`);
    l = await look();
    return copy && copyRow?.active && pinTab.url === pinUrl && l && !l.wandered && !l.active;
  }, 30000);
  check(!!copy && copyRow?.active && pinTab?.url === pinUrl && l && !l.wandered && !l.active,
        `Ctrl-click keeps the page in a new tab, last in Today and shown, and the pin's tab goes back behind it (copy ${copy?.url}, pin ${pinTab?.url}, ${JSON.stringify(copyRow)})`);
  await pointer(off);
  if (copy) {
    await br.send('Target.closeTarget', {targetId: copy.id});
    await waitFor(c, `${Q(TODAY)} === ${todayBefore}`);
  }
}

// 5. A separate tab on the pin's own site is not claimed by the pin.
await br.send('Target.createTarget', {url: `${pinOrigin}/json/version?separate`});
await sleep(1500);
check(await waitFor(c, `${Q(TODAY)} === 2 && ${Q(LIVE)} === 1`),
      `a separate tab on the pin's site stays in Today (${await ev(c, Q(TODAY))} Today rows, ${await ev(c, Q(LIVE))} live pin)`);

// 6. The line closes the pin's tab and keeps the pin; clicking it reopens
//    the pinned URL fresh.
await click('.pinned-list .pin-slot.live .x.unload');
await sleep(1500);
check(await ev(c, Q('.pinned-list .pin-slot')) === 1 && await ev(c, Q(LIVE)) === 0 &&
      !(await pages()).some(t => t.id === pinTab.id),
      "closing the pin's tab keeps the pin, unloaded");
check(await ev(c, Q(TODAY)) === 2, 'the other tabs are untouched');
check(await ev(c, `document.querySelector('.pinned-list .pin-slot .x.unload').hidden`) &&
      await ev(c, `!document.querySelector('.pinned-list .pin-slot .x.remove').hidden`),
      'a closed pin shows only the cross (✕)');
// LOAF-387: nothing of it faded, the title or the icon (Alec, 2026-10-27):
// the whole row was at 80% since the first pins.
{
  const look = await ev(c, `(() => { const p = document.querySelector('.pinned-list .pin-slot');
      return {row: getComputedStyle(p).opacity, title: getComputedStyle(p.querySelector('.t')).opacity,
              icon: getComputedStyle(p.querySelector('.fi')).opacity}; })()`);
  check(look?.row === '1' && look.title === '1' && look.icon === '1',
        `a closed pin is drawn at full strength, its title and icon (${JSON.stringify(look)})`);
}
await click('.pinned-list .pin-slot');
check(await waitFor(c, `${Q(LIVE)} === 1`) && (await pages()).some(t => t.url === pinUrl),
      'clicking the pin again reopens the pinned URL');

// 7. Unpinning an open pin (right-click) keeps its tab, which moves to Today.
const openBefore = (await pages()).length;
await ev(c, `document.querySelector('.pinned-list .pin-slot').dispatchEvent(
                 new MouseEvent('contextmenu', {bubbles: true, clientX: 20, clientY: 20}))`);
const unpinned = await ev(c, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')]
                                  .find(x => x.textContent === 'Unpin');
                                if (!b) return false; b.click(); return true; })()`);
check(unpinned && await waitFor(c, `${Q('.pinned-list .pin-slot')} === 0 && ${Q(TODAY)} === 3`) &&
      (await pages()).length === openBefore,
      `unpinning an open pin keeps its tab, now in Today (${await ev(c, Q(TODAY))} Today rows, ${(await pages()).length} tabs)`);

// 8. The cross on a closed pin removes it: pin a tab, close it with the line,
//    then remove the pin.
await click('.today-list .tab:not(.pin-slot) .x.pin');
await waitFor(c, `${Q(LIVE)} === 1`);
await click('.pinned-list .pin-slot.live .x.unload');
await waitFor(c, `${Q('.pinned-list .pin-slot')} === 1 && ${Q(LIVE)} === 0`);
const tabsNow = (await pages()).length;
await click('.pinned-list .pin-slot .x.remove');
check(await waitFor(c, `${Q('.pinned-list .pin-slot')} === 0`) && (await pages()).length === tabsNow,
      'the cross on a closed pin removes it and touches no tab');


// --- Renaming, editing a pin's URL, and no dot (LOAF-100, 101, 102) -------------
// Anything the sidebar throws from here on fails the run (LOAF-106): closing
// a field once threw on every save, invisibly.
const thrown = [];
c.on(m => {
  if (m.method === 'Runtime.exceptionThrown') {
    thrown.push(String(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text).split('\n')[0].slice(0, 140));
  }
});
const origin = pinOrigin;
const text = sel => ev(c, `document.querySelector(${JSON.stringify(sel)})?.querySelector('.t')?.textContent.trim()`);
// A Today row by the letter its URL ends with (…?X).
const rowOf = letter => `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.title?.endsWith('?${letter}') ||
    (r.querySelector('.t')?.textContent || '').endsWith('?${letter}'))`;
const PIN = '.pinned-list .pin-slot';
async function menu(rowExpr, label) {
  await ev(c, `(() => { const r = ${rowExpr}; const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return true; })()`);
  await sleep(150);
  return ev(c, `(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(x => x.textContent === ${JSON.stringify(label)});
      if (!b) { document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); return false; } b.click(); return true; })()`);
}
const menuHas = async (rowExpr, label) => {
  await ev(c, `(() => { const r = ${rowExpr}; const b = r.getBoundingClientRect();
      r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: b.left + 20, clientY: b.top + 5})); return true; })()`);
  await sleep(150);
  const has = await ev(c, `[...document.querySelectorAll('.ctx .ctx-item')].some(x => x.textContent === ${JSON.stringify(label)})`);
  await ev(c, `document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
  return has;
};
const dbl = rowExpr => ev(c, `(${rowExpr}).querySelector('.t').dispatchEvent(new MouseEvent('dblclick', {bubbles: true})), 1`);
const field = () => ev(c, `document.querySelector('input.row-edit')?.value ?? null`);
// Types into the open field and presses Enter or Escape.
async function type(value, key = 'Enter') {
  await ev(c, `(() => { const i = document.querySelector('input.row-edit'); i.value = ${JSON.stringify(value)};
      i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', {key: '${key}', bubbles: true})); return true; })()`);
  await sleep(400);
}
const open = async (letter, path = 'version') => {
  await br.send('Target.createTarget', {url: `${origin}/json/${path}?${letter}`});
  return waitFor(c, `!!${rowOf(letter)}`);
};

// A Today tab, renamed from its menu: the row shows the name, the page keeps its title.
await open('T');
check(await menu(rowOf('T'), 'Rename') && (await field())?.endsWith('?T'),
      `Rename opens a field on the row, filled with the title (${await field()})`);
await type('Docs');
check(await waitFor(c, `!!${rowOf('T')} === false && [...document.querySelectorAll(${JSON.stringify(TODAY)})].some(r => r.querySelector('.t').textContent.trim() === 'Docs')`),
      'Enter saves: the row shows the name');
const docsRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim() === 'Docs')`;
let tTab = (await pages()).find(t => t.url.endsWith('?T'));
check(tTab && tTab.title !== 'Docs', `the page itself keeps its own title (${tTab?.title})`);
// It stays when the tab navigates.
{
  const tc = cdp(tTab.webSocketDebuggerUrl); await tc.ready;
  await tc.send('Page.navigate', {url: `${origin}/json/list?T2`});
  await sleep(1500);
}
check(await ev(c, `!!${docsRow}`), 'the name stays when the tab goes to another page');
check(await menu(docsRow, 'Reset name') && await waitFor(c, `!!${rowOf('T2')}`),
      'Reset name brings back the page\'s own title');
// Double-click, and Escape cancels.
await dbl(rowOf('T2'));
check((await field()) !== null, 'double-clicking the title opens the field too');
await type('Nope', 'Escape');
check(await ev(c, `!!${rowOf('T2')} && !document.querySelector('input.row-edit')`), 'Escape cancels: the title is unchanged');
await dbl(rowOf('T2'));
await type('Mail');
const mailRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim() === 'Mail')`;
check(await waitFor(c, `!!${mailRow}`), 'a name saved from the double-click field shows');
await dbl(mailRow);
await type('');
check(await waitFor(c, `!!${rowOf('T2')}`), 'saving an empty name goes back to the page\'s title');

// Pinning a renamed tab keeps the name, on the pin.
await dbl(rowOf('T2'));
await type('Keep');
await waitFor(c, `!!${docsRow.replace("'Docs'", "'Keep'")}`);
await ev(c, `(${docsRow.replace("'Docs'", "'Keep'")}).querySelector('.x.pin').click(), 1`);
check(await waitFor(c, `[...document.querySelectorAll('${PIN}.live')].some(p => p.querySelector('.t').textContent.trim() === 'Keep')`),
      'pinning a renamed tab gives the pin its name');
const pinRow = `[...document.querySelectorAll('${PIN}.live')].find(p => p.querySelector('.t').textContent.trim() === 'Keep')`;

// LOAF-102: no dot after an open pin's title; it still reads as open.
{
  const look = await ev(c, `(() => { const p = ${pinRow}; return {after: getComputedStyle(p.querySelector('.t'), '::after').content,
      dash: !p.querySelector('.x.unload').hidden, opacity: getComputedStyle(p).opacity}; })()`);
  check(look?.after === 'none' && look.dash && look.opacity === '1',
        `an open pin has no dot after its title, and still its dash and full-strength text (${JSON.stringify(look)})`);
}

// A pin renamed, and its name reset.
const pinByName = n => `[...document.querySelectorAll('${PIN}')].find(p => p.querySelector('.t').textContent.trim() === '${n}')`;
check(await menu(pinRow, 'Rename'), 'a pin\'s menu has Rename');
await type('Board');
check(await waitFor(c, `!!${pinByName('Board')}`), 'the pin shows its new name');
check(await menu(pinByName('Board'), 'Reset name') &&
      await waitFor(c, `[...document.querySelectorAll('${PIN}.live')].some(p => p.querySelector('.t').textContent.trim().endsWith('?T2'))`),
      'Reset name on a pin brings back its page\'s title');
const livePin = `document.querySelector('${PIN}.live')`;

// LOAF-100: Edit URL on an open pin still on its pinned page -- the tab
// follows. Typed without a scheme, as the address bar takes it.
const pinTabNow = async () => (await pages()).find(t => /\?(T2|E1|E2|P)$/.test(t.url));
// The pin's tab once it has arrived at |url| (a navigation takes a moment).
const pinTabAt = async url => {
  for (let i = 0; i < 40; i++) {
    const t = await pinTabNow();
    if (t?.url === url) return t;
    await sleep(200);
  }
  return pinTabNow();
};
check(await menu(livePin, 'Edit URL…') && (await field())?.endsWith('/json/list?T2'),
      `Edit URL… opens a field filled with the pin's URL (${await field()})`);
const bare = `${origin.replace(/^https?:\/\//, '')}/json/version?E1`;
await type(bare);
check(await waitFor(c, `!document.querySelector('input.row-edit')`) &&
      await waitFor(c, `${Q(LIVE)} === 1`) && (await pinTabAt(`${origin}/json/version?E1`))?.url === `${origin}/json/version?E1`,
      `the address "${bare}" is taken as ${origin}/json/version?E1, and the pin's tab goes there, still bound (${(await pinTabNow())?.url})`);

// Refused: javascript: and empty. Another pin's URL is not (LOAF-105).
await open('D');
await ev(c, `(${rowOf('D')}).querySelector('.x.pin').click(), 1`);
await waitFor(c, `${Q(LIVE)} === 2`);
// The edited pin: whichever isn't D's.
const e1Pin = `[...document.querySelectorAll('${PIN}')].find(p => !(p.querySelector('.t').textContent || '').trim().endsWith('?D'))`;
await menu(e1Pin, 'Edit URL…');
await type('javascript:alert(1)');
check(await ev(c, `!!document.querySelector('input.row-edit.invalid')`), 'a javascript: URL is refused: the field stays open, outlined red');
await type('');
check(await ev(c, `!!document.querySelector('input.row-edit.invalid')`), 'so is an empty one');
await type('', 'Escape');
check((await pinTabNow())?.url === `${origin}/json/version?E1`, 'nothing changed');

// An unloaded pin: the new URL is what it opens.
await ev(c, `(${e1Pin}).querySelector('.x.unload').click(), 1`);
await waitFor(c, `${Q(LIVE)} === 1`);
await menu(e1Pin, 'Edit URL…');
await type(`${origin}/json/version?E2`);
await ev(c, `(${e1Pin}).click(), 1`);
check(await waitFor(c, `${Q(LIVE)} === 2`) && (await pinTabAt(`${origin}/json/version?E2`))?.url === `${origin}/json/version?E2`,
      `an unloaded pin's edited URL is what clicking it opens (${(await pinTabNow())?.url})`);

// Pin this page: browsed away, the page the tab is on becomes the pin's URL.
{
  const t = await pinTabNow();
  const tc = cdp(t.webSocketDebuggerUrl); await tc.ready;
  await tc.send('Page.navigate', {url: `${origin}/json/list?P`});
  await sleep(1500);
}
const theE = `[...document.querySelectorAll('${PIN}.live')].find(p => !(p.querySelector('.t').textContent || '').endsWith('?D'))`;
check(await menuHas(theE, 'Back to the pinned page') && await menuHas(theE, 'Pin this page'),
      'browsed away, the pin\'s menu offers Pin this page next to Back to the pinned page');
await menu(theE, 'Pin this page');
await sleep(600);
check(!(await menuHas(theE, 'Back to the pinned page')), 'after Pin this page, the tab is on the pinned page: no Back to the pinned page');
await ev(c, `(${theE}).querySelector('.x.unload').click(), 1`);
await waitFor(c, `${Q(LIVE)} === 1`);
const unloadedE = `[...document.querySelectorAll('${PIN}:not(.live)')][0]`;
await ev(c, `(${unloadedE}).click(), 1`);
check(await waitFor(c, `${Q(LIVE)} === 2`) && (await pinTabAt(`${origin}/json/list?P`))?.url === `${origin}/json/list?P`,
      `closed and reopened, the pin opens the page it was pinned to (${(await pinTabNow())?.url})`);

// Two pins may share a URL (LOAF-105). Pin this page onto the page D's pin
// has: accepted, no red flash, and the tab is now on its own pinned page.
{
  const t = await pinTabNow();
  const tc = cdp(t.webSocketDebuggerUrl); await tc.ready;
  await tc.send('Page.navigate', {url: `${origin}/json/version?D`});
  await sleep(1500);
  await until(async () => (await pages()).filter(t => t.url === `${origin}/json/version?D`).length === 2);
}
await ev(c, `window.__refused = false; new MutationObserver(() => { if (document.querySelector('.pin-slot.refused')) window.__refused = true; })
    .observe(document.body, {attributes: true, subtree: true, attributeFilter: ['class']}), 1`);
let awayRow = null;
for (const i of [0, 1]) {
  const r = `[...document.querySelectorAll('${PIN}.live')][${i}]`;
  if (await menuHas(r, 'Pin this page')) { awayRow = r; break; }
}
if (awayRow) await menu(awayRow, 'Pin this page');
await sleep(800);
const flashed = await ev(c, 'window.__refused');
const stillAway = awayRow ? await menuHas(awayRow, 'Back to the pinned page') : true;
check(!!awayRow && !flashed && !stillAway,
      `Pin this page onto another pin's page is accepted: no red flash, and the tab is on its pinned page (flashed: ${flashed}, back offered: ${stillAway})`);

// Edit URL… to another pin's URL is accepted too: away and back.
await menu(`[...document.querySelectorAll('${PIN}.live')][0]`, 'Edit URL…');
await type(`${origin}/json/list?P2`);
await menu(`[...document.querySelectorAll('${PIN}.live')][0]`, 'Edit URL…');
await type(`${origin}/json/version?D`);
check(await ev(c, `!document.querySelector('input.row-edit')`), 'Edit URL… to another pin\'s URL is accepted: the field closes');

// Both pins on ?D, each with a tab of its own.
const dTabs = async () => (await pages()).filter(t => t.url === `${origin}/json/version?D`).map(t => t.id);
await until(async () => (await dTabs()).length === 2);
check(await ev(c, `${Q(PIN)} === 2 && ${Q(LIVE)} === 2`) && (await dTabs()).length === 2,
      `two pins with the same URL, both open, each with its own tab (${await ev(c, Q(LIVE))} live, ${(await dTabs()).length} tabs on it)`);
// Closing one pin's tab leaves the other's.
const before = await dTabs();
await ev(c, `document.querySelector('${PIN}.live .x.unload').click(), 1`);
await waitFor(c, `${Q(LIVE)} === 1`);
const kept = await dTabs();
check(kept.length === 1 && before.includes(kept[0]), 'closing one of them leaves the other pin\'s tab open and bound');
// Reopening the closed one gets a new tab, not the other pin's.
await ev(c, `document.querySelector('${PIN}:not(.live)').click(), 1`);
// The new tab is listed on its URL only once its load commits: on a loaded
// Windows VM that took past 8 s once (the pins section ran 826 s against 39 s
// the run before), and the check read 1 tab. Give it 30 s.
await waitFor(c, `${Q(LIVE)} === 2`, 30000);
await until(async () => (await dTabs()).length === 2, 30000);
const after = await dTabs();
check(await ev(c, `${Q(LIVE)} === 2`) && after.length === 2 && after.includes(kept[0]),
      `clicking the closed one opens a new tab for it; the other pin keeps its own (${after.length} tabs on the URL)`);

// Pinning a Today tab on a URL already pinned makes a third pin.
await open('D');
await ev(c, `(${rowOf('D')}).querySelector('.x.pin').click(), 1`);
check(await waitFor(c, `${Q(PIN)} === 3 && ${Q(LIVE)} === 3`),
      `pinning a tab on an already-pinned URL makes a pin of its own (${await ev(c, Q(PIN))} pins, ${await ev(c, Q(LIVE))} live)`);

// A real double-click (mouse events, as the renderer gets them) on a tab that
// isn't the active one: the first click activates it, and the field still
// opens and keeps the focus -- the activation must not pull it into the page.
await open('X');
await open('Y');
{
  const f6From = async () => {
    const y = (await pages()).find(t => t.url.endsWith('?Y'));
    const yc = cdp(y.webSocketDebuggerUrl); await yc.ready;
    return (await ev(c, 'document.hasFocus()')) ? c : yc;
  };
  for (let i = 0; i < 4 && !(await ev(c, 'document.hasFocus()')); i++) {
    const from = await f6From();
    for (const type of ['rawKeyDown', 'keyUp']) {
      await from.send('Input.dispatchKeyEvent', {type, key: 'F6', code: 'F6', windowsVirtualKeyCode: 117, nativeVirtualKeyCode: 117});
    }
    await sleep(400);
  }
  const at = await ev(c, `(() => { const r = (${rowOf('X')}).querySelector('.t').getBoundingClientRect();
      return {x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2)}; })()`);
  await c.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at});
  for (const n of [1, 2]) {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await c.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', clickCount: n});
      await sleep(30);
    }
  }
  await sleep(800);
  await c.send('Input.insertText', {text: 'Typed'});
  await sleep(200);
  const st = await ev(c, `({active: (${rowOf('X')})?.classList.contains('active'), value: document.querySelector('input.row-edit')?.value,
      focus: document.hasFocus()})`);
  check(st?.active && st.value === 'Typed' && st.focus,
        `a real double-click on an inactive tab activates it and opens the field, which keeps the focus and takes typing (${JSON.stringify(st)})`);
  // Escape with the sidebar focused (LOAF-106): closing the field fires its
  // blur, which used to save what was typed.
  await ev(c, `document.querySelector('input.row-edit').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  await sleep(500);
  const xTitle = await ev(c, `(${rowOf('X')})?.querySelector('.t').textContent.trim() ?? null`);
  check(xTitle !== null && xTitle !== 'Typed', `Escape with the sidebar focused throws away what was typed (${xTitle ?? 'the tab was renamed Typed'})`);
  // Edit URL… with the sidebar focused: Enter saves once, and the field goes.
  const livePinNow = `document.querySelector('${PIN}.live')`;
  await menu(livePinNow, 'Edit URL…');
  await ev(c, `document.querySelector('input.row-edit')?.focus(), 1`);
  await type(`${origin}/json/version?F`);
  check(await ev(c, `!document.querySelector('input.row-edit') && document.hasFocus()`),
        'Edit URL… with the sidebar focused: Enter saves and closes the field');
}

// --- A page pinned while it loads gets its icon (LOAF-491) --------------------------
// Pinned before its icon arrived, the pin asked chrome://favicon2 once,
// got the globe, and never asked again: a pin's URL and label don't change,
// and the sidebar heard nothing of the icon. Only a relaunch drew it. Here
// the page's own server holds its icon back; the tab is pinned at once, as
// Alec does, and the pin's icon must turn into the page's -- read as
// pixels from a screenshot of the sidebar, as the globe is grey.
{
  const crc = b => { const t = Buffer.alloc(4); t.writeUInt32BE(zlib.crc32(b)); return t; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]); };
  const red = (() => { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.concat(Array.from({length: 16}, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array(16).fill([230, 20, 20]).flat())])));
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); })();
  let iconAsked = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/icon.png')) {
      iconAsked++;
      setTimeout(() => { res.writeHead(200, {'Content-Type': 'image/png', 'Cache-Control': 'no-store'}); res.end(red); }, 2500);
      return;
    }
    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end('<!doctype html><title>Slow icon</title><link rel="icon" href="/icon.png"><p>Slow icon</p>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const slow = `http://127.0.0.1:${server.address().port}/slowicon`;
  await br.send('Target.createTarget', {url: slow});
  const rowExpr = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => (r.title || '').includes('/slowicon') || r.textContent.includes('Slow icon'))`;
  await waitFor(c, `!!(${rowExpr})`, 5000);
  const pinned = await ev(c, `(() => { const b = (${rowExpr})?.querySelector('[title="Pin to this space"]'); if (!b) return false; b.click(); return true; })()`);
  const pinExpr = `[...document.querySelectorAll('.pinned-list .pin-slot')].find(r => r.textContent.includes('Slow icon') || (r.title || '').includes('/slowicon'))`;
  const pinnedEarly = pinned && await waitFor(c, `!!(${pinExpr})`, 2000);
  // The icon as drawn: the row's first icon, the one at rest.
  const iconColour = async () => {
    const r = await ev(c, `(() => { const e = (${pinExpr})?.querySelector('.ib > .fi'); if (!e) return null;
        const b = e.getBoundingClientRect(); return {x: b.left, y: b.top, w: b.width, h: b.height}; })()`);
    if (!r || !r.w) return null;
    const shot = await c.send('Page.captureScreenshot', {format: 'png', clip: {x: r.x, y: r.y, width: r.w, height: r.h, scale: 1}});
    if (!shot.result?.data) return null;
    const png = decodePng(Buffer.from(shot.result.data, 'base64'));
    let reds = 0;
    for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
      const [R, G, B] = png.px(x, y);
      if (R > 180 && G < 80 && B < 80) reds++;
    }
    return reds;
  };
  const before = await iconColour();
  let reds = 0;
  await until(async () => (reds = await iconColour() ?? 0) > 20, 10000);
  const drawn = reds > 20 ? '' : await ev(c, `(() => { const e = (${pinExpr})?.querySelector('.ib > .fi');
      return e ? JSON.stringify({key: e.dataset.iconKey, image: e.style.backgroundImage.slice(0, 160)}) : 'no icon'; })()`);
  check(pinnedEarly && iconAsked > 0 && before === 0 && reds > 20,
        `a page pinned before its icon arrived gets the icon on its pin, no relaunch (pinned while loading: ${pinnedEarly}, icon asked ${iconAsked}x, red pixels before ${before}, after ${reds}${drawn ? `; ${drawn}` : ''})`);
  server.close();
}

// --- Ctrl+Shift+T brings a pin's closed tab back to its pin (LOAF-502) ---------
// Chromium's recently closed list took a closed tab's extra data from the
// live tab context, which carried none of Loafer's tags: a pin's tab came
// back as a loose tab in Today, and a renamed tab without its name. Closed
// with Ctrl+W, as a person closes the tab on screen.
{
  const keyTo = async (suffix, key, code, vk, modifiers) => {
    const pg = (await pages()).find(t => t.url.endsWith(suffix)) || (await pages())[0];
    const pk = cdp(pg.webSocketDebuggerUrl); await pk.ready;
    // A key that closes or hides its page may never be answered, and each such
    // send sat out the helper's 60 s: 830 s of the verifier's 900 on Windows.
    // The reply says nothing the checks use; each waits for the key's effect.
    for (const type of ['rawKeyDown', 'keyUp']) {
      await Promise.race([sleep(5000),
        pk.send('Input.dispatchKeyEvent', {type, modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk})]);
    }
    await sleep(1500);
  };
  const ctrlW = suffix => keyTo(suffix, 'w', 'KeyW', 87, 2);
  const reopenClosed = () => keyTo('', 'T', 'KeyT', 84, 2 | 8);
  const urls = async () => (await pages()).map(t => t.url.replace(origin, '')).join(' ');
  // Found by its title once, then by its place: its title follows its tab.
  const byTitle = `[...document.querySelectorAll('.pinned-list .pin-slot')].find(r => (r.querySelector('.t')?.textContent || '').endsWith('?R1'))`;
  await open('R1');
  await ev(c, `(${rowOf('R1')}).querySelector('.x.pin').click(), 1`);
  check(await waitFor(c, `!!(${byTitle}) && (${byTitle}).classList.contains('live')`), 'a tab pinned: its pin open');
  const pinIdx = await ev(c, `(${byTitle}).dataset.pin`);
  const pinRowR = `document.querySelector('.pinned-list .pin-slot[data-pin="${pinIdx}"]')`;
  // Away from its page, so what comes back is told from the pin's own.
  {
    const rTab = (await pages()).find(t => t.url.endsWith('?R1'));
    const rc = cdp(rTab.webSocketDebuggerUrl); await rc.ready;
    await rc.send('Page.navigate', {url: `${origin}/json/list?R2`});
    await sleep(1200);
  }
  const todayBefore = await ev(c, Q(TODAY));
  await ev(c, `(${pinRowR}).click(), 1`);
  await waitFor(c, `(${pinRowR}).classList.contains('active')`);
  await ctrlW('?R2');
  check(await waitFor(c, `!(${pinRowR}).classList.contains('live')`) && !(await pages()).some(t => t.url.endsWith('?R2')),
        `Ctrl+W on the pin's tab, away from its page, closes it, the pin kept (${await urls()})`);
  await reopenClosed();
  check(await waitFor(c, `(${pinRowR}).classList.contains('live')`) && (await pages()).some(t => t.url.endsWith('?R2')) &&
        await ev(c, Q(TODAY)) === todayBefore,
        `Ctrl+Shift+T brings it back on its pin, on the page it left, nothing added to Today (${await ev(c, Q(TODAY))} Today rows, ${todayBefore} before; ${await urls()})`);
  // Closed again and the pin opened by hand first: the page comes back an
  // ordinary tab, as a pin has one tab.
  await ev(c, `(${pinRowR}).click(), 1`);
  await waitFor(c, `(${pinRowR}).classList.contains('active')`);
  await ctrlW('?R2');
  await waitFor(c, `!(${pinRowR}).classList.contains('live')`);
  await ev(c, `(${pinRowR}).click(), 1`);
  await waitFor(c, `(${pinRowR}).classList.contains('live')`);
  await reopenClosed();
  check(await waitFor(c, `${Q(TODAY)} === ${todayBefore + 1}`) && (await pages()).some(t => t.url.endsWith('?R2')) &&
        await ev(c, `(${pinRowR}).classList.contains('live')`),
        `with its pin already open again, Ctrl+Shift+T brings the page back as a tab in Today, the pin keeping its own (${await ev(c, Q(TODAY))} Today rows; ${await urls()})`);
  // A renamed tab keeps its name.
  await open('R3');
  await menu(rowOf('R3'), 'Rename');
  await type('Kept name');
  const keptRow = `[...document.querySelectorAll(${JSON.stringify(TODAY)})].find(r => r.querySelector('.t').textContent.trim() === 'Kept name')`;
  await waitFor(c, `!!(${keptRow})`);
  await ev(c, `(${keptRow}).click(), 1`);
  await waitFor(c, `(${keptRow}).classList.contains('active')`);
  await ctrlW('?R3');
  await waitFor(c, `!(${keptRow})`);
  await reopenClosed();
  check(await waitFor(c, `!!(${keptRow})`),
        `a renamed tab closed and brought back by Ctrl+Shift+T keeps its name (${await ev(c, `[...document.querySelectorAll(${JSON.stringify(TODAY)})].map(r => r.querySelector('.t').textContent.trim()).join(', ')`)})`);
  // Closed from the sidebar, too (Alec, 2026-12-03): its close was never
  // recorded, CLOSE_USER_GESTURE alone. The pin's – first: back on its pin.
  await ev(c, `(${keptRow}).querySelector('.x[title="Close"]').click(), 1`);
  await waitFor(c, `!(${keptRow})`);
  await ev(c, `(${pinRowR}).click(), 1`);
  await waitFor(c, `(${pinRowR}).classList.contains('active')`);
  const todayMinus = await ev(c, Q(TODAY));
  await ev(c, `(${pinRowR}).querySelector('.x.unload').click(), 1`);
  check(await waitFor(c, `!(${pinRowR}).classList.contains('live')`), `the pin's – closes its tab, the pin kept`);
  await reopenClosed();
  check(await waitFor(c, `(${pinRowR}).classList.contains('live')`) && await ev(c, Q(TODAY)) === todayMinus,
        `a pin's tab closed by its – comes back on its pin with Ctrl+Shift+T (${await ev(c, Q(TODAY))} Today rows, ${todayMinus} before)`);
  // A Today tab's ×, and a middle-click: back in Today with its name.
  await open('R4');
  await waitFor(c, `!!(${rowOf('R4')})`);
  await ev(c, `(${rowOf('R4')}).querySelector('.x[title="Close"]').click(), 1`);
  await waitFor(c, `!(${rowOf('R4')})`);
  await reopenClosed();
  check(await waitFor(c, `!!(${rowOf('R4')})`), `a tab closed by its × comes back with Ctrl+Shift+T (${await urls()})`);
  await ev(c, `(${rowOf('R4')}).dispatchEvent(new MouseEvent('auxclick', {button: 1, bubbles: true})), 1`);
  const middleGone = await waitFor(c, `!(${rowOf('R4')})`);
  await reopenClosed();
  check(middleGone && await waitFor(c, `!!(${rowOf('R4')})`), `a tab closed by a middle-click comes back with Ctrl+Shift+T (${await urls()})`);
}

check(thrown.length === 0, `renaming and editing URLs threw nothing in the sidebar (${thrown.length ? thrown.join('; ') : 'clean'})`);

process.exit(failures ? 1 : 0);
