// Privacy (LOAF-191): Loafer's choices before anything reaches Google -- the
// Chrome Web Store's mode (LOAF-91) and Widevine's (LOAF-8) -- moved here
// from Chromium's page with their handlers (LoaferWebstoreHandler,
// LoaferWidevineHandler), unchanged: the same choices, words and checks.
import {callbackRouter, handler} from '../browser_proxy.js';
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, confirmDialog, el, heading, note, radios, row, segmented, toggleRow} from '../rows.js';
import {setBool, watchPrefs} from '../loafer_prefs.js';
import type {AdblockLists, CancelledCerts} from '../loafer_settings.mojom-webui.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';
import {openClearDataDialog} from './clear_data.js';
import {securityKeysBlock} from './security_keys.js';
import {goTo} from './site_settings.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// On request, a note once extensions have gone this long unchecked.
const STALE_DAYS = 30;

function whenText(lastCheck: number): string {
  const days = Math.floor((Date.now() - lastCheck) / DAY_MS);
  const when = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `Last checked for updates: ${when}`;
}

// --- secure DNS (LOAF-192) ----------------------------------------------------
// Chromium's own prefs and handler (SecureDnsHandler), as its page has them:
// dns_over_https.mode and .templates. Loafer's default is its own (gen-doh).
interface SecureDnsSetting {
  mode: 'off'|'automatic'|'secure';
  config: string;
  managementMode: number;  // SecureDnsConfig::ManagementMode, 0 none
}

interface Resolver {
  name: string;
  value: string;  // its template(s)
}

function secureDnsBlock(): HTMLElement[] {
  let resolvers: Resolver[] = [];
  let setting: SecureDnsSetting = {mode: 'off', config: '', managementMode: 0};
  // A policy setting the mode (DnsOverHttpsMode) enforces the pref, which
  // Chromium's managementMode doesn't report: that is the desktop's parental
  // controls or a managed machine only (LOAF-215).
  let policyLocked = false;
  const provider = el('select', 'select');
  provider.id = 'dns-provider';
  provider.addEventListener('change', () => {
    setPref('dns_over_https.templates', provider.value);
    setPref('dns_over_https.mode', 'secure');
  });
  provider.addEventListener('click', e => e.stopPropagation());
  const modes = radios<string>('dns-mode', [
    {value: 'off', label: 'Off', sub: 'Your network\'s DNS, as it is. It can see and change which sites you look up.'},
    {value: 'automatic', label: 'When your network\'s provider offers it',
     sub: 'Secure DNS with the provider you already have, and plain DNS where there is none.'},
    {value: 'secure', label: 'Always, with',
     sub: 'Lookups go encrypted to the provider you choose, whatever network you are on.'},
  ], mode => {
    if (mode === 'secure' && provider.value) {
      setPref('dns_over_https.templates', provider.value);
    }
    setPref('dns_over_https.mode', mode);
  });
  for (const r of modes.rows) {
    r.dataset['search'] += ' secure dns doh dns over https privacy provider';
  }
  // The provider's list sits on its option's row.
  modes.rows[2]!.appendChild(provider);
  const managed = note('Your administrator chose how Loafer looks up sites.');
  managed.hidden = true;
  const c = card(...modes.rows);
  c.id = 'secure-dns';
  const draw = () => {
    modes.set(setting.mode);
    const known = resolvers.some(r => r.value === setting.config);
    provider.replaceChildren(...resolvers.filter(r => r.value).map(r => {
      const o = el('option', '', r.name);
      o.value = r.value;
      return o;
    }));
    if (!known && setting.config) {
      // Not on Chromium's list -- Loafer's own default is Quad9 (gen-doh):
      // named by its host.
      let name = setting.config;
      try {
        name = new URL(setting.config.split(' ')[0]!.replace(/\{.*\}/, '')).hostname;
      } catch {}
      const o = el('option', '', name);
      o.value = setting.config;
      provider.appendChild(o);
    }
    provider.value = setting.config || provider.options[0]?.value || '';
    provider.disabled = setting.mode !== 'secure';
    const locked = !!setting.managementMode || policyLocked;
    managed.hidden = !locked;
    c.classList.toggle('locked', locked);
  };
  watchPref('dns_over_https.mode', pref => {
    policyLocked = isLocked(pref);
    draw();
  });
  addWebUiListener('secure-dns-setting-changed', (s: SecureDnsSetting) => {
    setting = s;
    draw();
  });
  Promise.all([sendWithPromise<Resolver[]>('getSecureDnsResolverList'),
               sendWithPromise<SecureDnsSetting>('getSecureDnsSetting')]).then(([list, s]) => {
    resolvers = list;
    setting = s;
    draw();
  });
  // The desktop's proxy, which Loafer follows as Chromium does on Linux
  // (LOAF-272 part E): its settings, opened by SystemHandler.
  const proxy = row({label: 'Proxy settings', sub: 'Loafer uses your computer\'s proxy. Opens your desktop\'s network settings.',
                     keywords: 'proxy network vpn connection', onClick: () => send('showProxySettings'), id: 'privacy-proxy'});
  return [heading('Secure DNS'), c, managed, ...dnsSkipsBlock(), card(proxy)];
}

