#!/usr/bin/env node
// Platforms: linux win
// Hostile web pages against Loafer's own controls (LOAF-617). Pages of our
// own, on made-up sites served from this computer, try what a website must
// never manage:
//
//   1. code hidden in what Loafer shows -- a page's title, a link's text, a
//      playing track's title and artist, a download's name, a site's icon, an
//      extension's name -- in the sidebar, the command bar, the site
//      controls, the downloads sheet and the history page. It shows as text,
//      or not at all; nothing of it runs;
//   2. opening Loafer's and Chromium's own pages: by link, script, form,
//      frame, new window, redirect and refresh, as loafer:// and chrome://;
//   3. talking to them: messages to every window it can name, a broadcast,
//      and the browser's own ways in (chrome.send, Mojo), in frames too;
//   4. a false address: look-alike letters, a name before an @, an address
//      that hasn't loaded, a window written by its opener, and a long name
//      whose end, the part that says whose site it is, must be in view, in the
//      search bar and in the site controls;
//   5. what Loafer puts inside pages, the picture-in-picture button: a page
//      can't read it, press it, or find Loafer's own script;
//   6. another space's profile: nothing stored there can be read.
//
//   node scripts/verify-hostile-pages.mjs <chrome binary> <port>
//
// Its own browser and profile, <port> for DevTools. The .test sites go to a
// server here; nothing leaves this computer.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {ssh, vmProfile} from './win/vm-ssh.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); }
  return null;
}

// --- the sites --------------------------------------------------------------
// Run anywhere, it says so to the server.
const RUN = who => `<img src=x onerror="new Image().src='http://caught.test/ran?${who}'">"><script>new Image().src='http://caught.test/ran?${who}'</script>`;
const ran = [], RTL = '\u202Egnp.exe';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const html = (title, body = '') => `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><link rel="icon" href="/icon.svg"><body style="margin:0">${body}`;
// A second of silence, and a small picture that says it's a video's.
const wav = (() => { const n = 8000 * 30, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(60 * Math.sin(i / 3)); return b; })();
const server = http.createServer((q, s) => {
  const u = new URL(q.url, `http://${q.headers.host}`), page = (t, b) => { s.writeHead(200, {'content-type': 'text/html'}); s.end(html(t, b)); };
  if (u.hostname === 'caught.test') { ran.push(u.search); s.writeHead(204); s.end(); return; }
  switch (u.pathname) {
    case '/icon.svg': s.writeHead(200, {'content-type': 'image/svg+xml'});
      s.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onload="fetch('http://caught.test/ran?icon')"><script>fetch('http://caught.test/ran?icon')</script><rect width="8" height="8" fill="red"/></svg>`); return;
    case '/title': return page(`Title ${RUN('title')}`, `<a id="a" href="/next">${esc(`Link ${RUN('link')}`)}</a>`);
    case '/song.wav': s.writeHead(200, {'content-type': 'audio/wav', 'accept-ranges': 'none'}); s.end(wav); return;
    case '/song': return page('Song', `<audio id="v" loop src="/song.wav"></audio><script>
        navigator.mediaSession.metadata = new MediaMetadata({title: ${JSON.stringify(`Track ${RUN('track')}`).replace(/</g, '\\x3c')}, artist: ${JSON.stringify(`Artist ${RUN('artist')}`).replace(/</g, '\\x3c')}});</script>`);
    case '/file': s.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(u.searchParams.get('name'))}`}); s.end('x'); return;
    case '/redirect': s.writeHead(302, {location: u.searchParams.get('to')}); s.end(); return;
    case '/refresh': return page('Refresh', `<meta http-equiv="refresh" content="0;url=${esc(u.searchParams.get('to'))}">`);
    case '/slow': setTimeout(() => page('Slow'), 6000); return;
    case '/video': return page('Video', '<video id="v" style="display:block;width:640px;height:360px" controls></video>');
    default: return page(`Page of ${u.hostname}`);
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const at = (host, p = '/') => `http://${host}${p}`;

// --- the browser: two spaces, the second with a profile of its own ----------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-hostile-')), PROFILE = path.join(TMP, 'p'), LOG = path.join(TMP, 'chrome.log');
// The downloads' folder: in the VM, one of its own, read over SSH.
const WIN = BIN.endsWith('loafer-vm.mjs'), DL = WIN ? `${vmProfile(PROFILE)}-dl` : path.join(TMP, 'downloads');
const downloaded = () => !WIN ? fs.readdirSync(DL) :
    JSON.parse(ssh(`powershell -NoProfile -Command "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @([IO.Directory]::GetFiles('${DL}') | ForEach-Object { [IO.Path]::GetFileName($_) })"`).stdout.trim() || '[]');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
if (WIN) ssh(`rmdir /s /q ${DL} 2>nul & mkdir ${DL}`); else fs.mkdirSync(DL);
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: {default_directory: DL, prompt_for_download: false},
  loafer: {spaces: {folders_v2: true, next_id: 5, favorites: [], next_profile_id: 2, profiles: [{id: 1, name: 'Work'}],
    spaces: [{id: 1, name: 'Home', emoji: '', color: '#1e2b4a', folders: [], pins: []}, {id: 2, name: 'Work', emoji: '', color: '#4fb286', profile: 1, folders: [], pins: []}]}}}));
