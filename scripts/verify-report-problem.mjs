#!/usr/bin/env node
// Platforms: linux win
// "Report a problem" and "Suggest an idea" (LOAF-518): the forms on Loafer's
// GitHub page, opened in a new tab. Every address in the world is answered by
// a stand-in here (the host resolver, on a throwaway certificate), so nothing
// reaches GitHub -- and whatever the browser asked for by itself would show.
//
//   - Nothing is asked for before a person asks: not at launch, not with About
//     open.
//   - The command bar offers "Report a problem", with its hint and icon, for
//     "report", "bug", "problem", "issue" and "feedback", over a web page and
//     over an empty tab; picked, a new tab opens the bug form with the version
//     exactly as About shows it and the system by name, and nothing else in
//     the address; the page it was opened over stays as it was.
//   - Settings > About: the line that says reports are public, and the card,
//     last on the page; "Report a problem" the same address, "Suggest an idea"
//     the idea form with nothing filled in, each in a tab of the window
//     Settings was opened from.
//   - The stand-in saw those pages opened, and nothing else.
//
//   node scripts/verify-report-problem.mjs <chrome binary> <port> [picture dir]
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg, SHOTS] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1, WINDOWS = /loafer-vm\.mjs$|\.exe$/.test(BIN);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-report-'));
const key = path.join(TMP, 'key.pem'), cert = path.join(TMP, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
  '-days', '2', '-subj', '/CN=github.com'], {stdio: 'ignore'});
