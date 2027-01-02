#!/usr/bin/env node
// A program asks before it is kept (LOAF-671): Chromium's own rules on when,
// Loafer's card and list to answer.
//
//   - The card above the footer: "Keep setup.run?", which site it is from,
//     Keep and Delete. It stays until it's answered, and nothing is in the
//     downloads folder under its name before. Keep puts it there and offers
//     Open; Delete leaves nothing, neither the file nor a line in the list.
//   - Pressed the moment it comes, neither counts: a page picks that moment.
//   - It asks for each kind of program (.run, .deb, .sh, .py, .desktop), never
//     for a photo, a film, a PDF, an Office file or a zip.
//   - It asks when a page starts the download by itself, on any site, and
//     when one is clicked on a site first opened today; not when it's clicked
//     on a site opened on an earlier day, nor for an address typed in the bar.
//   - Two share the card: "Keep 2 programs?", "Show them" opens the list,
//     each with its own two buttons there, the name in the row's full width.
//   - Over plain http the card says that instead, for a file that is no
//     program too (Chromium's own rule), and one Keep answers both.
//   - A long name keeps its end, which says what it is.
//   - The sidebar hidden, it slides out for the question, stays, and goes
//     once it's answered.
//   - A private window asks where to save each file (Chromium's own rule),
//     and that is the question: nothing is saved without it, and no card.
//   - Quit without an answer: nothing is left of the file, and nothing asks
//     at the next start.
//
//   node scripts/verify-keep.mjs <browser binary> <port>
//
// DL_SHOTS=<folder> keeps pictures of the card and the list. Uses <port>
// (DevTools), <port>+1 and <port>+2 (made-up sites, https and http). The earlier day is a visit
// moved three days back in the profile's History, so it needs sqlite3.
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1;
const NEW = `https://notes.example:${SP}`, KNOWN = `https://known.example:${SP}`, PLAIN = `http://plain.example:${SP + 1}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-keep-'));
const PROFILE = path.join(TMP, 'profile'), DL = path.join(TMP, 'downloads'), LOG = path.join(TMP, 'chrome.log');
fs.mkdirSync(DL);
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true},
  savefile: {default_directory: DL},
  loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));

const PROGRAMS = ['tool.deb', 'script.sh', 'thing.py', 'start.desktop'];
const FINE = ['photo.png', 'film.mp4', 'paper.pdf', 'letter.docx', 'files.zip'];
const LONG = 'invoice-december-2026-from-the-shop-around-the-corner.pdf.run';
const LINKS = ['setup.run', 'other.run', 'third.run', LONG, ...PROGRAMS, ...FINE];
const answer = (req, res) => {
  const name = decodeURIComponent(req.url.slice(1));
  if (LINKS.includes(name)) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`});
    res.end(`${name}\n`);
  } else {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><link rel="icon" href="data:,"><title>files</title>${LINKS.map((n, i) => `<a id="l${i}" href="/${n}" style="display:block;font-size:20px;padding:4px">${n}</a>`).join('')}`);
  }
};
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=check',
  '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))}, answer).listen(SP, '127.0.0.1');
http.createServer(answer).listen(SP + 1, '127.0.0.1');

// --- the browser ---------------------------------------------------------------
let child = null, exited = true, br = null, sb = null;
const thrown = [];
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(), listeners = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) listeners.forEach(l => l(m));
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(), on: l => listeners.push(l),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
const isSidebar = t => (t.url || '').startsWith('chrome://loafer-sidebar');
async function up() {
  exited = false;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter,HttpsUpgrades',
    '--password-store=basic', '--disable-audio-output', '--ignore-certificate-errors', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
    // Off the screen's corner: the headless pointer rests there, and would hold
    // the hidden sidebar out.
    '--ozone-override-screen-size=2400,1600', '--window-position=400,300',
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    '--host-resolver-rules=MAP *.example 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  const v = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.json()), 30000);
  const t = v && await until(async () => (await targets()).find(isSidebar), 15000);
  if (!t) { check(false, 'the browser and its sidebar came up'); process.exit(1); }
  br = await attach(v);
  sb = await attach(t);
  await sb.send('Runtime.enable');
  sb.on(m => { if (m.method === 'Runtime.exceptionThrown') thrown.push(String(m.params?.exceptionDetails?.exception?.description).split('\n')[0]); });
  await sleep(1200);
}
async function open(url) {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${url}`, {method: 'PUT'})).json();
  const p = await attach(t);
  await until(() => p.eval(`document.title === 'files'`));
  return p;
}