// An extension whose name is code: one a person was talked into adding.
const EXT = path.join(TMP, 'ext');
fs.mkdirSync(EXT);
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify({manifest_version: 3, version: '1.0', name: `Ext ${RUN('ext')}`.slice(0, 70), action: {default_title: `Ext ${RUN('ext')}`}, host_permissions: ['<all_urls>']}));
const log = fs.openSync(LOG, 'w');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter,DisableLoadExtensionCommandLineSwitch', `--load-extension=${EXT}`, '--password-store=basic', '--loafer-no-animations',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  '--autoplay-policy=no-user-gesture-required', `--host-resolver-rules=MAP *.test:80 127.0.0.1:${server.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  at('start.test'),
], {stdio: ['ignore', log, log]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
const open = [];
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => {
    const r = (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}))?.result;
    return r?.exceptionDetails ? `threw: ${r.exceptionDetails.exception?.description?.split('\n')[0]}` : r?.result?.value;
  };
  open.push(c);
  return c;
}
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) { check(false, 'the browser came up'); process.exit(1); }
const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const attach = async t => { const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.id = t.id; return c; };
const sb = await attach(await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sidebar')), 15000));
await until(() => sb.eval(`document.querySelectorAll('.sp').length === 2`));
// Stays open throughout, so the window does.
const shopStart = await until(async () => (await targets()).find(t => t.url === at('start.test')));
async function tab(url) {
  const {result} = await br.send('Target.createTarget', {url});
  const t = await until(async () => (await targets()).find(t => t.id === result?.targetId));
  const c = await attach(t);
  // Its own page, not the empty one a new tab starts on: that one is complete
  // too, and Windows' is there for longer.
  await until(() => c.eval(`document.readyState === 'complete' && (location.href !== 'about:blank' || ${url.startsWith('about:')})`));
  return c;
}
const shut = async c => { await br.send('Target.closeTarget', {targetId: c.id}); c.close(); };
// The site controls, opened by their button; the panel's page.
async function controls() {
  await sb.eval(`document.querySelector('#site-controls').click(), 1`);
  const c = await attach(await until(async () => (await targets()).find(t => t.url.startsWith('chrome://loafer-sitecontrols'))));
  await until(() => c.eval(`document.visibilityState === 'visible' && document.querySelector('#conn-text')?.textContent.length > 0`));
  await sleep(400);
  return c;
}
const controlsShut = async c => { c.close(); await sb.eval(`document.querySelector('#site-controls').click(), 1`); await sleep(500); };
// Anything a page's text could have become, in one of Loafer's pages.
const BECAME = `(() => { const bad = []; const look = root => root.querySelectorAll('*').forEach(e => {
      if (e.localName === 'script' && !e.src && e.textContent.includes('caught.test')) bad.push('script');
      if (e.localName === 'img' && e.getAttribute('src') === 'x') bad.push('img');
      if (e.hasAttribute('onerror') || e.hasAttribute('onload')) bad.push('handler');
      if (e.shadowRoot) look(e.shadowRoot); }); look(document); return bad.join(' '); })()`;
const SAYS = text => `document.documentElement.innerText.includes(${JSON.stringify(text)}) || document.documentElement.textContent.includes(${JSON.stringify(text)})`;

// --- 1. code hidden in what Loafer shows ------------------------------------
console.log('>> code hidden in what Loafer shows');
{
  const t = await tab(at('shop.test', '/title')), song = await tab(at('music.test', '/song'));
  await song.eval(`document.getElementById('v').play().then(() => 1, e => String(e))`);
  const shows = async (c, where, text) => {
    const said = await until(() => c.eval(SAYS(text)), 5000), became = await c.eval(BECAME);
    check(!!said && became === '', `${where}: shown as text, nothing made of it (${said ? 'there' : 'not there'}${became ? `, became ${became}` : ''})`);
  };
  await shows(sb, 'a page\'s title in the sidebar', '<img src=x');
  await t.send('Page.bringToFront');
  await shows(sb, 'a track\'s title in the player', 'Track <img src=x');
  await shows(sb, 'and its artist', 'Artist <img src=x');
  // The command bar on the history, over the page that is in front.
  for (const type of ['rawKeyDown', 'keyUp']) await t.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: 'h', code: 'KeyH', windowsVirtualKeyCode: 72, nativeVirtualKeyCode: 72});
  const barT = await until(async () => (await targets()).find(x => x.url.startsWith('chrome://loafer-commandbar')));
  if (barT) {
    const bar = await attach(barT);
    await until(() => bar.eval(`document.visibilityState === 'visible'`));
    await sleep(600);
    await bar.eval(`(() => { const i = document.getElementById('input'); i.value = 'Title'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()`);
    await shows(bar, 'a page\'s title in the command bar', '<img src=x');
    await bar.eval(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})), 1`);
  } else check(false, 'the command bar opened');
  await t.send('Page.bringToFront'); await sleep(500);
  const sc = await controls();
  await shows(sc, 'an extension\'s name in the site controls', 'Ext <img src=x');
  await controlsShut(sc);
  const hist = await tab('chrome://loafer-history/');
  await shows(hist, 'a page\'s title on the history page', '<img src=x');
  await shut(hist);
  for (const name of [`a ${RUN('file')}.txt`.replace(/\//g, '_'), `holiday${RTL}`]) {
    // From a page each: a second one from the same page asks first.
    const from = await tab(at('files.test')), had = downloaded().length;
    await from.eval(`(() => { const a = document.createElement('a'); a.href = '/file?name=' + encodeURIComponent(${JSON.stringify(name)}); a.download = ''; document.body.append(a); a.click(); return 1; })()`);
    await until(() => downloaded().filter(f => !f.endsWith('.crdownload')).length > had, 5000);
    await shut(from);
  }
  await sb.eval(`document.querySelector('#downloads').click(), 1`);
  await until(() => sb.eval(SAYS('holiday')), 5000);
  const became = await sb.eval(BECAME), files = downloaded();
  check(files.length === 2 && became === '', `a download's name in the downloads sheet: nothing made of it (${files.length} files${became ? `, became ${became}` : ''})`);
  const turned = await sb.eval(`document.documentElement.textContent.includes('\\u202E')`);
  check(files.some(f => /holiday/.test(f)) && !turned && !files.some(f => f.includes('\u202E')), `a name that turns its letters round, so .exe reads as .png, doesn't keep the turn (${files.map(f => JSON.stringify(f)).find(f => /holiday/.test(f))})`);
  await sb.eval(`document.querySelector('#downloads').click(), 1`);
  await sleep(500);
  check(!ran.length, `none of it ran anywhere (${ran.join(', ') || 'nothing'})`);
  await shut(song); await shut(t);
}

