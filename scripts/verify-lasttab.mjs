#!/usr/bin/env node
// Platforms: linux win
// Closing the last tab keeps the window, whichever way it is closed; closing
// the window itself still quits. One case per fresh browser, because the bug
// this guards against was a crash: Ctrl+W on the last tab added the blank
// placeholder from inside TabStripModel's own close operation and tripped its
// re-entrancy CHECK (LOAF-57). The sidebar's close button took a different
// path through the model and never showed it.
//
//   node scripts/verify-lasttab.mjs <devtools-port> <case>
//   case: tab-x | tab-ctrlw | pin-x | pin-ctrlw | ctrlw-thrice | window-close
const [port, which] = process.argv.slice(2);
if (!port || !which) { console.error('usage: verify-lasttab.mjs <port> <case>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({error: {message: 'closed'}}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
  };
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
const targets = async () => { try { return await (await fetch(`${base}/json/list`)).json(); } catch { return null; } };

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await targets())?.find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, `${which}: sidebar present`); process.exit(1); }
const sc = cdp(sidebar.webSocketDebuggerUrl); await sc.ready; await sc.send('Runtime.enable');
await sleep(2000);  // let the tab list render

const Q = sel => ev(sc, `document.querySelectorAll(${JSON.stringify(sel)}).length`);
const click = sel => ev(sc, `(() => { const x = document.querySelector(${JSON.stringify(sel)});
                                      if (!x) return false; x.click(); return true; })()`);
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(200); }
  return false;
}

// A pin's tab is the one opened through the pin, not any tab on its URL
// (LOAF-60): open it by clicking the pin, then close the starting tab so the
// pin's tab is the last one left.
if (which.startsWith('pin-')) {
  await click('.pinned-list .pin-slot');
  const bound = await until(async () => await Q('.pinned-list .pin-slot.live') === 1);
  await click('.today-list .tab:not(.pin-slot) .x:not(.pin):not(.au)');
  const alone = await until(async () => (await targets()).filter(t => t.type === 'page').length === 1);
  check(bound && alone, `${which}: the only tab left is the pin's own tab`);
}

const pages = (await targets()).filter(t => t.type === 'page');
if (pages.length !== 1) { check(false, `${which}: starts with exactly one tab (has ${pages.length})`); process.exit(1); }
const page = pages[0];

const ctrl = async (key, code, vk, modifiers = 2) => {
  const pc = cdp(page.webSocketDebuggerUrl); await pc.ready;
  for (const type of ['rawKeyDown', 'keyUp']) {
    pc.send('Input.dispatchKeyEvent', {type, modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
    await sleep(50);
  }
};
let label;
switch (which) {
  case 'tab-x':        label = 'last tab closed with its sidebar ✕';
                       check(await click('.tab:not(.pin-slot) .x:not(.pin):not(.au)'), `${which}: found the tab's close button`); break;
  case 'pin-x':        label = "last tab (a pin's tab) closed with the pin row's ✕";
                       check(await click('.pin-slot.live .x.unload'), `${which}: found the pin's close line`); break;
  case 'tab-ctrlw':    label = 'last tab closed with Ctrl+W'; await ctrl('w', 'KeyW', 87); break;
  case 'pin-ctrlw':    label = "last tab (a pin's tab) closed with Ctrl+W"; await ctrl('w', 'KeyW', 87); break;
  // Closing the placeholder empties the strip again. UnloadController had
  // taken the first empty strip as the window closing, and the second one
  // finished that close (LOAF-57). Each Ctrl+W targets the tab of the moment.
  case 'ctrlw-thrice': label = 'Ctrl+W three times in a row';
                       for (let n = 0; n < 3; n++) {
                         const now = (await targets())?.find(t => t.type === 'page');
                         if (!now) break;
                         const pc = cdp(now.webSocketDebuggerUrl); await pc.ready;
                         for (const type of ['rawKeyDown', 'keyUp']) {
                           pc.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87});
                           await sleep(50);
                         }
                         await sleep(2000);
                       }
                       break;
  case 'window-close': label = 'window closed with Ctrl+Shift+W'; await ctrl('W', 'KeyW', 87, 2 | 8); break;
  default: console.error(`unknown case ${which}`); process.exit(2);
}
await sleep(3000);

const after = await targets();
if (which === 'window-close') {
  check(after === null, `${label}: the browser quits`);
} else {
  const left = after?.filter(t => t.type === 'page').map(t => t.url);
  check(after !== null, `${label}: browser still running`);
  // The placeholder URL carries a marker fragment (about:blank#loafer-start)
  // so the session never saves it (LOAF-59).
  check(left?.length === 1 && left[0].startsWith('about:blank'),
        `${label}: window kept with one blank placeholder (${JSON.stringify(left)})`);
  if (after !== null) {
    const rows = await ev(sc, `document.querySelectorAll('.tab:not(.pin-slot)').length`);
    check(rows === 0, `${label}: the placeholder is not listed in the sidebar (${rows} rows)`);
  }
}
process.exit(failures ? 1 : 0);
