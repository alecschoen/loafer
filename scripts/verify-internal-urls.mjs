#!/usr/bin/env node
// Verify the SYMPTOM, not the patch: drive a fresh Loafer profile over the
// DevTools protocol, type into the omnibox debug page (chrome://omnibox) and
// check every suggestion for a bare scheme input is loafer://, none chrome://.
// Also opens Settings the way the menu does and checks the History database
// afterwards (internal pages must not be recorded under either scheme), that
// Settings > About shows Loafer's version, and that Settings > Autofill links to
// no Google service (LOAF-266). It runs with LoaferShell off, so without
// Loafer's sidebar: there Chromium's settings page still opens, as LOAF-215
// sends loafer://settings to Loafer's Settings window only from a window with
// the sidebar. --headless=new alone now builds the sidebar, and the settings
// tab this test waits on was closed under it.
//
//   node scripts/verify-internal-urls.mjs <devtools-port> <profile-dir>
//
// Needs node >= 22 (global WebSocket). Exit code 0 = all checks passed.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const [port, profile] = process.argv.slice(2);
if (!port || !profile) {
  console.error('usage: verify-internal-urls.mjs <port> <profile-dir>');
  process.exit(2);
}
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function openTab(url) {
  // The URL goes after '?' verbatim: DevTools does not decode it, so an
  // encoded chrome%3A%2F%2F... would be navigated to literally.
  const r = await fetch(`${base}/json/new?${url}`, {method: 'PUT'});
  return r.json();
}

// Wait until an expression evaluates truthy (page ready), up to `ms`.
async function waitFor(c, expression, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if (await evaluate(c, expression)) return true;
    } catch {}
    await sleep(250);
  }
  const where = await evaluate(c, 'location.href + " | " + document.title').catch(() => '?');
  throw new Error(`timed out waiting for ${expression} at ${where}`);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  const ready = new Promise(r => ws.addEventListener('open', r));
  return {
    ready,
    send: (method, params = {}) => new Promise(res => {
      const i = ++id;
      pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000);
      ws.send(JSON.stringify({id: i, method, params}));
    }),
    close: () => ws.close(),
  };
}

async function evaluate(c, expression) {
  const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}

// Every piece of USER-VISIBLE match text in the page, including nested shadow
// roots. The debug page also prints each match's raw destination_url as a link
// whose text equals its href; that is the internal chrome:// identity by
// design (docs/internal-urls.md), not something the omnibox shows, so skip it.
const DEEP_TEXT = `
  (function() {
    const out = [];
    const walk = n => {
      if (n.shadowRoot) walk(n.shadowRoot);
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out.push(c.textContent);
        else if (c.tagName === 'A' && c.getAttribute('href') === c.textContent) continue;
        else walk(c);
      }
    };
    walk(document);
    return out.join('\\n');
  })()`;

async function omniboxSuggestions(input) {
  const tab = await openTab('chrome://omnibox/');
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  // The custom element exists before its shadow DOM is populated; wait for
  // the actual input, or the first run passes and the second races.
  await waitFor(c, `(() => { const h = document.getElementById('omnibox-input');
      return !!h && !!(h.shadowRoot || h).querySelector('#input-text'); })()`);
  await evaluate(c, `
    (function() {
      const host = document.getElementById('omnibox-input');
      const root = host.shadowRoot || host;
      const el = root.querySelector('#input-text');
      el.value = ${JSON.stringify(input)};
      el.dispatchEvent(new Event('input', {bubbles: true}));
      return true;
    })()`);
  // Read the page's own model instead of scraping cells: responsesHistory is
  // [query][response], each response {combinedResults: [{providerName, type,
  // fillIntoEdit, destinationUrl, ...}], done}. Providers finish
  // asynchronously; take the last response once it reports done (max 8s).
  const RESP = `(() => { const o = document.getElementById('omnibox-output');
      const q = o && o.responsesHistory && o.responsesHistory[o.responsesHistory.length - 1];
      const r = q && q[q.length - 1];
      return r ? JSON.stringify({done: r.done, matches: r.combinedResults.map(m =>
        ({provider: m.providerName, type: m.type, fill: m.fillIntoEdit, dest: m.destinationUrl}))}) : null; })()`;
  let resp = null;
  for (let i = 0; i < 32; i++) {
    await sleep(250);
    const j = await evaluate(c, RESP);
    if (j) { resp = JSON.parse(j); if (resp.done) break; }
  }
  c.close();
  if (!resp) throw new Error(`no omnibox response for ${JSON.stringify(input)}`);
  if (process.env.DEBUG_TEXT) {
    console.log(`----- ${JSON.stringify(input)} done=${resp.done}`);
    for (const m of resp.matches) console.log(`   ${m.provider.padEnd(11)} ${m.type.padEnd(22)} fill=${m.fill}  dest=${m.dest}`);
  }
  // fill_into_edit is the text the omnibox shows when a suggestion is
  // selected; dest is the internal identity and may legitimately be chrome://.
  return resp.matches.map(m => m.fill).filter(f => /:\/\//.test(f));
}

let failures = 0;
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
};

