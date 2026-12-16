// Performance (LOAF-233): unloading tabs nobody is looking at, all three off
// by default. Memory Saver is Chromium's own -- its prefs through
// settingsPrivate, its exception list on Chromium's page; unloading idle
// spaces and loading tabs only when opened after a restart are Loafer's.
// An unloaded tab stays in the sidebar, its icon faded, and reloads when opened.
import {handler} from '../browser_proxy.js';
import {send} from '../chromium_handlers.js';
import {setBool, watchPrefs} from '../loafer_prefs.js';
import {button, card, el, heading, note, row, segmented, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

const SAVER_STATE = 'performance_tuning.high_efficiency_mode.state';
const SAVER_MODE = 'performance_tuning.high_efficiency_mode.aggressiveness';
// Sites never unloaded (LOAF-248): Chromium's list, rule -> when added, which
// Memory Saver and idle spaces both honour.
const KEEP_LOADED = 'performance_tuning.tab_discarding.exceptions_with_time';
// MemorySaverModeState: 0 off, 2 on (1 was an experiment, retired).
const SAVER_ON = 2;
const SAVER_OFF = 0;
// MemorySaverModeAggressiveness: how long a tab sits in the background
// first -- 2 aggressive (2 h), 1 medium (4 h, Chromium's default),
// 0 conservative (6 h).
const SAVER_AFTER: Array<[number, string]> = [[2, '2 hours'], [1, '4 hours'], [0, '6 hours']];
// Hardware acceleration's pref, in Local State (LOAF-269).
const GPU = 'hardware_acceleration_mode.enabled';
// Chromium's background mode (LOAF-288): off by default in ungoogled.
const BACKGROUND = 'background_mode.enabled';
// NetworkPredictionOptions (LOAF-269).
const PRELOAD = 'net.network_prediction_options';
const PRELOAD_STANDARD = 0;
const PRELOAD_OFF = 2;
const SPACE_AFTER: Array<[number, string]> = [
  [0, 'Never'], [15, '15 minutes'], [60, 'An hour'], [240, '4 hours'],
];

// The sites always kept loaded (LOAF-248), as the Privacy group lists the
// sites "clear on quit" keeps: a row each with Remove, a field to add one,
// and the sites of the tabs open now as one-click suggestions.
function keepLoadedBlock(): HTMLElement[] {
  const list = card();
  list.id = 'keep-loaded-sites';
  const input = el('input', 'site-input');
  input.id = 'keep-loaded-input';
  input.placeholder = 'example.com';
  input.setAttribute('aria-label', 'A site to keep loaded');
  const error = note('');
  error.id = 'keep-loaded-error';
  error.hidden = true;
  const add = async (rule: string) => {
    if (!rule.trim()) {
      return;
    }
    const {ok} = await handler.addKeepLoadedSite(rule);
    error.textContent = ok ? '' : `"${rule.trim()}" isn't a site or address Loafer can match. Try example.com or *.example.com.`;
    error.hidden = ok;
    if (ok) {
      input.value = '';
    }
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      add(input.value);
    }
  });
  input.addEventListener('input', () => {
    error.hidden = true;
  });
  const addBar = el('div', 'bar add-site');
  addBar.append(input, button('Add', () => add(input.value), 'keep-loaded-add'));
  const suggestHead = el('div', 'row-sub', 'From your open tabs');
  suggestHead.id = 'keep-loaded-suggest-head';
  const suggest = el('div', 'bar keep-suggest');
  suggest.id = 'keep-loaded-suggest';

  let listed: string[] = [];
  const drawSuggestions = async () => {
    const {sites} = await handler.getOpenSites();
    const open = sites.filter(s => !listed.includes(s));
    suggest.replaceChildren(...open.slice(0, 8).map(s => {
      const b = button(`+ ${s}`, () => add(s));
      b.classList.add('keep-suggestion');
      b.dataset['site'] = s;
      return b;
    }));
    suggestHead.hidden = suggest.hidden = !open.length;
  };
  watchPref(KEEP_LOADED, p => {
    listed = Object.keys((p.value || {}) as Record<string, unknown>).sort();
    list.replaceChildren(...listed.map(rule => {
      const r = row({label: rule, control: button('Remove', () => handler.removeKeepLoadedSite(rule))});
      r.classList.add('keep-site');
      r.dataset['rule'] = rule;
      return r;
    }));
    if (!listed.length) {
      const empty = note('None yet.');
      empty.id = 'keep-loaded-none';
      list.append(empty);
    }
    drawSuggestions();
  });
  return [heading('Always keep these sites loaded'),
          note('Never unloaded, by Memory Saver or in a space you\'re not using. You can also add a tab\'s site from its menu in the sidebar.'),
          list, addBar, error, suggestHead, suggest];
}

