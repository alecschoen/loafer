#!/usr/bin/env node
// Platforms: linux win
// The sidebar's menus close when you click elsewhere -- in the web page too
// (LOAF-95). They are elements in the sidebar's own page; a click in the web
// page never reaches that document, it only takes the focus away from it, so
// that is what closes them now.
//
//   node scripts/verify-menu-dismiss.mjs <devtools-port>
// Run by verify-sidebar.sh against a launch with an http page open.
//
// The focus moves the way a click moves it, but by F6 (Chromium's "next
// pane"): DevTools' mouse events go straight into one page and move no
// focus, and UI DevTools' only reach views, not the page inside a web view.
// The sidebar's document.hasFocus() shows it really moved.
//
// And the focus never reaches the page by keyboard traversal from the
// sidebar (LOAF-174): with a page whose "Skip to content" link shows only
// on keyboard focus, hiding the sidebar with the focus in it (Ctrl+S) and
// Tab or Shift+Tab round the sidebar leave the link unfocused and hidden.
// Tab goes round inside the sidebar; F6 still goes to the page.
const [port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-menu-dismiss.mjs <port>'); process.exit(2); }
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
async function until(fn, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const sidebarTarget = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 10000);
const pageTarget = await until(async () => (await targets()).find(t => t.type === 'page' && /^https?:/.test(t.url || '')), 10000);
if (!sidebarTarget || !pageTarget) { check(false, 'the sidebar and a web page are up'); process.exit(1); }
const sidebar = cdp(sidebarTarget.webSocketDebuggerUrl); await sidebar.ready;
const page = cdp(pageTarget.webSocketDebuggerUrl); await page.ready;
await sleep(1500);

// In the win11 VM (LOAF-473), F6 and Ctrl+S are real keys, typed in its
// session. DevTools' F6 there moves the focus (the page's hasFocus() turns
// true) but leaves the sidebar's hasFocus() true too, so nothing could tell
// where it went; with real keys each reads as it should (checked by hand:
// F6 back and forth, Ctrl+S, and a key typed after landing in the page).
const WINDOWS = /Windows/.test((await (await fetch(`${base}/json/version`)).json())['User-Agent'] || '');
async function realKeys(keys) {
  const {probe} = await import('./win/pointer.mjs');
  await probe(`Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.SendKeys]::SendWait('${keys}'); Out-Json @{typed = $true}`);
}

// F6 through whichever page has the focus: unhandled there, the browser
// moves the focus to the next pane.
//
// The key-down alone. DevTools focuses the page it sends a key to, first,
// key by key (InputInjector::InjectKeyboardEvent): a key-up after the
// key-down has moved the focus hands it straight back to the page it left
// -- a blur and at once a focus there, its hasFocus() true beside the
// page's. Which reading won was down to timing: Chromium 159.0.8154.58 on
// a busy machine kept it true, every press, and the full suite failed here
// twice (a real keyboard sends the key-up where the focus went). Ctrl+S
// below, hiding the sidebar, the same.
async function f6() {
  if (WINDOWS) return realKeys('{F6}');
  const from = (await sidebar.eval('document.hasFocus()')) ? sidebar : page;
  await from.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'F6', code: 'F6', windowsVirtualKeyCode: 117, nativeVirtualKeyCode: 117});
}
const sidebarFocused = () => sidebar.eval('document.hasFocus()');
async function focusSidebar() {
  for (let i = 0; i < 4 && !(await sidebarFocused()); i++) {
    await f6();
    await sleep(300);
  }
  return sidebarFocused();
}
// Away from the sidebar, to the page. The sidebar's hasFocus() is the one
// that counts: the page's can read true while the sidebar has the focus.
// F6 out of the sidebar takes a different number of presses from run to
// run (LOAF-419): usually one, but in about a third of runs the first goes to
// the sidebar's own window-control buttons (BUTTON#wc-close, in its document,
// so its hasFocus() stays true) and a later one leaves. A fixed 4 presses 300
// ms apart then read the sidebar once and sometimes still found it there. So
// up to 8 presses, each given 2 s for the focus to leave; focusPageNote is
// each press and where the focus sat, shown with the check, so a focus that
// never leaves still fails, saying so.
let focusPageNote = '';
async function focusPage() {
  focusPageNote = '';
  const seen = [];
  for (let i = 1; i <= 8 && (await sidebarFocused()); i++) {
    await f6();
    const gone = !!await until(async () => !(await sidebarFocused()), 2000);
    seen.push(`${i}:${gone ? 'left' : 'stayed'}/menu ${await sidebar.eval(`!!document.querySelector('.ctx')`) ? 'open' : 'shut'}/in ${await sidebar.eval(`(a => a ? a.tagName + '.' + a.className + '#' + a.id : 'none')(document.activeElement)`)}/page ${await page.eval('document.hasFocus()')}`);
    if (gone) break;
  }
  const left = !(await sidebarFocused());
  focusPageNote = seen.length ? `F6 presses ${seen.join(', ')}` : 'it was already out';
  return left;
}
const menuOpen = () => sidebar.eval(`!!document.querySelector('.ctx')`);
// A right-click, as the renderer gets it, at a tab row.
async function rightClickTab() {
  const at = await sidebar.eval(`(() => { const r = document.querySelector('.today-list .tab').getBoundingClientRect();
      return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}; })()`);
  await sidebar.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...at});
  for (const type of ['mousePressed', 'mouseReleased']) {
    await sidebar.send('Input.dispatchMouseEvent', {type, ...at, button: 'right', clickCount: 1});
  }
}