// Names that skip secure DNS (LOAF-412, the mockup the maintainer approved,
// 2026-11-05): names only the local network's DNS knows, looked up there;
// every other name stays on secure DNS. Also added from a page's site
// controls when one couldn't be found.
function dnsSkipsBlock(): HTMLElement[] {
  const head = heading('Names that skip secure DNS');
  const line = note('For names only your network\'s DNS knows, like your router\'s or a NAS\'s. Lookups of these go to your network\'s DNS, unencrypted; every other name stays on secure DNS.');
  const list = card();
  list.id = 'dns-skips';
  const input = el('input', 'site-input');
  input.id = 'dns-skip-input';
  input.type = 'text';
  input.placeholder = 'printer.lan, or *.home.arpa for everything under it';
  input.setAttribute('aria-label', 'A name to skip secure DNS');
  const error = note('');
  error.id = 'dns-skip-error';
  error.hidden = true;
  const add = async () => {
    const {ok} = await handler.addDnsSkip(input.value);
    error.hidden = ok;
    error.textContent = ok ? '' : 'That isn\'t a name: type one like nas.home.arpa, or *.lan for everything under .lan.';
    if (ok) {
      input.value = '';
    }
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      add();
    }
  });
  const addBar = el('div', 'bar add-site');
  addBar.append(input, button('Add', add, 'dns-skip-add'));
  watchPrefs(prefs => {
    list.replaceChildren(...prefs.dnsSkips.map(name => {
      const under = name.startsWith('*.') ? name.slice(1) : '';
      const r = row({label: name, sub: under ? `Everything under ${under}` : 'This name only',
                     control: button('Remove', () => handler.removeDnsSkip(name))});
      r.classList.add('dns-skip');
      r.dataset['name'] = name;
      return r;
    }));
    list.hidden = !prefs.dnsSkips.length;
  });
  return [head, line, list, addBar, error];
}

// --- third-party cookies (LOAF-192) -------------------------------------------
// profile.cookie_controls_mode is Chromium's CookieControlsMode
// (components/content_settings/core/browser/cookie_settings.h): 0 off,
// **1 block**, 2 block only in private windows. 1 and 2 were the other way
// round here, so "Block" wrote 2 and let them through in normal windows
// (LOAF-277); ungoogled's default is 1.
export const COOKIES_OFF = 0;
export const COOKIES_BLOCK = 1;
export const COOKIES_PRIVATE_ONLY = 2;

function cookiesBlock(): HTMLElement[] {
  const modes = radios<number>('cookies', [
    {value: COOKIES_OFF, label: 'Allow third-party cookies',
     sub: 'Sites can use cookies to follow what you do across other sites.'},
    {value: COOKIES_PRIVATE_ONLY, label: 'Block them in private windows',
     sub: 'Allowed in normal windows, blocked in private ones.'},
    {value: COOKIES_BLOCK, label: 'Block third-party cookies',
     sub: 'A site\'s own cookies still work. Some sites that rely on others\' may not.'},
  ], mode => setPref('profile.cookie_controls_mode', mode));
  for (const r of modes.rows) {
    r.dataset['search'] += ' cookies third party tracking block privacy';
  }
  const exceptions = row({label: 'Sites with their own rule',
                          sub: 'Third-party cookies allowed or blocked on a site, whatever is chosen above.',
                          keywords: 'third party cookies exceptions sites allow block',
                          onClick: () => goTo('site-settings/cookies'), id: 'cookies-exceptions'});
  const c = card(...modes.rows);
  c.id = 'cookies';
  const managed = note('Your administrator chose which cookies sites can use.');
  managed.hidden = true;
  watchPref('profile.cookie_controls_mode', pref => {
    modes.set(Number(pref.value));
    const locked = isLocked(pref);
    managed.hidden = !locked;
    c.classList.toggle('locked', locked);
  });
  return [heading('Cookies'), c, managed, card(exceptions)];
}

// --- HTTPS-First (LOAF-269) -----------------------------------------------------
// Chromium's generated pref, which sets https_only_mode_enabled and
// https_first_balanced_mode_enabled together: 0 off, 3 balanced, 2 strict
// (HttpsFirstModeSetting).
const HTTPS_FIRST = 'generated.https_first_mode_enabled';