export function buildPerformance(): HTMLElement {
  const page = el('div');

  const {row: saverRow, toggle: saver} = toggleRow(
      {id: 'memory-saver', label: 'Memory Saver',
       sub: 'Tabs you haven\'t looked at for a while are unloaded to free memory, and load again when you open them. Tabs playing sound, in picture-in-picture or with something typed in are kept.',
       keywords: 'memory ram unload discard sleep tabs performance'},
      on => setPref(SAVER_STATE, on ? SAVER_ON : SAVER_OFF));
  const after = segmented<number>('memory-saver-after', SAVER_AFTER,
                                  mode => setPref(SAVER_MODE, mode));
  const afterRow = row({label: 'Unload a tab after', control: after.el, id: 'memory-saver-after-row',
                        sub: 'How long a tab sits unused in the background first.',
                        keywords: 'memory saver time hours'});
  afterRow.classList.add('wide');
  // Unloading on demand (LOAF-401), beside it: said here, done elsewhere.
  page.append(heading('Memory Saver'), card(saverRow, afterRow),
              note('To unload tabs right away, right-click a tab in the sidebar for Unload tab or Unload other tabs, or a space\'s icon for Unload this space. "unload" in the command bar does the same, and Shortcuts can give them keys. The same tabs are kept.'));
  page.append(...keepLoadedBlock());

  const spaces = segmented<number>('space-unload', SPACE_AFTER,
                                   minutes => handler.setSpaceUnloadMinutes(minutes));
  const spacesRow = row({label: 'Unload tabs in spaces you\'re not using',
                         sub: 'A space you haven\'t been in for this long has its tabs unloaded, with the same exceptions as Memory Saver. They load again when you go back.',
                         keywords: 'memory unload spaces idle discard',
                         control: spaces.el, id: 'space-unload-row'});
  spacesRow.classList.add('wide');
  const {row: restartRow, toggle: restart} = toggleRow(
      {id: 'pref-loadTabsWhenOpened', label: 'After a restart, load tabs only when you open them',
       sub: 'Only the tab on screen loads when Loafer starts. The rest wait until you open them, as in Arc.',
       keywords: 'memory startup restore restart lazy load tabs'},
      on => setBool('loadTabsWhenOpened', on));
  page.append(heading('Spaces and restarts'), card(spacesRow, restartRow),
              note('An unloaded tab stays in the sidebar, its icon faded.'));

  // Preloading (LOAF-269): net.network_prediction_options, 2 off (Loafer's
  // default), 0 standard. Chromium's "extended" sends the pages you visit
  // through Google's servers: not offered, and shown as on if set.
  const {row: preloadRow, toggle: preload} = toggleRow(
      {id: 'preload-pages', label: 'Preload pages',
       sub: 'Loafer loads pages it expects you to open next -- a link you\'re about to click, a search result -- so they open faster. It means connecting to those sites before you choose them.',
       keywords: 'preload prefetch prerender predict speed faster dns'},
      on => setPref(PRELOAD, on ? PRELOAD_STANDARD : PRELOAD_OFF));
  page.append(heading('Loading'), card(preloadRow));

  // Hardware acceleration (LOAF-269): a Local State pref read once at
  // startup, so a change offers a relaunch -- Widevine's, which restarts as
  // Chromium's relaunch does.
  let gpuAtStartup: boolean|null = null;
  let gpuNow: boolean|null = null;
  const {row: gpuRow, toggle: gpu} = toggleRow(
      {id: 'hardware-acceleration', noBarFlip: true, label: 'Use the graphics card',
       sub: 'Pages, video and Loafer itself draw with the graphics card when it can. Turn off if pages flicker or draw wrongly.',
       keywords: 'hardware acceleration gpu graphics card video flicker'},
      on => setPref(GPU, on));
  const relaunchRow = row({label: 'Relaunch Loafer to apply this',
                           sub: 'Your tabs come back, each in its space.',
                           control: button('Relaunch', () => send('restartLoafer'), 'hardware-acceleration-relaunch'),
                           id: 'hardware-acceleration-relaunch-row'});
  relaunchRow.hidden = true;
  const showRelaunch = () => {
    relaunchRow.hidden = gpuAtStartup === null || gpuNow === null || gpuAtStartup === gpuNow;
  };
  // Running on after the last window closes, for extensions that work in
  // the background (LOAF-288). Energy Saver isn't here: Chromium 155 can't
  // tell a battery on Linux, so it would never switch on.
  const {row: backgroundRow, toggle: background} = toggleRow(
      {id: 'background-mode', label: 'Keep running in the background',
       sub: 'After the last window closes, for extensions that work in the background. Loafer shows an icon in the system tray while it runs.',
       keywords: 'background apps extensions tray keep running closed'},
      on => setPref(BACKGROUND, on));
  page.append(heading('System'), card(gpuRow, relaunchRow, backgroundRow));
  watchPref(BACKGROUND, p => {
    background.set(Boolean(p.value));
    background.el.disabled = isLocked(p);
  });

  watchPref(SAVER_STATE, p => {
    const on = p.value === SAVER_ON;
    saver.set(on);
    saver.el.disabled = isLocked(p);
    afterRow.hidden = !on;
  });
  watchPref(SAVER_MODE, p => after.set(Number(p.value)));
  watchPref(GPU, p => {
    gpuNow = Boolean(p.value);
    gpu.set(gpuNow);
    gpu.el.disabled = isLocked(p);
    showRelaunch();
  });
  watchPref(PRELOAD, p => {
    preload.set(Number(p.value) !== PRELOAD_OFF);
    preload.el.disabled = isLocked(p);
  });
  watchPrefs(prefs => {
    gpuAtStartup = prefs.hardwareAccelerationAtStartup;
    showRelaunch();
    spaces.set(SPACE_AFTER.some(([m]) => m === prefs.spaceUnloadMinutes) ? prefs.spaceUnloadMinutes : 0);
    restart.set(prefs.loadTabsWhenOpened);
  });
  return page;
}
