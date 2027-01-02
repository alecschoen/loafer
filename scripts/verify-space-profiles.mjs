#!/usr/bin/env node
// Platforms: linux win
// A space's profile (LOAF-301): Home on the default profile, Work and Lab on
// one of their own. A cookie a page sets in one isn't there in the other; a
// tab opened in Work is in Work's storage, and one opened in Home in the
// default's -- a new tab, a middle-click on a link, a target=_blank noopener
// link, window.open with noopener, window.open keeping its opener and an
// empty window.open('') given its address after, both reaching their page
// and still reachable from their opener (LOAF-493), a page typed into Lab's empty window
// (which swaps its blank tab for one in Work's storage), Ctrl+Shift+T, and
// after a restart. Against a page served here that sets a cookie and shows
// the cookies it's sent.
// Moving a tab from Home to Work by its menu: Work says "reopens as Work";
// it reopens in Work's storage, the undo bar says so, and Undo brings back
// the very page (a mark set on it is still there). A page navigating
// itself all the while moves and comes back with Undo, and one left moved
// past the hold and its tab's first ten seconds, the browser still running
// (LOAF-578: it crashed seconds after either). A page with a "Leave
// site?" handler moves without asking (Undo has it); one playing sound asks
// first, as the maintainer's M1 -- "Move it to Work?", "... is playing" -- Cancel
// leaving it, Move it moving it. Home given the Work profile in its editor, "As I
// open them": the header names Work, its tabs dim, and one opened reopens in
// Work's storage. Home on the default names no profile.
// After the restart, with idle spaces unloading after seconds: a Work tab
// unloaded while Home is on screen reloads, shown again, sending Work's
// cookie from its first request (the server keeps what each was sent).
// Clearing cookies in Settings clears Work's too.
// Dragged from Home into Work's Today or pinned area, the sidebar switched
// to Work under the drag (LOAF-515): it reopens there, placed, pinned and
// shown -- the browser crashed on both.
// Favourites for each profile (LOAF-380), on a profile of its own: Shared,
// Home and Work show one list; Settings > Profiles' "Each its own", asked
// and started with today's, each starts with it, the cards count them, one
// added in Work isn't in Home and one removed in Home stays in Work -- and
// after a restart; deleting Work would mention its favourites. Shared again:
// one list, the default's first, without doubles. On again, "Start the
// others empty": Work starts with none.
//
// Settings > Profiles: a card per profile with its spaces; one made in the
// colour picked as it's named, recoloured, and deleted after a question; the
// default renamed, the space editor's chips following. An open Work page
// sees its cookie gone within 100 ms of Settings being told the clearing is
// done: nothing orders the two (LOAF-406). For LOAF-515 the drop is a real
// drag on Windows; headless, it is the page handler's own calls.
//
// LOAF-681: what left a space's storage before -- a page opened from the
// history or from a file, a page's source, a download retried -- is sent the
// space's own cookie, and a tab a page opens while another space is on screen
// joins the page's space, not that one. And an address typed in an empty
// space opens there, though the blank tab was left by another.
//
//   node scripts/verify-space-profiles.mjs <chrome binary> <port>
//
// Its own browser, over DevTools.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {realDrag, screenOrigin, toScreen} from './win/pointer.mjs';
import {ssh, vmProfile} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-space-profiles-'));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method && c.onEvent) c.onEvent(m);
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

// /set?who=X sets the cookie "who=X"; any page's title is the cookies it was
// sent ("none" for none), and it links to /read.
const requests = [];  // [when, url, the cookie sent]
let fileWhole = false;
const sentTo = marker => requests.filter(r => r[1].includes(marker)).map(r => r[2] || 'none').join(',') || 'not asked';
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  requests.push([Date.now(), req.url, (req.headers.cookie || '').match(/who=([^;]*)/)?.[1] || '']);
  // Never from the cache: every load is a request, with the cookie it sends.
  const headers = {'content-type': 'text/html', 'cache-control': 'no-store'};
  // LOAF-681: a file that never ends, until |fileWhole|: then whose it is.
  if (u.pathname === '/statement') {
    const whose = (req.headers.cookie || '').match(/who=([^;]*)/)?.[1] || 'no one';
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=statement.bin',
                        ...(fileWhole ? {} : {'content-length': '5000000'})});
    if (fileWhole) res.end(`account of ${whose}`); else res.write(Buffer.alloc(100000));
    return;
  }
  if (u.pathname === '/set') headers['set-cookie'] = `who=${u.searchParams.get('who')}; Path=/; Max-Age=3600`;
  const sent = (req.headers.cookie || '').match(/who=([^;]*)/)?.[1];
  const shown = u.pathname === '/set' ? u.searchParams.get('who') : (sent || 'none');
  res.writeHead(200, headers);
  // A page to move, its title naming it; /unsaved asks before it's left.
  const mv = u.searchParams.get('mv');
  if (mv) {
    const extra = u.pathname === '/unsaved'
        ? `<script>addEventListener('beforeunload', e => e.preventDefault())</script>`
        : u.pathname === '/busy'
        ? `<script>let n = 0; setInterval(() => history.replaceState({}, '', location.pathname + '?mv=${mv}&n=' + (++n)), 250)</script>`
        : u.pathname === '/playing'
        ? `<script>window.play = () => { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain(); g.gain.value = .3; o.connect(g).connect(c.destination); o.start(); return c.state; }</script>`
        : '';
    res.end(`<title>${mv}:${shown}</title>${extra}`);
    return;
  }
  res.end(`<title>${u.pathname.slice(1)}:${shown}</title>` +
    `<a id=l href='/read?from=link' style='display:block;padding:20px'>read</a>` +
    `<a id=b href='/read?from=blank' target=_blank rel=noopener style='display:block;padding:20px'>blank</a>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

let profile = path.join(TMP, 'p');
const log = path.join(TMP, 'log');
// The downloads' folder: in the VM, one of its own, read over SSH.
const WIN = BIN.endsWith('loafer-vm.mjs'), DL = WIN ? `${vmProfile(profile)}-dl` : path.join(TMP, 'downloads');
if (WIN) ssh(`rmdir /s /q ${DL} 2>nul & mkdir ${DL}`); else fs.mkdirSync(DL);
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false},
  loafer: {spaces: {
  folders_v2: true, next_id: 5, favorites: [], next_profile_id: 2, profiles: [{id: 1, name: 'Work'}],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#2fda85', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#7fb2ff', profile: 1, folders: [], pins: []},
           {id: 3, name: 'Lab', emoji: '', color: '#ffb86b', profile: 1, folders: [], pins: []}]}}}));
fs.copyFileSync(path.join(profile, 'Default', 'Preferences'), path.join(TMP, 'Preferences.seed'));
let exited = false;
const launch = (flags, ...urls) => spawn(BIN, [
  ...flags,
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  ...urls,
], {stdio: ['ignore', fs.openSync(log, 'a'), fs.openSync(log, 'a')]});
let child = launch([], `${ORIGIN}/set?who=home`);
child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });

console.log('>> a profile for a space');
const up = async () => {
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  const c = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await c.ready;
  return c;
};
let br = await up();
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const pages = async () => (await targets()).filter(t => t.type === 'page' && t.url.startsWith(ORIGIN));
const titled = title => until(async () => (await pages()).find(t => t.title === title), 6000);
let sb;
const sidebar = async () => {
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-sidebar')));
  sb = cdp(t.webSocketDebuggerUrl); await sb.ready;
  if (process.env.KEEP) {
    sb.thrown = [];
    await sb.send('Runtime.enable');
    sb.onEvent = m => { if (m.method === 'Runtime.exceptionThrown') console.log('DEBUG thrown', JSON.stringify(m.params.exceptionDetails).slice(0, 1500)); };
  }
  await until(() => sb.eval(`!!document.querySelector('.sp[data-space="2"]')`));
};
await sidebar();
const readFor = async (marker, ms = 6000) =>
  (await until(async () => (await pages()).find(t => t.url.includes(marker) && t.title.startsWith('read:')), ms))?.title;
// A real click on |id| in |pg|, with |button| and |modifiers|.
const click = async (pg, id, button = 'left', modifiers = 0) => {
  const r = await pg.eval(`(() => { const b = document.getElementById('${id}').getBoundingClientRect(); return {x: b.left + 10, y: b.top + 10}; })()`);
  for (const type of ['mousePressed', 'mouseReleased'])
    await pg.send('Input.dispatchMouseEvent', {type, x: r.x, y: r.y, button, modifiers, clickCount: 1,
                                               buttons: type === 'mousePressed' ? (button === 'middle' ? 4 : 1) : 0});
};
const key = async (target, k, code, vk, modifiers) => {
  for (const type of ['rawKeyDown', 'keyUp'])
    await target.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
};
const toSpace = async id => {
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  return until(() => sb.eval(`document.querySelector('.sp[data-space="${id}"]').classList.contains('on')`), 4000);
};

check(!!await titled('set:home'), 'Home sets its cookie in the default storage');
// A new tab in Home, as Ctrl+T would: the default storage, the cookie there.
await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=home2`});
check(!!await titled('read:home'), 'a new tab in Home is sent Home\'s cookie');

