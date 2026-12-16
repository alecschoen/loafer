#!/usr/bin/env node
// A launch after a crash (LOAF-89). It used to be a crash loop: the next
// launch offered "Restore pages?", anchored to the app menu button, which with
// the toolbar hidden is in no window, and CHECKed -- before that launch could
// ever exit cleanly. Now a crash reopens the last session as an ordinary
// launch does, unless the last automatic reopen itself crashed within a
// minute; then Chrome's way (no restore, and ask) stands, with the popup
// anchored where it can be.
//
// verify-sidebar.sh runs the phases against one profile, crashing the browser
// for real (kill -9) in between:
//   node scripts/verify-crash-restart.mjs <port> open <profile> <origin> <tag>...
//     open a tab on <origin>/json/version?<tag> for each tag, and let the
//     session be written
//   node scripts/verify-crash-restart.mjs <port> expect <profile> <what> <flag> <ui-port> <tag>...
//     <what> is "reopened" (the tags' tabs are back, and nothing asks) or
//     "fresh" (none of them is, and "Restore pages?" is up -- read over UI
//     DevTools at <ui-port>); <flag> is what Local State's crash-reopen flag
//     must read
//   node scripts/verify-crash-restart.mjs <port> carryon <profile> <ui-port>
//     a post-crash launch whose "Restore pages?" is left unanswered: the
//     window under it is the empty window, no new tab page (LOAF-480)
//   node scripts/verify-crash-restart.mjs <port> nonewtab
//     no tab is the new tab page: the post-crash launch's tab wasn't saved
//   node scripts/verify-crash-restart.mjs <port> quit
//     quit the way a user does
import fs from 'node:fs';

