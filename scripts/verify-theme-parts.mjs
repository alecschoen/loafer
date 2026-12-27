#!/usr/bin/env node
// Platforms: linux win
// A theme is a choice for each part of the interface (LOAF-593), and each
// part answers to its own choice only:
//
//   - a space in Loafer's look wears Loafer's ten choices, one in Oxford
//     Oxford's, with its number and without its icon (LOAF-597);
//   - in the sidebar, each other choice there is put on Loafer's look alone
//     shows, changes none of the others, and leaves everything in its
//     place: no row over another, nothing past the sidebar's edge, no site
//     drawn as both its letter and its icon's text;
//   - and each put on Oxford's, the same;
//   - so do the values that change shapes: rows closer and further apart,
//     hard shadows, capitals; and the number and the icon beside a space's
//     name come and go by themselves, whichever size the name has;
//   - so do the top buttons on one line, Settings' choice and no theme's, also
//     where the window draws none of its own there (Windows, F11): the row
//     starts in their place, with nothing empty before or above it (LOAF-597);
//   - pointed at, a player and a card keep the background they have at rest
//     in outlined tiles and on hard shadows, and are lit in filled ones
//     (LOAF-643);
//   - in Settings, the six parts it has, the same way.
//
//   node scripts/verify-theme-parts.mjs <chrome binary> <port>
//
// Its own browser and profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow, closeSettingsWindow} from './lib/settings-window.mjs';
import {PARTS, themeById} from './lib/themes.mjs';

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
// --- pages with an icon of their own ---------------------------------------
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/></svg>';
const server = http.createServer((q, s) => {
  const name = decodeURIComponent(q.url.slice(1));
  if (name === 'i.svg') { s.writeHead(200, {'content-type': 'image/svg+xml'}); s.end(ICON); return; }
  s.writeHead(200, {'content-type': 'text/html'});
  s.end(`<!doctype html><link rel="icon" href="/i.svg"><title>${name}</title><body style="background:#fff"><h1>${name}</h1>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const site = name => `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`;

// --- the browser -----------------------------------------------------------
const pin = (id, name, folder = 0, pos = 0) => ({id, url: site(name), title: name, folder, pos});
const inside = n => ({folders: [{id: n + 5, name: 'Reading', parent: 0, pos: 2}],
                      pins: [pin(n, 'Wikipedia'), pin(n + 1, 'GitHub', 0, 1), pin(n + 2, 'arXiv', n + 5)]});
const SPACES = [
  {id: 1, name: 'Personal', emoji: 'icon:house', color: '#1e2b4a', color2: '', text: 'auto', theme: 'loafer', profile: 1, ...inside(10)},
  {id: 2, name: 'Work', emoji: 'icon:briefcase', color: '#4fb286', color2: '', text: 'auto', theme: 'oxford', profile: 1, ...inside(20)},
];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-parts-'));
const LOG = path.join(TMP, 'chrome.log'), profile = path.join(TMP, 'p'), dumps = path.join(TMP, 'dumps');
fs.mkdirSync(path.join(profile, 'Default'), {recursive: true});
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 40, spaces: SPACES, profiles: [{id: 1, name: 'Work account', color: '#c0504d'}], next_profile_id: 2,
  favorites: ['Wikipedia', 'GitHub', 'YouTube'].map(n => ({url: site(n), title: n}))}}}));
// The build's, not this machine's: Windows' runs in its VM.
const linux = !/loafer-vm\.mjs$|\.exe$/.test(BIN);
let child, br, sb;
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const page = async (test, ms = 10000) => {
  const t = await until(async () => (await targets()).find(test), ms);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready; c.target = t.id; return c;
};
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
async function start() {
  fs.rmSync(dumps, {recursive: true, force: true});
  fs.mkdirSync(dumps);
  child = spawn(BIN, [
    ...(linux ? ['--ozone-platform=headless', `--ozone-dump-file=${dumps}`] : []),
    '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900', site('Slip-on shoe'),
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
    check(false, 'the browser came up'); process.exit(1);
  }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
  sb = await page(x => (x.url || '').startsWith('chrome://loafer-sidebar'), 15000);
  if (!sb) { check(false, 'the sidebar page is there'); process.exit(1); }
  await until(() => sb.eval(`document.querySelectorAll('.sp').length === 2`), 10000);
}
const go = async id => {
  await sb.eval(`document.querySelector('.sp[data-space="${id}"]').click(), 1`);
  await until(() => sb.eval(`document.querySelector('.sp.on')?.dataset.space === '${id}'`));
  await sleep(300);
};

const LOAFER = themeById('loafer').parts, OXFORD = themeById('oxford').parts;
// In the order a page writes them: the browser sends an object's members by name.
const worn = parts => Object.entries(parts).map(([p, c]) => `${p}-${c}`).sort().join(' ');
// Values as a theme's data would have them, for the choices that need one.
const ACCENT = '#e08a30';
// Beside its parts: the number and the icon a theme has by its values.
const tokens = v => `${v.number ? ' number-on' : ''}${v.icon ? '' : ' icon-off'}`;
const OWN = new Map([[LOAFER, tokens(themeById('loafer').values)], [OXFORD, tokens(themeById('oxford').values)]]);
const wear = (c, parts, also = '', own = '') => c.eval(`(() => { const r = document.documentElement; r.dataset.parts = ${JSON.stringify(worn(parts) + own)} + ${JSON.stringify(also && ` ${also}`)};
    for (const [k, v] of Object.entries(${JSON.stringify({
      '--theme-accent': ACCENT, '--theme-on-accent': '#111111', '--loafer-hard': also === 'shadow-hard' ? '5px' : '',
      '--loafer-chosen': parts.chosen === 'accent' ? ACCENT : ''})})) r.style.setProperty(k, v);
    r.dispatchEvent(new PointerEvent('pointerenter')); return new Promise(f => requestAnimationFrame(() => setTimeout(() => f(1), 60))); })()`);

// Which choice each part shows, as drawn, and what is out of place.
const HELP = `const cs = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e, p) : {}; };
  const seen = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).opacity !== '0'; };
  const none = c => /^(rgba\\(0, 0, 0, 0\\)|transparent)$/.test(c);
  const text = getComputedStyle(document.documentElement).getPropertyValue('--text').trim();
  const probe = document.createElement('i'); probe.style.color = text; document.body.append(probe);
  const on = getComputedStyle(probe).color; probe.remove();
  const CHOSEN = s => { const e = cs(s); return e.backgroundColor === on ? 'reversed' : e.backgroundColor === 'rgb(224, 138, 48)' ? 'accent' : /inset/.test(e.boxShadow) && /4px 0px 0px 0px/.test(e.boxShadow) ? 'bar' : 'soft'; };
  const FIELD = (s, line) => { const e = cs(s); return !none(e.backgroundColor) ? 'filled' : parseFloat(e.borderLeftWidth) > 0 ? 'box' : line ? 'lined' : '?'; };
  const BUTTONS = () => none(cs('.wincontrols .wc').backgroundColor) && /inset/.test(cs('.wincontrols .wc').boxShadow) ? 'rings' : 'dots';
  // The profile's icon beside the name, and whose colour it is in.
  const PROFILE = () => { const e = document.querySelector('#space-profile'), s = getComputedStyle(e);
    if (!e.getClientRects().length) return {};
    const line = none(s.backgroundColor), shape = !line ? (s.borderTopLeftRadius === '50%' ? 'circle' : 'tile') : parseFloat(s.borderTopWidth) > 0 ? 'ring' : 'letter';
    const is = n => { const i = document.createElement('i'); i.style.color = e.style.getPropertyValue(n + (line ? '-line' : '')); document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c === (line ? s.color : s.backgroundColor); };
    return {shape, colour: is('--profile-own') ? 'profile' : is('--profile-theme') ? 'theme' : '?'}; };
  const bad = []; const box = e => e.getBoundingClientRect();
  const label = e => (e.id ? '#' + e.id : '.' + [...e.classList].join('.')) + ' "' + e.textContent.trim().slice(0, 14) + '"';
  const row = list => { list = list.filter(e => e.getClientRects().length); list.forEach((e, i) => { const r = box(e);
    if (r.left < -1 || r.right > innerWidth + 1) bad.push(label(e) + ' past the edge');
    if (r.height < 10 || r.width < 10) bad.push(label(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (i && r.top < box(list[i - 1]).bottom - 1 && r.left < box(list[i - 1]).right - 1) bad.push(label(e) + ' over ' + label(list[i - 1])); }); };`;
const SIDEBAR = `(() => { ${HELP}
  row([document.querySelector('.urlchip'), document.querySelector('.favs'), document.querySelector('#space-head'),
       ...document.querySelectorAll('.lists .tab:not(.split-pill > .tab), .lists .folder, .lists .newtab')]
      .sort((a, b) => box(a).top - box(b).top));
  // The top row: its buttons in order, beside the window's or under them.
  const wc = document.querySelector('#wincontrols'), nav = [...document.querySelectorAll('.navrow button')];
  row([...wc.children, ...nav]);
  if (wc.offsetWidth) {
    const beside = box(nav[0]).top < box(wc).bottom - 8;
    if (beside !== (cs('.topbar').flexWrap === 'wrap')) bad.push('the menu row ' + (beside ? 'beside' : 'under') + ' the window\\'s buttons');
  } else if (box(nav[0]).left > 16 || box(nav[0]).top > 16) bad.push('the menu row starts at ' + Math.round(box(nav[0]).left) + ',' + Math.round(box(nav[0]).top) + ', nothing before it');
  if (innerWidth - box(nav.at(-1)).right > 18) bad.push('the menu row ends ' + Math.round(innerWidth - box(nav.at(-1)).right) + ' from the edge');
  row([...document.querySelectorAll('#space-head > *')]);
  row([...document.querySelectorAll('.favs .fav')]); row([...document.querySelectorAll('footer .sp')]);
  if (document.body.scrollWidth > innerWidth) bad.push('the page is wider than the sidebar');
  // A site is its icon or its letter: the text its icon falls back on, in
  // the same place, isn't drawn under the letter.
  for (const e of document.querySelectorAll('.favs .fav[data-letter], .pin-slot .ib > .fi')) {
    if (!/^"[^"]/.test(getComputedStyle(e, '::before').content)) continue;
    const t = document.createRange(); t.selectNodeContents(e);
    if ([...t.getClientRects()].some(r => r.width > 1 && r.height > 1)) bad.push(label(e) + ' drawn twice');
  }
  return {shows: {
    names: !none(cs('.space-head').backgroundColor) && box(document.querySelector('.space-head')).left === 0 && Math.abs(box(document.querySelector('.space-head')).right + parseFloat(cs('.space-head').borderTopWidth) - innerWidth) < 1 ? 'banner' :
        parseFloat(cs('.space-name').lineHeight) > 40 ? 'large' : 'small',
    sites: /[A-Z]/.test(cs('.favs .fav', '::before').content) && /[A-Z]/.test(cs('.pin-slot .ib > .fi:not(.home)', '::before').content) ? 'letters' : 'icons',
    tiles: parseFloat(cs('.favs .fav').borderTopWidth) > 0 ? 'outlined' : cs('.favs .fav').borderTopLeftRadius === '50%' ? 'round' : 'filled',
    rows: cs('.tabs > .tab:not(:last-child)', '::before').content === '""' ? 'lined' : 'plain',
    fields: FIELD('.urlchip', seen('#address-key')),
    spaces: seen('footer .sp-name') ? 'names' : 'icons',
    buttons: BUTTONS(),
    profile: PROFILE().shape, profile_color: PROFILE().colour,
    chosen: CHOSEN('.today-list .tab.active')}, number: seen('.space-head .space-count'), icon: seen('.space-head .space-dot'), bad}; })()`;
const SETTINGS = `(() => { ${HELP}
  row([...document.querySelectorAll('.groups .group')]);
  row([...document.querySelectorAll('.card > .row')].slice(0, 8));
  if (document.body.scrollWidth > innerWidth) bad.push('wider than the window');
  return {shows: {
    names: parseFloat(cs('.group-title').fontSize) > 30 ? 'large' : 'small',
    tiles: none(cs('.seg').backgroundColor) ? 'outlined' : 'filled',
    rows: none(cs('.card:not(.themes)').backgroundColor) ? 'lined' : 'plain',
    fields: FIELD('.search', true), buttons: BUTTONS(),
    chosen: CHOSEN('.group.on')}, bad}; })()`;
// What Settings has no shape of its own for: a banner is a large name there,
// and it has no favourites to make round.
const AS = {'names-banner': 'large', 'tiles-round': 'filled'};

async function each(where, c, read, base, said) {
  const shown = (part, choice) => where === 'Settings' && AS[`${part}-${choice}`] || choice;
  const first = await c.eval(read);
  const plain = first && Object.entries(first.shows).every(([p, choice]) => choice === base[p]);
  check(plain && !first.bad.length, `${where} in ${said}: ${first ? worn(first.shows) : 'nothing read'}${first?.bad.length ? `; ${first.bad.join(', ')}` : ''}`);
  if (!first) return;
  const look = async (parts, also, what, test = () => '') => {
    await wear(c, parts, also);
    const now = await c.eval(read);
    if (now && test(now)) now.bad.push(test(now));
    const wrong = Object.keys(first.shows).filter(p => now?.shows[p] !== shown(p, parts[p])).map(p => `${p} ${now?.shows[p]}`);
    check(!wrong.length && !now?.bad.length,
          `  ${what}${wrong.length ? `, but: ${wrong.join(', ')}` : ''}${now?.bad.length ? `; out of place: ${now.bad.slice(0, 4).join(', ')}` : ''}`);
  };
  for (const part of Object.keys(first.shows)) {
    for (const choice of PARTS[part].filter(x => x !== base[part])) {
      await look({...base, [part]: choice}, '', `only ${part}-${choice} changes`);
    }
  }
  for (const value of ['spacing-tight', 'spacing-roomy', 'shadow-hard', 'caps-on']) {
    await look(base, value, `${value} changes none of them`);
  }
  if (where === 'the sidebar') {
    for (const names of PARTS.names) {
      for (const [own, number, icon] of [['', false, true], ['number-on', true, true], ['icon-off', false, false], ['number-on icon-off', true, false]]) {
        await look({...base, names}, own, `a ${names} name with ${number ? '' : 'no '}number and ${icon ? 'its' : 'no'} icon`,
                   now => now.number === number && now.icon === icon ? '' : `number ${now.number}, icon ${now.icon}`);
      }
    }
    const oneLine = on => c.eval(`document.documentElement.classList.toggle('top-one', ${on}), 1`);
    await oneLine(true);
    await look(base, '', 'the top buttons on one line change none of them');
    await oneLine(false);
    // The window has no buttons of its own in the sidebar.
    for (const cls of ['frame-buttons', 'peek-flush']) {
      const had = await c.eval(`(() => { const h = document.documentElement.classList.contains('${cls}'); document.documentElement.classList.add('${cls}'); return h; })()`);
      for (const one of [false, true]) {
        await oneLine(one);
        await look(base, '', `no window buttons there (${cls}), ${one ? 'one line' : 'two lines'}: the row in their place`);
      }
      await oneLine(false);
      if (!had) await c.eval(`document.documentElement.classList.remove('${cls}'), 1`);
    }
  }
  await wear(c, base, '', OWN.get(base));
  await c.eval(`['--theme-accent', '--theme-on-accent', '--loafer-hard', '--loafer-chosen'].forEach(n => document.documentElement.style.removeProperty(n)), 1`);
}

check(Object.keys(LOAFER).length === 10 && Object.keys(LOAFER).every(p => OXFORD[p] && OXFORD[p] !== LOAFER[p]),
      `Oxford has another choice than Loafer for all ${Object.keys(LOAFER).length} parts`);
await start();
for (const [id, base, said] of [[1, LOAFER, 'Loafer\'s look'], [2, OXFORD, 'Oxford']]) {
  console.log(`>> from ${said}, one part at a time`);
  await go(id);
  if (id === 2) await br.send('Target.createTarget', {url: site('Patch schedule')});
  await until(() => sb.eval(`!!document.querySelector('.today-list .tab.active')`));
  await sleep(500);
  const has = await sb.eval('document.documentElement.dataset.parts');
  check(has === worn(base) + OWN.get(base), `the page wears ${has}`);
  await each('the sidebar', sb, SIDEBAR, base, said);
  const settings = await openSettingsWindow(PORT, {group: 'look'});
  await settings.send('Emulation.setDeviceMetricsOverride', {width: 1000, height: 760, deviceScaleFactor: 1, mobile: false});
  await until(() => settings.eval(`document.documentElement.dataset.parts === ${JSON.stringify(worn(base) + OWN.get(base))} && !!document.querySelector('.seg')`));
  await sleep(300);
  await each('Settings', settings, SETTINGS, base, said);
  await closeSettingsWindow(settings);
}

// Players and cards under a real pointer (LOAF-643). Stand-ins with their
// classes: a real player needs sound, and draws the same box.
console.log('>> players and cards, pointed at');
{
  await go(1);
  // Made one by one: the page takes no HTML as text.
  await sb.eval(`(() => { const box = document.createElement('div'); box.id = 't-hover'; box.style.cssText = 'flex:none;display:grid;gap:6px';
      for (const [tag, cls, h] of [['div', 'player', 36], ['div', 'wn-card', 44], ['button', 'pl-fold', 20]]) {
        const e = document.createElement(tag); e.className = cls; e.style.cssText = 'transition:none;min-height:' + h + 'px'; box.append(e);
      }
      document.querySelector('footer').before(box); return 1; })()`);
  const FILL = `[...document.querySelectorAll('#t-hover > *')].map(e => getComputedStyle(e).backgroundColor)`;
  const at = await sb.eval(`[...document.querySelectorAll('#t-hover > *')].map(e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })`);
  for (const [name, parts, also, keeps] of [['filled', {...LOAFER, tiles: 'filled'}, '', false], ['outlined', {...LOAFER, tiles: 'outlined'}, '', true],
                                            ['hard shadows', LOAFER, 'shadow-hard', true], ['outlined, hard shadows', {...LOAFER, tiles: 'outlined'}, 'shadow-hard', true]]) {
    await wear(sb, parts, also);
    await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
    await sleep(80);
    const rest = await sb.eval(FILL), over = [];
    for (const [i, [x, y]] of at.entries()) {
      await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
      await sleep(80);
      over.push((await sb.eval(FILL))[i]);
    }
    check(rest.length === 3 && rest.every((r, i) => (r === over[i]) === keeps), `${name}: ${keeps ? 'the same background as at rest' : 'lit'} (${rest.join(' | ')} to ${over.join(' | ')})`);
  }
  await sb.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 5, y: 5});
  await sb.eval(`document.querySelector('#t-hover').remove(), 1`);
  await wear(sb, LOAFER, '', OWN.get(LOAFER));
  await sb.eval(`['--theme-accent', '--theme-on-accent', '--loafer-hard', '--loafer-chosen'].forEach(n => document.documentElement.style.removeProperty(n)), 1`);
}
sb.close();
await quitCleanly(child, LOG, check, 'the browser', () => br.send('Browser.close'));
server.close();
try { fs.rmSync(TMP, {recursive: true, force: true}); } catch {}
console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