check(!!await toSpace(2), 'switched to Work');
await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=work1`});
const w1 = await until(async () => (await pages()).find(t => t.url.includes('n=work1') && t.title.startsWith('read:')), 6000);
check(w1?.title === 'read:none', `a new tab in Work isn't sent Home's cookie (${w1?.title})`);
await br.send('Target.createTarget', {url: `${ORIGIN}/set?who=work`});
check(!!await titled('set:work'), 'Work sets its own');
await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=work2`});
const w2 = await until(async () => (await pages()).find(t => t.url.includes('n=work2') && t.title.startsWith('read:')), 6000);
check(w2?.title === 'read:work', `a new tab in Work is sent Work's (${w2?.title})`);

// From a Work tab: links and window.open, in Work's storage.
if (w2) {
  const pg = cdp(w2.webSocketDebuggerUrl); await pg.ready;
  await click(pg, 'l', 'middle');
  check(await readFor('from=link') === 'read:work', `a link middle-clicked in Work opens in Work's storage (${await readFor('from=link', 100)})`);
  await click(pg, 'b');
  check(await readFor('from=blank') === 'read:work', `a target=_blank noopener link from Work stays in Work's storage (${await readFor('from=blank', 100)})`);
  // As a click would: with a user gesture, or it's a blocked popup.
  await pg.send('Runtime.evaluate', {expression: `window.open('/read?from=open', '_blank', 'noopener'), 1`, userGesture: true});
  check(await readFor('from=open') === 'read:work', `window.open with noopener from Work stays in Work's storage (${await readFor('from=open', 100)})`);
  // Ctrl+Shift+T brings a closed Work tab back in Work's storage.
  const gone = (await pages()).find(t => t.url.includes('from=open'));
  if (gone) await br.send('Target.closeTarget', {targetId: gone.id});
  await until(async () => !(await pages()).some(t => t.url.includes('from=open')), 4000);
  await key(pg, 'T', 'KeyT', 84, 2 | 8);
  check(await readFor('from=open') === 'read:work', `Ctrl+Shift+T brings it back in Work's storage (${await readFor('from=open', 100)})`);
  // LOAF-493: a tab a page opens by script, keeping its opener, starts on
  // the initial about:blank in Work's storage, as its opener's. Shown, it
  // was taken for a tab in the wrong storage and swapped for a fresh one,
  // and the page it was opened for went to the tab thrown away: it stayed
  // on about:blank. Both ways sites do it: window.open(url), and an empty
  // window.open('') given its address a moment later.
  await pg.send('Runtime.evaluate', {expression: `window.__pop1 = window.open('/read?from=opener', '_blank'), 1`, userGesture: true});
  check(await readFor('from=opener') === 'read:work', `window.open with its opener from Work opens the page, in Work's storage (${await readFor('from=opener', 100) || 'never loaded'})`);
  await pg.send('Runtime.evaluate', {expression: `(() => { const w = window.open('', '_blank'); window.__pop2 = w; setTimeout(() => { w.location = '/read?from=later'; }, 500); return 1; })()`, userGesture: true});
  check(await readFor('from=later') === 'read:work', `window.open('') given its address after opens the page, in Work's storage (${await readFor('from=later', 100) || 'never loaded'})`);
  const reach = await pg.eval(`[window.__pop1, window.__pop2].map(w => w && !w.closed ? (() => { try { return w.document.title; } catch (e) { return 'unreachable'; } })() : 'closed').join(',')`);
  check(reach === 'read:work,read:work', `the opener still reaches both tabs it opened (${reach})`);
  const blanks = (await targets()).filter(t => t.type === 'page' && t.url === 'about:blank');
  check(blanks.length === 0, `no tab left on about:blank (${blanks.length})`);
  await pg.eval(`window.__pop1?.close(), window.__pop2?.close(), 1`);
  pg.close();
}

// The ways a Work page left Work's storage (LOAF-681).
{
  const opened = async url => {
    await br.send('Target.createTarget', {url});
    const t = await until(async () => (await targets()).find(t => t.type === 'page' && t.url.replace(/^loafer:\/\/history/, 'chrome://loafer-history').startsWith(url)));
    if (!t) return null;
    const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.id = t.id;
    await until(() => c.eval(`document.readyState === 'complete'`));
    return c;
  };
  const closeAll = async marker => { for (const t of (await targets()).filter(t => t.type === 'page' && t.url.includes(marker))) await br.send('Target.closeTarget', {targetId: t.id}); };
  await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=inhistory`});
  await readFor('n=inhistory');
  await closeAll('n=inhistory');
  const hist = await opened('chrome://loafer-history/');
  const link = await until(() => hist?.eval(`(() => { const a = [...document.querySelectorAll('.link')].find(a => a.href.includes('n=inhistory')); if (a) a.id = 'hl'; return !!a; })()`));
  if (link) await click(hist, 'hl');
  await until(() => requests.filter(r => r[1].includes('n=inhistory')).length > 1, 5000);
  check(sentTo('n=inhistory') === 'work,work', `a page opened from the history in Work is sent Work's cookie (${sentTo('n=inhistory')})`);
  hist?.close();
  await closeAll('n=inhistory');
  if (!WIN) {
    const file = path.join(TMP, 'local.html');
    fs.writeFileSync(file, `<!doctype html><title>local</title><a id=l href="${ORIGIN}/read?from=file" style="display:block;padding:20px">go</a>`);
    const local = await opened(`file://${file}`);
    if (local) await click(local, 'l');
    await until(() => sentTo('from=file') !== 'not asked', 5000);
    await sleep(500);
    check(sentTo('from=file') === 'work', `a link in a file of one's own, opened in Work, is too (${sentTo('from=file')})`);
    check((await pages()).filter(t => t.url.includes('from=file')).length === 1 && !(await targets()).some(t => t.url.includes('local.html')), 'in the file\'s tab, no other left behind');
    local?.close();
    await closeAll('from=file');
  }
  await br.send('Target.createTarget', {url: `view-source:${ORIGIN}/read?n=source`});
  await until(() => sentTo('n=source') !== 'not asked', 5000);
  await sleep(500);
  check(sentTo('n=source') === 'work', `a page's source, opened in Work, is Work's page (${sentTo('n=source')})`);
  await closeAll('n=source');

  // A download given up and asked for again.
  await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=bank`});
  const bankT = await until(async () => (await pages()).find(t => t.url.includes('n=bank') && t.title === 'read:work'));
  if (bankT) {
    const bank = cdp(bankT.webSocketDebuggerUrl); await bank.ready;
    await bank.eval(`(() => { const a = document.createElement('a'); a.href = '/statement'; a.id = 'dl'; a.textContent = 'statement'; a.style = 'display:block;padding:20px'; document.body.append(a); return 1; })()`);
    await click(bank, 'dl');
    await until(() => sentTo('/statement') !== 'not asked', 5000);
    await sb.eval(`document.querySelector('#downloads').click(), 1`);
    const act = name => until(() => sb.eval(`(() => { const b = [...document.querySelectorAll('#dl-list .dl .dl-acts button')].find(b => (b.title || b.textContent) === '${name}'); b?.click(); return !!b; })()`), 6000);
    const row = () => sb.eval(`(() => { const r = document.querySelector('#dl-list .dl'); return r ? r.querySelector('.dl-status').textContent + ' [' + [...r.querySelectorAll('.dl-acts button')].map(b => b.title || b.textContent).join(', ') + ']' : 'no download listed'; })()`);
    const cancelled = await act('Cancel');
    fileWhole = true;
    const again = await act('Retry');
    await until(() => sentTo('/statement').includes(','), 6000);
    check(cancelled && again && sentTo('/statement') === 'work,work', `a download from Work, cancelled and retried, is asked for as Work both times (${sentTo('/statement')}; Cancel ${!!cancelled}, Retry ${!!again}; ${await row()})`);
    const file = () => WIN ? ssh(`type ${DL}\\statement*.bin 2>nul`).stdout.trim() :
        fs.readdirSync(DL).filter(f => /^statement.*bin$/.test(f)).map(f => fs.readFileSync(path.join(DL, f), 'utf8')).join();
    const said = await until(() => file().endsWith('of work') && file(), 6000) || file();
    check(said === 'account of work', `and the file is Work's (${said.slice(0, 60)})`);
    await sb.eval(`document.querySelector('#downloads').click(), 1`);
    // A tab it opens once Home is on screen: Work's, in its own list.
    await bank.send('Runtime.evaluate', {expression: `setTimeout(() => { window.__late = window.open('/read?from=late', '_blank'); }, 2000), 1`, userGesture: true});
    await toSpace(1);
    check(await readFor('from=late') === 'read:work', `a tab a Work page opens while Home is on screen has Work's cookie (${await readFor('from=late', 100)})`);
    await sleep(1200);
    const list = () => sb.eval(`(() => ({on: document.querySelector('.sp.on')?.dataset.space, rows: [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent)}))()`);
    const home = await list();
    const seen = [];
    for (const t of await pages()) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; if (await c.eval(`document.visibilityState === 'visible'`)) seen.push(t.title); c.close(); }
    check(home.on === '1' && !home.rows.includes('read:work') && !seen.includes('read:work'), `Home stays as it is: its own tabs, its own page on screen (space ${home.on}; ${home.rows.join(', ')}; on screen ${seen.join(', ') || 'nothing'})`);
    await toSpace(2);
    await sleep(600);
    const lateRow = await sb.eval(`[...document.querySelectorAll('.today-list .tab .t')].filter(t => t.textContent === 'read:work').length`);
    const lateT = (await pages()).find(t => t.url.includes('from=late'));
    check(!!lateT && lateRow >= 2, `it is in Work's list (${lateRow} of Work's pages there)`);
    check(await bank.eval(`!!window.__late && !window.__late.closed`), 'and the page that opened it still reaches it');
    bank.close();
    await closeAll('from=late');
    await closeAll('n=bank');
  } else check(false, 'the page to download from opened in Work');
}