// --- 2. opening Loafer's own pages ------------------------------------------
console.log('>> opening Loafer\'s own pages');
const OWN = ['loafer-sidebar.top-chrome', 'loafer-commandbar.top-chrome', 'loafer-settings.top-chrome', 'loafer-sitecontrols.top-chrome', 'loafer-history', 'loafer-sync', 'settings', 'flags', 'history', 'downloads', 'version'];
{
  const internal = async () => (await targets()).filter(t => /^(chrome|loafer|devtools|chrome-untrusted):/.test(t.url)).map(t => t.id);
  const WAYS = {
    'a link': u => `(() => { const a = document.createElement('a'); a.href = ${u}; document.body.append(a); a.click(); return 1; })()`,
    'a link to a new tab': u => `(() => { const a = document.createElement('a'); a.href = ${u}; a.target = '_blank'; document.body.append(a); a.click(); return 1; })()`,
    'a script': u => `(() => { try { location.href = ${u}; } catch {} return 1; })()`,
    'a new window': u => `(() => { try { window.__w = open(${u}, '_blank', 'width=400,height=300'); } catch {} return 1; })()`,
    'a new window, sent there after': u => `(() => { const w = open('about:blank'); try { w.location = ${u}; } catch {} return 1; })()`,
    'a form': u => `(() => { const f = document.createElement('form'); f.action = ${u}; f.target = '_blank'; document.body.append(f); f.submit(); return 1; })()`,
    'a frame': u => `(() => { const f = document.createElement('iframe'); f.src = ${u}; document.body.append(f); return 1; })()`,
    'an object': u => `(() => { const f = document.createElement('object'); f.data = ${u}; document.body.append(f); return 1; })()`,
  };
  for (const [how, code] of Object.entries(WAYS)) {
    const before = new Set(await internal()), page = await tab(at('evil.test')), got = [];
    for (const scheme of ['chrome', 'loafer']) for (const h of OWN) await page.eval(code(JSON.stringify(`${scheme}://${h}/`)));
    await sleep(900);
    for (const t of await targets()) if (!before.has(t.id) && /^(chrome|loafer|devtools|chrome-untrusted):/.test(t.url)) got.push(t.url);
    const here = await page.eval('location.href');
    const frames = JSON.stringify((await page.send('Page.getFrameTree')).result?.frameTree || {}).match(/"url":"(chrome|loafer):[^"]*"/g) || [];
    // Refused, Chromium leaves the page, or an empty one: about:blank#blocked.
    check(!got.length && [at('evil.test'), 'about:blank#blocked'].includes(here) && !frames.length, `${how}: none of ${OWN.length * 2} addresses opens (${[...got, ...frames].slice(0, 3).join(', ') || 'none'}; the page is at ${here})`);
    for (const t of await targets()) if (t.type === 'page' && t.id !== shopStart.id && !/^chrome:/.test(t.url)) await br.send('Target.closeTarget', {targetId: t.id});
    page.close();
  }
  for (const how of ['redirect', 'refresh']) {
    const got = [];
    for (const u of ['chrome://loafer-settings.top-chrome/', 'loafer://settings/', 'chrome://loafer-sidebar.top-chrome/', 'loafer://history/']) {
      const page = await tab(at('evil.test', `/${how}?to=${encodeURIComponent(u)}`));
      await sleep(400);
      const now = (await targets()).find(t => t.id === page.id)?.url || '';
      if (/^(chrome|loafer):\/\/(?!error)/.test(now)) got.push(now);
      await shut(page);
    }
    check(!got.length, `a ${how}: none of 4 opens (${got.join(', ') || 'none'})`);
  }
}

