#!/usr/bin/env node
// Platforms: linux win
// Folders moved from Today to the pinned area (LOAF-82). A profile saved
// before then has folders that held tabs; on load they are dissolved, as
// the maintainer chose -- no folder anywhere -- and the pins stay, in the
// pinned area's top level, in their order.
//
//   node scripts/verify-folder-migration.mjs <devtools-port>
// Run against a profile seeded with an old-style folder (verify-sidebar.sh).
const [port] = process.argv.slice(2);
if (!port) { console.error('usage: verify-folder-migration.mjs <port>'); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

let sidebar = null;
for (let i = 0; i < 40 && !sidebar; i++) {
  sidebar = (await (await fetch(`${base}/json/list`)).json()).find(t => (t.url || '').startsWith('chrome://loafer-sidebar'));
  if (!sidebar) await sleep(300);
}
if (!sidebar) { check(false, 'sidebar present'); process.exit(1); }
const ws = new WebSocket(sidebar.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0;
const ev = expression => new Promise(res => {
  const i = ++id;
  const on = m => { const d = JSON.parse(m.data); if (d.id === i) { ws.removeEventListener('message', on); res(d.result?.result?.value); } };
  ws.addEventListener('message', on);
  // No reply in 60 s: give up rather than wait forever (LOAF-169).
  setTimeout(() => { ws.removeEventListener('message', on); res(undefined); }, 60000);
  ws.send(JSON.stringify({id: i, method: 'Runtime.evaluate', params: {expression, returnByValue: true}}));
});
await sleep(2500);

const t = await ev(`({
  folders: document.querySelectorAll('.folder').length,
  pins: [...document.querySelectorAll('.pinned-list .pin-slot')].map(p => ({title: p.querySelector('.t').textContent, parent: p.dataset.parent, pos: p.dataset.pos})),
})`);
check(t.folders === 0, `an old Today folder is dissolved: no folder anywhere (${t.folders})`);
check(JSON.stringify(t.pins.map(p => [p.title, p.parent, p.pos])) === '[["First","0","0"],["Second","0","1"]]',
      `the pins stay, at the top level, in their order (${JSON.stringify(t.pins)})`);
process.exit(failures ? 1 : 0);
