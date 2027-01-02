#!/usr/bin/env node
// Platforms: linux win
// The reader view (LOAF-600), on throwaway profiles against pages of its own:
//
//  - the book is in the search bar for an article, and not for a site's front
//    page, a list of links, or a page of Loafer's;
//  - pressed, the article is read over the page: its title, text and pictures,
//    in the space's colours and Loafer's font. The address, the title and the
//    page's place stay;
//  - nothing of the site runs in it: no script, handler, frame, form, style or
//    javascript: link of the article's is there, and the site can't reach in;
//  - a page with the strictest rules (CSP, Trusted Types) reads the same;
//  - "Aa": the size, the width, paper; kept for the next article and over a
//    restart;
//  - Escape closes the card, then the reader; the book and F9 too, and F9
//    opens it; a page that uses F9 itself keeps it. A reload and back
//    show the page; another article in the same page closes it, and the book
//    is there for the new one; a page without one says so and stays as it is.
//
// By hand: Find in page, printing, and real sites.
//
//   node scripts/verify-reader.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and +1 (the site). Its own browser.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {blank, encodePng} from './lib/png-write.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SITE_PORT = PORT + 1;
const site = name => `http://${name}.test:${SITE_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-reader-'));
const PROFILE = path.join(TMP, 'p');
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const SENTENCE = 'The oven has to be hot long before the bread goes in, and the stone in it hotter still, or the crust never lifts. ';
const paragraphs = (n, word) => Array.from({length: n}, (_, i) => `<p>${word} ${i + 1}. ${SENTENCE.repeat(4)}</p>`).join('\n');
// What a page could try to bring along.
const NASTY = `<script>window.ran = (window.ran || 0) + 1; window.count = () => { window.clicked = (window.clicked || 0) + 1; }</script>
<p onclick="window.count()" style="position:fixed;color:red" class="theirs">Handled. ${SENTENCE.repeat(2)}
<a id="bad" href="javascript:window.count()">a bad link</a> and <a id="good" href="/other">a good one</a> and <a href="#part">one to a part</a>.</p>
<p><img src="/picture.png" width="320" height="200" alt="A loaf" onerror="window.count()"><img src="data:image/svg+xml,<svg/>" alt="no"></p>
<div><a href="/other"><img src="/small.png" alt="Locked"></a></div><p><img src="/small.png?2" width="20" height="20" alt="Locked too"></p>
<iframe src="/frame"></iframe><form action="/steal"><input name="secret"><button>Send</button></form>
<svg onload="window.count()"><circle r="4"/></svg>`;
const PAGE = (title, body, extra = '') => `<!doctype html><html lang="en"><title>${title}</title>${extra}
<style>body { margin: 0; font: 16px sans-serif; background: #ff00ff; } main { width: 640px; }</style>
<nav><a href="/">Home</a> <a href="/list">List</a></nav><main>${body}</main></html>`;
const ARTICLE = (title, word, more = '') => `<article><h1>${title}</h1><p class="byline" rel="author">By Robin Baker</p>${paragraphs(4, word)}${more}<h2 id="part">A part</h2>${paragraphs(5, word)}</article>`;
const PAGES = {
  '/': PAGE('Front page', ARTICLE('Welcome', 'Front')),
  '/list': PAGE('A list', '<ul>' + Array.from({length: 60}, (_, i) => `<li><a href="/x${i}">A story about bread number ${i}, with a longish title to it</a></li>`).join('') + '</ul>'),
  '/bread': PAGE('How bread rises', ARTICLE('How bread rises', 'Rising', NASTY)),
  '/other': PAGE('Rye', ARTICLE('Rye', 'Dark')),
  '/strict': PAGE('Strict', ARTICLE('A strict page', 'Strict')),
  '/app': PAGE('App', `<div id="here">${ARTICLE('First story', 'First')}</div>`, `<script>
    window.next = () => { history.pushState(0, '', '/app/2'); document.title = 'Second';
      setTimeout(() => { document.querySelector('#here article h1').textContent = 'Second story'; }, 300); };</script>`),
  '/frame': '<p>A frame</p>',
};
const PNG = encodePng(blank(320, 200, [200, 120, 60, 255])), SMALL = encodePng(blank(20, 20, [40, 40, 40, 255]));
http.createServer((req, res) => {
  if (req.url === '/picture.png') { res.writeHead(200, {'content-type': 'image/png'}); res.end(PNG); return; }
  if (req.url.startsWith('/small.png')) { res.writeHead(200, {'content-type': 'image/png'}); res.end(SMALL); return; }
  const body = PAGES[req.url];
  const headers = {'content-type': 'text/html'};
  if (req.url === '/strict') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types 'none'";
  res.writeHead(body ? 200 : 404, headers);
  res.end(body ?? 'nothing here');
}).listen(SITE_PORT, '127.0.0.1');

fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
  folders_v2: true, next_id: 5, favorites: [], spaces: [
    {id: 1, name: 'Home', emoji: '', color: '#2d6a4f', folders: [], pins: []},
    {id: 2, name: 'Work', emoji: '', color: '#e8c7d0', folders: [], pins: []}]}}}));

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {ready: new Promise(r => { ws.addEventListener('open', r); ws.addEventListener('error', r); setTimeout(r, 15000); }), close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 30000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => {
    const r = await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true, userGesture: true});
    if (r?.result?.exceptionDetails) console.log(`   (${r.result.exceptionDetails.exception?.description?.split('\n')[0]})`);
    return r?.result?.result?.value;
  };
  return c;
}

let child, br, LOG, exited;
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const connect = async match => {
  const t = await until(async () => (await targets()).find(match), 15000);
  if (!t) return null;
  const c = cdp(t.webSocketDebuggerUrl); await c.ready;
  c.id = t.id;
  return c;
};
async function start(name) {
  LOG = path.join(TMP, `chrome-${name}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--test-type',
    '--disable-audio-output', '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--ozone-override-screen-size=1920,1200',
    '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    'about:blank',
  ], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
  exited = false;
  child.on('exit', () => { exited = true; });
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 60000)) { check(false, 'the browser came up'); process.exit(1); }
  br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
}
process.on('exit', () => { if (child && !exited) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
async function open(url) {
  const {result} = await br.send('Target.createTarget', {url});
  const c = await connect(t => t.id === result?.targetId);
  await until(() => c.eval(`document.readyState === 'complete' && location.href !== 'about:blank'`), 30000);
  await c.send('DOM.enable');
  return c;
}
let side;
const sidebar = async () => { side = await connect(t => (t.url || '').startsWith('chrome://loafer-sidebar')); };
const book = () => side.eval(`(() => { const b = document.querySelector('#reader'), s = document.querySelector('#site-controls').getBoundingClientRect(), r = b.getBoundingClientRect();
    return {seen: b.checkVisibility(), on: b.classList.contains('on'), title: b.title, drawn: b.querySelectorAll('svg > *').length, before: r.right <= s.left + 1}; })()`);
const press = () => side.eval(`document.querySelector('#reader').click(), 1`);
const seen = (want, ms = 8000) => until(async () => { const b = await book(); return b?.seen === want && b; }, ms);
const lit = want => until(async () => { const b = await book(); return b?.on === want && b; }, 8000);

// Into the closed shadow root, as DevTools can and a page can't: `fn` runs
// with its <dialog> as `this`.
async function inside(c, fn) {
  const {result} = await c.send('DOM.getDocument', {depth: -1, pierce: true});
  const find = n => {
    if (n.nodeName.toLowerCase() === 'loafer-reader') return n.shadowRoots?.[0]?.children?.find(k => k.nodeName.toLowerCase() === 'dialog');
    for (const k of n.children || []) { const f = find(k); if (f) return f; }
    return null;
  };
  const d = result && find(result.root);
  if (!d) return null;
  const o = await c.send('DOM.resolveNode', {backendNodeId: d.backendNodeId});
  const r = await c.send('Runtime.callFunctionOn', {objectId: o.result?.object?.objectId, functionDeclaration: fn, returnByValue: true, awaitPromise: true});
  if (r?.result?.exceptionDetails) console.log(`   (${r.result.exceptionDetails.exception?.description?.split('\n')[0]})`);
  return r?.result?.result?.value ?? null;
}
const LOOK = `function() {
  const q = s => this.querySelector(s), s = getComputedStyle(this);
  return {open: this.open, title: q('h1')?.textContent, from: q('.from')?.textContent, words: q('.text')?.textContent.length, page: s.backgroundColor, image: s.backgroundImage,
    text: s.color, size: s.fontSize, font: s.fontFamily, width: Math.round(q('article').getBoundingClientRect().width),
    fills: [Math.round(this.getBoundingClientRect().width) === innerWidth || this.clientWidth >= innerWidth - 20, Math.round(this.getBoundingClientRect().height) === innerHeight],
    card: !q('.panel').hidden, colours: !q('[data-of="Colours"]').hidden, chosen: [...this.querySelectorAll('[aria-checked="true"]')].map(b => b.dataset.value).join(), close: q('#x').title};
}`;
const look = c => inside(c, LOOK);
const click = (c, what) => inside(c, `function() { const b = this.querySelector(${JSON.stringify(what)}); b.click(); return !!b; }`);
// A real key, which the browser hears of as well.
const key = async (c, k, code) => { for (const type of ['rawKeyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', {type, key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code}); };
// A real press on one of its buttons.
async function point(c, what) {
  const at = await inside(c, `function() { const r = this.querySelector(${JSON.stringify(what)}).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }`);
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', {type, ...at, button: 'left', clickCount: 1});
  await sleep(150);
}
const luma = s => { const [r, g, b] = s.match(/[\d.]+/g).map(Number); return .2126 * r + .7152 * g + .0722 * b; };
const kept = () => { try { return JSON.parse(fs.readFileSync(path.join(PROFILE, 'Local State'), 'utf8')).loafer?.reader; } catch { return null; } };

// --- where the book is -----------------------------------------------------
console.log('>> the book');
await start('1');
await sidebar();
const bread = await open(site('one') + '/bread');
let b = await seen(true, 15000);
check(b && !b.on && b.drawn > 0 && b.before && /^Reader view/.test(b.title), `an article has it, beside site controls (${JSON.stringify(b ?? await book())})`);
await open(site('one') + '/');
await sleep(2500);
check((await book())?.seen === false, 'a site\'s front page doesn\'t');
await open(site('one') + '/list');
await sleep(2500);
check((await book())?.seen === false, 'nor a list of links');
await br.send('Target.activateTarget', {targetId: bread.id});
check(!!await seen(true), 'back on the article\'s tab, it is there again');

// --- reading ---------------------------------------------------------------
console.log('>> reading');
await bread.eval('scrollTo(0, 400), 1');
const before = await bread.eval('({y: scrollY, url: location.href, title: document.title, length: history.length, html: document.body.outerHTML, ran: window.ran, clicked: window.clicked})');
await press();
b = await lit(true);
check(!!b && /^Back to the page/.test(b.title), `pressed, it is lit (${b?.title})`);
let l = await until(async () => { const v = await look(bread); return v?.open && v; });
check(l?.title === 'How bread rises' && l.words > 3000 && l.fills.every(Boolean), `the article fills the page: its title and text (${l?.title}, ${l?.words} letters)`);
check(/^one\.test/.test(l?.from) && /minutes?$/.test(l?.from), `where it is from, and how long it takes (${l?.from})`);
check(l && l.page !== 'rgb(255, 0, 255)' && luma(l.page) < 115 && luma(l.text) > 170, `in the space's dark green, with light text (${l?.page}, ${l?.text})`);
const fonts = await until(async () => { const v = await bread.eval(`[...document.fonts].filter(f => f.family.includes('loafer-reader-font')).map(f => f.status)`); return v?.includes('loaded') && v; });
check(!!fonts && fonts.length < 6 && /^"?loafer-reader-font/.test(l?.font), `in Loafer's font, only the files it needs (${fonts?.length})`);
const got = await inside(bread, `function() {
  const all = [...this.querySelectorAll('article, article *')];
  const img = this.querySelector('img');
  img?.scrollIntoView();
  return new Promise(r => setTimeout(r, 800)).then(() => ({
    names: [...new Set(all.map(e => e.localName))].sort().join(' '),
    attributes: [...new Set(all.flatMap(e => e.getAttributeNames()))].sort().join(' '),
    links: [...this.querySelectorAll('article a[href]')].map(a => a.href), says: this.querySelector('.text').textContent.includes('a bad link'),
    images: [...this.querySelectorAll('img')].map(i => i.alt + ' ' + i.naturalWidth)})); }`);
check(got && !/script|style|iframe|form|input|button|svg/.test(got.names), `only plain elements (${got?.names})`);
check(got && !/(^| )(on\w+|style|srcset)( |$)/.test(got.attributes), `no handlers or styles of the site's (${got?.attributes})`);
check(got && got.links.length === 1 && got.links[0] === site('one') + '/other' && got.says, `a javascript: link is only its words (${got?.links})`);
check(got?.images.length === 1 && got.images[0] === 'A loaf 320', `its picture, and no icon on a line of its own (${got?.images})`);
const after = await bread.eval(`({y: scrollY, url: location.href, title: document.title, length: history.length, html: document.body.outerHTML, ran: window.ran, clicked: window.clicked,
    root: document.querySelector('loafer-reader')?.shadowRoot, name: typeof window.__loaferReader})`);
check(after && ['y', 'url', 'title', 'length', 'html'].every(k => after[k] === before[k]), `the page under it, its address and its title are as they were (${after?.url}, ${after?.y})`);
check(after?.ran === 1 && after.clicked === before.clicked, `nothing of the article ran again (${before?.clicked}, then ${after?.clicked})`);
check(after && after.root === null && after.name === 'undefined', 'and the site can\'t reach into it');

// --- Aa --------------------------------------------------------------------
console.log('>> Aa');
await point(bread, '#aa');
l = await look(bread);
check(l?.card && l.colours && l.size === '18px' && l.chosen === 'normal,space', `its card: size 18, normal, the space's colours (${l?.size}, ${l?.chosen})`);
const wide0 = l?.width;
await point(bread, '#more'); await point(bread, '#more');
await point(bread, '[data-value="narrow"]'); await point(bread, '[data-value="paper"]');
l = await look(bread);
check(l?.size === '20px' && l.width < wide0 * 1.1 && l.page === 'rgb(252, 251, 248)' && luma(l.text) < 60, `larger, narrower, on paper (${l?.size}, ${l?.width} from ${wide0}, ${l?.page})`);
await sleep(1200);
await key(bread, 'Escape', 27);
l = await look(bread);
check(l?.open && !l.card, 'Escape closes the card first');
await key(bread, 'Escape', 27);
check(!!await lit(false) && !await look(bread), 'then the reader, and the book goes out');
check(await bread.eval('scrollY') === before.y && (await bread.eval(`document.adoptedStyleSheets.length + [...document.fonts].length`)) === 0, 'the page is where it was, with nothing left in it');

// F9, as the keyboard sends it: on, and off again; the page's own when it
// takes it.
await key(bread, 'F9', 120);
check(!!await lit(true) && !!(await look(bread))?.open, 'F9 opens it');
{
  const t = await side.eval(`document.querySelector('#reader').title`);
  check(t === 'Back to the page (F9)', `the book's tooltip names the key ("${t}")`);
}
await key(bread, 'F9', 120);
check(!!await lit(false) && !await look(bread), 'and F9 closes it');
await bread.eval(`window.f9 = 0, addEventListener('keydown', window.own9 = e => { if (e.key === 'F9') { e.preventDefault(); f9++; } }), 1`);
await key(bread, 'F9', 120); await sleep(800);
check(await bread.eval('f9') === 1 && !await look(bread), 'a page that uses F9 itself keeps it');
await bread.eval(`removeEventListener('keydown', own9), 1`);

// --- on other pages ----------------------------------------------------------
console.log('>> other pages');
const strict = await open(site('two') + '/strict');
check(!!await seen(true, 10000), 'a page with the strictest rules has the book');
await press(); await lit(true);
l = await until(async () => { const v = await look(strict); return v?.open && v; });
check(l?.title === 'A strict page' && l.size === '20px' && l.chosen === 'narrow,paper', `read the same, as "Aa" was left (${l?.title}, ${l?.size}, ${l?.chosen})`);
check(!!await until(() => strict.eval(`[...document.fonts].some(f => f.status === 'loaded')`)), 'Loafer\'s font too');
await strict.send('Page.reload');
check(!!await lit(false) && !await look(strict), 'a reload shows the page');
check(!!await seen(true, 10000), 'with the book again');
await press(); await lit(true);
await strict.send('Page.navigate', {url: site('two') + '/other'});
check(!!await until(() => strict.eval(`document.title === 'Rye'`)) && !!await lit(false), 'so does going on to another page');
await seen(true, 10000);
await strict.eval('history.back(), 1');
check(!!await until(() => strict.eval(`document.title === 'Strict'`)), 'and back goes to the page before');
b = await seen(true, 10000);
check(!!b && b.on === !!(await look(strict))?.open, `the book says how it is there (${b?.on ? 'still read' : 'the page'})`);

const app = await open(site('two') + '/app');
await seen(true, 10000);
await press();
l = await until(async () => { const v = await look(app); return v?.open && v; });
check(l?.title === 'First story', 'a page that changes in place');
await app.eval('next(), 1');
check(!!await lit(false) && !await look(app), 'its next article closes the reader');
check(!!await seen(true, 10000), 'and has the book');
await press();
l = await until(async () => { const v = await look(app); return v?.open && v; });
check(l?.title === 'Second story', `read afresh (${l?.title})`);

const none = await open(site('one') + '/frame');
await sleep(1500);
await press();
await sleep(1500);
check(!(await book())?.seen && !await look(none) && await none.eval(`document.body.textContent.trim()`) === 'A frame', 'a page without an article stays as it is');

// --- the other space, and a restart --------------------------------------------
console.log('>> another space, and a restart');
await side.eval(`document.querySelector('.sp[data-space="2"]').click(), 1`);
await sleep(1500);
const rye = await open(site('one') + '/other');
await seen(true, 10000);
await press();
await until(async () => (await look(rye))?.open);
await point(rye, '#aa'); await point(rye, '[data-value="space"]');
l = await look(rye);
check(l && luma(l.page) > 150 && luma(l.text) < 90 && l.page !== 'rgb(252, 251, 248)', `a light space: its colour, dark text (${l?.page}, ${l?.text})`);
await sleep(1500);
// Chosen, and the reader closed at once.
await point(rye, '[data-value="wide"]'); await press(); await lit(false); await sleep(600);
await press();
l = await until(async () => { const v = await look(rye); return v?.open && v; });
check(l?.chosen === 'wide,space', `a choice made just before closing is kept (${l?.chosen})`);
await point(rye, '#aa'); await point(rye, '[data-value="narrow"]'); await sleep(1500);
await quitCleanly(child, LOG, check, 'the first', () => br.send('Browser.close'));
const k = kept();
check(k?.text_size === 20 && k.width === 'narrow' && k.colours !== 'paper', `kept (${JSON.stringify(k)})`);
await start('2');
await sidebar();
const again = await open(site('one') + '/bread');
await seen(true, 15000);
await press();
l = await until(async () => { const v = await look(again); return v?.open && v; });
check(l?.size === '20px' && l.chosen === 'narrow,space', `the next start reads the same (${l?.size}, ${l?.chosen})`);
await quitCleanly(child, LOG, check, 'the second', () => br.send('Browser.close'));

if (failures) console.log(`  (profile and logs kept in ${TMP})`);
else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