// Lab, empty, also on the Work profile: a page typed into its blank tab
// goes in a tab of Work's storage in its place.
async function typeInEmpty(marker, want, what) {
  const blank = await until(async () => {
    for (const t of (await targets()).filter(t => t.type === 'page' && !(t.url || '').startsWith('chrome://loafer-') && !t.url.startsWith(ORIGIN))) {
      const c = cdp(t.webSocketDebuggerUrl); await c.ready;
      const v = await c.eval(`document.visibilityState === 'visible'`);
      if (v) return c;
      c.close();
    }
    return null;
  }, 6000);
  if (blank) {
    await key(blank, 'l', 'KeyL', 76, 2);
    const barT = await until(async () => {
      for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
        const c = cdp(t.webSocketDebuggerUrl); await c.ready;
        if (await c.eval(`document.visibilityState === 'visible'`)) return c;
        c.close();
      }
      return null;
    }, 6000);
    if (barT) {
      // Typed once the bar has opened: its opening, slower than this on a
      // Dev build, clears the field (an empty window's bar starts empty).
      await until(async () => {
        await barT.eval(`(() => { const i = document.getElementById('input');
            if (!i.value.endsWith('${marker}')) { i.value = ${JSON.stringify(ORIGIN + '/read?' + marker)};
              i.dispatchEvent(new Event('input', {bubbles: true})); } return 1; })()`);
        await sleep(400);
        return barT.eval(`document.getElementById('input').value.endsWith('${marker}') && document.querySelectorAll('.match').length > 0`);
      }, 8000);
      const before = await barT.eval(`[...document.querySelectorAll('.match')].slice(0, 4).map(r => r.textContent.trim().slice(0, 60)).join(' / ') + ' | field ' + document.getElementById('input').value.slice(-20) + ' | visible ' + document.visibilityState`).catch(e => String(e));
      await key(barT, 'Enter', 'Enter', 13, 0);
      const typed = await readFor(marker, 20000);
      if (typed !== want) console.log(`   (bar rows at Enter: ${before})`);
      check(typed === want, `${what} (${typed})`);
      if (typed !== want) console.log(`   (pages: ${(await targets()).filter(t => t.type === 'page').map(t => `${t.url} "${t.title}"`).join(' ; ')}; bar field ${JSON.stringify(await barT.eval(`document.getElementById('input')?.value`).catch(() => 'gone'))})`);
      barT.close();
    } else check(false, 'the command bar opened over the empty window');
    blank.close();
  } else check(false, 'the space shows its blank tab');
}
check(!!await toSpace(3), 'switched to Lab, empty');
await sleep(800);
await typeInEmpty('n=typed', 'read:work', "a page typed into Lab's empty window is in Work's storage");

// Back in Home, the default storage still has Home's alone.
check(!!await toSpace(1), 'switched back to Home');
check(await sb.eval(`document.getElementById('space-profile').hidden`) === true, 'Home, on the default, names no profile in its header');
await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=home3`});
const h3 = await until(async () => (await pages()).find(t => t.url.includes('n=home3') && t.title.startsWith('read:')), 6000);
check(h3?.title === 'read:home', `Home's storage still has Home's cookie, not Work's (${h3?.title})`);

// --- moving a tab from Home to Work ------------------------------------------
const rowOf = title => `[...document.querySelectorAll('.tab')].find(t => t.querySelector('.t')?.textContent === ${JSON.stringify(title)})`;
// Its menu's "Move to space" entry for |space|, clicked; returns its note.
const moveByMenu = async (title, space) => sb.eval(`(async () => {
  const row = ${rowOf(title)};
  if (!row) return 'no row';
  const r = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 10}));
  await new Promise(f => setTimeout(f, 300));
  const item = [...document.querySelectorAll('.ctx-space')].find(i => i.textContent.startsWith(${JSON.stringify(space)}));
  if (!item) return 'no item';
  const note = item.querySelector('.ctx-note')?.textContent || '';
  item.click();
  return note;
})()`);
await br.send('Target.createTarget', {url: `${ORIGIN}/read?mv=mover`});
const mover = await until(async () => (await pages()).find(t => t.title === 'mover:home'), 6000);
if (mover) {
  const pg = cdp(mover.webSocketDebuggerUrl); await pg.ready;
  await pg.eval(`window.__mark = 'original', 1`);
  await until(() => sb.eval(`!!${rowOf('mover:home')}`), 4000);
  const note = await moveByMenu('mover:home', 'Work');
  check(note === 'reopens as Work', `the move menu says Work "reopens as Work" (${note})`);
  const reopened = await until(async () => (await pages()).find(t => t.title === 'mover:work'), 6000);
  check(!!reopened, 'moved to Work, it reopens there in Work\'s storage');
  const undoText = await until(() => sb.eval(`(() => { const u = document.getElementById('undo'); return !u.hidden && u.textContent; })()`), 3000);
  check(/Reopened in Work, signed in as Work/.test(undoText || ''), `the undo bar says so (${undoText})`);
  await sb.eval(`document.getElementById('undo-btn').click(), 1`);
  const back = await until(async () => (await pg.eval(`window.__mark`)) === 'original' &&
                                       !(await pages()).some(t => t.title === 'mover:work'), 4000);
  check(!!back, 'Undo brings back the very page, and the reopened one goes');
  check(!!await until(() => sb.eval(`!!${rowOf('mover:home')}`), 3000), 'its row is back in Home');
  pg.close();
} else check(false, 'the page to move opened in Home');

