#!/usr/bin/env node
// Spell-check dictionaries (LOAF-270), the way Arch's Firefox gets them:
// American English shipped beside the browser, every other language from the
// system's Hunspell files, converted to Chromium's .bdic when its spell check
// is turned on -- and again when the system's file is newer. Chromium's own
// download from Google stays blocked (ungoogled): nothing here touches the
// network.
//
// A stand-in system folder (LOAFER_HUNSPELL_DIR) gets Dutch from Chromium's
// own sources (third_party/hunspell_dictionaries/nl_NL.dic and .aff). Read
// through chrome.languageSettingsPrivate on Loafer's Settings window, which
// has it as Chromium's settings page did (LOAF-215 sends that page there).
//
//   node scripts/verify-spellcheck.mjs <chrome binary> <port>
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-spellcheck-'));
const PROFILE = path.join(TMP, 'profile');
const SYSTEM = path.join(TMP, 'hunspell');
const DICTS = path.join(PROFILE, 'Dictionaries');
const SOURCES = path.join(process.env.CHROMIUM_SRC || path.join(os.homedir(), 'src/chromium/src'),
                          'third_party/hunspell_dictionaries');
fs.mkdirSync(SYSTEM, {recursive: true});
for (const ext of ['dic', 'aff']) fs.copyFileSync(path.join(SOURCES, `nl_NL.${ext}`), path.join(SYSTEM, `nl_NL.${ext}`));

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); }
  return null;
}

let child = null, log = '';
function launch(tag) {
  log = path.join(TMP, `chrome-${tag}.log`);
  child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type', '--disable-audio-output',
    '--disable-features=OptimizationHints,MediaRouter', '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--lang=en-US',
  ], {env: {...process.env, LOAFER_HUNSPELL_DIR: SYSTEM, LANGUAGE: 'en_US', LANG: 'en_US.UTF-8'},
      stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
}
process.on('exit', () => { if (child && child.exitCode === null) child.kill('SIGKILL'); });

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const ready = new Promise(r => ws.addEventListener('open', r));
  const c = {ready, close: () => ws.close(),
             send: (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({id: i, method, params})); })};
  c.eval = async e => (await c.send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}
async function settingsPage() {
  if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) return null;
  // Loafer starts on its empty window; the helper opens a page for Ctrl+,.
  await sleep(1500);
  const c = await openSettingsWindow(PORT, {group: 'languages'}).catch(() => null);
  if (!c) return null;
  await until(() => c.eval(`!!(window.chrome && chrome.languageSettingsPrivate && chrome.settingsPrivate)`));
  return c;
}
const statuses = c => c.eval(`new Promise(r => chrome.languageSettingsPrivate.getSpellcheckDictionaryStatuses(r))`);
const ready = async (c, code) => ((await statuses(c)) || []).find(s => s.languageCode === code)?.isReady;
const bdic = prefix => (fs.existsSync(DICTS) ? fs.readdirSync(DICTS) : []).find(f => f.startsWith(prefix) && f.endsWith('.bdic'));

// --- 1. American English, shipped -----------------------------------------------
console.log('>> 1. American English, shipped with Loafer');
launch('first');
let c = await settingsPage();
check(!!c, "Loafer's Settings window, with languageSettingsPrivate");
if (c) {
  await c.eval(`chrome.settingsPrivate.setPref('browser.enable_spellchecking', true).then(() => chrome.settingsPrivate.setPref('spellcheck.dictionaries', ['en-US']))`);
  check(!!await until(() => ready(c, 'en-US')), `en-US is ready (${JSON.stringify(await statuses(c))})`);
  check(!!bdic('en-US-'), `from the shipped file, into the profile's Dictionaries (${bdic('en-US-')})`);

  // --- 2. Dutch, from the system ---------------------------------------------------
  console.log('>> 2. Dutch, from the system\'s Hunspell files');
  await c.eval(`chrome.settingsPrivate.setPref('spellcheck.dictionaries', ['en-US', 'nl'])`);
  check(!!await until(() => ready(c, 'nl')), `nl is ready (${JSON.stringify(await statuses(c))})`);
  const nl = bdic('nl-NL-');
  check(!!nl, `converted from the system's nl_NL.dic and .aff (${nl})`);
  const head = nl ? fs.readFileSync(path.join(DICTS, nl)).subarray(0, 4).toString('latin1') : '';
  check(head === 'BDic', `a Chromium dictionary file (starts "${head}")`);
  c.close();
}
const firstNl = bdic('nl-NL-') ? fs.statSync(path.join(DICTS, bdic('nl-NL-'))).mtimeMs : 0;
await quitCleanly(child, log, check, 'spellcheck (first)',
                  async () => { const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready; b.send('Browser.close'); });

// --- 3. A newer system file: converted again ----------------------------------------
console.log('>> 3. the system\'s file updated: converted again at the next start');
await sleep(1100);
const now = new Date();
for (const ext of ['dic', 'aff']) fs.utimesSync(path.join(SYSTEM, `nl_NL.${ext}`), now, now);
launch('second');
c = await settingsPage();
if (c) {
  check(!!await until(() => ready(c, 'nl')), 'nl is ready again');
  const again = bdic('nl-NL-') ? fs.statSync(path.join(DICTS, bdic('nl-NL-'))).mtimeMs : 0;
  check(again > firstNl, `the .bdic was converted again (${new Date(firstNl).toISOString()} -> ${new Date(again).toISOString()})`);
  c.close();
} else {
  check(false, 'the settings page, second launch');
}
await quitCleanly(child, log, check, 'spellcheck (second)',
                  async () => { const b = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl); await b.ready; b.send('Browser.close'); });

console.log(failures ? `\n${failures} spellcheck check(s) failed` : '\nall spellcheck checks passed');
if (failures) console.log(`(logs kept in ${TMP})`); else fs.rmSync(TMP, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