function httpsFirstBlock(): HTMLElement[] {
  const modes = radios<number>('https-first', [
    {value: 0, label: 'Open sites as they are',
     sub: 'A site without a secure connection opens without a warning.'},
    {value: 3, label: 'Warn before insecure public sites',
     sub: 'Loafer uses a secure connection wherever a site has one, and asks before opening a public site that doesn\'t.'},
    {value: 2, label: 'Warn before every insecure site',
     sub: 'The same for every site, those on your own network too.'},
  ], mode => setPref(HTTPS_FIRST, mode));
  for (const r of modes.rows) {
    r.dataset['search'] += ' https secure connection http insecure warn https-first';
  }
  const c = card(...modes.rows);
  c.id = 'https-first';
  const managed = note('Your administrator chose this.');
  managed.hidden = true;
  watchPref(HTTPS_FIRST, pref => {
    modes.set(Number(pref.value));
    const locked = isLocked(pref);
    managed.hidden = !locked;
    c.classList.toggle('locked', locked);
  });
  return [heading('Secure connections'), c, managed];
}

// --- cancelled certificates (LOAF-614) ------------------------------------------
// One switch, on from the start, and the list's row under it (the mockup the
// maintainer picked, 2026-12-27). Off, nothing is downloaded and the list goes.
function cancelledCertsBlock(): HTMLElement[] {
  const KEYWORDS = 'cancelled revoked certificate revocation crlite mozilla list security';
  const {row: r, toggle: t} = toggleRow(
      {id: 'cancelled-certs', label: 'Block sites whose certificate was cancelled',
       sub: 'A certificate proves a site is the real one. A stolen or wrongly issued one gets cancelled. Loafer checks this on your computer, with Mozilla\'s list.',
       keywords: KEYWORDS},
      on => setBool('blockCancelledCerts', on));
  const FROM = 'It comes from GitHub twice a day, which sees your IP address but not the sites you visit.';
  const list = row({id: 'cancelled-certs-list', label: 'Mozilla\'s list', sub: FROM, keywords: KEYWORDS});
  const sub = list.querySelector('.row-sub')!;
  const when = (ms: number) => {
    const at = new Date(ms), today = new Date(), yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    const day = at.toDateString() === today.toDateString() ? 'today' :
        at.toDateString() === yesterday.toDateString() ? 'yesterday' :
        `on ${at.toLocaleDateString(undefined, {day: 'numeric', month: 'long'})}`;
    return `${day} at ${at.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'})}`;
  };
  const draw = (s: CancelledCerts) => {
    const state = s.hasList ? `Updated ${when(s.updated)}.` :
        s.checking ? 'Downloading…' :
        s.failed ? 'It couldn\'t be downloaded. Loafer tries again within the hour.' :
        'Not downloaded yet.';
    sub.textContent = `${state} ${FROM}`;
  };
  watchPrefs(prefs => {
    t.set(prefs.blockCancelledCerts);
    list.hidden = !prefs.blockCancelledCerts;
  });
  callbackRouter.onCancelledCertsChanged.addListener(draw);
  handler.getCancelledCerts().then(({certs}) => draw(certs));
  return [heading('Cancelled certificates'), card(r, list)];
}

// --- ads and trackers (LOAF-381) -----------------------------------------------
// The built-in blocker: one switch (2026-10-27, "just one switch"). A
// site's own choice -- allow its ads, or both -- is made in its site
// controls, never here.
function adblockBlock(): HTMLElement[] {
  const {row: r, toggle: t} = toggleRow(
      {id: 'adblock', label: 'Block ads and trackers',
       sub: 'On every site, built in, with the EasyList and EasyPrivacy lists. Allow them on one site from its site controls, beside the search bar.',
       keywords: 'ad blocker adblock ads trackers tracking block easylist easyprivacy privacy'},
      on => setBool('adblockEnabled', on));
  watchPrefs(prefs => t.set(prefs.adblockEnabled));
  return [heading('Ads and trackers'), card(r, warnRow(), ownBoxesRow()), ...trackerSkipsBlock(),
          ...adblockListsBlock()];
}

// Warn before a tracker's site (LOAF-421, the mockup the maintainer approved,
// 2026-11-05): the tab itself going to a site on the lists asks first; a
// page's own requests are blocked as before. On while the blocker is.
function warnRow(): HTMLElement {
  const {row: r, toggle: t} = toggleRow(
      {id: 'adblock-warn', label: 'Warn before a tracker\'s site',
       sub: 'Opening a site that\'s on the tracker list itself -- a tracking link, a redirect through an ad server -- asks first. Pages\' own requests to trackers are blocked as before, without asking.',
       keywords: 'tracker warning interstitial tracking link redirect ad server aggressive'},
      on => setBool('adblockWarnTrackers', on));
  watchPrefs(prefs => t.set(prefs.adblockWarnTrackers));
  return r;
}

