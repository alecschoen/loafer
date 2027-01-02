#!/usr/bin/env node
// Platforms: linux win
// The blocker's list updates (LOAF-385), against a stand-in list server: the
// browser's --loafer-adblock-lists-url points it there instead of easylist.to,
// and --loafer-adblock-update-delay brings the first automatic look forward
// from five minutes. Nothing goes to the internet.
//
//   - Off: no list is ever asked for.
//   - On request: nothing until "Check for updates" in Settings > Privacy;
//     then all four lists (EasyList, EasyPrivacy, uBlock filters and its
//     quick fixes), "Already up to date" for the same versions.
//   - Automatic, the default: all four asked for soon after launch, with no
//     cookie and no other header that could tell users apart; a newer
//     EasyList with one more rule blocks that rule's host on the page
//     without a restart, and Settings says the list was updated. Relaunched
//     the same day, nothing is asked for and the update still blocks.
//   - A "newer" list with too few rules (cut short) is refused: the shipped
//     list stays in use.
//   - A newer list with a byte that isn't text is refused (LOAF-684), and
//     one already saved isn't used: the browser starts, on the shipped list.
//   - Switched to Off, the update is deleted and the shipped lists are back.
//   - Only a server on this computer stands in (LOAF-698): with another
//     address nothing is asked for, and a list sent on to one isn't used.
//
// Scriptlets (LOAF-384), from quick fixes served with test rules: they run
// before the page's first script; a trusted one runs from uBO's list and not
// from EasyList; none with "Allow ads". A launch with --test-type never
// looks for lists without the delay switch, so the suite never reaches the
// lists' hosts.
//
//   node scripts/verify-adblock-updates.mjs <chrome binary> <port>
import {inProfile} from './lib/profile-file.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {quitCleanly} from './lib/browser-exit.mjs';
import {closeSettingsWindow, openSettingsWindow} from './lib/settings-window.mjs';

const [BIN, portArg] = process.argv.slice(2);
if (!BIN || !portArg) { console.error('usage: see the header'); process.exit(2); }
const PORT = +portArg, SP = PORT + 1;
const SITE = 'news.example', NEW_AD = 'newad.example';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); }
  return null;
}

// --- the lists: the shipped ones, or a newer EasyList ---------------------------
// Beside the binary; in the win11 VM (LOAF-473) BIN is the stand-in, and the
// build it runs is LOAFER_VM_BUILD.
const shipped = name => fs.readFileSync(
    path.join(process.env.LOAFER_VM_BUILD || path.dirname(BIN), 'loafer_adblock', name), 'utf8');
const EASYLIST = shipped('easylist.txt'), EASYPRIVACY = shipped('easyprivacy.txt');
const UBLOCK = shipped('ublock-filters.txt'), QUICK = shipped('ublock-quick-fixes.txt');
const LISTS = 4;  // EasyList, EasyPrivacy, uBlock filters and its quick fixes
// uBO's lists have no "! Version:", only "! Last modified:": a day later is
// newer.
const later = text => text.replace(/^! Last modified: .*$/m,
    `! Last modified: ${new Date(Date.now() + 86400000).toUTCString().replace('GMT', '+0000')}`);