const asked = [];
const server = https.createServer({key: fs.readFileSync(key), cert: fs.readFileSync(cert)}, (req, res) => {
  asked.push({host: req.headers.host, url: req.url, method: req.method});
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><link rel="icon" href="data:,"><title>${req.headers.host}</title>stand-in`);
});
await new Promise(r => server.listen(SP, '127.0.0.1', r));

function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); }),
    eval: async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})).result?.result?.value};
  return new Promise((ok, no) => { ws.addEventListener('open', () => ok(c)); setTimeout(() => no(new Error('no DevTools socket')), 30000); });
}
const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const shot = async (c, name) => {
  if (!SHOTS) return;
  const r = await c.send('Page.captureScreenshot', {format: 'png'});
  if (r.result?.data) { fs.mkdirSync(SHOTS, {recursive: true}); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64')); }
};

const profile = path.join(TMP, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), '{}');
// Private DNS off: it would ask its server for the names of the pages opened.
fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({dns_over_https: {mode: 'off', templates: ''}}));
const log = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
  '--password-store=basic', '--loafer-no-animations', '--disable-audio-output',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,900', '--ozone-override-screen-size=1920,1200', '--ignore-certificate-errors',
  `--host-resolver-rules=MAP * 127.0.0.1:${SP}, EXCLUDE 127.0.0.1`,
  'about:blank',
], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')],
    env: {...process.env, XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6', XDG_SESSION_TYPE: 'wayland'}});
let exited = false; child.on('exit', () => { exited = true; });
process.on('exit', () => { if (!exited) child.kill('SIGKILL'); fs.rmSync(TMP, {recursive: true, force: true}); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, 'the browser came up'); process.exit(1); }
const br = await attach(await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json());
const sb = await attach(await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'))));

const FORMS = 'https://github.com/alecschoen/loafer/issues/new';
const forms = async () => (await targets()).filter(t => t.type === 'page' && t.url.startsWith('https://'));
// The tab |act| opens, closed again.
async function opened(act) {
  const before = new Set((await targets()).map(t => t.id));
  if (!await act()) return null;
  const t = await until(async () => (await targets()).find(t => t.type === 'page' && t.url.startsWith('https://') && !before.has(t.id)), 8000);
  if (!t) return null;
  const c = await attach(t);
  const shown = await until(() => c.eval(`document.visibilityState === 'visible' && document.title === 'github.com'`), 8000);
  c.close();
  const more = (await forms()).filter(x => !before.has(x.id)).length;
  await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
  await until(async () => !(await targets()).some(x => x.id === t.id));
  return {url: new URL(t.url), raw: t.url, shown: !!shown, more};
}
// The command bar open with |text| typed: its rows.
async function barWith(text) {
  await sb.eval(`document.querySelector('#urlopen').click(), 1`);
  const bar = await until(async () => {
    for (const t of (await targets()).filter(t => (t.url || '').startsWith('chrome://loafer-commandbar'))) {
      const c = await attach(t);
      if (await c.eval(`document.visibilityState === 'visible' && document.hasFocus()`)) return c;
      c.close();
    }
    return null;
  }, 8000);
  if (!bar) return {bar: null, row: null};
  const row = await until(async () => {
    await bar.eval(`(() => { const i = document.getElementById('input'); if (i.value !== ${JSON.stringify(text)}) {
        i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', {bubbles: true})); } return 1; })()`);
    await sleep(200);
    return bar.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === 'Report a problem');
        return r && {text: r.textContent, kind: r.querySelector('.kind').textContent, icon: r.querySelectorAll('svg path').length}; })()`);
  }, 5000);
  return {bar, row};
}
const closeBar = async bar => {
  await bar?.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  bar?.close();
  await sleep(500);
};

await sleep(4000);
const s = await openSettingsWindow(PORT, {group: 'about'});
const version = await until(() => s.eval(`document.getElementById('about-version')?.textContent`));
const about = await s.eval(`(() => { const c = document.getElementById('about-report'), p = c?.previousElementSibling;
    return c && {rows: [...c.querySelectorAll('.row')].map(r => r.querySelector('.row-label').textContent + ' / ' + r.querySelector('.row-sub').textContent),
                 links: c.querySelectorAll('button.row.link').length, note: p.textContent, last: c === c.parentElement.lastElementChild}; })()`);
await shot(s, 'about');
check(!asked.length, `nothing asked for by itself, About open (${JSON.stringify(asked)})`);

const system = (() => {
  if (WINDOWS) return 'Windows 11';
  const name = /^PRETTY_NAME="?([^"\n]*)"?$/m.exec(fs.readFileSync('/etc/os-release', 'utf8'))?.[1];
  return `${name}, KDE Plasma on Wayland`;
})();
function problem(r, how) {
  const q = r ? Object.fromEntries(r.url.searchParams) : {};
  check(!!r && r.url.origin + r.url.pathname === FORMS && q.template === 'bug.yml' && r.shown && r.more === 1,
        `${how}: GitHub's form for a problem, in one new tab, on screen (${r?.raw}${r && !r.shown ? '; not on screen' : ''}${r && r.more !== 1 ? `; ${r.more} new` : ''})`);
  check(q.version === version && q.os === system && Object.keys(q).length === 3,
        `${how}: the version as About shows it, the system, and nothing else (${JSON.stringify(q)}; About: ${version})`);
  // A + would be read as a space, and a build after a Release has one.
  check(!!r && !/[+ ]/.test(r.url.search), `${how}: spaces and + escaped`);
}

console.log('>> the command bar');
{
  const missed = [];
  for (const text of ['report', 'bug', 'problem', 'issue', 'feedback']) {
    const {bar, row} = await barWith(text);
    if (!row || !row.text.includes('Opens GitHub\'s form, filled in') || row.kind !== 'command' || row.icon !== 3) missed.push(`${text}: ${JSON.stringify(row)}`);
    if (text === 'bug' && bar) await shot(bar, 'bar');
    await closeBar(bar);
  }
  check(!missed.length, `offered for report, bug, problem, issue and feedback, with its hint and icon${missed.length ? `, but ${missed.join('; ')}` : ''}`);
  const pick = async () => {
    const {bar} = await barWith('bug');
    const ok = await bar?.eval(`(() => { const r = [...document.querySelectorAll('#results .match')].find(r => r.querySelector('.main').textContent === 'Report a problem'); r?.click(); return !!r; })()`);
    bar?.close();
    return ok;
  };
  problem(await opened(pick), 'over an empty tab');
  const page = await (await fetch(`http://127.0.0.1:${PORT}/json/new?https://page.test/secret?token=1`, {method: 'PUT'})).json();
  await until(async () => (await targets()).some(t => t.id === page.id && t.title === 'page.test'));
  await sleep(500);
  problem(await opened(pick), 'over a web page');
  check((await targets()).some(t => t.id === page.id && t.url === 'https://page.test/secret?token=1'), 'the page it was opened over stays');
}

console.log('>> Settings > About');
{
  check(about?.note === 'Reports and ideas are public, on Loafer\'s GitHub page. Sending one needs a GitHub account.' && about.last && about.links === 2 &&
        about.rows[0] === 'Report a problem / Opens a form on GitHub with Loafer\'s version and your system filled in. You check it and send it yourself.' &&
        about.rows[1] === 'Suggest an idea / Opens the form for ideas on GitHub.', `the line and the card, last on the page (${JSON.stringify(about)})`);
  problem(await opened(() => s.eval(`document.getElementById('about-report-problem').click(), true`)), 'About');
  const idea = await opened(() => s.eval(`document.getElementById('about-suggest-idea').click(), true`));
  check(idea?.raw === `${FORMS}?template=idea.yml` && idea.shown && idea.more === 1, `Suggest an idea: the form for ideas, nothing filled in (${idea?.raw})`);
}
s.close();
const other = asked.filter(a => a.host !== 'page.test' && !(a.host === 'github.com' && a.method === 'GET' && a.url.startsWith('/alecschoen/loafer/issues/new?')));
check(!other.length && asked.filter(a => a.host === 'github.com').length === 4, `asked for: the four forms, and nothing else (${asked.length} requests${other.length ? `: ${JSON.stringify(other)}` : ''})`);
await quitCleanly(child, log, check, 'the browser', () => br.send('Browser.close'));
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
