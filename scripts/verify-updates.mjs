#!/usr/bin/env node
// Loafer's own updates (LOAF-498), against a stand-in for its releases on
// GitHub: --loafer-update-url points the browser at a local server serving
// latest.json, its signature and an "installer", and --loafer-update-key
// gives it a key made for this run (scripts/sign-update.mjs) in place of
// the release key. --loafer-update-delay brings the first automatic look
// forward from five minutes. Nothing goes to the internet.
//
//   - Off: nothing is asked for; Settings > About says "Updates are off",
//     with the releases link and no button.
//   - On request: nothing until About's "Check for updates"; then latest.json
//     and its signature, "Up to date" for the version running.
//   - Automatic, the default: soon after launch, a newer version found and
//     its installer downloaded with no cookie or identifying header, checked
//     and kept; About says "Loafer 99.0.0 is ready" with Restart, the
//     sidebar's "Update ready" card says "Restart for Loafer 99.0.0", and
//     its x puts it away. Linux stops before installing, so the check runs
//     there; the install itself, Windows', is an N to N+1 in the VM by hand.
//   - A manifest signed by another key is refused: no installer asked for.
//   - An installer that doesn't match the signed manifest is refused and
//     deleted.
//   - Relaunched the same day in automatic mode: not asked again.
//   - The command bar's "update": "Check for updates" while nothing is
//     ready, "Restart to update" once it is.
//   - Linux without the switch: no Updates block in About.
//   - Linux's package from a GitHub release (LOAF-602), its marker stood in
//     for by --loafer-update-marker: a newer version is told and nothing is
//     downloaded. The card says "Loafer 99.0.0 is out", "Get it from GitHub",
//     About which one this is; clicked, the release's page opens in a tab and
//     the card is back at the next start, before any check; put away by its x
//     it stays away over a restart, until a version newer still. No card for a
//     release without a package or signed by another key, nor when off; and
//     without the marker nothing is asked for, and there is no card or block.
//   - A Loafer whose own lists are old (LOAF-672), their age stood in for by
//     --loafer-update-lists-age: from 60 days, with a newer version out, the
//     card says how old it is, on which day part of its protection stops, or
//     stopped, and "Update"; put away it is back at the next start. Not at 59
//     days, and never without a newer version.
//   - Only a server on this computer stands in (LOAF-698): with any other
//     address, by name or number, nothing is asked for and the switches
//     count as not given; and what a stand-in sends on to another isn't used,
//     neither the manifest nor the installer.
//
//   node scripts/verify-updates.mjs <chrome binary> <port> [folder for pictures]
import {inProfile} from './lib/profile-file.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';
import {fileEntry, makeKeyPair, manifestText, signManifest} from './sign-update.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- the stand-in release -------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-updates-'));
const KEY = makeKeyPair(), OTHER = makeKeyPair();
const NEWER = '99.0.0';
const ELSEWHERE = 'elsewhere.test';  // this server too, under a name not this computer's
// An "installer": any bytes, as Linux never runs it.
const INSTALLER = path.join(TMP, `Loafer-${NEWER}-setup.exe`);
fs.writeFileSync(INSTALLER, Buffer.alloc(3 * 1024 * 1024 + 17, 7));
const entry = await fileEntry(INSTALLER);
const PLATFORM = 'linux-x64';