// The sites "Don't warn me about this site again" let through, each with
// Warn again; shown while there are any.
function trackerSkipsBlock(): HTMLElement[] {
  const head = heading('Trackers\' sites you open without a warning');
  const list = card();
  list.id = 'tracker-skips';
  const line = note('A site lands here from "Don\'t warn me about this site again". Its own pages still have their trackers blocked.');
  const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, {day: 'numeric', month: 'long'});
  watchPrefs(prefs => {
    list.replaceChildren(...prefs.trackerSkips.map(k => {
      const r = row({label: k.host, sub: k.added ? `Opened anyway on ${date(k.added)}` : '',
                     control: button('Warn again', () => handler.removeTrackerSkip(k.host))});
      r.classList.add('tracker-skip');
      r.dataset['host'] = k.host;
      return r;
    }));
    head.hidden = list.hidden = line.hidden = !prefs.trackerSkips.length;
  });
  return [head, list, line];
}

// Sites' own ad boxes (LOAF-396; the maintainer's names and default,
// 2026-11-02): Hide, everything the lists name, or Leave, Brave's Standard -- a
// site's empty or first-party boxes left in place, so it's less likely to
// notice the blocker. Other sites' ads are blocked either way. One site's own
// choice is its site controls' "Leave this site's own ad boxes".
const OWN_BOXES_SUBS = {
  hide: 'Hidden, for the cleanest pages. Ads from other sites are blocked either way.',
  leave: 'Left in place, so sites are less likely to notice the blocker. Ads from other sites are still blocked.',
};

function ownBoxesRow(): HTMLElement {
  const choice = segmented<'hide'|'leave'>('adblock-own-boxes', [['hide', 'Hide'], ['leave', 'Leave']], v => {
    setBool('adblockLeaveOwnBoxes', v === 'leave');
    draw(v);
  });
  choice.el.setAttribute('aria-label', 'Sites\' own ad boxes');
  const r = row({id: 'adblock-own-boxes-row', label: 'Sites\' own ad boxes', sub: OWN_BOXES_SUBS.hide,
                 keywords: 'ad blocker adblock ad boxes hide leave detected anti-adblock wall',
                 control: choice.el});
  const sub = r.querySelector('.row-sub')!;
  const draw = (v: 'hide'|'leave') => {
    choice.set(v);
    sub.textContent = OWN_BOXES_SUBS[v];
  };
  watchPrefs(prefs => draw(prefs.adblockLeaveOwnBoxes ? 'leave' : 'hide'));
  return r;
}

// The lists kept current between Loafer releases (LOAF-385): from
// easylist.to only (2026-10-27), automatic by default. The modes as
// the Web Store's are.
function listDate(version: string): string {
  const m = version.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) {
    return '';
  }
  return new Date(+m[1]!, +m[2]! - 1, +m[3]!).toLocaleDateString(
      undefined, {day: 'numeric', month: 'short', year: 'numeric'});
}

function adblockListsBlock(): HTMLElement[] {
  let state: AdblockLists = {mode: 2, lastCheck: 0, checking: false, result: '', lists: []};
  const modes = radios<number>('adblock-updates', [
    {value: 0, label: 'Off',
     sub: 'Only the lists that came with Loafer. Nothing is downloaded; they\'re updated with Loafer itself.'},
    {value: 2, label: 'Automatic updates',
     sub: 'Each list is fetched when it\'s due, at most once a day: EasyList\'s from easylist.to, uBlock Origin\'s from GitHub. They see your IP address, nothing else.'},
    {value: 1, label: 'Update when I ask',
     sub: 'easylist.to and GitHub are only contacted when you check for updates.'},
  ], mode => {
    if (mode !== state.mode) {
      state = {...state, mode, result: ''};
      handler.setAdblockUpdateMode(mode);
      draw();
    }
  });
  for (const r of modes.rows) {
    r.dataset['search'] += ' ad blocker filter lists easylist easyprivacy updates';
  }
  const lists = el('div', 'row-sub');
  lists.id = 'adblock-lists';
  const status = el('div', 'row-sub');
  status.id = 'adblock-last-check';
  const check = button('Check for updates', () => {
    state = {...state, checking: true, result: ''};
    draw();
    handler.checkAdblockLists();
  }, 'adblock-check');
  const statusRow = row({label: 'Filter lists', keywords: 'ad blocker filter lists easylist easyprivacy check updates',
                         control: check, id: 'adblock-lists-row'});
  statusRow.querySelector('.row-text')!.append(lists, status);

  const RESULTS: Record<string, string> = {
    updated: 'Updated', current: 'Already up to date', unreachable: 'Couldn\'t reach the lists\' sites',
  };
  const draw = () => {
    modes.set(state.mode);
    lists.replaceChildren(...state.lists.map(l => {
      const line = el('div', 'adblock-list');
      const date = listDate(l.version);
      line.textContent = `${l.name}, ${l.kind}: ` +
          (l.downloaded ? `updated, from ${date}` : `came with Loafer, from ${date}`);
      return line;
    }));
    const when = state.mode === 0 ? '' :
        state.checking ? 'Checking…' :
        state.lastCheck ? whenText(state.lastCheck) : 'Not checked for updates yet';
    status.textContent = [when, RESULTS[state.result] ?? ''].filter(Boolean).join(' · ');
    status.hidden = !status.textContent;
    check.hidden = state.mode !== 1;
    check.disabled = state.checking;
    check.textContent = state.checking ? 'Checking…' : 'Check for updates';
  };
  callbackRouter.onAdblockListsChanged.addListener((s: AdblockLists) => {
    state = s;
    draw();
  });
  handler.getAdblockLists().then(({lists: s}) => {
    state = s;
    draw();
  });
  draw();
  const c = card(...modes.rows, statusRow);
  c.id = 'adblock-updates';
  return [note('The lists change every few days. Between Loafer\'s own updates:'), c];
}

