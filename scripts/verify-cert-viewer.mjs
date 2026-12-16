#!/usr/bin/env node
// Platforms: linux win
// The certificate viewer in Loafer's look (LOAF-141), opened from the
// site-controls panel's connection row: the window's space colours -- the
// dialog's window takes them, LOAF-131 -- with readable text, the tabs as
// pills, the Details tab's trees on cards of the space's lighter shade, and
// the certificate's own fields still there.
//
//   node scripts/verify-cert-viewer.mjs <devtools-port> <https-port>
// Run by verify-sidebar.sh with --ignore-certificate-errors and a dark
// seeded space (#1e2b4a). It serves an https page itself, on a throwaway
// self-signed certificate made with openssl.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';

const [port, httpsPort] = process.argv.slice(2);
if (!port || !httpsPort) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const SPACE = [0x1e, 0x2b, 0x4a];
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true}))?.result?.result?.value;
  return c;
}
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return false;
}
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
const rgbOf = css => (css.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const luminance = ([r, g, b]) => {
  const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => { const la = luminance(a), lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

// A page on https, on a certificate of its own.
const dir = fs.mkdtempSync(`${os.tmpdir()}/loafer-cert-`);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/key.pem`,
    '-out', `${dir}/cert.pem`, '-days', '2', '-subj', '/CN=loafer.test/O=Loafer Test/OU=Verify',
    '-addext', 'subjectAltName=IP:127.0.0.1'], {stdio: 'ignore'});
const server = https.createServer({key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`)},
    (req, res) => { res.writeHead(200, {'content-type': 'text/html'}); res.end('<title>Secure test</title><h1>Secure test</h1>'); })
    .listen(Number(httpsPort), '127.0.0.1');
const done = code => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); process.exit(code); };

const targets = async () => (await (await fetch(`${base}/json/list`)).json());
const br = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await br.ready;
await br.send('Target.createTarget', {url: `https://127.0.0.1:${httpsPort}/`});
const sbT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar')));
await until(async () => (await targets()).some(t => (t.url || '').startsWith(`https://127.0.0.1:${httpsPort}`)));
await sleep(1500);
const sb = cdp(sbT.webSocketDebuggerUrl); await sb.ready;
await sb.eval(`document.getElementById('site-controls').click(), 1`);
const scT = await until(async () => (await targets()).find(t => (t.url || '').includes('loafer-sitecontrols')));
if (!scT) { check(false, 'the site-controls panel opens'); done(1); }
const sc = cdp(scT.webSocketDebuggerUrl); await sc.ready;
// The panel fills in its page info as it comes: the row takes a click once
// it's about this page's secure connection.
await until(() => sc.eval(`(() => { const b = document.querySelector('#conn');
    return !!b && !b.disabled && /connection/i.test(b.textContent); })()`));
await sleep(500);
await sc.eval(`document.querySelector('#conn').click(), 1`);
const vT = await until(async () => (await targets()).find(t => (t.url || '').startsWith('chrome://view-cert')));
check(!!vT, `the connection row opens the certificate viewer (${await sc.eval("document.querySelector('#conn')?.textContent.trim().slice(0, 50)")})`);
if (!vT) done(1);
const v = cdp(vT.webSocketDebuggerUrl); await v.ready;
await until(() => v.eval(`document.querySelector('#issued-cn')?.textContent === 'loafer.test'`));

const look = await v.eval(`(() => {
  const cs = e => getComputedStyle(e);
  const tab = document.querySelector('#general-tab');
  return {bg: cs(document.body).backgroundColor, text: cs(document.querySelector('#issued-cn')).color,
          dim: cs(document.querySelector('#general .attribute')).color,
          tab: {bg: cs(tab).backgroundColor, radius: cs(tab).borderTopLeftRadius, bottom: cs(tab).borderBottomWidth},
          cn: document.querySelector('#issued-cn').textContent, sha: document.querySelector('#sha256').textContent};
})()`);
check(JSON.stringify(rgbOf(look.bg)) === JSON.stringify(SPACE), `the page is the space's colour (${look.bg})`);
check(contrast(rgbOf(look.text), rgbOf(look.bg)) >= 4.5, `its values read on it (${look.text}, ${contrast(rgbOf(look.text), rgbOf(look.bg)).toFixed(1)}:1)`);
check(contrast(rgbOf(look.dim), rgbOf(look.bg)) >= 3, `and its labels (${look.dim})`);
check(look.tab.radius === '8px' && look.tab.bottom === '0px' && !/, 0\)$/.test(look.tab.bg),
      `the selected tab is a pill, not an underlined tab (${JSON.stringify(look.tab)})`);
check(look.cn === 'loafer.test' && /^[0-9a-f]{64}$/.test(look.sha.replace(/\s/g, '')),
      `and the certificate's fields are there (${look.cn}, ${look.sha.slice(0, 16)}…)`);

await v.eval(`document.getElementById('details-tab').click(), 1`);
await sleep(500);
// A color-mix() computes to color(srgb ...): painted and read back as rgb.
const details = await v.eval(`(() => {
  const box = document.querySelector('#cert-fields');
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.fillStyle = getComputedStyle(box).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return {shown: !!box && box.getBoundingClientRect().height > 0, bg: 'rgb(' + r + ', ' + g + ', ' + b + ')',
          radius: getComputedStyle(box).borderTopLeftRadius,
          items: (box.shadowRoot || box).querySelectorAll('cr-tree-item').length + box.querySelectorAll('cr-tree-item').length};
})()`);
// The empty window's shade of the space, lifted on a dark space until the
// tree's black rows read on it.
check(details.shown && contrast(rgbOf(details.bg), [0, 0, 0]) >= 7 && details.radius === '10px' &&
      JSON.stringify(rgbOf(details.bg)) !== JSON.stringify(SPACE),
      `Details: the fields' tree on a rounded card of the space's lighter shade, where its black rows read (${details.bg}, ${contrast(rgbOf(details.bg), [0, 0, 0]).toFixed(1)}:1, ${details.radius})`);
check(details.items > 0, `with the certificate's fields in it (${details.items} rows)`);
done(failures ? 1 : 0);