let serve = 'newer';  // 'same' | 'newer' | 'other-key' | 'bad-hash'
let running = '';     // the browser's own four numbers, read from About
let newer = NEWER;    // what 'newer' serves
let kind = PLATFORM;  // the file it names: 'arch-x64' is the package
let asked = [];
let sendOn = null;    // what's sent on to another host: a pattern of paths
function release() {
  const version = serve === 'same' ? running.split('.').slice(0, 3).join('.') : newer;
  const windowsVersion = serve === 'same' ? running : `${newer}.0`;
  const file = serve === 'bad-hash' ? {...entry, sha256: '0'.repeat(64)} : entry;
  const body = manifestText({version, windowsVersion, tag: `v${version}`, files: {[kind]: file}});
  return {body, sig: signManifest(body, (serve === 'other-key' ? OTHER : KEY).privatePem)};
}
const server = http.createServer((req, res) => {
  asked.push({url: req.url, headers: req.headers});
  if (sendOn?.test(req.url) && !req.headers.host.startsWith(ELSEWHERE)) {
    res.writeHead(302, {location: `http://${ELSEWHERE}:${SP}${req.url}`});
    res.end();
    return;
  }
  const {body, sig} = release();
  if (req.url === '/latest/download/latest.json') {
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(body);
  } else if (req.url === '/latest/download/latest.json.sig') {
    res.writeHead(200, {'content-type': 'text/plain'});
    res.end(sig + '\n');
  } else if (req.url === `/download/v${NEWER}/${entry.name}`) {
    res.writeHead(200, {'content-type': 'application/octet-stream', 'content-length': entry.size});
    fs.createReadStream(INSTALLER).pipe(res);
  } else if (req.url.startsWith('/tag/')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end('<!doctype html><link rel="icon" href="data:,"><title>the release</title>');
  } else {
    res.writeHead(404);
    res.end();
  }
}).listen(SP, '127.0.0.1');
const manifests = () => asked.filter(a => a.url === '/latest/download/latest.json').length;
const downloads = () => asked.filter(a => a.url.startsWith('/download/')).length;

// --- DevTools ------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
    send: (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, ...(sessionId ? {sessionId} : {})})); }),
    eval: async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})).result?.result?.value};
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());