// A page busy navigating itself, moved to Work (LOAF-578). The original,
// held for Undo outside every window, went on finishing navigations, and
// the browser crashed a second or two later; a tab moved in its first ten
// seconds crashed at the ten-second mark. One undone after its page has
// navigated in the hold, one left moved past both.
const running = () => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
await br.send('Target.createTarget', {url: `${ORIGIN}/busy?mv=busyundo`});
const busyT = await until(async () => (await pages()).find(t => t.title === 'busyundo:home'), 6000);
if (busyT) {
  const bp = cdp(busyT.webSocketDebuggerUrl); await bp.ready;
  await bp.eval(`window.__mark = 'original', 1`);
  await until(() => sb.eval(`!!${rowOf('busyundo:home')}`), 4000);
  const navs = () => bp.eval(`+new URLSearchParams(location.search).get('n')`);
  const atMove = await navs();
  await moveByMenu('busyundo:home', 'Work');
  const there = await until(async () => (await pages()).find(t => t.title === 'busyundo:work'), 6000);
  await sleep(3000);  // hidden, its timer runs about once a second
  const before = (await navs()) - atMove;
  await sb.eval(`document.getElementById('undo-btn').click(), 1`);
  const back = await until(async () => (await bp.eval(`window.__mark`)) === 'original' &&
                                       !(await pages()).some(t => t.title === 'busyundo:work'), 4000);
  check(!!there && !!back && before >= 1 && !exited && await running(),
        `a page navigating itself, moved to Work and undone after ${before} navigations in the hold: the very page is back, the browser still running`);
  bp.close();
} else check(false, 'the busy page opened in Home');
await br.send('Target.createTarget', {url: `${ORIGIN}/busy?mv=busystay`});
const stayT = await until(async () => (await pages()).find(t => t.title === 'busystay:home'), 6000);
if (stayT) {
  const born = Date.now();
  await until(() => sb.eval(`!!${rowOf('busystay:home')}`), 4000);
  await moveByMenu('busystay:home', 'Work');
  const there = await until(async () => (await pages()).find(t => t.title === 'busystay:work'), 6000);
  await sleep(Math.max(0, born + 12000 - Date.now()));  // past the hold, and the tab's ten seconds
  const alive = !exited && await running();
  check(!!there && alive, `a busy page moved to Work in its first seconds: reopened there, the browser still running ${Math.round((Date.now() - born) / 1000)} s on`);
  if (!alive) process.exit(1);
} else check(false, 'the second busy page opened in Home');
// Gone again, so they don't busy the rest, nor come back with its restarts.
for (const t of (await pages()).filter(t => /^busy(undo|stay):/.test(t.title))) {
  await br.send('Target.closeTarget', {targetId: t.id});
}

// A "Leave site?" handler alone: moved without asking, Undo there for it.
await br.send('Target.createTarget', {url: `${ORIGIN}/unsaved?mv=draft`});
if (await until(async () => (await pages()).find(t => t.title === 'draft:home'), 6000)) {
  await until(() => sb.eval(`!!${rowOf('draft:home')}`), 4000);
  await moveByMenu('draft:home', 'Work');
  const moved = await until(async () => (await pages()).find(t => t.title === 'draft:work'), 6000);
  const asked = await sb.eval(`!document.getElementById('move-ask').hidden`);
  check(!!moved && !asked, `a page with a "Leave site?" handler moves without asking (moved ${!!moved}, asked ${asked})`);
} else check(false, 'the page with a leave handler opened in Home');

// Playing: asked first, as M1.
await br.send('Target.createTarget', {url: `${ORIGIN}/playing?mv=song`});
const songT = await until(async () => (await pages()).find(t => t.title === 'song:home'), 6000);
if (songT) {
  const sp = cdp(songT.webSocketDebuggerUrl); await sp.ready;
  await sp.send('Runtime.evaluate', {expression: 'window.play()', userGesture: true, awaitPromise: true});
  await sleep(1500);  // audible after a moment
  await until(() => sb.eval(`!!${rowOf('song:home')}`), 4000);
  await moveByMenu('song:home', 'Work');
  const ask = await until(() => sb.eval(`(() => { const a = document.getElementById('move-ask'); return !a.hidden &&
      {q: a.querySelector('.ma-q').textContent, text: a.querySelector('.ma-text').textContent}; })()`), 3000);
  check(ask?.q === 'Move it to Work?' && /is playing\. It reopens signed in as Work and starts again\./.test(ask?.text || ''),
        `a playing tab asks first: "${ask?.q}" "${ask?.text}"`);
  await sb.eval(`document.getElementById('move-no').click(), 1`);
  await sleep(600);
  check(!!await sb.eval(`!!${rowOf('song:home')}`) && !(await pages()).some(t => t.title === 'song:work'),
        'Cancel leaves it in Home, playing');
  await moveByMenu('song:home', 'Work');
  await until(() => sb.eval(`!document.getElementById('move-ask').hidden`), 3000);
  await sb.eval(`document.getElementById('move-go').click(), 1`);
  check(!!await until(async () => (await pages()).find(t => t.title === 'song:work'), 6000), 'Move it reopens it in Work');
  sp.close();
} else check(false, 'the playing page opened in Home');

// --- Home given the Work profile, "As I open them" -----------------------------
await sb.eval(`document.getElementById('space-head').click(), 1`);
const prows = await until(() => sb.eval(`[...document.querySelectorAll('#profile-list .pchip:not(.add)')].map(p => p.textContent).join(',')`), 3000);
check(prows === 'DDefault,WWork', `the editor shows the profiles as chips, each with its initial (${prows})`);
// The space's own chip reads: its text in the sidebar's text colour, over
// the pill's shade -- it was filled in the text's colour, its text unseen.
const chipInk = await sb.eval(`(() => { const on = document.querySelector('#profile-list .pchip.on');
    const ink = getComputedStyle(document.body).getPropertyValue('--text').trim();
    const probe = document.createElement('span'); probe.style.color = ink; document.body.append(probe);
    const want = getComputedStyle(probe).color; probe.remove();
    return {text: getComputedStyle(on).color, want, bg: getComputedStyle(on).backgroundColor}; })()`);
check(chipInk?.text === chipInk?.want && chipInk?.bg !== chipInk?.text,
      `the space's own chip reads, its text the sidebar's text colour (${JSON.stringify(chipInk)})`);
await sb.eval(`[...document.querySelectorAll('#profile-list .pchip')].find(r => r.textContent === 'WWork').click(), 1`);
const ask = await until(() => sb.eval(`(() => { const a = document.getElementById('profile-ask'); return !a.hidden && a.textContent; })()`), 3000);
check(/This space has \d+ tabs? open.*signed in as Default\. Switch (it|them) to Work when you save\?/.test(ask || ''), `giving Home Work asks about its open tabs (${ask})`);
await sb.eval(`[...document.querySelectorAll('#profile-ask button')].find(b => b.textContent === 'As I open them').click(), 1`);
await sb.eval(`document.getElementById('sheet-save').click(), 1`);
check(!!await until(() => sb.eval(`document.getElementById('space-profile').textContent === 'W' && document.getElementById('space-profile').title === 'Signed in as Work' && !document.getElementById('space-profile').hidden`), 3000),
      'Home\'s header now has Work\'s circle, naming it');
const dimmed = await until(() => sb.eval(`(() => { const r = ${rowOf('read:home')}; return r && r.classList.contains('unloaded'); })()`), 3000);
check(!!dimmed, 'its tabs dim, to switch as each is opened');
await sb.eval(`${rowOf('read:home')}.click(), 1`);
check(!!await until(async () => (await pages()).some(t => t.title === 'read:work' && (t.url.includes('n=home2') || t.url.includes('n=home3'))), 6000),
      'a Home tab opened reopens in Work\'s storage');