// LOAF-384's rules: two scriptlets from uBO's quick fixes, and a trusted one
// from each of uBO's list (allowed) and EasyList (refused).
const SCRIPTLET_RULES = [
  `news.example##+js(set-constant, loaferSetConstant, 42)`,
  `news.example##+js(json-prune, ads)`,
  `news.example##+js(trusted-set-constant, loaferTrusted, 7)`,
].join('\n');
const EASYLIST_TRUSTED = `news.example##+js(trusted-set-constant, loaferFromEasyList, 1)`;
const bump = text => text.replace(/^! Version: (\d+)/m, (_, v) => `! Version: ${BigInt(v) + 1n}`);
const NEWER = bump(EASYLIST) + `\n||${NEW_AD}^\n`;
const TINY = bump(EASYLIST).split('\n').slice(0, 40).join('\n') + `\n||${NEW_AD}^\n`;
// Newer, whole, and with one byte in a comment that isn't UTF-8 (LOAF-684).
const DAMAGED = Buffer.concat([Buffer.from(NEWER), Buffer.from([0x21, 0x20, 0xe9, 0x0a])]);
// Newer by 70 years (LOAF-687): once in, no real list would ever be newer.
const FUTURE = EASYLIST.replace(/^! Version: \d+/m, '! Version: 209601010000') + `\n||${NEW_AD}^\n`;
let serve = 'same';  // 'same' | 'newer' | 'tiny' | 'damaged' | 'future' | 'scriptlets'
let asked = [];
let sendOn = false;  // every list is sent on to ELSEWHERE
const ELSEWHERE = 'elsewhere.test';  // this server too, under a name not this computer's

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/lists/')) {
    asked.push({file: req.url.slice(7), headers: req.headers});
    if (sendOn && !req.headers.host.startsWith(ELSEWHERE)) {
      res.writeHead(302, {location: `http://${ELSEWHERE}:${SP}${req.url}`});
      res.end();
      return;
    }
    const file = req.url.slice(7);
    const body = file === 'easyprivacy.txt' ? EASYPRIVACY :
        file === 'ublock-filters.txt' ? UBLOCK :
        file === 'ublock-quick-fixes.txt' ?
            (serve === 'scriptlets' ? later(QUICK) + '\n' + SCRIPTLET_RULES + '\n' : QUICK) :
        serve === 'newer' ? NEWER : serve === 'tiny' ? TINY : serve === 'damaged' ? DAMAGED : serve === 'future' ? FUTURE :
        serve === 'scriptlets' ? bump(EASYLIST) + '\n' + EASYLIST_TRUSTED + '\n' : EASYLIST;
    res.writeHead(200, {'content-type': 'text/plain'});
    res.end(body);
    return;
  }
  // LOAF-384: what the scriptlets did, read by the page's first script.
  if (req.url.startsWith('/script')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><html><head><script>
      window.__seen = JSON.stringify({setConstant: window.loaferSetConstant ?? null,
        trusted: window.loaferTrusted ?? null, fromEasyList: window.loaferFromEasyList ?? null,
        pruned: JSON.parse('{"ads":1,"keep":2}'),
        leaked: typeof window.setConstantFn !== 'undefined' || typeof window.safeSelf !== 'undefined'});
      </script></head><body>script</body></html>`);
    return;
  }
  if (req.url.startsWith('/page')) {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end(`<!doctype html><title>news</title><img id="ad" src="http://${NEW_AD}:${SP}/img/photo-${Date.now()}.gif">`);
    return;
  }
  res.writeHead(200, {'content-type': 'image/gif'});
  res.end(GIF);
}).listen(SP, '127.0.0.1');

// --- DevTools ------------------------------------------------------------------
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  return {ready: new Promise(r => ws.addEventListener('open', r)), close: () => ws.close(),
          send: (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000); ws.send(JSON.stringify({id: i, method, params, ...(sessionId ? {sessionId} : {})})); })};
}

// One browser on `profile`, its Local State seeded with `local` if given.
async function withBrowser(label, profile, local, body, base = `http://127.0.0.1:${SP}/lists/`) {
  if (local) {
    fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify(local));
  }
  const log = path.join(profile, `chrome-${label.replace(/\W+/g, '-')}.log`);
  const child = spawn(BIN, [
    '--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--test-type',
    '--enable-features=LoaferShell', '--disable-features=OptimizationHints,MediaRouter',
    '--password-store=basic', '--loafer-no-animations', `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
    `--loafer-adblock-lists-url=${base}`, '--loafer-adblock-update-delay=2',
    `--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP ${NEW_AD} 127.0.0.1, MAP ${ELSEWHERE} 127.0.0.1`,
    'about:blank',
  ], {stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')]});
  let exited = false; child.on('exit', () => { exited = true; });
  const kill = () => { if (!exited) child.kill('SIGKILL'); };
  process.on('exit', kill);
  try {
    if (!await until(() => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok), 30000)) {
      check(false, `${label}: the browser came up`); return;
    }
    const br = cdp((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
    await br.ready;
    // Whether the page's image from NEW_AD loaded: blocked, it fails. Its path
// is one no shipped rule matches (EasyPrivacy has "/x.gif?", for one).
    const adLoads = async () => {
      const t = (await br.send('Target.createTarget', {url: `http://${SITE}:${SP}/page`})).result?.targetId;
      const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
      const r = await until(async () => {
        const v = (await br.send('Runtime.evaluate', {returnByValue: true, expression:
          `document.readyState === 'complete' && location.protocol === 'http:' ? String(document.getElementById('ad').naturalWidth) : ''`}, s)).result?.result?.value;
        return v;
      });
      await br.send('Target.closeTarget', {targetId: t});
      return r === '1';
    };
    await body({br, adLoads});
    await quitCleanly(child, log, check, label, () => br.send('Browser.close'));
  } finally {
    kill();
  }
}