async function withBrowser(label, profile, local, body, {url = true, base = `http://127.0.0.1:${SP}/`, marker = '', listsAge = 0} = {}) {
  if (local) {
    fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify(local));
  }
  const log = path.join(profile, `chrome-${label.replace(/\W+/g, '-')}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', '--disable-audio-output',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
    ...(url ? [`--loafer-update-url=${base}`, `--loafer-update-key=${KEY.publicBase64}`,
               '--loafer-update-delay=3'] : []),
    ...(marker ? [`--loafer-update-marker=${marker}`] : []),
    ...(listsAge ? [`--loafer-update-lists-age=${listsAge}`] : []),
    `--host-resolver-rules=MAP ${ELSEWHERE} 127.0.0.1, MAP *.${ELSEWHERE} 127.0.0.1`,
    'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false; child.on('exit', () => { exited = true; });
  const kill = () => { if (!exited) child.kill('SIGKILL'); };
  process.on('exit', kill);
  try {
    if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
      check(false, `${label}: the browser came up`); return;
    }
    const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    await br.ready;
    const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
    const sb = sbT ? cdp(sbT.webSocketDebuggerUrl) : null;
    if (sb) await sb.ready;
    check(!!sb, `${label}: the sidebar`);
    await body({br, sb});
    await quitCleanly(child, log, check, label, () => br.send('Browser.close'));
  } finally {
    kill();
  }
}

const shot = async (c, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, {recursive: true});
  // The sidebar's page is see-through: on a space's colour.
  await c.eval(`location.host.startsWith('loafer-sidebar') && (document.documentElement.style.background = '#5b8def'), 1`);
  const png = (await c.send('Page.captureScreenshot', {format: 'png'})).result?.data;
  if (png) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'));
};
const newProfile = () => {
  const p = fs.mkdtempSync(path.join(TMP, 'profile-'));
  fs.mkdirSync(path.join(p, 'Default'));
  fs.writeFileSync(path.join(p, 'Default', 'Preferences'), '{}');
  return p;
};
const about = s => s.eval(`JSON.stringify((() => {
    const c = document.querySelector('#about-updates');
    const r = document.querySelector('#update-status');
    const a = document.querySelector('#update-action');
    return {shown: !!c && !c.hidden,
      mode: [...document.querySelectorAll('#about-updates .radio-row')].find(x => x.getAttribute('aria-checked') === 'true')?.id ?? '',
      title: r?.querySelector('.row-label')?.textContent ?? '',
      sub: [...(r?.querySelectorAll('.row-sub') ?? [])].map(x => x.textContent).join(' '),
      action: a && !a.hidden ? a.textContent : '',
      link: !!r?.querySelector('#update-releases'),
      version: document.querySelector('#about-version')?.textContent ?? ''};
  })())`).then(JSON.parse);
const updateCard = sb => sb.eval(`JSON.stringify((() => { const c = document.querySelector('#up-card');
    return {shown: !c.hidden, title: c.querySelector('.wn-title').textContent, sub: c.querySelector('.wn-sub').textContent}; })())`).then(JSON.parse);
// "Loafer 0.8.93 (abc1234) · Chromium …" or "Loafer 1.0.0+47 (abc1234) …" ->
// the four numbers Loafer compares (on Windows its install version, the same).
const fourOf = text => {
  const head = (text.match(/^Loafer (\S+)/) || [])[1] || '';
  const [v, n] = head.split('+');
  return `${v}.${n || 0}`;
};
// The command bar opened from the sidebar's address chip, "update" typed:
// the command rows, {main, kind}.
async function barCommands(sb, run = '') {
  await sb.eval(`document.querySelector('#urlopen').click(), 1`);
  const bar = await until(async () => {
    for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
      const c = cdp(t.webSocketDebuggerUrl);
      await c.ready;
      if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
      c.close();
    }
    return null;
  }, 6000);
  if (!bar) return [];
  await sleep(500);  // its update rows, asked as it shows
  await bar.eval(`(() => { const i = document.getElementById('input'); i.value = 'update'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
  await sleep(600);
  const rows = await bar.eval(`[...document.querySelectorAll('#results .match')].map(r => ({main: r.querySelector('.main').textContent, kind: r.querySelector('.kind').textContent}))`) || [];
  if (run) {
    await bar.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === ${JSON.stringify(run)}); for (const t of ['mousedown', 'mouseup', 'click']) r?.dispatchEvent(new MouseEvent(t, {bubbles: true, button: 0})); return 1; })()`);
  } else {
    await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  }
  bar.close();
  await sleep(600);
  return rows;
}
const runCheck = sb => barCommands(sb, 'Check for updates');
const offers = (rows, main) => rows.find(r => r.main === main);

console.log('>> on request');
{
  const p = newProfile();
  asked = [];
  serve = 'same';
  await withBrowser('on request', p, {loafer: {update: {mode: 1}}}, async ({sb}) => {
    await sleep(6000);
    check(asked.length === 0, `nothing asked for before a check (${asked.map(a => a.url)})`);
    const s = await openSettingsWindow(PORT, {group: 'about'});
    let st = await about(s);
    running = fourOf(st.version);
    check(st.shown && st.mode === 'updates-1' && st.title === 'Up to date' && /Not checked yet/.test(st.sub) &&
          st.action === 'Check for updates',
          `About: "Update when I ask", not checked yet, "Check for updates" (${JSON.stringify(st)})`);
    await s.eval(`document.querySelector('#update-action').click(), 1`);
    st = await until(async () => { const x = await about(s); return /Checked just now/.test(x.sub) && x; });
    check(!!st && manifests() === 1 && downloads() === 0,
          `checked: latest.json and its signature, "Up to date", "Checked just now" for ${running} (${asked.map(a => a.url)}; ${JSON.stringify(st ?? await about(s))})`);
    await closeSettingsWindow(s);
    const rows = await barCommands(sb);
    check(offers(rows, 'Check for updates') && !offers(rows, 'Restart to update'),
          `the command bar's "update" offers "Check for updates" alone (${JSON.stringify(rows)})`);
  });
}

