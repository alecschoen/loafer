#!/usr/bin/env node
// Chromium's WebUI pages in the space's colours (LOAF-253, LOAF-247's 3b):
// history and bookmarks draw as Loafer's own Settings
// window does -- the page a slightly deeper shade of the space, its text the
// sidebar's, lists and fields on the Settings window's overlays -- through
// chrome://theme/colors.css, made by Loafer's page mixer; Google's grey and
// blue fallbacks mapped onto the space too, and the page in dark mode where
// the space's text is white.
//
// For each page, read over DevTools: colors.css is loaded; the page is the
// space's shade and its text the space's; the pairs a reader meets -- text,
// links, plain, prominent and tonal buttons, a selected menu item -- reach
// 3:1, the floor Loafer takes for space-coloured surfaces (LOAF-166);
// --google-blue-500 is the text colour, not Google's blue; and
// prefers-color-scheme follows the text. Then the page's card in a window
// dump is that shade, as the PDF viewer's toolbar is; print preview, a
// window of its own, is the space's colour itself; the side panel and the
// area around the paper are the lighter field (LOAF-247).
//
// Also: on a gradient space the page paints the gradient, its text readable
// at both ends; the PDF viewer has no Save to Google Drive, its dock at the
// bottom and its rail of tinted glass, and a PDF moved to another space
// takes its colours (LOAF-259 to LOAF-262); print preview is rounded, the
// page's full height, its rows on cards.
//
//   node scripts/verify-webui-colors.mjs <chrome binary> <port>
//
// Uses <port> (DevTools) and +1 (a page for history). Three throwaway
// profiles, one space each: blue #5b8def (white text), light yellow #f2d479
// (dark text), navy #1c314e (white text).
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {decodePng, rgb, hex} from './lib/png.mjs';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-webui-colors-'));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}

// A one-page PDF, written here.
const PDF = (() => {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = 'BT /F1 28 Tf 72 700 Td (A PDF) Tj ET';
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
})();
// The same page twice, for the gap between pages (LOAF-262).
const PDF2 = Buffer.from(PDF.toString('latin1')
    .replace('/Kids [3 0 R] /Count 1', '/Kids [3 0 R 3 0 R] /Count 2'), 'latin1');