sb.close();
await quitCleanly(child, log, check, 'space profiles', () => br.send('Browser.close'));
// On disk: Work's storage is a partition of its own. Read once the browser
// is gone: on Windows (LOAF-473) the profile comes back from the VM then.
const partitions = path.join(profile, 'Default', 'Storage', 'ext');
check(fs.existsSync(partitions) && fs.readdirSync(partitions).length > 0,
      `Work's storage is a partition of its own on disk (${fs.existsSync(partitions) ? fs.readdirSync(partitions).join(' ') : 'none'})`);

// After a restart, Work's tabs come back in Work's storage.
console.log('>> after a restart');
// Idle spaces unload, after seconds here (verify-memory-saver's switch).
{
  const prefsPath = path.join(profile, 'Default', 'Preferences');
  const prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
  prefs.loafer.spaces.unload_after_minutes = 15;
  fs.writeFileSync(prefsPath, JSON.stringify(prefs));
}
exited = false;
child = launch(['--loafer-space-unload-seconds=3']);
child.on('exit', () => { exited = true; });
br = await up();
await sidebar();
check(!!await toSpace(2), 'switched to Work');
const back = await until(async () => (await pages()).find(t => t.url.includes('n=work2')), 8000);
if (back) {
  // Shown, it loads -- in the tab it came back in, if that has the right
  // storage; swapped for one that has, if not (either way, read:work).
  await br.send('Target.activateTarget', {targetId: back.id});
  const t = await readFor('n=work2', 8000);
  const same = (await pages()).some(p => p.id === back.id);
  if (process.env.KEEP) console.log('DEBUG', same, JSON.stringify((await pages()).map(p => [p.title, p.url.slice(-12)])));
  check(t === 'read:work', `a Work tab restored after a restart is in Work's storage (${t})`);
  // Unloaded while Home is on screen: its tab is replaced by an empty one.
  const loaded = (await pages()).find(p => p.url.includes('n=work2'));
  check(!!await toSpace(1), 'switched to Home');
  const unloaded = await until(async () => {
    const now = (await pages()).find(p => p.url.includes('n=work2'));
    return now && loaded && now.id !== loaded.id ? now : null;
  }, 20000);
  check(!!unloaded, 'Work\'s idle tab is unloaded');
  const since = Date.now();
  check(!!await toSpace(2), 'switched back to Work');
  if (unloaded) {
    await br.send('Target.activateTarget', {targetId: unloaded.id});
    // An unloaded tab keeps its title: the reload is its request arriving.
    const sentNow = () => requests.filter(r => r[0] >= since && r[1].includes('n=work2')).map(r => r[2] || 'none');
    await until(() => sentNow().length > 0, 15000);
    const again = await readFor('n=work2', 8000);
    const sent = sentNow();
    check(again === 'read:work' && sent.length > 0 && sent.every(c => c === 'work'),
          `shown again, it reloads in Work's storage from its first request (${again}; sent ${sent.join(' ')})`);
  }
} else check(false, 'Work\'s tab came back after the restart');

// Settings > Profiles (LOAF-301), as the maintainer picked it (V3): a card per
// profile with its spaces, the chosen one's details in a panel. A new one made
// from "+ New profile", recoloured and deleted there; the default renamed and
// recoloured, and the sidebar's chips following.
{
  await br.send('Target.createTarget', {url: 'chrome://settings/'});
  const stT = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-settings')), 8000);
  if (stT) {
    const st = cdp(stT.webSocketDebuggerUrl); await st.ready;
    await until(() => st.eval(`!!document.querySelector('.group[data-group="profiles"]')`), 6000);
    await st.eval(`document.querySelector('.group[data-group="profiles"]').click(), 1`);
    const cardsOf = () => st.eval(`[...document.querySelectorAll('#profiles-list .profile-card:not(.add)')].map(c =>
        c.querySelector('.profile-card-name')?.textContent + ': ' + c.querySelector('.profile-card-spaces')?.textContent)`);
    const listed = await until(async () => { const r = await cardsOf(); return r?.length >= 2 ? r : null; }, 6000);
    check(!!listed && /^Default: /.test(listed[0]) && listed.some(r => /^Work: .*Work.*Lab/.test(r)),
          `Settings shows a card per profile with its spaces (${JSON.stringify(listed)})`);
    const panel = () => st.eval(`document.querySelector('#profile-detail .profile-name')?.value`);
    check(await panel() === 'Default' && await st.eval(`!!document.getElementById('profile-0').classList.contains('on')`),
          'the default\'s card is chosen, its details beside the cards');
    check(await st.eval(`!document.getElementById('profile-0-delete') && !!document.getElementById('profile-0-clear')`),
          'the default can be cleared but not deleted');

    // A new one: "+ New profile", typed, its colour picked as it's named
    // (2026-10-27), Enter.
    await st.eval(`document.getElementById('profile-new').click(), 1`);
    await until(() => st.eval(`!!document.getElementById('profile-new-name')`), 3000);
    check(await st.eval(`document.querySelectorAll('#profile-new-colors .profile-swatch').length === 6 &&
        document.querySelectorAll('#profile-new-colors .profile-swatch.on').length === 1`),
          'the new profile\'s colours shown as it\'s named, the next one picked');
    await st.eval(`document.getElementById('profile-new-name').focus(), 1`);
    await st.send('Input.insertText', {text: 'Errands'});
    await st.eval(`document.querySelectorAll('#profile-new-colors .profile-swatch')[2].click(), 1`);
    check(await st.eval(`document.activeElement?.id === 'profile-new-name'`), 'a colour picked leaves the keys in the name');
    await key(st, 'Enter', 'Enter', 13, 0);
    const made = await until(async () => (await cardsOf())?.find(r => r.startsWith('Errands: ')), 4000);
    check(!!made, `a new profile is made from + New profile (${made})`);
    const id = await st.eval(`[...document.querySelectorAll('#profiles-list .profile-card')].find(c => c.querySelector('.profile-card-name')?.textContent === 'Errands')?.dataset.id`);
    const avOf = () => st.eval(`getComputedStyle(document.querySelector('#profile-${id} .profile-av')).backgroundColor`);
    const made_in = await until(() => avOf().then(c => c === 'rgb(79, 191, 134)' && c), 3000);
    check(!!made_in, `in the colour picked as it was named (${made_in || await avOf()})`);
    check(!!await until(async () => (await panel()) === 'Errands', 3000), 'and chosen, its details shown');
    check(await st.eval(`document.querySelectorAll('#profile-detail .profile-swatch').length`) === 6,
          'its colours in the panel');
    await st.eval(`document.querySelectorAll('#profile-detail .profile-swatch')[3].click(), 1`);
    const colour = await until(() => avOf().then(c => c === 'rgb(226, 120, 158)' && c), 3000);
    check(!!colour, `and recoloured (${colour})`);
    // Made with the button too, and Cancel making nothing.
    await st.eval(`document.getElementById('profile-new').click(), 1`);
    await until(() => st.eval(`!!document.getElementById('profile-new-cancel')`), 3000);
    await st.eval(`document.getElementById('profile-new-cancel').click(), 1`);
    check(await st.eval(`!document.getElementById('profile-new-name') && document.querySelectorAll('#profiles-list .profile-card:not(.add)').length`) === (listed?.length || 0) + 1,
          'Cancel makes nothing');
    await st.eval(`document.getElementById('profile-${id}-delete').click(), 1`);
    await until(() => st.eval(`!!document.getElementById('profile-delete-confirm')`), 3000);
    await st.eval(`document.getElementById('profile-delete-confirm').click(), 1`);
    check(!!await until(async () => !(await cardsOf())?.some(r => r.startsWith('Errands: ')), 4000), 'and deleted, after a question');

    // The default, renamed as typed and recoloured.
    await st.eval(`document.getElementById('profile-0').click(), 1`);
    await until(async () => (await panel()) === 'Default', 3000);
    await st.eval(`(() => { const i = document.getElementById('profile-0-name'); i.focus(); i.select(); return 1; })()`);
    await st.send('Input.insertText', {text: 'Personal'});
    await key(st, 'Enter', 'Enter', 13, 0);
    await st.eval(`document.querySelectorAll('#profile-detail .profile-swatch')[1].click(), 1`);
    const def = await until(async () => {
      const r = await st.eval(`(() => { const c = document.getElementById('profile-0');
          return c.querySelector('.profile-card-name').textContent + ' ' + getComputedStyle(c.querySelector('.profile-av')).backgroundColor; })()`);
      return r === 'Personal rgb(78, 166, 220)' && r;
    }, 4000);
    check(!!def, `the default is renamed and recoloured (${def})`);
    // A fresh look at the page: kept by the browser, not only drawn.
    await st.eval(`location.reload(), 1`);
    await until(() => st.eval(`!!document.querySelector('.group[data-group="profiles"]')`), 6000);
    await st.eval(`document.querySelector('.group[data-group="profiles"]').click(), 1`);
    const kept = await until(async () => { const r = await cardsOf(); return r?.[0]?.startsWith('Personal: ') && r[0]; }, 4000);
    check(!!kept, `and kept so (${kept})`);
    // The sidebar's chips follow: its name and colour.
    await sb.eval(`document.getElementById('space-head').click(), 1`);
    const chip = await until(() => sb.eval(`(() => { const c = [...document.querySelectorAll('#profile-list .pchip:not(.add)')][0];
        return c && c.textContent + ' ' + getComputedStyle(c.querySelector('.pav')).backgroundColor; })()`).then(r => r?.startsWith('PPersonal rgb(78, 166, 220)') && r), 3000);
    check(!!chip, `the editor's chips show it (${chip})`);
    await sb.eval(`document.getElementById('sheet-cancel').click(), 1`);
    st.close();
  } else check(false, 'Settings opened');
}