const [port, phase, ...rest] = process.argv.slice(2);
if (!port || !phase) { console.error('usage: see the header'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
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
  return {ready, send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params})); })};
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return false;
}
const pages = async () => (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === 'page');
// The empty window's hidden placeholder (LOAF-65), never listed or saved.
const placeholder = u => u.startsWith('about:blank#loafer-start');
const browser = async () => {
  const b = cdp((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
  await b.ready;
  return b;
};

// Chrome marks a running session "Crashed" in the profile's Preferences and
// clears it on a clean exit; the file is written lazily, so a kill in the
// first seconds would look like no crash at all. Wait for the mark on disk
// before the caller kills the browser.
async function crashable(profile) {
  const marked = await until(() => {
    const prefs = JSON.parse(fs.readFileSync(`${profile}/Default/Preferences`, 'utf8'));
    return prefs?.profile?.exit_type === 'Crashed';
  }, 30000);
  if (!marked) {
    console.log('  FAIL the running session never got marked as running (exit_type) on disk');
    process.exit(1);
  }
}

// "Restore pages?", over UI DevTools: Chrome builds it as a dialog model
// bubble, a window of its own; its one text button is Restore. Returns the
// button's node, or null when the dialog is not up.
async function restoreDialog(uiPort) {
  const ws = new WebSocket(`ws://127.0.0.1:${uiPort}/0`);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0;
  const send = (method, params) => new Promise(res => {
    const i = ++id;
    const on = e => { const d = JSON.parse(e.data); if (d.id === i) { ws.removeEventListener('message', on); res(d.result); } };
    ws.addEventListener('message', on);
    ws.send(JSON.stringify({id: i, method, params}));
  });
  const doc = (await send('DOM.getDocument', {depth: -1})).root;
  const attr = (n, k) => { const a = n.attributes || []; const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  let dialog = null, button = null;
  const walk = (n, inDialog) => {
    const here = inDialog || (n.nodeName === 'Window' && attr(n, 'name') === 'BubbleDialogModelHostContentsView');
    if (here && !inDialog) dialog = n;
    if (here && attr(n, 'class') === 'MdTextButton') button = n;
    (n.children || []).forEach(c => walk(c, here));
  };
  walk(doc, false);
  const bounds = dialog ? (await send('DOM.getNodeBoundsInScreen', {nodeId: dialog.nodeId}))?.boundsInScreen : null;
  return {up: !!dialog, button: button?.nodeId ?? null, bounds, send, close: () => ws.close()};
}

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

if (phase === 'open') {
  const [profile, origin, ...tags] = rest;
  const b = await browser();
  for (const tag of tags) {
    await b.send('Target.createTarget', {url: `${origin}/json/version?${tag}`});
  }
  const open = await until(async () => {
    const urls = (await pages()).map(t => t.url);
    return tags.every(tag => urls.some(u => u.endsWith(`?${tag}`)));
  });
  check(!!open, `set up: tabs ${tags.join(', ')} are open`);
  // The session service writes on a timer; give it time before the crash.
  await sleep(4000);
  await crashable(profile);
} else if (phase === 'expect') {
  const [profile, what, flag, uiPort, ...tags] = rest;
  // Give the launch time to restore, or to crash.
  await sleep(4000);
  const alive = await fetch(`${base}/json/version`).then(r => r.ok).catch(() => false);
  check(alive, `the browser started and is still running after a crash (${alive ? 'answering' : 'gone'})`);
  if (!alive) process.exit(1);
  const urls = (await pages()).map(t => t.url);
  const back = tags.filter(tag => urls.some(u => u.endsWith(`?${tag}`)));
  const dialog = await restoreDialog(uiPort).catch(() => null);
  const asked = dialog ? dialog.up : null;
  if (what === 'reopened') {
    check(back.length === tags.length && asked === false,
          `it reopened the tabs it had, without asking (${back.join(', ') || 'none'} of ${tags.join(', ')}; "Restore pages?" ${asked ? 'up' : 'not up'})`);
  } else {
    check(back.length === 0,
          `a crash soon after an automatic reopen does not reopen again (${back.join(', ') || 'none'} back; tabs ${JSON.stringify(urls)})`);
    check(asked === true, `it asks with "Restore pages?" instead, and that no longer crashes it (${asked === null ? 'UI DevTools unreachable' : asked ? 'up' : 'not up'})`);
    // LOAF-480: the window under it is the empty window. It was the new tab
    // page, rewritten to a blank tab listed as "loafer://newtab".
    check(urls.length > 0 && urls.every(placeholder),
          `the window under it is the empty window, not the new tab page (${JSON.stringify(urls)})`);
    // Where the app menu button would have held it: the window's top right
    // (the launch is 1600x1000). Hung from the page area, it went off the
    // window's bottom.
    const b = dialog?.bounds;
    check(!!b && b.y < 250 && b.x + b.width > 1200 && b.y + b.height < 1000,
          `it sits at the window's top right, inside the window (${JSON.stringify(b)})`);
    // Answer it as a user would: Restore brings the tabs back.
    if (dialog?.button) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await dialog.send('DOM.dispatchMouseEvent', {nodeId: dialog.button, event: {type, x: 20, y: 18, button: 'left', wheelDirection: 'none'}});
      }
      const restored = await until(async () => {
        const now = (await pages()).map(t => t.url);
        return tags.every(tag => now.some(u => u.endsWith(`?${tag}`)));
      }, 10000);
      const after = (await pages()).map(t => t.url);
      check(!!restored, `and its Restore brings the tabs back (${JSON.stringify(after)})`);
      // ...in place of the placeholder, as it replaced the new tab page.
      check(after.every(u => tags.some(tag => u.endsWith(`?${tag}`))),
            `and nothing else is left beside them (${JSON.stringify(after)})`);
    }
  }
  dialog?.close();
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(`${profile}/Local State`, 'utf8'))?.loafer?.shell?.crash_reopen_pending ?? false;
  } catch {}
  check(String(state) === flag,
        `the crash-reopen flag reads ${flag} (${state}): ${flag === 'true' ? 'watching this reopen for a crash' : 'nothing to watch'}`);
  await crashable(profile);
} else if (phase === 'carryon') {
  const [profile, uiPort] = rest;
  await sleep(4000);
  const urls = (await pages()).map(t => t.url);
  const dialog = await restoreDialog(uiPort).catch(() => null);
  check(dialog?.up === true, `a post-crash launch asks with "Restore pages?" (${dialog ? (dialog.up ? 'up' : 'not up') : 'UI DevTools unreachable'})`);
  dialog?.close();
  check(urls.length > 0 && urls.every(placeholder),
        `left unanswered, the window under it is the empty window, not the new tab page (${JSON.stringify(urls)})`);
  // Let the session be written before the caller quits.
  await sleep(4000);
} else if (phase === 'nonewtab') {
  await sleep(4000);
  const urls = (await pages()).map(t => t.url);
  check(!urls.some(u => u.startsWith('chrome://newtab')),
        `the next launch has no new tab page tab, so none was saved (${JSON.stringify(urls)})`);
} else if (phase === 'quit') {
  const b = await browser();
  await b.send('Browser.close');
}
process.exit(failures ? 1 : 0);
