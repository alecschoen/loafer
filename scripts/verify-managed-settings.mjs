#!/usr/bin/env node
// Platforms: linux win
// Settings an administrator locked, shown as locked (LOAF-215, from
// LOAF-92's scope: the code had it -- isLocked(), the "Your administrator
// chose…" notes -- but nothing checked it).
//
// No root and no /etc/…/policies file: this build's channel is "unknown",
// for which Chromium turns its local test policies on
// (policy::utils::IsPolicyTestingEnabled), and a profile's Local State
// takes them for the next launch (local_test_policies_for_next_startup, a
// JSON list as chrome://policy/test writes it). Three are set, mandatory
// and machine-wide as a platform policy would be:
//   BlockThirdPartyCookies true    -> Privacy's cookies,
//   DnsOverHttpsMode "off"         -> Privacy's secure DNS (which locked only
//                                     for parental controls before: LOAF-215),
//   HttpsOnlyMode "force_enabled"  -> Privacy's secure connections.
// (Not On startup: RestoreOnStartup is one of Chromium's "sensitive"
// policies, dropped on a machine that isn't managed, test policies too.)
// In Loafer's Settings window each is drawn locked -- its card dimmed and
// taking no pointer, its note saying the administrator chose it -- with the
// policy's value, and the pref enforced.
//
//   node scripts/verify-managed-settings.mjs <chrome binary> <port>
//
// Its own browser, on a throwaway profile.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); }
  return null;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-managed-'));
const PROFILE = path.join(TMP, 'profile');
fs.mkdirSync(path.join(PROFILE, 'Default'), {recursive: true});
// PolicyLevel MANDATORY 1, PolicyScope MACHINE 1, PolicySource PLATFORM 4
// (components/policy/core/common/policy_types.h).
const policy = (name, value) => ({level: 1, scope: 1, source: 4, name, value});
fs.writeFileSync(path.join(PROFILE, 'Local State'), JSON.stringify({
  local_test_policies_for_next_startup: JSON.stringify([
    policy('BlockThirdPartyCookies', true),
    policy('DnsOverHttpsMode', 'off'),
    policy('HttpsOnlyMode', 'force_enabled'),
  ]),
}));

const LOG = path.join(TMP, 'chrome.log');
const child = spawn(BIN, [
  '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
  '--disable-features=OptimizationHints,MediaRouter', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
], {stdio: ['ignore', fs.openSync(LOG, 'w'), fs.openSync(LOG, 'a')]});
process.on('exit', () => { if (child.exitCode === null) child.kill('SIGKILL'); });
process.on('SIGTERM', () => process.exit(1));
if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
  check(false, 'the browser came up'); process.exit(1);
}
await sleep(2000);

// A card and the note after it: locked, as the page draws an
// administrator's choice.
const lockOf = (s, id) => s.eval(`(() => {
    const c = document.getElementById(${JSON.stringify(id)});
    if (!c) return null;
    let n = c.nextElementSibling;
    while (n && !n.classList.contains('note')) n = n.nextElementSibling;
    return {locked: c.classList.contains('locked'), pointer: getComputedStyle(c).pointerEvents,
            note: n && !n.hidden ? n.textContent : '',
            chosen: c.querySelector('.radio.on')?.closest('.row')?.querySelector('.row-label')?.textContent || ''}; })()`);
const pref = (s, k) => s.eval(`chrome.settingsPrivate.getPref(${JSON.stringify(k)}).then(p => ({value: p.value, enforcement: String(p.enforcement)}))`);

console.log('>> 1. Privacy: cookies and secure DNS');
const s = await openSettingsWindow(PORT, {group: 'privacy'});
{
  const cookies = await until(async () => { const l = await lockOf(s, 'cookies'); return l?.locked && l; });
  check(!!cookies && cookies.pointer === 'none' && /administrator/i.test(cookies.note),
        `third-party cookies: locked, its note shown (${JSON.stringify(cookies || await lockOf(s, 'cookies'))})`);
  check(/Block third-party/.test(cookies?.chosen || ''), `on the policy's choice: ${cookies?.chosen}`);
  const p = await pref(s, 'profile.cookie_controls_mode');
  check(p?.value === 1 && p.enforcement === 'ENFORCED', `the pref is enforced at block (${JSON.stringify(p)})`);
  const dns = await until(async () => { const l = await lockOf(s, 'secure-dns'); return l?.locked && l; });
  check(!!dns && dns.pointer === 'none' && /administrator/i.test(dns.note),
        `secure DNS: locked, its note shown (${JSON.stringify(dns || await lockOf(s, 'secure-dns'))})`);
}

console.log('>> 2. secure connections');
{
  const https = await until(async () => { const l = await lockOf(s, 'https-first'); return l?.locked && l; });
  check(!!https && https.pointer === 'none' && /administrator/i.test(https.note),
        `HTTPS-First: locked, its note shown (${JSON.stringify(https || await lockOf(s, 'https-first'))})`);
  const p = await pref(s, 'generated.https_first_mode_enabled');
  check(p?.enforcement === 'ENFORCED' && p.value === 2 && /every insecure site/i.test(https?.chosen || ''),
        `on "Warn before every insecure site", enforced (${JSON.stringify(p)}, ${https?.chosen})`);
}

console.log('>> 3. what no policy sets stays free');
{
  await s.eval(`document.querySelector('.group[data-group="startup"]').click(), 1`);
  const st = await until(async () => { const l = await lockOf(s, 'startup'); return l && l; });
  check(!!st && !st.locked && !st.note && st.pointer !== 'none', `On startup isn't locked (${JSON.stringify(st)})`);
}

s.close();
const br = await (async () => {
  const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  return {send: method => ws.send(JSON.stringify({id: 1, method}))};
})();
await quitCleanly(child, LOG, check, 'managed settings', () => br.send('Browser.close'));
if (!process.env.KEEP_PROFILE) fs.rmSync(TMP, {recursive: true, force: true});
console.log(failures ? `\n${failures} managed-settings check(s) FAILED` : '\nall managed-settings checks passed');
process.exit(failures ? 1 : 0);