// Clearing cookies, as Settings' Clear browsing data does: Work's go too.
{
  // First the tabs that set a cookie as they load (/set?who=home, the
  // launch's, and /set?who=work) go: restored after the restart, or
  // unloaded with an idle space, they load again whenever they're shown --
  // and set their cookie again, after the clearing (LOAF-400: "read:home",
  // "read:work").
  for (const t of await pages()) {
    if (new URL(t.url).pathname === '/set') await br.send('Target.closeTarget', {targetId: t.id});
  }
  await until(async () => !(await pages()).some(t => new URL(t.url).pathname === '/set'), 5000);
  // A Work page on screen watches its own cookie, every few ms, and notes
  // when it goes: Date.now() is one clock across the renderers.
  await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=watch`});
  await readFor('n=watch');
  const watchT = (await pages()).find(t => t.url.includes('n=watch'));
  const watch = watchT && cdp(watchT.webSocketDebuggerUrl);
  if (watch) {
    await watch.ready;
    await watch.eval(`(() => { window.__had = document.cookie.includes('who=work'); window.__gone = null;
      const poll = () => { if (!document.cookie.includes('who=work')) window.__gone = Date.now(); else setTimeout(poll, 2); };
      poll(); return 1; })()`);
  }
  await br.send('Target.createTarget', {url: 'chrome://settings/clearBrowserData'});
  const st = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-settings')), 8000);
  if (st) {
    const c = cdp(st.webSocketDebuggerUrl); await c.ready;
    await until(() => c.eval(`typeof chrome.send === 'function'`), 5000);
    const done = await c.eval(`new Promise(res => {
      window.cr = window.cr || {};
      const id = 'loafer301';
      const prev = window.cr.webUIResponse;
      window.cr.webUIResponse = (cb, ok, v) => { if (cb === id) res(ok ? Date.now() : ok); else prev?.(cb, ok, v); };
      chrome.send('initializeClearBrowsingData', ['init301']);
      chrome.send('clearBrowsingData', [id, ['browser.clear_data.cookies'], 4]);
      setTimeout(() => res('timeout'), 8000);
    })`);
    // Each space profile's storage is cleared by a removal queued after the
    // default one's (loafer::ClearSpaceStorages), and nothing orders it
    // against Settings' "done" (LOAF-406): measured 12 ms before to 3 ms
    // after. Work's cookie must be gone within 100 ms of it -- it once
    // seemed a second late, which this still catches.
    const w = watch && await until(() => watch.eval(`window.__gone !== null && [window.__had, window.__gone]`), 6000);
    check(!!w && w[0] === true && typeof done === 'number' && w[1] - done <= 100,
          `clearing cookies clears Work's too, by the time Settings says done (${w ? `had it: ${w[0]}, gone ${w[1] - done} ms after done` : 'never gone'}; done: ${done})`);
    // And a page opened after has none.
    await br.send('Target.createTarget', {url: `${ORIGIN}/read?n=cleared`});
    const after = await readFor('n=cleared', 6000);
    check(after === 'read:none', `a Work page opened after has no cookie (${after})`);
    watch?.close();
    c.close();
  } else check(false, 'Settings opened to clear data');
}
sb.close();
await quitCleanly(child, log, check, 'space profiles, restarted', () => br.send('Browser.close'));

// --- favourites for each profile (LOAF-380) ----------------------------------
console.log('>> favourites for each profile');
profile = path.join(TMP, 'f');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
const FAV = name => ({url: `${ORIGIN}/fav/${name}`, title: `fav ${name}`});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 5, favorites: [FAV('a'), FAV('b'), FAV('c')], next_profile_id: 2,
  profiles: [{id: 1, name: 'Work'}],
  spaces: [{id: 1, name: 'Home', emoji: '', color: '#2fda85', folders: [], pins: []},
           {id: 2, name: 'Work', emoji: '', color: '#7fb2ff', profile: 1, folders: [], pins: []}]}}}));
const favLaunch = async () => {
  exited = false;
  child = launch([], `${ORIGIN}/read?n=fhome`);
  child.on('exit', () => { exited = true; });
  br = await up();
  await sidebar();
};
await favLaunch();
// The favourites the sidebar shows, by their paths: "/fav/a,/fav/b".
const favKeys = () => sb.eval(`[...document.querySelectorAll('#favs .fav[data-key]')]
    .map(t => new URL(t.dataset.key).pathname.replace('/fav/', '')).join()`);
const favsAre = async (want, ms = 4000) => !!await until(async () => (await favKeys()) === want || null, ms);
const favs = async (space, want, what) => {
  check(!!await toSpace(space), `switched to ${space === 1 ? 'Home' : 'Work'}`);
  check(await favsAre(want), `${what} (${await favKeys()})`);
};
await favs(1, 'a,b,c', 'Shared: Home shows the favourites');
await favs(2, 'a,b,c', 'Shared: Work shows the same');

// Settings > Profiles, its Favourites switch.
const profilesPage = async () => {
  await br.send('Target.createTarget', {url: 'chrome://settings/'});
  const t = await until(async () => (await targets()).find(x => (x.url || '').startsWith('chrome://loafer-settings')), 8000);
  if (!t) return null;
  const st = cdp(t.webSocketDebuggerUrl); await st.ready;
  await until(() => st.eval(`!!document.querySelector('.group[data-group="profiles"]')`), 6000);
  await st.eval(`document.querySelector('.group[data-group="profiles"]').click(), 1`);
  await until(() => st.eval(`!!document.querySelector('#favourites-mode button.on')`), 4000);
  return st;
};
const mode = st => st.eval(`document.querySelector('#favourites-mode button.on')?.textContent`);
const counts = st => st.eval(`[...document.querySelectorAll('#profiles-list .profile-card:not(.add)')].map(c =>
    c.querySelector('.profile-card-name').textContent + ' ' + (c.querySelector('.profile-card-favs')?.textContent || '-')).join(', ')`);