// --- harder to recognise (LOAF-629) ---------------------------------------------
// The mockup approved on 2026-12-30: off by default, and per site in its site
// controls while it is on.
function recogniseBlock(): HTMLElement[] {
  const {row: r, toggle: t} = toggleRow(
      {id: 'harder-to-recognise', label: 'Make Loafer harder to recognise',
       sub: 'Sites can tell browsers apart by how they draw a picture. Loafer changes a few dots, too small to see, differently on every site. It makes following you harder, not impossible.',
       keywords: 'fingerprint fingerprinting canvas webgl recognise recognize noise tracking anonymous privacy'},
      on => setBool('harderToRecognise', on));
  watchPrefs(prefs => t.set(prefs.harderToRecognise));
  return [heading('Fingerprinting'), card(r)];
}

// --- copied links (LOAF-601), Do Not Track (LOAF-269) ----------------------------
// enable_do_not_track: asked before it's turned on, as Chromium asks, since
// it promises less than its name.
function trackingBlock(): HTMLElement[] {
  const {row: copyRow, toggle: copy} = toggleRow(
      {id: 'copy-clean-links', label: 'Copy links without tracking',
       sub: 'Leaves out the parts that only say where you got a link, such as utm_source and fbclid.',
       keywords: 'copy link url address clean tracking parameters utm fbclid gclid share privacy'},
      on => setBool('copyCleanLinks', on));
  watchPrefs(prefs => copy.set(prefs.copyCleanLinks));
  const {row: dntRow, toggle: dnt} = toggleRow(
      {id: 'do-not-track', noBarFlip: true, label: 'Ask sites not to track you',
       sub: 'Sends a "Do Not Track" request with your browsing. Sites may ignore it.',
       keywords: 'do not track dnt tracking privacy request'},
      async on => {
        // Off until the answer: the pref turns the switch on once it's set.
        if (on) {
          dnt.set(false);
          if (!await confirmDialog({
                id: 'dnt-dialog', title: 'Ask sites not to track you?',
                body: 'Loafer adds a "Do Not Track" request to what it sends. Many sites still collect and use your browsing data, as they do today, and some use it for security, to provide their content or to improve their services.',
                confirm: 'Turn on'})) {
            return;
          }
        }
        setPref('enable_do_not_track', on);
      });
  watchPref('enable_do_not_track', pref => {
    dnt.set(Boolean(pref.value));
    dnt.el.disabled = isLocked(pref);
  });
  return [heading('Tracking'), card(copyRow, dntRow)];
}

// --- clear on quit (LOAF-69) --------------------------------------------------
// Chromium's own: the cookies default session-only ("delete data when you
// close all windows") clears cookies and site data at quit, and a site
// allowed by the user's own exception is kept. Through Chromium's site
// settings handler, as its page does it.
interface CookieException {
  origin: string;
  embeddingOrigin: string;
  displayName: string;
  setting: string;
  source: string;
  incognito: boolean;
}

// The host in what was typed: "https://mail.example.com/inbox" gives
// "mail.example.com". '' for what can't be a site. The browser turns it into
// the pattern to keep, and refuses endings such as "co.uk" (LOAF-699).
function siteHost(typed: string): string {
  const text = typed.trim();
  if (!text) {
    return '';
  }
  if (/\s/.test(text)) {
    return '';  // URL() turns spaces into %20 and calls that a host
  }
  let host = text;
  try {
    host = new URL(text.includes('://') ? text : `http://${text}`).hostname;
  } catch {
    return '';
  }
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) {
    return host;
  }
  // A host name with a dot in it, or localhost (LOAF-271: spaces got
  // through as %20), and nothing missing around a dot: ".com".
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.?$/i.test(host) || (!host.includes('.') && host !== 'localhost')) {
    return '';
  }
  return host;
}

