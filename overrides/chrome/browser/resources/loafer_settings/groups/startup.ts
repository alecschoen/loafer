// On startup (LOAF-192): what a launch brings back -- Chromium's own
// session.restore_on_startup, which Loafer defaults to where you left off
// (LOAF-59). Spaces, pins and favourites are kept either way. Or the pages
// listed here (LOAF-273), through Chromium's StartupPagesHandler -- they
// were only on Chromium's page. And whether Loafer is the default browser
// (LOAF-269), through Chromium's DefaultBrowserHandler.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, el, heading, iconButton, note, radios, row} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

// SessionStartupPref's values.
const LAST = 1, DEFAULT = 5, URLS = 4;

// DefaultBrowserHandler's answer.
interface DefaultBrowserState {
  isDefault: boolean;
  canBeDefault: boolean;
  isUnknownError: boolean;
  isDisabledByPolicy: boolean;
}

// StartupPagesHandler's list.
interface StartupPage {
  title: string;
  url: string;
  tooltip: string;
  modelIndex: number;
}

// Add one, or edit |page|: its address, checked by Chromium as it saves
// (FixupAndValidateStartupPage), which also fixes it up ("example.com").
function pageDialog(page: StartupPage|null) {
  const shade = el('div', 'dialog-shade');
  shade.id = 'sp-dialog';
  const box = el('div', 'dialog dialog-wide');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const title = page ? 'Edit page' : 'Add a page';
  box.setAttribute('aria-label', title);
  const wrap = el('label', 'se-field');
  const input = el('input', 'field');
  input.id = 'sp-url';
  input.value = page?.url || '';
  input.placeholder = 'https://example.com';
  const HINT = 'Opened in a tab each time Loafer starts.';
  const hint = el('span', 'se-hint', HINT);
  wrap.append(el('span', 'se-label', 'Address'), input, hint);
  const cancel = button('Cancel', () => done(), 'sp-cancel');
  const save = button(page ? 'Save' : 'Add', () => void commit(), 'sp-save');
  save.classList.add('primary');
  const bar = el('div', 'dialog-buttons');
  bar.append(cancel, save);
  box.append(el('h3', 'dialog-title', title), wrap, bar);
  shade.append(box);
  const update = () => {
    save.disabled = !input.value.trim();
    wrap.classList.remove('invalid');
    hint.textContent = HINT;
  };
  input.addEventListener('input', update);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      void commit();
    }
  });
  const commit = async () => {
    const url = input.value.trim();
    if (!url) {
      return;
    }
    const ok = page ? await sendWithPromise<boolean>('editStartupPage', page.modelIndex, url) :
                      await sendWithPromise<boolean>('addStartupPage', url);
    if (ok) {
      done();
    } else {
      wrap.classList.add('invalid');
      hint.textContent = 'Not an address Loafer can open.';
    }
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
  shade.addEventListener('click', e => {
    if (e.target === shade) {
      done();
    }
  });
  document.addEventListener('keydown', onKey, true);
  (document.getElementById('win') || document.body).append(shade);
  update();
  input.focus();
}

// The pages a launch opens, while "Specific pages" is chosen.
function pagesBlock(): HTMLElement {
  const list = card();
  list.id = 'startup-pages';
  const draw = (pages: StartupPage[]) => {
    list.replaceChildren(...pages.map(p => {
      const controls = el('div', 'controls');
      const name = p.title || p.url;
      controls.append(iconButton('edit', `Edit ${name}`, () => pageDialog(p), 'startup-page-edit'),
                      iconButton('x', `Remove ${name}`, () => send('removeStartupPage', [p.modelIndex]),
                                 'startup-page-remove'));
      const r = row({label: name, sub: p.title ? p.url : '', control: controls,
                     keywords: 'startup pages open launch'});
      r.classList.add('startup-page');
      r.dataset['url'] = p.url;
      return r;
    }));
    if (!pages.length) {
      const empty = note('None yet: add a page, or use the ones open now.');
      empty.id = 'startup-pages-none';
      list.append(empty);
    }
  };
  addWebUiListener('update-startup-pages', draw);
  send('onStartupPrefsPageLoad');
  const add = button('Add a page', () => pageDialog(null), 'startup-add');
  const current = button('Use the pages open now', () => send('setStartupPagesToCurrentPages'),
                         'startup-use-current');
  const actions = el('div', 'controls');
  actions.append(current, add);
  const wrap = el('div');
  wrap.append(list, card(row({label: 'Pages to open', control: actions,
                              keywords: 'startup pages add current open launch'})));
  return wrap;
}

function defaultBrowserBlock(): HTMLElement[] {
  // "Make default" only while it can be: Chromium CHECKs against setting it
  // when policy forbids.
  const make = button('Make default', () => send('setAsDefaultBrowser'), 'default-browser-make');
  const status = el('div', 'row-sub');
  status.id = 'default-browser-status';
  const r = row({label: 'Open links in Loafer', control: make, id: 'default-browser',
                 keywords: 'default browser open links system xdg'});
  r.querySelector('.row-text')!.appendChild(status);
  const show = (s: DefaultBrowserState) => {
    make.hidden = s.isDefault || !s.canBeDefault || s.isDisabledByPolicy;
    status.textContent = s.isDefault ? 'Loafer opens your links.' :
        s.isDisabledByPolicy ? 'Your administrator chose the default browser.' :
        s.isUnknownError || !s.canBeDefault ? 'Loafer can\'t tell or set the default browser on this system.' :
        'Another browser opens your links.';
    r.dataset['state'] = s.isDefault ? 'default' : make.hidden ? 'unavailable' : 'not-default';
  };
  addWebUiListener('browser-default-state-changed', show);
  sendWithPromise<DefaultBrowserState>('requestDefaultBrowserState').then(show);
  return [heading('Default browser'), card(r)];
}

export function buildStartup(): HTMLElement {
  const page = el('div');
  const choice = radios<number>('startup', [
    {value: LAST, label: 'Where you left off',
     sub: 'Your tabs come back as they were, each in its space.'},
    {value: DEFAULT, label: 'The empty window',
     sub: 'Open tabs don\'t come back. Spaces, pins and favourites stay.'},
    {value: URLS, label: 'Specific pages',
     sub: 'The pages listed below, each time Loafer starts.'},
  ], value => setPref('session.restore_on_startup', value));
  for (const r of choice.rows) {
    r.dataset['search'] += ' startup launch open restore session tabs';
  }
  const c = card(...choice.rows);
  c.id = 'startup';
  const urls = pagesBlock();
  urls.hidden = true;
  const managed = note('Your administrator chose what Loafer opens when it starts.');
  managed.hidden = true;
  page.append(c, urls, managed, ...defaultBrowserBlock());
  watchPref('session.restore_on_startup', pref => {
    choice.set(Number(pref.value));
    urls.hidden = Number(pref.value) !== URLS;
    const locked = isLocked(pref);
    managed.hidden = !locked;
    c.classList.toggle('locked', locked);
  });
  return page;
}