// 1. Suggestions for the bare scheme: all loafer://, no chrome://.
const INPUTS = process.env.INPUTS ? process.env.INPUTS.split(',') : ['loafer', 'loafer://', 'loafer://se'];
for (const input of INPUTS) {
  const urls = await omniboxSuggestions(input);
  const chrome = urls.filter(u => u.startsWith('chrome://'));
  const loafer = urls.filter(u => u.startsWith('loafer://'));
  check(loafer.length > 0, `"${input}": ${loafer.length} loafer:// suggestion(s) ${JSON.stringify(loafer.slice(0, 6))}`);
  check(chrome.length === 0, `"${input}": no chrome:// suggestions ${chrome.length ? JSON.stringify(chrome) : ''}`);
}

// 2. Open Settings the way the menu does (a chrome:// request), then check
//    the History database: internal pages are never recorded, either scheme.
{
  const tab = await openTab('chrome://settings/');
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await waitFor(c, `document.readyState === 'complete' && location.href.startsWith('chrome://settings')`);
  const title = await evaluate(c, 'document.title');
  check(/Loafer|Settings/.test(title), `settings page loaded via chrome:// request (title "${title}")`);
  c.close();
}
await sleep(1500);
{
  // Flush: History is written asynchronously; a copy avoids the lock.
  let rows = '';
  try {
    rows = execFileSync('sqlite3', ['-readonly', `file:${profile}/Default/History?immutable=1`,
      'select url from urls;'], {encoding: 'utf8'});
  } catch (e) {
    rows = `(sqlite error: ${e.message})`;
  }
  const internal = rows.split('\n').filter(u => /^(chrome|loafer):\/\//.test(u));
  check(internal.length === 0, `History has no internal-page rows ${internal.length ? JSON.stringify(internal) : ''}`);
}

// 3. Settings > About shows Loafer's own version first (LOAF-170):
//    "Loafer 0.MINOR.BUILD (commit) · Chromium 154.x" while VERSION holds
//    MAJOR.MINOR, and since LOAF-418's first Release, when it holds the last
//    Release's MAJOR.MINOR.PATCH, "Loafer 1.0.1 (commit)" for that Release and
//    "Loafer 1.0.1+47 (commit)" for a build after it (scripts/version.sh). The
//    build count and commit are the build's own, so their form is what is
//    checked.
{
  const minor = readFileSync('VERSION', 'utf8').trim();
  const tab = await openTab('chrome://settings/help');
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await waitFor(c, `document.readyState === 'complete'`);
  let line = null;
  for (let i = 0; i < 40 && !line; i++) {
    line = await evaluate(c, `(() => {
      const walk = root => {
        for (const e of root.querySelectorAll('*')) {
          const t = e.children.length ? '' : e.textContent.trim();
          if (/^Loafer \\d/.test(t)) return t;
          const f = e.shadowRoot && walk(e.shadowRoot);
          if (f) return f;
        }
        return null;
      };
      return walk(document);
    })()`).catch(() => null);
    if (!line) await sleep(250);
  }
  const ver = minor.split('.').join('\\.');
  const count = minor.split('.').length === 3 ? '(\\+\\d+)?' : '\\.\\d+';
  const shape = new RegExp(`^Loafer ${ver}${count} \\([0-9a-f]{7}\\+?\\) \u00b7 Chromium \\d+\\.\\d+\\.\\d+\\.\\d+( \\(Dev build\\))?$`);
  check(!!line && shape.test(line), `Settings > About shows Loafer's version (${line})`);
  c.close();
}

// 4. Chromium's Autofill page links to no Google service (LOAF-266): its
//    "Related services" card keeps the local Password Manager and nothing
//    else -- no Google Wallet, no Google Account.
{
  const tab = await openTab('chrome://settings/autofill');
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await waitFor(c, `document.readyState === 'complete'`);
  let found = null;
  for (let i = 0; i < 40 && !found?.passwords; i++) {
    found = await evaluate(c, `(() => {
      const all = [];
      const walk = root => {
        for (const e of root.querySelectorAll('*')) {
          all.push(e);
          if (e.shadowRoot) walk(e.shadowRoot);
        }
      };
      walk(document);
      const has = id => all.some(e => e.id === id);
      return {
        passwords: has('passwordManagerButton'),
        wallet: has('googleWalletButton'),
        account: has('googleAccountButton'),
        links: all.map(e => e.getAttribute('href') || '')
            .filter(h => /wallet\\.google\\.com|myaccount\\.google\\.com/.test(h)),
      };
    })()`).catch(() => null);
    if (!found?.passwords) await sleep(250);
  }
  check(!!found?.passwords, 'Settings > Autofill keeps the Password Manager row');
  check(found && !found.wallet && !found.account,
        `Settings > Autofill has no Google Wallet or Google Account row (${JSON.stringify(found && {wallet: found.wallet, account: found.account})})`);
  check(found && found.links.length === 0,
        `Settings > Autofill links to no Google Wallet or Account page ${found?.links.length ? JSON.stringify(found.links) : ''}`);
  c.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