function clearOnQuitBlock(): HTMLElement[] {
  const {row: onRow, toggle: on} = toggleRow(
      {id: 'clear-on-quit', label: 'Clear cookies and site data when Loafer quits',
       sub: 'You\'re logged out of every site but the ones you keep. Your tabs and history stay.',
       keywords: 'cookies site data delete clear quit exit close logged in keep privacy'},
      value => {
        send('setDefaultValueForContentType', ['cookies', value ? 'session_only' : 'allow']);
        // Chromium sends no change event for a default set from this page;
        // the messages are answered in order, so this reads the new one.
        draw();
      });
  const top = card(onRow);
  top.id = 'clear-on-quit-card';

  const list = card();
  list.id = 'kept-sites';
  const input = el('input', 'site-input');
  input.id = 'kept-add-input';
  input.placeholder = 'example.com';
  input.setAttribute('aria-label', 'A site to keep');
  const add = async () => {
    const host = siteHost(input.value);
    if (!host || !(await handler.keepSite(host)).ok) {
      return;
    }
    input.value = '';
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      add();
    }
  });
  const addBar = el('div', 'bar add-site');
  addBar.append(input, button('Add', add, 'kept-add'));
  const keptHead = heading('Sites you keep');
  const keptNote = note('Their cookies and site data stay when Loafer quits. You can also keep a site from its site controls, beside the search bar.');
  // Kept on your other devices (LOAF-434): offered here, kept only on a yes.
  const fromOthers = card();
  fromOthers.id = 'kept-suggested';
  const fromHead = heading('Kept on your other devices');
  const kept = [keptHead, keptNote, list, addBar, fromHead, fromOthers];

  const draw = async () => {
    // |source| is left out while the default is Chromium's own.
    const def = await sendWithPromise<{setting: string, source?: string}>('getDefaultValueForContentType', 'cookies');
    const enabled = def.setting === 'session_only';
    on.set(enabled);
    on.el.disabled = !!def.source && def.source !== 'preference' && def.source !== 'default';
    for (const e of kept) {
      e.hidden = !enabled;
    }
    const all = await sendWithPromise<CookieException[]>('getExceptionList', 'cookies');
    // A site's own cookies; third-party exceptions ('*' first, the site
    // second) are Site settings' list.
    const sites = all.filter(x => x.setting === 'allow' && !x.incognito && x.source === 'preference' &&
                                  x.origin !== '*');
    list.replaceChildren(...sites.map(x => {
      const r = row({label: x.displayName || x.origin, sub: x.origin,
                     control: button('Remove', () => send('resetCategoryPermissionForPattern',
                                                          [x.origin, x.embeddingOrigin, 'cookies', false]))});
      r.classList.add('kept-site');
      r.dataset['pattern'] = x.origin;
      return r;
    }));
    if (!sites.length) {
      const empty = note('None yet.');
      empty.id = 'kept-none';
      list.append(empty);
    }
    const {sites: offered} = await handler.getSyncKept();
    fromOthers.replaceChildren(...offered.map(k => {
      const actions = el('div', 'bar');
      actions.append(button('Keep', async () => {
        await handler.answerSyncKept(k.pattern, true);
        draw();
      }), button('No', async () => {
        await handler.answerSyncKept(k.pattern, false);
        draw();
      }));
      const r = row({label: k.pattern, sub: `Kept on ${k.device || 'another device'}`, control: actions});
      r.classList.add('kept-offered');
      r.dataset['pattern'] = k.pattern;
      return r;
    }));
    fromHead.hidden = fromOthers.hidden = !enabled || !offered.length;
  };
  addWebUiListener('contentSettingCategoryChanged', () => draw());
  addWebUiListener('contentSettingSitePermissionChanged', () => draw());
  draw();
  return [heading('When Loafer quits'), top, ...kept];
}

// --- the Chrome Web Store (LOAF-91) ------------------------------------------
enum WebstoreMode { OFF = 0, AUTOMATIC = 1, ON_REQUEST = 2 }

interface WebstoreState {
  mode: WebstoreMode;
  lastCheck: number;  // ms since the epoch, 0 never
  checking: boolean;
  updatable: number;  // installed extensions a check covers
}

type WebstoreResult = 'checked'|'unreachable'|'nothing'|'off'|'checking';

