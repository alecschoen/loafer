#!/usr/bin/env node
// Platforms: linux win
// The file that tells a browser which proxy to use has a limit (LOAF-690): a
// network hands it out, and one without an end would fill the memory. Three
// starts, each with a file that sends proxy.test to a proxy here: a small one
// and one of 5 MB (lists of blocked sites come that large) are used, one of
// 17 MB isn't.
//
//   node scripts/verify-proxy-file.mjs <loafer binary> <port>
//
// Ports: <port> the browser's DevTools, +1 the files and the proxy.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, HERE = `127.0.0.1:${PORT + 1}`, MB = 1024 * 1024;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-proxy-file-'));
let failures = 0, child = null;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
process.on('exit', () => {
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  fs.rmSync(TMP, {recursive: true, force: true});
});
process.on('SIGTERM', () => process.exit(1));
async function until(fn, ms) {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

let asked = 0;
const FILE = `function FindProxyForURL(url, host) { return host == "proxy.test" ? "PROXY ${HERE}" : "DIRECT"; }\n`;
http.createServer((req, res) => {
  const size = /^\/(\d+)\.pac$/.exec(req.url);
  if (size) {
    asked++;
    const body = FILE + '//' + 'x'.repeat(Math.max(0, +size[1] - FILE.length - 2));
    res.writeHead(200, {'content-type': 'application/x-ns-proxy-autoconfig'});
    res.end(body);
    return;
  }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(req.url.startsWith('http://proxy.test/') ? '<title>through the proxy</title>' : '<title>other</title>');
}).listen(PORT + 1, '127.0.0.1');

for (const [name, size, used] of [['a small file', 200, true], ['one of 5 MB', 5 * MB, true], ['one of 17 MB', 17 * MB, false]]) {
  asked = 0;
  const profile = path.join(TMP, String(size)), log = path.join(TMP, `${size}.log`);
  child = spawn(BIN, [
    ...(process.platform === 'win32' ? [] : ['--ozone-platform=headless']), '--no-sandbox', '--disable-gpu', '--test-type',
    '--password-store=basic', '--disable-audio-output', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--proxy-pac-url=http://${HERE}/${size}.pac`, 'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  const list = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json());
  if (!await until(list, 60000)) { check(false, `${name}: the browser came up`); break; }
  await until(() => asked, 20000);
  await fetch(`http://127.0.0.1:${PORT}/json/new?http://proxy.test/`, {method: 'PUT'});
  const page = async () => (await list()).find(t => t.type === 'page' && t.url.includes('proxy.test'))?.title;
  const through = await until(async () => await page() === 'through the proxy', used ? 20000 : 8000);
  check(asked > 0 && !!through === used, `${name}: ${used ? 'used' : 'not used'} (asked for ${asked} times, the page: ${await page()})`);
  const {webSocketDebuggerUrl} = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  await quitCleanly(child, log, check, name, () => ws.send(JSON.stringify({id: 1, method: 'Browser.close'})));
}

console.log(failures ? `\n${failures} proxy file check(s) failed` : '\nall proxy file checks passed');
process.exit(failures ? 1 : 0);