http.createServer((req, res) => {
  if (req.url === '/doc.pdf') { res.writeHead(200, {'content-type': 'application/pdf'}); res.end(PDF); return; }
  if (req.url === '/doc2.pdf') { res.writeHead(200, {'content-type': 'application/pdf'}); res.end(PDF2); return; }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>Visited ${req.url}</title><p>${req.url}`);
}).listen(PAGE_PORT, '127.0.0.1');

// --- The browser ---------------------------------------------------------------
let child = null, current = '', profile = '', dumpDir = '';
function newProfile(color, more = []) {
  profile = fs.mkdtempSync(path.join(TMP, 'profile-'));
  dumpDir = fs.mkdtempSync(path.join(TMP, 'dumps-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({loafer: {spaces: {
    folders_v2: true, favorites: [], next_id: 2,
    spaces: [{id: 1, name: 'Home', emoji: '', color, text: 'auto', folders: [], pins: []}, ...more]}}}));
}
async function launch(tag) {
  const log = fs.openSync(path.join(TMP, `chrome-${tag}.log`), 'w');
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,820', '--disable-audio-output',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--ozone-dump-file=${dumpDir}`,
  ], {stdio: ['ignore', log, log]});
  current = tag;
  const up = await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000);
  if (!up) { console.log(`  FAIL the browser never came up (${tag})`); process.exit(1); }
}
async function quit() {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  await quitCleanly(child, path.join(TMP, `chrome-${current}.log`), check, current, () => b.send('Browser.close'));
  child = null;
}
process.on('exit', () => { if (child) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async expression => (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
async function openTab(url) {
  const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  const targetId = (await b.send('Target.createTarget', {url})).result?.targetId;
  b.close();
  const t = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.id === targetId));
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  return c;
}

// The PDF viewer's layout (LOAF-261), read in the viewer's own frame.
async function pdfLayout() {
  const t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(x => (x.url || '').startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'));
  if (!t) return null;
  const ext = cdp(t.webSocketDebuggerUrl);
  await ext.ready;
  const v = await ext.eval(`(() => {
    const viewer = document.querySelector('pdf-viewer')?.shadowRoot;
    const r = viewer?.querySelector('viewer-toolbar')?.shadowRoot;
    if (!r) return null;
    const center = r.querySelector('#center'), toggle = r.querySelector('#sidenavToggle');
    const box = center.getBoundingClientRect();
    const thumb = viewer.querySelector('viewer-pdf-sidenav')?.shadowRoot?.querySelector('viewer-thumbnail-bar')
        ?.shadowRoot?.querySelector('viewer-thumbnail[is-active]')?.shadowRoot?.querySelector('#thumbnail');
    return {
      toggleInDock: toggle?.parentElement === center,
      fixed: getComputedStyle(center).position === 'fixed',
      nearBottom: Math.round(innerHeight - box.bottom),
      titleOnly: [...r.querySelector('#start').children].map(e => e.id).join(',') === 'loafer-badge,title',
      railOpen: !viewer.querySelector('#sidenav-container').hasAttribute('closed'),
      pressed: /linear-gradient/.test(getComputedStyle(toggle).backgroundImage),
      ring: !!thumb && /linear-gradient/.test(getComputedStyle(thumb, '::before').backgroundImage),
    };
  })()`);
  ext.close();
  if (v) v.nearBottom = v.nearBottom >= 8 && v.nearBottom <= 24;
  return v;
}

// Print preview's dialog in the newest window dump (LOAF-255): its edges,
// found against the scrim beside it, whether its top-left corner is cut
// round, and how far its bottom stays above the window's.
function dialogFrame() {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  let img = null;
  for (const {f} of files) { try { img = decodePng(fs.readFileSync(path.join(dumpDir, f))); if (img.width >= 1000) break; } catch {} }
  if (!img) return null;
  const scrim = img.px(262, 400);
  const differs = (x, y) => dist(img.px(x, y), scrim) > 12;
  let left = 262; while (left < 600 && !differs(left, 400)) left++;
  let top = 16; while (top < 300 && !differs(700, top)) top++;
  let bottom = img.height - 22; while (bottom > 400 && !differs(700, bottom)) bottom--;
  return {left, top, bottom, height: bottom - top, bottomGap: img.height - 20 - bottom,
          rounded: !differs(left + 1, top + 1) && differs(left + 16, top + 16)};
}
// Print preview's own page: its settings rows, choices and buttons.
async function printLook() {
  const t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => (x.url || '').startsWith('chrome://print'));
  if (!t) return null;
  const pp = cdp(t.webSocketDebuggerUrl);
  await pp.ready;
  const v = await pp.eval(`(() => {
    const all = (root, sel, out = []) => { root.querySelectorAll(sel).forEach(e => out.push(e));
      root.querySelectorAll('*').forEach(e => e.shadowRoot && all(e.shadowRoot, sel, out)); return out; };
    const rows = all(document, 'print-preview-settings-section').filter(e => e.getBoundingClientRect().height > 0);
    const select = all(document, 'select.md-select').find(e => e.getBoundingClientRect().height > 0);
    const buttons = all(document, 'print-preview-button-strip cr-button, cr-button.action-button, cr-button.cancel-button')
        .filter(e => e.getBoundingClientRect().height > 0);
    const strip = all(document, 'print-preview-button-strip')[0];
    const sw = strip ? strip.getBoundingClientRect().width : 0;
    const bw = buttons.reduce((n, b) => n + b.getBoundingClientRect().width, 0);
    return {rows: rows.length, rowRadius: rows[0] ? getComputedStyle(rows[0]).borderTopLeftRadius : '',
            selectRadius: select ? getComputedStyle(select).borderTopLeftRadius : '',
            buttonsFill: buttons.length >= 2 && sw > 0 && bw / sw > 0.75};
  })()`);
  pp.close();
  return v;
}

// --- Colours -------------------------------------------------------------------
const lum = c => { const v = x => { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * v(c[0]) + 0.7152 * v(c[1]) + 0.0722 * v(c[2]); };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
// colors.css writes #rrggbbaa.
const css = v => v && /^#[0-9a-f]{6}/i.test(v) ? rgb(v.slice(0, 7)) : null;

const VARS = ['--color-sys-primary', '--color-sys-base', '--color-sys-surface', '--color-sys-on-surface', '--google-blue-500',
  '--color-link-foreground-default', '--color-button-foreground',
  '--color-button-foreground-prominent', '--color-button-background-prominent',
  '--color-button-foreground-tonal', '--color-button-background-tonal',
  '--color-sys-on-tonal-container', '--color-sys-tonal-container'];
// What a reader meets, as [text, on]. Those on a pill -- the sidebar's
// selected-row colour -- are held to the sidebar's own selected row: the
// text on white laid 16% over the space (72% on a dark-text one), which on
// a mid blue is under 3:1 by design.
const PAIRS = [
  ['text', '--color-sys-on-surface', '--color-sys-surface'],
  ['text on a list', '--color-sys-on-surface', '--color-sys-base'],
  ['links', '--color-link-foreground-default', '--color-sys-base'],
  ['plain buttons', '--color-button-foreground', '--color-sys-base'],
  ['prominent buttons', '--color-button-foreground-prominent', '--color-button-background-prominent'],
  ['tonal buttons', '--color-button-foreground-tonal', '--color-button-background-tonal', 'pill'],
  ['a selected menu item', '--color-sys-on-tonal-container', '--color-sys-tonal-container', 'pill'],
];

// The commonest colour in the page's card, from the newest window dump.
// The commonest colour in a box of the newest window dump.
function boxColour(x0, y0, x1, y1) {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    let img; try { img = decodePng(fs.readFileSync(path.join(dumpDir, f))); } catch { continue; }
    if (img.width < 1000) continue;
    const counts = new Map();
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const k = hex(img.px(x, y)); counts.set(k, (counts.get(k) || 0) + 1);
    }
    return rgb([...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return null;
}
function cardColour() {
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  for (const {f} of files) {
    let img; try { img = decodePng(fs.readFileSync(path.join(dumpDir, f))); } catch { continue; }
    if (img.width < 1000) continue;
    const counts = new Map();
    // The card's lower right, away from the sidebar and the page's content.
    for (let y = img.height - 220; y < img.height - 40; y += 2) for (let x = img.width - 400; x < img.width - 60; x += 2) {
      const k = hex(img.px(x, y)); counts.set(k, (counts.get(k) || 0) + 1);
    }
    return rgb([...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return null;
}

const WHITE = [255, 255, 255], DARK = [0x0e, 0x16, 0x21];
// The space, its text, and the page's shade: the space 7% towards black.
const SPACES = [['blue', '#5b8def', WHITE], ['light yellow', '#f2d479', DARK], ['navy', '#1c314e', WHITE]];
const shade = c => c.map(v => Math.round(v * 0.93));
const over = (top, a, under) => under.map((v, i) => Math.round(top[i] * a + v * (1 - a)));
// Chromium's settings page isn't reachable from Loafer's windows any more
// (LOAF-215: loafer://settings opens Loafer's Settings window).
const PAGES = [['history', 'chrome://history'], ['bookmarks', 'chrome://bookmarks']];
let n = 0;
for (const [name, color, textColour] of SPACES) {
  const want = shade(rgb(color));
  console.log(`>> ${++n}. ${name} ${color}`);
  newProfile(color);
  await launch(`space-${n}`);
  const tab = await openTab(`http://127.0.0.1:${PAGE_PORT}/a`);
  await sleep(1500);
  for (const [page, url] of PAGES) {
    await tab.send('Page.navigate', {url});
    const got = await until(async () => {
      const v = await tab.eval(`(() => {
        if (!document.querySelector("link[href*='//theme/colors.css']")) return null;
        const s = getComputedStyle(document.documentElement), o = {};
        for (const k of ${JSON.stringify(VARS)}) o[k] = s.getPropertyValue(k).trim();
        return o['--color-sys-primary'] ? o : null; })()`);
      return v;
    }, 10000);
    check(!!got, `${page}: loads chrome://theme/colors.css`);
    if (!got) continue;
    const surface = css(got['--color-sys-surface']), text = css(got['--color-sys-on-surface']);
    check(surface && dist(surface, want) <= 3, `${page}: the page is the space's shade (${got['--color-sys-surface']}, want ${hex(want)})`);
    check(text && dist(text, textColour) <= 3, `${page}: its text is the space's (${got['--color-sys-on-surface']})`);
    const sidebarRow = contrast(textColour, over(WHITE, textColour === WHITE ? 0.16 : 0.72, rgb(color)));
    for (const [what, fg, bg, kind] of PAIRS) {
      const a = css(got[fg]), b = css(got[bg]);
      const k = a && b ? contrast(a, b) : 0;
      const min = kind === 'pill' ? Math.min(3, sidebarRow - 0.15) : 3;
      check(k >= min, `${page}: ${what} readable, ${k.toFixed(1)}:1, at least ${min.toFixed(1)} (${got[fg]} on ${got[bg]})`);
    }
    const blue = css(got['--google-blue-500']);
    check(blue && dist(blue, textColour) <= 3, `${page}: Google's blue fallback is the text colour (${got['--google-blue-500']})`);
    const dark = await tab.eval(`matchMedia('(prefers-color-scheme: dark)').matches`);
    const wantDark = textColour === WHITE;
    check(dark === wantDark, `${page}: in ${wantDark ? 'dark' : 'light'} mode, as its text is ${wantDark ? 'white' : 'dark'}`);
    if (page === 'history') {
      await sleep(2000);
      const card = cardColour();
      check(card && dist(card, want) <= 4, `${page}: the page's card in the window dump is that shade (${card ? hex(card) : 'no dump'})`);
    }
  }

  // The PDF viewer and print preview (LOAF-247), from the window dump: the
  // toolbar the page's shade, the side panel and the area around the paper
  // the lighter field, print preview's settings the page's shade.
  const field = over(WHITE, textColour === WHITE ? 0.08 : 0.34, want);
  await tab.send('Page.navigate', {url: `http://127.0.0.1:${PAGE_PORT}/doc.pdf`});
  await sleep(5000);
  let c = boxColour(400, 20, 540, 60);
  check(c && dist(c, want) <= 4, `the PDF viewer: its toolbar is the page's shade (${c ? hex(c) : 'no dump'}, want ${hex(want)})`);
  // LOAF-261: the thumbnails a rail of tinted glass -- the page lightened as
  // the sidebar's fields are, 72% opaque, over the page (blurred and a little
  // saturated by the backdrop, hence the margin) -- its left padding sampled,
  // away from the thumbnails.
  const glass = over(over(WHITE, textColour === WHITE ? 0.16 : 0.55, want), 0.72, want);
  c = boxColour(274, 300, 282, 700);
  check(c && dist(c, glass) <= 14, `the PDF viewer: its thumbnails are on a rail of tinted glass (${c ? hex(c) : 'no dump'}, want about ${hex(glass)})`);
  const layout = await pdfLayout();
  check(layout && layout.toggleInDock && layout.fixed && layout.nearBottom && layout.titleOnly,
        `the PDF viewer: the title, download, print and more at the top, the rest in a dock at the bottom (${JSON.stringify(layout)})`);
  check(layout && layout.railOpen && layout.pressed && layout.ring,
        `the PDF viewer: the rail open, its button pressed and the chosen page ringed, in the accent (${JSON.stringify(layout)})`);
  await tab.send('Page.navigate', {url: `http://127.0.0.1:${PAGE_PORT}/article`});
  await sleep(2000);
  tab.send('Runtime.evaluate', {expression: 'setTimeout(() => print(), 10)'});
  await sleep(5000);
  // Print preview is a window of its own: the space's colour itself, no
  // margin to stand out from.
  const ppField = over(WHITE, textColour === WHITE ? 0.08 : 0.34, rgb(color));
  c = boxColour(950, 340, 1200, 560);
  check(c && dist(c, rgb(color)) <= 4, `print preview: its settings are the space's colour (${c ? hex(c) : 'no dump'}, want ${color})`);
  c = boxColour(279, 300, 299, 600);
  check(c && dist(c, ppField) <= 4, `print preview: around the paper is the field (${c ? hex(c) : 'no dump'}, want ${hex(ppField)})`);
  // LOAF-255, the maintainer's 3A: one of Loafer's cards -- rounded, and the page
  // card's full height, 16 px in -- found in the window dump against the
  // scrim around it.
  const frame = dialogFrame();
  check(frame && frame.rounded, `print preview: its corners are rounded (${JSON.stringify(frame)})`);
  check(frame && frame.bottomGap >= 8 && frame.bottomGap <= 24 && frame.height > 700,
        `print preview: the page's full height, its bottom 16 px above the page's (${JSON.stringify(frame)})`);
  const look = await printLook();
  check(look && look.rows > 0 && look.rowRadius === '10px' && look.selectRadius === '14px' && look.buttonsFill,
        `print preview: settings as rows on cards, choices as pills, full-width buttons (${JSON.stringify(look)})`);
  for (const type of ['rawKeyDown', 'keyUp']) {
    await tab.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
  }
  await sleep(1000);
  tab.close();
  await quit();
}

// --- A PDF moved to another space follows it (LOAF-260) ------------------------
// The viewer is an extension page with no colour-change listener; the tab
// has it fetch colors.css again (WatchPageColors). Moved from blue Home to
// light yellow Work, and shown there, its toolbar is Work's shade.
console.log(`>> ${++n}. a PDF moved from blue to light yellow`);
{
  newProfile('#5b8def', [{id: 2, name: 'Work', emoji: '', color: '#f2d479', text: 'auto', folders: [], pins: []}]);
  await launch('move');
  const tab = await openTab(`http://127.0.0.1:${PAGE_PORT}/doc.pdf`);
  await sleep(5000);
  let c = boxColour(400, 20, 540, 60);
  const blue = shade(rgb('#5b8def')), yellow = shade(rgb('#f2d479'));
  check(c && dist(c, blue) <= 4, `the PDF in Home: its toolbar is Home's shade (${c ? hex(c) : 'no dump'}, want ${hex(blue)})`);
  // No Save to Google Drive (LOAF-259): kPdfSaveToDrive off, its controls
  // never built; Download and Print still there. In the viewer's own frame.
  const extT = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => (t.url || '').startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'));
  if (extT) {
    const ext = cdp(extT.webSocketDebuggerUrl);
    await ext.ready;
    const bar = await ext.eval(`(() => { const r = document.querySelector('pdf-viewer')?.shadowRoot?.querySelector('viewer-toolbar')?.shadowRoot;
        return r ? {drive: !!r.querySelector('viewer-save-to-drive-controls'), download: !!r.querySelector('#downloads'), print: !!r.querySelector('#print')} : null; })()`);
    check(bar && !bar.drive && bar.download && bar.print,
          `the PDF viewer has no Save to Google Drive, and Download and Print are there (${JSON.stringify(bar)})`);
    ext.close();
  } else {
    check(false, 'the PDF viewer\'s frame is listed, to look at its toolbar');
  }
  const sbT = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
  const sb = cdp(sbT.webSocketDebuggerUrl);
  await sb.ready;
  const row = await sb.eval(`(() => { const r = [...document.querySelectorAll('.today-list .tab')].find(e => /doc\\.pdf/.test(e.textContent))?.getBoundingClientRect();
      return r ? {x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2)} : null; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await sb.send('Input.dispatchMouseEvent', {type, x: row?.x || 0, y: row?.y || 0, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1});
  }
  await sleep(400);
  const moved = await sb.eval(`(() => { const b = [...document.querySelectorAll('.ctx .ctx-item')].find(b => b.textContent.trim().endsWith('Work')); b?.click(); return !!b; })()`);
  await sleep(1200);
  check(row && moved, "moved to Work from its menu (Move to space)");
  // Shown in Work.
  for (const type of ['rawKeyDown', 'keyUp']) {
    await tab.send('Input.dispatchKeyEvent', {type, modifiers: 1 | 2, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39});
  }
  const where = await until(async () => (await sb.eval(`document.querySelector('.today-list .tab.active')?.textContent || ''`)).includes('doc.pdf') ? 1 : null, 5000);
  check(!!where, 'and shown there');
  c = await until(async () => { const v = boxColour(400, 20, 540, 60); return v && dist(v, yellow) <= 4 ? v : null; }, 6000) || boxColour(400, 20, 540, 60);
  check(c && dist(c, yellow) <= 4, `the PDF in Work: its toolbar follows, Work's shade (${c ? hex(c) : 'no dump'}, want ${hex(yellow)})`);
  sb.close();
  tab.close();
  await quit();
}

// --- A gradient space (LOAF-262, the maintainer's 2A)
// -------------------------------------- The page paints the window's two
// colours, 7% darker, at 165 degrees: its own shade transparent, the gradient
// on the document, menus and dialogs solid. Green to purple; the page's top is
// green, its bottom purple.
console.log(`>> ${++n}. a gradient space, green to purple`);
{
  const from = '#36e07c', to = '#8a5bb0';
  newProfile(from);
  const prefsFile = path.join(profile, 'Default', 'Preferences');
  const prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
  prefs.loafer.spaces.spaces[0].color2 = to;
  fs.writeFileSync(prefsFile, JSON.stringify(prefs));
  await launch('gradient');
  const tab = await openTab('chrome://history');
  const top = shade(rgb(from)), bottom = shade(rgb(to));
  const got = await until(async () => tab.eval(`(() => {
      if (!document.querySelector("link[href*='//theme/colors.css']")) return null;
      const s = getComputedStyle(document.documentElement);
      const v = k => s.getPropertyValue(k).trim();
      return v('--loafer-page-gradient') ? {surface: v('--color-sys-surface'), gradient: v('--loafer-page-gradient'),
          image: s.backgroundImage, dialog: v('--color-webui-dialog-background'), menu: v('--color-menu-background'),
          text: v('--color-sys-on-surface'), field: v('--color-sys-base')} : null; })()`), 10000);
  check(!!got, 'history: colors.css gives the page a gradient');
  if (got) {
    const ends = (got.gradient.match(/#[0-9a-f]{6}/gi) || []).map(rgb);
    check(/^linear-gradient\(165deg,/.test(got.gradient) && ends.length === 2 && dist(ends[0], top) <= 2 && dist(ends[1], bottom) <= 2,
          `history: the gradient runs from the space's two ends, 7% darker (${got.gradient}, want ${hex(top)} to ${hex(bottom)})`);
    check(/linear-gradient/.test(got.image), `history: the document paints it (${got.image.slice(0, 60)})`);
    check(/^#[0-9a-f]{6}00$/i.test(got.surface), `history: the page's own shade is transparent (${got.surface})`);
    check(/^#[0-9a-f]{6}([0-9a-e][0-9a-f]|f[0-9a-e])$/i.test(got.field), `history: its fields are see-through overlays (${got.field})`);
    check(/^#[0-9a-f]{6}ff$/i.test(got.dialog) && /^#[0-9a-f]{6}ff$/i.test(got.menu),
          `history: dialogs and menus stay solid (${got.dialog}, ${got.menu})`);
    const t = css(got.text);
    const k = t ? Math.min(contrast(t, top), contrast(t, bottom)) : 0;
    check(k >= 3, `history: its text reads at both ends, ${k.toFixed(1)}:1 at worst`);
  }
  await sleep(2500);
  // From the window dump: the page's top right is near the green end, its
  // bottom right near the purple one.
  const hi = await until(() => boxColour(1226, 70, 1254, 110)), lo = await until(() => boxColour(1226, 740, 1254, 780));
  check(hi && lo && dist(hi, top) < dist(hi, bottom) && dist(lo, bottom) < dist(lo, top) && dist(hi, lo) > 60,
        `history: in the window, the page's top is green and its bottom purple (${hi ? hex(hi) : '?'} to ${lo ? hex(lo) : '?'})`);
  // The PDF viewer on it (LOAF-261): the rail's glass is the gradient's slice
  // where it sits, green at its top, purple at its bottom.
  await tab.send('Page.navigate', {url: `http://127.0.0.1:${PAGE_PORT}/doc.pdf`});
  await sleep(5000);
  const rTop = await until(() => boxColour(274, 100, 282, 140)), rLow = await until(() => boxColour(274, 720, 282, 760));
  check(rTop && rLow && dist(rTop, rLow) > 40 && rTop[1] > rLow[1] && rLow[2] > rTop[2],
        `the PDF viewer: its rail runs green to purple with the gradient (${rTop ? hex(rTop) : '?'} to ${rLow ? hex(rLow) : '?'})`);
  // Two pages, zoomed out so the gap between them shows: no dark bar there
  // (the separator, filled with transparent black into a bitmap without
  // alpha, came out opaque black), nor beside the pages.
  await tab.send('Page.navigate', {url: `http://127.0.0.1:${PAGE_PORT}/doc2.pdf`});
  await sleep(5000);
  const extT = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => (t.url || '').startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'));
  if (extT) {
    const ext = cdp(extT.webSocketDebuggerUrl);
    await ext.ready;
    await ext.eval(`(() => { const b = document.querySelector('pdf-viewer').shadowRoot.querySelector('viewer-toolbar')
        .shadowRoot.querySelector('#zoom-controls cr-icon-button'); for (let i = 0; i < 7; i++) b.click(); return 1; })()`);
    ext.close();
  }
  await sleep(2500);
  // The well beside the pages, the plugin's own, is see-through there
  // (paint_manager.cc clears instead of filling white): the gradient shows,
  // green high up, purple low down, not one midpoint shade. Read here,
  // zoomed out, right of the pages: from 157 the viewer opens one page wider,
  // and the spot left of it the check once read was the page itself.
  const wTop = await until(() => boxColour(1100, 120, 1120, 160)), wLow = await until(() => boxColour(1100, 700, 1120, 740));
  check(wTop && wLow && dist(wTop, wLow) > 40 && wTop[1] > wLow[1] && wLow[2] > wTop[2],
        `the PDF viewer: beside the pages the gradient shows, not one shade (${wTop ? hex(wTop) : '?'} to ${wLow ? hex(wLow) : '?'})`);
  const files = fs.readdirSync(dumpDir).filter(f => f.endsWith('.png'))
      .map(f => ({f, t: fs.statSync(path.join(dumpDir, f)).mtimeMs})).sort((a, b) => b.t - a.t);
  let dark = null, img = null;
  for (const {f} of files) { try { img = decodePng(fs.readFileSync(path.join(dumpDir, f))); if (img.width >= 1000) break; } catch {} }
  // The first page's middle column (its text is at its top left): down it,
  // white page, the gap, white page -- the gap must not be dark.
  let col = 0, gap = 0;
  if (img) {
    let l = -1, r = -1;
    for (let x = 420; x < img.width - 20; x++) {
      const white = Math.min(...img.px(x, 400)) > 245;
      if (white && l < 0) l = x;
      if (white) r = x;
    }
    col = l >= 0 ? Math.round((l + r) / 2) : 0;
  }
  // Down to the last page's bottom, no further: from 158 the viewer's dock
  // sits under the pages' middle, and its dark icons read as a bar.
  let end = 0;
  for (let y = 80; col && y < img.height - 30; y++) if (Math.min(...img.px(col, y)) > 245) end = y;
  for (let y = 80; col && y <= end && !dark; y++) {
    const p = img.px(col, y);
    if (Math.max(...p) < 50) dark = {x: col, y, c: hex(p)};
    else if (Math.min(...p) < 235) gap++;
  }
  check(img && !dark && gap > 0, `the PDF viewer, two pages zoomed out: no dark bar between them (${dark ? JSON.stringify(dark) : 'none'}, column ${col}, ${gap} rows off the page)`);
  tab.close();
  await quit();
}

if (!failures) fs.rmSync(TMP, {recursive: true, force: true});
else console.log(`  (logs kept in ${TMP})`);
console.log(failures ? `\n${failures} webui-colour check(s) failed` : '\nall webui-colour checks passed');
process.exit(failures ? 1 : 0);
