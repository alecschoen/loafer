#!/usr/bin/env node
// Platforms: win
// Files that came from the internet, on Windows (LOAF-671): each has Windows'
// own mark for that, which holds no address, and a program asks first.
//
//   - setup.exe, clicked on a site first opened today: the card asks, Keep
//     puts it in the folder, marked. A picture isn't asked about, and marked.
//   - On a site from an earlier day the program comes without a question, but
//     a .dll still asks, as a system file always does.
//   - The mark is ZoneId 3 (the internet) with HostUrl about:internet: neither
//     the site nor the page is in it.
//   - A file a page saves through Windows' own save window is marked too, and
//     Chromium asks about a program saved that way.
//
//   node scripts/verify-win-mark.mjs scripts/win/loafer-vm.mjs <port>
//
// Uses <port> (DevTools), <port>+1 (two made-up sites, https). WIN_SHOTS=<folder>
// keeps pictures of the VM's screen. Needs openssl and sqlite3 here.
import {execFileSync, execSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {ssh, vmProfile} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1;
const NEW = `https://notes.example:${SP}`, KNOWN = `https://known.example:${SP}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-mark-'));
const PROFILE = path.join(TMP, 'profile'), LOG = path.join(TMP, 'chrome.log'), DL = `${vmProfile(PROFILE)}-dl`;
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
ssh(`rmdir /s /q ${DL} 2>nul & mkdir ${DL}`);
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false, directory_upgrade: true}, savefile: {default_directory: DL},
  loafer: {spaces: {folders_v2: true, next_id: 30, favorites: [], spaces: [{id: 1, name: 'Home', emoji: '', color: '#5b8def', folders: [], pins: []}]}}}));

const FILES = ['setup.exe', 'photo.png', 'other.exe', 'part.dll'];
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=check',
  '-keyout', path.join(TMP, 'key.pem'), '-out', path.join(TMP, 'cert.pem')], {stdio: 'ignore'});
https.createServer({key: fs.readFileSync(path.join(TMP, 'key.pem')), cert: fs.readFileSync(path.join(TMP, 'cert.pem'))}, (req, res) => {
  const name = req.url.slice(1);
  if (FILES.includes(name)) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`});
    res.end(`${name}\n`);
  } else {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><link rel="icon" href="data:,"><title>files</title>${FILES.map((n, i) => `<a id="l${i}" href="/${n}" style="display:block;font-size:20px;padding:4px">${n}</a>`).join('')}
<button id="save" style="font-size:20px" onclick="window.saved = 'open'; showSaveFilePicker({suggestedName: window.as || 'from-a-page.txt'}).then(async h => { const w = await h.createWritable(); await w.write('hello'); await w.close(); window.saved = 'done'; }).catch(e => window.saved = String(e))">Save</button>`);
  }
}).listen(SP, '127.0.0.1');

let child = null, exited = true, br = null, sb = null;
process.on('exit', () => { if (child && !exited) child.kill('SIGTERM'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
async function attach(t) { const c = cdp(t.webSocketDebuggerUrl); await c.ready; return c; }
async function up() {
  exited = false;
  child = spawn(BIN, ['--no-sandbox', '--disable-gpu', '--test-type', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter,HttpsUpgrades',
    '--disable-audio-output', '--ignore-certificate-errors', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1200,800', '--host-resolver-rules=MAP *.example 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  child.on('exit', () => { exited = true; });
  const v = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.json()), 120000);
  const t = v && await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')), 60000);
  if (!t) { check(false, 'the browser and its sidebar came up'); process.exit(1); }
  br = await attach(v);
  sb = await attach(t);
  await sleep(2000);
}
async function open(url) {
  const p = await attach(await (await fetch(`http://127.0.0.1:${PORT}/json/new?${url}`, {method: 'PUT'})).json());
  await until(() => p.eval(`document.title === 'files'`), 20000);
  return p;
}
async function click(p, id) {
  const at = await p.eval(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return {x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2)}; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
}
const get = (p, name) => click(p, `l${FILES.indexOf(name)}`);
const ask = () => sb.eval(`(() => { const c = document.querySelector('#dl-card.ask'); return c && !c.hidden ? c.querySelector('.wn-title').textContent + ' | ' + c.querySelector('.wn-sub').textContent : ''; })()`);
const press = label => sb.eval(`[...document.querySelectorAll('#dl-card.ask .dl-ask')].find(b => b.textContent === '${label}')?.click(), 1`);
const ps = script => ssh(`powershell -NoProfile -Command "${script}"`).stdout.trim();
const has = name => ps(`Test-Path '${DL}\\${name}'`) === 'True';
const mark = file => ps(`Get-Content -Raw -ErrorAction SilentlyContinue -LiteralPath '${file}' -Stream Zone.Identifier`).replace(/\r?\n/g, ' ').trim();
const marked = m => /ZoneId=3/.test(m) && /HostUrl=about:internet/.test(m) && !/example|https?:|ReferrerUrl/i.test(m);
function shot(name) {
  if (!process.env.WIN_SHOTS) return;
  const f = path.join(process.env.WIN_SHOTS, name);
  try { execSync(`virsh -c qemu:///system screenshot win11 ${f}.ppm >/dev/null && ffmpeg -loglevel error -y -i ${f}.ppm ${f}.png && rm ${f}.ppm`); } catch {}
}

