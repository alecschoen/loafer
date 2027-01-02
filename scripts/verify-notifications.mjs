#!/usr/bin/env node
// Notifications and spaces with logins of their own (LOAF-696). Home is on
// the default profile; Work and Lab share one of their own. The same site is
// open and signed in in Home and in Work, with a worker in each.
//   - Shown from both, by the page and by the worker, and pressed with any of
//     the three on screen: the press reaches the page or worker it came from,
//     and what the worker opens, or brings forward, is in a space with that
//     login. Lab on screen is as good as Work, their logins being one's.
//   - The same tag from both is two notifications, the same tag from one is
//     one; pressed, listed and closed, each is its own space's.
//   - A button, and closing one by hand, reach the right worker.
//   - Pressed once its page is closed, a page's own opens the site with that
//     page's login and goes from the screen.
//   - With no space left that has the worker's login, it opens nothing; with
//     the login itself deleted, the notification goes, and nothing opens.
//   - Push messages, which would need Google, are refused in Work as in Home.
//   - A private window isn't given the permission.
// Read, not checked here: after a restart. Linux takes its notifications off
// at quit; Windows keeps them, and finds its way by the same id.
//
//   node scripts/verify-notifications.mjs <chrome binary> <port>
//
// Its own browser, on a session bus of its own with a stand-in notifier
// (lib/stand-in-notifier.mjs): nothing shows on the desktop. Linux only.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {startNotifier} from './lib/stand-in-notifier.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE = `http://127.0.0.1:${PORT + 1}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}

// --- The site ------------------------------------------------------------------
// ?set=X signs in as X. Each request is kept with who it was sent as; the
// worker and the pages tell what happened to them by asking for /says.
const WORKER = `
const say = what => fetch('/says?' + encodeURIComponent(what));
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('notificationclose', e => e.waitUntil(say('worker closed ' + e.notification.title)));
self.addEventListener('notificationclick', e => e.waitUntil((async () => {
  const {title, data} = e.notification;
  await say('worker pressed ' + title + (e.action ? ' button ' + e.action : ''));
  if (data === 'open') {
    const got = await clients.openWindow('/opened?' + encodeURIComponent(title)).then(c => c ? 'a page' : 'no page', x => 'refused');
    await say('worker opened ' + title + ': ' + got);
  } else if (data === 'focus') {
    const [page] = await clients.matchAll({type: 'window'});
    await page.focus();
  }
})()));`;
const seen = [];  // {url, who}
const server = http.createServer((req, res) => {
  const who = /who=(\w+)/.exec(req.headers.cookie || '')?.[1] || 'nobody';
  const url = decodeURIComponent(req.url), set = /[?&]set=(\w+)/.exec(req.url)?.[1];
  seen.push({url, who});
  if (req.url === '/worker.js') {
    res.writeHead(200, {'content-type': 'text/javascript'});
    res.end(WORKER);
    return;
  }
  res.writeHead(200, {'content-type': 'text/html', 'cache-control': 'no-store',
                      ...(set ? {'set-cookie': `who=${set}; Path=/; Max-Age=3600`} : {})});
  res.end(`<!doctype html><title>${url.slice(1)}</title>${set || who}`);
});
await new Promise(r => server.listen(PORT + 1, '127.0.0.1', r));
// Who asked for |url| since |from|, or null after |ms|.
const askedBy = (url, from, ms = 5000) => until(() => seen.slice(from).find(r => r.url === url)?.who, ms);
const said = (what, from, ms) => askedBy(`/says?${what}`, from, ms);