const newProfile = () => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-adblock-updates-'));
  fs.mkdirSync(path.join(p, 'Default'));
  fs.writeFileSync(path.join(p, 'Default', 'Preferences'), '{}');
  return p;
};
const settingsLists = s => s.eval(`JSON.stringify({
    lists: document.querySelector('#adblock-lists').textContent,
    status: document.querySelector('#adblock-last-check').textContent,
    checkShown: !document.querySelector('#adblock-check').hidden,
    mode: [...document.querySelectorAll('#adblock-updates .radio-row')].find(r => r.getAttribute('aria-checked') === 'true')?.id ?? ''})`).then(JSON.parse);

console.log('>> off');
{
  const p = newProfile();
  asked = [];
  await withBrowser('off', p, {loafer: {adblock: {update_mode: 0}}}, async ({adLoads}) => {
    await sleep(6000);
    check(asked.length === 0, `no list asked for (${asked.length})`);
    check(await adLoads(), `the shipped lists in use: ${NEW_AD} loads`);
  });
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> on request');
{
  const p = newProfile();
  asked = [];
  serve = 'same';
  await withBrowser('on request', p, {loafer: {adblock: {update_mode: 1}}}, async () => {
    await sleep(6000);
    check(asked.length === 0, `nothing asked for before a check (${asked.length})`);
    const s = await openSettingsWindow(PORT, {group: 'privacy'});
    let st = await settingsLists(s);
    check(st.mode === 'adblock-updates-1' && st.checkShown && /came with Loafer/.test(st.lists),
          `Settings: "Update when I ask", "Check for updates", the shipped lists (${JSON.stringify(st)})`);
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    st = await until(async () => { const x = await settingsLists(s); return /up to date/.test(x.status) && x; });
    check(asked.length === LISTS && !!st, `checked: every list asked for, "Already up to date" (${asked.map(a => a.file)}; ${JSON.stringify(st)})`);
    // A list cut short, though "newer", is refused.
    serve = 'tiny';
    asked = [];
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    await until(() => asked.length === LISTS && settingsLists(s).then(x => !/Checking/.test(x.status)));
    await sleep(1000);
    st = await settingsLists(s);
    check(/EasyList, ads: came with Loafer/.test(st.lists), `a list with too few rules is refused (${JSON.stringify(st)})`);
    // So is one with a byte that isn't text.
    serve = 'damaged';
    asked = [];
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    await until(() => asked.length === LISTS && settingsLists(s).then(x => !/Checking/.test(x.status)));
    await sleep(1000);
    st = await settingsLists(s);
    check(asked.length === LISTS && /EasyList, ads: came with Loafer/.test(st?.lists), `a damaged list is refused (${JSON.stringify(st)})`);
    // And one dated years ahead.
    serve = 'future';
    asked = [];
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    await until(() => asked.length === LISTS && settingsLists(s).then(x => !/Checking/.test(x.status)));
    await sleep(1000);
    st = await settingsLists(s);
    check(asked.length === LISTS && /EasyList, ads: came with Loafer/.test(st?.lists), `a list dated years ahead is refused (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
  });
  check(!fs.existsSync(path.join(p, 'Loafer Ad Block Lists', 'easylist.txt')), 'neither is saved');
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> a damaged list saved by an older Loafer');
for (const [what, list, blocks] of [['damaged', DAMAGED, false], ['the same, whole', NEWER, true]]) {
  const p = newProfile();
  fs.mkdirSync(path.join(p, 'Loafer Ad Block Lists'));
  fs.writeFileSync(path.join(p, 'Loafer Ad Block Lists', 'easylist.txt'), list);
  await withBrowser(`saved, ${what}`, p, {loafer: {adblock: {update_mode: 1}}}, async ({adLoads}) => {
    await sleep(4000);
    const loads = await adLoads();
    check(loads === !blocks, `${what}: ${blocks ? 'used' : 'the browser starts, on the shipped list'} (${NEW_AD} ${loads ? 'loads' : 'blocked'})`);
  });
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> a list dated years ahead, saved by an older Loafer (LOAF-687)');
{
  const p = newProfile();
  fs.mkdirSync(path.join(p, 'Loafer Ad Block Lists'));
  fs.writeFileSync(path.join(p, 'Loafer Ad Block Lists', 'easylist.txt'), FUTURE.replace(`||${NEW_AD}^`, ''));
  asked = [];
  serve = 'newer';
  await withBrowser('saved, dated ahead', p, {loafer: {adblock: {update_mode: 1}}}, async ({adLoads}) => {
    await sleep(3000);
    const s = await openSettingsWindow(PORT, {group: 'privacy'});
    let st = await settingsLists(s);
    check(/EasyList, ads: came with Loafer/.test(st.lists), `it isn't used (${JSON.stringify(st)})`);
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    st = await until(async () => { const x = await settingsLists(s); return /EasyList, ads: updated/.test(x.lists) && x; });
    check(!!st, `a real newer list still comes in over it (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
    check(await until(async () => !(await adLoads()), 15000), `and its rule is used: ${NEW_AD} blocked`);
  });
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> automatic, the default');
{
  const p = newProfile();
  asked = [];
  serve = 'newer';
  await withBrowser('automatic', p, null, async ({adLoads}) => {
    check(await until(() => asked.length === LISTS, 20000), `every list asked for after launch (${asked.map(a => a.file)})`);
    const h = asked[0]?.headers ?? {};
    check(!h.cookie && !h['x-client-data'] && !h.authorization && /Chrome\//.test(h['user-agent'] || ''),
          `no cookie or identifying header, an ordinary user agent (${Object.keys(h).join(', ')})`);
    check(await until(async () => !(await adLoads()), 15000), `the newer EasyList's new rule blocks ${NEW_AD}, no restart`);
    const s = await openSettingsWindow(PORT, {group: 'privacy'});
    const st = await settingsLists(s);
    check(st.mode === 'adblock-updates-2' && /EasyList, ads: updated/.test(st.lists) && /EasyPrivacy, trackers: came with Loafer/.test(st.lists),
          `Settings: "Automatic updates", EasyList updated, EasyPrivacy as it came (${JSON.stringify(st)})`);
    await closeSettingsWindow(s);
  });
  asked = [];
  await withBrowser('automatic, relaunched', p, null, async ({adLoads}) => {
    await sleep(6000);
    check(asked.length === 0, `relaunched the same day: nothing asked for (${asked.length})`);
    check(!(await adLoads()), `the update still in use: ${NEW_AD} blocked`);
    // Off: the update goes, the shipped lists are back.
    const s = await openSettingsWindow(PORT, {group: 'privacy'});
    await s.eval(`document.querySelector('#adblock-updates-0').click(), 1`);
    const st = await until(async () => { const x = await settingsLists(s); return /EasyList, ads: came with Loafer/.test(x.lists) && x; });
    check(!!st, `switched off: EasyList as it came with Loafer (${JSON.stringify(st)})`);
    check(!await inProfile(PORT, p, 'Loafer Ad Block Lists/easylist.txt'), 'switched off: the downloaded list is deleted');
    check(await until(() => adLoads(), 10000), `switched off: ${NEW_AD} loads again`);
    await closeSettingsWindow(s);
  });
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> scriptlets, from updated lists (LOAF-384)');
{
  const p = newProfile();
  asked = [];
  serve = 'scriptlets';
  // What the page's first script saw.
  const seen = async br => {
    const t = (await br.send('Target.createTarget', {url: `http://${SITE}:${SP}/script`})).result?.targetId;
    const s = (await br.send('Target.attachToTarget', {targetId: t, flatten: true})).result?.sessionId;
    const v = await until(async () => (await br.send('Runtime.evaluate', {returnByValue: true,
        expression: `location.protocol === 'http:' && window.__seen || ''`}, s)).result?.result?.value);
    await br.send('Target.closeTarget', {targetId: t});
    return v ? JSON.parse(v) : null;
  };
  await withBrowser('scriptlets', p, {loafer: {adblock: {update_mode: 1}}}, async ({br}) => {
    const s = await openSettingsWindow(PORT, {group: 'privacy'});
    await s.eval(`document.querySelector('#adblock-check').click(), 1`);
    // "Updated" shows as the check ends; the lists, once the engines are
    // built again from them.
    const st = await until(async () => { const x = await settingsLists(s); return /quick fixes, ads: updated/.test(x.lists) && x; });
    check(!!st, `the quick fixes updated with the test rules (${JSON.stringify(st ?? await settingsLists(s))})`);
    await closeSettingsWindow(s);
    const v = await seen(br);
    check(v?.setConstant === 42, `set-constant ran before the page's first script (${JSON.stringify(v)})`);
    check(v && v.pruned && !('ads' in v.pruned) && v.pruned.keep === 2, `json-prune took "ads" out of the page's own JSON.parse (${JSON.stringify(v)})`);
    check(v?.trusted === 7, `a trusted scriptlet from uBO's own list ran (${JSON.stringify(v)})`);
    check(v && v.fromEasyList === null, `the same from EasyList didn't (${JSON.stringify(v)})`);
    check(v && v.leaked === false, `nothing of the scriptlets left in the page's global scope (${JSON.stringify(v)})`);
  });
  // "Allow ads" on the site: no scriptlets there. Set in Preferences between
  // two launches; the updated lists stay.
  const prefs = path.join(p, 'Default', 'Preferences');
  const saved = JSON.parse(fs.readFileSync(prefs, 'utf8'));
  saved.loafer = {...saved.loafer, adblock: {...saved.loafer?.adblock, sites: {[SITE]: 1}}};
  fs.writeFileSync(prefs, JSON.stringify(saved));
  await withBrowser('scriptlets, allow ads', p, null, async ({br}) => {
    const v = await seen(br);
    check(v && v.setConstant === null && v.trusted === null && 'ads' in (v.pruned ?? {}),
          `"Allow ads": no scriptlet ran (${JSON.stringify(v)})`);
  });
  fs.rmSync(p, {recursive: true, force: true});
}

console.log('>> only this computer stands in (LOAF-698)');
{
  serve = 'newer';
  let p = newProfile();
  asked = [];
  await withBrowser('another address', p, null, async ({adLoads}) => {
    await sleep(6000);
    check(asked.length === 0 && await adLoads(), `nothing asked for, the shipped lists in use (${asked.map(a => a.file)})`);
  }, `http://${ELSEWHERE}:${SP}/lists/`);
  fs.rmSync(p, {recursive: true, force: true});
  p = newProfile();
  asked = [];
  sendOn = true;
  await withBrowser('sent on to another', p, null, async ({adLoads}) => {
    const followed = await until(() => asked.filter(a => a.headers.host.startsWith(ELSEWHERE)).length === LISTS, 20000);
    await sleep(4000);
    check(!!followed && await adLoads() && !await inProfile(PORT, p, 'Loafer Ad Block Lists/easylist.txt'),
          `a list from another address isn't used (${asked.map(a => a.headers.host.split(':')[0] + '/' + a.file)})`);
  });
  sendOn = false;
  fs.rmSync(p, {recursive: true, force: true});
}

server.close();
console.log(failures ? `\n${failures} list update check(s) failed` : '\nall list update checks passed');
process.exit(failures ? 1 : 0);