await up();
(await open(`${KNOWN}/`)).close();
await sleep(1000);
await quitCleanly(child, LOG, check, 'mark (the earlier day)', () => br.send('Browser.close'));
const back = 3 * 86400 * 1e6;
execFileSync('sqlite3', [path.join(PROFILE, 'Default', 'History'),
  `UPDATE visits SET visit_time = visit_time - ${back}; UPDATE urls SET last_visit_time = last_visit_time - ${back};`]);
await up();

console.log('>> 1. a program and a picture, on a site first opened today');
const page = await open(`${NEW}/`);
{
  await get(page, 'setup.exe');
  const c = await until(ask);
  check(c === 'Keep setup.exe? | A program from notes.example. Only keep it if you trust that site.', `the card asks: "${c}"`);
  await sleep(900);
  shot('ask');
  check(!has('setup.exe'), 'not in the folder yet');
  await press('Keep');
  check(!!await until(() => has('setup.exe')), 'Keep: there');
  const m = mark(`${DL}\\setup.exe`);
  check(marked(m), `marked, without an address: "${m}"`);
  await get(page, 'photo.png');
  check(!!await until(() => has('photo.png')) && !await ask(), 'a picture: no question');
  const p = mark(`${DL}\\photo.png`);
  check(marked(p), `marked too: "${p}"`);
}

console.log('>> 2. on a site from an earlier day');
{
  const known = await open(`${KNOWN}/`);
  await get(known, 'other.exe');
  check(!!await until(() => has('other.exe')) && !await ask(), 'a program: no question');
  check(marked(mark(`${DL}\\other.exe`)), 'and marked');
  await get(known, 'part.dll');
  const c = await until(ask);
  check(/^Keep part\.dll\? /.test(c || '') && !has('part.dll'), `a system file asks all the same: "${c}"`);
  await sleep(900);
  await press('Delete');
  await until(async () => !await ask());
  check(!has('part.dll'), 'Delete: not there');
}

console.log('>> 3. saved by a page through the save window');
{
  await page.send('Page.bringToFront');
  await click(page, 'save');
  await sleep(4000);
  shot('save');
  // Its own Save button: Enter, in the VM.
  execSync('virsh -c qemu:///system send-key win11 KEY_ENTER');
  const s = await until(async () => { const v = await page.eval('window.saved'); return v && v !== 'open' && v; }, 15000);
  check(s === 'done', `the page saved its file (${s})`);
  shot('saved');
  const where = ps(`Get-ChildItem -Path $env:USERPROFILE,${DL} -Recurse -Depth 3 -Filter from-a-page.txt -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName`);
  const m = where && mark(where);
  check(marked(m || ''), `marked: "${m}"`);
  if (where) ps(`Remove-Item -LiteralPath '${where}'`);

  await page.eval(`window.as = 'from-a-page.exe', 1`);
  await click(page, 'save');
  await sleep(4000);
  execSync('virsh -c qemu:///system send-key win11 KEY_ENTER');
  await sleep(4000);
  shot('save-program');
  check(await page.eval('window.saved') === 'open', 'a program: asked about first');
  execSync('virsh -c qemu:///system send-key win11 KEY_ESC');
  const no = await until(async () => { const v = await page.eval('window.saved'); return v && v !== 'open' && v; }, 10000);
  check(/AbortError/.test(no || ''), `Esc: the page gets nothing (${no})`);
}

await quitCleanly(child, LOG, check, 'mark', () => br.send('Browser.close'));
ssh(`rmdir /s /q ${DL}`);
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} check(s) failed (${TMP})` : '\nall checks passed: downloads carry the mark, without an address');
process.exit(failures ? 1 : 0);
