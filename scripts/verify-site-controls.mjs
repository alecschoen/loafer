#!/usr/bin/env node
// Platforms: linux win
// The site-controls panel (LOAF-13): the sliders button in the sidebar's
// search bar opens it over the page, below the search bar, in the space's
// colour; it shows the connection, the permissions the site has used, and
// its cookies and site data -- and what it changes really changes.
//
// "All permissions and site settings" opens the Settings window on the
// site's own page (LOAF-271).
//
//   node scripts/verify-site-controls.mjs <devtools-port>
// Run by verify-sidebar.sh against a profile seeded with notifications
// allowed for http://127.0.0.1:<port>, with that origin's /json/version
// open: an http page, so "not secure", and a site with a permission set.
const [port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-site-controls.mjs <port>'); process.exit(2); }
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
  return {ready, send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function ev(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  return r.result?.result?.value;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}
const targets = async () => (await (await fetch(`${base}/json/list`)).json());

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const sidebarTarget = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
if (!sidebarTarget) { check(false, 'sidebar present'); process.exit(1); }
const s = cdp(sidebarTarget.webSocketDebuggerUrl); await s.ready;
const pageTarget = await until(async () => (await targets()).find(t => t.type === 'page' && (t.url || '').startsWith(`${base}/json/version`)));
if (!pageTarget) { check(false, 'the test page is open'); process.exit(1); }
const pg = cdp(pageTarget.webSocketDebuggerUrl); await pg.ready;
await sleep(1500);

const buttonOn = () => ev(s, `document.querySelector('#site-controls').classList.contains('on')`);
const clickButton = () => ev(s, `document.querySelector('#site-controls').click(); true`);
let panel = null;
// Open the panel and connect to its page; wait for what it shows.
async function open() {
  if (!(await buttonOn())) {
    await clickButton();
  }
  await until(buttonOn, 5000);
  const t = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sitecontrols')));
  if (!t) return null;
  if (!panel || panel.id !== t.id) {
    panel = {id: t.id, c: cdp(t.webSocketDebuggerUrl)};
    await panel.c.ready;
  }
  await until(() => ev(panel.c, `document.querySelector('#conn-text')?.textContent.length > 0 || document.querySelector('#site-part').hidden`), 5000);
  await sleep(300);
  return panel.c;
}
async function close() {
  if (await buttonOn()) {
    await clickButton();
    await until(async () => !(await buttonOn()), 4000);
  }
  await sleep(400);  // past the guard against reopening on the closing click
}

// --- the search bar --------------------------------------------------------
{
  // On a slow machine the sidebar's page is there well before it draws the
  // tab's address; until then the chip says "none".
  const t0 = Date.now();
  await until(() => ev(s, `!['', 'none', undefined].includes(document.querySelector('#urlchip')?.dataset.security)`), 60000);
  console.log(`  (the address was drawn after ${((Date.now() - t0) / 1000).toFixed(1)} s more)`);
  const bar = await ev(s, `({security: document.querySelector('#urlchip').dataset.security,
                            button: !document.querySelector('#site-controls').hidden,
                            mark: !!document.querySelector('#urlsec svg')})`);
  check(bar.security === 'insecure' && bar.mark && bar.button,
        `an http page: the search bar shows the warning mark and the site-controls button (${JSON.stringify(bar)})`);
}

// --- opening: over the page, below the search bar, in the space's colour -----
let p = await open();
check(!!p, 'the button opens the site-controls panel (its page is up)');
if (!p) process.exit(1);
check(await buttonOn(), 'the button shows the panel is open');
{
  const where = await ev(p, `({x: screenX, y: screenY, w: innerWidth,
      bg: getComputedStyle(document.body).backgroundColor})`);
  const bar = await ev(s, `(() => { const r = document.querySelector('#urlchip').getBoundingClientRect();
      const probe = document.createElement('div'); probe.style.background = 'var(--navy)'; document.body.appendChild(probe);
      const bg = getComputedStyle(probe).backgroundColor; probe.remove();
      return {x: screenX + r.left, bottom: screenY + r.bottom, sidebarRight: screenX + innerWidth, bg}; })()`);
  check(where.w === 320, `the panel is 320px wide (${where.w})`);
  check(Math.abs(where.x - bar.x) <= 16 && where.y >= bar.bottom - 4 && where.y <= bar.bottom + 24,
        `it opens just below the search bar, on its left edge (panel at ${where.x},${where.y}; bar ${bar.x},${bar.bottom})`);
  check(where.x + where.w > bar.sidebarRight + 40, `it reaches over the page, past the sidebar (${where.x + where.w} > ${bar.sidebarRight})`);
  check(where.bg === bar.bg, `it is the space's colour, as the sidebar's menus are (${where.bg}; menus ${bar.bg})`);
}

// --- what it shows -----------------------------------------------------------
{
  const shown = await ev(p, `({host: document.querySelector('#host').textContent,
      conn: document.querySelector('#conn-text').textContent,
      insecure: document.querySelector('#conn').classList.contains('insecure'),
      note: !document.querySelector('#insecure-note').hidden,
      perms: [...document.querySelectorAll('#perms > .item')].map(r => r.textContent.trim())})`);
  check(shown.host.includes('127.0.0.1') && shown.insecure && /not secure/i.test(shown.conn) && shown.note,
        `it names the site and says the connection is not secure (${JSON.stringify(shown)})`);
  check(shown.perms.length === 1 && /notification/i.test(shown.perms[0]),
        `it lists only the permission the site has: notifications, seeded as allowed (${JSON.stringify(shown.perms)})`);
}

// --- a permission changed here is changed for the page -----------------------
{
  const before = await ev(pg, 'Notification.permission');
  await ev(p, `document.querySelector('#perms > .item').click(); true`);
  await until(() => ev(p, `!!document.querySelector('#perms .seg')`), 3000);
  const choices = await ev(p, `[...document.querySelectorAll('#perms .seg button')].map(b => b.dataset.value + (b.classList.contains('on') ? '*' : ''))`);
  await ev(p, `document.querySelector('#perms .seg button[data-value="block"]').click(); true`);
  const blocked = await until(async () => (await ev(pg, 'Notification.permission')) === 'denied', 4000);
  const ui = await ev(p, `({on: document.querySelector('#perms .seg button.on')?.dataset.value,
      reload: !document.querySelector('#reload').hidden, reset: !document.querySelector('#reset').hidden})`);
  check(before === 'granted' && JSON.stringify(choices) === '["allow*","ask","block"]',
        `its choices are Allow, Ask and Block, with Allow on (${JSON.stringify(choices)}, page says ${before})`);
  check(blocked && ui.on === 'block', `Block blocks it for the page (Notification.permission ${await ev(pg, 'Notification.permission')}; marked ${ui.on})`);
  check(ui.reload && ui.reset, `the panel offers Reload to apply, and Reset (${JSON.stringify(ui)})`);
  // Ask, the default: the site's own setting goes, and the page asks again.
  await ev(p, `document.querySelector('#perms .seg button[data-value="ask"]').click(); true`);
  const asked = await until(async () => (await ev(pg, 'Notification.permission')) === 'default', 4000);
  check(asked, `Ask returns it to the default (Notification.permission ${await ev(pg, 'Notification.permission')})`);
  // Block once more, for Reset to undo.
  await until(() => ev(p, `!!document.querySelector('#perms .seg button[data-value="block"]')`), 3000);
  await ev(p, `document.querySelector('#perms .seg button[data-value="block"]').click(); true`);
  await until(async () => (await ev(pg, 'Notification.permission')) === 'denied', 4000);
  await ev(p, `document.querySelector('#reset').click(); true`);
  const reset = await until(async () => (await ev(pg, 'Notification.permission')) === 'default', 4000);
  const after = await ev(p, `({reset: !document.querySelector('#reset').hidden,
      perms: document.querySelectorAll('#perms > .item').length, none: !document.querySelector('#no-perms').hidden})`);
  check(reset, `Reset puts it back to the default, Ask (Notification.permission ${await ev(pg, 'Notification.permission')})`);
  check(!after.reset, `and Reset goes once there is nothing of the user's own left (${JSON.stringify(after)})`);
}

// --- cookies and site data ---------------------------------------------------
{
  await close();
  await ev(pg, `document.cookie = 'loafer_test=1; path=/'; localStorage.setItem('loafer_test', '1'); true`);
  p = await open();
  const count = await ev(p, `({text: document.querySelector('#cookie-count').textContent, clear: !document.querySelector('#clear').hidden})`);
  // Chromium counts sites that stored anything on this page -- cookies,
  // storage -- as its own page info does.
  check(/1 site/.test(count.text) && count.clear, `what the page stored (a cookie, local storage) counts as its site, with Clear (${JSON.stringify(count)})`);
  await ev(p, `document.querySelector('#clear').click(); true`);
  const gone = await until(async () => (await ev(pg, 'document.cookie')) === '', 5000);
  const after = await until(async () => {
    const t = await ev(p, `document.querySelector('#cookie-count').textContent`);
    return t === 'None' ? t : false;
  }, 5000);
  const storage = await ev(pg, `localStorage.getItem('loafer_test')`);
  check(gone && storage === null, `Clear removes it: the cookie and the storage (document.cookie ${JSON.stringify(await ev(pg, 'document.cookie'))}, localStorage ${JSON.stringify(storage)})`);
  check(after === 'None', `and the count drops to none (${after || await ev(p, `document.querySelector('#cookie-count').textContent`)})`);
}

// --- closing -----------------------------------------------------------------
{
  // The button again.
  await clickButton();
  check(await until(async () => !(await buttonOn()), 4000), 'a second click on the button closes it');
  await sleep(400);
  // Escape.
  p = await open();
  await p.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await p.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  check(await until(async () => !(await buttonOn()), 4000), 'Escape closes it');
  await sleep(400);
  // Switching tab.
  p = await open();
  const browserWs = (await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl;
  const br = cdp(browserWs); await br.ready;
  const {result} = await br.send('Target.createTarget', {url: 'about:blank'});
  check(await until(async () => !(await buttonOn()), 4000), 'switching to another tab closes it');
  await br.send('Target.closeTarget', {targetId: result?.targetId});
  await sleep(800);
}

// --- site settings -------------------------------------------------------------
{
  await ev(pg, 'window.focus(); true');
  const t = (await targets()).find(t => t.id === pageTarget.id);
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  await br.send('Target.activateTarget', {targetId: t.id});
  await sleep(800);
  p = await open();
  await ev(p, `document.querySelector('#settings').click(); true`);
  // LOAF-271: Loafer's Settings window, on the site's own page.
  const settings = await until(async () => (await targets()).find(t => /^chrome:\/\/loafer-settings[^#]*#site-settings\/site\//.test(t.url || '')));
  const route = settings ? decodeURIComponent(settings.url.split('#site-settings/site/')[1] || '') : '';
  check(!!settings && route.startsWith(base), `"All permissions and site settings" opens the Settings window on the site's page (${route})`);
  if (settings) {
    const w = cdp(settings.webSocketDebuggerUrl); await w.ready;
    const shown = await until(() => ev(w, `!document.querySelector('#site-page-view')?.hidden && !!document.querySelector('#site-perm-popups')`), 8000);
    check(!!shown, 'the site\'s page shows, with its permissions');
    await ev(w, `document.querySelector('#wc-close').click(); true`);
  }
  check(await until(async () => !(await buttonOn()), 4000), 'and the panel closes');
  // The next section wants one of Chromium's own pages in front (version:
  // settings opens Loafer's window now, LOAF-215).
  await fetch(`${base}/json/new?chrome://version`, {method: 'PUT'});
  await sleep(1200);
}

// --- Loafer's own pages: extensions only ------------------------------------
// The version page opened just now is one of Chromium's own. Chromium's page info
// must never be built for those -- it DCHECKed there and took the browser
// down (Alec, 2026-09-24). Since LOAF-87 the button stays, for the
// extensions: the panel opens with those alone, and the browser carries on.
async function extensionsOnly(where) {
  await sleep(1500);
  const shown = await ev(s, `!document.querySelector('#site-controls').hidden`);
  check(shown, `${where}: the site-controls button is there, for the extensions`);
  const q = await open();
  const alive = await fetch(`${base}/json/version`).then(r => r.ok).catch(() => false);
  const part = q ? await ev(q, `({site: !document.querySelector('#site-part').hidden,
      extensions: !!document.querySelector('#exts') && !document.querySelector('#exts').closest('[hidden]')})`) : null;
  check(alive && part && !part.site && part.extensions === true,
        `${where}: it opens with only the extensions, and the browser carries on (${alive ? 'answering' : 'gone'}; ${JSON.stringify(part)})`);
  if (!alive) process.exit(1);
  await close();
}
{
  const internal = await until(() => ev(s, `document.querySelector('#urlchip').dataset.security === 'internal'`), 5000);
  check(!!internal, `a Loafer page is open (${await ev(s, `document.querySelector('#urlchip .host').textContent`)})`);
  await extensionsOnly('on a Loafer page');
}

// --- no page: extensions only -------------------------------------------------------
{
  const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  for (const t of (await targets()).filter(t => t.type === 'page' && !(t.url || '').startsWith('chrome://loafer'))) {
    await br.send('Target.closeTarget', {targetId: t.id});
  }
  const empty = await until(() => ev(s, `document.querySelector('#urlchip').classList.contains('empty')`), 5000);
  check(!!empty, 'no page is open');
  await extensionsOnly('with no page open');
}

process.exit(failures ? 1 : 0);
