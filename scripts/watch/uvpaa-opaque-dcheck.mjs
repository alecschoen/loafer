#!/usr/bin/env node
// Watch: LOAF-317
//
// A Chromium WebAuthn DCHECK that Loafer re-tests on every Chromium upgrade
// until upstream fixes it (Alec, 2026-10-19). Dev builds only: Release
// doesn't check DCHECKs, and there the call answers false and carries on.
//
// The bug: a frame with an opaque origin -- a sandboxed iframe, as ad frames
// often are -- calling PublicKeyCredential.isUserVerifyingPlatformAuthenticator
// Available() takes the whole browser down: AuthenticatorCommonImpl's
// GetWebAuthnRequestProxyIfActive DCHECKs "!caller_origin.opaque()"
// (content/browser/webauth/authenticator_common_impl.cc). Any web page can do
// it; LinkedIn's ad frame did, with uBlock off. The page here is that frame
// and nothing else, so one try settles it: on 155 it aborted every time.
//
//   node scripts/watch/uvpaa-opaque-dcheck.mjs <Dev chrome binary> <port> [tries]
//
// Its last line starts "WATCH LOAF-317:" and says what it found. Exit 0: not
// seen; 1: still there; 2: couldn't run. Uses <port>, <port>+1 (the page) and
// its own browser, headless, on a throwaway profile, per try.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [BIN, portArg, triesArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, PAGE_PORT = PORT + 1, TRIES = +(triesArg || 3);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-watch-317-'));
let child = null, server = null;
const report = (code, what) => {
  console.log(`WATCH LOAF-317: ${what}`);
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  server?.close();
  fs.rmSync(TMP, {recursive: true, force: true});
  process.exit(code);
};
process.on('SIGTERM', () => report(2, 'stopped from outside'));

// The frame asks, and tells its parent what it heard; the parent puts it in
// its title, which DevTools' target list shows.
server = http.createServer((req, res) => {
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>waiting</title>' +
    '<iframe sandbox="allow-scripts" srcdoc="<script>' +
    "PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()" +
    ".then(v => parent.postMessage('answered ' + v, '*'), e => parent.postMessage('threw ' + e.name, '*'))" +
    '</script>"></iframe>' +
    "<script>addEventListener('message', e => document.title = e.data)</script>");
}).listen(PAGE_PORT, '127.0.0.1');

async function tryOnce(n) {
  const profile = path.join(TMP, `p${n}`);
  fs.mkdirSync(profile);
  const log = path.join(profile, 'chrome.log');
  let exit = null;
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
    '--no-first-run', '--no-default-browser-check', `http://127.0.0.1:${PAGE_PORT}/`,
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  child.on('exit', (code, signal) => { exit = {code, signal}; });
  let answer = null;
  for (let i = 0; i < 60 && !exit && !answer; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const t = list.find(x => x.url.startsWith(`http://127.0.0.1:${PAGE_PORT}`));
      if (t && /^(answered|threw)/.test(t.title)) answer = t.title;
    } catch {}
  }
  const text = fs.readFileSync(log, 'utf8');
  const dcheck = /DCHECK failed: !caller_origin\.opaque\(\)/.test(text);
  if (!exit) {
    try { await fetch(`http://127.0.0.1:${PORT}/json/version`); } catch {}
    child.kill('SIGTERM');
    for (let i = 0; i < 20 && !exit; i++) await sleep(250);
    if (!exit) child.kill('SIGKILL');
  }
  return {answer, dcheck, aborted: exit?.signal === 'SIGABRT'};
}

if (!fs.existsSync(BIN)) report(2, `no binary at ${BIN}`);
let seen = 0, answered = 0, unclear = 0;
for (let n = 1; n <= TRIES; n++) {
  const r = await tryOnce(n);
  if (r.dcheck) seen++;
  else if (r.answer) answered++;
  else unclear++;
  await sleep(500);
}
if (seen) report(1, `still there: the browser aborted on "!caller_origin.opaque()" in ${seen} of ${TRIES} tries`);
if (answered === TRIES) report(0, `not seen: a sandboxed frame asked ${TRIES} times and got an answer, no abort`);
report(2, `couldn't tell: ${answered} answered, ${unclear} neither answered nor aborted, of ${TRIES}`);