// "Each its own" pressed: the question, answered with |start| ("copy" or
// "empty"); returns the question's words.
const turnOn = async (st, start) => {
  await st.eval(`document.querySelector('#favourites-mode button[data-value="true"]').click(), 1`);
  const asked = await until(() => st.eval(`(() => { const d = document.getElementById('favourites-ask');
      return d && {title: d.querySelector('.dialog-title').textContent,
                   picked: document.getElementById('favourites-start-copy').getAttribute('aria-checked'),
                   empty: document.querySelector('#favourites-start-empty .row-sub')?.textContent,
                   mode: document.querySelector('#favourites-mode button.on')?.textContent}; })()`), 3000);
  if (start === 'empty') await st.eval(`document.getElementById('favourites-start-empty').click(), 1`);
  await st.eval(`document.getElementById('favourites-ask-confirm').click(), 1`);
  return asked;
};
let st = await profilesPage();
if (st) {
  check(await mode(st) === 'Shared', `Settings > Profiles: Favourites Shared to start (${await mode(st)})`);
  check(await counts(st) === 'Default -, Work -', `while shared, the cards count none (${await counts(st)})`);
  // Cancel first: nothing changes.
  await st.eval(`document.querySelector('#favourites-mode button[data-value="true"]').click(), 1`);
  await until(() => st.eval(`!!document.getElementById('favourites-ask')`), 3000);
  await st.eval(`document.getElementById('favourites-ask-cancel').click(), 1`);
  check(await mode(st) === 'Shared', 'Cancel leaves them shared');
  const asked = await turnOn(st, 'copy');
  check(asked?.title === 'Give each profile its own favourites?' && asked.picked === 'true' &&
        asked.empty === 'Default keeps today\'s list.' && asked.mode === 'Shared',
        `"Each its own" asks first, "today's favourites" picked, still Shared until answered (${JSON.stringify(asked)})`);
  check(!!await until(async () => (await mode(st)) === 'Each its own' && (await counts(st)) === 'Default 3 favourites, Work 3 favourites', 4000),
        `on, each starts with today's three, the cards say so (${await counts(st)})`);
} else check(false, 'Settings opened');
await favs(2, 'a,b,c', 'on: Work starts with today\'s favourites');
await favs(1, 'a,b,c', 'and so does Home');

// One added in Work, from a tab's menu.
check(!!await toSpace(2), 'switched to Work');
await br.send('Target.createTarget', {url: `${ORIGIN}/fav/d`});
await until(async () => (await pages()).some(t => t.url.endsWith('/fav/d') && t.title), 6000);
await sleep(300);
const addFromMenu = () => sb.eval(`(async () => {
  const r = document.querySelector('.today-list .tab.active'); const b = r.getBoundingClientRect();
  r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 5}));
  await new Promise(res => setTimeout(res, 150));
  const item = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith('Add to favorites'));
  item?.click(); return !!item; })()`);
check(await addFromMenu(), 'Work\'s tab has "Add to favorites"');
check(await favsAre('a,b,c,d'), `added in Work, it's in Work's (${await favKeys()})`);
await favs(1, 'a,b,c', 'not in Home\'s');
// One removed in Home, from its tile's menu.
await sb.eval(`(() => { const t = [...document.querySelectorAll('#favs .fav[data-key]')].find(t => t.dataset.key.endsWith('/fav/b'));
    const r = t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5})); return 1; })()`);