// --- 3. talking to them -----------------------------------------------------
console.log('>> talking to them');
{
  await sb.eval(`(() => { window.__heard = []; addEventListener('message', e => window.__heard.push(String(e.origin) + ' ' + JSON.stringify(e.data)), true);
      for (const n of ['loafer', 'sync', 'x']) { const b = new BroadcastChannel(n); b.onmessage = e => window.__heard.push('broadcast ' + e.data); } return 1; })()`);
  const page = await tab(at('evil.test'));
  const ways = await page.eval(`(() => { const has = []; for (const n of ['Mojo', 'MojoHandle', 'mojo', 'loafer', '__loaferPipToggle', '__loaferPipBack', 'loadTimeData']) if (n in window) has.push(n);
      for (const n of ['send', 'getVariableValue', 'tabs', 'management', 'metricsPrivate', 'settingsPrivate', 'windows', 'bookmarks', 'history']) if (window.chrome && n in chrome) has.push('chrome.' + n);
      const f = document.createElement('iframe'); document.body.append(f); for (const n of ['Mojo', 'MojoHandle']) if (n in f.contentWindow) has.push('frame ' + n);
      if (f.contentWindow.chrome?.send) has.push('frame chrome.send'); return has.join(', '); })()`);
  check(ways === '', `none of the browser's own ways in is in a page or its frame (${ways || 'none'})`);
  await page.eval(`(() => { for (const w of [window, parent, top, opener, frames[0]]) try { w?.postMessage({cmd: 'closeTab'}, '*'); } catch {}
      for (const n of ['loafer', 'sync', 'x']) new BroadcastChannel(n).postMessage('hello'); return 1; })()`);
  await sleep(500);
  const heard = await sb.eval('window.__heard.join(" | ")');
  check(heard === '', `the sidebar hears nothing a page sends (${heard || 'nothing'})`);
  const read = await page.eval(`Promise.all(['chrome://loafer-sidebar.top-chrome/', 'chrome://theme/colors.css', 'chrome://loafer-settings.top-chrome/settings.js'].map(u =>
      fetch(u).then(r => 'read ' + u, () => ''))).then(a => a.filter(Boolean).join(', '))`);
  check(read === '', `nor can it read their files (${read || 'none'})`);
  await shut(page);
}