// --- The browser ---------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-notes-'));
const PROFILE = path.join(TMP, 'p'), LOG = path.join(TMP, 'log');
const notifier = await startNotifier(TMP);
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
const space = (id, name, color, profile = 0) => ({id, name, emoji: '', color, color2: '', text: 'auto', profile, folders: [], pins: []});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  profile: {content_settings: {exceptions: {notifications: {[`${SITE},*`]: {setting: 1}}}}},
  loafer: {spaces: {
    folders_v2: true, next_id: 5, favorites: [], next_profile_id: 2, profiles: [{id: 1, name: 'Work', color: '#4ea6dc'}],
    spaces: [space(1, 'Home', '#2fda85'), space(2, 'Work', '#7fb2ff', 1), space(3, 'Lab', '#ffb86b', 1)]}}}));
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `${SITE}/home?set=home`,
], {env: {...process.env, ...notifier.env}, stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => {
    const {result} = await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true});
    return result?.exceptionDetails ? `threw ${result.exceptionDetails.exception?.description}` : result?.result?.value;
  };
  return c;
}
const json = p => fetch(`http://127.0.0.1:${PORT}/json/${p}`).then(r => r.json());
const attach = async pred => {
  const t = await until(async () => (await json('list')).find(pred), 15000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.id = t.id;
  return c;
};
const version = await until(() => json('version'), 30000);
if (!version) { check(false, 'the browser came up'); process.exit(1); }
const br = cdp(version.webSocketDebuggerUrl); await br.ready;
const sb = await attach(t => t.url.startsWith('chrome://loafer-sidebar'));
const NAMES = {1: 'Home', 2: 'Work', 3: 'Lab'};
const onScreen = async () => NAMES[await sb.eval(`document.querySelector('.sp.on')?.dataset.space`)];
const show = async id => {
  await until(() => sb.eval(`!!document.querySelector('.sp[data-space="${id}"]')`));
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  if (!await until(async () => await onScreen() === NAMES[id])) check(false, `${NAMES[id]} comes on screen`);
  await sleep(300);
};
const listed = title => sb.eval(`[...document.querySelectorAll('.today-list .tab')].some(e => e.textContent.includes(${JSON.stringify(title)}))`);
const closeTab = async id => { await br.send('Target.closeTarget', {targetId: id}); await until(async () => !(await json('list')).some(t => t.id === id)); };
const open = async url => {
  const {result} = await br.send('Target.createTarget', {url: SITE + url});
  const c = await attach(t => t.id === result.targetId);
  await until(() => c.eval(`document.readyState === 'complete' && location.href.startsWith('${SITE}')`));
  return c;
};

// --- Both signed in ---------------------------------------------------------------
console.log('>> the same site in Home and in Work');
const site = {};
site.home = await attach(t => t.url.startsWith(`${SITE}/home`));
await show(2);
site.work = await open('/work?set=work');
for (const [who, page] of Object.entries(site)) {
  const ready = await page.eval(`navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready).then(() => new Promise(r => {
      const wait = () => navigator.serviceWorker.controller ? r('ready') : setTimeout(wait, 50); wait(); }))`);
  check(ready === 'ready' && await page.eval('Notification.permission') === 'granted',
        `${who}: a worker, and notifications allowed (${ready}, ${await page.eval('Notification.permission')})`);
}
const byWorker = (page, title, options = {}) =>
  page.eval(`navigator.serviceWorker.ready.then(r => r.showNotification(${JSON.stringify(title)}, ${JSON.stringify(options)})).then(() => 'shown', e => '' + e)`);
const byPage = (page, title, options = {}) =>
  page.eval(`(() => { const n = new Notification(${JSON.stringify(title)}, ${JSON.stringify(options)});
    (window.kept ||= []).push(n);
    n.onclick = () => { fetch('/says?' + encodeURIComponent('page pressed ' + n.title)); window.focus(); };
    n.onclose = () => fetch('/says?' + encodeURIComponent('page closed ' + n.title)); return 'made'; })()`);
// Presses |title| once it's up; false, said once, when it never came.
async function pressed(title, key) {
  const n = await notifier.shown(title);
  if (!n) { check(false, `"${title}" is shown`); return false; }
  notifier.press(n.id, key ? n.buttons[key] : undefined);
  return n;
}

// --- Pressed, whichever space is on screen ----------------------------------------
console.log('>> pressed, whichever space is on screen');
const HOMES = {home: 1, work: 2};
for (const [who, page] of Object.entries(site)) {
  for (const screen of [1, 2, 3]) {
    // A space with the same login stays; else the one where the site is open.
    const want = (screen === 1) === (who === 'home') ? NAMES[screen] : NAMES[HOMES[who]];
    const title = `open ${who} on ${NAMES[screen]}`;
    await byWorker(page, title, {data: 'open'});
    await show(screen);
    const from = seen.length;
    if (!await pressed(title)) continue;
    const worker = await said(`worker pressed ${title}`, from);
    const opened = await askedBy(`/opened?${title}`, from);
    await said(`worker opened ${title}: a page`, from);
    check(worker === who && opened === who, `${who}'s worker, ${NAMES[screen]} on screen: it is told, and opens a page as ${who} (${worker}, ${opened})`);
    check(await until(async () => await onScreen() === want && await listed(title)),
          `   the page is in ${want}, which comes on screen (${await onScreen()})`);
    const tab = (await json('list')).find(t => decodeURIComponent(t.url).endsWith(`/opened?${title}`));
    if (tab) await closeTab(tab.id);
  }
  const other = 3 - HOMES[who];
  const focus = `focus ${who}`;
  await byWorker(page, focus, {data: 'focus'});
  await show(other);
  await pressed(focus);
  check(await until(async () => await onScreen() === NAMES[HOMES[who]]), `${who}'s worker brings its own page forward, and its space (${await onScreen()})`);

  const own = `page ${who}`;
  await byPage(page, own);
  await show(other);
  const from = seen.length;
  await pressed(own);
  const heard = await said(`page pressed ${own}`, from);
  check(heard === who && await until(async () => await onScreen() === NAMES[HOMES[who]]), `${who}'s page's own reaches that page, and its space comes on screen (${heard}, ${await onScreen()})`);
}

{
  // Open in Work and, used later, in Lab: Lab it is.
  await show(3);
  const page = await open('/in-lab');
  await byWorker(site.work, 'open latest', {data: 'open'});
  await show(1);
  const from = seen.length;
  await pressed('open latest');
  const as = await askedBy('/opened?open latest', from);
  check(as === 'work' && await until(async () => await onScreen() === 'Lab'), `with the site open in Work and Lab, it opens where it was used last (${as}, ${await onScreen()})`);
  const tab = (await json('list')).find(t => decodeURIComponent(t.url).endsWith('/opened?open latest'));
  if (tab) await closeTab(tab.id);
  await closeTab(page.id);
}

// --- The same tag ------------------------------------------------------------------
console.log('>> the same tag from both');
for (const [kind, make] of [['worker', byWorker], ['page', byPage]]) {
  const title = who => `${kind} chat ${who}`;
  for (const [who, page] of Object.entries(site)) await make(page, title(who), {tag: 'chat'});
  const a = await notifier.shown(title('home')), b = await notifier.shown(title('work'));
  check(a && b && a.id !== b.id && !b.replaces, `by the ${kind}: two notifications (${a?.id}, ${b?.id})`);
  await make(site.work, `${title('work')} again`, {tag: 'chat'});
  const again = await notifier.shown(`${title('work')} again`);
  check(again && again.id === b?.id, `   a second from Work takes the place of Work's (${again?.id})`);
  if (kind === 'worker') {
    const lists = {};
    for (const [who, page] of Object.entries(site))
      lists[who] = await page.eval(`navigator.serviceWorker.ready.then(r => r.getNotifications({tag: 'chat'})).then(l => l.map(n => n.title).join())`);
    check(lists.home === title('home') && lists.work === `${title('work')} again`, `   each worker lists its own (${lists.home} | ${lists.work})`);
  }
  const from = seen.length;
  if (a) notifier.press(a.id);
  const first = await said(`${kind} pressed ${title('home')}`, from);
  if (again) notifier.press(again.id);
  const second = await said(`${kind} pressed ${title('work')} again`, from);
  check(first === 'home' && second === 'work', `   pressed, each reaches its own (${first}, ${second})`);
  // Work closes its own; Home's stays.
  await site.work.eval(kind === 'worker'
      ? `navigator.serviceWorker.ready.then(r => r.getNotifications({tag: 'chat'})).then(l => l.forEach(n => n.close()))`
      : `kept.forEach(n => n.close())`);
  check(!!again && !!await notifier.takenOff(again.id) && !!a && !await notifier.takenOff(a.id, 700), '   closed by Work, Home\'s stays');
}

// --- Buttons and closing -------------------------------------------------------------
console.log('>> buttons, and closing by hand');
for (const [who, page] of Object.entries(site)) {
  await byWorker(page, `button ${who}`, {actions: [{action: 'reply', title: 'Reply'}, {action: 'later', title: 'Later'}]});
  let from = seen.length;
  await pressed(`button ${who}`, 'Later');
  const button = await said(`worker pressed button ${who} button later`, from);
  await byWorker(page, `close ${who}`);
  const n = await notifier.shown(`close ${who}`);
  from = seen.length;
  if (n) notifier.close(n.id);
  const closed = await said(`worker closed close ${who}`, from);
  check(button === who && closed === who, `${who}: its worker hears which button, and of the closing (${button}, ${closed})`);
}

// --- Refused still ---------------------------------------------------------------------
console.log('>> refused still');
for (const [who, page] of Object.entries(site)) {
  const push = await page.eval(`(async () => { try {
      const r = await navigator.serviceWorker.ready;
      const k = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign']);
      await r.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: await crypto.subtle.exportKey('raw', k.publicKey)});
      return 'subscribed'; } catch (e) { return e.name; } })()`);
  check(push === 'AbortError' || push === 'NotAllowedError', `${who}: push messages (${push})`);
}
{
  const context = (await br.send('Target.createBrowserContext')).result.browserContextId;
  const {result} = await br.send('Target.createTarget', {url: `${SITE}/private`, browserContextId: context});
  const c = await attach(t => t.id === result.targetId);
  await until(() => c.eval(`document.title === 'private'`));
  const p = await c.eval('Notification.permission');
  check(p !== 'granted', `a private window isn't given the permission (${p})`);
  await br.send('Target.disposeBrowserContext', {browserContextId: context});
}

// --- Its page gone -----------------------------------------------------------------------
console.log('>> pressed once its page is closed');
for (const who of ['home', 'work']) {
  await show(HOMES[who]);
  const page = await open(`/short-${who}`);
  await byPage(page, `left ${who}`);
  const n = await notifier.shown(`left ${who}`);
  await closeTab(page.id);
  await show(3 - HOMES[who]);
  const from = seen.length;
  if (n) notifier.press(n.id);
  const as = n && await askedBy('/', from);
  check(as === who && await onScreen() === NAMES[HOMES[who]], `${who}'s: the site opens as ${who}, in ${NAMES[HOMES[who]]} (${as}, ${await onScreen()})`);
  check(!!n && !!await notifier.takenOff(n.id), '   and it goes from the screen');
}

// --- Nowhere to open --------------------------------------------------------------------
console.log('>> no space with that login any more');
// The sidebar's own handler is replaced: from here its rows stand still.
await sb.eval(`(async () => {
  const m = await import('./loafer_sidebar.mojom-webui.js');
  const cb = new m.PageCallbackRouter(), h = new m.PageHandlerRemote();
  m.PageHandlerFactory.getRemote().createPageHandler(cb.$.bindNewPipeAndPassRemote(), h.$.bindNewPipeAndPassReceiver());
  cb.onSpacesChanged.addListener(list => window.names = list.map(s => s.name).join());
  window.handler = h; })()`);
const titles = ['orphan', 'gone'];
for (const t of titles) await byWorker(site.work, t, {data: 'open'});
const notes = [];
for (const t of titles) notes.push(await notifier.shown(t));
await sb.eval(`handler.deleteSpace(2), handler.deleteSpace(3), 1`);
check(!!await until(() => sb.eval(`window.names === 'Home'`)), `Work and Lab are deleted (${await sb.eval('window.names')})`);
let from = seen.length;
if (notes[0]) notifier.press(notes[0].id);
const told = await said('worker pressed orphan', from);
await sleep(1500);
const opened = seen.slice(from).filter(r => r.url.startsWith('/opened')).map(r => `${r.url} as ${r.who}`);
check(told === 'work' && !opened.length, `the worker is told, and opens nothing (${told}, ${opened.join() || 'nothing opened'})`);
const storage = () => fs.existsSync(path.join(PROFILE, 'Default', 'Storage', 'ext', 'loafer'));
check(storage(), 'Work\'s storage is still there');
await sb.eval(`handler.deleteSpaceProfile(1), 1`);
await sleep(1500);
from = seen.length;
if (notes[1]) notifier.press(notes[1].id);
check(!!notes[1] && !!await notifier.takenOff(notes[1].id), 'its login deleted, the notification goes from the screen, by a press at the latest');
await sleep(1000);
check(seen.length === from, `   and nothing else happens (${seen.slice(from).map(r => r.url).join() || 'nothing asked for'})`);

await quitCleanly(child, LOG, check, '', () => br.send('Browser.close'));
notifier.stop();
server.close();
if (failures) console.log(`  (profile and log kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