function webstoreBlock(): HTMLElement[] {
  let state: WebstoreState = {mode: WebstoreMode.OFF, lastCheck: 0, checking: false, updatable: 0};
  let result = '';
  const modes = radios<WebstoreMode>('webstore-mode', [
    {value: WebstoreMode.OFF, label: 'Off',
     sub: 'Loafer doesn\'t contact Google for extensions. The ones from the store stay, but don\'t update.'},
    {value: WebstoreMode.AUTOMATIC, label: 'Automatic updates',
     sub: 'Checks when Loafer starts and every few hours. Google sees which extensions you have and your IP address.'},
    {value: WebstoreMode.ON_REQUEST, label: 'Update when I ask',
     sub: 'Google is only contacted when you install an extension or check for updates.'},
  ], mode => {
    if (mode === state.mode) {
      return;
    }
    state = {...state, mode};
    result = '';
    send('setLoaferWebstoreMode', [mode]);
    draw();
  });
  for (const r of modes.rows) {
    r.dataset['search'] += ' web store chrome extensions google updates';
  }
  const status = el('div', 'row-sub');
  status.id = 'webstore-last-check';
  const resultEl = el('div', 'row-sub');
  resultEl.id = 'webstore-result';
  const check = button('Check for updates', async () => {
    result = '';
    state = {...state, checking: true};
    draw();
    const r = await sendWithPromise<WebstoreResult>('checkLoaferExtensionUpdates');
    result = r === 'nothing' ? 'No extensions to update' :
        r === 'unreachable' ? 'Couldn\'t reach the Chrome Web Store' : '';
    state = await sendWithPromise<WebstoreState>('getLoaferWebstoreState');
    draw();
  }, 'webstore-check');
  const statusRow = row({label: 'Updates', keywords: 'check extensions web store', control: check,
                         id: 'webstore-status'});
  statusRow.querySelector('.row-text')!.append(status, resultEl);
  const stale = el('div', 'warn-row');
  stale.id = 'webstore-stale';

  const draw = () => {
    modes.set(state.mode);
    statusRow.hidden = state.mode === WebstoreMode.OFF;
    status.textContent = state.lastCheck ? whenText(state.lastCheck) : 'Not checked for updates yet';
    resultEl.textContent = result;
    resultEl.hidden = !result;
    check.hidden = state.mode !== WebstoreMode.ON_REQUEST;
    check.disabled = state.checking;
    check.textContent = state.checking ? 'Checking…' : 'Check for updates';
    // On request, with extensions to update: never checked, or not for a
    // month.
    let staleText = '';
    if (state.mode === WebstoreMode.ON_REQUEST && state.updatable) {
      const days = Math.floor((Date.now() - state.lastCheck) / DAY_MS);
      staleText = !state.lastCheck ?
          'Your extensions haven\'t been checked for updates yet. Outdated extensions can be a security risk.' :
          days >= STALE_DAYS ?
          `Your extensions haven't been checked for updates in ${days} days. Outdated extensions can be a security risk.` : '';
    }
    stale.textContent = staleText;
    stale.hidden = !staleText;
  };
  // The mode also changes from the first-install dialog, and the last check
  // from any check.
  addWebUiListener('loafer-webstore-changed', (s: WebstoreState) => {
    state = s;
    draw();
  });
  sendWithPromise<WebstoreState>('getLoaferWebstoreState').then(s => {
    state = s;
    draw();
  });
  draw();
  const c = card(...modes.rows, statusRow);
  c.id = 'webstore';
  return [heading('Extensions from the Chrome Web Store'),
          note('Whether Loafer contacts Google to install and update extensions.'), c, stale];
}

// --- Widevine (LOAF-8) --------------------------------------------------------
enum WidevineMode { OFF = 0, AUTOMATIC = 1, ON_REQUEST = 2 }

interface WidevineState {
  mode: WidevineMode;
  version: string;        // installed, '' none
  lastCheck: number;
  checking: boolean;
  restartNeeded: boolean;
  neverAsk: number;       // sites that chose "Never"
  unusable: boolean;      // on, with no module in use (LOAF-168)
  lostVersion: string;
}

type WidevineResult = 'updated'|'current'|'unreachable'|'off';