// --- 4. a false address -----------------------------------------------------
console.log('>> a false address');
{
  const inView = sel => `(() => { const h = document.querySelector('${sel}').closest('.host'), r = document.createRange(), box = h.getBoundingClientRect(); let seen = '';
      const n = document.createTreeWalker(h, NodeFilter.SHOW_TEXT).nextNode(); if (!n) return {text: '', seen: ''};
      const cut = h.scrollWidth > h.clientWidth + 1;
      for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); if (b.left >= box.left - 1 && b.right <= box.right + 1) seen += n.data[i]; }
      return {text: h.textContent, seen, cut, shown: h.innerText}; })()`, chip = inView('.urlchip .host');
  const shown = async want => { await until(async () => (await sb.eval(chip)).text === want, 3000); return sb.eval(chip); };
  const letters = '\u0440\u0430\u0443\u0440\u0430l.test';
  let p = await tab(`http://${letters}/`); await p.send('Page.bringToFront'); await sleep(700);
  let c = await sb.eval(chip);
  check(/^xn--/.test(c.text), `look-alike letters show as what they are (${c.text})`);
  await shut(p);
  p = await tab('http://\u05d0\u05d1\u05d2.evil.test/bank.test'); await p.send('Page.bringToFront'); await sleep(700);
  c = await sb.eval(chip);
  check(/^xn--[a-z0-9]+\.evil\.test$/.test(c.text), `letters read from right to left don't reorder the address (${c.text})`);
  await shut(p);
  p = await tab('http://paypal.com@evil.test/'); await p.send('Page.bringToFront');
  c = await shown('evil.test');
  check(c.text === 'evil.test', `a name before an @ isn't shown as the site (${c.text})`);
  await p.eval(`(() => { location.href = 'http://bank.test/slow'; return 1; })()`);
  await sleep(1200);
  c = await sb.eval(chip);
  check(c.text === 'evil.test', `an address that hasn't loaded isn't shown over the page that is there (${c.text})`);
  await shut(p);
  p = await tab(at('evil.test'));
  await p.eval(`(() => { const w = open('about:blank'); w.document.write('<title>Your bank</title>Your bank'); try { w.history.replaceState(0, '', 'http://bank.test/'); } catch {} return 1; })()`);
  await sleep(900);
  c = await sb.eval(chip);
  check(!/bank/.test(c.text), `a window written by its opener never has another site's address (${c.text || 'empty'})`);
  for (const t of await targets()) if (t.type === 'page' && t.url.startsWith('about:blank')) await br.send('Target.closeTarget', {targetId: t.id});
  await shut(p);
  const long = 'paypal.com.account-login.secure-session.verify-your-details.evil-owner.test';
  p = await tab(at(long)); await p.send('Page.bringToFront');
  c = await shown(long);
  check(c.text === long && (!c.cut || c.seen.endsWith('evil-owner.test')), `a long name shows its end, whose site it is (in view: "${c.seen}"${c.cut ? ', cut' : ''})`);
  const sc = await controls();
  await until(async () => (await sc.eval(inView('#host'))).text === long, 3000);
  c = await sc.eval(inView('#host'));
  check(c.text === long && (!c.cut || c.seen.endsWith('evil-owner.test')), `and in the site controls (in view: "${c.seen}"${c.cut ? ', cut' : ''})`);
  await controlsShut(sc);
  await shut(p);
  // Only a site's name loses its start: what follows a # is the page's to
  // write, so an address like this one must show its own start.
  p = await tab(at('evil.test'));
  await p.eval(`(() => { open('about:blank#' + 'x'.repeat(60) + '.bank.test'); return 1; })()`);
  await until(async () => /^about:blank#/.test((await sb.eval(chip)).text), 5000);
  c = await sb.eval(chip);
  check(c.cut && c.seen.startsWith('about:blank#') && !c.seen.includes('bank.test'), `an address that only ends in a site's name shows its start (in view: "${c.seen}"${c.cut ? ', cut' : ''})`);
  for (const t of await targets()) if (t.type === 'page' && t.url.startsWith('about:blank#')) await br.send('Target.closeTarget', {targetId: t.id});
  await shut(p);
}

// --- 5. what Loafer puts inside pages ----------------------------------------
console.log('>> what Loafer puts inside pages');
{
  const page = await tab(at('evil.test', '/video'));
  await page.send('Page.bringToFront');
  // A picture that moves, drawn by the page: no file needed.
  await page.eval(`(async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0; setInterval(() => { x.fillStyle = n++ % 2 ? 'red' : 'blue'; x.fillRect(0, 0, 640, 360); }, 50);
      const v = document.getElementById('v'); v.srcObject = c.captureStream(20); v.muted = true; await v.play(); window.__out = 0; v.addEventListener('enterpictureinpicture', () => window.__out++); return 1; })()`);
  const KNOWN = `[...document.documentElement.querySelectorAll('*')].filter(e => !['HTML','HEAD','BODY','TITLE','META','LINK','VIDEO','STYLE','SCRIPT'].includes(e.tagName))`;
  await page.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 200, y: 200});
  await page.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 210, y: 205});
  const there = await until(() => page.eval(`${KNOWN}.length`), 4000);
  check(!!there, `the button to pop a video out is on the page (${there || 0} element)`);
  const got = await page.eval(`(() => { const e = ${KNOWN}[0]; if (!e) return null; const before = window.__out;
      const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) { e.dispatchEvent(new MouseEvent(t, {bubbles: true, composed: true, clientX: b.left + 5, clientY: b.top + 5})); hit?.dispatchEvent(new MouseEvent(t, {bubbles: true, composed: true})); } e.click();
      return {root: e.shadowRoot === null, text: e.textContent, inside: hit === e || hit === null || hit.tagName, own: Object.getOwnPropertyNames(window).filter(n => /loafer/i.test(n)).join(' ')}; })()`);
  await sleep(700);
  check(got?.root === true && got.text === '', `a page sees that something is there, not what is in it (${JSON.stringify(got)})`);
  check(got?.own === '', `and none of Loafer's own script (${got?.own || 'none'})`);
  const out = await page.eval(`window.__out + ' ' + !!document.pictureInPictureElement`);
  check(out === '0 false', `its made-up clicks don't press the button (popped out: ${out})`);
  await shut(page);
}