// A tab's right-click menu, then the focus goes to the page.
check(!!await focusSidebar(), 'the sidebar has the focus');
await rightClickTab();
check(!!await until(menuOpen), "a right-click on a tab opens its menu");
{
  const moved = await focusPage();
  check(moved, `the focus goes to the page, as a click there takes it${moved ? '' : ' (' + focusPageNote + ')'}`);
  console.log(`  note ${focusPageNote}`);
}
check(!!await until(async () => !(await menuOpen())), 'and the menu closes');

// The ⋯ menu, the same -- from no menu open (Escape), so a menu left open
// above can't make ⋯ toggle it shut and pass this by accident.
await focusSidebar();
await sidebar.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})), 1`);
await until(async () => !(await menuOpen()));
await sidebar.eval(`document.querySelector('#menu').click(), 1`);
check(!!await until(menuOpen), 'the ⋯ button opens its menu');
await focusPage();
check(!!await until(async () => !(await menuOpen())), 'the focus going to the page closes that too');

// The space sheet is not a menu: its draft stays until Save or Cancel.
await focusSidebar();
await sidebar.eval(`document.querySelector('#space-head').click(), 1`);
const sheetUp = await until(() => sidebar.eval(`!document.querySelector('#space-sheet').hidden`));
await focusPage();
await sleep(500);
check(!!sheetUp && await sidebar.eval(`!document.querySelector('#space-sheet').hidden`),
      'the space sheet stays open when the focus goes to the page');
await sidebar.eval(`document.querySelector('#sheet-cancel').click(), 1`);

// --- "Skip to content" (LOAF-174) ------------------------------------------
// A page's skip link shows on keyboard focus only. Before the fix, focus
// leaving the sidebar by traversal -- the sidebar hidden with the focus in
// it, or Tab past its last control -- landed on it, and it showed.
const SKIP_PAGE = 'data:text/html,' + encodeURIComponent(
    '<title>skip</title><style>#skip{position:absolute;left:-9999px}#skip:focus{left:8px}</style>' +
    '<a id=skip href=#main>Skip to content</a><nav><a href=#a>one</a></nav><main id=main>page</main>');
await page.send('Page.navigate', {url: SKIP_PAGE});
await until(() => page.eval(`!!document.getElementById('skip')`));
const skipShown = () => page.eval(`document.activeElement?.id === 'skip'`);
// up = false for a key that moves the focus out of the page it's sent to
// (see f6()).
const key = async (from, k, code, vk, modifiers = 0, up = true) => {
  for (const type of up ? ['rawKeyDown', 'keyUp'] : ['rawKeyDown']) {
    await from.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
};
await focusPage();
await page.eval(`document.activeElement?.blur(), 1`);
check(!!await focusSidebar(), 'the focus in the sidebar, a page with a skip link beside it');
if (WINDOWS) await realKeys('^s'); else await key(sidebar, 's', 'KeyS', 83, 2, false);
await sleep(1200);
{
  const skip = await skipShown(), inSidebar = await sidebarFocused();
  check(!skip && !inSidebar, `Ctrl+S hides the sidebar: the focus goes to the page, not to its skip link (${
        skip ? 'on the skip link' : inSidebar ? 'still in the sidebar' : 'on the page'})`);
}
if (WINDOWS) await realKeys('^s'); else await key(page, 's', 'KeyS', 83, 2, false);
await sleep(1200);
await page.eval(`document.activeElement?.blur(), 1`);
check(!!await focusSidebar(), 'the sidebar back, and the focus in it');
for (const [shift, name] of [[0, 'Tab'], [8, 'Shift+Tab']]) {
  let shown = 0;
  for (let i = 0; i < 40; i++) {
    await key(sidebar, 'Tab', 'Tab', 9, shift);
    await sleep(60);
    if (await skipShown()) shown++;
  }
  check(shown === 0 && await sidebarFocused(),
        `${name} x40 goes round inside the sidebar, never to the page's skip link (${shown} times there)`);
}
check(!!await focusPage() && !(await skipShown()), 'F6 still takes the focus to the page, not to its skip link');

process.exit(failures ? 1 : 0);
