#!/usr/bin/env node
// Web pages are really locked in (LOAF-615). Every other check may start the
// browser with --no-sandbox; this one starts it as a person does, with nothing
// that weakens or watches it, and asks the system, not the browser:
//
//   - with an ordinary page open, every process that runs pages has a seccomp
//     filter, can gain no privileges, holds no capabilities, and is in a
//     process namespace of its own, so it can't see the rest of the system;
//   - the browser listens on no port: no debugging port, nothing else;
//   - the same questions put to a browser started with --no-sandbox get the
//     other answer, so they can tell the two apart.
//
//   node scripts/verify-sandbox.mjs <chrome binary> <port>
//
// <port> is not used by a browser: none has a debugging port. Linux only, as
// it reads /proc; needs user namespaces, which is what the sandbox uses.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN] = process.argv.slice(2);
if (!BIN) { console.error('usage: see the header'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}
const running = new Set(), folders = [];
process.on('exit', () => {
  for (const c of running) if (c.exitCode === null) c.kill('SIGKILL');
  for (const f of folders) try { fs.rmSync(f, {recursive: true, force: true}); } catch {}
});
process.on('SIGTERM', () => process.exit(1));

// --- what the system says ---------------------------------------------------
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
// The browser's process and all it started, itself first.
function family(pid) {
  const parents = new Map();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const m = read(`/proc/${d}/stat`).match(/^\d+ \(.*\) \S (\d+)/s);
    if (m) parents.set(+d, +m[1]);
  }
  const all = [pid];
  for (let i = 0; i < all.length; i++) for (const [p, parent] of parents) if (parent === all[i]) all.push(p);
  return all;
}
const typeOf = pid => (read(`/proc/${pid}/cmdline`).match(/--type=([\w-]+)/) || [, 'browser'])[1];
function confinement(pid) {
  const s = read(`/proc/${pid}/status`), of = k => (s.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [, ''])[1].trim();
  return {seccomp: of('Seccomp') === '2', noNewPrivs: of('NoNewPrivs') === '1', noCapabilities: /^0+$/.test(of('CapEff')),
          ownNamespace: of('NSpid').split(/\s+/).length > 1};
}
const confined = c => Object.values(c).every(Boolean);
const lacks = c => Object.entries(c).filter(([, v]) => !v).map(([k]) => k).join(', ');
// Ports any of these processes listens on.
function listening(pids) {
  const sockets = new Set();
  for (const p of pids) {
    let fds = []; try { fds = fs.readdirSync(`/proc/${p}/fd`); } catch {}
    for (const f of fds) { try { const m = fs.readlinkSync(`/proc/${p}/fd/${f}`).match(/^socket:\[(\d+)\]$/); if (m) sockets.add(m[1]); } catch {} }
  }
  const ports = [];
  for (const t of ['tcp', 'tcp6']) {
    for (const line of read(`/proc/net/${t}`).split('\n').slice(1)) {
      const c = line.trim().split(/\s+/);
      if (c[3] === '0A' && sockets.has(c[9])) ports.push(parseInt(c[1].split(':').pop(), 16));
    }
  }
  return {ports, sockets: sockets.size};
}

// --- the page: it says when its script has run, in a frame of another site too
const seen = new Set();
const server = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/ran') { seen.add(u.searchParams.get('who')); s.writeHead(204); s.end(); return; }
  s.writeHead(200, {'content-type': 'text/html'});
  const who = u.searchParams.get('who') || 'page';
  s.end(`<!doctype html><title>${who}</title><script>fetch('/ran?who=${who}')</script>` +
        (who.endsWith('page') ? `<iframe src="http://localhost:${server.address().port}/?who=${who.replace('page', 'frame')}"></iframe>` : ''));
});
await new Promise(r => server.listen(0, r));

async function start(tag, extra) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-sandbox-'));
  folders.push(tmp);
  const log = path.join(tmp, 'chrome.log'), out = fs.openSync(log, 'w');
  const child = spawn(BIN, ['--ozone-platform=headless', '--disable-gpu', '--disable-audio-output', '--password-store=basic',
    '--loafer-no-animations', `--user-data-dir=${path.join(tmp, 'p')}`, '--proxy-server=127.0.0.1:9',
    ...extra, `http://127.0.0.1:${server.address().port}/?who=${tag}-page`], {stdio: ['ignore', out, out]});
  running.add(child);
  await until(() => child.exitCode !== null || (seen.has(`${tag}-page`) && seen.has(`${tag}-frame`)));
  return {child, log};
}

const [normal, open] = await Promise.all([start('normal', []), start('open', ['--no-sandbox'])]);
if (/No usable sandbox/.test(read(normal.log))) {
  check(false, 'Loafer starts with its sandbox: this system lets no user make a namespace');
  process.exit(1);
}
check(seen.has('normal-page') && seen.has('normal-frame'), 'started as a person does, a page and a frame of another site run');
await sleep(1000);
{
  const all = family(normal.child.pid), pages = all.filter(p => typeOf(p) === 'renderer');
  const loose = pages.map(p => [p, confinement(p)]).filter(([, c]) => !confined(c));
  check(pages.length >= 2 && !loose.length, `every process that runs pages is locked in (${pages.length} of them${loose.length ? `; but ${loose.map(([p, c]) => `${p} lacks ${lacks(c)}`).join('; ')}` : ''})`);
  const {ports, sockets} = listening(all);
  check(sockets > 0 && !ports.length, `it listens on no port (${ports.join(', ') || 'none'}, ${sockets} sockets looked at)`);
  console.log(`       ${all.map(p => `${typeOf(p)}${confined(confinement(p)) ? ' locked in' : ''}`).sort().join(', ')}`);
}
{
  const pages = family(open.child.pid).filter(p => typeOf(p) === 'renderer');
  check(pages.length > 0 && pages.every(p => !confined(confinement(p))), `with --no-sandbox the same questions say none is (${pages.length} asked, each lacks ${pages.length ? lacks(confinement(pages[0])) : '?'})`);
}
for (const [tag, b] of [['as a person starts it', normal], ['with --no-sandbox', open]]) {
  await quitCleanly(b.child, b.log, check, tag, () => b.child.kill('SIGTERM'));
  running.delete(b.child);
}
server.close();
process.exit(failures ? 1 : 0);