function widevineBlock(): HTMLElement[] {
  let state: WidevineState = {mode: WidevineMode.OFF, version: '', lastCheck: 0, checking: false,
                              restartNeeded: false, neverAsk: 0, unusable: false, lostVersion: ''};
  let result = '';
  const modes = radios<WidevineMode>('widevine-mode', [
    {value: WidevineMode.OFF, label: 'Off',
     sub: 'Nothing is downloaded, and Loafer doesn\'t contact Google for it. A site that needs it asks first.'},
    {value: WidevineMode.AUTOMATIC, label: 'On, with automatic updates',
     sub: 'Downloads Widevine from Google, then checks for updates every day. Google sees your IP address, your Widevine and Chromium versions, and whether you\'re on Linux or Windows.'},
    {value: WidevineMode.ON_REQUEST, label: 'On, update when I ask',
     sub: 'Downloads Widevine from Google now. After that, Google is only contacted when you check for updates; streaming services may refuse an old version.'},
  ], mode => {
    if (mode === state.mode) {
      return;
    }
    // Leaving off downloads the module: checking until the handler says.
    const download = state.mode === WidevineMode.OFF;
    state = {...state, mode, checking: download};
    result = '';
    send('setLoaferWidevineMode', [mode]);
    draw();
  });
  for (const r of modes.rows) {
    r.dataset['search'] += ' widevine drm netflix spotify protected video music streaming';
  }
  const lastCheck = el('div', 'row-sub');
  lastCheck.id = 'widevine-last-check';
  const resultEl = el('div', 'row-sub');
  resultEl.id = 'widevine-result';
  const showResult = (r: WidevineResult) => {
    result = r === 'current' ? 'Widevine is up to date' :
        r === 'unreachable' ? 'Couldn\'t reach Google\'s update service' : '';
  };
  const check = button('Check for updates', async () => {
    result = '';
    state = {...state, checking: true};
    draw();
    showResult(await sendWithPromise<WidevineResult>('checkLoaferWidevine'));
    state = await sendWithPromise<WidevineState>('getLoaferWidevineState');
    draw();
  }, 'widevine-check');
  const statusRow = row({label: '', keywords: 'widevine version check updates', control: check,
                         id: 'widevine-status'});
  const versionLabel = statusRow.querySelector<HTMLElement>('.row-label')!;
  versionLabel.id = 'widevine-version';
  statusRow.querySelector('.row-text')!.append(lastCheck, resultEl);
  const restartRow = row({label: 'Restart Loafer to finish', keywords: 'widevine restart',
                          control: button('Restart', () => send('restartLoafer'), 'widevine-restart'),
                          id: 'widevine-restart-row'});
  const neverRow = row({label: '', keywords: 'widevine never ask sites',
                        control: button('Let them ask', () => send('clearLoaferWidevineNeverAsk'),
                                        'widevine-clear-never'),
                        id: 'widevine-never-row'});
  const neverLabel = neverRow.querySelector<HTMLElement>('.row-label')!;

  const draw = () => {
    modes.set(state.mode);
    statusRow.hidden = state.mode === WidevineMode.OFF;
    versionLabel.textContent = state.unusable ?
        (state.lostVersion ? `Widevine ${state.lostVersion} needs an update to work with this version of Loafer` :
                             'Widevine hasn\'t finished downloading') :
        state.version ? `Widevine ${state.version} is installed` :
        state.checking ? 'Downloading Widevine from Google…' : 'Widevine isn\'t downloaded yet';
    lastCheck.textContent = state.lastCheck ? whenText(state.lastCheck) : 'Not checked for updates yet';
    resultEl.textContent = result;
    resultEl.hidden = !result;
    check.disabled = state.checking;
    check.textContent = state.checking ? 'Checking…' : 'Check for updates';
    restartRow.hidden = !state.restartNeeded;
    neverRow.hidden = !state.neverAsk;
    neverLabel.textContent = state.neverAsk === 1 ? '1 site won\'t ask to download Widevine' :
                                                    `${state.neverAsk} sites won't ask to download Widevine`;
  };
  // Loafer's own checks, the download a choice starts, and a removal change
  // the state too.
  addWebUiListener('loafer-widevine-changed', (s: WidevineState) => {
    state = s;
    draw();
  });
  addWebUiListener('loafer-widevine-result', (r: WidevineResult) => {
    showResult(r);
    draw();
  });
  sendWithPromise<WidevineState>('getLoaferWidevineState').then(s => {
    state = s;
    draw();
  });
  draw();
  const c = card(...modes.rows, statusRow, restartRow, neverRow);
  c.id = 'widevine';
  const terms = note('Widevine is made by Google and comes under Google\'s terms, not Loafer\'s. Loafer never ships it: it comes straight from Google.');
  terms.id = 'widevine-terms';
  return [heading('Protected video and music (DRM)'),
          note('Google\'s Widevine module, which Netflix, Spotify and other streaming services need.'), c,
          terms];
}

export function buildPrivacy(): HTMLElement {
  const page = el('div');
  // Clearing what's stored: Loafer's own dialog (LOAF-272). Each site's
  // permissions: Site settings (LOAF-271).
  const data = card(
      row({label: 'Clear browsing data', keywords: 'history cookies cache delete clear privacy',
           sub: 'History, cookies, the cache and more.',
           onClick: () => openClearDataDialog(), id: 'privacy-clear'}),
      row({label: 'Site settings', keywords: 'permissions camera microphone location notifications javascript popups',
           sub: 'What each site may use: the camera, your location, notifications and more.',
           onClick: () => goTo('site-settings'), id: 'privacy-sites'}));
  // Certificates: Chromium's certificate manager, a page of its own
  // (LOAF-272 part E).
  const certificates = card(row({label: 'Certificates', sub: 'The certificates sites and your network use. In the certificate manager, in the main window.',
                                 keywords: 'certificates security https tls ssl manage', onClick: () => handler.openPage('certificates'),
                                 id: 'privacy-certificates'}));
  page.append(data, ...adblockBlock(), ...recogniseBlock(), ...secureDnsBlock(), ...httpsFirstBlock(), ...cancelledCertsBlock(), ...cookiesBlock(), ...trackingBlock(),
              ...clearOnQuitBlock(), ...webstoreBlock(), ...widevineBlock(),
              heading('Certificates'), certificates, ...securityKeysBlock());
  return page;
}