// --- helpers -------------------------------------------------------------------
const card = (s = sb) => s.eval(`(() => { const c = document.querySelector('#dl-card'), r = c.getBoundingClientRect(), q = x => c.querySelector(x);
    return {shown: !c.hidden && r.height > 0, ask: c.classList.contains('ask'), title: q('.wn-title').textContent, sub: q('.wn-sub').textContent, tip: c.title,
            cut: q('.wn-title').scrollWidth > q('.wn-title').clientWidth || q('.wn-sub').scrollHeight > q('.wn-sub').clientHeight + 1,
            inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= document.querySelector('footer').getBoundingClientRect().top,
            acts: [...c.querySelectorAll('.dl-card-acts button')].filter(b => b.getClientRects().length).map(b => b.textContent)}; })()`);
const press = (label, s = sb) => s.eval(`(() => { const b = [...document.querySelectorAll('#dl-card .dl-card-acts button')].find(b => b.textContent === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);
const rows = () => sb.eval(`[...document.querySelectorAll('#dl-list .dl')].map(r => { const n = r.querySelector('.dl-name'), a = r.querySelector('.dl-acts').getBoundingClientRect();
    return {name: n.textContent, status: r.querySelector('.dl-status').textContent, ask: r.classList.contains('ask'), full: n.getBoundingClientRect().right > r.getBoundingClientRect().right - 24, under: a.top >= r.querySelector('.dl-text').getBoundingClientRect().bottom,
            acts: [...r.querySelectorAll('.dl-ask')].map(b => b.textContent)}; })`);
const rowPress = (name, label) => sb.eval(`(() => { const r = [...document.querySelectorAll('#dl-list .dl')].find(r => r.querySelector('.dl-name').textContent === ${JSON.stringify(name)});
    const b = r && [...r.querySelectorAll('.dl-ask')].find(b => b.textContent === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);
const sheet = async open => {
  if (await sb.eval(`document.body.classList.contains('dl-open')`) !== open) await sb.eval(`document.querySelector('#downloads').click(), 1`);
  await until(async () => await sb.eval(`document.body.classList.contains('dl-open') && !document.body.classList.contains('swiping')`) === open, 3000);
};
const asks = (s = sb, ms = 6000) => until(async () => { const c = await card(s); return c.shown && c.ask && c; }, ms);
const answered = (s = sb) => until(async () => !(await card(s)).ask);
const settled = () => sleep(800);  // a press counts from then on
const files = () => fs.readdirSync(DL).sort();
const has = name => fs.existsSync(path.join(DL, name));
// A real click on the link: the person's own download.
async function click(p, name) {
  const at = await p.eval(`(() => { const e = document.getElementById('l${LINKS.indexOf(name)}'); e.scrollIntoView({block: 'center'}); const r = e.getBoundingClientRect(); return {x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2)}; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await p.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
  }
}
// The page's own doing: no one pressed anything.
const byItself = (p, name) => p.send('Runtime.evaluate', {expression: `location.href = '/${name}', 1`, userGesture: false});
async function key(p, k, code, vk, modifiers) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await p.send('Input.dispatchKeyEvent', {type, modifiers, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk});
  }
}
async function picture(name) {
  if (!process.env.DL_SHOTS) return;
  await sleep(400);  // the card has come in
  await sb.eval(`document.documentElement.style.background = '#5b8def', 1`);
  const r = await sb.send('Page.captureScreenshot', {format: 'png'});
  await sb.eval(`document.documentElement.style.background = '', 1`);
  if (r?.result?.data) fs.writeFileSync(path.join(process.env.DL_SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}

// A site opened on an earlier day.
await up();
(await open(`${KNOWN}/`)).close();
await sleep(500);
await quitCleanly(child, LOG, check, 'keep (the earlier day)', () => br.send('Browser.close'));
const back = 3 * 86400 * 1e6;
execFileSync('sqlite3', [path.join(PROFILE, 'Default', 'History'),
  `UPDATE visits SET visit_time = visit_time - ${back}; UPDATE urls SET last_visit_time = last_visit_time - ${back};`]);
await up();

console.log('>> 1. a program, clicked on a site first opened today');
const page = await open(`${NEW}/`);
{
  await click(page, 'setup.run');
  const c = await asks();
  check(c?.title === 'Keep setup.run?' && c.sub === 'A program from notes.example. Only keep it if you trust that site.' && c.acts.join() === 'Keep,Delete',
        `the card: "${c?.title}", "${c?.sub}", ${c?.acts}`);
  check(c && !c.cut && c.inside, 'all of it readable, above the footer');
  await picture('ask');
  check(!has('setup.run'), `not in the folder under its name yet (${files()})`);
  await sleep(7000);
  check((await card()).ask, 'still asking after seven seconds');
  check(await press('Keep') && !!await until(() => has('setup.run')), 'Keep: now it is there');
  const d = await until(async () => { const c = await card(); return c.shown && !c.ask && c; });
  check(d?.title === 'setup.run' && d.sub === 'Downloaded' && d.acts.join() === 'Open', `and the card says so: "${d?.sub}", ${d?.acts}`);
  await click(page, 'other.run');
  await asks();
  await settled();
  check(await press('Delete') && !!await until(async () => !(await card()).shown), 'Delete: the card goes');
  await sheet(true);
  check(files().join() === 'setup.run' && !(await rows()).some(r => r.name === 'other.run'), `nothing left of it, in the folder or the list (${files()})`);
  await sheet(false);
}

console.log('>> 2. pressed the moment it comes');
{
  // From inside the page, as fast as a press can be.
  await sb.eval(`window.__early = 0, new MutationObserver((_, o) => { const b = [...document.querySelectorAll('#dl-card.ask .dl-ask')].find(b => b.textContent === 'Keep');
      if (b) { o.disconnect(); window.__early = 1; b.click(); } }).observe(document.querySelector('#dl-card'), {subtree: true, childList: true, attributes: true}), 1`);
  await click(page, 'third.run');
  await asks();
  await settled();
  check(await sb.eval('window.__early') === 1 && (await card()).ask && !has('third.run'), 'a Keep pressed at once does nothing: it still asks');
  await press('Delete');
  await until(async () => !(await card()).shown);
}

console.log('>> 3. which kinds');
{
  for (const name of PROGRAMS) {
    await click(page, name);
    const c = await asks();
    await settled();
    check(c?.title === `Keep ${name}?` && !has(name), `${name} asks`);
    await press('Delete');
    await answered();
  }
  for (const name of FINE) await click(page, name), await sleep(250);
  await until(() => FINE.every(has));
  check(FINE.every(has) && !(await card()).ask, `${FINE.join(', ')}: kept without a question`);
}

console.log('>> 4. a long name');
{
  await click(page, LONG);
  const c = await asks();
  check(/^Keep invoice-december-2026-….*-corner\.pdf\.run\?$/.test(c?.title || '') && c.tip === LONG && !c.cut, `its end stays: "${c?.title}", the whole of it on pointing`);
  await picture('ask-long');
  await settled();
  await press('Delete');
  await answered();
}

console.log('>> 5. by itself, clicked and typed, on a site from an earlier day');
{
  // First, as Chromium asks about a second one a page starts by itself.
  const known = await open(`${KNOWN}/`);
  await byItself(known, 'third.run');
  const c = await asks();
  check(c?.title === 'Keep third.run?' && /from known\.example\./.test(c.sub), `started by the page: it asks ("${c?.sub}")`);
  await settled();
  await press('Delete');
  await answered();
  await click(known, 'other.run');
  await until(() => has('other.run'));
  await sleep(500);
  check(has('other.run') && !(await card()).ask, 'clicked: no question');
  await page.send('Page.navigate', {url: `${NEW}/script.sh`, transitionType: 'address_bar'});
  await until(() => has('script.sh'));
  check(has('script.sh') && !(await card()).ask, 'an address typed in the bar: no question');
  known.close();
}

console.log('>> 6. two at once, and the list');
{
  await click(page, 'tool.deb');
  await asks();
  await click(page, 'thing.py');
  const c = await until(async () => { const c = await card(); return /2 programs/.test(c.title) && c; });
  check(c?.title === 'Keep 2 programs?' && c.sub === 'Both from notes.example. Look at them first.' && c.acts.join() === 'Show them', `they share the card: "${c?.title}", "${c?.sub}", ${c?.acts}`);
  await picture('ask-two');
  await press('Show them');
  await until(async () => (await rows()).filter(r => r.ask).length === 2);
  await sleep(500);
  const r = (await rows()).filter(r => r.ask);
  check(r.length === 2 && r.every(x => x.acts.join() === 'Keep,Delete' && x.status === 'A program from notes.example' && x.full && x.under),
        `each in the list with its own two, under the name (${JSON.stringify(r[0])})`);
  check(!(await card()).shown, 'no card while the list is open');
  await picture('list');
  await rowPress('tool.deb', 'Delete');
  await rowPress('thing.py', 'Keep');
  await until(() => has('thing.py'));
  await until(async () => !(await rows()).some(r => r.ask));
  check(has('thing.py') && !has('tool.deb') && !(await rows()).some(r => r.name === 'tool.deb'), 'one kept, one gone');
  await sheet(false);
}

console.log('>> 6b. sent without encryption');
{
  const plain = await open(`${PLAIN}/`);
  await click(plain, 'setup.run');
  const c = await asks();
  check(c?.title === 'Keep setup (1).run?' && c.sub === 'A program from plain.example, sent without encryption. Someone could have changed it on the way.' && !c.cut, `a program: "${c?.title}", "${c?.sub}"`);
  await settled();
  await press('Keep');
  check(!!await until(() => has('setup (1).run')) && !!await answered(), 'one Keep answers both');
  fs.rmSync(path.join(DL, 'files.zip'));
  await click(plain, 'files.zip');
  const z = await asks();
  check(z?.title === 'Keep files.zip?' && /^A file from plain\.example, sent without encryption\./.test(z.sub), `a zip, only then: "${z?.sub}"`);
  await settled();
  await press('Delete');
  await answered();
  plain.close();
}

console.log('>> 7. the sidebar hidden');
{
  const peeking = () => sb.eval(`document.documentElement.classList.contains('peek')`);
  await page.send('Page.bringToFront');
  await key(page, 's', 'KeyS', 83, 2);
  await sleep(900);
  const before = await peeking();
  await click(page, 'tool.deb');
  const out = await until(async () => await peeking() && (await card()).ask, 5000);
  check(!before && !!out, 'it slides out for the question');
  await sleep(2500);
  check(await peeking(), 'and stays, the pointer elsewhere');
  await press('Delete');
  check(!!await until(async () => !await peeking(), 4000), 'answered, it goes');
  await key(page, 's', 'KeyS', 83, 2);
  await sleep(500);
}

console.log('>> 8. a private window');
{
  const before = new Set((await targets()).map(t => t.id));
  await key(page, 'N', 'KeyN', 78, 2 | 8);
  const t = await until(async () => (await targets()).find(t => isSidebar(t) && !before.has(t.id)), 10000);
  check(!!t, 'Ctrl+Shift+N');
  if (t) {
    const ps = await attach(t);
    await sleep(1200);
    // The empty window's own page takes the address.
    const pt = await until(async () => (await targets()).find(x => x.type === 'page' && !before.has(x.id) && !isSidebar(x) && !/^(chrome|devtools)/.test(x.url)));
    const p = pt && await attach(pt);
    await p?.send('Page.navigate', {url: `${KNOWN}/`});
    if (p && await until(() => p.eval(`document.title === 'files'`))) {
      await click(p, 'start.desktop');
      await sleep(2500);
      check(!has('start.desktop') && !(await card(ps)).shown && !(await card()).ask, 'the save window asks (none here to answer): nothing saved, no card');
      p.close();
    } else {
      check(false, `a page in the private window (${JSON.stringify(pt)})`);
    }
    ps.close();
  }
}

console.log('>> 9. quit without an answer');
{
  await click(page, 'tool.deb');
  await asks();
  page.close();
  await quitCleanly(child, LOG, check, 'keep', () => br.send('Browser.close'));
  check(!files().some(f => /tool|crdownload/.test(f)), `nothing left of it (${files()})`);
  await up();
  await sleep(1500);
  check(!(await card()).ask, 'and nothing asks at the next start');
}

check(thrown.length === 0, `no script errors in the sidebar (${thrown.slice(0, 3).join(' | ')})`);
await quitCleanly(child, LOG, check, 'keep (last)', () => br.send('Browser.close'));
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) failed (${TMP})` : '\nall checks passed: programs ask before they are kept');
process.exit(failures ? 1 : 0);
