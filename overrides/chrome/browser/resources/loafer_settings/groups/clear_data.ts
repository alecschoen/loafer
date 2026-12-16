// Clear browsing data (LOAF-272, step 4 part A): Chromium's dialog, as a
// Loafer one in the Settings window -- a time range, what to clear with
// Chromium's own count of each, Clear. Through Chromium's
// ClearBrowsingDataHandler, as its page reaches it; the choices are its
// browser.clear_data.* prefs, so they're remembered, as on its page.
//
// Passwords aren't here: Chromium 155 clears them in the Password Manager
// (the handler stops the browser if asked for them). No sync or Google
// account parts: ungoogled has none.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, el} from '../rows.js';
import {setPref} from '../settings_prefs.js';

// browsing_data::TimePeriod.
const PERIODS: Array<[number, string]> = [
  [0, 'Last hour'], [1, 'Last 24 hours'], [2, 'Last 7 days'], [3, 'Last 4 weeks'], [4, 'All time'],
];

const TYPES: Array<[string, string, string]> = [
  ['browser.clear_data.browsing_history', 'Browsing history', 'The pages you visited, here and in the command bar.'],
  ['browser.clear_data.download_history', 'Download history', 'The list of downloads; the files stay.'],
  ['browser.clear_data.cookies', 'Cookies and site data', 'You\'re logged out of most sites.'],
  ['browser.clear_data.cache', 'Cached images and files', 'Some sites load slower the next time.'],
  ['browser.clear_data.form_data', 'Autofill form data', 'What you typed into forms, offered again.'],
  ['browser.clear_data.site_settings', 'Site settings', 'Permissions and exceptions you gave sites.'],
];

// Chromium's counts, as they come: pref -> its text ("1,234 items").
const counts = new Map<string, string>();
addWebUiListener('browsing-data-counter-text-update', (pref: string, text: string) => {
  counts.set(pref, text);
  const sub = document.getElementById(`cbd-count-${pref.split('.').pop()}`);
  if (sub) {
    sub.textContent = text;
  }
});

export async function openClearDataDialog() {
  const shade = el('div', 'dialog-shade');
  shade.id = 'cbd-dialog';
  const box = el('div', 'dialog dialog-wide');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Clear browsing data');

  const period = el('select', 'select');
  period.id = 'cbd-period';
  period.setAttribute('aria-label', 'Time range');
  for (const [v, label] of PERIODS) {
    const o = el('option', '', label);
    o.value = String(v);
    period.append(o);
  }
  const periodRow = el('div', 'cbd-period');
  periodRow.append(el('span', '', 'Time range'), period);

  const list = el('div', 'dialog-list');
  list.id = 'cbd-list';
  const boxes = new Map<string, HTMLInputElement>();
  for (const [pref, label, hint] of TYPES) {
    const item = el('label', 'dialog-item cbd-item');
    item.dataset['pref'] = pref;
    const check = el('input');
    check.type = 'checkbox';
    check.addEventListener('change', () => {
      setPref(pref, check.checked);
      update();
    });
    boxes.set(pref, check);
    const text = el('span', 'cbd-text');
    text.append(el('span', 'cbd-label', label), el('span', 'cbd-hint', hint));
    const count = el('span', 'dialog-item-sub');
    count.id = `cbd-count-${pref.split('.').pop()}`;
    count.textContent = counts.get(pref) || '';
    item.append(check, text, count);
    list.append(item);
  }

  const status = el('p', 'dialog-body cbd-status');
  status.id = 'cbd-status';
  status.hidden = true;
  // Clear, then Done once it has cleared: one button, one handler.
  let finished = false;
  const cancel = button('Cancel', () => done(), 'cbd-cancel');
  const clear = button('Clear', () => (finished ? done() : run()), 'cbd-clear');
  clear.classList.add('primary');
  const bar = el('div', 'dialog-buttons');
  bar.append(cancel, clear);
  box.append(el('h3', 'dialog-title', 'Clear browsing data'), periodRow, list, status, bar);
  shade.append(box);

  const update = () => {
    clear.disabled = ![...boxes.values()].some(b => b.checked);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      done();
    }
  };
  const done = () => {
    document.removeEventListener('keydown', onKey, true);
    shade.remove();
  };
  const run = async () => {
    const types = [...boxes].filter(([, b]) => b.checked).map(([pref]) => pref);
    if (!types.length) {
      return;
    }
    clear.disabled = cancel.disabled = period.disabled = true;
    for (const b of boxes.values()) {
      b.disabled = true;
    }
    clear.textContent = 'Clearing…';
    await sendWithPromise('clearBrowsingData', types, Number(period.value));
    finished = true;
    // Fresh counts, so what's left shows: Chromium's dialog closes here,
    // this one says it's done and stays.
    send('restartClearBrowsingDataCounters', [Number(period.value)]);
    status.textContent = 'Cleared.';
    status.hidden = false;
    clear.textContent = 'Done';
    clear.disabled = false;
    cancel.hidden = true;
    clear.focus();
  };
  shade.addEventListener('click', e => {
    if (e.target === shade) {
      done();
    }
  });
  period.addEventListener('change', () => {
    setPref('browser.clear_data.time_period', Number(period.value));
    send('restartClearBrowsingDataCounters', [Number(period.value)]);
  });
  document.addEventListener('keydown', onKey, true);
  (document.getElementById('win') || document.body).append(shade);

  // The remembered choices, then Chromium's counts for them.
  const prefs = await chrome.settingsPrivate.getAllPrefs();
  const value = (key: string) => prefs.find(p => p.key === key)?.value;
  period.value = String(value('browser.clear_data.time_period') ?? 0);
  for (const [pref, check] of boxes) {
    check.checked = Boolean(value(pref));
  }
  update();
  await sendWithPromise('initializeClearBrowsingData');
  clear.focus();
}