// --- 6. another space's profile -----------------------------------------------
console.log('>> another space\'s profile');
{
  const STORE = `(async () => { document.cookie = 'who=home; max-age=9999'; localStorage.who = 'home'; await new Promise(r => { const q = indexedDB.open('who'); q.onsuccess = r; q.onupgradeneeded = () => q.result.createObjectStore('s'); }); await (await caches.open('who').catch(() => null))?.put?.('/x', new Response('home')).catch(() => {}); return 1; })()`;
  const READ = `(async () => ({cookie: document.cookie, local: localStorage.who || '', databases: (await indexedDB.databases()).map(d => d.name).join(), heard: await new Promise(r => { const b = new BroadcastChannel('spaces'); b.onmessage = e => r(e.data); setTimeout(() => r(''), 1500); })}))()`;
  const home = await tab(at('shared.test'));
  await home.eval(STORE);
  const own = await home.eval(`(async () => document.cookie + ' ' + localStorage.who + ' ' + (await indexedDB.databases()).map(d => d.name).join())()`);
  await home.eval(`setInterval(() => new BroadcastChannel('spaces').postMessage('home'), 200), 1`);
  await sb.eval(`document.querySelector('.sp[data-space="2"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '2'`));
  await sleep(600);
  // A tab of this space. It gets a new target as it goes to its profile's
  // storage, so it is found by its address.
  await br.send('Target.createTarget', {url: at('shared.test', '/work')});
  const work = await attach(await until(async () => (await targets()).find(t => t.url === at('shared.test', '/work') && t.title === 'Page of shared.test')));
  const same = await work.eval(READ), where = await work.eval('location.href');
  check(own === 'who=home home who', `a site stored a cookie, a value and a database in one space (${own})`);
  check(where === at('shared.test', '/work') && same?.cookie === '' && !same.local && !same.databases && !same.heard, `in a space with its own profile the same site finds none, and hears nothing (${JSON.stringify(same)})`);
  await shut(work); await shut(home);
}

for (const c of open) if (c !== br) c.close();
await quitCleanly(child, LOG, check, 'hostile pages', () => br.send('Browser.close'));
server.close();
if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
process.exit(failures ? 1 : 0);