console.log('>> off');
{
  const p = newProfile();
  asked = [];
  serve = 'newer';
  await withBrowser('off', p, {loafer: {update: {mode: 0}}}, async ({sb}) => {
    await sleep(6000);
    check(asked.length === 0, `nothing asked for (${asked.map(a => a.url)})`);
    const s = await openSettingsWindow(PORT, {group: 'about'});
    const st = await about(s);
    check(st.mode === 'updates-0' && st.title === 'Updates are off' && st.link && !st.action,
          `About: "Updates are off", the releases link, no button (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
    const rows = await barCommands(sb);
    check(!offers(rows, 'Check for updates') && !offers(rows, 'Restart to update'),
          `the command bar offers neither (${JSON.stringify(rows)})`);
  });
}

console.log('>> automatic, the default');
{
  const p = newProfile();
  asked = [];
  serve = 'newer';
  await withBrowser('automatic', p, null, async ({sb}) => {
    check(await until(() => downloads() === 1, 30000), `soon after launch, latest.json, its signature and the installer (${asked.map(a => a.url)})`);
    const h = asked[0]?.headers ?? {};
    check(!h.cookie && !h['x-client-data'] && !h.authorization && /Chrome\//.test(h['user-agent'] || ''),
          `no cookie or identifying header, an ordinary user agent (${Object.keys(h).join(', ')})`);
    const card = await until(async () => { const c = await updateCard(sb); return c.shown && c; });
    check(card?.title === 'Update ready' && card?.sub === `Restart for Loafer ${NEWER}`,
          `the sidebar's card: "Update ready", "Restart for Loafer ${NEWER}" (${JSON.stringify(card ?? await updateCard(sb))})`);
    // Linux stops before installing: the checked file stays for this.
    const kept = path.join(p, 'Loafer Update', entry.name);
    check(fs.existsSync(kept) && fs.statSync(kept).size === entry.size, 'the installer kept, its size the manifest\'s');
    const s = await openSettingsWindow(PORT, {group: 'about'});
    const st = await about(s);
    check(st.mode === 'updates-2' && st.title === `Loafer ${NEWER} is ready` &&
          /Your windows and tabs stay open/.test(st.sub) && st.action === 'Restart',
          `About: "Automatic updates", "Loafer ${NEWER} is ready", Restart (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
    const rows = await barCommands(sb);
    check(offers(rows, 'Restart to update')?.kind === `Loafer ${NEWER}` && !offers(rows, 'Check for updates'),
          `the command bar's "update" offers "Restart to update", "Loafer ${NEWER}" (${JSON.stringify(rows)})`);
    await sb.eval(`document.querySelector('#up-card .wn-x').click(), 1`);
    check(!(await updateCard(sb)).shown, 'the card\'s x puts it away');
  });
  asked = [];
  await withBrowser('automatic, relaunched', p, null, async () => {
    await sleep(6000);
    // Linux has nothing installed to be ready for: a check within the twelve
    // hours would ask again; it doesn't.
    check(manifests() === 0, `relaunched within the twelve hours: not asked again (${asked.map(a => a.url)})`);
  }, {url: true});
}

console.log('>> refused');
{
  for (const [what, label] of [['other-key', 'signed by another key'], ['bad-hash', 'an installer that doesn\'t match']]) {
    const p = newProfile();
    asked = [];
    serve = what;
    await withBrowser(label, p, {loafer: {update: {mode: 1}}}, async ({sb}) => {
      const s = await openSettingsWindow(PORT, {group: 'about'});
      await s.eval(`document.querySelector('#update-action').click(), 1`);
      const st = await until(async () => { const x = await about(s); return /didn't pass/.test(x.title) && x; }, 30000);
      if (what === 'other-key') {
        check(!!st && downloads() === 0 && /signature didn't match, so nothing was downloaded/.test(st.sub),
              `${label}: refused, no installer asked for (${asked.map(a => a.url)}; ${JSON.stringify(st ?? await about(s))})`);
      } else {
        check(!!st && downloads() === 1 && /download didn't match its signature, so it was deleted/.test(st.sub),
              `${label}: downloaded, refused (${JSON.stringify(st ?? await about(s))})`);
        check(!!await until(async () => !await inProfile(PORT, p, `Loafer Update/${entry.name}`), 5000),
              `${label}: the file deleted`);
      }
      check(!(await updateCard(sb)).shown, `${label}: no card`);
      await closeSettingsWindow(s);
    });
  }
}

{
  console.log('>> Linux without a stand-in');
  const p = newProfile();
  await withBrowser('no switch', p, null, async () => {
    const s = await openSettingsWindow(PORT, {group: 'about'});
    const st = await about(s);
    check(!st.shown, `no Updates block in About: Linux updates through its package (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
  }, {url: false});
}

console.log('>> Linux, the package from a GitHub release');
{
  const marker = path.join(TMP, 'loafer_from_github');
  fs.writeFileSync(marker, 'x\n');
  const p = newProfile();
  const told = {marker};
  const read = () => openSettingsWindow(PORT, {group: 'about'});
  const texts = s => s.eval(`JSON.stringify([...document.querySelectorAll('#about-updates .radio-row')].map(r => r.querySelector('.row-label').textContent + ' / ' + r.querySelector('.row-sub').textContent))`).then(JSON.parse);
  const tabs = async () => (await targets()).filter(t => t.type === 'page' && t.url === `http://127.0.0.1:${SP}/tag/v${NEWER}`).length;
  asked = [];
  serve = 'newer'; kind = 'arch-x64';
  await withBrowser('told', p, null, async ({sb}) => {
    const card = await until(async () => { const c = await updateCard(sb); return c.shown && c; }, 30000);
    check(card?.title === `Loafer ${NEWER} is out` && card?.sub === 'Get it from GitHub', `the card: "Loafer ${NEWER} is out", "Get it from GitHub" (${JSON.stringify(card ?? await updateCard(sb))})`);
    const cut = await sb.eval(`[...document.querySelectorAll('#up-card .wn-title, #up-card .wn-sub')].filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent).join()`);
    await shot(sb, 'card');
    check(cut === '', `both lines fit the sidebar's normal width${cut ? `, but not ${cut}` : ''}`);
    await sleep(2000);
    check(manifests() === 1 && downloads() === 0 && !fs.existsSync(path.join(p, 'Loafer Update')), `nothing downloaded (${asked.map(a => a.url)})`);
    const h = asked[0]?.headers ?? {};
    check(!h.cookie && !h['x-client-data'] && !h.authorization, 'and asked with no cookie or identifying header');
    const s = await read(), st = await about(s);
    check(st.shown && st.mode === 'updates-2' && st.title === `Loafer ${NEWER} is out` && /^You have \d+\.\d+\.\d+\S* · Checked/.test(st.sub) && st.action === 'Open the download page', `About: which is out and which this is (${JSON.stringify(st)})`);
    await shot(s, 'about');
    const t = await texts(s);
    check(t.length === 3 && t[0] === 'Tell me about new versions / Checks twice a day. GitHub sees your IP address, nothing else.' && t[1].startsWith('Check when I ask / ') && t[2] === 'Off / Loafer never checks.', `its three choices say what Linux does (${t.join(' | ')})`);
    await closeSettingsWindow(s);
    const rows = await barCommands(sb);
    check(offers(rows, 'Check for updates') && !offers(rows, 'Restart to update'), 'the command bar offers "Check for updates", nothing to restart for');
    await sb.eval(`document.querySelector('#up-card').click(), 1`);
    check(!!await until(async () => await tabs() === 1) && !(await updateCard(sb)).shown, 'clicked, the release\'s page is in a tab and the card is gone');
  }, told);
  asked = [];
  await withBrowser('told, the next start', p, null, async ({sb}) => {
    check(!!await until(async () => (await updateCard(sb)).shown), 'the card is back, as this is still the old version');
    check(manifests() === 0, 'before any check');
    await sb.eval(`document.querySelector('#up-card .wn-x').click(), 1`);
    check(!(await updateCard(sb)).shown, 'its x puts it away');
  }, told);
  await withBrowser('told, put away', p, null, async ({sb}) => {
    await sleep(3000);
    check(!(await updateCard(sb)).shown, 'still away after a restart');
    const s = await read();
    // About draws "Up to date" first, until the state arrives.
    const st = await until(async () => { const x = await about(s); return x.title === `Loafer ${NEWER} is out` && x; }) || await about(s);
    check(st.title === `Loafer ${NEWER} is out`, `About still says it (${st.title})`);
    newer = '99.0.1';
    check(st.action === 'Open the download page', 'and opens the download page');
    await closeSettingsWindow(s);
    // The command bar's check, as About's button opens the page now.
    await runCheck(sb);
    const card = await until(async () => { const c = await updateCard(sb); return c.shown && c; });
    check(card?.title === 'Loafer 99.0.1 is out', `a version newer still brings it back (${JSON.stringify(card ?? await updateCard(sb))})`);
    const s2 = await read();
    await s2.eval(`document.querySelector('#updates-0').click(), 1`);
    const off = await until(async () => { const x = await about(s2); return x.title === 'Updates are off' && x; });
    check(!!off && !(await updateCard(sb)).shown, 'switched off, About says so and the card goes');
    await closeSettingsWindow(s2);
  }, told);
  newer = NEWER;
  for (const [what, k, label, title] of [['newer', 'win-x64', 'a release without a package', 'Up to date'], ['other-key', 'arch-x64', 'signed by another key', 'The update didn\'t pass Loafer\'s check']]) {
    serve = what; kind = k; asked = [];
    await withBrowser(`told, ${label}`, newProfile(), null, async ({sb}) => {
      check(!!await until(() => asked.length >= 2, 20000), `${label}: looked at`);
      await sleep(1500);
      const s = await read(), st = await about(s);
      check(!(await updateCard(sb)).shown && st.title === title && downloads() === 0, `${label}: no card, "${title}" (${JSON.stringify(st)})`);
      await closeSettingsWindow(s);
    }, told);
  }
  serve = 'newer'; kind = 'arch-x64'; asked = [];
  await withBrowser('no marker', newProfile(), null, async ({sb}) => {
    await sleep(6000);
    const s = await read(), st = await about(s);
    check(asked.length === 0 && !st.shown && !(await updateCard(sb)).shown, `without the marker nothing is asked for, no card, no block in About (${asked.map(a => a.url)})`);
    await closeSettingsWindow(s);
  }, {marker: path.join(TMP, 'not-there')});
}

console.log('>> an old Loafer');
{
  const marker = path.join(TMP, 'loafer_from_github');
  const day = n => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', ...(n < -180 ? {year: 'numeric'} : {})});
  const oldCard = sb => sb.eval(`JSON.stringify((() => { const c = document.querySelector('#up-card'), b = c.querySelector('.dl-ask'), s = c.querySelector('.wn-sub');
      return {shown: !c.hidden, title: c.querySelector('.wn-title').textContent, sub: s.textContent, button: b && b.getClientRects().length ? b.textContent : '', cut: s.scrollHeight > s.clientHeight + 1,
              gap: b ? Math.round(c.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom) : 0}; })())`).then(JSON.parse);
  const shown = sb => until(async () => { const c = await oldCard(sb); return c.shown && c; }, 20000);
  serve = 'newer'; kind = 'arch-x64';
  const p = newProfile();
  await withBrowser('61 days', p, null, async ({sb}) => {
    const c = await shown(sb);
    check(c?.title === 'Loafer is 2 months old' && c.sub === `Part of its protection stops on ${day(9)}. Update to keep it.` && c.button === 'Update' && !c.cut && c.gap <= 12, `61 days: ${JSON.stringify(c ?? await oldCard(sb))}`);
    await sleep(400);  // it has come in
    await shot(sb, 'old');
    await sb.eval(`document.querySelector('#up-card .wn-x').click(), 1`);
    check(!(await oldCard(sb)).shown, 'its x puts it away');
  }, {marker, listsAge: 61});
  await withBrowser('400 days, the next start', p, null, async ({sb}) => {
    const c = await shown(sb);
    check(c?.title === 'Loafer is 13 months old' && c.sub === `Part of its protection stopped on ${day(-330)}. Update to get it back.`, `put away, it is back at the next start; 400 days: ${JSON.stringify(c ?? await oldCard(sb))}`);
    await sb.eval(`document.querySelector('#up-card .dl-ask').click(), 1`);
    check(!!await until(async () => (await targets()).some(t => t.type === 'page' && t.url === `http://127.0.0.1:${SP}/tag/v${NEWER}`)), '"Update" opens the release\'s page');
  }, {marker, listsAge: 400});
  await withBrowser('59 days', newProfile(), null, async ({sb}) => {
    const c = await shown(sb);
    check(c?.title === `Loafer ${NEWER} is out` && !c.button, `59 days: the usual card (${JSON.stringify(c)})`);
  }, {marker, listsAge: 59});
  serve = 'same'; asked = [];
  await withBrowser('old, nothing newer', newProfile(), null, async ({sb}) => {
    await until(() => asked.length >= 2, 20000);
    await sleep(1500);
    check(asked.length >= 2 && !(await oldCard(sb)).shown, 'nothing newer out: no card');
  }, {marker, listsAge: 75});
  // As on Windows: installed, waiting for a restart.
  serve = 'newer'; kind = PLATFORM;
  await withBrowser('old, installed', newProfile(), null, async ({sb}) => {
    const c = await shown(sb);
    check(c?.title === 'Loafer is 2 months old' && c.button === 'Update', `installed and waiting: the same card (${JSON.stringify(c ?? await oldCard(sb))})`);
  }, {listsAge: 75});
}

console.log('>> only this computer stands in (LOAF-698)');
{
  serve = 'newer'; kind = PLATFORM;
  for (const base of [`http://${ELSEWHERE}:${SP}/`, `http://localhost.${ELSEWHERE}:${SP}/`, `http://127.0.0.1@${ELSEWHERE}:${SP}/`, `http://0.0.0.0:${SP}/`]) {
    asked = [];
    await withBrowser(`not this computer's: ${base}`, newProfile(), null, async ({sb}) => {
      await sleep(6000);
      const s = await openSettingsWindow(PORT, {group: 'about'});
      const st = await about(s);
      check(asked.length === 0 && !st.shown && !(await updateCard(sb)).shown,
            `nothing asked for, no Updates block, no card (${asked.map(a => a.url)}; ${JSON.stringify(st)})`);
      await closeSettingsWindow(s);
    }, {base, listsAge: 75});
  }
  asked = [];
  await withBrowser('localhost', newProfile(), null, async () => {
    check(!!await until(() => downloads() === 1, 30000), `localhost stands in, given without a slash after it (${asked.map(a => a.url)})`);
  }, {base: `http://localhost:${SP}`});
  for (const [what, pattern] of [['the manifest', /^\/latest\//], ['the installer', /^\/download\//]]) {
    const p = newProfile();
    asked = [];
    sendOn = pattern;
    await withBrowser(`${what}, sent on`, p, null, async ({sb}) => {
      const followed = await until(() => asked.some(a => pattern.test(a.url) && a.headers.host.startsWith(ELSEWHERE)), 20000);
      await sleep(4000);
      check(!!followed && !(await updateCard(sb)).shown && !await inProfile(PORT, p, `Loafer Update/${entry.name}`),
            `${what} from another address isn't used (${asked.map(a => a.headers.host.split(':')[0] + a.url)})`);
      if (what === 'the manifest') check(downloads() === 0, 'and no installer is asked for on its word');
    });
    sendOn = null;
  }
}

server.close();
fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} update check(s) failed` : '\nall update checks passed');
process.exit(failures ? 1 : 0);