await sleep(150);
await sb.eval(`[...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.startsWith('Remove'))?.click(), 1`);
check(await favsAre('a,c'), `removed in Home, it goes from Home's (${await favKeys()})`);
await favs(2, 'a,b,c,d', 'and stays in Work\'s');
if (st) {
  check(!!await until(async () => (await counts(st)) === 'Default 2 favourites, Work 4 favourites', 4000),
        `the cards count each one's (${await counts(st)})`);
  // Deleting Work would take its favourites: the question says so. Cancelled.
  await st.eval(`document.getElementById('profile-1').click(), 1`);
  await until(() => st.eval(`!!document.getElementById('profile-1-delete')`), 3000);
  await st.eval(`document.getElementById('profile-1-delete').click(), 1`);
  const q = await until(() => st.eval(`document.querySelector('#profile-detail .profile-ask p')?.textContent`), 3000);
  check(/and its 4 favourites/.test(q || ''), `deleting Work mentions its favourites (${q})`);
  await st.eval(`document.getElementById('profile-ask-cancel')?.click(), 1`);
  st.close();
}
sb.close();
await quitCleanly(child, log, check, 'favourites for each profile', () => br.send('Browser.close'));
{
  const saved = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')).loafer?.spaces;
  const paths = l => (l || []).map(f => new URL(f.url).pathname.replace('/fav/', '')).join();
  check(saved?.separate_favorites === true && paths(saved.favorites) === 'a,c' && paths(saved.favorites_by_profile?.['1']) === 'a,b,c,d',
        `saved: the default's list where older builds read it, Work's beside it (${paths(saved?.favorites)} / ${paths(saved?.favorites_by_profile?.['1'])})`);
}
console.log('>> favourites for each profile, restarted');
await favLaunch();
await favs(1, 'a,c', 'after a restart, Home keeps its own');
await favs(2, 'a,b,c,d', 'and Work its own');
st = await profilesPage();
if (st) {
  check(await mode(st) === 'Each its own', `still each its own (${await mode(st)})`);
  // Shared again: one list, Default's first, Work's after, none twice.
  await st.eval(`document.querySelector('#favourites-mode button[data-value="false"]').click(), 1`);
  check(!!await until(async () => (await mode(st)) === 'Shared', 3000), 'Shared again, without a question');
  await favs(2, 'a,c,b,d', 'shared again: one list, Home\'s first, then Work\'s, without doubles');
  await favs(1, 'a,c,b,d', 'the same in Home');
  // On again, the others empty.
  await turnOn(st, 'empty');
  check(!!await until(async () => (await counts(st)) === 'Default 4 favourites, Work 0 favourites', 4000),
        `on with "Start the others empty" (${await counts(st)})`);
  await favs(2, '', '"Start the others empty": Work starts with none');
  await favs(1, 'a,c,b,d', 'and Home keeps today\'s');
  st.close();
} else check(false, 'Settings opened, restarted');
sb.close();
await quitCleanly(child, log, check, 'favourites for each profile, restarted', () => br.send('Browser.close'));
// --- dragged into Work (LOAF-515) ----------------------------------------------
// A tab dragged from Home, the sidebar switched to Work under it and let go
// in Work's Today or in its pinned area: it reopens in Work's storage as
// the menu's move does, the fresh tab placed, pinned and shown. The drop
// went on with the original -- out of the window by then, held for Undo --
// and the browser crashed (on Windows, both ways). Through a handler
// of the sidebar's own kind, as verify-private-window.mjs drags -- it takes
// the sidebar's place, so in a browser of its own, on a fresh profile.
console.log('>> dragged into a space on another profile');
profile = path.join(TMP, 'drag');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.copyFileSync(path.join(TMP, 'Preferences.seed'), path.join(profile, 'Default', 'Preferences'));
exited = false;
child = launch([], `${ORIGIN}/set?who=home`);  // Home's cookie; Work's storage has none
child.on('exit', () => { exited = true; });
br = await up();
await sidebar();
await titled('set:home');
// On Windows a tab's drag is Windows' own (DoDragDrop), following the real
// left button (scripts/win/pointer.mjs): there it is dragged for real, held
// on Work's switcher button until Work slides in, and let go in Work's
// list -- the very way it was done. Headless Linux has no desktop drag: a handler of
// the sidebar's own kind starts it, switches and drops, as
// verify-private-window.mjs does.
const WINDOWS = /Windows/.test((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json())['User-Agent'] || '');
if (!WINDOWS) {
  await sb.eval(`(async () => {
    const m = await import('./loafer_sidebar.mojom-webui.js');
    const cb = new m.PageCallbackRouter();
    const h = new m.PageHandlerRemote();
    m.PageHandlerFactory.getRemote().createPageHandler(cb.$.bindNewPipeAndPassRemote(), h.$.bindNewPipeAndPassReceiver());
    cb.onTabsChanged.addListener(tabs => window.__tabs = tabs.map(t => ({id: t.id, title: t.title, space: t.spaceId, pin: t.pinId})));
    window.__h = h;
    return true;
  })()`);
}
// Where in the sidebar's page: |sel|'s centre, or |dy| past its bottom.
const centre = sel => sb.eval(`(() => { const r = ${sel}?.getBoundingClientRect();
    return r && r.height ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
// And let go inside the window, the sidebar's own drop: it moves the tab,
// then pins it by the id it was dragged with -- the reopened tab's now
// (LOAF-515). On Windows the real drag above is that drop.
const DROPS = [['dragtoday', 'Today'], ['dragpin', 'pinned area'], ...(WINDOWS ? [] : [['droppin', 'pinned area', true]])];
for (const [mv, into, inWindow] of DROPS) {
  let to = null;
  await br.send('Target.createTarget', {url: `${ORIGIN}/read?mv=${mv}`});
  let ok;
  if (WINDOWS) {
    if (!await until(() => sb.eval(`!!${rowOf(`${mv}:home`)}`), 6000)) { check(false, `the page to drag (${mv}) opened in Home`); continue; }
    // Where to let go, measured in Work itself: its header names its
    // profile, so its lists can sit lower than Home's. Today: under New
    // Tab. The pins: Work has none, and an empty pinned area is 14px, 38
    // while a drag is on -- its top few pixels are in it either way.
    await toSpace(2);
    to = await sb.eval(`(() => { const n = document.querySelector('.today-list .newtab').getBoundingClientRect();
        const p = document.querySelector('.pinned-list').getBoundingClientRect();
        return ${into === 'Today'} ? [n.left + n.width / 2, n.bottom + 16] : [p.left + p.width / 2, p.top + 5]; })()`);
    await toSpace(1);
    await until(() => sb.eval(`!!${rowOf(`${mv}:home`)}`), 4000);
    const o = await screenOrigin(sb);
    const from = await centre(rowOf(`${mv}:home`));
    const icon = await centre(`document.querySelector('.sp[data-space="2"]')`);
    await sb.eval(`window.__pm = null; window.__pmOn || (window.__pmOn = document.addEventListener('pointermove', e => {
        const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
        const el = document.elementFromPoint(e.clientX, e.clientY);
        window.__pm = {x: e.clientX, y: e.clientY, b: e.buttons, pins: r('.pinned-list'), today: r('.today-list'), el: el && (el.className || el.tagName), sp: document.body.dataset.space || ''};
      }, true) || 1), 1`);
    await sb.eval(`window.__over = null; window.__overOn || (window.__overOn = document.addEventListener('dragover', e => {
        const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
        window.__over = {x: e.clientX, y: e.clientY, pins: r('.pinned-list'), today: r('.today-list'), lists: r('#lists')};
      }) || 1), 1`);
    const S = ([x, y]) => toScreen(o, x, y);
    const at = S(icon);
    ok = !!from && !!icon && await realDrag([S(from), S([from[0], from[1] + 14]), at, at, at, at, at, S([icon[0], icon[1] - 40]), S(to), S(to)]);
    const on = await until(() => sb.eval(`document.querySelector('.sp[data-space="2"]').classList.contains('on')`), 3000);
    check(!!on, `the drag held on Work's button brings Work on screen (${on})`);
  } else {
    const id = await until(() => sb.eval(`(window.__tabs || []).find(t => t.title === '${mv}:home')?.id`), 6000);
    if (!id) { check(false, `the page to drag (${mv}) opened in Home`); continue; }
    if (inWindow) {
      // endDrag's order: into the space, then the pin.
      await sb.eval(`window.__h.switchSpace(2), true`);
      await sleep(400);
      ok = await sb.eval(`(window.__h.moveTabToSpace(${id}, 2, false), window.__h.pinTab(2, ${id}, 0, 0), true)`);
    } else {
    await sb.eval(`window.__h.startTabDrag(${id}, 0, 0).then(() => true)`);
    await sb.eval(`window.__h.switchSpace(2), true`);
    await sleep(400);
    ok = await sb.eval(into === 'Today' ? `window.__h.acceptDraggedTab(0).then(r => r.ok)`
                                        : `window.__h.acceptDraggedTabAsPin(0, -1).then(r => r.ok)`);
    await sb.eval(`window.__h.endTabDrag(), true`).catch(() => {});
    }
  }
  await sleep(500);
  const alive = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
  check(alive && ok === true, `a Home tab dragged into Work's ${into}${inWindow ? ', let go inside the window' : ''}: taken, and the browser still running (ok ${ok}, running ${alive})`);
  if (!alive) process.exit(1);
  if (WINDOWS) {
    // The sidebar's own rows: Work on screen, the page in the list it was let go in.
    const list = into === 'Today' ? '.today-list' : '.pinned-list';
    const rows = () => sb.eval(`[...document.querySelectorAll('${list} .tab:not(.drop-slot)')].map(e => e.textContent.trim())`);
    const fresh = await until(async () => (await pages()).some(t => t.title === `${mv}:none`) &&
        (await rows()).some(t => t.includes(`${mv}`)), 8000);
    check(!!fresh, `it reopens in Work's storage, in Work's ${into === 'Today' ? 'list' : 'pins'} (${(await rows()).join(' | ')})`);
    if (!fresh) console.log(`   (aimed at ${JSON.stringify(to)}; last dragover ${JSON.stringify(await sb.eval('window.__over'))}; last pointermove ${JSON.stringify(await sb.eval('window.__pm'))})`);
    if (!fresh) console.log(`   (Work's Today: ${(await sb.eval(`[...document.querySelectorAll('.today-list .tab .t')].map(e => e.textContent).join(' | ')`))})`);
    // The original is held out of sight for Undo, still a page DevTools
    // lists until then: gone from Home's rows is what counts.
    await toSpace(1);
    const left = await until(async () => !await sb.eval(`!!${rowOf(`${mv}:home`)}`), 4000);
    check(!!left, 'and the Home original is out of the window, not in Home\'s list');
  } else {
    const fresh = await until(() => sb.eval(`(window.__tabs || []).find(t => t.title === '${mv}:none')`), 6000);
    check(fresh?.space === 2 && (into === 'Today' ? !fresh.pin : fresh.pin > 0),
          `it reopens in Work's storage, in Work${into === 'Today' ? '' : ', pinned'} (${JSON.stringify(fresh)})`);
    const gone = await sb.eval(`!(window.__tabs || []).some(t => t.title === '${mv}:home')`);
    check(gone, 'and the Home original is out of the window');
    await sb.eval(`window.__h.switchSpace(1), true`);
    await sleep(300);
  }
}
sb.close();
await quitCleanly(child, log, check, 'dragged into another profile', () => br.send('Browser.close'));

// --- an empty window left by another space (LOAF-681) ------------------------
// Loafer opened with a page in Home, Work visited and emptied again, then
// Home's page closed: the blank tab Chromium comes to next is the one Work
// left. An address typed there opened in Work, with Work's logins, and Home
// stayed empty. In a browser of its own: another tab in between hides it.
console.log('>> an empty window left by another space');
profile = path.join(TMP, 'empty');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.copyFileSync(path.join(TMP, 'Preferences.seed'), path.join(profile, 'Default', 'Preferences'));
exited = false;
child = launch([], `${ORIGIN}/set?who=home`);
child.on('exit', () => { exited = true; });
br = await up();
await sidebar();
await titled('set:home');
await toSpace(2);
await sleep(600);
await br.send('Target.createTarget', {url: `${ORIGIN}/set?who=work`});
await titled('set:work');
await sleep(600);
for (const t of (await pages()).filter(t => t.title === 'set:work')) await br.send('Target.closeTarget', {targetId: t.id});
await sleep(800);
await toSpace(1);
await sleep(600);
for (const t of await pages()) await br.send('Target.closeTarget', {targetId: t.id});
check(!!await until(async () => !(await pages()).length), 'Work emptied, then Home');
await sleep(800);
await typeInEmpty('n=inhome', 'read:home', "a page typed into Home's empty window is sent Home's cookie");
const homes = await sb.eval(`document.querySelector('.sp.on')?.dataset.space + ' ' + [...document.querySelectorAll('.today-list .tab .t')].map(t => t.textContent).join()`);
check(homes === '1 read:home', `and is in Home's list (${homes})`);
sb.close();
await quitCleanly(child, log, check, 'an empty window left by another space', () => br.send('Browser.close'));

server.close();
if (!process.env.KEEP) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} space profile check(s) failed` : '\nall space profile checks passed');
process.exit(failures ? 1 : 0);
